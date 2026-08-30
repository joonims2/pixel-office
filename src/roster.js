// 캐릭터 풀. 추가/제거/라우팅/자동 취침.
import { EventEmitter } from 'node:events'
import { existsSync, statSync } from 'node:fs'
import { Character } from './character.js'
import * as store from './store.js'

const IDLE_SLEEP_MS = 10 * 60 * 1000   // 10분 유휴면 재운다

export class Roster extends EventEmitter {
  constructor() {
    super()
    /** @type {Map<string, Character>} */
    this.chars = new Map()
    this.usage = { fiveHour: null, sevenDay: null, fiveHourResetsAt: null, sevenDayResetsAt: null }
    // 재우면 안 되는 캐릭터를 알려주는 갈고리. 서버가 예약을 물려 준다.
    // 예약은 그 프로세스 메모리 안에만 살기 때문에, 재우는 순간 없어진다.
    /** @type {(name: string) => boolean} */
    this.keepAwake = () => false
    for (const def of store.load().characters) this.#attach(def)
    this.timer = setInterval(() => this.#reap(), 60 * 1000)
    this.timer.unref?.()
  }

  list() {
    return [...this.chars.values()].map(c => c.snapshot())
  }

  get(name) {
    return this.chars.get(name) ?? null
  }

  /** 기존 세션을 캐릭터로 데려온다. cwd 는 세션이 쓰던 폴더. */
  addExisting({ name, sessionId, cwd, model, effort, permissionMode, gate, maxUsagePct, look }) {
    this.#assertNew(name)
    if (!sessionId) throw new Error('sessionId 가 필요합니다')
    if (!cwd || !existsSync(cwd)) throw new Error(`폴더를 찾을 수 없습니다: ${cwd}`)
    return this.#attach({ name, cwd, sessionId, model: model ?? null, effort: effort ?? null, permissionMode: permissionMode ?? 'auto', gate: gate ?? null, maxUsagePct, look })
  }

  /** 폴더를 지정해 새 캐릭터를 만든다. 세션 ID 는 첫 기동 때 생긴다. */
  addNew({ name, cwd, model, effort, permissionMode, gate, maxUsagePct, look }) {
    this.#assertNew(name)
    if (!cwd || !existsSync(cwd) || !statSync(cwd).isDirectory()) {
      throw new Error(`폴더가 아닙니다: ${cwd}`)
    }
    return this.#attach({ name, cwd, sessionId: null, model: model ?? null, effort: effort ?? null, permissionMode: permissionMode ?? 'auto', gate: gate ?? null, maxUsagePct, look })
  }

  /** 오피스에서만 뺀다. 세션 파일은 건드리지 않는다. */
  async remove(name) {
    const c = this.chars.get(name)
    if (!c) return false
    await c.sleep()
    this.chars.delete(name)
    this.emit('removed', name)
    this.#persist()
    this.emit('roster', this.list())
    return true
  }

  say(name, text) {
    const c = this.chars.get(name)
    if (!c) throw new Error(`캐릭터가 없습니다: ${name}`)
    c.send(text)
  }

  answerPermission(name, requestId, behavior, message) {
    const c = this.chars.get(name)
    if (!c) throw new Error(`캐릭터가 없습니다: ${name}`)
    if (!c.answerPermission(requestId, behavior, message)) {
      throw new Error('대기 중인 권한 요청과 맞지 않습니다')
    }
  }

  /**
   * 압축으로 갈아탄 세션을 이어받는다.
   * 깨어 있으면 옛 세션을 물고 있는 프로세스를 먼저 재운다 — 안 그러면
   * 새 ID 를 적어 놓고도 실제로는 옛 대화를 계속 이어 쓴다.
   */
  async setSession(name, sessionId) {
    const c = this.chars.get(name)
    if (!c) throw new Error(`캐릭터가 없습니다: ${name}`)
    if (!sessionId) throw new Error('세션 ID 가 필요합니다')
    const wasAwake = c.isAwake
    if (wasAwake) await c.sleep()
    c.sessionId = sessionId
    this.#persist()
    this.emit('roster', this.list())
    return true
  }

  /** 선택질문에 답한다 */
  answerQuestion(name, requestId, answers) {
    const c = this.chars.get(name)
    if (!c) throw new Error(`캐릭터가 없습니다: ${name}`)
    if (!c.answerQuestion(requestId, answers)) throw new Error('대기 중인 질문과 맞지 않습니다')
  }

  setGate(name, gate) {
    const c = this.chars.get(name)
    if (!c) throw new Error(`캐릭터가 없습니다: ${name}`)
    c.gate = gate && (gate.file || gate.command) ? gate : null
    this.#persist()
    this.emit('roster', this.list())
  }

  /** office MCP 서버가 HTTP 로 알려온 도구 호출 */
  toolReport(name, kind, text) {
    const c = this.chars.get(name)
    if (!c) return false
    if (kind === 'set_status') {
      c.status = text || null
      this.emit('roster', this.list())
    }
    this.emit('event', { who: name, kind: kind === 'note' ? 'charNote' : 'charStatus', text })
    return true
  }

  /** 구독 한도 상한을 %로 설정한다. null 이면 제한 없음. */
  setUsageCap(name, pct) {
    const c = this.chars.get(name)
    if (!c) throw new Error(`캐릭터가 없습니다: ${name}`)
    const n = Number(pct)
    c.maxUsagePct = Number.isFinite(n) && n > 0 ? n : null
    this.#persist()
    this.emit('roster', this.list())
  }

  setLook(name, look) {
    const c = this.chars.get(name)
    if (!c) throw new Error(`캐릭터가 없습니다: ${name}`)
    c.look = look ?? null
    this.#persist()
    this.emit('roster', this.list())
  }

  /**
   * 이름 바꾸기. --name 은 프로세스를 띄울 때 정해지므로, 깨어 있으면
   * 재웠다가 다시 띄워야 다른 세션이 부르는 주소까지 실제로 바뀐다.
   * 대화 기록은 sessionId 에 붙어 있어 그대로 남는다.
   */
  async rename(name, to) {
    const c = this.chars.get(name)
    if (!c) throw new Error(`캐릭터가 없습니다: ${name}`)
    const next = String(to ?? '').trim()
    if (!next) throw new Error('이름이 필요합니다')
    if (next === name) return false
    if (this.chars.has(next)) throw new Error(`이미 있는 이름입니다: ${next}`)
    if (c.state === 'working' || c.state === 'starting' || c.state === 'blocked') {
      throw new Error('작업 중에는 이름을 바꿀 수 없습니다. 끝난 뒤나 재운 뒤에 바꿔주세요.')
    }
    const wasAwake = c.state !== 'asleep'
    if (wasAwake) await c.sleep()
    // 자리를 지킨 채 열쇠만 바꾼다 — 안 그러면 맵 끝으로 밀려 방 순서가 튄다
    const entries = [...this.chars.entries()]
    c.name = next
    this.chars.clear()
    for (const [k, v] of entries) this.chars.set(k === name ? next : k, v)
    this.#persist()
    this.emit('renamed', { from: name, to: next })
    this.emit('roster', this.list())
    if (wasAwake) c.wake()
    return true
  }

  wake(name) { this.chars.get(name)?.wake() }
  async sleep(name) { await this.chars.get(name)?.sleep() }

  async shutdown() {
    clearInterval(this.timer)
    await Promise.all([...this.chars.values()].map(c => c.sleep()))
  }

  // ── 내부 ────────────────────────────────────────────

  #assertNew(name) {
    if (!name?.trim()) throw new Error('이름이 필요합니다')
    // --name 이 곧 주소이므로 고유해야 한다
    if (this.chars.has(name)) throw new Error(`이미 있는 이름입니다: ${name}`)
  }

