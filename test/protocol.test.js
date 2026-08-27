// protocol.js 는 순수 함수 — 실제 스트림에서 관측한 페이로드로 검증한다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalize } from '../src/protocol.js'

const one = msg => { const r = normalize(msg); assert.equal(r.length, 1, JSON.stringify(r)); return r[0] }

test('init 이벤트에서 세션 정보를 뽑는다', () => {
  const e = one({ type: 'system', subtype: 'init', session_id: 'abc', model: 'opus',
    permissionMode: 'auto', slash_commands: ['a', 'b'],
    mcp_servers: [{ name: 'x', status: 'connected' }] })
  assert.equal(e.kind, 'init')
  assert.equal(e.sessionId, 'abc')
  assert.equal(e.slashCommands.length, 2)
  assert.deepEqual(e.mcpServers, [{ name: 'x', status: 'connected' }])
})

test('assistant 블록을 텍스트와 툴로 나눈다', () => {
  const r = normalize({ type: 'assistant', message: { content: [
    { type: 'text', text: '안녕' },
    { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/x' } }] } })
  assert.deepEqual(r.map(x => x.kind), ['text', 'tool'])
  assert.equal(r[1].name, 'Read')
})

test('서브에이전트는 parent 로 구분된다', () => {
  const e = one({ type: 'assistant', parent_tool_use_id: 'p1',
    message: { content: [{ type: 'text', text: 'sub' }] } })
  assert.equal(e.parent, 'p1')
})

test('tool_result 를 툴 id 로 짝짓는다', () => {
  const e = one({ type: 'user', message: { content: [
    { type: 'tool_result', tool_use_id: 't1', content: '내용', is_error: false }] } })
  assert.equal(e.kind, 'toolResult')
  assert.equal(e.id, 't1')
  assert.equal(e.text, '내용')
})

test('권한 요청을 control_request 에서 뽑는다', () => {
  const e = one({ type: 'control_request', request_id: 'r1', request: {
    subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash',
    input: { command: 'ls' }, description: '목록',
    blocked_path: '/tmp/x', tool_use_id: 'tu1',
    permission_suggestions: [{ type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [] }] } })
  assert.equal(e.kind, 'permissionRequest')
  assert.equal(e.requestId, 'r1')
  assert.equal(e.toolName, 'Bash')
  assert.equal(e.suggestions.length, 1)
})

test('peer 메시지를 attachment 에서 뽑는다 (턴 진행 중 형태)', () => {
  const e = one({ type: 'attachment', attachment: { type: 'queued_command',
    prompt: '<x>본문</x>', origin: { kind: 'peer', name: '작가', body: '콘티 확인', msg_id: 'm1' } } })
  assert.equal(e.kind, 'peerMessage')
  assert.equal(e.from, '작가')
  assert.equal(e.text, '콘티 확인')
})

test('Stop 훅이 stderr 를 내면 게이트 차단으로 본다', () => {
  const e = one({ type: 'system', subtype: 'hook_response', hook_event: 'Stop',
    exit_code: 2, stderr: '완료 조건 미충족 (1/3)' })
  assert.equal(e.kind, 'gateBlocked')
  assert.match(e.reason, /미충족/)
})

test('게이트 포기 신호를 구분한다', () => {
  const e = one({ type: 'system', subtype: 'hook_response', hook_event: 'Stop',
    exit_code: 0, stderr: 'PO_GATE_GIVEUP 3회 실패' })
  assert.equal(e.kind, 'gateGaveUp')
})

test('result 에서 비용·컨텍스트를 계산한다', () => {
  const e = one({ type: 'result', subtype: 'success', total_cost_usd: 0.3,
    modelUsage: { 'claude-opus-5': { costUSD: 0.3, inputTokens: 2,
      cacheReadInputTokens: 100, cacheCreationInputTokens: 50, contextWindow: 1000 } } })
  assert.equal(e.contextUsed, 152)
  assert.equal(e.contextWindow, 1000)
  assert.equal(e.isBudgetExceeded, false)
})

test('예산 초과 result 를 구분한다', () => {
  const e = one({ type: 'result', subtype: 'error_max_budget_usd', total_cost_usd: 5.01 })
  assert.equal(e.isBudgetExceeded, true)
})

test('api_retry 를 재시도 이벤트로 만든다', () => {
  const e = one({ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 5,
    error: 'overloaded', retry_delay_ms: 1200 })
  assert.equal(e.kind, 'retry')
  assert.equal(e.attempt, 2)
})

test('알 수 없는 타입도 버리지 않는다', () => {
  const e = one({ type: 'weird_thing', x: 1 })
  assert.equal(e.kind, 'other')
})
