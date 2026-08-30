// 진입점: 정적 서빙 + REST + WebSocket
import { checkNode } from './node-check.js'
if (!checkNode()) process.exit(1)

import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync, mkdirSync, readdirSync, readFileSync, appendFileSync, writeFileSync, rmSync, statSync } from 'node:fs'
import { join, extname, dirname, normalize as normPath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { networkInterfaces } from 'node:os'
import { Roster } from './roster.js'
import { Schedules } from './schedules.js'
import { authStatus, looksLikeLoginPrompt, LOGIN_CMD } from './auth-check.js'
import { openTerminal } from './open-terminal.js'
import * as config from './config.js'
import { indexSessions, recentFolders } from './sessions.js'
import { listDirs, safeDir } from './browse.js'
import { trimEvent } from './logcap.js'
import { readConversation, transcriptPath, mergeLog, CONV_KINDS } from './transcript.js'
import { touch as touchAppRecord, backfill as backfillAppRecord, successorOf } from './app-record.js'
import { STATE_DIR } from './paths.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PUBLIC = join(ROOT, 'public')
const PORT = Number(process.env.PORT ?? 4300)
// 항상 모든 인터페이스에 바인딩하되, 외부 접속은 런타임 토글 + 토큰으로 막는다.
// 이렇게 하면 서버를 다시 띄우지 않고 UI 에서 켜고 끌 수 있다.
const isLoopback = addr => /^(::ffff:)?127\.|^::1$|^localhost$/.test(String(addr ?? ''))

/**
 * 요청이 들고 온 암호. 주소의 ?t= 가 우선이고, 없으면 쿠키를 본다.
 * <link>·<script>·import 에는 쿼리가 안 붙어서 쿠키가 없으면 원격에서 앱이 못 뜬다.
 */
function tokenOf(req, url) {
  const q = url?.searchParams?.get('t')
  if (q) return q
  const m = /(?:^|;\s*)po_t=([^;]+)/.exec(req.headers.cookie ?? '')
  return m ? decodeURIComponent(m[1]) : null
}

/**
 * 브라우저가 보낸 가구 목록을 믿지 않고 걸러 낸다.
 * 좌표는 논리 px 이고, 어떤 방도 사무실 전체보다 크지 않으므로 넉넉히 잡아도 이 범위면 된다.
 */
function cleanDecor(items) {
  if (!Array.isArray(items)) return []
  const out = []
  for (const v of items) {
    const id = String(v?.id ?? '')
    if (!/^[a-zA-Z0-9]{1,32}$/.test(id)) continue
    const n = (x) => Math.max(-4000, Math.min(4000, Math.round(Number(x) || 0)))
    out.push({ id, x: n(v?.x), y: n(v?.y) })
    if (out.length >= 200) break
  }
  return out
}

/** @returns {null | 'closed' | 'badToken'} 거부 사유 */
function denyReason(remoteAddress, token) {
  if (isLoopback(remoteAddress)) return null          // 이 컴퓨터는 언제나 통과
  const c = config.get()
  if (!c.lanEnabled) return 'closed'
  if (token !== c.token) return 'badToken'
  return null
}
// 캐릭터가 띄우는 office MCP 서버가 되돌아올 주소. 포트가 바뀌어도 따라간다.
process.env.PO_URL = `http://127.0.0.1:${PORT}/api/tool`

const roster = new Roster()

// ── 예약 ────────────────────────────────────────────────
// 클로드 코드의 예약(CronCreate·ScheduleWakeup)은 그 프로세스 메모리에만 살아서
// 캐릭터를 재우는 순간 사라진다. 그래서 오피스가 대신 들고 있는다.
const schedules = new Schedules({ roster })

// 계정 한도가 얼마나 차면 멈출지. 100 으로 두면 마지막 작업이 중간에 잘린다.
const LIMIT_STOP = 0.95
const LIMIT_WARN = 0.80

/** 지금 계정 한도에 걸려 있나 — 걸려 있으면 {window, until} */
function limitState() {
  const u = roster.usage
  const now = Date.now()
  // 초기화 시각이 지났으면 이미 풀린 것으로 본다.
  // 사용량은 살아 있는 claude 프로세스의 rate_limit_event 로만 오는데, 한도 때문에
  // 전부 멈춰 두면 그 소식을 들을 길이 없다. 그래서 시각을 보고 우리가 먼저 푼다 —
  // 아직 안 풀렸다면 다음 실행이 다시 한도에 걸려 도로 잠긴다.
  const over = (util, resetsAt) =>
    util != null && util >= LIMIT_STOP && !(resetsAt && now > resetsAt * 1000)

  if (over(u?.sevenDay, u?.sevenDayResetsAt)) {
    return { window: 'sevenDay', until: u.sevenDayResetsAt ? u.sevenDayResetsAt * 1000 : null }
  }
  if (over(u?.fiveHour, u?.fiveHourResetsAt)) {
    return { window: 'fiveHour', until: u.fiveHourResetsAt ? u.fiveHourResetsAt * 1000 : null }
  }
  return null
}

/** 화면에 보낼 한도 상태. 한도는 계정 전체가 나눠 쓰므로 캐릭터별이 아니라 하나뿐이다. */
function limitOut() {
  const st = limitState()
  return {
    stopPct: LIMIT_STOP, warnPct: LIMIT_WARN,
    over: st,
    waiting: st ? schedules.waitingCount() : 0,
  }
}

// ── 로그인 ──────────────────────────────────────────────
// 오피스는 claude 를 프로그램 모드로 띄운다. 로그인이 안 돼 있으면 캐릭터 채팅창에
// "please run /login" 만 뜨는데, 그 /login 은 대화형 터미널 전용이라 여기서는 못 돈다.
// 그래서 우리가 먼저 알아채고, 밖에 터미널을 띄워 준다.
let auth = { state: 'unknown', text: '' }

function refreshAuth() {
  const before = auth.state
  auth = authStatus()
  if (auth.state !== before) broadcast({ type: 'auth', ...auth, cmd: LOGIN_CMD })
  return auth
}
setInterval(refreshAuth, 60_000).unref?.()

// 재우면 예약이 죽으므로, 예약이 걸린 캐릭터는 유휴 잠자기에서 빼 준다
roster.keepAwake = name => schedules.hasFor(name)
// 캐릭터가 없어지거나 이름이 바뀌면 예약도 따라간다
roster.on('removed', name => { if (schedules.removeOwner(name)) broadcastSchedules() })
roster.on('renamed', ({ from, to }) => { if (schedules.renameOwner(from, to)) broadcastSchedules() })

function broadcastSchedules() {
  broadcast({ type: 'schedules', items: schedules.list(), limit: limitOut() })
}

/** 캐릭터가 자기 예약을 만지는 통로. who 는 오피스가 붙여 준 이름이라 위조할 수 없다. */
function handleCharSchedule(m) {
  const who = String(m.who ?? '')
  if (!roster.get(who)) return { ok: false, text: '오피스에 없는 캐릭터입니다' }

  if (m.kind === 'list_my_schedules') {
    const mine = schedules.list().filter(it => it.who === who)
    if (!mine.length) return { ok: true, text: '걸린 예약이 없습니다.' }
    const lines = mine.map(it =>
      `${it.id}  ${it.when}  ${it.enabled ? '' : '(꺼짐) '}${it.nextRunAt ? `다음 ${new Date(it.nextRunAt).toLocaleString('ko-KR')}` : ''}  ${it.note || it.prompt.slice(0, 40)}`)
    return { ok: true, text: `예약 ${mine.length}건\n` + lines.join('\n') }
  }

  if (m.kind === 'cancel_schedule') {
    const it = schedules.items.find(x => x.id === String(m.id ?? ''))
    if (!it || it.who !== who) return { ok: false, text: '내 예약 중에 그 id 가 없습니다' }
    schedules.remove(it.id)
    broadcastSchedules()
    return { ok: true, text: '지웠습니다.' }
  }

  // schedule_self
  try {
    const after = Number(m.after_minutes)
    const hasAfter = Number.isFinite(after)
    if (hasAfter && (after < 1 || after > 10080)) {
      return { ok: false, text: 'after_minutes 는 1~10080(7일) 사이여야 합니다' }
    }
    const item = schedules.add({
      who,
      cron: hasAfter ? null : m.cron,
      fireAt: hasAfter ? Date.now() + after * 60_000 : null,
      prompt: m.prompt,
      note: m.note,
    })
    broadcastSchedules()
    wakeScheduled()
    const when = item.fireAt
      ? new Date(item.fireAt).toLocaleString('ko-KR')
      : `${item.cron} (다음 ${new Date(item.nextRunAt).toLocaleString('ko-KR')})`
    return { ok: true, text: `예약했습니다. id=${item.id} · ${when}\n이 예약은 파일로 남아서 내가 종료돼도 살아남습니다.` }
  } catch (e) {
    return { ok: false, text: String(e?.message ?? e) }
  }
}

/**
 * 예약이 걸린 캐릭터를 깨워 둔다.
 * "안 재운다" 만으로는 부족하다 — 서버를 다시 켜면 전부 asleep 로 시작하기 때문에,
 * 켤 때 한 번 깨워 두지 않으면 예약 시각이 와도 아무도 없다.
 * 한도에 걸려 있는 동안에는 깨우지 않는다.
 */
function wakeScheduled() {
  if (limitState()) return
  for (const name of schedules.whoHas()) {
    const c = roster.get(name)
    if (c && !c.isAwake) roster.wake(name)
  }
}

// 한도는 살아 있는 프로세스에서만 소식이 오므로, 시각이 지나 풀렸는지는 우리가 세어야 한다
setInterval(() => {
  const before = JSON.stringify(schedules.limited)
  const now = limitState()
  schedules.setLimited(now)
  if (JSON.stringify(now) !== before) {
    broadcastSchedules()
    if (!now) wakeScheduled()      // 풀렸다 — 기다리던 캐릭터를 다시 깨운다
  }
}, 30_000).unref?.()
schedules.on('change', () => broadcastSchedules())
schedules.on('fired', ({ who, at }) => broadcast({ type: 'scheduleFired', who, at }))
const clients = new Set()

// 접속한 기기들. 서로의 캐릭터가 보이도록 위치를 중계한다.
// 서버는 저장하지 않는다 — 연결이 끊기면 그 사람도 사라진다.
const guests = new Map()   // ws -> { id, name, look, x, y, dir, say, jumpSeq, at, ready }
let guestSeq = 0
const GUEST_STALE = 30_000   // 30초 넘게 소식이 없으면 나간 것으로 본다

/** 위치를 한 번이라도 보낸, 살아있는 접속자만 */
function guestList() {
  const now = Date.now()
  return [...guests.values()]
    .filter(g => g.ready && now - g.at < GUEST_STALE)
    .map(({ id, name, look, x, y, dir, say, jumpSeq, throwSeq, throwKind, throwDir }) =>
      ({ id, name, look, x, y, dir, say, jumpSeq, throwSeq, throwKind, throwDir }))
}
function reapGuests() {
  const now = Date.now()
  let gone = false
  for (const [ws, g] of guests) {
    if (now - g.at > GUEST_STALE) { guests.delete(ws); gone = true }
  }
  return gone
}
function pushGuests() {
  broadcast({ type: 'guests', guests: guestList() })
}
setInterval(() => { if (reapGuests()) pushGuests() }, 10_000)

// 자는 동안 앱·터미널에서 한 대화를 주기적으로 끌어온다.
// 깨어 있을 때는 자기 stdout 이 이미 실시간이라 굳이 건드리지 않는다 —
// 전사 서명(mtime:size)이 안 바뀌면 파일을 읽지도 않으므로 비용은 stat 두 번뿐이다.
setInterval(() => {
  if (!clients.size) return
  for (const c of roster.list()) {
    if (c.state !== 'asleep') continue
    if (syncLog(c.name, c.sessionId)) {
      broadcast({ type: 'replayOne', who: c.name, log: logs.get(c.name) ?? [] })
    }
  }
}, 4000)

// 새로고침·서버 재시작 후에도 대화가 남도록 캐릭터별 이벤트를 보관한다.
// 메모리 링버퍼 + 디스크 append.
const LOG_CAP = 600
const LOG_DIR = join(STATE_DIR, 'logs')
const logs = new Map()   // who -> events[]
// who -> 그 파일에 쌓여 있는 줄 수. LOG_DIR 과 같이 위에 둔다 —
// loadLogs() 가 여기에 값을 넣으므로 아래에 두면 TDZ 로 조용히 깨진다
const appended = new Map()
let warnedLogWrite = false

const logFile = who => join(LOG_DIR, encodeURIComponent(who) + '.jsonl')

// LOG_DIR 선언 뒤에 불러야 한다 — 앞에서 부르면 TDZ 로 조용히 실패해
// 디스크에 기록이 하나도 안 남는다
loadLogs()

function loadLogs() {
  try { mkdirSync(LOG_DIR, { recursive: true }) } catch {}
  let files = []
  try { files = readdirSync(LOG_DIR).filter(f => f.endsWith('.jsonl')) } catch { return }
  for (const f of files) {
    const who = decodeURIComponent(f.replace(/\.jsonl$/, ''))
    try {
      const lines = readFileSync(join(LOG_DIR, f), 'utf8').split('\n').filter(Boolean)
      const evs = lines.slice(-LOG_CAP).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
      if (evs.length) logs.set(who, evs)
      appended.set(who, lines.length)
    } catch {}
  }
}

// 이벤트 하나의 크기 상한. 예전엔 LOG_CAP 으로 건수만 막아서, 큰 파일을 Read 한
// toolResult 하나가 수백 KB씩 그대로 들어왔다 — 캐릭터마다 600건이 메모리에 남고
// 디스크에 쌓이고, 접속·새로고침마다 replay 로 전부 다시 직렬화돼 나갔다.
// toolResult 는 4000 이면 안전하다 — app.js 의 fillTool 이 어차피 4000자만 그린다.
// 반대로 text·sent·peerMessage 는 전문을 렌더하므로 넉넉히 잡아야
// 라이브 화면과 새로고침 화면이 어긋나지 않는다.
function remember(ev) {
  if (!ev.who) return
  if (!KEEP.has(ev.kind)) return
  // 시각이 없으면 전사에서 읽어온 대화와 섞을 수가 없다
  const kept = { ...trimEvent(ev), at: ev.at ?? Date.now() }
  const arr = logs.get(ev.who) ?? []
  arr.push(kept)
  if (arr.length > LOG_CAP) arr.splice(0, arr.length - LOG_CAP)
  logs.set(ev.who, arr)
  try {
    // 파일은 append 라 링버퍼와 달리 끝없이 자란다. 2×LOG_CAP 을 넘으면
    // 메모리에 남은 것만으로 다시 써서(renameLogs 와 같은 방식) 압축한다
    const n = (appended.get(ev.who) ?? 0) + 1
    if (n > LOG_CAP * 2) {
      writeFileSync(logFile(ev.who), arr.map(e => JSON.stringify(e)).join('\n') + '\n')
      appended.set(ev.who, arr.length)
    } else {
      appendFileSync(logFile(ev.who), JSON.stringify(kept) + '\n')
      appended.set(ev.who, n)
    }
  } catch (e) {
    if (!warnedLogWrite) { warnedLogWrite = true; console.warn('기록을 디스크에 못 남겼습니다:', e.message) }
  }
}

/** 이름이 바뀌면 쌓아둔 기록도 새 이름으로 따라간다 */
function renameLogs(from, to) {
  const evs = (logs.get(from) ?? []).map(ev => ({ ...ev, who: to }))
  logs.delete(from)
  appended.delete(from)
  if (evs.length) { logs.set(to, evs); appended.set(to, evs.length) }
  try { rmSync(logFile(from), { force: true }) } catch {}
  try {
    if (evs.length) writeFileSync(logFile(to), evs.map(e => JSON.stringify(e)).join('\n') + '\n')
  } catch {}
}

// 전사에는 있고 오피스에는 없는 대화 — 앱·터미널에서 한 말이 여기 해당한다.
// 오피스 로그는 여태 자기가 띄운 프로세스의 stdout 만 봤기 때문에,
// 같은 세션이라도 다른 데서 한 말은 파일에만 있고 화면에는 영영 안 나왔다.
const syncSig = new Map()   // who -> 전사 파일 서명 (안 바뀌었으면 다시 안 읽는다)

/**
 * 캐릭터의 대화 기록을 전사 파일 기준으로 다시 맞춘다.
 * 대화는 전사가 진실이고, 권한 요청·게이트·오류처럼 전사에 없는 것만 오피스 기록을 남긴다.
 */
function syncLog(who, sessionId) {
  if (!sessionId) return false
  const path = transcriptPath(sessionId)
  if (!path) return false
  let sig
  try { const st = statSync(path); sig = `${st.mtimeMs}:${st.size}` } catch { return false }
  if (syncSig.get(who) === sig) return false
  syncSig.set(who, sig)

  const conv = readConversation(sessionId).map(e => ({ ...e, who }))
  if (!conv.length) return false
  const merged = mergeLog(conv, logs.get(who), LOG_CAP)
  logs.set(who, merged)
  try {
    writeFileSync(logFile(who), merged.map(e => JSON.stringify(e)).join('\n') + '\n')
    appended.set(who, merged.length)
  } catch {}
  return true
}

// 대화를 다시 이어받으면(앱에서 다시 열기 등) 새 세션 파일로 옮겨간다.
// 앱은 따라가지만 오피스는 명부의 옛 세션 ID 를 붙잡고 있어서, 같은 캐릭터인 줄 알았던 것이
// 두 갈래로 갈라진다. 명부를 내보낼 때 '옮겨간 세션이 있다' 를 같이 실어 보낸다.
// 앱 레코드 27개를 매번 파싱할 이유는 없으니 30초 캐시를 둔다.
let succCache = { at: 0, map: new Map() }
function successors() {
  if (Date.now() - succCache.at < 30_000) return succCache.map
  const map = new Map()
  for (const c of roster.list()) {
    if (!c.sessionId) continue
    const next = successorOf(c.sessionId)
    if (next) map.set(c.name, next)
  }
  succCache = { at: Date.now(), map }
  return map
}

/** 명부에 '갈아탄 세션' 을 붙여 내보낸다 */
function rosterOut() {
  const succ = successors()
  return roster.list().map(c => (succ.has(c.name) ? { ...c, successor: succ.get(c.name) } : c))
}

/** 명부 전체를 전사 기준으로 맞춘다. 바뀐 게 있으면 알려준다 */
function syncAllLogs() {
  let changed = false
  for (const c of roster.list()) {
    if (syncLog(c.name, c.sessionId)) changed = true
  }
  return changed
}

function forgetLogs(who) {
  logs.delete(who)
  appended.delete(who)
  syncSig.delete(who)
  try { rmSync(logFile(who), { force: true }) } catch {}
}
const KEEP = new Set(['text', 'tool', 'toolResult', 'peerMessage', 'channelMessage', 'sent', 'error', 'permissionRequest', 'permissionResolved', 'gateBlocked', 'gateGaveUp', 'charNote', 'retry', 'compacted', 'usageCapped', 'question', 'questionAnswered'])

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' }

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  const p = url.pathname

  try {
    // 주소로 올바른 암호가 들어오면 쿠키로 남긴다 — 그래야 css·js·import 도 통과한다
    if (url.searchParams.get('t') && url.searchParams.get('t') === config.get().token) {
      res.setHeader('set-cookie',
        `po_t=${encodeURIComponent(config.get().token)}; Path=/; Max-Age=${30 * 24 * 3600}; SameSite=Strict`)
    }
    const deny = denyReason(req.socket.remoteAddress, tokenOf(req, url))
    if (deny) {
      // '/' 만 열어두면 style.css·app.js 가 401 로 막혀 깨진 화면이 뜬다.
      // 무슨 일인지 알 수 있게 안내 페이지를 내려준다.
      if (p === '/' || p === '/index.html') {
        res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' })
        return res.end(denyPage(deny))
      }
      return json(res, deny === 'closed' ? 403 : 401,
        { error: deny === 'closed' ? '외부 접속이 꺼져 있습니다' : '암호가 맞지 않습니다' })
    }

    if (p === '/api/access') {
      const c = config.get()
      return json(res, 200, { lanEnabled: c.lanEnabled, token: c.token, addresses: lanAddresses(), port: PORT })
    }
    if (p === '/api/tool' && req.method === 'POST') {
      const body = await new Promise(r => { let b = ''; req.on('data', c => (b += c)); req.on('end', () => r(b)) })
      let m; try { m = JSON.parse(body) } catch { return json(res, 400, { error: 'bad json' }) }
      // 캐릭터가 스스로 거는 예약. 자기 것만 만지게 who 를 그대로 쓴다 —
      // 남의 예약을 건드릴 방법이 없어야 한다
      if (m.kind === 'schedule_self' || m.kind === 'list_my_schedules' || m.kind === 'cancel_schedule') {
        return json(res, 200, handleCharSchedule(m))
      }
      const ok = roster.toolReport(m.who, m.kind, String(m.text ?? '').slice(0, 200))
      return json(res, ok ? 200 : 404, { ok })
    }
    if (p === '/api/login-terminal' && req.method === 'POST') {
      // 이 컴퓨터에서만. 손님이 남의 화면에 창을 띄울 수 있으면 안 된다
      if (!isLoopback(req.socket.remoteAddress)) {
        return json(res, 403, { ok: false, why: '이 컴퓨터에서만 열 수 있습니다' })
      }
      const r = await openTerminal(LOGIN_CMD, '픽셀 오피스 — 클로드 코드 로그인')
      return json(res, r.ok ? 200 : 500, { ...r, cmd: LOGIN_CMD })
    }
    if (p === '/api/sessions') return json(res, 200, indexSessions())
    if (p === '/api/recent') return json(res, 200, recentFolders())
    if (p === '/api/roster') return json(res, 200, rosterOut())
    if (p === '/api/browse') {
      return json(res, 200, listDirs(url.searchParams.get('path'), {
        showHidden: url.searchParams.get('hidden') === '1',
      }))
    }

    // 정적 파일
    const rel = p === '/' ? 'index.html' : normPath(p).replace(/^([/\\.])+/, '')
    // 개발용 UI 자가진단 스크립트. PO_DEV=1 일 때만 열어준다
    if (rel === 'ui-probe.js' && process.env.PO_DEV === '1') {
      const probe = join(ROOT, 'test', 'ui-probe.js')
      if (existsSync(probe)) {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
        return res.end(await readFile(probe))
      }
    }
    const file = join(PUBLIC, rel)
    if (!file.startsWith(PUBLIC) || !existsSync(file)) {
      res.writeHead(404); return res.end('not found')
    }
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  } catch (err) {
    json(res, 500, { error: String(err?.message ?? err) })
  }
})

