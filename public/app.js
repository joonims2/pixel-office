import { Office } from '/office.js'
import { THEMES, DEFAULT_THEME, HAIR, SKIN_TONES, drawHair, drawFloorTile, drawSprite, loadSheet,
         drawPerson, CHAR_SHEET, CHAR_SKINS, CHAR_HAIR_COLORS, CHAR_OUTFITS,
         drawDecor, DECOR_SHEET, DECOR_TILE } from '/themes.js'
import { DECOR_GROUPS } from '/decor-catalog.js'
import { THROWABLES, DEFAULT_THROW, THROW_BY_ID, drawThrowableAt } from '/throwables.js'

// 네트워크 접속용 토큰. URL 에 ?t= 로 들어오면 저장해두고 이후 요청에 붙인다.
const TOKEN = (() => {
  const q = new URLSearchParams(location.search).get('t')
  if (q) { try { localStorage.setItem('po.token', q) } catch {} 
           history.replaceState(null, '', location.pathname); return q }
  try { return localStorage.getItem('po.token') ?? '' } catch { return '' }
})()
const withToken = path => TOKEN ? path + (path.includes('?') ? '&' : '?') + 't=' + encodeURIComponent(TOKEN) : path

const $ = s => document.querySelector(s)
const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n }
// 홈 경로를 ~ 로 줄인다. macOS(/Users/이름) 와 윈도우(C:\\Users\\이름) 를 둘 다 본다
const shortPath = p => String(p ?? '')
  .replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+/, '~')
  .replace(/^\/(Users|home)\/[^/]+/, '~')

const state = {
  roster: [], active: null,
  logs: new Map(),      // name -> entries[]
  live: new Map(),      // name -> 스트리밍 중인 텍스트
  tools: new Map(),     // toolId -> DOM node
  ws: null,
  perms: new Map(),   // who -> permissionRequest
  access: null,       // {lanEnabled, token, addresses, port}
  usage: null,        // {fiveHour, sevenDay, ...} 0~1
  limit: null,        // {stopPct, warnPct, over, waiting} — 계정 전체
  auth: null,         // {state:'in'|'out'|'unknown', text, cmd} — 로그인
  schedules: [],      // 예약. 캐릭터가 스스로 걸기도 한다
  modal: { tab: 'existing', sessions: [], pickedSession: null, pickedDir: null, forCwd: null },
  targets: null,      // null = 선택된 한 명에게만, 배열 = 그 이름들에게 한 번에
}

// 손가락 조작인지 — 안내 문구와 기본 화면 구성이 달라진다
const TOUCH = matchMedia('(pointer: coarse)').matches

const office = new Office($('#office'), {
  onPick: name => {
    state.active = name; office.setActive(name); renderHead(); renderLog()
    office.walkTo(name, () => enterChat())
  },
  // 걸어가다 곁에 서면 그 캐릭터로 자동 전환 (포커스는 엔터로)
  onApproach: name => {
    if (state.active === name) { renderMode(); return }
    state.active = name
    office.setActive(name)
    renderHead(); renderLog(); renderMode()
  },
  // 빈 좌석을 누르면 그 방의 폴더로 새 캐릭터를 만든다
  onEmptySeat: cwd => openAddFor(cwd),
  onSeats: (cwd, n) => send({ type: 'seats', ...(cwd ? { cwd } : {}), seats: n }),
  // 가구를 놓거나 옮기거나 치울 때마다 그 방만 보낸다. 다른 기기도 같이 바뀐다
  onDecor: (room, items) => send({ type: 'decor', room, items }),
})

// ── 이동 모드 / 대화 모드 ────────────────────────────────
// 엔터 하나로 오간다. 빈 입력창에서 엔터를 누르면 다시 이동 모드.
// preventScroll — 포커스 때문에 사무실이 스크롤돼 잘리는 걸 막는다
function enterChat() { $('#input').focus({ preventScroll: true }) }
function leaveChat() { $('#input').blur() }
/** 지금 몇 명이 같이 보고 있는지 */
function renderGuestCount() {
  const n = office.guests.length
  const el = $('#guests')
  if (!el) return
  el.hidden = n === 0
  el.textContent = `👥 ${n + 1}`
  el.title = n ? ['나', ...office.guests.map(g => g.name || '손님')].join(', ') : ''
}

function openHelp() { renderHelp(); $('#helpModal').hidden = false }

// ── 단축키 안내 ──────────────────────────────────────────
// 처음엔 다 못 읽고, 익숙해지면 계속 자리만 먹는다.
// 한 번씩 써 본 항목부터 빠지고, 다 익히면 안내줄이 사라진다.
const HINTS = [
  { k: 'move', key: 'WASD · 화살표', what: '걷기', hint: 'WASD·화살표' },
  { k: 'jump', key: 'Space', what: '점프', hint: '스페이스 점프' },
  { k: 'pick', key: '1 … 9, 0', what: '그 번호 캐릭터에게 말 걸기', desc: '다가가지 않아도 됩니다', hint: '숫자로 캐릭터' },
  { k: 'log',  key: 'Tab', what: '대화 기록창 접기 / 펼치기', hint: '탭으로 기록창' },
  { k: 'chat', key: 'Enter', what: '대화 ↔ 이동 전환', desc: '빈 채로 엔터를 누르면 다시 움직입니다', hint: '엔터로 대화' },
  { k: 'throw', key: 'Z', what: '보고 있는 쪽으로 던지기',
    desc: '던질 것은 🎨 모양 → 던지는 것 에서 고릅니다', hint: 'Z로 던지기' },
  { k: 'decor', key: 'Esc', what: '꾸미는 중 손에 든 가구 내려놓기',
    desc: '머리글의 🪑 꾸미기 를 누르면 가구를 놓을 수 있습니다' },
  { k: 'help', key: '?', what: '이 목록 열기' },
]
const LEARN_AT = 3          // 세 번 써 보면 익힌 것으로 본다

let learned = {}
try { learned = JSON.parse(localStorage.getItem('po.learned') ?? '{}') } catch {}
const knows = k => (learned[k] ?? 0) >= LEARN_AT

function noteUse(k) {
  if (knows(k)) return
  learned[k] = (learned[k] ?? 0) + 1
  try { localStorage.setItem('po.learned', JSON.stringify(learned)) } catch {}
  renderMode()
}

/** 아직 안 익힌 것만 골라 한 줄로 */
function hintLine() {
  const left = HINTS.filter(h => h.hint && !knows(h.k)).map(h => h.hint)
  return left.length ? left.join(' · ') : ''
}

function renderHelp() {
  const box = $('#keyList'); if (!box) return
  box.innerHTML = ''
  for (const h of HINTS) {
    const dt = el('dt', null, h.key)
    const dd = el('dd', null, h.what)
    if (h.desc) dd.append(el('small', null, h.desc))
    if (knows(h.k)) { dt.classList.add('done'); dd.classList.add('done') }
    box.append(dt, dd)
  }
}

function renderMode() {
  const chatting = document.activeElement === $('#input')
  const near = office.near
  const el = $('#mode')
  if (!el) return
  const many = (state.targets ?? []).length
  if (TOUCH) {                       // 키보드가 없으니 키 안내는 소용없다
    el.textContent = chatting
      ? (many > 1 ? `${many}명에게 입력 중` : state.active ? `${state.active} 에게 입력 중` : '입력 중')
      : (state.active ? `${state.active} 선택됨 — 바닥을 탭하면 이동` : '캐릭터를 탭하면 대화 · 바닥을 탭하면 이동')
    el.classList.toggle('chatting', chatting)
    return
  }
  const tail = hintLine()
  const 누구 = many > 1 ? `${many}명에게 입력 중` : state.active ? `${state.active} 에게 입력 중` : '입력 중'
  el.textContent = chatting
    ? (tail ? `${누구} — ${tail}` : 누구)
    : near ? (tail ? `${near} 옆 — ${tail}` : `${near} 옆 — 엔터로 대화`)
    : tail
  el.hidden = !el.textContent
  el.classList.toggle('chatting', chatting)
}

// ── WebSocket ────────────────────────────────────────────
function connect() {
  const ws = new WebSocket(`ws://${location.host}${withToken('/ws')}`)
  state.ws = ws
  ws.onopen = () => { $('#conn').textContent = '● 연결됨'; $('#conn').style.color = 'var(--good)' }
  ws.onclose = e => {
    if (e.code === 4401) {
      $('#conn').textContent = '✕ 토큰 오류'; $('#conn').style.color = 'var(--bad)'
      return   // 재연결해도 소용없다
    }
    // 4403 도 4401 처럼 그냥 넘겨서, 공유를 끄면 '끊김' 만 뜬 채 1.5초마다 영원히 재시도했다.
    // 스위치를 다시 켜면 저절로 붙는 상태라 재연결은 살려두고, 사유만 정확히 알린다
    if (e.code === 4403) {
      $('#conn').textContent = '✕ 외부 접속이 꺼졌습니다 — 다시 켜지면 이어집니다'
      $('#conn').style.color = 'var(--bad)'
      setTimeout(connect, 5000)
      return
    }
    $('#conn').textContent = '○ 끊김 — 재연결 중'; $('#conn').style.color = 'var(--bad)'
    setTimeout(connect, 1500)
  }
  ws.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.type === 'roster') {
      state.roster = m.roster; renderRoster(); renderHead(); renderMode()
      for (const c of m.roster) {
        if (c.pendingPermission) state.perms.set(c.name, c.pendingPermission)
        else state.perms.delete(c.name)
      }
      showPerm()
    }
    else if (m.type === 'replay') {
      state.logs.clear(); state.tools.clear()
      for (const [who, evs] of Object.entries(m.logs ?? {})) {
        for (const ev of evs) replayOne(who, ev)
      }
      renderLog()
      renderUnread()   // 기록이 다 깔린 뒤에 세야 한다 — 명부만 왔을 때는 셀 게 없다
    }
    // 앱·터미널에서 한 대화를 전사에서 끌어와 그 캐릭터 기록만 다시 깐다.
    // 이 캐릭터 기록만 갈아끼우고 다른 캐릭터 건 그대로 둔다
    else if (m.type === 'replayOne') {
      state.logs.set(m.who, [])
      state.tools.clear()          // 전체 replay 와 같게 — 노드는 renderLog 가 다시 만든다
      for (const ev of m.log ?? []) replayOne(m.who, ev)
      if (state.active === m.who) renderLog()
      renderUnread()
    }
    else if (m.type === 'youAre') { office.setGuests(office.guests, m.id); sendPresence(true) }
    else if (m.type === 'guests') { office.setGuests(m.guests, null); renderGuestCount() }
    else if (m.type === 'renamed') { applyRename(m.from, m.to) }
    else if (m.type === 'seats') { office.setSeats({ def: m.def, byCwd: m.byCwd }) }
    else if (m.type === 'decor') {
      if (m.all) office.setDecor(m.all)
      else office.setDecorRoom(m.room, m.items)
    }
    else if (m.type === 'usage') { state.usage = m.usage; renderUsage(); renderAlerts(); renderHead() }
    else if (m.type === 'auth') { state.auth = m; renderAuth() }
    else if (m.type === 'schedules') {
      state.schedules = m.items ?? []
      state.limit = m.limit ?? null
      renderUsage(); renderLimit(); renderSchedules(); renderHead()
    }
    else if (m.type === 'access') { state.access = m; renderAccess() }
    else if (m.type === 'event') onEvent(m)
    else if (m.type === 'error') pushLog(state.active, { type: 'err', text: m.message })
  }
}
const send = m => state.ws?.readyState === 1 && state.ws.send(JSON.stringify(m))
window.__send = send   // 질문 카드처럼 지역 변수 이름이 겹치는 곳에서 쓴다

// ── 다른 기기 접속자 ─────────────────────────────────────
// 내 위치를 알리고, 남들 위치를 받아 그린다. 서버는 중계만 한다.
let lastPresence = { k: '', say: '', t: 0 }
function sendPresence(force = false) {
  const now = Date.now()
  // 사무실(월드)이 창 크기와 무관하게 고정이라, 월드 좌표를 그대로 보내면 어디서나 같은 자리다
  const m = office.me
  const b = office.meBubble
  const say = b && b.until > now ? b.text : ''
  const seq = m.jumpSeq ?? 0
  const tseq = m.throwSeq ?? 0
  const x = Math.round(m.x), y = Math.round(m.y)
  const k = `${x}|${y}|${m.dir}|${seq}|${tseq}`
  if (!force && k === lastPresence.k && say === lastPresence.say) return
  if (!force && now - lastPresence.t < 60) return               // 초당 최대 16회
  lastPresence = { k, say, t: now }
  send({ type: 'presence', name: myName(), look: myLook(),
         x, y, dir: m.dir, say, jumpSeq: seq,
         throwSeq: tseq, throwKind: office.myThrow, throwDir: m.dir })
}
setInterval(() => sendPresence(), 100)
setInterval(() => sendPresence(true), 8000)   // 가만히 있어도 살아있다고 알린다

