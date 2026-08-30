import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCron, nextAfter, describeCron } from '../src/cron.js'

/** 지역 시간으로 Date 를 만든다 — cron 이 전부 지역 시간 기준이라 UTC 로 쓰면 안 된다 */
const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 0, 0)
const fmt = d => d && `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

test('다섯 칸이 아니면 거부한다', () => {
  assert.throws(() => parseCron('* * * *'))
  assert.throws(() => parseCron('* * * * * *'))
  assert.throws(() => parseCron(''))
})

test('범위를 벗어나면 거부한다', () => {
  assert.throws(() => parseCron('60 * * * *'))
  assert.throws(() => parseCron('* 24 * * *'))
  assert.throws(() => parseCron('* * 0 * *'))
  assert.throws(() => parseCron('* * * 13 *'))
  assert.throws(() => parseCron('* * * * 8'))
  assert.throws(() => parseCron('5-1 * * * *'))
})

test('간격이 0 이거나 음수면 거부한다', () => {
  assert.throws(() => parseCron('*/0 * * * *'))
  assert.throws(() => parseCron('*/-1 * * * *'))
})

test('매분', () => {
  assert.equal(fmt(nextAfter('* * * * *', at(2026, 8, 29, 10, 30))), '2026-08-29 10:31')
})

test('N분마다 — 다음 배수로 간다', () => {
  assert.equal(fmt(nextAfter('*/20 * * * *', at(2026, 8, 29, 10, 5))), '2026-08-29 10:20')
  assert.equal(fmt(nextAfter('*/20 * * * *', at(2026, 8, 29, 10, 40))), '2026-08-29 11:00')
})

test('지금 시각과 딱 맞아도 다음 것을 준다 — 같은 분에 두 번 돌면 안 된다', () => {
  assert.equal(fmt(nextAfter('*/20 * * * *', at(2026, 8, 29, 10, 20))), '2026-08-29 10:40')
})

test('매일 정해진 시각 — 지났으면 내일', () => {
  assert.equal(fmt(nextAfter('30 9 * * *', at(2026, 8, 29, 8, 0))), '2026-08-29 09:30')
  assert.equal(fmt(nextAfter('30 9 * * *', at(2026, 8, 29, 10, 0))), '2026-08-30 09:30')
})

test('평일만', () => {
  // 2026-08-29 는 토요일
  assert.equal(fmt(nextAfter('0 9 * * 1-5', at(2026, 8, 29, 12, 0))), '2026-08-31 09:00')
})

test('요일 7 도 일요일이다', () => {
  assert.equal(fmt(nextAfter('0 9 * * 7', at(2026, 8, 29, 12, 0))),
               fmt(nextAfter('0 9 * * 0', at(2026, 8, 29, 12, 0))))
})

test('쉼표로 여러 개', () => {
  assert.equal(fmt(nextAfter('0,30 * * * *', at(2026, 8, 29, 10, 5))), '2026-08-29 10:30')
  assert.equal(fmt(nextAfter('0,30 * * * *', at(2026, 8, 29, 10, 31))), '2026-08-29 11:00')
})

test('범위와 간격을 같이', () => {
  assert.equal(fmt(nextAfter('0 9-17/4 * * *', at(2026, 8, 29, 10, 0))), '2026-08-29 13:00')
})

test('일과 요일이 둘 다 지정되면 둘 중 하나만 맞아도 된다', () => {
  // 매월 1일 또는 매주 월요일. 2026-08-29(토) 다음은 8/31(월)이지 9/1(화)이 아니다
  assert.equal(fmt(nextAfter('0 0 1 * 1', at(2026, 8, 29, 12, 0))), '2026-08-31 00:00')
})

test('한쪽만 지정되면 그쪽만 본다', () => {
  // 요일이 * 이므로 일(日)만 본다 — 9월 1일
  assert.equal(fmt(nextAfter('0 0 1 * *', at(2026, 8, 29, 12, 0))), '2026-09-01 00:00')
})

test('달을 건너뛴다', () => {
  assert.equal(fmt(nextAfter('0 0 1 1 *', at(2026, 8, 29, 12, 0))), '2027-01-01 00:00')
})

test('영영 안 오는 식은 null', () => {
  // 2월 30일
  assert.equal(nextAfter('0 0 30 2 *', at(2026, 8, 29, 12, 0)), null)
})

test('서머타임 없는 지역이든 있든, 다음 시각은 항상 미래다', () => {
  const from = at(2026, 3, 8, 1, 30)
  for (const e of ['* * * * *', '0 2 * * *', '*/5 * * * *', '0 0 * * *']) {
    const n = nextAfter(e, from)
    assert.ok(n && n.getTime() > from.getTime(), `${e} → ${fmt(n)}`)
  }
})

test('사람이 읽는 설명', () => {
  assert.equal(describeCron('*/20 * * * *'), '20분마다')
  assert.equal(describeCron('7 * * * *'), '매시 7분')
  assert.equal(describeCron('30 9 * * *'), '매일 09:30')
  assert.equal(describeCron('0 9 * * 1-5'), '평일 09:00')
  assert.equal(describeCron('0 9 * * 1'), '매주 월요일 09:00')
  assert.equal(describeCron('0 0 1 * *'), '매월 1일 00:00')
  assert.equal(describeCron('0 9-17/4 * * *'), '0 9-17/4 * * *')   // 못 풀면 식 그대로
  assert.equal(describeCron('말도 안 되는 것'), '말도 안 되는 것')
})
