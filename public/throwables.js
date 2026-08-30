// 던질 수 있는 것들.
//
// 가구와 달리 이건 시트에서 안 가져온다. 8px 도 안 되는 크기라 켄니 시트의
// 16px 가구를 줄이면 뭔지 알아볼 수가 없다. 점 하나까지 직접 찍는다.
//
// px 는 한 글자가 한 픽셀이다. '.' 은 비운다. 나머지 글자는 colors 에서 색을 찾는다.

export const THROWABLES = [
  {
    id: 'paper', name: '종이 뭉치',
    colors: { o: '#8f9995', P: '#eef1ee', C: '#c2cac6' },
    px: [
      '..oo..',
      '.oPPo.',
      'oPPCPo',
      'oPCPPo',
      '.oPPo.',
      '..oo..',
    ],
  },
  {
    id: 'coffee', name: '커피',
    colors: { o: '#3b2a1d', L: '#eae6da', C: '#7a4f32', h: '#96663f' },
    px: [
      '.LLLL.',
      'oLLLLo',
      'oChCCo',
      'oCCCCo',
      '.oCCo.',
      '..oo..',
    ],
  },
  {
    id: 'ball', name: '공',
    colors: { o: '#a03a34', B: '#e0705c', H: '#f7b3a6' },
    px: [
      '..oo..',
      '.oBBo.',
      'oBHBBo',
      'oBBBBo',
      '.oBBo.',
      '..oo..',
    ],
  },
  {
    id: 'star', name: '별',
    colors: { S: '#d9a33a', Y: '#ffe6a3' },
    px: [
      '...S...',
      '...S...',
      '..SYS..',
      'SSYYYSS',
      '..SYS..',
      '...S...',
      '...S...',
    ],
  },
  {
    id: 'heart', name: '하트',
    colors: { r: '#a83c56', H: '#e88298', w: '#f6c2cc' },
    px: [
      '.rr.rr.',
      'rHwrHHr',
      'rHHHHHr',
      '.rHHHr.',
      '..rHr..',
      '...r...',
    ],
  },
  {
    id: 'bomb', name: '폭탄',
    colors: { F: '#f5c451', f: '#9a7a4a', k: '#10161a', B: '#2b3940', H: '#4a5a63' },
    px: [
      '.....F.',
      '....f..',
      '..kkk..',
      '.kBHBk.',
      '.kBBBk.',
      '..kkk..',
    ],
  },
]

export const DEFAULT_THROW = 'paper'

export const THROW_BY_ID = new Map(THROWABLES.map(t => [t.id, t]))

/** 터질 때 튀는 색 — 그림에서 가장 넓게 쓰인 색을 쓴다 */
for (const it of THROWABLES) {
  const n = {}
  for (const row of it.px) for (const ch of row) if (ch !== '.') n[ch] = (n[ch] ?? 0) + 1
  const main = Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]
  it.splat = it.colors[main]
  it.w = it.px[0].length
  it.h = it.px.length
}

// 매 프레임 점을 마흔 개씩 찍는 대신 한 번 구워 두고 붙인다
const baked = new Map()

function bake(it) {
  const hit = baked.get(it.id)
  if (hit) return hit
  const cv = document.createElement('canvas')
  cv.width = it.w; cv.height = it.h
  const g = cv.getContext('2d')
  g.imageSmoothingEnabled = false
  it.px.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch === '.') return
      g.fillStyle = it.colors[ch]
      g.fillRect(c, r, 1, 1)
    })
  })
  baked.set(it.id, cv)
  return cv
}

/** (x, y) 를 한가운데로 삼아 그린다 */
export function drawThrowable(g, id, x, y) {
  const it = THROW_BY_ID.get(id) ?? THROWABLES[0]
  g.drawImage(bake(it), Math.round(x - it.w / 2), Math.round(y - it.h / 2))
}

/** 팔레트·미리보기용 — 배율을 키워 그린다 */
export function drawThrowableAt(g, id, x, y, scale = 1) {
  const it = THROW_BY_ID.get(id) ?? THROWABLES[0]
  g.imageSmoothingEnabled = false
  g.drawImage(bake(it), x, y, it.w * scale, it.h * scale)
}