// 새로고침·탭 닫기 때 소켓을 바로 닫는다.
// 안 그러면 브라우저가 늦게 정리해서 내 옛 캐릭터가 남들 화면에 잠시 유령으로 남는다.
addEventListener('pagehide', () => { try { state.ws?.close() } catch {} })

/** 이름이 바뀌면 이름을 열쇠로 쓰던 것들을 전부 새 이름으로 옮긴다 */
function applyRename(from, to) {
  for (const map of [state.logs, state.live, state.perms]) {
    if (map.has(from)) { map.set(to, map.get(from)); map.delete(from) }
  }
  for (const evs of state.logs.values()) for (const e of evs) if (e.who === from) e.who = to
  renameSeen(from, to)
  if (state.active === from) state.active = to
  if (state.targets) state.targets = state.targets.map(n => (n === from ? to : n))
  office.renameChar(from, to)
  pushLog(to, { type: 'sys', text: `이름이 ${from} → ${to} 로 바뀌었습니다` })
  renderHead(); renderLog(); renderMode()
}

// ── 이벤트 → 로그 ─────────────────────────────────────────
function onEvent(ev) {
  const who = ev.who
  switch (ev.kind) {
    case 'delta': {
      const cur = (state.live.get(who) ?? '') + ev.text
      state.live.set(who, cur)
      if (who === state.active) renderLive(cur)
      break
    }
    case 'text':
      state.live.delete(who)
      if (who === state.active) clearLive()
      pushLog(who, { type: 'ai', text: ev.text, parent: ev.parent, at: ev.at ?? Date.now() })
      if (!ev.parent) office.bubble(who, ev.text.replace(/\s+/g, ' ').trim())
      renderUnread()
      break
    case 'question':
      pushLog(who, { type: 'ask', id: ev.requestId, questions: ev.questions, at: ev.at ?? Date.now() })
      office.bubble(who, '물어볼 게 있어요')
      renderUnread()
      break
    case 'questionAnswered':
      // 답한 카드는 더 이상 누를 수 없게 표시만 남긴다
      for (const e of logOf(who)) if (e.type === 'ask' && e.id === ev.requestId) e.answered = ev.text
      if (who === state.active) renderLog()
      break
    case 'tool':
      pushLog(who, { type: 'tool', id: ev.id, name: ev.name, input: ev.input, parent: ev.parent })
      break
    case 'toolResult':
      fillTool(who, ev)
      break
    case 'peerMessage':
      pushLog(who, { type: 'peer', from: ev.from, text: ev.text })
      office.bubble(who, `← ${ev.from}: ${ev.text}`)
      break
    case 'channelMessage':
      pushLog(who, { type: 'peer', from: `채널:${ev.server ?? '?'}`, text: ev.text })
      break
    case 'result':
      state.live.delete(who)
      if (who === state.active) { clearLive(); renderHead() }
      if (ev.isBudgetExceeded) {
        pushLog(who, { type: 'err', text: `예산 상한 도달 — 캐릭터가 멈췄습니다. 헤더의 예산을 올리거나 다시 깨우세요.` })
        office.bubble(who, '예산 상한 도달')
      } else if (ev.isError) {
        pushLog(who, { type: 'err', text: `턴 실패: ${ev.subtype}` })
      }
      break
    case 'stderr':
      if (/error|fail|denied/i.test(ev.text)) pushLog(who, { type: 'sys', text: ev.text })
      break
    case 'error':
      pushLog(who, { type: 'err', text: ev.text })
      break
    case 'permissionRequest':
      pushLog(who, { type: 'sys', text: `권한 요청: ${ev.displayName ?? ev.toolName}` })
      state.perms.set(who, ev)
      office.bubble(who, `권한 필요: ${ev.displayName ?? ev.toolName}`)
      showPerm()
      break
    case 'permissionResolved':
      state.perms.delete(who)
      pushLog(who, { type: 'sys', text: `권한 ${ev.behavior === 'allow' ? '허용' : '거부'}됨` })
      showPerm()
      break
    case 'gateBlocked':
      pushLog(who, { type: 'sys', text: `게이트 차단: ${ev.reason}` })
      office.bubble(who, '게이트 차단 — 계속 작업')
      break
    case 'gateGaveUp':
      pushLog(who, { type: 'err', text: `게이트 포기: ${ev.reason}` })
      office.bubble(who, '미완료로 종료됨')
      break
    case 'charStatus':
      office.bubble(who, ev.text)
      break
    case 'charNote':
      pushLog(who, { type: 'sys', text: `📌 ${ev.text}` })
      office.bubble(who, ev.text)
      break
    case 'usageCapped':
      pushLog(who, { type: 'err',
        text: `구독 한도 상한 도달 (${ev.usedPct}% / ${ev.capPct}%) — 캐릭터를 재웠습니다. 상한을 올리거나 다시 깨우세요.` })
      office.bubble(who, '한도 상한 — 잠듦')
      break
    case 'compacted':
      pushLog(who, { type: 'sys', text: '컨텍스트가 자동 압축됐습니다' })
      office.bubble(who, '컨텍스트 압축')
      break
    case 'retry':
      pushLog(who, { type: 'sys', text: `API 재시도 ${ev.attempt ?? '?'}/${ev.max ?? '?'} (${ev.error ?? ''})` })
      break
    case 'sent':
      break
    case 'closed':
      state.live.delete(who)
      if (who === state.active) clearLive()
      break
  }
}

/** 서버가 보관한 과거 이벤트를 로그로 되살린다 (렌더는 나중에 한 번) */
function replayOne(who, ev) {
  const L = logOf(who)
  switch (ev.kind) {
    case 'sent':       L.push({ type: 'me', text: ev.text }); break
    case 'text':       L.push({ type: 'ai', text: ev.text, parent: ev.parent, at: ev.at ?? null }); break
    case 'question':   L.push({ type: 'ask', id: ev.requestId, questions: ev.questions, at: ev.at ?? null }); break
    case 'questionAnswered': {
      const a = L.find(x => x.type === 'ask' && x.id === ev.requestId)
      if (a) a.answered = ev.text
      break
    }
    case 'tool':       L.push({ type: 'tool', id: ev.id, name: ev.name, input: ev.input, parent: ev.parent }); break
    case 'toolResult': {
      const t = L.find(x => x.type === 'tool' && x.id === ev.id)
      if (t) { t.result = ev.text; t.isError = ev.isError }
      break
    }
    case 'peerMessage':    L.push({ type: 'peer', from: ev.from, text: ev.text }); break
    case 'channelMessage': L.push({ type: 'peer', from: `채널:${ev.server ?? '?'}`, text: ev.text }); break
    case 'error':          L.push({ type: 'err', text: ev.text }); break
    case 'permissionRequest':  L.push({ type: 'sys', text: `권한 요청: ${ev.displayName ?? ev.toolName}` }); break
    case 'permissionResolved': L.push({ type: 'sys', text: `권한 ${ev.behavior === 'allow' ? '허용' : '거부'}됨` }); break
    case 'gateBlocked':        L.push({ type: 'sys', text: `게이트 차단: ${ev.reason}` }); break
    case 'gateGaveUp':         L.push({ type: 'err', text: `게이트 포기: ${ev.reason}` }); break
    case 'charNote':           L.push({ type: 'sys', text: `📌 ${ev.text}` }); break
    case 'compacted':          L.push({ type: 'sys', text: '컨텍스트가 자동 압축됐습니다' }); break
    // onEvent 쪽을 그대로 복붙해 pushLog·office.bubble 을 쓰다가, 재연결할 때마다 며칠 전 한도 초과가
    // 말풍선으로 다시 떴다. 리플레이는 다른 case 처럼 L.push 만 하고 렌더는 나중에 한 번
    case 'usageCapped':        L.push({ type: 'err', text: `구독 한도 상한 도달 (${ev.usedPct}% / ${ev.capPct}%) — 캐릭터를 재웠습니다. 상한을 올리거나 다시 깨우세요.` }); break
  }
}

function logOf(name) {
  if (!state.logs.has(name)) state.logs.set(name, [])
  return state.logs.get(name)
}
function pushLog(name, entry) {
  if (!name) return
  logOf(name).push(entry)
  if (name === state.active) appendEntry(entry)
}

// ── 안 읽은 답변 ─────────────────────────────────────────
// 말풍선은 6초면 사라진다. 자리를 비운 사이에 답이 왔는지 알 길이 없어서
// 답한 줄도 모르고 계속 기다리게 된다. 캐릭터 옆에 안 읽은 개수를 달아 둔다.
// 언제까지 봤는지를 저장해 두므로 새로고침해도 안 사라진다.
let lastSeen = new Map()
try {
  const raw = JSON.parse(localStorage.getItem('po.seen') ?? '{}')
  lastSeen = new Map(Object.entries(raw))
} catch {}

function saveSeen() {
  try { localStorage.setItem('po.seen', JSON.stringify(Object.fromEntries(lastSeen))) } catch {}
}

/** 그 캐릭터의 안 읽은 답변 수 (서브에이전트가 낸 건 세지 않는다) */
function unreadOf(name) {
  const since = lastSeen.get(name) ?? 0
  let n = 0
  for (const e of logOf(name)) {
    if (e.type !== 'ai' || e.parent) continue
    if ((e.at ?? 0) > since) n++
  }
  return n
}

/** 지금 그 캐릭터의 기록이 눈에 보이는가 — 보이면 읽은 것으로 친다 */
const logVisible = name =>
  name === state.active && !layout.classList.contains('folded')

/** 보고 있는 캐릭터는 읽음 처리하고, 오피스에 개수를 넘긴다 */
function renderUnread() {
  if (state.active && logVisible(state.active)) {
    const now = Date.now()
    if ((lastSeen.get(state.active) ?? 0) < now) { lastSeen.set(state.active, now); saveSeen() }
  }
  const m = new Map()
  for (const c of state.roster) {
    const n = unreadOf(c.name)
    if (n > 0) m.set(c.name, n)
  }
  office.setUnread(m)
}

/** 이름이 바뀌면 읽은 시점도 따라간다 */
function renameSeen(from, to) {
  if (lastSeen.has(from)) { lastSeen.set(to, lastSeen.get(from)); lastSeen.delete(from); saveSeen() }
}

// ── 로그 렌더 ────────────────────────────────────────────
// 기록을 턴 단위로 접는다.
// 예전엔 글과 도구 호출이 같은 높이로 줄줄이 쌓여서, '무엇을 시켰더니 → 무엇을 썼고 →
// 어떻게 됐다' 의 구조가 안 보였다. 길어지면 스크롤로만 따라가야 했다.
// 한 턴 = 내가 한 말 하나 + 그에 딸린 전부. 지난 턴은 접고 지금 턴만 펴 둔다.
let curTurn = null        // 지금 쌓아 넣을 .turn-body

/**
 * 내가 한 말로 새 턴을 연다. 직전 턴은 접는다.
 * label 을 주면 그 글자를 요약으로 쓴다 (첫 발화 이전 조각을 묶을 때).
 */
function startTurn(text, label) {
  const log = $('#log')
  const prev = log.querySelector('details.turn[open]:last-of-type')
  if (prev) prev.open = false

  const d = el('details', 'turn'); d.open = !label
  const sum = el('summary')
  sum.append(el('span', label ? 'q pre' : 'q',
    label ?? ((text ?? '').replace(/\s+/g, ' ').slice(0, 90) || '(빈 메시지)')))
  sum.append(el('span', 'n', ''))
  d.append(sum)
  const body = el('div', 'turn-body')
  d.append(body)
  log.append(d)
  curTurn = body
  return body
}

/** 턴 요약에 '도구 N개' 를 갱신한다 — 접힌 채로도 무슨 일이 있었는지 보이게 */
function markTurn(body) {
  const d = body?.parentElement
  if (!d) return
  const n = d.querySelectorAll('details.tool').length
  const tag = d.querySelector('summary .n')
  if (tag) tag.textContent = n ? `도구 ${n}개` : ''
}

