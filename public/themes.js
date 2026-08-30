// 오피스 외형 테마와 캐릭터 외모.
// 각 테마는 색만 다른 게 아니라 바닥 무늬·가구 모양까지 바꾼다.

export const THEMES = {
  wood: {
    name: '원목 오피스',
    floor: 'checker',
    floorA: '#8a6a49', floorB: '#7d603f', grout: null,
    desk: '#5a3d28', deskTop: '#6f4c33', deskEdge: '#42291a',
    monitor: '#c9c9bd', screen: '#26343a', screenOn: '#3f7f86',
    chair: '#3a4a52', plant: '#4a7c3f', pot: '#8c4a35',
    tagBg: '#0e1518', tagInk: '#e6eeef',
    hues: ['#e0a95c', '#7fc07a', '#6fa8dc', '#d98a8a', '#b48ad9', '#4bb8c4'],
  },
  white: {
    name: '화이트 오피스',
    floor: 'tile',
    floorA: '#dfe3e1', floorB: '#d6dbd9', grout: '#c3cac7',
    desk: '#f2f4f3', deskTop: '#ffffff', deskEdge: '#b9c2bf',
    monitor: '#3b4448', screen: '#1b2225', screenOn: '#5fd0d8',
    chair: '#8b9599', plant: '#5b9c4e', pot: '#c9755a',
    decor: '#e4eae8', decorMix: 0.24,
    tagBg: '#2b3438', tagInk: '#f2f6f5',
    hues: ['#c8873a', '#4f9c58', '#3f7fbf', '#c4585c', '#8a5fbf', '#2f9aa6'],
  },
  dark: {
    name: '다크 스튜디오',
    floor: 'plank',
    floorA: '#20282c', floorB: '#1a2124', grout: '#151b1e',
    desk: '#2c363b', deskTop: '#3a464c', deskEdge: '#161d20',
    monitor: '#4a565b', screen: '#0d1215', screenOn: '#66e0c8',
    chair: '#1e262a', plant: '#3f8f6a', pot: '#6b4a3a',
    decor: '#1e2b33', decorMix: 0.42,
    tagBg: '#0a0e10', tagInk: '#dfe9e7',
    hues: ['#ffb84d', '#7ee0a0', '#7cc4ff', '#ff8fa0', '#c99bff', '#5fe3e8'],
  },
  carpet: {
    name: '카펫 사무실',
    floor: 'noise',
    floorA: '#4a5560', floorB: '#454f59', grout: null,
    desk: '#6b5540', deskTop: '#83694f', deskEdge: '#4c3b2c',
    monitor: '#d4d0c4', screen: '#232f36', screenOn: '#4f97a3',
    chair: '#2f3a44', plant: '#5a8f4a', pot: '#9a5a42',
    decor: '#4e5a66', decorMix: 0.26,
    tagBg: '#11171b', tagInk: '#e8eeec',
    hues: ['#f0b95c', '#8fd08a', '#82b8e8', '#e89a9a', '#c4a0e8', '#5fc8d4'],
  },
  cozy: {
    name: '코지 인테리어',
    // 가구는 Kenney Roguelike Indoors (CC0) 스프라이트, 바닥·모니터는 절차적
    sheet: '/assets/kenney-indoor/tiles.png',
    tile: 16, margin: 1,
    sprites: {
      deskL: [4, 4], deskR: [4, 5],     // 책상 (2칸)
      chair: [2, 2],                    // 등받이 의자
      plant: [0, 16], plant2: [0, 17],  // 화분
      shelf: [17, 20],                  // 물건 올린 선반
      frame: [12, 19],                  // 액자
      mapL:  [12, 20], mapR: [12, 21],  // 벽에 걸린 지도 (2칸)
    },
    floor: 'plank',
    floorA: '#a07a52', floorB: '#946f49', grout: '#7d5c3a',
    desk: '#8a6746', deskTop: '#a5825f', deskEdge: '#6b4d33',
    monitor: '#d8d4c6', screen: '#2a3a42', screenOn: '#4fa8b4',
    chair: '#8a6746', plant: '#4a7c3f', pot: '#2f9aa6',
    tagBg: '#241a13', tagInk: '#f2e8dc',
    hues: ['#e8a04a', '#7cc47a', '#6aa8dc', '#e08a8a', '#b48ad9', '#4bc0c8'],
  },
}

