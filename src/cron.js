// 다섯 칸짜리 cron 을 읽고 다음 실행 시각을 구한다. 전부 이 컴퓨터의 지역 시간 기준이다.
//
//   분  시  일  월  요일
//   *   *   *   *   *
//
// 쓸 수 있는 것: *  ·  5  ·  1-5  ·  */10  ·  1-20/3  ·  1,3,5
// 요일은 0~7 (0 과 7 둘 다 일요일).
//
// 일(日)과 요일이 둘 다 지정되면 cron 은 예로부터 **둘 중 하나만 맞아도** 실행한다.
// "매월 1일과 매주 월요일" 처럼 쓰라고 그렇게 정해져 있다. 여기서도 그 규칙을 따른다.

const FIELDS = [
  { name: '분', min: 0, max: 59 },
  { name: '시', min: 0, max: 23 },
  { name: '일', min: 1, max: 31 },
  { name: '월', min: 1, max: 12 },
  { name: '요일', min: 0, max: 7 },
]

/** 한 칸을 숫자 집합으로. '*' 면 star: true 를 같이 준다 (일/요일 규칙에 필요). */
function field(spec, { min, max, name }) {
  const out = new Set()
  let star = false
  for (const part of String(spec).split(',')) {
    const piece = part.trim()
    if (!piece) throw new Error(`${name} 칸이 비었습니다`)
    const [range, stepRaw] = piece.split('/')
    const step = stepRaw === undefined ? 1 : Number(stepRaw)
    if (!Number.isInteger(step) || step < 1) throw new Error(`${name} 칸의 간격이 잘못됐습니다: ${piece}`)
    let lo, hi
    if (range === '*') { lo = min; hi = max; star = stepRaw === undefined }
    else if (range.includes('-')) {
      const [a, b] = range.split('-').map(Number)
      lo = a; hi = b
    } else {
      lo = hi = Number(range)
      if (stepRaw !== undefined) hi = max          // 5/10 은 5부터 max 까지 10칸씩
    }
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo > hi || lo < min || hi > max) {
      throw new Error(`${name} 칸이 범위를 벗어났습니다(${min}~${max}): ${piece}`)
    }
    for (let v = lo; v <= hi; v += step) out.add(v)
  }
  return { set: out, star }
}

/** @returns {{min:Set, hour:Set, dom:{set:Set,star:boolean}, mon:Set, dow:{set:Set,star:boolean}}} */
export function parseCron(expr) {
  const parts = String(expr ?? '').trim().split(/\s+/)
  if (parts.length !== 5) throw new Error('cron 은 다섯 칸이어야 합니다: 분 시 일 월 요일')
  const f = parts.map((p, i) => field(p, FIELDS[i]))
  // 7 도 일요일로 받아 준다
  if (f[4].set.has(7)) { f[4].set.delete(7); f[4].set.add(0) }
  if (!f[4].set.size) throw new Error('요일 칸이 비었습니다')
  return { min: f[0].set, hour: f[1].set, dom: f[2], mon: f[3].set, dow: f[4] }
}

/** cron 이 이 시각에 맞나 */
function matches(c, d) {
  if (!c.min.has(d.getMinutes())) return false
  if (!c.hour.has(d.getHours())) return false
  if (!c.mon.has(d.getMonth() + 1)) return false
  const domOk = c.dom.set.has(d.getDate())
  const dowOk = c.dow.set.has(d.getDay())
  // 둘 다 '*' 가 아니면 OR, 하나라도 '*' 면 AND (지정된 쪽만 본다)
  if (c.dom.star && c.dow.star) return true
  if (c.dom.star) return dowOk
  if (c.dow.star) return domOk
  return domOk || dowOk
}

const YEAR_MIN = 366 * 24 * 60

/**
 * from 다음으로 맞는 시각. 1년 안에 없으면 null (2월 30일 같은 것).
 * 분 단위로 훑는다 — 366번의 5십만 번쯤이라 몇 ms 면 끝나고, 자주 부를 일도 없다.
 */
export function nextAfter(expr, from = new Date()) {
  const c = typeof expr === 'string' ? parseCron(expr) : expr
  const d = new Date(from.getTime())
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() + 1)              // from 자신은 안 센다
  for (let i = 0; i < YEAR_MIN; i++) {
    if (matches(c, d)) return d
    // 월이 안 맞으면 그 달을 통째로 건너뛴다 — 매년 1월 1일 같은 걸 훑는 시간을 아낀다
    if (!c.mon.has(d.getMonth() + 1)) {
      d.setDate(1); d.setHours(0, 0, 0, 0)
      d.setMonth(d.getMonth() + 1)
      continue
    }
    d.setMinutes(d.getMinutes() + 1)
  }
  return null
}

/** 화면에 쓸 한 줄. 흔한 꼴만 한국어로 풀고 나머지는 식을 그대로 보여준다. */
export function describeCron(expr) {
  try { parseCron(expr) } catch { return String(expr) }
  const [mi, h, dom, mon, dow] = String(expr).trim().split(/\s+/)
  const DAYS = ['일', '월', '화', '수', '목', '금', '토']
  const hhmm = (H, M) => `${String(H).padStart(2, '0')}:${String(M).padStart(2, '0')}`

  if (mon === '*' && dom === '*' && dow === '*') {
    if (/^\*\/\d+$/.test(mi) && h === '*') return `${mi.slice(2)}분마다`
    if (/^\d+$/.test(mi) && h === '*') return `매시 ${mi}분`
    if (/^\d+$/.test(mi) && /^\*\/\d+$/.test(h)) return `${h.slice(2)}시간마다 (${mi}분)`
    if (/^\d+$/.test(mi) && /^\d+$/.test(h)) return `매일 ${hhmm(h, mi)}`
  }
  if (mon === '*' && dom === '*' && /^\d+$/.test(mi) && /^\d+$/.test(h)) {
    if (/^\d$/.test(dow)) return `매주 ${DAYS[+dow % 7]}요일 ${hhmm(h, mi)}`
    if (dow === '1-5') return `평일 ${hhmm(h, mi)}`
    if (dow === '0,6' || dow === '6,0') return `주말 ${hhmm(h, mi)}`
  }
  if (dow === '*' && mon === '*' && /^\d+$/.test(dom) && /^\d+$/.test(mi) && /^\d+$/.test(h)) {
    return `매월 ${dom}일 ${hhmm(h, mi)}`
  }
  return String(expr)
}