function appendEntry(e) {
  const log = $('#log')
  if (e.type === 'me') { startTurn(e.text); return }
  let node
  if (e.type === 'tool') {
    node = el('details', 'tool')
    const arg = Object.values(e.input ?? {})[0]
    const brief = typeof arg === 'string' ? arg.slice(0, 70) : ''
    node.append(el('summary', null, `${e.parent ? '↳ ' : ''}${e.name}${brief ? '  ' + brief : ''}`))
    const body = el('div', 'body')
    const args = el('div'); args.append(el('b', null, '인자 '), document.createTextNode(JSON.stringify(e.input, null, 1)))
    body.append(args)
    node.append(body)
    state.tools.set(e.id, node)
  } else if (e.type === 'ask') {
    node = renderAsk(e)
  } else if (e.type === 'peer') {
    node = el('div', 'msg peer', `← ${e.from}: ${e.text}`)
  } else {
    node = el('div', `msg ${e.type === 'me' ? 'me' : e.type === 'ai' ? 'ai' : e.type === 'err' ? 'err' : 'sys'}`,
      (e.parent ? '↳ ' : '') + e.text)
  }
  const stick = logStick || atBottom(log)
  ;(curTurn ?? log).append(node)
  markTurn(curTurn)
  if (stick) { logStick = true; toBottom(log) }
}

/**
 * 선택질문 카드. 권한 요청과 달리 control_request 로 안 오고 평범한 도구로 오기 때문에,
 * 특별 취급을 안 하면 '일하는 중' 인 채로 영영 서 있는 것처럼 보였다.
 */
function renderAsk(e) {
  const box = el('div', 'ask' + (e.answered ? ' done' : ''))
  const who = state.active
  const 고름 = new Map()      // 질문 → 고른 답(들)

  for (const q of e.questions ?? []) {
    const row = el('div', 'ask-q')
    if (q.header) row.append(el('div', 'h', q.header))
    row.append(el('div', 't', q.question))
    const opts = el('div', 'ask-opts')
    for (const o of q.options ?? []) {
      const b = el('button', 'ask-opt')
      b.append(el('span', 'l', o.label))
      if (o.description) b.append(el('span', 'd', o.description))
      b.disabled = !!e.answered
      b.onclick = () => {
        if (q.multiSelect) {
          const set = 고름.get(q.question) ?? new Set()
          set.has(o.label) ? set.delete(o.label) : set.add(o.label)
          고름.set(q.question, set)
          b.classList.toggle('on', set.has(o.label))
        } else {
          고름.set(q.question, new Set([o.label]))
          for (const sib of opts.children) sib.classList.remove('on')
          b.classList.add('on')
        }
        send.disabled = 고름.size < (e.questions ?? []).length
      }
      opts.append(b)
    }
    row.append(opts)
    box.append(row)
  }

  if (e.answered) {
    box.append(el('div', 'ask-done', e.answered))
    return box
  }

  const foot = el('div', 'ask-foot')
  const send2 = window.__send ?? (() => {})   // 위쪽 send 와 이름이 겹치지 않게
  const send = el('button', 'btn primary', '이걸로 답하기')
  send.disabled = true
  send.onclick = () => {
    // 여러 개 고르는 질문은 배열로 보내야 클로드가 제대로 읽는다
    const answers = {}
    for (const [q, set] of 고름) {
      const multi = (e.questions ?? []).find(x => x.question === q)?.multiSelect
      answers[q] = multi ? [...set] : [...set][0]
    }
    send2({ type: 'answerQuestion', who, requestId: e.id, answers })
    send.disabled = true
    send.textContent = '보냈습니다'
  }
  foot.append(el('span', 'muted', '고르면 그대로 답이 갑니다. 직접 쓰고 싶으면 아래 입력줄을 쓰세요.'))
  foot.append(send)
  box.append(foot)
  return box
}

function fillTool(who, ev) {
  const entry = logOf(who).find(x => x.type === 'tool' && x.id === ev.id)
  if (entry) { entry.result = ev.text; entry.isError = ev.isError }
  const node = state.tools.get(ev.id)
  if (!node) return
  const body = node.querySelector('.body')
  const r = el('div'); r.style.marginTop = '7px'
  r.append(el('b', null, ev.isError ? '오류 ' : '결과 '), document.createTextNode((ev.text ?? '').slice(0, 4000)))
  const log = $('#log')
  const stick = logStick || atBottom(log)
  body.append(r)
  if (stick) { logStick = true; toBottom(log) }
}

function renderLive(text) {
  let n = $('#liveBubble')
  if (!n) { n = el('div', 'msg ai'); n.id = 'liveBubble'; (curTurn ?? $('#log')).append(n) }
  const log = $('#log')
  const stick = logStick || atBottom(log)
  n.textContent = text
  if (stick) { logStick = true; toBottom(log) }
}
const clearLive = () => $('#liveBubble')?.remove()

// ── 기록창 바닥 고정 ─────────────────────────────────────
// 툴 결과는 appendEntry 가 스크롤한 '뒤에' 채워지고, 창 크기가 바뀌면
// scrollTop 은 그대로라 바닥에서 밀려난다. 그래서 따로 붙잡아 준다.
const NEAR_BOTTOM = 60
let logStick = true
function atBottom(el) { return el.scrollHeight - el.clientHeight - el.scrollTop <= NEAR_BOTTOM }
function toBottom(el) { el.scrollTop = el.scrollHeight }
$('#log').addEventListener('scroll', () => { logStick = atBottom($('#log')) })
// 접었다 펴거나 창 크기가 바뀌어도 보고 있던 위치를 지킨다
new ResizeObserver(() => { if (logStick) requestAnimationFrame(() => toBottom($('#log'))) })
  .observe($('#log'))

function renderLog() {
  const log = $('#log'); log.innerHTML = ''; state.tools.clear()
  curTurn = null
  if (!state.active) return
  const entries = logOf(state.active)
  // 기록은 전사 꼬리에서 오므로 첫 사용자 발화보다 앞선 조각이 남는다.
  // 그냥 두면 맨 위가 주인 없는 더미로 보인다 — 접어서 한 줄로 만든다
  if (entries.length && entries[0].type !== 'me') startTurn(null, '이전 기록')
  for (const e of entries) {
    appendEntry(e)
    if (e.type === 'tool' && e.result != null) fillTool(state.active, { id: e.id, text: e.result, isError: e.isError })
  }
  const live = state.live.get(state.active)
  if (live) renderLive(live)
  // 툴 결과까지 다 채운 뒤에 내려야 진짜 바닥이다
  logStick = true
  requestAnimationFrame(() => toBottom(log))
  renderUnread()      // 펼쳐서 보고 있으면 여기서 읽음 처리된다
}

// ── 로스터 → 오피스 ──────────────────────────────────────
function renderRoster() {
  office.setRoster(state.roster)
  office.setActive(state.active)
  renderAlerts()
  renderUnread()
}

/**
 * 헤더 첫 층 — 손이 필요한 것만.
 * 예전엔 '구독 55%' 같은 상시 숫자와 '+캐릭터 추가' 버튼이 같은 무게로 한 줄에 있어서,
 * 정작 캐릭터가 권한을 물으며 멈춰 있어도 헤더에서는 티가 안 났다.
 * 평소에는 비어 있고, 비어 있으면 자리도 안 먹는다.
 */
function renderAlerts() {
  const box = $('#alerts')
  if (!box) return
  box.innerHTML = ''

  const chip = (cls, text, title, onClick) => {
    const b = el('button', `alert ${cls}`, text)
    b.title = title
    b.onclick = onClick
    box.append(b)
  }

  // ① 권한을 묻거나 멈춘 캐릭터 — 사람이 답해야 다시 움직인다
  // 오류가 기다림보다 급하므로 앞으로 보낸다 — 눌렀을 때 가는 곳도 이 순서를 따른다
  // 물어보는 캐릭터는 아래 '물어봅니다' 알림이 따로 맡는다.
  // 여기서도 세면 같은 캐릭터가 '✋ 멈춤' 과 '? 물어봅니다' 로 두 번 뜬다
  const stuck = state.roster.filter(c => (c.state === 'blocked' || c.state === 'error') && !c.pendingQuestion)
    .sort((a, b) => (a.state === 'error' ? 0 : 1) - (b.state === 'error' ? 0 : 1))
  if (stuck.length) {
    const first = stuck[0]
    const 오류 = first.state === 'error'
    const 표 = 오류 ? '⚠' : '✋'
    chip(오류 ? 'bad' : 'warn',
      stuck.length === 1 ? `${표} ${first.name}` : `${표} ${stuck.length}명 멈춤`,
      stuck.map(c => `${c.name} — ${c.state === 'error' ? '오류' : '기다리는 중'}`).join('\n') + '\n눌러서 이동',
      () => pickByName(first.name))
  }

  // ② 물어보는 캐릭터 — 골라 줘야 넘어간다
  const 묻는중 = state.roster.filter(c => c.pendingQuestion)
  if (묻는중.length) {
    const f = 묻는중[0]
    chip('warn',
      묻는중.length === 1 ? `? ${f.name} 물어봅니다` : `? ${묻는중.length}명 물어봅니다`,
      묻는중.map(c => `${c.name} — ${c.pendingQuestion.questions?.[0]?.question ?? '고를 게 있습니다'}`).join('\n')
        + '\n눌러서 답하러 가기',
      () => pickByName(f.name))
  }

  // ③ 대화가 새 세션으로 옮겨간 캐릭터.
  // 앱에서 대화를 다시 이어받으면 새 세션 파일로 옮겨가는데, 오피스가 옛 세션을 붙잡고 있으면
  // 앱에서 하는 대화와 오피스가 하는 대화가 서로 다른 갈래로 갈라진다
  const 옮겨감 = state.roster.filter(c => c.successor)
  if (옮겨감.length) {
    const f = 옮겨감[0]
    chip('warn',
      옮겨감.length === 1 ? `⇄ ${f.name} 대화가 옮겨감` : `⇄ ${옮겨감.length}명 대화가 옮겨감`,
      옮겨감.map(c => `${c.name} — 앱에서 이 대화를 이어받아 새 세션(${c.successor.slice(0, 8)})으로 옮겼습니다.\n`
        + '오피스는 아직 옛 세션을 보고 있어 앱에서 한 대화가 안 보입니다.').join('\n')
        + '\n눌러서 그 캐릭터로 이동',
      () => pickByName(f.name))
  }

  // ④ 구독 한도 — 60% 넘을 때만 나온다. 그 아래는 알 필요가 없다
  const u = state.usage
  if (u?.fiveHour != null && u.fiveHour > 0.6) {
    const pct = (u.fiveHour * 100).toFixed(0)
    const reset = u.fiveHourResetsAt
      ? new Date(u.fiveHourResetsAt * 1000).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
      : null
    chip(u.fiveHour > 0.85 ? 'bad' : 'warn',
      `구독 ${pct}%`,
      `5시간 한도를 ${pct}% 썼습니다.` + (reset ? `\n${reset} 에 초기화됩니다.` : ''),
      () => {})
  }
}

// 상태를 사람 말로. 화면에 영어 상태값이 그대로 나오고 있었다
const STATE_WORD = {
  asleep: '자는 중', starting: '깨우는 중', idle: '쉬는 중',
  working: '일하는 중', blocked: '기다리는 중', error: '오류',
}

