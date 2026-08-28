// 실제 claude 프로세스를 띄우는 통합 테스트. 구독 사용량을 쓰므로 기본은 건너뛴다.
//   PO_E2E=1 npm test        또는   PO_E2E=1 node --test test/e2e.test.js
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { TestServer, tempWorkdir } from './harness.js'

const RUN = process.env.PO_E2E === '1'

describe('세션 수명주기 (실제 프로세스)', { skip: RUN ? false : 'PO_E2E=1 일 때만 돕니다' }, () => {
  let S, cwd, c
  before(async () => {
    S = await new TestServer().start()
    cwd = tempWorkdir('.tmp-e2e-')
    writeFileSync(join(cwd, 'MARKER.txt'), 'e2e', 'utf8')
    c = await S.connect()
  })
  after(async () => {
    try { c?.send({ type: 'sleep', who: '테스터' }); await new Promise(r => setTimeout(r, 2500)) } catch {}
    await c?.close()
    await S?.stop()
    if (cwd) rmSync(cwd, { recursive: true, force: true })
  })

  test('캐릭터를 올리고 첫 명령으로 세션이 생긴다', async () => {
    c.send({ type: 'addNew', name: '테스터', cwd, model: 'claude-sonnet-5', effort: 'low' })
    await c.until(m => m.type === 'roster' && m.roster.some(x => x.name === '테스터'))

    const at = c.mark()
    c.send({ type: 'say', to: '테스터', text: '"완료"라고만 답해. 도구는 쓰지 마.' })

    // 기동 → 작업 → 응답
    await c.until(m => m.type === 'roster' &&
      ['starting', 'working'].includes(m.roster.find(x => x.name === '테스터')?.state), 25000, at)
    const text = await c.until(m => m.type === 'event' && m.who === '테스터' && m.kind === 'text', 90000, at)
    assert.match(text.text, /완료/)

    const done = await c.until(m => m.type === 'roster' &&
      m.roster.find(x => x.name === '테스터')?.state === 'idle', 60000)
    const ch = done.roster.find(x => x.name === '테스터')
    assert.match(ch.sessionId ?? '', /^[0-9a-f-]{36}$/, `세션 ID 가 안 생겼다: ${ch.sessionId}`)
    assert.ok(ch.slashCommands?.length > 100, `슬래시 명령이 ${ch.slashCommands?.length}개뿐`)
    assert.equal(ch.permissionMode, 'auto')
  })

  test('대화가 실제 세션 파일에 쌓인다', async () => {
    const r = await S.json('/api/roster')
    const sid = r.find(x => x.name === '테스터').sessionId
    const base = join(homedir(), '.claude', 'projects')
    const hit = readdirSync(base).some(d => existsSync(join(base, d, sid + '.jsonl')))
    assert.ok(hit, `${sid}.jsonl 을 못 찾았다`)
  })

  test('재우면 자고, 로스터에 세션 ID 가 남는다', async () => {
    const at = c.mark()
    c.send({ type: 'sleep', who: '테스터' })
    await c.until(m => m.type === 'roster' &&
      m.roster.find(x => x.name === '테스터')?.state === 'asleep', 20000, at)
    assert.ok(S.readState('roster.json').characters.find(x => x.name === '테스터').sessionId)
  })

  test('같은 세션으로 이어서 기억한다', async () => {
    const at = c.mark()
    c.send({ type: 'say', to: '테스터', text: '방금 내가 뭐라고 답하라고 했지? 그 단어만 말해.' })
    const text = await c.until(m => m.type === 'event' && m.who === '테스터' && m.kind === 'text' &&
      /완료/.test(m.text), 90000, at)
    assert.match(text.text, /완료/)
  })
})

