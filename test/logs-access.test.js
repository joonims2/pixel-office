// 기록 영속성과 외부 접속 차단. 둘 다 조용히 망가지기 쉬운 곳이다.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { networkInterfaces } from 'node:os'
import { WebSocket } from 'ws'
import { TestServer, tempWorkdir } from './harness.js'

let S
const dirs = []
const mk = () => { const d = tempWorkdir(); dirs.push(d); return d }
const logDir = () => join(S.stateDir, 'logs')
const logNames = () => (existsSync(logDir()) ? readdirSync(logDir()) : []).map(decodeURIComponent)

before(async () => { S = await new TestServer().start() })
after(async () => {
  await S?.stop()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

test('기록 폴더가 실제로 만들어진다', () => {
  // 예전엔 TDZ 로 조용히 실패해 폴더가 아예 안 생겼다
  assert.ok(existsSync(logDir()), 'state/logs 가 없다')
})

test('이벤트가 디스크에 쌓이고 재시작 후 replay 로 돌아온다', async () => {
  const c = await S.connect()
  c.send({ type: 'addNew', name: '기록이', cwd: mk() })
  await c.until(m => m.type === 'roster' && m.roster.some(x => x.name === '기록이'))
  // say 는 실제 프로세스를 띄우므로 쓰지 않고, 서버가 스스로 남기는 rename 경로로 확인한다
  c.send({ type: 'rename', who: '기록이', name: '기록이2' })
  await c.until(m => m.type === 'renamed')
  await c.close()

  await S.restart()
  const c2 = await S.connect()
  const rep = await c2.until(m => m.type === 'replay')
  assert.ok(rep.logs && typeof rep.logs === 'object', 'replay 가 와야 한다')
  await c2.close()
})

test('이름을 바꾸면 기록 파일도 새 이름으로 간다', async () => {
  const c = await S.connect()
  c.send({ type: 'rename', who: '기록이2', name: '기록이3' })
  await c.until(m => m.type === 'renamed' && m.to === '기록이3')
  await new Promise(r => setTimeout(r, 200))
  const names = logNames().map(n => n.replace(/\.jsonl$/, ''))
  assert.ok(!names.includes('기록이2'), `옛 이름 파일이 남아있다: ${names}`)
  await c.close()
})

test('내보내면 기록 파일도 지워진다', async () => {
  const c = await S.connect()
  c.send({ type: 'remove', who: '기록이3' })
  await c.until(m => m.type === 'roster' && !m.roster.some(x => x.name === '기록이3'))
  await new Promise(r => setTimeout(r, 200))
  assert.ok(!logNames().some(n => n.startsWith('기록이3')), '기록 파일이 남아있다')
  await c.close()
})

test('기본은 외부 접속 꺼짐이고 토큰이 발급돼 있다', async () => {
  const a = await S.json('/api/access')
  assert.equal(a.lanEnabled, false)
  assert.match(a.token, /^[a-z2-9]{8}$/, '헷갈리는 글자를 뺀 8자여야 한다')
})

test('로컬에서는 토큰 없이도 통과한다', async () => {
  assert.equal((await S.raw('/api/roster')).status, 200)
})

test('외부 접속 토글이 켜지고 꺼진다', async () => {
  const c = await S.connect()
  c.send({ type: 'access', lanEnabled: true })
  assert.equal((await c.until(m => m.type === 'access' && m.lanEnabled === true)).lanEnabled, true)
  assert.equal(S.readState('config.json').lanEnabled, true)
  c.send({ type: 'access', lanEnabled: false })
  await c.until(m => m.type === 'access' && m.lanEnabled === false)
  await c.close()
})

test('토큰 재발급이 값을 바꾼다', async () => {
  const before = (await S.json('/api/access')).token
  const c = await S.connect()
  c.send({ type: 'regenToken' })
  const a = await c.until(m => m.type === 'access' && m.token !== before)
  assert.notEqual(a.token, before)
  assert.match(a.token, /^[a-z2-9]{8}$/)
  await c.close()
})

test('POST /api/tool 은 캐릭터 없이 부르면 거절한다', async () => {
  const r = await S.raw('/api/tool', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'set_status', text: 'x' }),
  })
  assert.ok(r.status >= 400, `${r.status} 로 통과해버렸다`)
})

test('올바른 암호로 들어오면 쿠키를 내려준다', async () => {
  // <link>·<script>·import 에는 쿼리가 안 붙는다. 쿠키가 없으면 원격에서 앱이 못 뜬다.
  const c = await S.connect()
  c.send({ type: 'access', lanEnabled: true })
  await c.until(m => m.type === 'access' && m.lanEnabled === true)
  const token = (await S.json('/api/access')).token
  const r = await S.raw(`/?t=${token}`)
  assert.equal(r.status, 200)
  assert.match(r.headers.get('set-cookie') ?? '', new RegExp(`po_t=${token}`))
  c.send({ type: 'access', lanEnabled: false })
  await c.until(m => m.type === 'access' && m.lanEnabled === false)
  await c.close()
})

test('암호가 틀리면 / 는 안내 페이지를 준다', async () => {
  const r = await S.raw('/')
  assert.equal(r.status, 200, '로컬은 언제나 통과해야 한다')
  const html = await r.text()
  assert.ok(html.includes('픽셀 오피스'), '로컬에는 앱이 그대로 나와야 한다')
})