function renderHead() {
  const c = state.roster.find(x => x.name === state.active)
  applyFold()   // 선택이 바뀌는 길목이 여러 개라, 접힘은 여기서 한 번에 다시 잡는다
  const head = $('#chatHead'); head.innerHTML = ''
  const can = !!c || sendTargets().length > 0
  $('#input').disabled = !can; $('#send').disabled = !can
  renderTarget()
  const many = sendTargets()
  if (!c) {
    head.append(el('span', 'muted', many.length
      ? `${many.length}명에게 보냅니다 — 기록은 캐릭터를 골라야 보입니다`
      : '캐릭터를 선택하세요'))
    return
  }

  // 사람 말로 쓴다. 예전엔 `<이름> idle <폴더> <세션해시> ctx 440%` 처럼 늘어놨는데
  // 세션 해시는 읽을 일이 없고, ctx 440% 는 100%를 넘는 퍼센트라 뜻을 알 수 없었다
  head.append(el('strong', null, c.name))
  const st = el('span', 'st', STATE_WORD[c.state] ?? c.state)
  st.style.color = c.state === 'error' ? 'var(--bad)'
    : c.state === 'blocked' ? 'var(--warn)'
    : c.state === 'working' ? 'var(--accent)'
    : c.state === 'asleep' ? 'var(--faint)' : 'var(--ink)'
  head.append(st)

  // 윈도우 경로도 잘라야 한다 — '/' 로만 자르면 C:\\... 가 통째로 한 조각이다
  const short = c.cwd.split(/[/\\]/).filter(Boolean).slice(-2).join('/')
  const dir = el('span', null, short)
  // 세션 해시는 여기 넣어 둔다 — 평소엔 볼 일이 없고 물어볼 때만 필요하다
  dir.title = c.cwd + (c.sessionId ? `\n세션 ${c.sessionId}` : '')
  head.append(dir)

  // 예약 — 표식에는 자리가 없어 짧게밖에 못 쓴다. 정확한 시각과 남은 시간은 여기에 적는다
  const mine = (state.schedules ?? []).filter(it => it.who === c.name && it.enabled && it.nextRunAt != null)
  if (mine.length) {
    const next = Math.min(...mine.map(it => it.nextRunAt))
    const held = Boolean(state.limit?.over)
    const when = new Date(next).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    const chip = el('span', 'st', held
      ? `⏸ 예약 ${mine.length}건 — 한도가 풀리면 재개`
      : `⏰ 다음 예약 ${when} (${untilText(next) || '곧'})`)
    chip.style.color = held ? 'var(--warn)' : 'var(--dim)'
    chip.title = mine.map(it => `${it.when} · ${it.note || it.prompt.slice(0, 40)}`).join('\n')
      + '\n\n예약이 걸린 캐릭터는 재우지 않습니다.'
    head.append(chip)
  }

  // 맥락 — 마지막 요청이 실제로 들고 간 양이라 창 크기와 바로 비교된다.
  // 예전엔 한 턴의 여러 요청을 합친 값을 창으로 나눠서 440% 같은 게 나왔다
  if (c.contextTokens && c.contextWindow) {
    const pct = (c.contextTokens / c.contextWindow) * 100
    const m = el('span', null, pct >= 75 ? `맥락 ${pct.toFixed(0)}% — 곧 압축됩니다` : `맥락 ${pct.toFixed(0)}%`)
    if (pct >= 90) m.style.color = 'var(--bad)'
    else if (pct >= 75) m.style.color = 'var(--warn)'
    m.title = `${Math.round(c.contextTokens / 1000)}천 / ${Math.round(c.contextWindow / 1000)}천 토큰\n`
      + '가득 차면 클로드가 앞부분을 요약해 자리를 만듭니다 (자동 압축)'
    head.append(m)
  }

  if (c.successor) {
    const w = el('span', null, '⇄ 대화가 옮겨감')
    w.style.color = 'var(--warn)'
    w.title = `앱에서 이 대화를 이어받아 새 세션(${c.successor.slice(0, 8)})으로 옮겼습니다.\n`
      + '오피스는 아직 옛 세션을 보고 있어서, 앱에서 한 대화가 여기 안 보입니다.'
    head.append(w)
  }
  if (c.permissionMode && c.permissionMode !== 'auto') head.append(el('span', null, `🔒${c.permissionMode}`))
  {
    // 무엇의 몇 퍼센트인지 밝힌다. 예전엔 그냥 '한도 4.0%' 였다
    const used = (c.usageShare ?? 0) * 100
    const cap = c.maxUsagePct ?? null
    const u = el('span', null, cap ? `이 캐릭터 몫 ${used.toFixed(1)}/${cap}%` : `이 캐릭터 몫 ${used.toFixed(1)}%`)
    if (cap && used > cap * 0.8) u.style.color = 'var(--warn)'
    u.title = '이 캐릭터가 깨어난 뒤 늘어난 구독 사용률입니다 (5시간 창 기준, 근사).\n'
      + '다른 창에서 클로드를 쓰면 그 몫도 여기 섞입니다.'
    head.append(u)
  }
  if (c.queued) head.append(el('span', null, `보낼 말 ${c.queued}개 대기`))

  const acts = el('div', 'acts')
  // 글씨 크기 — 사람마다 편한 게 다르다. 브라우저 확대와 달리 사무실은 안 건드린다
  {
    const 작게 = el('button', 'btn', '가－')
    작게.title = '기록 글씨 작게'
    작게.onclick = () => bumpFont(-1)
    const 크게 = el('button', 'btn', '가＋')
    크게.title = '기록 글씨 크게'
    크게.onclick = () => bumpFont(+1)
    acts.append(작게, 크게)
  }
  if (c.successor) {
    const b = el('button', 'btn on', '새 세션 이어받기')
    b.title = '앱이 옮겨간 새 세션을 이 캐릭터가 이어받습니다.\n'
      + '옛 세션의 대화는 파일에 그대로 남지만, 앞으로는 새 세션을 이어갑니다.\n'
      + '깨어 있으면 잠깐 재웠다가 새 세션으로 다시 띄웁니다.'
    b.onclick = async () => {
      const ok = await confirmBox(
        `${c.name} — 새 세션 이어받기`,
        `앱에서 이 대화를 이어받아 새 세션(${c.successor.slice(0, 8)})으로 옮겼습니다.\n`
        + '이어받으면 앱에서 한 대화가 여기 보이고, 앞으로는 새 세션을 이어갑니다.\n\n'
        + '옛 세션에 오피스가 쌓은 대화는 파일에 남지만 더는 이어가지 않습니다.')
      if (ok) send({ type: 'adoptSession', who: c.name })
    }
    acts.append(b)
  }
  const bSleep = el('button', 'btn', c.state === 'asleep' ? '깨움' : '재움')
  bSleep.onclick = () => send({ type: c.state === 'asleep' ? 'wake' : 'sleep', who: c.name })
  const bName = el('button', 'btn', '이름')
  bName.title = '다른 세션이 이 캐릭터를 부를 때 쓰는 주소입니다'
  bName.onclick = async () => {
    const v = await askText({
      title: `${c.name} — 이름 바꾸기`,
      desc: '다른 세션이 부르는 주소이자 세션 제목입니다. 오피스 안에서 겹치면 안 됩니다.\n'
          + '터미널·데스크톱 앱의 세션 목록에서도 이 이름으로 바뀝니다.\n'
          + '대화 기록은 그대로 남습니다. 깨어 있으면 잠깐 다시 띄웁니다.',
      value: c.name,
    })
    if (v === null) return
    const next = v.trim()
    if (!next || next === c.name) return
    send({ type: 'rename', who: c.name, name: next })
  }
  const bDel = el('button', 'btn', '내보냄')
  bDel.onclick = async () => {
    if (!await confirmBox(`${c.name} 내보내기`,
      '오피스에서만 뺍니다. 세션 파일과 대화 기록은 그대로 남고, 나중에 다시 데려올 수 있습니다.')) return
    send({ type: 'remove', who: c.name }); state.active = null; renderLog()
  }
  const bGate = el('button', 'btn', c.gate?.file || c.gate?.command ? '게이트✓' : '게이트')
  bGate.title = '완료 조건을 못 채우면 캐릭터가 자리를 뜨지 못하게 합니다'
  bGate.onclick = async () => {
    const v = await askText({
      title: `${c.name} — 완료 게이트`,
      desc: '작업 폴더 기준 상대경로. 이 파일이 생길 때까지 캐릭터가 자리를 뜨지 못합니다.\n비우면 게이트를 끕니다.  (예: output/final.mp4)',
      value: c.gate?.file ?? '',
    })
    if (v === null) return
    send({ type: 'gate', who: c.name, gate: v.trim() ? { file: v.trim(), maxRetries: 3 } : null })
  }
  const bCap = el('button', 'btn', c.maxUsagePct != null ? `\u{1F6D1}${c.maxUsagePct}%` : '\u{1F6D1}없음')
  bCap.title = '이 캐릭터가 쓸 수 있는 구독 한도 상한. 넘으면 자동으로 재웁니다.'
  bCap.onclick = async () => {
    const v = await askText({
      title: `${c.name} — 구독 한도 상한`,
      desc: '이 캐릭터가 한 번 깨어나서 쓸 수 있는 5시간 한도의 비율(%)입니다.\n' +
            '넘으면 자동으로 재웁니다. 비우면 제한 없음.\n\n' +
            '예: 10 → 5시간 한도의 10%까지',
      value: c.maxUsagePct != null ? String(c.maxUsagePct) : '',
    })
    if (v === null) return
    const n = v.trim() === '' ? null : Number(v)
    if (n !== null && (!Number.isFinite(n) || n <= 0 || n > 100)) return
    send({ type: 'usageCap', who: c.name, maxUsagePct: n })
  }
  acts.append(bCap, bGate, bName, bSleep, bDel); head.append(acts)
}

// ── 입력 ────────────────────────────────────────────────
const input = $('#input')
input.addEventListener('input', () => {
  input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 180) + 'px'
  updateSlash()
})
input.addEventListener('keydown', e => {
  // 한글·일본어 입력기가 글자를 조합하는 중의 Enter 는 '조합 확정'이지 전송이 아니다.
  // 이걸 안 막으면 "…있어 쥐" 를 칠 때 조합 확정 Enter 가 먼저 전송되고,
  // 확정된 마지막 글자만 빈 입력창에 남아 그것만 다시 보내진다.
  if (e.isComposing || e.keyCode === 229) return

  const menu = $('#slash')
  if (!menu.hidden) {
    const items = [...menu.children]
    const i = items.findIndex(x => x.classList.contains('on'))
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      items[i]?.classList.remove('on')
      const n = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length
      items[n]?.classList.add('on'); items[n]?.scrollIntoView({ block: 'nearest' })
      return
    }
    // stopPropagation 이 없어서, pickSlash 가 메뉴를 감춘 직후 window 의 Tab 분기가 기록창까지 접었다
    if (e.key === 'Tab' || (e.key === 'Enter' && i >= 0)) { e.preventDefault(); e.stopPropagation(); pickSlash(items[i]?.textContent); return }
    if (e.key === 'Escape') { menu.hidden = true; return }
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    e.stopPropagation()       // 아래 window 핸들러가 곧바로 다시 포커스를 잡지 않도록
    if (input.value.trim()) doSend()
    else leaveChat()          // 빈 상태로 엔터 → 다시 움직일 수 있게
  }
  if (e.key === 'Escape') { input.blur() }
})
input.addEventListener('focus', renderMode)
input.addEventListener('blur', renderMode)

// ── 단축키 ───────────────────────────────────────────────
const typingNow = () => {
  const a = document.activeElement
  return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)
}
const modalOpen = () => !$('#modal').hidden || !$('#themeModal').hidden
  || !$('#accessModal').hidden || !$('#permModal').hidden || !$('#askModal')?.hidden
  || !$('#helpModal')?.hidden

/** 숫자 키로 지목한다. 1~9 그리고 0 은 열 번째 */
/** 이름으로 골라 바로 말을 걸 수 있는 상태로 만든다 (숫자키·헤더 알림이 같이 쓴다) */
function pickByName(name) {
  const c = state.roster.find(x => x.name === name)
  if (!c) return false
  state.targets = null              // 한 명을 지목하면 여러 명 선택은 푼다
  state.active = c.name
  office.setActive(c.name)
  renderHead(); renderLog(); renderMode()
  enterChat()                       // 다가가지 않아도 바로 말을 걸 수 있게
  return true
}

function pickByIndex(n) {
  const c = state.roster[n - 1]
  return c ? pickByName(c.name) : false
}

window.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return
  if (modalOpen()) return

  // 탭 — 기록창 접기/펴기. 슬래시 자동완성 중일 때는 그쪽이 먼저다
  if (e.key === 'Tab' && $('#slash').hidden) {
    e.preventDefault()
    noteUse('log')
    $('#toggleChat').click()
    return
  }

  // ? — 단축키 전체 목록. 안내줄이 사라진 뒤에도 여기로 다시 볼 수 있다
  if (e.key === '?' && !typingNow()) {
    e.preventDefault()
    noteUse('help')
    openHelp()
    return
  }

  if (typingNow()) return           // 아래는 이동 모드에서만

  // 엔터 — 옆에 선 캐릭터와 대화
  if (e.key === 'Enter') {
    if (!state.active) return
    e.preventDefault()
    noteUse('chat')
    enterChat()
    return
  }

  // 숫자 — 캐릭터 지목
  if (/^[0-9]$/.test(e.key)) {
    const n = e.key === '0' ? 10 : Number(e.key)
    if (pickByIndex(n)) { noteUse('pick'); e.preventDefault() }
  }
})

