// 캐릭터 세션이 옮겨갈 때 손님(다른 기기 접속자)이 어떻게 되는가.
// 손님은 세션이 없으니 압축 자체와는 무관하지만, 세션을 갈아탈 때
// 명부·기록이 통째로 다시 뿌려지므로 그 여파를 받는지는 확인해야 한다.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { TestServer, tempWorkdir } from './harness.js'
import { buildArgs } from '../src/claude-args.js'

const PROJECTS = join(homedir(), '.claude', 'projects')
let S, cwd, projDir, sid, 손님, 나

const 어시 = (text, at) => JSON.stringify({
  type: 'assistant', timestamp: new Date(at).toISOString(), uuid: randomUUID(),
  message: { role: 'assistant', content: [{ type: 'text', text }] },
}) + '\n'

before(async () => {
  sid = randomUUID()
  projDir = mkdtempSync(join(PROJECTS, '-po-test-guest-'))
  writeFileSync(join(projDir, `${sid}.jsonl`), 어시('처음 대화', Date.now() - 60_000), 'utf8')
  cwd = tempWorkdir('.tmp-test-guest-')
  mkdirSync(join(cwd, '.claude'), { recursive: true })

  S = await new TestServer().start()
  나 = await S.connect()
  나.send({ type: 'addExisting', name: '일꾼', sessionId: sid, cwd, model: 'claude-sonnet-5' })
  await 나.until(m => m.type === 'roster' && m.roster.some(x => x.name === '일꾼'))

  손님 = await S.connect()
  const you = await 손님.until(m => m.type === 'youAre', 5000)
  손님.id = you.id
  손님.send({ type: 'presence', name: '옆자리', x: 120, y: 80, dir: 1, say: '', jumpSeq: 0 })
  await 나.until(m => m.type === 'guests' && m.guests.some(g => g.name === '옆자리'), 5000)
})

after(async () => {
  await 손님?.close(); await 나?.close(); await S?.stop()
  if (projDir) rmSync(projDir, { recursive: true, force: true })
  if (cwd) rmSync(cwd, { recursive: true, force: true })
})

// 서버의 guestList() 가 이미 '자리를 알린 살아있는 사람' 만 걸러 보낸다.
// ready 는 서버 안에만 있는 값이라 여기서 또 거르면 전부 빠진다
const 손님목록 = m => m.guests ?? []

test('손님은 명부가 다시 뿌려져도 자리를 지킨다', async () => {
  const mark = 나.mark()
  // 세션을 갈아탈 때와 같은 일이 벌어진다 — 명부 통째로 브로드캐스트
  나.send({ type: 'look', who: '일꾼', look: { hue: '#abcdef' } })
  await 나.until(m => m.type === 'roster', 4000, mark)
  await new Promise(r => setTimeout(r, 300))

  const mark2 = 나.mark()
  손님.send({ type: 'presence', name: '옆자리', x: 120, y: 80, dir: 1, say: '', jumpSeq: 0 })
  const g = await 나.until(m => m.type === 'guests' && 손님목록(m).length > 0, 4000, mark2)
  const me = 손님목록(g).find(x => x.name === '옆자리')
  assert.ok(me, '명부가 바뀌어도 손님이 사라지면 안 된다')
  assert.equal(me.x, 120); assert.equal(me.y, 80)
})

test('손님은 기록을 다시 깔아도 자리를 지킨다', async () => {
  // 세션을 갈아타면 그 캐릭터 기록만 통째로 다시 뿌린다 (replayOne)
  const mark = 나.mark()
  나.send({ type: 'refreshLog', who: '일꾼' })
  await 나.until(m => m.type === 'replayOne' && m.who === '일꾼', 4000, mark)
  await new Promise(r => setTimeout(r, 300))

  const mark2 = 나.mark()
  손님.send({ type: 'presence', name: '옆자리', x: 55, y: 44, dir: -1, say: '여기 있어요', jumpSeq: 2 })
  const g = await 나.until(m => m.type === 'guests' && 손님목록(m).some(x => x.x === 55), 4000, mark2)
  const me = 손님목록(g).find(x => x.name === '옆자리')
  assert.equal(me.y, 44)
  assert.equal(me.say, '여기 있어요', '말풍선도 같이 남아야 한다')
  assert.equal(me.jumpSeq, 2, '점프 번호도 이어져야 한다')
})

test('손님이 보낸 말은 지금 세션으로 간다', async () => {
  // 세션을 갈아탄 뒤 손님이 말을 걸면 옛 세션이 아니라 새 세션으로 가야 한다.
  // 프로세스를 띄우지 않고 명령줄만 확인한다 — --resume 이 어느 ID 를 물고 있는가
  const 새세션 = randomUUID()
  const 전 = buildArgs({ name: '일꾼', sessionId: sid })
  const 후 = buildArgs({ name: '일꾼', sessionId: 새세션 })
  assert.equal(전[전.indexOf('--resume') + 1], sid)
  assert.equal(후[후.indexOf('--resume') + 1], 새세션,
    '명부의 세션 ID 가 바뀌면 --resume 도 따라가야 한다')
})

test('손님이 나가도 캐릭터 기록은 그대로다', async () => {
  const mark0 = 나.mark()
  await 손님.close()
  // mark 를 안 주면 예전에 온 빈 목록에 걸려 통과한 것처럼 보인다
  await 나.until(m => m.type === 'guests' && 손님목록(m).length === 0, 5000, mark0)
  const mark = 나.mark()
  나.send({ type: 'refreshLog', who: '일꾼' })
  const r = await 나.until(m => m.type === 'replayOne' && m.who === '일꾼', 4000, mark)
  assert.ok((r.log ?? []).some(e => e.text?.includes('처음 대화')), '손님과 무관하게 기록은 남는다')
})