// ── WebSocket ────────────────────────────────────────────
const wss = new WebSocketServer({ server, path: '/ws' })

function broadcast(msg) {
  const s = JSON.stringify(msg)
  for (const ws of clients) { if (ws.readyState === 1) ws.send(s) }
}

/**
 * 이 컴퓨터가 아닌 곳에서 붙은 소켓을 전부 끊는다.
 * denyReason() 은 HTTP 요청과 연결 시점에만 돌아서, 여기서 직접 끊지 않으면
 * 암호를 바꾸거나 외부 접속을 꺼도 이미 열린 원격 소켓은 그대로 살아
 * say·wake·remove 를 계속 보낼 수 있다.
 */
function evictRemote(code, why) {
  for (const ws of [...clients]) {
    if (isLoopback(ws.remoteAddr)) continue
    clients.delete(ws); guests.delete(ws)
    try { ws.close(code, why) } catch {}
  }
  pushGuests()
}

roster.on('event', ev => {
  remember(ev)
  // 돌다가 만료될 수도 있다. 캐릭터가 "로그인 해라" 를 흘리면 그때 다시 물어본다
  if ((ev.kind === 'text' || ev.kind === 'error') && looksLikeLoginPrompt(ev.text)) refreshAuth()
  // 턴이 끝나면 앱 목록의 '마지막 활동' 도 올려 준다. 안 그러면 오피스로만 돌린 세션이
  // 앱에서는 몇 주 전 날짜로 멈춰 있어서 목록에서 찾을 수가 없다
  if (ev.kind === 'result') {
    const c = roster.get(ev.who)
    if (c?.sessionId) touchAppRecord(c.sessionId, { turn: true })
  }
  broadcast({ type: 'event', ...ev })
})
roster.on('roster', () => broadcast({ type: 'roster', roster: rosterOut() }))
roster.on('usage', u => {
  broadcast({ type: 'usage', usage: u })
  // 한도가 차면 예약을 멈추고, 풀리면 알아서 다시 돈다
  const before = JSON.stringify(schedules.limited)
  schedules.setLimited(limitState())
  if (JSON.stringify(schedules.limited) !== before) broadcastSchedules()
})

