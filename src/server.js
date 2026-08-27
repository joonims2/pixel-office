// 진입점: 정적 서빙 + REST + WebSocket
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync, mkdirSync, readdirSync, readFileSync, appendFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, extname, dirname, normalize as normPath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { networkInterfaces } from 'node:os'
import { Roster } from './roster.js'
import * as config from './config.js'
import { indexSessions, recentFolders } from './sessions.js'
import { listDirs, isUsableDir } from './browse.js'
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
    .map(({ id, name, look, x, y, dir, say, jumpSeq }) =>
      ({ id, name, look, x, y, dir, say, jumpSeq }))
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

// 새로고침·서버 재시작 후에도 대화가 남도록 캐릭터별 이벤트를 보관한다.
// 메모리 링버퍼 + 디스크 append.
const LOG_CAP = 600
const LOG_DIR = join(STATE_DIR, 'logs')
const logs = new Map()   // who -> events[]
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
    } catch {}
  }
}

function remember(ev) {
  if (!ev.who) return
  if (!KEEP.has(ev.kind)) return
  const arr = logs.get(ev.who) ?? []
  arr.push(ev)
  if (arr.length > LOG_CAP) arr.splice(0, arr.length - LOG_CAP)
  logs.set(ev.who, arr)
  try {
    appendFileSync(logFile(ev.who), JSON.stringify(ev) + '\n')
  } catch (e) {
    if (!warnedLogWrite) { warnedLogWrite = true; console.warn('기록을 디스크에 못 남겼습니다:', e.message) }
  }
}

/** 이름이 바뀌면 쌓아둔 기록도 새 이름으로 따라간다 */
function renameLogs(from, to) {
  const evs = (logs.get(from) ?? []).map(ev => ({ ...ev, who: to }))
  logs.delete(from)
  if (evs.length) logs.set(to, evs)
  try { rmSync(logFile(from), { force: true }) } catch {}
  try {
    if (evs.length) writeFileSync(logFile(to), evs.map(e => JSON.stringify(e)).join('\n') + '\n')
  } catch {}
}

function forgetLogs(who) {
  logs.delete(who)
  try { rmSync(logFile(who), { force: true }) } catch {}
}
const KEEP = new Set(['text', 'tool', 'toolResult', 'peerMessage', 'channelMessage', 'sent', 'error', 'permissionRequest', 'permissionResolved', 'gateBlocked', 'gateGaveUp', 'charNote', 'retry', 'compacted', 'usageCapped'])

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
      const ok = roster.toolReport(m.who, m.kind, String(m.text ?? '').slice(0, 200))
      return json(res, ok ? 200 : 404, { ok })
    }
    if (p === '/api/sessions') return json(res, 200, indexSessions())
    if (p === '/api/recent') return json(res, 200, recentFolders())
    if (p === '/api/roster') return json(res, 200, roster.list())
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

roster.on('event', ev => { remember(ev); broadcast({ type: 'event', ...ev }) })
roster.on('roster', list => broadcast({ type: 'roster', roster: list }))
roster.on('usage', u => broadcast({ type: 'usage', usage: u }))

wss.on('connection', (ws, req) => {
  const u = new URL(req.url ?? '/ws', 'http://x')
  const deny = denyReason(req.socket.remoteAddress, tokenOf(req, u))
  if (deny) { ws.close(deny === 'closed' ? 4403 : 4401, deny); return }
  clients.add(ws)
  const c = config.get()
  ws.send(JSON.stringify({ type: 'access', lanEnabled: c.lanEnabled, token: c.token, addresses: lanAddresses(), port: PORT }))
  ws.send(JSON.stringify({ type: 'roster', roster: roster.list() }))
  ws.send(JSON.stringify({ type: 'seats', def: c.seats, byCwd: c.seatsByCwd }))
  ws.send(JSON.stringify({ type: 'usage', usage: roster.usage }))
  ws.send(JSON.stringify({ type: 'replay', logs: Object.fromEntries(logs) }))

  const id = `g${++guestSeq}`
  guests.set(ws, { id, name: null, look: null, x: null, y: null, dir: 1, say: '', jumpSeq: 0, at: Date.now(), ready: false })
  ws.send(JSON.stringify({ type: 'youAre', id }))
  pushGuests()

  ws.on('message', raw => {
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
          g.at = Date.now()
          g.ready = g.x != null && g.y != null   // 자리를 알려야 남들 화면에 나타난다
          pushGuests()
          break
        }
        case 'say':        roster.say(m.to, m.text); break
        case 'permission': roster.answerPermission(m.who, m.requestId, m.behavior, m.message); break
        case 'gate':       roster.setGate(m.who, m.gate); break
        case 'usageCap':   roster.setUsageCap(m.who, m.maxUsagePct); break
        case 'look':       roster.setLook(m.who, m.look); break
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
          broadcast({ type: 'access', lanEnabled: c.lanEnabled, token: c.token, addresses: lanAddresses(), port: PORT })
          break
        }
        case 'regenToken': {
          // 값이 바뀌므로 예전 쿠키를 들고 있던 기기는 자동으로 막힌다
          config.regenerateToken()
          const c = config.get()
          broadcast({ type: 'access', lanEnabled: c.lanEnabled, token: c.token, addresses: lanAddresses(), port: PORT })
          break
        }
        case 'wake':       roster.wake(m.who); break
        case 'sleep':      roster.sleep(m.who); break
        case 'remove':     roster.remove(m.who); forgetLogs(m.who); break
        case 'rename': {
          const from = m.who, to = String(m.name ?? '').trim()
          roster.rename(from, to)
            .then(ok => { if (ok) { renameLogs(from, to); broadcast({ type: 'renamed', from, to }) } })
            .catch(fail)
          break
        }
        case 'addExisting': roster.addExisting(m); break
        case 'addNew': {
          if (!isUsableDir(m.cwd)) throw new Error(`쓸 수 없는 폴더입니다: ${m.cwd}`)
          roster.addNew(m)
          break
        }
        default: throw new Error(`알 수 없는 요청: ${m.type}`)
      }
    } catch (e) { fail(e) }
  })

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

server.listen(PORT, '0.0.0.0', () => {
  const c = config.get()
  console.log('')
  console.log(`  픽셀 오피스  →  http://localhost:${PORT}`)
  if (c.lanEnabled) {
    console.log('  ⚠  외부 접속 켜짐 — 같은 와이파이의 기기가 접속할 수 있습니다.')
    for (const ip of lanAddresses()) console.log(`     http://${ip}:${PORT}/?t=${c.token}`)
  } else {
    console.log('  외부 접속 꺼짐 — 헤더의 스위치로 켤 수 있습니다.')
  }
  console.log(`\n  캐릭터 ${roster.list().length}명 로드됨\n`)
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    console.log('\n캐릭터들을 재우는 중...')
    await roster.shutdown()
    process.exit(0)
  })
}