  #attach(def) {
    const c = new Character(def)
    c.on('event', ev => {
      if (ev.kind === 'rateLimit') {
        const changed = this.usage.fiveHour !== ev.fiveHour || this.usage.sevenDay !== ev.sevenDay
        this.usage = {
          fiveHour: ev.fiveHour, sevenDay: ev.sevenDay,
          fiveHourResetsAt: ev.fiveHourResetsAt, sevenDayResetsAt: ev.sevenDayResetsAt,
        }
        if (changed) this.emit('usage', this.usage)
      }
      this.emit('event', { who: c.name, ...ev })
    })
    c.on('state', () => this.emit('roster', this.list()))
    c.on('sessionId', () => { this.#persist(); this.emit('roster', this.list()) })
    this.chars.set(c.name, c)
    this.#persist()
    this.emit('roster', this.list())
    return c.snapshot()
  }

  #persist() {
    store.save({
      characters: [...this.chars.values()].map(c => ({
        name: c.name, cwd: c.cwd, model: c.model, effort: c.effort,
        permissionMode: c.permissionMode, gate: c.gate,
        maxUsagePct: c.maxUsagePct, look: c.look, sessionId: c.sessionId,
      })),
    })
  }

  #reap() {
    const now = Date.now()
    for (const c of this.chars.values()) {
      if (this.keepAwake(c.name)) continue        // 예약이 걸린 캐릭터는 안 재운다
      if (c.isAwake && c.state === 'idle' && now - c.lastActiveAt > IDLE_SLEEP_MS) {
        c.sleep().catch(() => {})
      }
    }
  }
}
