import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Schedules } from '../src/schedules.js'

/** roster 흉내 — say 를 몇 번 어떻게 불렀는지만 본다 */
function fakeRoster(states = {}) {
  const said = []
  return {
    said,
    states,
    get: n => (n in states ? { name: n, state: states[n] } : null),
    say: (n, t) => { said.push({ who: n, text: t }) },
  }
}

function tmpFile() {
  const dir = mkdtempSync(join(tmpdir(), 'po-sched-'))
  return { file: join(dir, 'schedules.json'), cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test('언제 돌릴지 안 정하면 거부한다', () => {
  const { file, cleanup } = tmpFile()
  const s = new Schedules({ roster: fakeRoster(), file })
  assert.throws(() => s.add({ who: 'a', prompt: '해' }), /언제/)
  assert.throws(() => s.add({ who: 'a', prompt: '해', cron: '*/5 * * * *', fireAt: Date.now() + 1000 }), /하나만/)
  cleanup()
})

test('빈 캐릭터·빈 지시는 거부한다', () => {
  const { file, cleanup } = tmpFile()
  const s = new Schedules({ roster: fakeRoster(), file })
  assert.throws(() => s.add({ who: '', prompt: '해', cron: '* * * * *' }), /캐릭터/)
  assert.throws(() => s.add({ who: 'a', prompt: '   ', cron: '* * * * *' }), /무엇을/)
  cleanup()
})

test('틀린 cron 은 거부한다', () => {
  const { file, cleanup } = tmpFile()
  const s = new Schedules({ roster: fakeRoster(), file })
  assert.throws(() => s.add({ who: 'a', prompt: '해', cron: '엉망' }))
  cleanup()
})

test('이미 지난 한 번짜리는 거부한다', () => {
  const { file, cleanup } = tmpFile()
  const s = new Schedules({ roster: fakeRoster(), file })
  assert.throws(() => s.add({ who: 'a', prompt: '해', fireAt: Date.now() - 60_000 }), /실행될 시각/)
  cleanup()
})

test('시간이 되면 캐릭터에게 말을 건다', () => {
  const { file, cleanup } = tmpFile()
  const roster = fakeRoster({ a: 'idle' })
  const s = new Schedules({ roster, file })
  const it = s.add({ who: 'a', prompt: '버퍼 채워', cron: '* * * * *' })
  it.nextRunAt = Date.now() - 1000
  s.items[0].nextRunAt = Date.now() - 1000
  s.start(); s.stop()
  assert.equal(roster.said.length, 1)
  assert.deepEqual(roster.said[0], { who: 'a', text: '버퍼 채워' })
  assert.ok(s.items[0].nextRunAt > Date.now(), '다음 시각이 미래로 잡혀야 한다')
  assert.equal(s.items[0].runs, 1)
  cleanup()
})

test('자고 있어도 말을 건다 — say 가 깨운다', () => {
  const { file, cleanup } = tmpFile()
  const roster = fakeRoster({ a: 'asleep' })
  const s = new Schedules({ roster, file })
  s.add({ who: 'a', prompt: '해', cron: '* * * * *' })
  s.items[0].nextRunAt = Date.now() - 1000
  s.start(); s.stop()
  assert.equal(roster.said.length, 1)
  cleanup()
})

test('일하는 중이면 미뤘다가 끝난 뒤에 넣는다', () => {
  const { file, cleanup } = tmpFile()
  const roster = fakeRoster({ a: 'working' })
  const s = new Schedules({ roster, file })
  s.add({ who: 'a', prompt: '해', cron: '* * * * *' })
  s.items[0].nextRunAt = Date.now() - 1000

  s.start(); s.stop()
  assert.equal(roster.said.length, 0, '일하는 중에는 안 넣는다')
  assert.ok(s.items[0].heldSince, '기다리는 중으로 표시된다')
  assert.ok(s.items[0].nextRunAt <= Date.now(), '시각을 밀지 않는다 — 끝나면 바로 돌아야 한다')

  roster.states.a = 'idle'
  s.start(); s.stop()
  assert.equal(roster.said.length, 1, '끝나면 바로 넣는다')
  assert.equal(s.items[0].heldSince, null)
  cleanup()
})

test('막힌 캐릭터에게도 안 밀어 넣는다', () => {
  const { file, cleanup } = tmpFile()
  const roster = fakeRoster({ a: 'blocked' })
  const s = new Schedules({ roster, file })
  s.add({ who: 'a', prompt: '해', cron: '* * * * *' })
  s.items[0].nextRunAt = Date.now() - 1000
  s.start(); s.stop()
  assert.equal(roster.said.length, 0)
  cleanup()
})

test('계정 한도가 막고 있으면 안 넣고, 풀리면 바로 넣는다', () => {
  const { file, cleanup } = tmpFile()
  const roster = fakeRoster({ a: 'idle' })
  const s = new Schedules({ roster, file })
  s.add({ who: 'a', prompt: '해', cron: '* * * * *' })
  s.items[0].nextRunAt = Date.now() - 1000

  s.setLimited({ window: 'fiveHour', until: Date.now() + 3600_000 })
  s.start(); s.stop()
  assert.equal(roster.said.length, 0, '한도 중에는 안 넣는다')
  assert.equal(s.waitingCount(), 1)

  s.setLimited(null)
  s.start(); s.stop()
  assert.equal(roster.said.length, 1, '풀리면 바로 넣는다')
  cleanup()
})

test('한 번짜리는 돌고 나면 꺼진다', () => {
  const { file, cleanup } = tmpFile()
  const roster = fakeRoster({ a: 'idle' })
  const s = new Schedules({ roster, file })
  s.add({ who: 'a', prompt: '해', fireAt: Date.now() + 60_000 })
  s.items[0].nextRunAt = Date.now() - 1000
  s.start(); s.stop()
  assert.equal(roster.said.length, 1)
  assert.equal(s.items[0].enabled, false)
  assert.equal(s.items[0].nextRunAt, null)
  cleanup()
})

test('서버가 꺼져 있던 동안 밀린 건 몰아치지 않는다', () => {
  const { file, cleanup } = tmpFile()
  const roster = fakeRoster({ a: 'idle' })
  const s1 = new Schedules({ roster, file })
  s1.add({ who: 'a', prompt: '해', cron: '*/1 * * * *' })   // 1분마다
  // 서버가 꺼진 채 몇 시간이 지났다고 치고 다시 읽는다
  const s2 = new Schedules({ roster, file })
  assert.equal(s2.items.length, 1)
  assert.ok(s2.items[0].nextRunAt > Date.now(), '켤 때 지금 기준으로 다시 잡는다')
  s2.start(); s2.stop()
  assert.equal(roster.said.length, 0, '켜자마자 밀린 걸 쏟아붓지 않는다')
  cleanup()
})

test('껐다 켜도 남는다', () => {
  const { file, cleanup } = tmpFile()
  const roster = fakeRoster({ a: 'idle' })
  const s1 = new Schedules({ roster, file })
  s1.add({ who: 'a', prompt: '버퍼 채워', cron: '0 9 * * *', note: '아침' })
  const s2 = new Schedules({ roster, file })
  assert.equal(s2.items.length, 1)
  assert.equal(s2.items[0].prompt, '버퍼 채워')
  assert.equal(s2.items[0].note, '아침')
  cleanup()
})

test('망가진 줄은 버리고 나머지는 살린다', () => {
  const { file, cleanup } = tmpFile()
  const roster = fakeRoster({ a: 'idle' })
  const s1 = new Schedules({ roster, file })
  s1.add({ who: 'a', prompt: '멀쩡', cron: '0 9 * * *' })
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  raw.items.push({ id: 'x', who: '', prompt: '', cron: '엉망' })
  raw.items.push({ id: 'y', who: 'a', prompt: '이것도 멀쩡', cron: '0 10 * * *' })
  writeFileSync(file, JSON.stringify(raw))
  const s2 = new Schedules({ roster, file })
  assert.equal(s2.items.length, 2)
  assert.deepEqual(s2.items.map(i => i.prompt), ['멀쩡', '이것도 멀쩡'])
  cleanup()
})

test('안 재우기 판단에 쓰는 것들', () => {
  const { file, cleanup } = tmpFile()
  const s = new Schedules({ roster: fakeRoster({ a: 'idle', b: 'idle' }), file })
  s.add({ who: 'a', prompt: '해', cron: '0 9 * * *' })
  assert.equal(s.hasFor('a'), true)
  assert.equal(s.hasFor('b'), false)
  assert.deepEqual(s.whoHas(), ['a'])
  assert.ok(s.nextFor('a') > Date.now())
  assert.equal(s.nextFor('b'), null)

  s.update(s.items[0].id, { enabled: false })
  assert.equal(s.hasFor('a'), false, '꺼둔 예약은 안 센다')
  cleanup()
})

test('캐릭터 이름이 바뀌면 예약도 따라간다', () => {
  const { file, cleanup } = tmpFile()
  const s = new Schedules({ roster: fakeRoster({ a: 'idle' }), file })
  s.add({ who: 'a', prompt: '해', cron: '0 9 * * *' })
  s.renameOwner('a', 'b')
  assert.equal(s.hasFor('b'), true)
  assert.equal(s.hasFor('a'), false)
  s.removeOwner('b')
  assert.equal(s.items.length, 0)
  cleanup()
})
