// 사무실에 놓을 수 있는 가구 목록.
//
// 그림은 Kenney Roguelike Indoors (CC0) 시트 한 장에서 잘라 쓴다. 486칸 중
// 사무실에 어울리는 것만 골라 놨다 — 침대·무기·벽 채움 타일은 뺐다.
//
// tiles 는 [행, 열] 을 왼쪽 위부터 가로 우선으로 늘어놓은 것이다.
// w×h 와 개수가 맞아야 한다 (아래 assert 가 어긋난 항목을 잡는다).
//
// layer 는 겹치는 순서다. 'floor'(양탄자) 를 먼저 깔고 그 위에 'object' 를 얹는다.

import { drawDecor, DECOR_TILE } from '/themes.js'

const F = 'floor', O = 'object'

export const DECOR_GROUPS = [
  {
    name: '책상·탁자',
    items: [
      { id: 'desk',      name: '책상',      w: 2, h: 1, layer: O, tiles: [[4, 4], [4, 5]] },
      { id: 'tableLong', name: '긴 탁자',   w: 3, h: 1, layer: O, tiles: [[1, 0], [1, 1], [1, 2]] },
      { id: 'tableOval', name: '원탁',      w: 2, h: 1, layer: O, tiles: [[1, 3], [1, 4]] },
      { id: 'tableS',    name: '작은 탁자', w: 1, h: 1, layer: O, tiles: [[0, 7]] },
    ],
  },
  {
    name: '의자',
    items: [
      { id: 'chair',      name: '의자',       w: 1, h: 1, layer: O, tiles: [[2, 2]] },
      { id: 'chairFront', name: '의자(앞)',   w: 1, h: 1, layer: O, tiles: [[2, 0]] },
      { id: 'armchair',   name: '안락의자',   w: 1, h: 1, layer: O, tiles: [[6, 0]] },
      { id: 'chairPale',  name: '흰 의자',    w: 1, h: 1, layer: O, tiles: [[8, 0]] },
    ],
  },
  {
    name: '수납',
    items: [
      { id: 'bookcase', name: '책장',     w: 2, h: 2, layer: O, tiles: [[0, 12], [0, 13], [1, 12], [1, 13]] },
      { id: 'cupboard', name: '찬장',     w: 2, h: 2, layer: O, tiles: [[2, 12], [2, 13], [3, 12], [3, 13]] },
      { id: 'closet',   name: '흰 수납장', w: 2, h: 2, layer: O, tiles: [[4, 12], [4, 13], [5, 12], [5, 13]] },
      { id: 'shelf',    name: '선반',     w: 1, h: 1, layer: O, tiles: [[15, 0]] },
      { id: 'cabinet',  name: '수납함',   w: 1, h: 1, layer: O, tiles: [[17, 0]] },
    ],
  },
  {
    name: '선반 위',
    items: [
      { id: 'books',   name: '책',       w: 1, h: 1, layer: O, tiles: [[17, 4]] },
      { id: 'scrolls', name: '두루마리', w: 1, h: 1, layer: O, tiles: [[17, 5]] },
      { id: 'bottles', name: '병',       w: 1, h: 1, layer: O, tiles: [[17, 6]] },
      { id: 'files',   name: '서류',     w: 1, h: 1, layer: O, tiles: [[17, 7]] },
    ],
  },
  {
    name: '식물·소품',
    items: [
      { id: 'plant',  name: '화분',        w: 1, h: 1, layer: O, tiles: [[0, 16]] },
      { id: 'plant2', name: '화분(작은)',  w: 1, h: 1, layer: O, tiles: [[0, 17]] },
      { id: 'vase',   name: '화병',        w: 1, h: 1, layer: O, tiles: [[9, 22]] },
      { id: 'crate',  name: '상자',        w: 1, h: 1, layer: O, tiles: [[12, 16]] },
      { id: 'barrel', name: '나무통',      w: 1, h: 1, layer: O, tiles: [[12, 17]] },
      { id: 'chest',  name: '궤짝',        w: 1, h: 1, layer: O, tiles: [[13, 16]] },
      { id: 'ladder', name: '사다리',      w: 1, h: 1, layer: O, tiles: [[9, 21]] },
    ],
  },
  {
    name: '벽 장식',
    items: [
      { id: 'frameG', name: '액자(초록)', w: 1, h: 1, layer: O, tiles: [[15, 19]] },
      { id: 'frameO', name: '액자(주황)', w: 1, h: 1, layer: O, tiles: [[15, 20]] },
      { id: 'frameT', name: '액자(청록)', w: 1, h: 1, layer: O, tiles: [[15, 21]] },
      { id: 'mirror', name: '거울',       w: 1, h: 1, layer: O, tiles: [[14, 22]] },
      { id: 'map',    name: '지도',       w: 2, h: 1, layer: O, tiles: [[12, 20], [12, 21]] },
      { id: 'board',  name: '게시판',     w: 2, h: 1, layer: O, tiles: [[13, 20], [13, 21]] },
    ],
  },
  {
    name: '조명',
    items: [
      { id: 'chandelier', name: '샹들리에', w: 1, h: 1, layer: O, tiles: [[4, 18]] },
      { id: 'candelabra', name: '촛대',     w: 1, h: 1, layer: O, tiles: [[7, 16]] },
      { id: 'candle',     name: '양초',     w: 1, h: 1, layer: O, tiles: [[6, 16]] },
    ],
  },
  {
    name: '바닥',
    items: [
      { id: 'rugO',    name: '양탄자(주황)', w: 3, h: 1, layer: F, tiles: [[9, 16], [9, 17], [9, 18]] },
      { id: 'rugG',    name: '양탄자(초록)', w: 3, h: 1, layer: F, tiles: [[10, 16], [10, 17], [10, 18]] },
      { id: 'rugP',    name: '무늬 카펫',   w: 3, h: 1, layer: F, tiles: [[16, 16], [16, 17], [16, 18]] },
      { id: 'rugOval', name: '둥근 양탄자', w: 2, h: 1, layer: F, tiles: [[8, 19], [8, 20]] },
    ],
  },
  {
    name: '특별',
    items: [
      { id: 'piano', name: '피아노', w: 2, h: 1, layer: O, tiles: [[8, 23], [8, 24]] },
      // 시트에서 자르는 게 아니라 직접 그린다. 지금 시각이 뜨고, 정전 중에도 켜져 있다
      { id: 'clock', name: '전자시계', w: 2, h: 1, layer: O, tiles: [], draw: 'clock', live: true },
    ],
  },
]