function updateSlash() {
  const menu = $('#slash')
  const c = state.roster.find(x => x.name === state.active)
  const v = input.value
  if (!c || !v.startsWith('/') || v.includes(' ') || !c.slashCommands?.length) { menu.hidden = true; return }
  const q = v.slice(1).toLowerCase()
  const hits = c.slashCommands.filter(s => s.toLowerCase().includes(q)).slice(0, 40)
  if (!hits.length) { menu.hidden = true; return }
  menu.innerHTML = ''
  hits.forEach((s, i) => {
    const d = el('div', i === 0 ? 'on' : '', '/' + s)
    d.onclick = () => pickSlash('/' + s)
    menu.append(d)
  })
  menu.hidden = false
}
function pickSlash(text) {
  if (!text) return
  input.value = text + ' '
  $('#slash').hidden = true
  input.focus({ preventScroll: true })
}

// ── 보낼 대상 ────────────────────────────────────────────
/** 지금 명령이 갈 캐릭터들. 여러 명을 골라두면 한 번에 나간다 */
function sendTargets() {
  const live = new Set(state.roster.map(c => c.name))
  const picked = (state.targets ?? []).filter(n => live.has(n))
  if (picked.length) return picked
  return state.active && live.has(state.active) ? [state.active] : []
}

function renderTarget() {
  const btn = $('#target')
  const t = sendTargets()
  const multi = (state.targets ?? []).length > 1
  btn.classList.toggle('multi', multi)
  // 버튼처럼 보이게 — 이름만 있으면 그냥 글자로 보여서 아무도 안 누른다
  const label = !t.length ? '대상 고르기'
    : t.length === 1 ? t[0]
    : t.length === state.roster.length ? `전체 ${t.length}명`
    : `${t.length}명`
  btn.innerHTML = ''
  btn.append(el('span', 'to', '→'), el('span', 'nm', label), el('span', 'caret', '▾'))
  btn.title = t.length ? `보낼 대상: ${t.join(', ')}\n눌러서 바꾸기` : '눌러서 보낼 캐릭터를 고르세요'
}

function renderTargetPicker() {
  const box = $('#targetPicker'); box.innerHTML = ''
  if (!state.roster.length) { box.append(el('div', 'hint', '캐릭터가 없습니다.')); return }
  const picked = new Set(state.targets ?? [])
  const all = picked.size === state.roster.length

  const row = (mark, label, sub, onClick) => {
    const d = el('div', 'row2')
    d.append(el('span', 'mark', mark), el('span', null, label))
    if (sub) d.append(el('span', 'sub', sub))
    d.onclick = onClick
    box.append(d)
  }
  row(all ? '✓' : '', '전체', `${state.roster.length}명`, () => {
    state.targets = all ? null : state.roster.map(c => c.name)
    renderTarget(); renderTargetPicker()
  })
  box.append(el('div', 'sep'))
  state.roster.forEach((c, i) => {
    const on = picked.size ? picked.has(c.name) : c.name === state.active
    row(on ? '✓' : '', `${i < 10 ? (i + 1) % 10 + ' ' : ''}${c.name}`, c.state, () => {
      const next = new Set(picked.size ? picked : (state.active ? [state.active] : []))
      next.has(c.name) ? next.delete(c.name) : next.add(c.name)
      if (next.size === 1) {                 // 한 명이면 그냥 그 캐릭터를 선택한 것
        state.targets = null
        state.active = [...next][0]
        office.setActive(state.active)
        renderHead(); renderLog()
      } else {
        state.targets = next.size ? [...next] : null
      }
      renderTarget(); renderTargetPicker(); renderMode()
    })
  })
  box.append(el('div', 'sep'), el('div', 'hint', '자는 캐릭터는 명령을 받으면 깨어납니다.'))
}

$('#target').onclick = e => {
  e.stopPropagation()
  const box = $('#targetPicker')
  box.hidden = !box.hidden
  if (!box.hidden) renderTargetPicker()
}
document.addEventListener('click', e => {
  const box = $('#targetPicker')
  if (!box.hidden && !box.contains(e.target) && e.target !== $('#target')) box.hidden = true
})

function doSend() {
  const text = input.value.trim()
  const list = sendTargets()
  if (!text || !list.length) return
  input.value = ''; input.style.height = 'auto'; $('#slash').hidden = true
  $('#targetPicker').hidden = true

  for (const to of list) {
    pushLog(to, { type: 'me', text })
    send({ type: 'say', to, text })
    office.bubble(to, '…')
  }
  office.sayMe(list.length > 1 ? `[${list.length}명에게] ${text}` : text)
  // 한 명일 때만 걸어간다. 여럿이면 전달이 먼저라 연출은 생략
  if (list.length === 1 && !office.isBeside(list[0])) office.walkTo(list[0])
  renderLog()
}
$('#send').onclick = doSend

// ── 테마 · 캐릭터 외모 ────────────────────────────────────
const themeModal = $('#themeModal')

const shadeHex = (hex, amt) => {
  const n = parseInt(hex.slice(1), 16)
  return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map(v => Math.max(0, Math.min(255, v + amt)).toString(16).padStart(2, '0')).join('')
}

function currentTheme() {
  try { return localStorage.getItem('po.theme') ?? DEFAULT_THEME } catch { return DEFAULT_THEME }
}
function applyTheme(id) {
  office.setTheme(id)
  try { localStorage.setItem('po.theme', id) } catch {}
  renderThemeGrid()
  if (decorOn) renderPalette()
  if (!$('#tpane-char').hidden) renderLookChips()
}

/** 테마 카드의 작은 미리보기 */
function paintThemePreview(cv, t) {
  const g = cv.getContext('2d')
  g.imageSmoothingEnabled = false
  for (let y = 0; y < cv.height / 16; y++)
    for (let x = 0; x < cv.width / 16; x++) drawFloorTile(g, t, x, y, 16)
  loadSheet(t.sheet, () => paintThemePreview(cv, t))   // 시트가 늦게 오면 다시 그린다
  drawSprite(g, t, 'plant', 62, 6, 16, 16)
  drawSprite(g, t, 'frame', 4, 2, 16, 16)

  // 오피스와 같은 순서 — 몸 → 책상 → 모니터
  const dx = 22, dy = 30, h0 = t.hues[0]
  const cx = dx + 11, cy = dy - 18
  if (!drawSprite(g, t, 'chair', cx, cy + 13, 16, 16))
    { g.fillStyle = t.chair; g.fillRect(cx + 2, cy + 20, 12, 6) }
  if (!drawPerson(g, cx, cy + 4, { hair: 'short', skin: 0, hairColor: 0 }, h0)) {
    g.fillStyle = h0; g.fillRect(cx + 2, cy + 12, 12, 9)
    g.fillStyle = SKIN_TONES[0]; g.fillRect(cx + 3, cy + 3, 10, 10)
    drawHair(g, 'short', cx, cy + 2, shadeHex(h0, -55))
  }
  if (drawSprite(g, t, 'deskL', dx - 2, dy - 1, 16, 16)) {
    drawSprite(g, t, 'deskR', dx + 14, dy - 1, 16, 16)
  } else {
    g.fillStyle = t.deskEdge; g.fillRect(dx - 2, dy + 10, 32, 4)
    g.fillStyle = t.desk; g.fillRect(dx - 2, dy, 32, 12)
    g.fillStyle = t.deskTop; g.fillRect(dx - 2, dy, 32, 3)
  }
  g.fillStyle = t.monitor; g.fillRect(dx, dy - 10, 12, 11)
  g.fillStyle = t.screenOn; g.fillRect(dx + 1, dy - 9, 10, 8)

  // 아래 줄에 머리 모양 견본
  t.hues.slice(1, 4).forEach((h, i) => {
    const x = 10 + i * 21, y = 58
    const look = { hair: ['long', 'cap', 'spiky'][i], skin: i + 1, hairColor: [2, 0, 3][i] }
    if (drawPerson(g, x, y + 4, look, h)) return
    g.fillStyle = h; g.fillRect(x + 2, y + 12, 12, 9)
    g.fillStyle = SKIN_TONES[0]; g.fillRect(x + 3, y + 3, 10, 10)
    drawHair(g, look.hair, x, y + 2, shadeHex(h, -55))
  })
}

function renderThemeGrid() {
  const grid = $('#themeGrid'); grid.innerHTML = ''
  const cur = currentTheme()
  for (const [id, t] of Object.entries(THEMES)) {
    const card = el('div', 'themecard' + (id === cur ? ' on' : ''))
    const cv = document.createElement('canvas'); cv.width = 80; cv.height = 88
    card.append(cv)
    const nm = el('div', 'nm'); nm.append(el('span', null, t.name))
    if (id === cur) nm.append(el('span', 'tick', '✓'))
    card.append(nm)
    card.onclick = () => applyTheme(id)
    grid.append(card)
    paintThemePreview(cv, t)
  }
}

// 캐릭터 외모
const ME = '나'          // 외모 목록에서 내 캐릭터를 가리키는 이름
const MY_DEFAULT = { hair: 'cap', skin: 0, hairColor: 3, hue: '#4f4f4f' }

/** 이 기기에서 쓰는 이름. 다른 접속자 화면에 이 이름으로 뜬다 */
function myName() {
  try { return localStorage.getItem('po.meName') || '' } catch { return '' }
}
function saveMyName(v) {
  try { localStorage.setItem('po.meName', v) } catch {}
  sendPresence(true)
  renderTarget()
}

/** 내 캐릭터 외모는 세션이 아니라 이 브라우저에 저장한다 */
function myLook() {
  try { return { ...MY_DEFAULT, ...JSON.parse(localStorage.getItem('po.me') || '{}') } }
  catch { return { ...MY_DEFAULT } }
}
function saveMyLook(v) {
  try { localStorage.setItem('po.me', JSON.stringify(v)) } catch {}
  office.setMyLook(v)
}
office.setMyLook(myLook())

let lookDraft = { hair: 'short', skin: 0, hairColor: 0, hue: null }
let lookTarget = null

function openLookTab() {
  const sel = $('#lookWho'); sel.innerHTML = ''
  sel.append(new Option('나 (대표님)', ME))
  for (const c of state.roster) sel.append(new Option(c.name, c.name))
  const known = n => n === ME || state.roster.some(c => c.name === n)
  sel.value = known(lookTarget) ? lookTarget : (state.active ?? ME)
  loadLook()
}
function loadLook() {
  lookTarget = $('#lookWho').value
  $('#meNameField').hidden = lookTarget !== ME
  if (lookTarget === ME) {
    $('#meName').value = myName()
    lookDraft = myLook(); renderLookChips(); return
  }
  const c = state.roster.find(x => x.name === lookTarget)
  lookDraft = { hair: 'short', skin: 0, hairColor: 0, hue: null, ...(c?.look ?? {}) }
  renderLookChips()
}

function renderLookChips() {
  const hair = $('#hairChips'); hair.innerHTML = ''
  for (const h of HAIR) {
    const b = el('button', lookDraft.hair === h.id ? 'on' : '', h.name)
    b.onclick = () => { lookDraft.hair = h.id; renderLookChips(); saveLook() }
    hair.append(b)
  }
  const skin = $('#skinChips'); skin.innerHTML = ''
  CHAR_SKINS.forEach((sk, i) => {
    const b = el('button', 'sw' + (lookDraft.skin === i ? ' on' : ''))
    b.style.background = sk.swatch; b.title = `피부 ${i + 1}`
    b.onclick = () => { lookDraft.skin = i; renderLookChips(); saveLook() }
    skin.append(b)
  })
  const hc = $('#hairColorChips'); hc.innerHTML = ''
  CHAR_HAIR_COLORS.forEach((col, i) => {
    const b = el('button', 'sw' + (lookDraft.hairColor === i ? ' on' : ''))
    b.style.background = col.swatch; b.title = col.name
    b.onclick = () => { lookDraft.hairColor = i; renderLookChips(); saveLook() }
    hc.append(b)
  })
  const hue = $('#hueChips'); hue.innerHTML = ''
  if (lookTarget !== ME) {
    const auto = el('button', lookDraft.hue == null ? 'on' : '', '방 색')
    auto.onclick = () => { lookDraft.hue = null; renderLookChips(); saveLook() }
    hue.append(auto)
  }
  for (const o of CHAR_OUTFITS) {
    const b = el('button', 'sw' + (lookDraft.hue === o.swatch ? ' on' : ''))
    b.style.background = o.swatch; b.title = o.name
    b.onclick = () => { lookDraft.hue = o.swatch; renderLookChips(); saveLook() }
    hue.append(b)
  }
  paintLookPreview()
}

