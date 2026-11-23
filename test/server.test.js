// 서버 API 전체 훑기. 실제 claude 프로세스는 절대 띄우지 않는다
// (addNew/rename/remove/seats 는 기동 없이 동작한다).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { TestServer, tempWorkdir } from './harness.js'

let S
const dirs = []
const mk = () => { const d = tempWorkdir(); dirs.push(d); return d }

before(async () => { S = await new TestServer().start() })
after(async () => {
  await S?.stop()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

test('빈 상태로 시작하면 로스터가 비어 있다', async () => {
  assert.deepEqual(await S.json('/api/roster'), [])
})

test('접속하면 초기 스냅샷 네 종류가 온다', async () => {
  const c = await S.connect()
  for (const t of ['access', 'roster', 'seats', 'usage']) {
    await c.until(m => m.type === t, 3000)
  }
  const seats = await c.until(m => m.type === 'seats')
  assert.equal(seats.def, 6, '기본 좌석 수는 6')
  assert.deepEqual(seats.byCwd, {})
  await c.close()
})

test('addNew 로 캐릭터를 올리고 로스터에 반영된다', async () => {
  const c = await S.connect()
  const cwd = mk()
  c.send({ type: 'addNew', name: '알파', cwd, model: 'claude-sonnet-5', effort: 'low' })
  const r = await c.until(m => m.type === 'roster' && m.roster.some(x => x.name === '알파'))
  const ch = r.roster.find(x => x.name === '알파')
  assert.equal(ch.cwd, cwd)
  assert.equal(ch.state, 'asleep', '올리기만 하면 자고 있어야 한다')
  assert.equal(ch.sessionId, null, '세션 ID 는 첫 기동 때 생긴다')
  await c.close()
})

test('같은 이름은 거부한다', async () => {
  const c = await S.connect()
  c.send({ type: 'addNew', name: '알파', cwd: mk() })
  const e = await c.until(m => m.type === 'error')
  assert.match(e.message, /이미 있는 이름/)
  await c.close()
})

test('없는 폴더는 거부한다', async () => {
  const c = await S.connect()
  c.send({ type: 'addNew', name: '없는폴더', cwd: '/definitely/not/here' })
  const e = await c.until(m => m.type === 'error')
  assert.match(e.message, /쓸 수 없는 폴더|폴더가 아닙니다/)
  await c.close()
})

test('이름을 바꾸면 로스터와 파일이 같이 바뀐다', async () => {
  const c = await S.connect()
  c.send({ type: 'rename', who: '알파', name: '감독' })
  const ev = await c.until(m => m.type === 'renamed')
  assert.deepEqual([ev.from, ev.to], ['알파', '감독'])
  const r = await c.until(m => m.type === 'roster' && m.roster.some(x => x.name === '감독'))
  assert.ok(!r.roster.some(x => x.name === '알파'), '옛 이름은 사라져야 한다')
  const saved = S.readState('roster.json')
  assert.ok(saved.characters.some(x => x.name === '감독'), 'roster.json 에도 반영')
  await c.close()
})

test('이름 바꾸기가 순서를 흐트러뜨리지 않는다', async () => {
  const c = await S.connect()
  c.send({ type: 'addNew', name: '베타', cwd: mk() })
  await c.until(m => m.type === 'roster' && m.roster.length === 2)
  const before = (await S.json('/api/roster')).map(x => x.name)
  c.send({ type: 'rename', who: before[0], name: '앞자리' })
  await c.until(m => m.type === 'renamed')
  const after = (await S.json('/api/roster')).map(x => x.name)
  assert.deepEqual(after, ['앞자리', before[1]], '자리를 지켜야 한다')
  c.send({ type: 'rename', who: '앞자리', name: before[0] })
  await c.until(m => m.type === 'renamed' && m.to === before[0])
  await c.close()
})

test('빈 이름·중복 이름 바꾸기는 거부한다', async () => {
  const c = await S.connect()
  c.send({ type: 'rename', who: '감독', name: '   ' })
  assert.match((await c.until(m => m.type === 'error')).message, /이름이 필요/)
  c.send({ type: 'rename', who: '감독', name: '베타' })
  assert.match((await c.until(m => m.type === 'error' && /이미 있는/.test(m.message))).message, /이미 있는/)
  await c.close()
})

test('좌석 수는 폴더별로 저장된다', async () => {
  const c = await S.connect()
  const cwd = (await S.json('/api/roster'))[0].cwd
  c.send({ type: 'seats', cwd, seats: 9 })
  const s = await c.until(m => m.type === 'seats' && m.byCwd?.[cwd] === 9)
  assert.equal(s.def, 6, '기본값은 그대로')
  c.send({ type: 'seats', seats: 4 })                       // cwd 없으면 기본값
  const s2 = await c.until(m => m.type === 'seats' && m.def === 4)
  assert.equal(s2.byCwd[cwd], 9, '폴더별 값은 유지')
  await c.close()
})

test('좌석 수는 1~24 로 잘린다', async () => {
  const c = await S.connect()
  c.send({ type: 'seats', seats: 999 })
  assert.equal((await c.until(m => m.type === 'seats' && m.def === 24)).def, 24)
  c.send({ type: 'seats', seats: -5 })
  assert.equal((await c.until(m => m.type === 'seats' && m.def === 1)).def, 1)
  c.send({ type: 'seats', seats: 6 })
  await c.until(m => m.type === 'seats' && m.def === 6)
  await c.close()
})

test('외모 설정이 저장된다', async () => {
  const c = await S.connect()
  const look = { hair: 'long', skin: 2, hairColor: 4, hue: '#37aaa5' }
  c.send({ type: 'look', who: '감독', look })
  await c.until(m => m.type === 'roster' && m.roster.find(x => x.name === '감독')?.look?.hair === 'long')
  assert.deepEqual(S.readState('roster.json').characters.find(x => x.name === '감독').look, look)
  await c.close()
})

test('모르는 명령은 오류로 알려준다', async () => {
  const c = await S.connect()
  c.send({ type: '없는명령' })
  assert.match((await c.until(m => m.type === 'error')).message, /알 수 없는 요청/)
  await c.close()
})

test('서버를 껐다 켜도 로스터·좌석 설정이 남는다', async () => {
  const before = await S.json('/api/roster')
  const cfg = S.readState('config.json')
  await S.restart()
  const after = await S.json('/api/roster')
  assert.deepEqual(after.map(x => x.name), before.map(x => x.name))
  assert.deepEqual(S.readState('config.json').seatsByCwd, cfg.seatsByCwd)
})

test('내보내면 로스터에서 사라진다', async () => {
  const c = await S.connect()
  c.send({ type: 'remove', who: '베타' })
  await c.until(m => m.type === 'roster' && !m.roster.some(x => x.name === '베타'))
  assert.ok(!S.readState('roster.json').characters.some(x => x.name === '베타'))
  await c.close()
})

test('REST 엔드포인트가 모두 응답한다', async () => {
  for (const p of ['/api/roster', '/api/sessions', '/api/recent', '/api/browse', '/api/access']) {
    const r = await S.raw(p)
    assert.equal(r.status, 200, `${p} 가 ${r.status}`)
    await r.json()
  }
})

// 신뢰 루트는 홈 하나가 아니라 홈 + 로컬 드라이브 전체라서('/etc' 는 윈도우에서
// 현재 드라이브 밑으로 접혀 신뢰 루트 안에 들어간다), 드라이브 문자가 없는
// UNC 경로로 바깥을 시도해야 경계를 제대로 건드린다.
test('폴더 탐색은 신뢰 루트(홈 · 로컬 드라이브) 밖으로 못 나간다', async () => {
  const d = await S.json('/api/browse?path=' + encodeURIComponent('\\\\no-such-host\\share'))
  assert.ok(d.path.startsWith(process.env.HOME), `홈 밖으로 나갔다: ${d.path}`)
})

test('정적 파일이 서빙된다', async () => {
  for (const p of ['/', '/app.js', '/office.js', '/themes.js', '/style.css',
                   '/assets/kenney-indoor/tiles.png', '/assets/kenney-char/tiles.png']) {
    const r = await S.raw(p)
    assert.equal(r.status, 200, `${p} 가 ${r.status}`)
  }
})

test('없는 경로는 404', async () => {
  assert.equal((await S.raw('/없는파일.txt')).status, 404)
})

test('세션 인덱스가 세션명·주소·미리보기를 담는다', async () => {
  const list = await S.json('/api/sessions')
  assert.ok(Array.isArray(list))
  if (!list.length) return                       // 세션이 하나도 없는 환경이면 넘어간다
  for (const s of list.slice(0, 20)) {
    for (const k of ['sessionId', 'title', 'named', 'agentName', 'preview', 'mtime', 'sizeKB', 'isLive']) {
      assert.ok(k in s, `${k} 가 없다`)
    }
    assert.equal(typeof s.title, 'string')
    assert.ok(s.title.length > 0, '제목이 비어있다')
    assert.equal(typeof s.named, 'boolean')
  }
  // 이름이 붙은 세션이 하나라도 있으면 꼬리를 제대로 읽고 있다는 뜻
  assert.ok(list.some(s => s.named), '이름이 붙은 세션을 하나도 못 찾았다 — 꼬리를 안 읽고 있다')
})

test('세션 인덱싱이 느리지 않다', async () => {
  const t0 = Date.now()
  await S.json('/api/sessions')
  const ms = Date.now() - t0
  assert.ok(ms < 3000, `${ms}ms 걸렸다 — 앞뒤만 읽어야 한다`)
})

test('접속하면 내 id 를 받고 접속자 명단이 온다', async () => {
  const a = await S.connect()
  const mine = await a.until(m => m.type === 'youAre')
  assert.match(mine.id, /^g\d+$/)
  await a.until(m => m.type === 'guests')
  await a.close()
})

test('위치를 보내야 남들 화면에 나타난다', async () => {
  const a = await S.connect(); await a.until(m => m.type === 'youAre')
  const b = await S.connect(); const bid = (await b.until(m => m.type === 'youAre')).id

  // 아직 위치를 안 보낸 b 는 명단에 없어야 한다 (유령 방지)
  const at = a.mark()
  a.send({ type: 'presence', name: '가', x: 10, y: 20, dir: 1 })
  const g1 = await a.until(m => m.type === 'guests', 3000, at)
  assert.ok(!g1.guests.some(g => g.id === bid), '자리를 안 보낸 접속자가 보인다')

  // 보내면 나타나고 방 기준 좌표·이름·말풍선이 그대로 전달된다
  const at2 = a.mark()
  b.send({ type: 'presence', name: '나', x: 33, y: 44, dir: -1, say: '안녕' })
  const g2 = await a.until(m => m.type === 'guests' && m.guests.some(g => g.id === bid), 3000, at2)
  const seen = g2.guests.find(g => g.id === bid)
  assert.deepEqual([seen.name, seen.x, seen.y, seen.dir, seen.say], ['나', 33, 44, -1, '안녕'])

  // 끊으면 사라진다
  const at3 = a.mark()
  await b.close()
  const g3 = await a.until(m => m.type === 'guests' && !m.guests.some(g => g.id === bid), 3000, at3)
  assert.ok(!g3.guests.some(g => g.id === bid))
  await a.close()
})

test('이름은 12자로 자른다', async () => {
  const a = await S.connect(); await a.until(m => m.type === 'youAre')
  const at = a.mark()
  a.send({ type: 'presence', name: '가'.repeat(50), x: 1, y: 1 })
  const g = await a.until(m => m.type === 'guests' && m.guests.length > 0, 3000, at)
  assert.equal(g.guests[0].name.length, 12)
  await a.close()
})

test('손님 말풍선은 140자로 자른다', async () => {
  const a = await S.connect(); await a.until(m => m.type === 'youAre')
  const at = a.mark()
  a.send({ type: 'presence', name: '가', x: 1, y: 1, say: '나'.repeat(400) })
  const g = await a.until(m => m.type === 'guests' && m.guests.length > 0, 3000, at)
  assert.equal(g.guests[0].say.length, 140)
  await a.close()
})