/** id → 항목. 설정에 남은 옛 id 는 여기서 안 나오고, 그리는 쪽이 그냥 건너뛴다. */
export const DECOR_BY_ID = new Map()
for (const grp of DECOR_GROUPS) {
  for (const it of grp.items) {
    if (!it.draw && it.tiles.length !== it.w * it.h) {
      throw new Error(`가구 '${it.id}': ${it.w}×${it.h} 인데 타일이 ${it.tiles.length}개`)
    }
    if (DECOR_BY_ID.has(it.id)) throw new Error(`가구 id 중복: ${it.id}`)
    DECOR_BY_ID.set(it.id, { ...it, group: grp.name })
  }
}

// ── 직접 그리는 가구 ──────────────────────────────────────
// 3×5 숫자. 16px 칸에 시:분을 넣으려면 이만큼 작아야 한다.
const DIGITS = [
  '111101101101111', '010110010010111', '111001111100111', '111001111001111',
  '101101111001001', '111100111001111', '111100111101111', '111001001001001',
  '111101111101111', '111101111001111',
]

function digit(g, n, x, y) {
  const px = DIGITS[n] ?? DIGITS[0]
  for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) {
    if (px[r * 3 + c] === '1') g.fillRect(x + c, y + r, 1, 1)
  }
}

/** 전자시계 한 대 (2칸 = 32×16). now 를 안 주면 지금 시각. */
export function drawClock(g, x, y, t, now = new Date()) {
  const W = DECOR_TILE * 2, H = DECOR_TILE
  // 몸체 — 어두운 방에서도 형태가 보이게 테두리를 한 겹 밝게 둔다
  g.fillStyle = '#0b0f11'
  g.fillRect(x + 2, y + 3, W - 4, H - 6)
  g.fillStyle = '#39454b'
  g.fillRect(x + 2, y + 3, W - 4, 1)
  g.fillRect(x + 2, y + H - 4, W - 4, 1)
  g.fillRect(x + 2, y + 3, 1, H - 6)
  g.fillRect(x + W - 3, y + 3, 1, H - 6)

  const ink = t?.screenOn ?? '#4fa8b4'
  g.fillStyle = ink
  const h = now.getHours(), m = now.getMinutes()
  const base = x + 7, top = y + 6
  digit(g, Math.floor(h / 10), base, top)
  digit(g, h % 10, base + 4, top)
  digit(g, Math.floor(m / 10), base + 10, top)
  digit(g, m % 10, base + 14, top)
  // 콜론은 1초마다 깜빡인다 — 멈춘 그림이 아니라 도는 시계라는 표시
  if (now.getSeconds() % 2 === 0) {
    g.fillRect(base + 8, top + 1, 1, 1)
    g.fillRect(base + 8, top + 3, 1, 1)
  }
}

/** 가구 한 점. 시트에서 자르는 것과 직접 그리는 것을 한 곳에서 다룬다. */
export function drawDecorItem(g, it, x, y, theme, now) {
  if (it.draw === 'clock') { drawClock(g, x, y, theme, now); return true }
  let all = true
  it.tiles.forEach((spec, i) => {
    const ok = drawDecor(g, spec, theme,
      x + (i % it.w) * DECOR_TILE, y + Math.floor(i / it.w) * DECOR_TILE, DECOR_TILE, DECOR_TILE)
    if (!ok) all = false
  })
  return all
}