// 메시지 없이 깨우는 경로. 턴을 안 쓰므로 사용량이 거의 안 든다.
// 여기가 두 번 연달아 틀렸다 — 처음엔 working 으로 굳었고, 'init 오면 idle' 로
// 고쳤더니 starting 에서 굳었다. claude 는 사용자 턴이 들어가기 전엔 init 을 안 준다.
describe('빈 손으로 깨우기 (실제 프로세스)', { skip: RUN ? false : 'PO_E2E=1 일 때만 돕니다' }, () => {
  let S, cwd, c
  before(async () => {
    S = await new TestServer().start()
    cwd = tempWorkdir('.tmp-e2e-wake-')
    c = await S.connect()
  })
  after(async () => {
    try { c?.send({ type: 'sleep', who: '빈손' }); await new Promise(r => setTimeout(r, 2500)) } catch {}
    await c?.close(); await S?.stop()
    if (cwd) rmSync(cwd, { recursive: true, force: true })
  })

  test('깨우면 idle 이 되고 working·starting 으로 굳지 않는다', async () => {
    c.send({ type: 'addNew', name: '빈손', cwd, model: 'claude-sonnet-5', effort: 'low' })
    await c.until(m => m.type === 'roster' && m.roster.some(x => x.name === '빈손'))

    const mark = c.mark()
    c.send({ type: 'wake', who: '빈손' })
    const 상태 = m => m.type === 'roster' && m.roster.find(x => x.name === '빈손')?.state

    await c.until(m => 상태(m) === 'idle', 20000, mark)

    // 잠깐 두고 봐도 idle 을 지켜야 한다 (뒤늦게 working 으로 튀면 안 된다)
    await new Promise(r => setTimeout(r, 3000))
    const r = await S.json('/api/roster')
    const me = r.find(x => x.name === '빈손')
    assert.equal(me.state, 'idle', `깨어 있고 할 일이 없으면 idle 이어야 한다 (지금: ${me.state})`)
  })
})

// 선택질문에 오피스가 직접 답할 수 있는가.
// 질문은 권한 요청과 같은 control_request 통로로 오지만, 그냥 허용하면
// "The user did not answer the questions." 가 되고 아무 답도 안 간다.
// 고른 답은 updatedInput.answers 에 {질문: 답} 으로 실어야 한다.
describe('선택질문에 답하기 (실제 프로세스)', { skip: RUN ? false : 'PO_E2E=1 일 때만 돕니다' }, () => {
  let S, cwd, c
  before(async () => {
    S = await new TestServer().start()
    cwd = tempWorkdir('.tmp-e2e-ask-')
    c = await S.connect()
  })
  after(async () => {
    try { c?.send({ type: 'sleep', who: '물음이' }); await new Promise(r => setTimeout(r, 2500)) } catch {}
    await c?.close(); await S?.stop()
    if (cwd) rmSync(cwd, { recursive: true, force: true })
  })

  test('물어보면 blocked 가 되고, 골라 주면 이어서 답한다', async () => {
    c.send({ type: 'addNew', name: '물음이', cwd, model: 'claude-sonnet-5', effort: 'low' })
    await c.until(m => m.type === 'roster' && m.roster.some(x => x.name === '물음이'))

    const mark = c.mark()
    c.send({ type: 'say', to: '물음이',
      text: 'AskUserQuestion 도구를 써서 나에게 딱 하나만 물어봐: "점심 뭐 먹을까?" 보기는 "김밥" 과 "라면". '
          + '다른 도구는 쓰지 말고 그 질문만 해라.' })

    const q = await c.until(m => m.type === 'event' && m.kind === 'question' && m.who === '물음이', 90_000, mark)
    assert.ok(Array.isArray(q.questions) && q.questions.length, `질문이 와야 한다: ${JSON.stringify(q)}`)
    assert.ok(q.requestId, '답하려면 requestId 가 있어야 한다')

    // 물어보는 동안은 손이 필요한 상태여야 한다
    const st = await c.until(m => m.type === 'roster'
      && m.roster.find(x => x.name === '물음이')?.state === 'blocked', 10_000)
    const me = st.roster.find(x => x.name === '물음이')
    assert.ok(me.pendingQuestion, '명부에 물음이 실려 나가야 화면에서 알 수 있다')

    // 골라서 답한다 — 이게 먹히는지가 핵심이다
    const mark2 = c.mark()
    const 첫질문 = q.questions[0].question
    const 첫보기 = q.questions[0].options?.[0]?.label ?? '김밥'
    c.send({ type: 'answerQuestion', who: '물음이', requestId: q.requestId,
             answers: { [첫질문]: 첫보기 } })

    await c.until(m => m.type === 'event' && m.kind === 'questionAnswered' && m.who === '물음이', 10_000, mark2)
    // 답이 먹혔으면 턴이 이어져서 끝난다. 안 먹히면 여기서 멈춘다
    const done = await c.until(m => m.type === 'roster'
      && ['idle', 'asleep'].includes(m.roster.find(x => x.name === '물음이')?.state), 120_000, mark2)
    const fin = done.roster.find(x => x.name === '물음이')
    assert.equal(fin.pendingQuestion, null, '답한 뒤에는 물음이 남으면 안 된다')
  })
})
