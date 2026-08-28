// 앱·터미널에서 한 대화를 오피스가 가져오는가.
// 예전엔 오피스 로그가 자기가 띄운 프로세스의 stdout 만 봐서, 같은 세션이라도
// 다른 데서 한 말은 전사 파일에만 있고 화면에는 영영 안 나왔다.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, appendFileSync, utimesSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { TestServer, tempWorkdir } from './harness.js'
import { readConversation, transcriptPath } from '../src/transcript.js'

const PROJECTS = join(homedir(), '.claude', 'projects')
let S, cwd, projDir, sid, file, c

/** 앱이 쓰는 것과 같은 모양의 전사 줄 */
const 사용자 = (text, at) => JSON.stringify({
  type: 'user', timestamp: new Date(at).toISOString(), uuid: randomUUID(),
  message: { role: 'user', content: text },
}) + '\n'
const 어시 = (text, at) => JSON.stringify({
  type: 'assistant', timestamp: new Date(at).toISOString(), uuid: randomUUID(),
  message: { role: 'assistant', content: [{ type: 'text', text }] },
}) + '\n'

before(async () => {
  sid = randomUUID()
  projDir = mkdtempSync(join(PROJECTS, '-po-test-'))
  file = join(projDir, `${sid}.jsonl`)
  const t0 = Date.now() - 60_000
  writeFileSync(file, 사용자('앱에서 물어본 것', t0) + 어시('앱에서 답한 것', t0 + 1000), 'utf8')

  cwd = tempWorkdir('.tmp-test-tr-')
  mkdirSync(join(cwd, '.claude'), { recursive: true })
  S = await new TestServer().start()
  c = await S.connect()
  c.send({ type: 'addExisting', name: '전사', sessionId: sid, cwd, model: 'claude-sonnet-5' })
  await c.until(m => m.type === 'roster' && m.roster.some(x => x.name === '전사'))
})

after(async () => {
  await c?.close(); await S?.stop()
  if (projDir) rmSync(projDir, { recursive: true, force: true })
  if (cwd) rmSync(cwd, { recursive: true, force: true })
})

test('전사 파일에서 대화를 읽어 온다', () => {
  const evs = readConversation(sid)
  assert.ok(evs.some(e => e.kind === 'sent' && e.text.includes('앱에서 물어본 것')), JSON.stringify(evs))
  assert.ok(evs.some(e => e.kind === 'text' && e.text.includes('앱에서 답한 것')))
  assert.ok(evs.every(e => typeof e.at === 'number'), '시각이 있어야 오피스 기록과 섞을 수 있다')
})

// 한글 폴더명이 대시로 뭉개지면서 같은 세션 ID 가 폴더 두 곳에 생길 수 있다.
// 그냥 첫 번째를 집으면 열흘 전 대화를 최신인 양 보여준다 (실측으로 겪었다).
test('같은 세션 ID 가 두 폴더에 있으면 최근 것을 본다', () => {
  const 옛폴더 = mkdtempSync(join(PROJECTS, '-po-test-old-'))
  const 옛파일 = join(옛폴더, `${sid}.jsonl`)
  try {
    writeFileSync(옛파일, 어시('오래된 폴더의 옛 대화', Date.now() - 30 * 86400_000), 'utf8')
    utimesSync(옛파일, new Date(Date.now() - 30 * 86400_000), new Date(Date.now() - 30 * 86400_000))
    assert.equal(transcriptPath(sid), file, '최근에 쓰인 쪽을 골라야 한다')
    const evs = readConversation(sid)
    assert.ok(!evs.some(e => e.text?.includes('오래된 폴더의 옛 대화')), '옛 폴더를 읽으면 안 된다')
  } finally {
    rmSync(옛폴더, { recursive: true, force: true })
  }
})

// 목록에도 같은 대화가 두 번 뜨면 어느 걸 골라야 할지 알 수 없다
test('세션 목록에 같은 세션이 두 번 안 나온다', async () => {
  const { indexSessions } = await import('../src/sessions.js')
  const 옛폴더 = mkdtempSync(join(PROJECTS, '-po-test-dup-'))
  try {
    writeFileSync(join(옛폴더, `${sid}.jsonl`), 어시('사본', Date.now() - 86400_000), 'utf8')
    const 목록 = indexSessions()
    assert.equal(목록.filter(x => x.sessionId === sid).length, 1, '한 번만 나와야 한다')
  } finally {
    rmSync(옛폴더, { recursive: true, force: true })
  }
})

test('접속하면 앱에서 한 대화가 기록에 들어 있다', async () => {
  // 오피스는 이 세션을 한 번도 안 띄웠다. 그래도 보여야 한다
  const c2 = await S.connect()
  const r = await c2.until(m => m.type === 'replay', 6000)
  const log = r.logs['전사'] ?? []
  assert.ok(log.some(e => e.text?.includes('앱에서 물어본 것')), `기록: ${JSON.stringify(log)}`)
  assert.ok(log.some(e => e.text?.includes('앱에서 답한 것')))
  await c2.close()
})

test('자는 동안 앱에서 한 말이 곧 화면으로 온다', async () => {
  const mark = c.mark()
  appendFileSync(file, 어시('자는 사이에 앱에서 온 말', Date.now()), 'utf8')
  const m = await c.until(
    x => x.type === 'replayOne' && x.who === '전사'
      && (x.log ?? []).some(e => e.text?.includes('자는 사이에 앱에서 온 말')),
    12_000, mark)
  assert.ok(m, '전사에 붙은 줄이 replayOne 으로 와야 한다')
})