export const DEFAULT_THEME = 'wood'

/** 캐릭터 외모 — 머리 모양과 옷 색을 따로 고른다 */
export const HAIR = [
  { id: 'short',  name: '단발' },
  { id: 'long',   name: '긴머리' },
  { id: 'bun',    name: '묶음' },
  { id: 'cap',    name: '모자' },
  { id: 'bald',   name: '민머리' },
  { id: 'spiky',  name: '삐죽' },
]

export const SKIN_TONES = ['#e8bf98', '#d9a877', '#b8845a', '#8a5f3d', '#f2d5b8']

/** 머리카락을 그린다. 테마 색조에서 파생된 색을 쓴다. */
// ── 스프라이트 시트 ────────────────────────────────────────────────
// 테마마다 최대 한 장. 로드 전이거나 실패하면 호출부가 절차적으로 그린다.
const sheets = new Map()

export function loadSheet(url, onReady) {
  if (!url) return null
  let rec = sheets.get(url)
  if (!rec) {
    rec = { img: new Image(), ready: false, failed: false, cbs: [] }
    rec.img.onload = () => { rec.ready = true; rec.cbs.splice(0).forEach(f => f()) }
    rec.img.onerror = () => { rec.failed = true; rec.cbs.length = 0 }
    rec.img.src = url
    sheets.set(url, rec)
  }
  if (onReady && !rec.ready && !rec.failed) rec.cbs.push(onReady)
  return rec
}

/** 테마에 해당 스프라이트가 있고 시트가 준비됐으면 그리고 true. 아니면 false. */
export function drawSprite(g, t, key, dx, dy, dw, dh) {
  const spec = t.sprites?.[key]
  if (!spec || !t.sheet) return false
  const rec = loadSheet(t.sheet)
  if (!rec.ready) return false
  const T = t.tile ?? 16, M = t.margin ?? 0
  const [r, c] = spec
  g.drawImage(rec.img, c * (T + M), r * (T + M), T, T, dx, dy, dw ?? T, dh ?? T)
  return true
}

// ── 사용자가 놓는 가구 (Kenney Roguelike Indoors, CC0) ────────────
// 위의 sprites 는 "그 테마가 기본으로 그리는 가구"다. 여기는 다르다 —
// 사용자가 직접 놓은 가구는 테마를 바꿔도 그대로 남아야 하므로
// 테마 밖에 두고 항상 이 시트 한 장만 본다.
// 대신 테마마다 decor 색을 얇게 덧칠해 그 방 조명에 맞춘다.
export const DECOR_SHEET = '/assets/kenney-indoor/tiles.png'
export const DECOR_TILE = 16
const DECOR_MARGIN = 1
const DECOR_ROWS = 18, DECOR_COLS = 27   // 시트는 가로 27칸 × 세로 18칸이다

const decorCache = new Map()   // `행,열|색|농도` → 보정해 둔 16×16 캔버스

/** 테마 보정을 입힌 타일. 보정이 없는 테마면 null (시트에서 바로 그린다). */
function decorTile(img, r, c, t) {
  if (!t.decor) return null
  const key = `${r},${c}|${t.decor}|${t.decorMix ?? 0.3}`
  const hit = decorCache.get(key)
  if (hit) return hit
  const T = DECOR_TILE
  const cv = document.createElement('canvas')
  cv.width = T; cv.height = T
  const cg = cv.getContext('2d')
  cg.imageSmoothingEnabled = false
  cg.drawImage(img, c * (T + DECOR_MARGIN), r * (T + DECOR_MARGIN), T, T, 0, 0, T, T)
  cg.globalCompositeOperation = 'source-atop'   // 그림이 있는 픽셀에만 덧칠
  cg.globalAlpha = t.decorMix ?? 0.3
  cg.fillStyle = t.decor
  cg.fillRect(0, 0, T, T)
  decorCache.set(key, cv)
  return cv
}