wss.on('connection', (ws, req) => {
  const u = new URL(req.url ?? '/ws', 'http://x')
  const deny = denyReason(req.socket.remoteAddress, tokenOf(req, u))
  if (deny) { ws.close(deny === 'closed' ? 4403 : 4401, deny); return }
  ws.remoteAddr = req.socket.remoteAddress   // evictRemote 가 원격만 골라내려면 필요하다
  clients.add(ws)
  const c = config.get()
  ws.send(JSON.stringify({ type: 'access', lanEnabled: c.lanEnabled, token: c.token, addresses: lanAddresses(), port: PORT }))
  ws.send(JSON.stringify({ type: 'roster', roster: rosterOut() }))
  ws.send(JSON.stringify({ type: 'seats', def: c.seats, byCwd: c.seatsByCwd }))
  ws.send(JSON.stringify({ type: 'decor', all: c.decor ?? {} }))
  ws.send(JSON.stringify({ type: 'usage', usage: roster.usage }))
  ws.send(JSON.stringify({ type: 'schedules', items: schedules.list(), limit: limitOut() }))
  ws.send(JSON.stringify({ type: 'auth', ...auth, cmd: LOGIN_CMD }))
  // 앱·터미널에서 한 대화를 전사에서 끌어오고, 밀린 앱 날짜도 같이 채운다
  syncAllLogs()
  for (const c of roster.list()) if (c.sessionId) backfillAppRecord(c.sessionId)
  ws.send(JSON.stringify({ type: 'replay', logs: Object.fromEntries(logs) }))

  const id = `g${++guestSeq}`
  guests.set(ws, { id, name: null, look: null, x: null, y: null, dir: 1, say: '', jumpSeq: 0, at: Date.now(), ready: false })
  ws.send(JSON.stringify({ type: 'youAre', id }))
  pushGuests()

  ws.on('message', raw => {
    // 쫓아낸 소켓은 여기서 걸러야 한다. ws.close() 는 닫기 프레임을 보낼 뿐이고
    // 상대가 응답하지 않으면 소켓은 한동안 살아서 계속 메시지를 올린다 —
    // 실제로 축출 17초 뒤에 온 명령까지 그대로 실행됐다.
    if (!clients.has(ws)) return
    let m
    try { m = JSON.parse(raw) } catch { return }
    const fail = e => ws.send(JSON.stringify({ type: 'error', message: String(e?.message ?? e) }))

    try {
      switch (m.type) {
        case 'presence': {
          const g = guests.get(ws)
          if (!g) break
          if (typeof m.name === 'string') g.name = m.name.slice(0, 12)
          if (m.look && typeof m.look === 'object') g.look = m.look
          if (Number.isFinite(m.x)) g.x = m.x
          if (Number.isFinite(m.y)) g.y = m.y
          if (m.dir === 1 || m.dir === -1) g.dir = m.dir
          g.say = typeof m.say === 'string' ? m.say.slice(0, 140) : ''
          if (Number.isFinite(m.jumpSeq)) g.jumpSeq = m.jumpSeq
          if (Number.isFinite(m.throwSeq)) g.throwSeq = m.throwSeq
          if (typeof m.throwKind === 'string') g.throwKind = m.throwKind.slice(0, 24)
          if (m.throwDir === 1 || m.throwDir === -1) g.throwDir = m.throwDir
          g.at = Date.now()
          g.ready = g.x != null && g.y != null   // 자리를 알려야 남들 화면에 나타난다
          pushGuests()
          break
        }
        case 'say':        roster.say(m.to, m.text); break
        case 'permission': roster.answerPermission(m.who, m.requestId, m.behavior, m.message); break
        case 'answerQuestion': roster.answerQuestion(m.who, m.requestId, m.answers ?? {}); break
        case 'gate':       roster.setGate(m.who, m.gate); break
        case 'usageCap':   roster.setUsageCap(m.who, m.maxUsagePct); break
        case 'look':       roster.setLook(m.who, m.look); break
        case 'schedule': {
          try {
            if (m.remove) {
              if (schedules.remove(String(m.remove))) broadcastSchedules()
            } else if (m.id) {
              if (schedules.update(String(m.id), m.item ?? {})) broadcastSchedules()
            } else {
              schedules.add(m.item ?? {})
              broadcastSchedules()
              // 새로 걸린 예약이 있으면 그 캐릭터는 이제 안 잔다. 자고 있었으면 깨워 둔다.
              wakeScheduled()
            }
          } catch (e) {
            ws.send(JSON.stringify({ type: 'error', text: String(e?.message ?? e) }))
          }
          break
        }
        case 'decor': {
          const key = String(m.room ?? '').slice(0, 512)
          if (!key) break
          const c = config.get()
          const decor = { ...(c.decor ?? {}) }
          const items = cleanDecor(m.items)
          // 방이 무한정 쌓이지 않게. 이미 있던 방을 고치는 건 언제나 통과시킨다
          if (!(key in decor) && Object.keys(decor).length >= 200) break
          if (items.length) decor[key] = items
          else delete decor[key]
          config.set({ decor })
          broadcast({ type: 'decor', room: key, items })
          break
        }
        case 'seats': {
          const n = Math.max(1, Math.min(24, Number(m.seats) | 0))
          const c = config.get()
          if (m.cwd) config.set({ seatsByCwd: { ...c.seatsByCwd, [m.cwd]: n } })
          else config.set({ seats: n })
          const now = config.get()
          broadcast({ type: 'seats', def: now.seats, byCwd: now.seatsByCwd })
          break
        }
        case 'access': {
          const c = config.set({ lanEnabled: Boolean(m.lanEnabled) })
          // 끄는 것만으로는 이미 붙어 있는 원격 소켓이 안 끊긴다
          if (!c.lanEnabled) evictRemote(4403, 'lan disabled')
          broadcast({ type: 'access', lanEnabled: c.lanEnabled, token: c.token, addresses: lanAddresses(), port: PORT })
          break
        }
        case 'regenToken': {
          // 재발급 → 원격 종료 → 전송 순서를 지켜야 한다.
          // 예전 주석은 예전 쿠키를 든 기기가 알아서 막힌다고 했지만, 이미 열린 소켓은
          // 다시 검사되지 않아 살아 있었고 바로 다음 broadcast 가 쫓아내려던 그 기기에
          // 새 암호까지 배달했다. 순서가 뒤집히면 종료 직전에 새 암호가 가서 의미가 없다.
          config.regenerateToken()
          evictRemote(4401, 'token rotated')
          const c = config.get()
          broadcast({ type: 'access', lanEnabled: c.lanEnabled, token: c.token, addresses: lanAddresses(), port: PORT })
          break
        }
        // 채팅창을 펼칠 때마다 그 캐릭터만 전사와 다시 맞춘다.
        // 전사 서명(mtime:size)이 그대로면 파일을 읽지도 않아 헛돌지 않는다
        // 옮겨간 세션을 이 캐릭터가 이어받는다.
        // 자동으로 바꾸지 않는 이유: 옛 갈래에도 오피스가 쌓은 대화가 남아 있을 수 있어서,
        // 어느 쪽을 이어갈지는 사람이 정해야 한다
        case 'adoptSession': {
          const c3 = roster.get(m.who)
          if (!c3) throw new Error(`없는 캐릭터입니다: ${m.who}`)
          const next = successorOf(c3.sessionId)
          if (!next) throw new Error('갈아탄 세션이 없습니다')
          roster.setSession(m.who, next).then(() => {
            succCache = { at: 0, map: new Map() }
            syncSig.delete(m.who)
            // 버린 갈래의 대화를 먼저 비운다.
            // mergeLog 은 '전사보다 새것' 을 진행 중인 턴으로 보고 남기는데,
            // 세션을 갈아탄 직후에는 그게 버리기로 한 갈래의 대화다 —
            // 그대로 두면 옛 갈래의 마지막 대화가 새 세션 기록 끝에 붙어 버린다
            logs.set(m.who, (logs.get(m.who) ?? []).filter(e => !CONV_KINDS.has(e.kind)))
            syncLog(m.who, next)
            broadcast({ type: 'roster', roster: rosterOut() })
            broadcast({ type: 'replayOne', who: m.who, log: logs.get(m.who) ?? [] })
          }).catch(fail)
          break
        }
        case 'refreshLog': {
          const c2 = roster.get(m.who)
          if (!c2) break
          syncLog(m.who, c2.sessionId)
          ws.send(JSON.stringify({ type: 'replayOne', who: m.who, log: logs.get(m.who) ?? [] }))
          break
        }
        case 'wake':       roster.wake(m.who); break
        case 'sleep':      roster.sleep(m.who); break
        // remove 는 SIGINT 뒤 최대 8초까지 턴이 끝나기를 기다린다. 예전엔 그 전에
        // forgetLogs 를 불러서, 기다리는 동안 올라온 error·toolResult 가 방금 지운
        // 파일을 다시 만들고 다음 부팅 때 없는 캐릭터의 로그로 되살아났다.
        case 'remove':     roster.remove(m.who).then(ok => { if (ok) forgetLogs(m.who) }).catch(fail); break
        case 'rename': {
          const from = m.who, to = String(m.name ?? '').trim()
          roster.rename(from, to)
            .then(ok => { if (ok) { renameLogs(from, to); broadcast({ type: 'renamed', from, to }) } })
            .catch(fail)
          break
        }
        // 두 경로 모두 safeDir 이 돌려준 값을 쓴다. 검사만 하고 원본을 넘기면
        // `~/x/링크/../밖` 이 검사를 통과한 뒤 실제로는 홈 밖에서 claude 가 뜬다.
        // addExisting 은 예전엔 검사조차 없어서 cwd 를 아무 값으로나 보낼 수 있었다.
        case 'addExisting': {
          const cwd = safeDir(m.cwd)
          if (!cwd) throw new Error(`쓸 수 없는 폴더입니다: ${m.cwd}`)
          roster.addExisting({ ...m, cwd })
          break
        }
        case 'addNew': {
          const cwd = safeDir(m.cwd)
          if (!cwd) throw new Error(`쓸 수 없는 폴더입니다: ${m.cwd}`)
          roster.addNew({ ...m, cwd })
          break
        }
        default: throw new Error(`알 수 없는 요청: ${m.type}`)
      }
    } catch (e) { fail(e) }
  })

  // 'error' 리스너가 없으면 ws 가 올리는 프레임·프로토콜 오류를 Node 가 그대로 throw 해
  // uncaughtException 으로 오피스와 그 밑의 claude 프로세스들이 통째로 죽는다.
  // 'error' 뒤에는 'close' 가 반드시 이어지므로 pushGuests() 는 아래에 맡긴다.
  ws.on('error', () => { clients.delete(ws); guests.delete(ws) })
  ws.on('close', () => { clients.delete(ws); guests.delete(ws); pushGuests() })
})

