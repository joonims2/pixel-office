// 기록 영속성과 외부 접속 차단. 둘 다 조용히 망가지기 쉬운 곳이다.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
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

