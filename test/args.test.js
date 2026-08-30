// 명령줄 조립. 여기가 틀어지면 데스크톱 앱과 다르게 돌아간다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildArgs, userTurn, OFFICE_TOOLS } from '../src/claude-args.js'

const has = (a, f) => a.includes(f)
const valOf = (a, f) => a[a.indexOf(f) + 1]

test('--bare 는 절대 들어가지 않는다', () => {
  // --bare 는 스킬·훅·MCP·CLAUDE.md 자동 발견을 전부 끈다
  assert.ok(!has(buildArgs({ name: '가' }), '--bare'))
  assert.ok(!has(buildArgs({}), '--bare'))
})

test('양방향 stream-json 이 켜져 있다', () => {
  const a = buildArgs({ name: '가' })
  assert.equal(valOf(a, '--output-format'), 'stream-json')
  assert.equal(valOf(a, '--input-format'), 'stream-json')
  assert.ok(has(a, '--verbose'))
  assert.ok(has(a, '--include-partial-messages'))
  assert.ok(has(a, '--replay-user-messages'))
})

test('-p 는 쓰지 않는다 (앱과 동일)', () => {
  assert.ok(!has(buildArgs({ name: '가' }), '-p'))
  assert.ok(!has(buildArgs({ name: '가' }), '--print'))
})

test('권한 프롬프트와 설정 소스가 붙는다', () => {
  const a = buildArgs({ name: '가' })
  assert.equal(valOf(a, '--permission-prompt-tool'), 'stdio')
  assert.ok(a.includes('--setting-sources=user,project,local'))
  assert.equal(valOf(a, '--autocompact'), 'auto')
})

test('이름·모델·effort·재개가 넘어간다', () => {
  const a = buildArgs({ name: '감독', model: 'claude-opus-5', effort: 'high', sessionId: 'abc-123' })
  assert.equal(valOf(a, '--name'), '감독')
  assert.equal(valOf(a, '--model'), 'claude-opus-5')
  assert.equal(valOf(a, '--effort'), 'high')
  assert.equal(valOf(a, '--resume'), 'abc-123')
})

test('없는 값은 플래그 자체를 안 만든다', () => {
  const a = buildArgs({ name: '가' })
  assert.ok(!has(a, '--model'))
  assert.ok(!has(a, '--effort'))
  assert.ok(!has(a, '--resume'))
})

test('권한 모드 기본값은 auto', () => {
  assert.equal(valOf(buildArgs({ name: '가' }), '--permission-mode'), 'auto')
  assert.equal(valOf(buildArgs({ name: '가', permissionMode: 'default' }), '--permission-mode'), 'default')
})

test('office MCP 도구를 붙이고 허용 목록에 넣는다', () => {
  const a = buildArgs({ name: '가' })
  const cfg = JSON.parse(valOf(a, '--mcp-config'))
  assert.ok(cfg.mcpServers.office.command)
  const allowed = valOf(a, '--allowedTools')
  // 허용 목록에서 빠진 도구는 부를 때마다 권한 창이 뜬다. 도구를 늘리면 여기도 늘어야 한다
  for (const t of OFFICE_TOOLS) {
    assert.match(allowed, new RegExp(`mcp__office__${t}(,|$)`), `허용 목록에 ${t} 가 없다`)
  }
})

test('MCP 서버가 실제로 내놓는 도구와 허용 목록이 일치한다', () => {
  // 도구를 추가하고 허용 목록에 안 넣는 실수를 여기서 잡는다
  const src = readFileSync(new URL('../src/office-mcp.cjs', import.meta.url), 'utf8')
  const declared = [...src.matchAll(/^\s*name: '([a-z_]+)',$/gm)].map(m => m[1])
  assert.deepEqual([...declared].sort(), [...OFFICE_TOOLS].sort())
})

test('예약을 어떻게 걸어야 하는지 캐릭터에게 알려 준다', () => {
  const a = buildArgs({ name: '가' })
  const brief = valOf(a, '--append-system-prompt')
  assert.match(brief, /schedule_self/)
  // 왜 CronCreate 를 쓰면 안 되는지까지 말해야 한다 — 안 그러면 하던 대로 한다
  assert.match(brief, /CronCreate/)
  assert.match(brief, /ScheduleWakeup/)
  assert.match(brief, /사라지/)   // 왜 안 되는지를 말해야 한다
})

test('officeTools:false 면 MCP 도, 안내도 안 붙인다', () => {
  const a = buildArgs({ name: '가', officeTools: false })
  assert.ok(!has(a, '--mcp-config'))
  assert.ok(!has(a, '--allowedTools'))
  assert.ok(!has(a, '--append-system-prompt'))
})

test('게이트가 있으면 플러그인 경로가 하나 더 붙는다', () => {
  const withGate = buildArgs({ name: '가', gate: { file: 'out.txt' } })
  const without = buildArgs({ name: '가' })
  const count = a => a.filter(x => x === '--plugin-dir').length
  assert.equal(count(withGate), count(without) + 1)
})

test('userTurn 은 한 줄짜리 JSON 이다', () => {
  const line = userTurn('안녕')
  assert.ok(line.endsWith('\n'))
  assert.equal(line.split('\n').filter(Boolean).length, 1)
  const o = JSON.parse(line)
  assert.equal(o.type, 'user')
  assert.equal(o.message.role, 'user')
  assert.equal(o.message.content, '안녕')
  assert.equal(o.parent_tool_use_id, null)
})