/** 막혔을 때 보여줄 안내 — 앱 대신 이걸 내려야 깨진 화면을 안 본다 */
function denyPage(reason) {
  const closed = reason === 'closed'
  return `<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>픽셀 오피스 — 접속할 수 없습니다</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:28px;
       background:#0f1417;color:#dbe4e6;
       font:16px/1.7 -apple-system,"Apple SD Gothic Neo",system-ui,sans-serif}
  .box{max-width:460px}
  h1{font-size:20px;margin:0 0 14px}
  p{margin:0 0 12px;color:#8a9ba1}
  code{background:#1c262b;border:1px solid #26333a;border-radius:6px;
       padding:2px 7px;font:14px ui-monospace,Menlo,monospace;color:#4bb8c4;
       word-break:break-all}
  .hint{margin-top:20px;font-size:14px;color:#5d6d74}
</style>
<div class="box">
  <h1>${closed ? '외부 접속이 꺼져 있습니다' : '주소에 암호가 없습니다'}</h1>
  ${closed
    ? `<p>이 오피스를 쓰는 컴퓨터에서 <b>🔒 나만</b> 버튼을 눌러
         <b>같은 와이파이의 다른 기기 접속을 허용</b>을 켜야 합니다.</p>`
    : `<p>주소 끝에 <code>?t=암호</code> 가 붙어야 들어올 수 있습니다.
         IP 만 입력하면 이 화면이 뜹니다.</p>
       <p>오피스를 쓰는 컴퓨터에서 <b>🔓 공유 중</b> 버튼을 누르면
          <b>주소</b> 칸에 암호까지 붙은 전체 주소가 있습니다. 그걸 그대로 쓰세요.</p>`}
  <p class="hint">암호는 이 컴퓨터의 셸과 파일에 닿는 열쇠입니다. 아는 사람에게만 알려주세요.</p>
</div></html>`
}