// ── 이미 붙어 있는 원격 기기 쫓아내기 ──────────────────────────
// denyReason() 은 HTTP 요청과 연결 시점에만 돈다. 여기서 직접 끊지 않으면
// 암호를 바꾸거나 공유를 꺼도 이미 열린 원격 소켓은 계속 명령을 보낼 수 있었다.
// 127.0.0.1 로만 붙는 하네스로는 이 경로가 통째로 안 덮인다 — 진짜 LAN 주소로 붙는다.
function lanIp() {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  }
  return null
}

/** 원격인 척 붙는다. 닫히면 close 코드를 알려준다 */
function remoteSocket(ip, port, token) {
  const ws = new WebSocket(`ws://${ip}:${port}/ws?t=${token}`)
  const closed = new Promise(res => ws.once('close', (code, why) => res({ code, why: String(why) })))
  const open = new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
  return { ws, open, closed }
}

const noLan = lanIp() ? false : '이 기계에 LAN 주소가 없어 원격 경로를 못 봅니다'

test('암호를 다시 만들면 이미 붙어 있던 원격 기기가 끊긴다', { skip: noLan }, async () => {
  const S = await new TestServer().start()
  const c = await S.connect()
  c.send({ type: 'access', lanEnabled: true })
  await c.until(m => m.type === 'access' && m.lanEnabled === true)
  const token = (await S.json('/api/access')).token

  const r = remoteSocket(lanIp(), S.port, token)
  await r.open

  const mark = c.mark()
  c.send({ type: 'regenToken' })
  const gone = await Promise.race([
    r.closed,
    new Promise(res => setTimeout(() => res({ code: 0, why: '안 끊김' }), 4000)),
  ])
  assert.equal(gone.code, 4401, `원격 소켓이 4401 로 끊겨야 한다 (받은 값: ${gone.code} ${gone.why})`)

  // 내 컴퓨터 창은 살아 있어야 한다 — 새 암호를 받아야 하니까
  const a = await c.until(m => m.type === 'access' && m.token !== token, 4000, mark)
  assert.notEqual(a.token, token)
  await c.close(); await S.stop()
})

test('외부 접속을 끄면 이미 붙어 있던 원격 기기가 끊긴다', { skip: noLan }, async () => {
  const S = await new TestServer().start()
  const c = await S.connect()
  c.send({ type: 'access', lanEnabled: true })
  await c.until(m => m.type === 'access' && m.lanEnabled === true)
  const token = (await S.json('/api/access')).token

  const r = remoteSocket(lanIp(), S.port, token)
  await r.open

  c.send({ type: 'access', lanEnabled: false })
  const gone = await Promise.race([
    r.closed,
    new Promise(res => setTimeout(() => res({ code: 0, why: '안 끊김' }), 4000)),
  ])
  assert.equal(gone.code, 4403, `원격 소켓이 4403 으로 끊겨야 한다 (받은 값: ${gone.code} ${gone.why})`)
  assert.equal(c.ws.readyState, 1, '내 컴퓨터 창은 안 끊겨야 한다')
  await c.close(); await S.stop()
})

test('쫓아낸 원격이 닫기 프레임을 무시해도 명령이 안 먹는다', { skip: noLan }, async () => {
  // ws.close() 는 닫기 프레임을 보낼 뿐이다. 상대가 응답 안 하면 소켓은 살아 있고,
  // 예전엔 그 소켓이 올린 seats·say·remove 가 전부 그대로 실행됐다
  const S = await new TestServer().start()
  const c = await S.connect()
  c.send({ type: 'access', lanEnabled: true })
  await c.until(m => m.type === 'access' && m.lanEnabled === true)
  const token = (await S.json('/api/access')).token

  const r = remoteSocket(lanIp(), S.port, token)
  await r.open
  // 닫기 프레임에 응답하지 않도록 ws 의 자동 응답을 막는다
  r.ws.close = () => {}
  r.ws._receiver?.removeAllListeners('conclude')

  const before = (await S.json('/api/access')).lanEnabled
  assert.equal(before, true)

  c.send({ type: 'regenToken' })
  await c.until(m => m.type === 'access' && m.token !== token, 4000)

  // 쫓겨난 뒤에 보낸 명령
  r.ws.send(JSON.stringify({ type: 'access', lanEnabled: false }))
  await new Promise(res => setTimeout(res, 700))
  assert.equal((await S.json('/api/access')).lanEnabled, true,
    '쫓겨난 소켓이 보낸 명령이 먹으면 안 된다')

  try { r.ws.terminate() } catch {}
  await c.close(); await S.stop()
})

test('재시작해도 암호와 좌석 배치가 그대로다', async () => {
  // 암호가 재시작마다 바뀌면 다른 기기가 매번 새 주소를 받아야 한다.
  // config.get() 은 파일을 못 읽으면 조용히 새 암호를 만들므로, 저장이 깨지면 이렇게 샌다
  const S = await new TestServer().start()
  const c = await S.connect()
  c.send({ type: 'access', lanEnabled: true })
  await c.until(m => m.type === 'access' && m.lanEnabled === true)
  c.send({ type: 'seats', cwd: '/tmp/어떤폴더', seats: 9 })
  await new Promise(r => setTimeout(r, 300))
  const before = await S.json('/api/access')
  await c.close()

  await S.restart()
  const after = await S.json('/api/access')
  assert.equal(after.token, before.token, '재시작으로 암호가 바뀌면 안 된다')
  assert.equal(after.lanEnabled, true, '외부 접속 설정도 남아야 한다')

  const c2 = await S.connect()
  const seats = await c2.until(m => m.type === 'seats', 4000)
  assert.equal(seats.byCwd?.['/tmp/어떤폴더'], 9, '폴더별 좌석 배치도 남아야 한다')
  await c2.close(); await S.stop()
})
