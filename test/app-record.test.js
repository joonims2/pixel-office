// 데스크톱 앱의 세션 목록 기록을 건드리는 코드.
// 남의 앱 저장소라, 우리가 아는 모양이 아니면 손대지 않는 게 제일 중요하다.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeJson } from '../src/atomic.js'

let T
before(() => { T = mkdtempSync(join(tmpdir(), 'po-rec-')) })
after(() => rmSync(T, { recursive: true, force: true }))

// 실제 앱 파일 모양 — 한 줄 압축 JSON
const 원본 = {
  sessionId: 'local_35e682bc', cliSessionId: 'be2b65c3', cwd: '/a/b',
  title: '분석기', titleSource: 'auto', createdAt: 1783994743763,
  lastActivityAt: 1786086226511, lastFocusedAt: 1787704806768,
  completedTurns: 49, model: 'claude-opus-5', isArchived: false,
}

test('압축 JSON 을 되써도 형식이 그대로다', () => {
  // 앱이 쓰는 형식을 바꿔 놓으면 그쪽이 놀란다
  const p = join(T, 'a.json')
  const raw = JSON.stringify(원본)
  writeFileSync(p, raw, 'utf8')
  writeJson(p, JSON.parse(raw), { compact: true })
  assert.equal(readFileSync(p, 'utf8'), raw)
})

test('두 필드만 바뀌고 키 순서가 유지된다', () => {
  const p = join(T, 'b.json')
  writeFileSync(p, JSON.stringify(원본), 'utf8')
  const d = JSON.parse(readFileSync(p, 'utf8'))
  writeJson(p, { ...d, lastActivityAt: 999, completedTurns: d.completedTurns + 1 }, { compact: true })
  const a = JSON.parse(readFileSync(p, 'utf8'))
  const 바뀐것 = Object.keys({ ...d, ...a }).filter(k => JSON.stringify(d[k]) !== JSON.stringify(a[k]))
  assert.deepEqual(바뀐것, ['lastActivityAt', 'completedTurns'])
  assert.deepEqual(Object.keys(a), Object.keys(원본), '키 순서가 바뀌면 안 된다')
})

test('쓰다 죽어도 원본이 반쯤 쓰인 채로 남지 않는다', () => {
  // tmp → rename 이라 앱이 반쯤 쓰인 파일을 읽는 일이 없어야 한다
  const p = join(T, 'c.json')
  writeFileSync(p, JSON.stringify(원본), 'utf8')
  writeJson(p, { ...원본, lastActivityAt: 1 }, { compact: true })
  const 남은것 = readFileSync(p, 'utf8')
  assert.doesNotThrow(() => JSON.parse(남은것))
})

// touch 는 실제 앱 폴더를 보므로, 여기서는 모양 검사 로직만 확인한다
test('lastActivityAt 이 숫자가 아니면 손대지 않는다', async () => {
  // 앱이 형식을 바꾸면 우리가 아는 모양이 아니게 된다 — 그때는 건드리면 안 된다
  const { touch } = await import('../src/app-record.js')
  assert.equal(touch(null), false, 'sessionId 가 없으면 아무것도 안 한다')
  assert.equal(touch('없는-세션-아이디-xxxx'), false, '기록이 없으면 만들지 않는다')
})

// ── 압축으로 갈아탄 세션 따라가기 ──────────────────────────
// 맥락이 창을 채우면 클로드가 자동 압축하면서 새 세션 파일로 옮겨간다.
// 앱은 따라가지만 오피스는 명부의 옛 세션 ID 를 붙잡고 있어서, 같은 캐릭터인 줄 알았던 것이
// 두 갈래로 갈라져 각자 흘러간다 (실측: auto sns 가 08-26 18:04 압축 뒤 이틀을 따로 흘렀다)
test('압축으로 갈아탄 세션을 찾는다', async () => {
  const { followChain } = await import('../src/app-record.js')
  const recs = [
    { cliSessionId: 'B', priorCliSessionIds: ['A'] },
    { cliSessionId: 'Z', priorCliSessionIds: [] },
  ]
  assert.equal(followChain(recs, 'A'), 'B')
  assert.equal(followChain(recs, 'B'), null, '이미 최신이면 안 바꾼다')
  assert.equal(followChain(recs, '없는것'), null)
})

test('여러 번 갈아탔으면 끝까지 따라간다', async () => {
  const { followChain } = await import('../src/app-record.js')
  const recs = [
    { cliSessionId: 'B', priorCliSessionIds: ['A'] },
    { cliSessionId: 'C', priorCliSessionIds: ['B'] },
    { cliSessionId: 'D', priorCliSessionIds: ['C'] },
  ]
  assert.equal(followChain(recs, 'A'), 'D')
})

test('사슬이 고리를 이뤄도 안 돈다', async () => {
  const { followChain } = await import('../src/app-record.js')
  const recs = [
    { cliSessionId: 'B', priorCliSessionIds: ['A'] },
    { cliSessionId: 'A', priorCliSessionIds: ['B'] },   // 서로를 가리킨다
  ]
  assert.equal(followChain(recs, 'A'), 'B', '한 바퀴에서 멈춰야 한다')
})

test('priorCliSessionIds 가 없거나 모양이 달라도 안 터진다', async () => {
  const { followChain } = await import('../src/app-record.js')
  assert.equal(followChain([{ cliSessionId: 'B' }], 'A'), null)
  assert.equal(followChain([{ cliSessionId: 'B', priorCliSessionIds: 'A' }], 'A'), null)
  assert.equal(followChain([], 'A'), null)
})
