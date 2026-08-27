// 기록 이벤트 크기 상한. 건수(600)만 막고 크기를 안 막아서
// 큰 파일을 Read 한 toolResult 하나가 수백 KB씩 들어오던 자리다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { trimEvent, EV_CAP } from '../src/logcap.js'

const 긴글 = n => '가'.repeat(n)

test('상한을 넘는 text 는 잘리고 표시가 남는다', () => {
  const ev = { kind: 'toolResult', who: '갑', text: 긴글(50_000) }
  const t = trimEvent(ev)
  assert.ok(t.text.length < 5000, t.text.length)
  assert.equal(t.truncated, true)
  assert.match(t.text, /잘림/)
})

test('상한 안쪽이면 원본 그대로 (객체도 안 바꾼다)', () => {
  const ev = { kind: 'text', who: '갑', text: '짧다' }
  assert.equal(trimEvent(ev), ev)
})

test('상한이 없는 종류는 손대지 않는다', () => {
  const ev = { kind: 'compacted', who: '갑', trigger: 'auto' }
  assert.equal(trimEvent(ev), ev)
})

test('input 은 키를 살린 채 값만 자른다', () => {
  // 통째로 갈아치웠더니 app.js 의 요약줄이 Object.values(input)[0] 로
  // 첫 값을 집어서 `Write  /a/b.txt` 가 `Write  {"file_path":…` 로 깨졌다
  const ev = { kind: 'tool', who: '갑', name: 'Write', input: { file_path: '/a/b.txt', content: 긴글(50_000) } }
  const t = trimEvent(ev)
  assert.equal(Object.keys(t.input)[0], 'file_path')
  assert.equal(t.input.file_path, '/a/b.txt', '짧은 값은 그대로여야 한다')
  assert.ok(t.input.content.length < 5000)
  assert.equal(t.truncated, true)
})

test('permissionRequest 도 상한이 걸려 있다', () => {
  // 여기가 빠져 있으면 같은 구멍이 다른 이름으로 남는다
  assert.ok(EV_CAP.permissionRequest, 'EV_CAP 에 permissionRequest 가 있어야 한다')
  const t = trimEvent({ kind: 'permissionRequest', who: '갑', input: { content: 긴글(80_000) } })
  assert.ok(JSON.stringify(t).length < 20_000, JSON.stringify(t).length)
})

test('기록에 남는 종류는 전부 상한이 있거나, 애초에 클 수 없다', () => {
  // KEEP 에 있는데 EV_CAP 에 없고 자유 텍스트를 들고 오는 종류가 새로 생기면 여기서 걸린다
  const 큰거_가능 = ['text', 'tool', 'toolResult', 'peerMessage', 'channelMessage', 'sent', 'error', 'permissionRequest']
  for (const k of 큰거_가능) assert.ok(EV_CAP[k], `${k} 에 상한이 없다`)
})