function lanAddresses() {
  const out = []
  for (const list of Object.values(networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address)
    }
  }
  return out
}

// 이 둘은 반드시 같이 있어야 한다. wss 쪽만 달면 ws 가 http 서버에 걸어둔 자체
// 포워더 때문에 EADDRINUSE 가 로그만 찍히고 삼켜져서, listen 도 못 한 채 살아 있는
// 좀비가 된다.
wss.on('error', e => console.error('WebSocket 서버 오류:', e.message))
server.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.error(`포트 ${PORT} 가 이미 쓰이는 중입니다`); process.exit(1) }
  throw e
})

// 기본은 0.0.0.0 — 같은 와이파이의 다른 기기가 붙을 수 있어야 하기 때문이다.
// (붙는 것과 들어오는 것은 다른 문제다. 외부 접속을 켜고 암호를 맞춰야 실제로 들어온다.)
// 아예 이 컴퓨터 밖으로 안 열고 싶으면 HOST=127.0.0.1 로 띄운다.
server.listen(PORT, process.env.HOST || '0.0.0.0', () => {
  const c = config.get()
  console.log('')
  console.log(`  픽셀 오피스  →  http://localhost:${PORT}`)
  if (c.lanEnabled) {
    console.log('  ⚠  외부 접속 켜짐 — 같은 와이파이의 기기가 접속할 수 있습니다.')
    for (const ip of lanAddresses()) console.log(`     http://${ip}:${PORT}/?t=${c.token}`)
  } else {
    console.log('  외부 접속 꺼짐 — 헤더의 스위치로 켤 수 있습니다.')
  }
  const scheduled = schedules.whoHas()
  console.log(`\n  캐릭터 ${roster.list().length}명 로드됨`)
  if (scheduled.length) {
    console.log(`  예약 ${schedules.items.length}건 — ${scheduled.join(', ')} 는 깨워 둡니다`)
  }
  console.log('')
  schedules.start()
  wakeScheduled()
  const a = refreshAuth()
  if (a.state === 'out') {
    console.log('  ⚠  클로드 코드에 로그인돼 있지 않습니다. 캐릭터가 답을 못 합니다.')
    console.log(`     터미널에서 ${LOGIN_CMD} 을 돌리거나, npm run login 으로 창을 띄우세요.\n`)
  }
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    console.log('\n캐릭터들을 재우는 중...')
    await roster.shutdown()
    process.exit(0)
  })
}