function paintLookPreview() {
  const cv = $('#lookPreview'), g = cv.getContext('2d')
  const t = THEMES[currentTheme()] ?? THEMES[DEFAULT_THEME]
  g.imageSmoothingEnabled = false
  g.clearRect(0, 0, cv.width, cv.height)
  for (let y = 0; y < cv.height / 16; y++)
    for (let x = 0; x < cv.width / 16; x++) drawFloorTile(g, t, x, y, 16)
  loadSheet(CHAR_SHEET, () => paintLookPreview())
  const hue = lookDraft.hue ?? t.hues[0]
  const x = 16, y = 16
  if (!drawSprite(g, t, 'chair', x, y + 13, 16, 16)) { g.fillStyle = t.chair; g.fillRect(x + 2, y + 20, 12, 6) }
  if (drawPerson(g, x, y + 4, lookDraft, hue)) return
  g.fillStyle = hue; g.fillRect(x + 2, y + 12, 12, 9)
  g.fillRect(x, y + 14, 3, 5); g.fillRect(x + 13, y + 14, 3, 5)
  const tone = SKIN_TONES[lookDraft.skin % SKIN_TONES.length]
  g.fillStyle = tone; g.fillRect(x + 3, y + 3, 10, 10)
  g.fillStyle = shadeHex(tone, -30); g.fillRect(x + 3, y + 11, 10, 2)
  drawHair(g, lookDraft.hair, x, y + 2, shadeHex(hue, -55))
}

$('#meName').addEventListener('input', e => saveMyName(e.target.value.trim()))

const saveLook = () => {
  if (!lookTarget) return
  if (lookTarget === ME) { saveMyLook({ ...lookDraft }); sendPresence(true) }
  else send({ type: 'look', who: lookTarget, look: { ...lookDraft } })
}

// ── 꾸미기 팔레트 ───────────────────────────────────────
// 가구를 눌러 손에 들고, 사무실을 눌러 놓는다. 이미 놓은 건 끌어서 옮긴다.
// 한 번 든 가구는 계속 들려 있다 — 의자 여섯 개를 연달아 놓을 수 있게.

const palette = $('#palette')
let palGroup = 0
let decorOn = false

const PAL_HINTS = {
  idle:  '가구를 눌러 손에 들고, 사무실을 눌러 놓으세요. 이미 놓은 가구는 끌어서 옮깁니다.',
  held:  name => `${name} — 사무실을 눌러 놓으세요. 여러 번 놓을 수 있고, Esc 나 오른쪽 버튼으로 내려놓습니다.`,
  erase: '지우려는 가구를 누르세요. 다시 🧹 를 누르면 지우개가 꺼집니다.',
}

function palHint() {
  const el = $('#palHint')
  if (office.decorErase) el.textContent = PAL_HINTS.erase
  else if (office.decorHeld) {
    const it = DECOR_GROUPS.flatMap(g => g.items).find(i => i.id === office.decorHeld)
    el.textContent = PAL_HINTS.held(it?.name ?? '가구')
  } else el.textContent = PAL_HINTS.idle
  $('#palErase').classList.toggle('on', office.decorErase)
  for (const b of $('#palItems').children) b.classList.toggle('on', b.dataset.id === office.decorHeld)
}

/** 팔레트 칸 하나 — 그 테마 바닥 위에 올린 모습으로 그린다 */
function paintPalItem(cv, it) {
  const t = THEMES[currentTheme()] ?? THEMES[DEFAULT_THEME]
  const T = DECOR_TILE
  const g = cv.getContext('2d')
  g.imageSmoothingEnabled = false
  g.clearRect(0, 0, cv.width, cv.height)
  for (let y = 0; y < it.h; y++) for (let x = 0; x < it.w; x++) drawFloorTile(g, t, x, y, T)
  it.tiles.forEach((spec, i) =>
    drawDecor(g, spec, t, (i % it.w) * T, Math.floor(i / it.w) * T, T, T))
}

function renderPalette() {
  const tabs = $('#palTabs')
  tabs.innerHTML = ''
  DECOR_GROUPS.forEach((grp, i) => {
    const b = document.createElement('button')
    b.className = 'pal-tab' + (i === palGroup ? ' on' : '')
    b.textContent = grp.name
    b.onclick = () => { palGroup = i; renderPalette() }
    tabs.append(b)
  })

  const wrap = $('#palItems')
  wrap.innerHTML = ''
  for (const it of DECOR_GROUPS[palGroup].items) {
    const b = document.createElement('button')
    b.className = 'pal-item'
    b.dataset.id = it.id
    b.title = `${it.name} · ${it.w}×${it.h}칸`
    const cv = document.createElement('canvas')
    cv.width = it.w * DECOR_TILE; cv.height = it.h * DECOR_TILE
    cv.style.width = it.w * 24 + 'px'
    cv.style.height = it.h * 24 + 'px'
    paintPalItem(cv, it)
    b.append(cv, Object.assign(document.createElement('span'), { textContent: it.name }))
    // pointerdown 이라 팔레트에서 사무실로 그대로 끌어다 놓을 수 있다
    b.onpointerdown = e => {
      e.preventDefault()
      if (office.decorHeld === it.id) office.dropDecor()
      else office.holdDecor(it.id)
      palHint()
    }
    wrap.append(b)
  }
  palHint()
}

function setDecorMode(on) {
  decorOn = !!on
  palette.hidden = !decorOn
  office.setDecorMode(decorOn)
  $('#decorBtn').classList.toggle('on', decorOn)
  if (decorOn) { loadSheet(DECOR_SHEET, () => renderPalette()); renderPalette() }
}

$('#decorBtn').onclick = () => setDecorMode(!decorOn)
$('#palDone').onclick = () => setDecorMode(false)
$('#palErase').onclick = () => { office.setDecorErase(!office.decorErase); palHint() }
$('#palClear').onclick = () => {
  const n = office.decorKeys().reduce((a, k) => a + (office.decor[k]?.length ?? 0), 0)
  if (!n) return
  if (!confirm(`놓아둔 가구 ${n}개를 모두 치울까요?`)) return
  for (const k of office.decorKeys()) office.clearDecorIn(k)
}

$('#themeBtn').onclick = () => { themeModal.hidden = false; renderThemeGrid(); openLookTab() }
$('#closeTheme').onclick = $('#doneTheme').onclick = () => { themeModal.hidden = true }
themeModal.onclick = e => { if (e.target === themeModal) themeModal.hidden = true }
$('#lookWho').onchange = loadLook
document.querySelectorAll('.tab[data-ttab]').forEach(tb => tb.onclick = () => {
  document.querySelectorAll('.tab[data-ttab]').forEach(x => x.classList.toggle('on', x === tb))
  $('#tpane-office').hidden = tb.dataset.ttab !== 'office'
  $('#tpane-char').hidden = tb.dataset.ttab !== 'char'
  $('#tpane-throw').hidden = tb.dataset.ttab !== 'throw'
  if (tb.dataset.ttab === 'char') openLookTab()
  if (tb.dataset.ttab === 'throw') renderThrowChips()
})

// ── 던질 것 고르기 ──────────────────────────────────────
// 이 컴퓨터에만 저장한다. 남들에게는 던질 때 종류를 같이 실어 보낸다
function myThrow() {
  try { return THROW_BY_ID.has(localStorage.getItem('po.throw')) ? localStorage.getItem('po.throw') : DEFAULT_THROW }
  catch { return DEFAULT_THROW }
}
function setMyThrow(id) {
  office.setMyThrow(id)
  try { localStorage.setItem('po.throw', id) } catch {}
  renderThrowChips()
}
function renderThrowChips() {
  const box = $('#throwChips'); if (!box) return
  box.innerHTML = ''
  const cur = office.myThrow
  for (const it of THROWABLES) {
    const b = el('button', it.id === cur ? 'on' : null)
    b.style.cssText = 'display:flex;align-items:center;gap:7px'
    const cv = document.createElement('canvas')
    const S = 3
    cv.width = it.w * S; cv.height = it.h * S
    cv.style.cssText = `width:${it.w * S}px;height:${it.h * S}px;image-rendering:pixelated`
    drawThrowableAt(cv.getContext('2d'), it.id, 0, 0, S)
    b.append(cv, el('span', null, it.name))
    b.onclick = () => setMyThrow(it.id)
    box.append(b)
  }
}
office.setMyThrow(myThrow())

// ── 범용 입력 다이얼로그 (prompt/confirm 대체) ─────────────
function askText({ title, desc, value = '' }) {
  return new Promise(resolve => {
    const box = $('#askModal')
    $('#askTitle').textContent = title
    $('#askDesc').textContent = desc ?? ''
    $('#askDesc').hidden = !desc
    const inp = $('#askInput')
    inp.value = value
    box.hidden = false
    inp.focus(); inp.select()

    const done = v => {
      box.hidden = true
      inp.onkeydown = null; $('#askOk').onclick = null; $('#askCancel').onclick = null
      resolve(v)
    }
    $('#askOk').onclick = () => done(inp.value)
    $('#askCancel').onclick = () => done(null)
    inp.onkeydown = e => {
      if (e.key === 'Enter') { e.preventDefault(); done(inp.value) }
      if (e.key === 'Escape') { e.preventDefault(); done(null) }
    }
  })
}

async function confirmBox(title, desc) {
  const v = await askText({ title, desc: desc + '\n\n계속하려면 아래에 "예" 를 입력하세요.', value: '' })
  return v !== null && v.trim() === '예'
}

// ── 접속 허용 패널 ────────────────────────────────────────
/** 남은 시간을 사람 말로. 띠와 머리글이 같이 쓴다. */
function untilText(ms, now = Date.now()) {
  const left = ms - now
  if (!Number.isFinite(ms) || left <= 0) return ''
  const min = Math.round(left / 60000)
  if (min < 60) return `${min}분 뒤`
  const h = Math.floor(min / 60), m = min % 60
  if (h < 24) return m ? `${h}시간 ${m}분 뒤` : `${h}시간 뒤`
  return `${Math.round(h / 24)}일 뒤`
}

