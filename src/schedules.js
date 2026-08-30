// 예약. 캐릭터한테 정해진 시각에 말을 건다.
//
// 왜 우리가 들고 있나 — 클로드 코드의 CronCreate·ScheduleWakeup 은 그 프로세스 메모리
// 안에만 산다("nothing is written to disk"). 캐릭터를 재우면 같이 죽는다.
// 데스크톱 앱 쪽은 파일로 남기지만 "앱이 켜져 있을 때만" 돈다.
// 오피스 서버는 늘 떠 있으니 여기가 예약을 들고 있기에 제일 낫다.
//
// 앱과 다른 점이 하나 있다. 앱은 실행할 때마다 기억 없이 새로 시작하지만,
// 우리는 --resume 으로 같은 세션에 이어 붙인다. "버퍼가 몇 개 남았나" 같은
// 상태를 이어가야 하는 일에는 그쪽이 맞다.

import { EventEmitter } from 'node:events'
import { readFileSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { STATE_DIR } from './paths.js'
import { writeJson } from './atomic.js'
import { parseCron, nextAfter, describeCron } from './cron.js'

const FILE = join(STATE_DIR, 'schedules.json')
const TICK_MS = 30 * 1000
const MAX_ITEMS = 200
const MAX_PROMPT = 8000

/** 일이 끝나기를 기다리는 상태 — 이만큼 지나면 이번 차례는 접고 다음으로 넘어간다 */
const HOLD_GIVEUP_MS = 6 * 60 * 60 * 1000

const newId = () => randomBytes(6).toString('hex')

export class Schedules extends EventEmitter {
  /** @param {{roster: any, file?: string}} deps */
  constructor({ roster, file = FILE }) {
    super()
    this.roster = roster
    this.file = file
    this.items = []
    this.timer = null
    // 계정 한도가 막고 있으면 여기에 담긴다. 서버가 알려 준다.
    this.limited = null            // null | { window: 'fiveHour'|'sevenDay', until: number|null }
    this.#load()
  }

  // ── 읽기 ──────────────────────────────────────────────

  /** 화면에 보낼 꼴. nextRunAt·설명을 붙여 준다. */
  list() {
    return this.items.map(it => ({
      ...it,
      when: it.fireAt ? '한 번' : describeCron(it.cron),
      heldByLimit: Boolean(this.limited) && it.enabled && it.nextRunAt != null && it.nextRunAt <= Date.now(),
    }))
  }

  /** 이 캐릭터에 살아 있는 예약이 있나 — 안 재우기 판단에 쓴다 */
  hasFor(name) {
    return this.items.some(it => it.who === name && it.enabled)
  }

  /** 예약이 걸린 캐릭터 이름들 */
  whoHas() {
    return [...new Set(this.items.filter(it => it.enabled).map(it => it.who))]
  }

  /** 이 캐릭터의 다음 실행 시각 (ms). 없으면 null. */
  nextFor(name) {
    let best = null
    for (const it of this.items) {
      if (it.who !== name || !it.enabled || it.nextRunAt == null) continue
      if (best == null || it.nextRunAt < best) best = it.nextRunAt
    }
    return best
  }

  /** 지금 시각이 지났는데 못 돌고 있는 예약 수 — 띠에 쓴다 */
  waitingCount() {
    const now = Date.now()
    return this.items.filter(it => it.enabled && it.nextRunAt != null && it.nextRunAt <= now).length
  }

  // ── 쓰기 ──────────────────────────────────────────────

  add({ who, cron = null, fireAt = null, prompt, note = '' }) {
    if (this.items.length >= MAX_ITEMS) throw new Error(`예약은 ${MAX_ITEMS}개까지입니다`)
    const item = this.#clean({ id: newId(), who, cron, fireAt, prompt, note, enabled: true,
                              createdAt: Date.now(), lastRunAt: null, runs: 0, heldSince: null })
    item.nextRunAt = this.#computeNext(item, new Date())
    if (item.nextRunAt == null) throw new Error('앞으로 실행될 시각이 없는 예약입니다')
    this.items.push(item)
    this.#save()
    return item
  }

  update(id, patch = {}) {
    const i = this.items.findIndex(x => x.id === id)
    if (i < 0) return null
    const merged = { ...this.items[i], ...patch, id }
    const item = this.#clean(merged)
    item.lastRunAt = this.items[i].lastRunAt
    item.runs = this.items[i].runs
    item.createdAt = this.items[i].createdAt
    item.heldSince = null
    item.nextRunAt = item.enabled ? this.#computeNext(item, new Date()) : null
    this.items[i] = item
    this.#save()
    return item
  }

  remove(id) {
    const before = this.items.length
    this.items = this.items.filter(x => x.id !== id)
    if (this.items.length === before) return false
    this.#save()
    return true
  }

  /** 캐릭터를 지우거나 이름을 바꿀 때 따라간다 */
  renameOwner(from, to) {
    let touched = false
    for (const it of this.items) if (it.who === from) { it.who = to; touched = true }
    if (touched) this.#save()
    return touched
  }
  removeOwner(name) {
    const before = this.items.length
    this.items = this.items.filter(it => it.who !== name)
    if (this.items.length === before) return false
    this.#save()
    return true
  }

  /** 계정 한도 상태. 서버가 사용량을 볼 때마다 알려 준다. */
  setLimited(v) {
    const was = JSON.stringify(this.limited)
    this.limited = v ?? null
    if (JSON.stringify(this.limited) !== was) this.emit('change', this.list())
  }

  // ── 돌리기 ────────────────────────────────────────────

  start() {
    if (this.timer) return
    this.#tick()
    this.timer = setInterval(() => this.#tick(), TICK_MS)
    this.timer.unref?.()
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  #tick() {
    const now = Date.now()
    let changed = false

    for (const it of this.items) {
      if (!it.enabled || it.nextRunAt == null || it.nextRunAt > now) continue

      // 계정 한도가 막고 있으면 시각을 밀지 않고 그대로 둔다 — 풀리면 바로 돈다
      if (this.limited) { if (!it.heldSince) { it.heldSince = now; changed = true } continue }

      const c = this.roster.get?.(it.who)
      if (!c) continue                                   // 캐릭터가 없어졌다 — 그냥 넘긴다

      // 아직 앞 일이 안 끝났으면 기다린다. 끝나는 대로 바로 돈다.
      // 다만 너무 오래 밀리면 이번 차례는 접는다 — 여섯 시간 전 지시를 이제 와서 넣어봐야 소용없다
      const busy = c.state === 'working' || c.state === 'starting' || c.state === 'blocked'
      if (busy) {
        if (!it.heldSince) { it.heldSince = now; changed = true }
        else if (now - it.heldSince > HOLD_GIVEUP_MS) {
          it.heldSince = null
          it.nextRunAt = this.#computeNext(it, new Date())
          changed = true
          this.emit('skipped', { id: it.id, who: it.who, why: 'busy' })
        }
        continue
      }

      // 실제로 넣는다. 자고 있으면 say 가 알아서 깨운다 (character.js: proc 없으면 wake)
      try {
        this.roster.say(it.who, it.prompt)
      } catch (e) {
        this.emit('failed', { id: it.id, who: it.who, error: String(e?.message ?? e) })
        continue
      }
      it.lastRunAt = now
      it.runs = (it.runs ?? 0) + 1
      it.heldSince = null
      // 한 번만 따라잡는다. 서버가 꺼져 있어 다섯 번을 놓쳤어도 몰아서 다섯 번 돌리지 않는다.
      if (it.fireAt) it.enabled = false                  // 한 번짜리는 여기서 끝
      it.nextRunAt = it.enabled ? this.#computeNext(it, new Date()) : null
      changed = true
      this.emit('fired', { id: it.id, who: it.who, at: now })
    }

    if (changed) { this.#save(); this.emit('change', this.list()) }
  }

  // ── 속 ────────────────────────────────────────────────

  #computeNext(item, from) {
    if (item.fireAt) return item.fireAt > from.getTime() ? item.fireAt : null
    const d = nextAfter(item.cron, from)
    return d ? d.getTime() : null
  }

  /** 브라우저·캐릭터가 보낸 걸 믿지 않는다 */
  #clean(v) {
    const who = String(v.who ?? '').trim().slice(0, 200)
    if (!who) throw new Error('어느 캐릭터의 예약인지 알려주세요')
    const prompt = String(v.prompt ?? '').trim().slice(0, MAX_PROMPT)
    if (!prompt) throw new Error('무엇을 시킬지 적어주세요')

    const hasCron = v.cron != null && String(v.cron).trim() !== ''
    const hasFire = v.fireAt != null && v.fireAt !== ''
    if (hasCron && hasFire) throw new Error('반복(cron)과 한 번(fireAt) 중 하나만 정해주세요')
    if (!hasCron && !hasFire) throw new Error('언제 돌릴지 정해주세요')

    let cron = null, fireAt = null
    if (hasCron) { cron = String(v.cron).trim(); parseCron(cron) }   // 틀리면 여기서 던진다
    else {
      const t = typeof v.fireAt === 'string' ? Date.parse(v.fireAt) : Number(v.fireAt)
      if (!Number.isFinite(t)) throw new Error('시각을 읽을 수 없습니다')
      fireAt = Math.round(t)
    }
    return {
      id: String(v.id ?? newId()).slice(0, 32),
      who, cron, fireAt, prompt,
      note: String(v.note ?? '').slice(0, 200),
      enabled: v.enabled !== false,
      createdAt: Number(v.createdAt) || Date.now(),
      lastRunAt: Number.isFinite(v.lastRunAt) ? v.lastRunAt : null,
      runs: Number(v.runs) || 0,
      heldSince: Number.isFinite(v.heldSince) ? v.heldSince : null,
      nextRunAt: null,
    }
  }

  #load() {
    if (!existsSync(this.file)) return
    let data
    try { data = JSON.parse(readFileSync(this.file, 'utf8')) } catch { return }
    const now = new Date()
    for (const raw of data?.items ?? []) {
      try {
        const it = this.#clean(raw)
        // 서버가 꺼져 있는 동안 지난 시각은 버리고 지금 기준으로 다시 잡는다.
        // 그래야 켜자마자 밀린 걸 몰아치지 않는다.
        it.nextRunAt = it.enabled ? this.#computeNext(it, now) : null
        if (it.enabled && it.nextRunAt == null) it.enabled = false   // 지나간 한 번짜리
        this.items.push(it)
      } catch { /* 망가진 줄은 버린다 */ }
    }
  }

  #save() {
    writeJson(this.file, {
      items: this.items.map(({ heldSince, nextRunAt, ...keep }) => keep),
    })
  }
}