/** 시트 밖 좌표를 거른다. 설정 파일이 손상돼도 엉뚱한 칸을 그리지 않게. */
export function validDecor(spec) {
  return Array.isArray(spec) && spec.length === 2 &&
    Number.isInteger(spec[0]) && spec[0] >= 0 && spec[0] < DECOR_ROWS &&
    Number.isInteger(spec[1]) && spec[1] >= 0 && spec[1] < DECOR_COLS
}

/** 놓아둔 가구 한 칸. 시트가 아직이면 false — 호출부가 다음 프레임에 다시 부른다. */
export function drawDecor(g, spec, t, dx, dy, dw, dh) {
  if (!validDecor(spec)) return false
  const rec = loadSheet(DECOR_SHEET)
  if (!rec.ready) return false
  const T = DECOR_TILE
  const [r, c] = spec
  const cv = decorTile(rec.img, r, c, t)
  if (cv) g.drawImage(cv, 0, 0, T, T, dx, dy, dw ?? T, dh ?? T)
  else g.drawImage(rec.img, c * (T + DECOR_MARGIN), r * (T + DECOR_MARGIN), T, T, dx, dy, dw ?? T, dh ?? T)
  return true
}

// ── 캐릭터 스프라이트 (Kenney Roguelike Characters, CC0) ──────────
// 몸 → 바지 → 옷 → 머리 순으로 겹치는 레이어드 페이퍼돌. 전부 16×16.
export const CHAR_SHEET = '/assets/kenney-char/tiles.png'

export const CHAR_SKINS = [
  { tile: [0, 1], swatch: '#e5c49d' },
  { tile: [1, 1], swatch: '#c8a480' },
  { tile: [2, 1], swatch: '#9f7c4d' },
]
const CHAR_PANTS = [0, 3]        // 짙은 회색 바지 — 전원 공통

// 옷은 팩에 있는 색만 존재한다. 캐릭터 색에서 가장 가까운 걸 고른다.
export const CHAR_OUTFITS = [
  { name: '주황',   tile: [1, 7],  rgb: [0xc6, 0x65, 0x27], swatch: '#c66527' },
  { name: '청록',   tile: [1, 11], rgb: [0x37, 0xaa, 0xa5], swatch: '#37aaa5' },
  { name: '연보라', tile: [1, 15], rgb: [0xc7, 0xb6, 0xdc], swatch: '#c7b6dc' },
  { name: '연두',   tile: [6, 7],  rgb: [0x7b, 0xad, 0x2c], swatch: '#7bad2c' },
  { name: '카키',   tile: [6, 11], rgb: [0x9c, 0x91, 0x78], swatch: '#9c9178' },
  { name: '진회색', tile: [6, 15], rgb: [0x4f, 0x4f, 0x4f], swatch: '#4f4f4f' },
]

// HAIR 의 id → 시트 안 [행 오프셋, 열 오프셋]. null 이면 머리 레이어를 안 그린다
const CHAR_HAIR_STYLE = {
  short: [0, 0], spiky: [0, 2], cap: [0, 3],
  long: [1, 1], bun: [1, 3], bald: null,
}
export const CHAR_HAIR_COLORS = [
  { name: '갈색', base: [0, 19], swatch: '#725839' },
  { name: '주황', base: [0, 23], swatch: '#c0751c' },
  { name: '금발', base: [4, 19], swatch: '#e2d4a8' },
  { name: '검정', base: [4, 23], swatch: '#494949' },
  { name: '흰색', base: [8, 19], swatch: '#e8e8e8' },
]