/** 풀리는 시각. 하루 넘게 남으면 날짜까지 적는다 — 며칠짜리 주간 한도 때문이다 */
function resetText(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return '알 수 없는 시각'
  const d = new Date(ms)
  const hhmm = d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
  if (ms - now < 20 * 3600_000 && d.getDate() === new Date(now).getDate()) return hhmm
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${'일월화수목금토'[d.getDay()]} ${hhmm}`
}

// 한도는 계정 전체가 나눠 쓴다. 그래서 캐릭터별이 아니라 헤더에 하나만 둔다.
function renderUsage() {
  const u = state.usage
  const box = $('#usageBar')
  if (!box) return
  if (!u || u.fiveHour == null) { box.innerHTML = ''; box.title = ''; return }

  const over = state.limit?.over ?? null
  const stop = state.limit?.stopPct ?? 0.95
  const warn = state.limit?.warnPct ?? 0.8
  // 초과일 때는 띠가 이미 그 얘기를 하므로 한 줄로 접는다 — 사무실의 세로를 돌려준다
  box.classList.toggle('flat', Boolean(over))
  box.innerHTML = ''

  for (const [k, val, resetsAt] of [
    ['5시간', u.fiveHour, u.fiveHourResetsAt],
    ['주간', u.sevenDay, u.sevenDayResetsAt],
  ]) {
    if (val == null) continue
    const pct = Math.min(100, Math.round(val * 100))
    const row = el('div', `ug${val >= stop ? ' bad' : val >= warn ? ' warn' : ''}`)
    row.append(el('span', 'k', k))
    const bar = el('span', 'ubar')
    const fill = el('i')
    fill.style.width = `${pct}%`
    bar.append(fill)
    row.append(bar, el('span', 'v', `${pct}%`))
    const r = resetsAt ? resetsAt * 1000 : null
    row.title = r ? `${k} 한도 ${pct}% · ${resetText(r)} 초기화` : `${k} 한도 ${pct}%`
    box.append(row)
  }
}

/** 계정 한도 띠 — 초과일 때만. 사무실도 같이 어두워진다. */
function renderLimit() {
  const bar = $('#limitBar')
  const lim = state.limit
  const over = lim?.over ?? null
  if (bar) {
    bar.hidden = !over
    if (over) {
      const name = over.window === 'sevenDay' ? '주간 한도' : '5시간 한도'
      const when = over.until ? `${resetText(over.until)} 에 풀립니다` : '언제 풀리는지 아직 모릅니다'
      const left = over.until ? untilText(over.until) : ''
      bar.innerHTML = ''
      bar.append(el('b', null, `⏸ 계정 ${name} 초과`))
      bar.append(el('span', 'sep', '—'))
      bar.append(el('span', null, left ? `${when} (${left})` : when))
      if (lim.waiting) {
        bar.append(el('span', 'sep', '·'))
        bar.append(el('span', null, `예약 ${lim.waiting}건 대기 중`))
      }
      bar.append(el('span', 'sep', '·'))
      bar.append(el('span', null, '풀리면 자동 재개'))
    }
  }
  office.setBlackout(Boolean(over))
}

/**
 * 로그인 안 됨 띠.
 *
 * 오피스는 claude 를 프로그램 모드로 띄우기 때문에 여기 채팅창에 /login 을 쳐도
 * 같은 비대화형 세션으로 들어간다. 밖에 터미널을 하나 띄워 주는 것 말고는 방법이 없다.
 */
function renderAuth() {
  const bar = $('#authBar'); if (!bar) return
  const a = state.auth
  const out = a?.state === 'out'
  bar.hidden = !out
  if (!out) return
  bar.innerHTML = ''
  bar.append(el('b', null, '⚠ 클로드 코드에 로그인돼 있지 않습니다'))
  bar.append(el('span', 'sep', '—'))
  bar.append(el('span', null, '캐릭터가 답을 못 합니다. 여기 채팅창의 /login 은 안 됩니다'))

  const btn = el('button', 'btn', '터미널 열기')
  btn.title = '로그인 명령을 쳐 둔 터미널 창을 띄웁니다. 엔터만 누르면 됩니다'
  btn.onclick = async () => {
    btn.disabled = true
    btn.textContent = '띄우는 중…'
    try {
      const r = await fetch(withToken('/api/login-terminal'), { method: 'POST' }).then(x => x.json())
      if (r.ok) {
        btn.textContent = `${r.how} 에서 Enter 를 누르세요`
      } else {
        btn.remove()
        bar.append(el('span', 'sep', '·'))
        bar.append(el('span', null, '창을 못 띄웠습니다. 터미널에서 직접:'))
        bar.append(el('code', null, a.cmd ?? 'claude auth login'))
      }
    } catch {
      btn.textContent = '실패 — 터미널에서 직접 돌리세요'
    }
  }
  bar.append(btn)
  bar.append(el('code', null, a.cmd ?? 'claude auth login'))
}

/** 캐릭터별 예약 상태를 사무실에 넘긴다 */
function renderSchedules() {
  const held = Boolean(state.limit?.over)
  const map = new Map()
  for (const it of state.schedules ?? []) {
    if (!it.enabled || it.nextRunAt == null) continue
    const cur = map.get(it.who)
    if (!cur || it.nextRunAt < cur.next) map.set(it.who, { next: it.nextRunAt, held })
  }
  office.setSchedules(map)
}

function renderAccess() {
  const a = state.access
  const btn = $('#accessBtn')
  if (!a) return
  // 글자는 .lbl 로 감싼다 — 좁은 화면에서 자물쇠만 남기고 접는다
  btn.innerHTML = a.lanEnabled ? '\u{1F513}<span class="lbl"> 공유 중</span>' : '\u{1F512}<span class="lbl"> 나만</span>'
  btn.classList.toggle('on', a.lanEnabled)
  $('#lanToggle').checked = a.lanEnabled
  $('#lanWarn').hidden = !a.lanEnabled
  $('#lanInfo').hidden = !a.lanEnabled
  $('#tokenView').textContent = a.token ?? ''
  const urls = $('#lanUrls'); urls.innerHTML = ''
  for (const ip of a.addresses ?? []) {
    // 암호까지 붙은 전체 주소여야 한다. IP 만 치면 못 들어온다
    const full = `http://${ip}:${a.port}/?t=${a.token}`
    const row = el('div', 'urlrow')
    row.append(el('code', null, full))
    const copy = el('button', 'btn tiny', '복사')
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(full); copy.textContent = '복사됨' }
      catch {
        const t = document.createElement('textarea')
        t.value = full; document.body.append(t); t.select()
        try { document.execCommand('copy'); copy.textContent = '복사됨' } catch { copy.textContent = '실패' }
        t.remove()
      }
      setTimeout(() => { copy.textContent = '복사' }, 1400)
    }
    row.append(copy)
    urls.append(row)
  }
  if (!(a.addresses ?? []).length) urls.append(el('span', 'muted', '네트워크 주소를 찾지 못했습니다'))
}
$('#accessBtn').onclick = () => { $('#accessModal').hidden = false; renderAccess() }
$('#closeAccess').onclick = $('#doneAccess').onclick = () => { $('#accessModal').hidden = true }
$('#accessModal').onclick = e => { if (e.target === $('#accessModal')) $('#accessModal').hidden = true }
$('#lanToggle').onchange = async e => {
  if (e.target.checked) {
    const ok = await confirmBox('외부 접속 허용',
      '같은 와이파이의 다른 기기에서 접속할 수 있게 합니다.\n' +
      '주소와 암호를 아는 사람은 이 컴퓨터의 셸과 파일에 접근할 수 있습니다.\n' +
      '집이나 개인 네트워크에서만 켜세요.')
    if (!ok) { e.target.checked = false; return }
  }
  send({ type: 'access', lanEnabled: e.target.checked })
}
$('#regenToken').onclick = async () => {
  if (!await confirmBox('새 암호 발급', '기존 주소로 접속 중인 기기는 끊깁니다.')) return
  send({ type: 'regenToken' })
}

// ── 권한 다이얼로그 ──────────────────────────────────────
function showPerm() {
  const box = $('#permModal')
  const entry = [...state.perms.entries()][0]
  if (!entry) { box.hidden = true; return }
  const [who, r] = entry
  $('#permWho').textContent = who
  $('#permTool').textContent = r.displayName ?? r.toolName
  $('#permDesc').textContent = r.description ?? ''
  $('#permDescRow').hidden = !r.description
  $('#permPath').textContent = r.blockedPath ?? ''
  $('#permPathRow').hidden = !r.blockedPath
  const first = Object.values(r.input ?? {})[0]
  $('#permInput').textContent = typeof first === 'string' ? first : JSON.stringify(r.input, null, 1)
  $('#permErr').textContent = state.perms.size > 1 ? `대기 중인 요청 ${state.perms.size}건` : ''
  box.hidden = false
  $('#permAllow').focus()
}
function answerPerm(behavior) {
  const entry = [...state.perms.entries()][0]
  if (!entry) return
  const [who, r] = entry
  send({ type: 'permission', who, requestId: r.requestId, behavior,
         message: behavior === 'deny' ? '오피스에서 거부했습니다.' : undefined })
  state.perms.delete(who)
  showPerm()
}
$('#permAllow').onclick = () => answerPerm('allow')
$('#permDeny').onclick = () => answerPerm('deny')
document.addEventListener('keydown', e => {
  if ($('#permModal').hidden) return
  if (e.key === 'Enter') { e.preventDefault(); answerPerm('allow') }
  if (e.key === 'Escape') { e.preventDefault(); answerPerm('deny') }
})

// ── 캐릭터 추가 모달 ──────────────────────────────────────
const modal = $('#modal')
$('#addBtn').onclick = () => openAddFor(null)

/**
 * 캐릭터 추가 창을 연다. cwd 를 주면 그 폴더의 방에 앉히는 흐름 —
 * '새로 만들기' 탭이 그 폴더로 이미 잡힌 채 열린다.
 */
function openAddFor(cwd) {
  modal.hidden = false
  resetModal()
  state.modal.forCwd = cwd ?? null       // 어느 방의 빈 자리를 눌렀는지
  loadSessions(); loadRecent()
  if (cwd) {
    setTab('new')
    pickDir(cwd)
    browse(cwd)
    $('#charName').focus()
  } else {
    setTab('existing')
    browse(null)
  }
}
$('#closeModal').onclick = () => { modal.hidden = true; resetModal() }
modal.onclick = e => { if (e.target === modal) { modal.hidden = true; resetModal() } }

document.querySelectorAll('.tab[data-tab]').forEach(t => t.onclick = () => setTab(t.dataset.tab))
function setTab(tab) {
  state.modal.tab = tab
  document.querySelectorAll('.tab[data-tab]').forEach(t => t.classList.toggle('on', t.dataset.tab === tab))
  $('#pane-existing').hidden = tab !== 'existing'
  $('#pane-new').hidden = tab !== 'new'
  validate()
}
function resetModal() {
  state.modal.pickedSession = null; state.modal.pickedDir = null; state.modal.forCwd = null
  $('#charName').value = ''; $('#modalErr').textContent = ''; $('#modalNote').textContent = ''
}

async function loadSessions() {
  const rows = $('#sessionRows')
  rows.innerHTML = '<p class="muted pad">불러오는 중…</p>'
  const list = await (await fetch(withToken('/api/sessions'))).json()
  state.modal.sessions = list
  drawSessions()
}
$('#sessionSearch').addEventListener('input', drawSessions)

/**
 * 캐릭터 이름은 그대로 --name 이 되고, Claude Code 는 그 값으로 세션 제목을 덮어쓴다.
 * 기존 세션을 데려올 때 이름이 다르면 미리 알려준다.
 */
function renameNotice(name) {
  const note = $('#modalNote')
  const msgs = []

  // 방은 폴더가 정한다. 누른 자리와 다른 폴더를 고르면 다른 방으로 간다
  const pickedCwd = state.modal.tab === 'existing'
    ? state.modal.pickedSession?.cwd : state.modal.pickedDir
  const want = state.modal.forCwd
  if (want && pickedCwd && pickedCwd !== want) {
    const base = p => p.split(/[/\\]/).filter(Boolean).pop()
    msgs.push(`방은 폴더로 나뉩니다. 이 캐릭터는 "${base(want)}" 가 아니라 "${base(pickedCwd)}" 방에 앉습니다.`)
  }

  const s = state.modal.tab === 'existing' ? state.modal.pickedSession : null
  const cur = s?.agentName ?? s?.title
  if (s && name && cur && name !== cur) {
    msgs.push(`이 세션의 이름이 "${cur}" → "${name}" 으로 바뀝니다.`)
  }
  note.textContent = msgs.join('  ')
}

/** 얼마 전인지 짧게 */
function ago(ms) {
  const m = Math.max(0, (Date.now() - ms) / 60000)
  if (m < 60) return `${Math.round(m)}분 전`
  if (m < 60 * 24) return `${Math.round(m / 60)}시간 전`
  const d = Math.round(m / 60 / 24)
  return d < 30 ? `${d}일 전` : `${Math.round(d / 30)}달 전`
}

/** 세션명·주소·폴더·세션 ID·프롬프트 어디에 걸려도 찾아지게 한다 */
function sessionHaystack(s) {
  return [s.title, s.agentName, s.cwd, s.sessionId, s.preview]
    .filter(Boolean).join(' ').toLowerCase()
}

function drawSessions() {
  const raw = $('#sessionSearch').value.trim().toLowerCase()
  const terms = raw.split(/\s+/).filter(Boolean)
  const rows = $('#sessionRows'); rows.innerHTML = ''
  const inRoster = new Set(state.roster.map(c => c.sessionId).filter(Boolean))
  const all = state.modal.sessions.filter(s => !inRoster.has(s.sessionId))
  const hit = all.filter(s => {
    if (!terms.length) return true
    const hay = sessionHaystack(s)
    return terms.every(t => hay.includes(t))     // 여러 낱말은 모두 포함
  })
  // 이름이 붙은 세션을 위로 — 이름 없는 건 첫 프롬프트라 고르기 어렵다
  hit.sort((a, b) => (b.named - a.named) || (b.mtime - a.mtime))
  const list = hit.slice(0, 200)

  if (!list.length) {
    rows.append(el('p', 'muted pad', `'${raw}' 에 맞는 세션이 없습니다. (전체 ${all.length}개)`))
    return
  }
  for (const s of list) {
    const r = el('div', 'row' + (state.modal.pickedSession?.sessionId === s.sessionId ? ' on' : ''))
    const t = el('span', 't')
    t.append(el('span', 'nm', s.title))
    if (s.agentName) t.append(el('span', 'addr', s.agentName))   // 다른 세션이 부르는 주소
    if (!s.named && s.preview) t.title = s.preview
    r.append(t)
    r.append(el('span', 'p', shortPath(s.cwd ?? '경로 불명')))
    r.append(el('span', 'd', ago(s.mtime)))     // 제목이 겹칠 때 구분이 된다
    r.append(el('span', 's' + (s.isLive ? ' live' : ''), s.isLive ? '● 열림' : `${s.sizeKB}KB`))
    r.title = `${s.title}\n${s.cwd ?? ''}\n${s.sessionId}\n${new Date(s.mtime).toLocaleString()}`
    r.onclick = () => {
      if (!s.cwd) { $('#modalErr').textContent = '이 세션은 폴더를 알 수 없어 데려올 수 없습니다.'; return }
      state.modal.pickedSession = s
      // 자르면 안 된다 — 이 값이 그대로 --name 이 되어 세션명을 덮어쓴다
      if (!$('#charName').value) $('#charName').value = s.agentName ?? s.title
      drawSessions(); validate()
    }
    rows.append(r)
  }
  if (hit.length > list.length) {
    rows.append(el('p', 'muted pad', `${hit.length - list.length}개 더 있습니다. 검색으로 좁혀보세요.`))
  }
}