function rgbOf(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function nearestOutfit(hue) {
  const [r, g, b] = rgbOf(hue ?? '#c66527')
  let best = CHAR_OUTFITS[0], bd = Infinity
  for (const o of CHAR_OUTFITS) {
    const d = (o.rgb[0] - r) ** 2 + (o.rgb[1] - g) ** 2 + (o.rgb[2] - b) ** 2
    if (d < bd) { bd = d; best = o }
  }
  return best
}

/**
 * 캐릭터 한 명을 시트에서 조립한다. 시트가 아직 없으면 false —
 * 호출부가 기존 절차적 캐릭터로 대신 그린다.
 * look = { hair, skin, hairColor }, hue 는 옷 색을 정하는 기준
 */
export function drawPerson(g, x, y, look, hue) {
  const rec = loadSheet(CHAR_SHEET)
  if (!rec?.ready) return false
  const T = 16, M = 1
  const blit = ([r, c]) => g.drawImage(rec.img, c * (T + M), r * (T + M), T, T, Math.round(x), Math.round(y), T, T)
  blit(CHAR_SKINS[(look?.skin ?? 0) % CHAR_SKINS.length].tile)
  blit(CHAR_PANTS)
  blit(nearestOutfit(hue).tile)
  const st = CHAR_HAIR_STYLE[look?.hair ?? 'short']
  if (st) {
    const col = CHAR_HAIR_COLORS[(look?.hairColor ?? 0) % CHAR_HAIR_COLORS.length]
    blit([col.base[0] + st[0], col.base[1] + st[1]])
  }
  return true
}

export function drawHair(g, style, x, y, hairColor) {
  g.fillStyle = hairColor
  switch (style) {
    case 'long':
      g.fillRect(x + 2, y + 1, 12, 5)
      g.fillRect(x + 1, y + 4, 2, 9)
      g.fillRect(x + 13, y + 4, 2, 9)
      break
    case 'bun':
      g.fillRect(x + 2, y + 1, 12, 4)
      g.fillRect(x + 2, y + 5, 2, 3); g.fillRect(x + 12, y + 5, 2, 3)
      g.fillRect(x + 6, y - 2, 4, 3)
      break
    case 'cap':
      g.fillRect(x + 1, y, 14, 4)
      g.fillRect(x + 1, y + 4, 5, 1)
      break
    case 'bald':
      g.fillRect(x + 3, y + 1, 10, 2)
      break
    case 'spiky':
      g.fillRect(x + 2, y + 2, 12, 4)
      g.fillRect(x + 3, y, 2, 3); g.fillRect(x + 7, y - 1, 2, 4); g.fillRect(x + 11, y, 2, 3)
      break
    default: // short
      g.fillRect(x + 2, y + 1, 12, 5)
      g.fillRect(x + 2, y + 6, 2, 4)
      g.fillRect(x + 12, y + 6, 2, 4)
  }
}

/** 바닥 한 칸. 테마마다 무늬가 다르다. */
export function drawFloorTile(g, t, tx, ty, T) {
  const x = tx * T, y = ty * T
  switch (t.floor) {
    case 'tile':
      g.fillStyle = (tx + ty) % 2 ? t.floorA : t.floorB
      g.fillRect(x, y, T, T)
      g.fillStyle = t.grout ?? t.floorB
      g.fillRect(x, y + T - 1, T, 1); g.fillRect(x + T - 1, y, 1, T)
      break
    case 'plank':
      g.fillStyle = ty % 2 ? t.floorA : t.floorB
      g.fillRect(x, y, T, T)
      g.fillStyle = t.grout ?? t.floorB
      g.fillRect(x, y + T - 1, T, 1)
      if ((tx + (ty % 2 ? 0 : 1)) % 3 === 0) g.fillRect(x, y, 1, T)
      break
    case 'noise': {
      g.fillStyle = t.floorA
      g.fillRect(x, y, T, T)
      g.fillStyle = t.floorB
      // 결정적 의사난수 — 프레임마다 흔들리지 않게
      let h = (tx * 73856093) ^ (ty * 19349663)
      for (let i = 0; i < 5; i++) {
        h = (h * 1103515245 + 12345) & 0x7fffffff
        g.fillRect(x + (h % T), y + ((h >> 8) % T), 1, 1)
      }
      break
    }
    default: // checker
      g.fillStyle = (tx + ty) % 2 ? t.floorA : t.floorB
      g.fillRect(x, y, T, T)
  }
}