async function loadRecent() {
  const box = $('#recent'); box.innerHTML = ''
  const list = await (await fetch(withToken('/api/recent'))).json()
  for (const f of list.slice(0, 10)) {
    const b = el('button', null, shortPath(f.path))
    b.title = `${f.path}  (세션 ${f.sessionCount}개)`
    b.onclick = () => { pickDir(f.path); browse(f.path) }
    box.append(b)
  }
}

async function browse(path) {
  const url = withToken('/api/browse' + (path ? `?path=${encodeURIComponent(path)}` : ''))
  const d = await (await fetch(url)).json()
  // #curPath 는 '작업 폴더' 라 브라우징 중인 경로가 아니라 고른 폴더를 보여줘야 한다
  if (!state.modal.pickedDir) pickDir(d.path)
  else $('#curPath').textContent = shortPath(state.modal.pickedDir)
  const rows = $('#dirRows'); rows.innerHTML = ''
  if (d.parent) {
    const up = el('div', 'row'); up.append(el('span', 't', '‹ 상위 폴더'))
    up.onclick = () => browse(d.parent); rows.append(up)
  }
  for (const e of d.entries) {
    const r = el('div', 'row')
    r.append(el('span', 't', e.name))
    if (e.hasClaudeDir) r.append(el('span', 's live', '.claude'))
    r.onclick = () => { pickDir(e.path); browse(e.path) }
    rows.append(r)
  }
}
function pickDir(p) { state.modal.pickedDir = p; $('#curPath').textContent = shortPath(p); validate() }

$('#charName').addEventListener('input', validate)
function validate() {
  const name = $('#charName').value.trim()
  const dup = state.roster.some(c => c.name === name)
  renameNotice(name)
  const ok = name && !dup &&
    (state.modal.tab === 'existing' ? !!state.modal.pickedSession : !!state.modal.pickedDir)
  $('#modalErr').textContent = dup ? '이미 있는 이름입니다.' : ''
  $('#confirmAdd').disabled = !ok
}

$('#confirmAdd').onclick = () => {
  const name = $('#charName').value.trim()
  const model = $('#charModel').value || undefined
  const effort = $('#charEffort').value || undefined
  const permissionMode = $('#charPerm').value || 'auto'
  if (state.modal.tab === 'existing') {
    const s = state.modal.pickedSession
    send({ type: 'addExisting', name, sessionId: s.sessionId, cwd: s.cwd, model, effort, permissionMode })
  } else {
    send({ type: 'addNew', name, cwd: state.modal.pickedDir, model, effort, permissionMode })
  }
  modal.hidden = true; resetModal()
  setTimeout(() => { state.active = name; renderRoster(); renderHead(); renderLog() }, 200)
}

// ── 기록창 넓이·글씨 크기 ────────────────────────────────
// 기본 420px 은 긴 글을 읽기엔 좁았다. 절반에서 시작하고, 사이를 끌어 바꾼다.
// 좁은 화면에서는 위아래로 나뉘므로 높이를 끈다.
const CHAT_DEFAULT = 50          // %
const FONT_MIN = 12, FONT_MAX = 24, FONT_DEFAULT = 15

const narrow = () => matchMedia('(max-width: 860px)').matches
let chatPct = null, logFont = null
try {
  chatPct = Number(localStorage.getItem('po.chatPct')) || null
  logFont = Number(localStorage.getItem('po.logFont')) || null
} catch {}

function applyChatSize() {
  const pct = Math.min(85, Math.max(15, chatPct ?? CHAT_DEFAULT))
  // 가로로 나눌 때와 세로로 나눌 때 쓰는 변수가 다르다
  document.documentElement.style.setProperty('--chat-w', pct + '%')
  document.documentElement.style.setProperty('--chat-h', pct + '%')
  document.documentElement.style.setProperty('--log-font', (logFont ?? FONT_DEFAULT) + 'px')
}
function saveChatSize() {
  try {
    if (chatPct != null) localStorage.setItem('po.chatPct', String(chatPct))
    if (logFont != null) localStorage.setItem('po.logFont', String(logFont))
  } catch {}
}
applyChatSize()

/** 글씨 크기를 한 칸 옮긴다 */
function bumpFont(step) {
  logFont = Math.min(FONT_MAX, Math.max(FONT_MIN, (logFont ?? FONT_DEFAULT) + step))
  applyChatSize(); saveChatSize()
}

// 끌어서 나누기
{
  const grip = $('#grip')
  const lay = document.querySelector('.layout')
  let dragging = false
  const pctFrom = e => {
    const r = lay.getBoundingClientRect()
    return narrow()
      ? (1 - (e.clientY - r.top) / r.height) * 100
      : (1 - (e.clientX - r.left) / r.width) * 100
  }
  // 끌기 중에는 창 전체에서 받는다. 손잡이는 11px 이라 조금만 빨리 움직여도
  // 커서가 벗어나고, 그러면 끌기가 뚝 끊긴다. 포인터 캡처만 믿어도 안 된다 —
  // 캡처가 실패하는 경우가 있어서 창에도 같이 건다
  const move = e => {
    if (!dragging) return
    chatPct = Math.min(85, Math.max(15, pctFrom(e)))
    applyChatSize()
    office.refit()      // 사무실이 같은 프레임에 따라와야 빈 띠가 안 스친다
    e.preventDefault()
  }
  const stop = () => {
    if (!dragging) return
    dragging = false
    grip.classList.remove('on')
    document.body.style.userSelect = ''
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', stop)
    removeEventListener('pointercancel', stop)
    saveChatSize()
  }
  grip.addEventListener('pointerdown', e => {
    if (lay.classList.contains('folded')) return
    dragging = true
    grip.classList.add('on')
    // 끄는 동안 글자가 선택되면 지저분하다
    document.body.style.userSelect = 'none'
    try { grip.setPointerCapture(e.pointerId) } catch {}
    addEventListener('pointermove', move)
    addEventListener('pointerup', stop)
    addEventListener('pointercancel', stop)
    e.preventDefault()
  })
  // 두 번 누르면 기본값으로
  grip.addEventListener('dblclick', () => {
    chatPct = CHAT_DEFAULT
    applyChatSize(); saveChatSize(); office.refit()
  })
}

// ── 기록창 접기 ──────────────────────────────────────────
// 캐릭터를 안 골랐으면 기록창에 보여줄 게 '캐릭터를 선택하세요' 한 줄뿐인데,
// 예전엔 그 한 줄이 오른쪽 420px 를 통째로 차지한 채 앉아 있었다.
// 앱을 처음 켰을 때 가장 넓은 자리가 아무 일도 안 하는 셈이었다.
// 이제 보여줄 게 있을 때만 열린다 — 없으면 사무실이 화면을 다 쓴다.
const layout = document.querySelector('.layout')
const btnFold = $('#toggleChat')
let foldPref = null          // null = 알아서, true/false = 사람이 직접 정한 값
try {
  const saved = localStorage.getItem('po.folded')
  if (saved === '1') foldPref = true
  else if (saved === '0') foldPref = false
  else if (innerWidth < 700) foldPref = true   // 좁은 화면은 접고 시작한다
} catch {}

const chatHasContent = () => !!state.active

/** 접힘 여부를 다시 계산한다. 고른 캐릭터가 없으면 무조건 접는다 */
// 같은 캐릭터를 연달아 펼칠 때 요청이 겹치지 않게 — 서버는 서명이 같으면 파일도 안 읽지만
// 굳이 왕복할 이유는 없다
let lastRefresh = { who: null, at: 0 }

/** 기록창이 열려 있는 캐릭터를 전사와 다시 맞춰 달라고 한다 */
function refreshLog(who) {
  if (!who) return
  const now = Date.now()
  if (lastRefresh.who === who && now - lastRefresh.at < 1000) return
  lastRefresh = { who, at: now }
  send({ type: 'refreshLog', who })
}

function applyFold() {
  const has = chatHasContent()
  const on = !has || foldPref === true
  const changed = layout.classList.contains('folded') !== on
  layout.classList.toggle('folded', on)
  btnFold.innerHTML = `<span class="lbl">기록 </span>${on ? '◂' : '▸'}`
  btnFold.disabled = !has
  btnFold.title = has ? '대화 기록창 접기/펼치기' : '캐릭터를 고르면 기록이 열립니다'
  // 펼쳐진 채로 보이는 동안에는 앱·터미널에서 한 말도 최신이어야 한다.
  // 여기가 '캐릭터를 골랐다' 와 '창을 폈다' 가 모두 지나가는 길목이다
  if (!on) refreshLog(state.active)
  renderUnread()      // 접었다 펴는 것도 '봤다/안 봤다' 가 갈리는 자리다
  // 캔버스를 같은 프레임에서 곧바로 맞춘다.
  // ResizeObserver 를 기다리면 한 프레임 동안 캔버스가 컨테이너보다 작아 빈 띠가 스친다
  if (changed) office.refit()
}
function setFold(on) {
  foldPref = on
  try { localStorage.setItem('po.folded', on ? '1' : '0') } catch {}
  applyFold()
}
btnFold.onclick = () => { if (chatHasContent()) setFold(!layout.classList.contains('folded')) }
applyFold()
office.setTheme(currentTheme())
// 걷기·점프는 오피스가 받으므로 거기서 알려 준다
office.onUse = noteUse

// 단축키 목록 창
const closeHelp = () => { $('#helpModal').hidden = true }
$('#closeHelp').onclick = closeHelp
$('#doneHelp').onclick = closeHelp
// 다른 창들과 같게 — Esc 로 닫힌다
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#helpModal').hidden) { e.preventDefault(); closeHelp() }
  // 꾸미기 — 한 번 누르면 손에 든 걸 내려놓고, 손이 비어 있으면 꾸미기를 끝낸다
  if (e.key === 'Escape' && decorOn && $('#helpModal').hidden) {
    e.preventDefault()
    if (office.decorHeld || office.decorErase) { office.dropDecor(); office.setDecorErase(false); palHint() }
    else setDecorMode(false)
  }
})
$('#resetHints').onclick = () => {
  learned = {}
  try { localStorage.removeItem('po.learned') } catch {}
  renderHelp(); renderMode()
}

// 고른 방식이 실제로 무슨 뜻인지 한 줄로 풀어 준다.
// 'auto (분류기)' 같은 낱말만 보고는 뭘 고르는 건지 알 수가 없었다
const PERM_HELP = {
  auto: '무엇을 하기 전에 위험한지 분류기가 먼저 판단합니다. 위험하다고 보면 그때만 물어봅니다.',
  default: '파일을 고치거나 명령을 돌리기 전에 매번 확인을 받습니다. 가장 안전하지만 손이 많이 갑니다.',
  acceptEdits: '파일 고치기는 묻지 않고 바로 합니다. 명령 실행은 물어봅니다.',
  plan: '아무것도 고치지 않고 읽고 계획만 세웁니다. 맡기기 전에 무엇을 할지 보고 싶을 때 씁니다.',
}
function renderPermHelp() {
  const box = $('#permHelp')
  if (box) box.textContent = PERM_HELP[$('#charPerm').value] ?? ''
}
$('#charPerm').onchange = renderPermHelp
renderPermHelp()

window.__office = office   // 진단·디버깅용 핸들
// 헤더 알림처럼 서버 상태가 있어야 나오는 것들을 테스트에서 흔들어 보려면
// 명부를 갈아 끼울 손잡이가 하나 필요하다
window.__app = { state, renderRoster, renderHead, renderAlerts, renderUnread, pickByName, pushLog,
  get foldPref() { return foldPref }, setFold, setDecorMode,
  // 자가진단용 — 서버 없이 상태를 밀어 넣고 화면이 맞게 바뀌는지 본다
  setState(patch) {
    Object.assign(state, patch)
    renderUsage(); renderLimit(); renderSchedules(); renderHead(); renderAlerts(); renderAuth()
  } }
renderMode()
// 근처 캐릭터에서 멀어질 때도 안내를 갱신한다
setInterval(renderMode, 400)
// 'N분 뒤' 는 가만히 둬도 흘러간다. 서버가 안 보내도 우리가 세어 준다
setInterval(() => { if (state.schedules?.length || state.limit?.over) { renderLimit(); renderHead() } }, 30_000)

connect()
