// 픽셀 오피스 캔버스 렌더러.
// 사무실은 둘이다 — 대표님실(내 자리)과 직원실(AI 캐릭터 좌석).
// 직원실 안에서는 같은 폴더 캐릭터끼리 묶여 이름표가 붙는다.
const T = 16              // 논리 타일 크기(px)

const SEAT_W = 44         // 좌석 한 칸의 폭
const SEAT_H = 46         // 좌석 한 칸의 높이
const SEATS_PER_ROW = 3
const DEFAULT_SEATS = 6
// 던지기 — 초 단위. 프레임 수로 세면 화면 주사율에 따라 사거리가 달라진다
const TH_VX = 95          // 앞으로 나가는 속도 (px/s)
const TH_VZ = 105         // 처음 뜨는 속도 (px/s)
const TH_G  = 430         // 중력 (px/s²)
const TH_BOUNCE = 0.4     // 한 번 튄다
const TH_SPLAT = 0.36     // 터지고 사라지기까지 (s)
const TH_COOL = 0.18      // 연타 방지 (s)
const TH_MAX = 12         // 화면에 동시에 떠 있을 수 있는 개수
const MAX_DECOR = 200      // 방 하나에 놓을 수 있는 가구 수
const MIN_ROOMS = 4        // 캐릭터가 없어도 사무실은 사무실처럼 보이게

// 손가락 조작인지. 키보드가 없으니 탭으로 걷고, 판정도 넓혀야 한다
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

// 예전엔 프레임마다 움직여서 화면 주사율에 따라 속도가 달라졌다.
// 내부 브라우저(120Hz)에서 나오던 움직임을 기준으로 삼아 초당 값으로 고정한다.
// 이제 60Hz 든 120Hz 든 어디서나 같은 속도다.
const FPS = 120
const WALK_KEY = 1.8 * FPS      // 키보드 이동 (px/초)
const WALK_AUTO = 1.6 * FPS     // 목적지로 걸어갈 때
// 점프는 눈에 보여야 뜻이 있다. 높이와 체공시간을 먼저 정하고 물리를 역산한다.
//   최고 높이 h = g·T²/8,  초기 속도 v0 = g·T/2
const JUMP_H = 20              // 최고 높이(px) — 캐릭터 키만큼 떠오른다
const JUMP_T = 0.38            // 체공 시간(초)
const GRAVITY = (8 * JUMP_H) / (JUMP_T * JUMP_T)
const JUMP_V0 = (GRAVITY * JUMP_T) / 2

/**
 * 뛴 지 t 초일 때의 높이. 속도를 프레임마다 더하는 방식(오일러)은
 * 프레임 간격에 따라 정점이 달라져서 60Hz 와 120Hz 가 다르게 보인다.
 * 공식으로 바로 구하면 어디서나 똑같다.
 */
function jumpHeight(t) {
  const h = JUMP_V0 * t - 0.5 * GRAVITY * t * t
  return h > 0 ? h : 0
}

const STAFF_PAD_X = 10    // 직원실 안쪽 여백
const STAFF_PAD_TOP = 26
const STAFF_PAD_BOT = 10
const BOSS_W = 108        // 대표님실 크기(논리 px)
const BOSS_H = 100

const PADP = 10           // 캔버스 바깥 여백(px)
const ROOM_GAP = 24       // 방 사이 간격(px) — 창 크기와 무관하게 고정
// 이 배율보다 작아지면 캐릭터 16px 이 20px 아래로 내려가 상태도 이름도 안 읽힌다.
// 그 아래로는 다 보여주는 걸 포기하고 카메라가 따라다닌다
const MIN_READABLE = 1.75
const SMOOTH = 14         // 손님 위치 따라가는 빠르기 (클수록 즉각적)

// 내 캐릭터 기본 외모 — 외모 창에서 바꿀 수 있다
const MY_LOOK_DEFAULT = { hair: 'cap', skin: 0, hairColor: 3, hue: '#4f4f4f' }

import { THEMES, DEFAULT_THEME, SKIN_TONES, drawHair, drawFloorTile, drawSprite, loadSheet, drawPerson, CHAR_SHEET,
         drawDecor, DECOR_SHEET } from '/themes.js'
import { DECOR_BY_ID, drawDecorItem } from '/decor-catalog.js'
import { THROW_BY_ID, DEFAULT_THROW, drawThrowable } from '/throwables.js'

export class Office {
  constructor(canvas, { onPick, onApproach, onEmptySeat, onSeats, onDecor } = {}) {
    this.cv = canvas
    this.ctx = canvas.getContext('2d')
    this.onPick = onPick
    this.onApproach = onApproach
    this.onEmptySeat = onEmptySeat
    this.onSeats = onSeats
    this.onDecor = onDecor
    // 꾸미기 — 방 열쇠(cwd | 'boss' | 'vacant:N' | '*' = 방 바깥) 별로 놓아둔 가구.
    // 좌표는 그 방 왼쪽 위에서 잰 논리 px 라, 좌석 수가 바뀌어 방이 커져도 같이 따라간다.
    this.decor = {}
    this.decorMode = false
    this.decorHeld = null     // 지금 손에 든 가구 id
    this.decorErase = false
    this.decorGhost = null    // {x, y} 놓일 자리 (월드, 스냅됨)
    this.decorLift = null     // 들어 올린 기존 가구 — Esc 로 되돌릴 때 쓴다
    // 던지기 — 날아가는 중인 것들. 남이 던진 것도 여기 들어온다
    this.throws = []
    this.myThrow = DEFAULT_THROW
    this.throwCool = 0
    this.hits = new Map()     // 맞은 캐릭터 이름 → 흔들림이 끝나는 frame
    // 예약·정전. 계정 한도는 전부가 나눠 쓰므로 사무실 전체가 같이 어두워진다
    this.blackout = false
    this.sched = new Map()    // 캐릭터 이름 → {next, held}
    this.liveQueue = []       // 정전 위에 그릴 것 — 전자시계
    this.schedQueue = []      // 정전 위에 그릴 것 — 예약 표식
    this.near = null           // 지금 곁에 서 있는 캐릭터
    this.themeId = DEFAULT_THEME
    loadSheet(THEMES[DEFAULT_THEME].sheet)
    loadSheet(CHAR_SHEET)
    loadSheet(DECOR_SHEET)
    this.roster = []
    this.active = null
    this.bubbles = new Map()      // name -> {text, until}
    this.meBubble = null          // 내 캐릭터 말풍선 {text, until}
    this.bubbleQueue = []         // 이번 프레임에 그릴 말풍선 — 맨 마지막에 한꺼번에
    this.frame = 0
    this.hover = null
    this.seats = []               // {name|empty, x, y, w, h}
    this.buttons = []             // 좌석 +/- 히트박스
    this.seatsDefault = DEFAULT_SEATS
    this.seatsByCwd = {}          // 폴더별 좌석 수 (없으면 기본값)
    this.myLook = { ...MY_LOOK_DEFAULT }
    this.homeSet = false
    this.guests = []              // 다른 기기에서 접속한 사람들
    this.guestState = new Map()   // 손님별 표시 상태 (id -> {seq, t, x, y}) — 점프 재생과 위치 보간
    this.myId = null
    this.scale = 3
    // 플레이어(나) — 명령을 내리면 그 캐릭터 자리로 걸어간다
    this.me = { x: 24, y: 24, tx: 24, ty: 24, dir: 1, moving: false, onArrive: null,
                jump: 0, jumpT: null, jumpSeq: 0, throwSeq: 0, keys: new Set() }
    this.#bindKeys()

    canvas.addEventListener('mousemove', e => this.#onMove(e))
    canvas.addEventListener('pointerdown', e => this.#decorDown(e))
    canvas.addEventListener('contextmenu', e => { if (this.decorMode) { e.preventDefault(); this.dropDecor() } })
    // 팔레트에서 끌고 나오는 동안에도 따라다녀야 하므로 창 전체에서 듣는다
    window.addEventListener('pointermove', e => this.#decorMove(e))
    window.addEventListener('pointerup', e => this.#decorUp(e))
    canvas.addEventListener('mouseleave', () => { this.hover = null; this.hoverRoom = null; this.cv.style.cursor = 'default' })
    canvas.addEventListener('click', e => {
      if (this.decorMode) return          // 배치는 pointer 쪽에서 처리한다
      const p = this.#pt(e)
      const btn = this.buttons.find(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h)
      if (btn) {
        const room = this.layout.boxes.find(b => b.kind === 'staff' && b.room.key === btn.key)?.room
        if (!room) return
        const floor = Math.max(1, room.chars.length)
        // 빈 방(cwd 없음)의 +/- 는 '새 방 기본 좌석 수' 를 바꾼다
        this.onSeats?.(room.cwd, Math.max(floor, Math.min(24, room.seats + btn.delta)))
        return
      }
      const hit = this.#hit(e)
      if (hit) {
        if (hit.empty) this.onEmptySeat?.(hit.cwd)
        else this.onPick?.(hit.name)
        return
      }
      this.walkToPoint(p.x, p.y)   // 아무것도 아닌 곳 = 거기로 걸어가라
    })
    const ro = new ResizeObserver(() => this.#scheduleFit())
    ro.observe(canvas.parentElement)

    this.#fit()
    this.#loop()
  }

  /**
   * ResizeObserver 콜백 안에서 캔버스 크기를 바로 고치면 같은 관측 주기 안에서
   * 레이아웃이 또 바뀌어 브라우저가 'loop completed with undelivered notifications'
   * 를 낸다. 다음 프레임으로 미뤄 관측 주기 밖에서 고친다.
   */
  #scheduleFit() {
    if (this.fitQueued) return
    this.fitQueued = true
    requestAnimationFrame(() => { this.fitQueued = false; this.#fit() })
  }

  setRoster(list) { this.roster = list; this.#fit() }

  /**
   * 캐릭터별 안 읽은 답변 수. 말풍선은 6초면 사라져서, 자리를 비운 사이에
   * 답이 왔는지 알 길이 없었다 — 답한 줄도 모르고 계속 기다리게 된다.
   */
  setUnread(map) { this.unread = map ?? new Map() }
  /**
   * 지금 당장 다시 맞춘다. 기록창을 여닫는 쪽에서 부른다 —
   * ResizeObserver 를 기다리면 한 프레임(약 10ms) 동안 캔버스가 컨테이너보다 작아
   * 오른쪽에 빈 띠가 보인다. 관측 콜백 밖에서 부르는 것이라 되먹임 걱정도 없다.
   */
  refit() { this.#fit() }
  /** 이름이 바뀌면 이름으로 붙잡고 있던 것들도 따라 옮긴다 */
  renameChar(from, to) {
    if (this.bubbles.has(from)) { this.bubbles.set(to, this.bubbles.get(from)); this.bubbles.delete(from) }
    if (this.active === from) this.active = to
    if (this.near === from) this.near = to
    if (this.hover === from) this.hover = to
    if (this.me.goal === from) this.me.goal = to
  }

  /** 다른 기기 접속자 목록 (나는 빼고 그린다) */
  setGuests(list, myId) {
    this.myId = myId ?? this.myId
    this.guests = (list ?? []).filter(g => g.id !== this.myId)
    // 나간 사람의 점프 상태는 들고 있을 이유가 없다
    const here = new Set(this.guests.map(g => g.id))
    for (const id of this.guestState.keys()) if (!here.has(id)) this.guestState.delete(id)
  }

  setSeats({ def, byCwd } = {}) {
    if (def != null) this.seatsDefault = Math.max(1, Math.min(24, def | 0))
    if (byCwd) this.seatsByCwd = { ...byCwd }
    this.#fit()
  }
  setMyLook(look) { this.myLook = { ...MY_LOOK_DEFAULT, ...(look ?? {}) } }
  setActive(name) { this.active = name }
  setTheme(id) {
    if (!THEMES[id]) return
    this.themeId = id
    // 캔버스 뒤 바탕도 바닥색으로 맞춘다.
    // 기록창을 펼 때 캔버스가 한 프레임 늦게 따라와서 오른쪽에 띠가 생기는데,
    // 바탕이 검정(#0b0f11)이면 그게 검은 띠로 쓸려 지나가는 것처럼 보인다
    const pane = this.cv.parentElement
    if (pane) pane.style.background = THEMES[id].floorB ?? THEMES[id].floorA ?? ''
    loadSheet(THEMES[id].sheet)
  }

  #sprite(g, key, dx, dy, dw, dh) { return drawSprite(g, this.theme, key, dx, dy, dw, dh) }
  get theme() { return THEMES[this.themeId] ?? THEMES[DEFAULT_THEME] }

  /** 방향키·WASD 로 직접 걷고, 스페이스로 점프한다 */
  #bindKeys() {
    const MAP = {
      ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r',
      ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd',
    }
    const typing = () => {
      const el = document.activeElement
      return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
    }
    window.addEventListener('keydown', e => {
      if (typing()) return
      if (e.code === 'Space') {
        e.preventDefault()
        this.onUse?.('jump')
        if (this.me.jumpT == null) {                      // 바닥에 있을 때만
          this.me.jumpT = 0
          this.me.jumpSeq = (this.me.jumpSeq ?? 0) + 1    // 남들에게 '방금 뛰었다'고 알리는 번호
        }
        return
      }
      if (e.code === 'KeyZ') {
        e.preventDefault()
        if (!e.repeat) this.throwNow()
        return
      }
      const k = MAP[e.code]
      if (!k) return
      e.preventDefault()
      this.onUse?.('move')
      this.me.keys.add(k)
      this.me.moving = false                            // 수동 조작이 자동 이동을 끊는다
      this.me.onArrive = null
      this.me.goal = null
      // 키를 누르고 있으면 브라우저가 keydown 을 계속 재발행한다. 예전엔 그 반복마다
      // 한 스텝씩 더 밀어서, 걷는 속도가 OS 키반복 설정에 따라 달라졌다.
      // 자동반복은 #stepMe 의 연속 이동에만 맡긴다.
      // 빠져나가는 자리는 여기다 — 더 위에 두면 방향키를 누른 채 캐릭터를 클릭했을 때
      // 자동 이동(walkTo)이 반복 이벤트로 끊기지 않아 두 이동이 겹친다.
      if (e.repeat) return
      // 짧게 톡 눌러도 한 걸음 가도록 즉시 한 스텝
      this.#moveBy({ l: [-1, 0], r: [1, 0], u: [0, -1], d: [0, 1] }[k], 3)
    })
    window.addEventListener('keyup', e => {
      const k = MAP[e.code]
      if (k) this.me.keys.delete(k)
    })
    window.addEventListener('blur', () => this.me.keys.clear())
  }

  /** 찍은 자리로 걸어간다 (터치 조작의 기본 이동) */
  walkToPoint(x, y) {
    const m = this.me
    const p = this.#clampToWorld(x - 8, y - 12)
    m.tx = p.x
    m.ty = p.y
    m.goal = null
    m.onArrive = null
    m.keys.clear()
    m.moving = true
  }

  /** 플레이어를 캐릭터 옆으로 보낸다. 도착하면 onArrive 를 부른다. */
  walkTo(name, onArrive) {
    const seat = this.seats.find(s => s.name === name)
    if (!seat) { onArrive?.(); return }
    const spot = this.#standAt(seat)
    this.me.tx = spot.x
    this.me.ty = spot.y
    this.me.onArrive = onArrive
    this.me.goal = name          // 가는 길에 스쳐 지나가는 캐릭터로 목표가 바뀌지 않게
    this.me.moving = true
  }

  /** 플레이어가 그 캐릭터 옆에 이미 서 있나 */
  isBeside(name) {
    const seat = this.seats.find(s => s.name === name)
    if (!seat) return true
    const p = this.#standAt(seat)
    return Math.hypot(this.me.x - p.x, this.me.y - p.y) < 3
  }

  /** 그 자리에 말을 걸 때 서는 위치 — 책상 바로 앞 */
  #standAt(seat) {
    return { x: seat.x + seat.w / 2 - 8, y: seat.y + seat.h - 12 }
  }
  bubble(name, text) { this.bubbles.set(name, { text: text.slice(0, 140), until: Date.now() + 6000 }) }
  /** 내 캐릭터가 하는 말 */
  sayMe(text) { this.meBubble = { text: String(text).slice(0, 140), until: Date.now() + 6000 } }

  // ── 배치 ──────────────────────────────────────────────

  /**
   * 방 계획. 폴더 하나가 방 하나다. 방 이름은 폴더명이고,
   * 폴더명이 겹치면 상위 폴더까지 붙여 구분한다.
   */
  #plan() {
    const hues = this.theme.hues
    const byCwd = new Map()
    for (const c of this.roster) {
      if (!byCwd.has(c.cwd)) byCwd.set(c.cwd, [])
      byCwd.get(c.cwd).push(c)
    }
    const labels = roomLabels([...byCwd.keys()])
    const rooms = [...byCwd.entries()].map(([cwd, chars], i) => {
      const seats = Math.max(this.seatsByCwd[cwd] ?? this.seatsDefault, chars.length, 1)
      return {
        key: cwd, cwd, chars, seats,
        rows: Math.ceil(seats / SEATS_PER_ROW),
        label: labels.get(cwd),
        hue: hues[i % hues.length],
      }
    })
    // 폴더 방이 모자라면 빈 방으로 채운다. 빈 책상을 눌러 캐릭터를 앉히면 된다
    const seats = Math.max(1, this.seatsDefault)
    while (rooms.length < MIN_ROOMS) {
      rooms.push({
        key: `vacant:${rooms.length}`, cwd: null, chars: [], seats,
        rows: Math.ceil(seats / SEATS_PER_ROW),
        label: '',                       // 이름표 대신 정말 비어 보이게 둔다
        vacantNo: rooms.length + 1,
        hue: hues[rooms.length % hues.length],
        vacant: true,
      })
    }
    return rooms
  }

  #staffSize(seats, rows) {
    // 좌석이 한 줄도 못 채우면 방도 그만큼만 넓힌다
    const cols = Math.max(1, Math.min(SEATS_PER_ROW, seats))
    return {
      w: STAFF_PAD_X * 2 + cols * SEAT_W,
      h: STAFF_PAD_TOP + rows * SEAT_H + STAFF_PAD_BOT,
    }
  }

  /**
   * 대표님실 + 폴더별 방을 격자에 담는다. 배율이 가장 커지는 열 수를 고르고,
   * 컨테이너에 딱 맞추므로 스크롤바가 생기지 않는다.
   */
  /**
   * 사무실(월드)의 생김새는 창 크기와 무관하게 고정한다.
   * 예전엔 창에 맞춰 열 수와 간격이 달라져서, 같은 좌표가 기기마다 다른 곳을 가리키고
   * 창 크기를 바꾸면 캐릭터가 순간이동했다.
   * 이제 월드는 늘 같고, 화면에 맞추는 건 배율(scale)과 화면 중앙 정렬(cam)뿐이다.
   */
  #world() {
    const items = [
      { kind: 'boss', w: BOSS_W, h: BOSS_H },
      ...this.#plan().map(r => ({ kind: 'staff', room: r, ...this.#staffSize(r.seats, r.rows) })),
    ]
    const cellW = Math.max(...items.map(i => i.w))
    const cellH = Math.max(...items.map(i => i.h))
    const n = items.length
    // 열 수는 방 개수만으로 정한다 — 창 크기가 끼어들면 기기마다 좌표가 달라진다.
    // 다만 예전 값(6개까지 2열)은 세로로 길쭉한 사무실을 만들어서, 기본 5개 방이
    // 348x452 (비율 0.77) 가 됐다. 화면은 가로가 긴데 세로가 먼저 꽉 차니
    // 폭의 60% 가 빈 바닥이었다. 가로로 눕히면 같은 방 수로 화면을 다 쓴다.
    //   5개 방: 348x452(0.77) → 524x300(1.75)
    const cols = n <= 2 ? n : n === 3 ? 2 : n <= 6 ? 3 : n <= 12 ? 4 : 5
    const rows = Math.ceil(n / cols)
    const w = PADP * 2 + cols * cellW + (cols - 1) * ROOM_GAP
    const h = PADP * 2 + rows * cellH + (rows - 1) * ROOM_GAP
    const boxes = items.map((it, i) => ({
      ...it,
      x: PADP + (i % cols) * (cellW + ROOM_GAP) + (cellW - it.w) / 2,
      y: PADP + Math.floor(i / cols) * (cellH + ROOM_GAP) + (cellH - it.h) / 2,
    }))
    return { boxes, w, h, cols, rows }
  }

  #layout(avail) {
    const world = this.#world()
    // 다 보이는 배율(fit)과 화면을 덮는 배율(fill).
    // 세로로 긴 폰에서 가로로 누운 사무실을 통째로 보여주면 캐릭터가 12px 이 돼서
    // 모니터 상태색도 이름표도 안 읽힌다. 그럴 땐 읽히는 크기까지 당기고
    // 카메라가 나를 따라다닌다 (Gather 처럼 지도가 화면보다 크다).
    // 월드 좌표는 그대로라 기기끼리 위치는 여전히 정확히 같다 — 보는 창만 다르다.
    const fit = Math.min(avail.w / world.w, avail.h / world.h)
    const fill = Math.max(avail.w / world.w, avail.h / world.h)
    const raw = Math.min(Math.max(MIN_READABLE, fit), fill)
    // 스냅은 픽셀 흔들림을 줄이려고 두는 것이지 공간을 버리려는 게 아니다.
    // 0.125 로 고정해 두면 배율이 작을 때 손해가 크다 — 1.49 가 1.375 로 깎여
    // 폰에서 사무실이 화면의 84% 밖에 못 썼다. 배율이 작을수록 잘게 끊는다.
    // 아주 작을 때는 스냅을 포기하고 정확히 맞춘다 (하한을 두면 넘친다)
    const step = raw >= 3 ? 8 : raw >= 1 ? 16 : 32
    const snapped = Math.floor(raw * step) / step
    const scale = snapped >= 0.5 ? Math.min(8, snapped) : Math.max(0.02, raw)

    // 캔버스 = 보이는 창. 예전엔 max(월드, 창) 이라 월드가 창보다 크면 캔버스가
    // 컨테이너 밖으로 삐져나가 잘렸고(overflow:hidden), 카메라는 늘 0 이라 움직일 수가 없었다.
    // 창 크기로 잡아야 월드가 클 때 카메라가 훑고 다닐 여지가 생긴다.
    // 월드가 창보다 작으면 여전히 cw > world 라 가운데 정렬 그대로다.
    const cw = avail.w / scale
    const ch = avail.h / scale
    const cam = { x: Math.round((cw - world.w) / 2), y: Math.round((ch - world.h) / 2) }
    return { boxes: world.boxes, scale, w: cw, h: ch, world, cam }
  }

  /**
   * 카메라 — 월드가 캔버스에 다 들어가면 가운데, 넘치면 나를 따라온다.
   * 월드 밖(바닥만 있는 곳)을 비추지 않도록 가장자리에서 멈춘다.
   * 정수로 끊는 건 픽셀 정렬 때문이다 — 소수로 밀면 스프라이트가 떨린다.
   */
  #camera() {
    const L = this.layout
    if (!L) return
    const axis = (span, view, me) => {
      if (span <= view) return Math.round((view - span) / 2)
      const want = view / 2 - me            // 나를 화면 한가운데로
      return Math.round(Math.min(0, Math.max(view - span, want)))
    }
    L.cam.x = axis(L.world.w, L.w, this.me.x)
    L.cam.y = axis(L.world.h, L.h, this.me.y)
  }

  #fit() {
    // 여백을 어림잡으면 그만큼 넘친다. clientWidth 는 스크롤바와 테두리를 뺀 값이니
    // 거기서 실제 padding 만 더 빼면 그게 진짜 쓸 수 있는 폭이다.
    const el = this.cv.parentElement
    const cs = getComputedStyle(el)
    const px = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
    const py = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
    const avail = { w: Math.max(120, el.clientWidth - px), h: Math.max(120, el.clientHeight - py) }
    const lay = this.#layout(avail)
    this.layout = lay

    // CSS 크기는 컨테이너 안에 정확히 들어가게, 백킹스토어는 화면 밀도만큼.
    // 크기가 그대로면 DOM 을 건드리지 않는다 — 안 그러면 ResizeObserver 가 계속 되돌아온다.
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const cssW = lay.w * lay.scale, cssH = lay.h * lay.scale
    this.scale = lay.scale * dpr
    const resized = this.fitSig !== `${cssW}x${cssH}x${dpr}`
    if (resized) {
      this.fitSig = `${cssW}x${cssH}x${dpr}`
      this.cv.style.width = `${cssW}px`
      this.cv.style.height = `${cssH}px`
      this.cv.width = Math.max(1, Math.round(cssW * dpr))
      this.cv.height = Math.max(1, Math.round(cssH * dpr))
      this.ctx.imageSmoothingEnabled = false
    }

    // 아직 자리를 안 잡았으면 대표님실에 세운다
    if (!this.homeSet) { this.goHome(); this.homeSet = true; return }
    // 배치가 바뀌면 화면 밖으로 밀려나지 않게 붙잡아 둔다
    const m = this.me
    const now = this.#clampToWorld(m.x, m.y); m.x = now.x; m.y = now.y
    const to = this.#clampToWorld(m.tx, m.ty); m.tx = to.x; m.ty = to.y

    // 캔버스 크기를 바꾸면 내용이 지워진다. 다음 rAF 까지 기다리면 한 프레임 동안
    // 빈 캔버스가 보인다 (뒤 바탕이 비쳐서 사무실이 한 번 번쩍인다).
    // 크기가 바뀐 그 자리에서 바로 다시 그린다. dt=0 이라 애니메이션은 안 앞당겨진다.
    if (resized) this.#draw(0)
  }

  /** 내 캐릭터를 대표님실 자리로 되돌린다 */
  goHome() {
    const b = this.layout?.boxes.find(x => x.kind === 'boss')
    if (!b) return
    const m = this.me
    m.x = m.tx = b.x + b.w / 2 - 8
    m.y = m.ty = b.y + b.h - 34
    m.moving = false; m.onArrive = null
  }

  // ── 루프 ──────────────────────────────────────────────

  /**
   * requestAnimationFrame 은 화면 주사율만큼 불린다. 프레임마다 같은 거리를 더하면
   * 120Hz 화면에서 두 배로 빨라진다. 그래서 지난 시간(dt)으로 계산한다.
   * frame 은 60fps 로 세던 값이라 기존 애니메이션 식을 그대로 두려고 60을 곱해 올린다.
   */
  #loop(now) {
    const t = now ?? performance.now()
    const dt = Math.min(0.05, Math.max(0, (t - (this.lastT ?? t)) / 1000))  // 큰 끊김은 잘라낸다
    this.lastT = t
    this.frame += dt * FPS
    this.#draw(dt)
    requestAnimationFrame(n => this.#loop(n))
  }

  #draw(dt = 1 / FPS) {
    const g = this.ctx, s = this.scale
    // 바닥은 미리 구워 둔 걸 통째로 붙인다. 항등 변환에서 찍어야 디바이스 픽셀 1:1 이라
    // 리샘플링이 없다 (g.scale 안에서 붙이려면 크기를 s 로 나눠야 하고 흐려진다).
    this.#camera()
    // 바닥도 카메라를 따라 흘러야 한다. 안 그러면 사무실만 미끄러지고 바닥은 서 있어서
    // 걸을 때 방이 바닥 위를 떠다니는 것처럼 보인다.
    // 타일 주기(T)로 접어 두면 굽는 캔버스는 한 타일만 더 크면 된다.
    const off = {
      x: Math.round(((this.layout.cam.x % T) + T) % T * s) - Math.round(T * s),
      y: Math.round(((this.layout.cam.y % T) + T) % T * s) - Math.round(T * s),
    }
    g.drawImage(this.#floor(s), off.x, off.y)
    g.save(); g.scale(s, s)
    g.imageSmoothingEnabled = false

    this.seats = []
    this.buttons = []
    this.bubbleQueue = []
    this.liveQueue = []
    this.schedQueue = []
    // 바닥은 캔버스 전체에 깔았고, 여기서부터는 월드 좌표계로 옮긴다.
    // 좌표가 창 크기에 안 흔들려야 기기끼리 같은 자리를 가리킨다.
    g.translate(this.layout.cam.x, this.layout.cam.y)
    // 양탄자는 방보다 먼저 깔아야 책상 밑으로 들어간다. 물건은 방 뒤에 얹는다
    this.#decor(g, 'floor')
    for (const b of this.layout.boxes) {
      if (b.kind === 'boss') this.#bossRoom(g, b)
      else this.#staffRoom(g, b, b.room)
    }
    this.#decor(g, 'object')

    this.#stepMe(dt)
    this.#stepThrows(dt)
    for (const gu of this.guests) this.#guest(g, gu, dt)
    this.#drawMe(g)
    this.#drawThrows(g)      // 캐릭터 위로 날아간다

    // 정전 — 계정 한도로 사무실이 멈췄다. 여기까지를 통째로 어둡게 덮고,
    // 그 위에 시계와 예약 표식만 켜 둔다. 지금 알아야 할 게 그 둘뿐이라서다.
    if (this.blackout) {
      // 화면 전체 — 월드가 아니라 캔버스만큼 덮어야 여백까지 같이 어두워진다
      const { cam, w, h } = this.layout
      g.fillStyle = 'rgba(4,8,10,0.72)'
      g.fillRect(-cam.x, -cam.y, w, h)
    }
    for (const d of this.liveQueue) this.#decorItem(g, d.it, d.x, d.y)
    for (const q of this.schedQueue) this.#schedBadge(g, q)
    for (const b of this.bubbleQueue) this.#bubble(g, b.x, b.y, b.text, b.hue)
    g.restore()
  }

  /**
   * 바닥은 테마·캔버스 크기·배율에만 달린 정적 그림인데 예전엔 매 프레임 타일을
   * 한 칸씩 다시 깔았다. 900x700 창이면 1000칸이 넘고 무늬마다 fillRect 가 최대 7 개라
   * 120Hz 화면에서는 초당 백만 번 가까이 칠하고 있었다.
   * 그림을 결정하는 값 전부를 키로 삼아, 셋 중 하나라도 바뀔 때만 다시 굽는다.
   */
  #floor(s) {
    // 카메라만큼 밀어서 붙이므로 사방으로 한 타일씩 여유를 둬야 가장자리가 안 빈다
    const pad = Math.ceil(T * s) * 2
    // 기록창을 접었다 펴는 동안 캔버스가 매 프레임 조금씩 커진다. 그때마다 다시 구우면
    // 프레임당 800타일씩 그리게 돼서 전환이 끊기고, 그 사이 오른쪽에 검은 띠가 남는다.
    // 256px 단위로 올림해서 잡고, 줄어들 때는 그대로 둔다 (남는 부분은 어차피 잘린다)
    const up = n => Math.ceil(n / 256) * 256
    const need = { w: up(this.cv.width + pad), h: up(this.cv.height + pad) }
    const w = Math.max(need.w, this.floorCv?.width ?? 0)
    const h = Math.max(need.h, this.floorCv?.height ?? 0)
    const key = `${this.themeId}|${w}x${h}|${s}`
    if (this.floorKey === key) return this.floorCv
    const cv = this.floorCv ?? (this.floorCv = document.createElement('canvas'))
    // 크기가 같으면 재대입하지 않는다 — 대입 자체가 컨텍스트를 리셋하고 버퍼를 새로 잡는다
    if (cv.width !== w) cv.width = w
    if (cv.height !== h) cv.height = h
    const g = cv.getContext('2d')
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, w, h)
    g.scale(s, s)
    g.imageSmoothingEnabled = false
    const t = this.theme
    const wT = w / s / T, hT = h / s / T
    for (let y = 0; y < hT; y++) for (let x = 0; x < wT; x++) drawFloorTile(g, t, x, y, T)
    this.floorKey = key
    return cv
  }

  /** 다른 기기에서 접속한 사람. 내 캐릭터와 같은 방식으로 그리고 이름을 붙인다 */
  #guest(g, gu, dt = 0) {
    if (!Number.isFinite(gu.x) || !Number.isFinite(gu.y)) return

    // 점프는 번호만 받아 각자 화면에서 재생한다.
    // 높이를 초당 몇 번 받아 그리면 뚝뚝 끊기고, 시계가 달라도 어긋난다.
    const seq = gu.jumpSeq ?? 0
    const j = this.guestState.get(gu.id) ?? { seq, t: null, x: gu.x, y: gu.y, tseq: gu.throwSeq ?? 0 }
    if (seq > j.seq) j.t = 0            // 오른 경우만 새 점프
    j.seq = seq
    if (j.t != null) { j.t += dt; if (j.t >= JUMP_T) j.t = null }

    // 던지기도 번호만 받아 각자 재생한다. 물체가 나는 동안 자리 정보를 계속 받아
    // 맞추려 들면 화면마다 다른 데로 날아간다
    const tseq = gu.throwSeq ?? 0
    if (tseq > (j.tseq ?? 0)) {
      const d = gu.throwDir === -1 ? -1 : 1
      this.#spawnThrow(gu.x + 8 + d * 6, gu.y + 12, d, gu.throwKind)
    }
    j.tseq = tseq

    // 위치는 초당 10번쯤 오므로 그대로 찍으면 뚝뚝 끊긴다. 받은 자리로 부드럽게 따라간다.
    const far = Math.hypot(gu.x - j.x, gu.y - j.y)
    if (far > 120) { j.x = gu.x; j.y = gu.y }        // 순간이동급이면 그냥 옮긴다
    else {
      const k = Math.min(1, dt * SMOOTH)
      j.x += (gu.x - j.x) * k
      j.y += (gu.y - j.y) * k
    }
    this.guestState.set(gu.id, j)
    const lift = j.t != null ? jumpHeight(j.t) : 0
    const pos = { x: j.x, y: j.y }

    const x = Math.round(pos.x) + this.#hitShake(gu.name || '손님'), y = Math.round(pos.y - lift)
    const t = this.theme
    g.save()
    g.globalAlpha = 0.9
    const sh = Math.max(0.25, 1 - lift / (JUMP_H * 1.2))
    g.fillStyle = `rgba(0,0,0,${0.2 * sh})`
    g.fillRect(x + 2 + (1 - sh) * 2, Math.round(pos.y) + 21, 12 - (1 - sh) * 4, 3)
    const look = gu.look ?? MY_LOOK_DEFAULT
    if (!drawPerson(g, x, y + 4, look, look.hue ?? '#37aaa5')) {
      g.fillStyle = look.hue ?? '#37aaa5'
      g.fillRect(x + 2, y + 9, 12, 9)
      g.fillStyle = SKIN_TONES[0]; g.fillRect(x + 3, y, 10, 9)
    }
    g.restore()

    const nm = (gu.name || '손님').slice(0, 10)
    g.font = '6px monospace'
    const w = g.measureText(nm).width + 5
    g.fillStyle = t.accentTag ?? '#1d3d43'
    g.fillRect(x + 8 - w / 2, y + 23, w, 8)
    g.fillStyle = '#8fe3ec'
    g.fillText(nm, x + 10 - w / 2, y + 29)

    // 손님이 한 말도 같은 큐로 — 내 말풍선과 똑같이 보인다
    if (gu.say) this.bubbleQueue.push({ x: x + 8, y: y - 3, text: gu.say, hue: '#4bb8c4' })
  }

  #stepMe(dt = 1 / FPS) {
    const m = this.me

    // 점프 (표시만 위로 뜬다 — 이동과 무관)
    if (m.jumpT != null) {
      m.jumpT += dt
      m.jump = jumpHeight(m.jumpT)
      if (m.jumpT >= JUMP_T) { m.jump = 0; m.jumpT = null }
    }

    // 키보드 수동 이동 (누르고 있는 동안)
    if (m.keys.size) {
      let dx = 0, dy = 0
      if (m.keys.has('l')) dx -= 1
      if (m.keys.has('r')) dx += 1
      if (m.keys.has('u')) dy -= 1
      if (m.keys.has('d')) dy += 1
      if (dx || dy) this.#moveBy([dx, dy], WALK_KEY * dt)
      return
    }

    if (!m.moving) return
    const dx = m.tx - m.x, dy = m.ty - m.y
    const dist = Math.hypot(dx, dy)
    const SPEED = WALK_AUTO * dt
    if (dist < SPEED) {
      m.x = m.tx; m.y = m.ty; m.moving = false
      this.#checkNear(m.goal)      // 도착했으면 옆자리가 아니라 목표를 고른다
      m.goal = null
      const cb = m.onArrive; m.onArrive = null
      cb?.()
      return
    }
    if (Math.abs(dx) > 0.5) m.dir = dx > 0 ? 1 : -1
    m.x += (dx / dist) * SPEED
    m.y += (dy / dist) * SPEED
    this.#checkNear()
  }

  /**
   * 좌표를 월드 안으로 붙잡아 둔다.
   * 캐릭터 좌표는 cam 이동 뒤에 그려지는 월드 좌표인데, 예전엔 #moveBy 만
   * 캔버스(레터박스 포함) 크기로 잘랐다. 그래서 창이 넓으면 키보드로 월드 오른쪽
   * 밖까지 걸어 나가고(그 좌표가 그대로 presence 로 방송된다), 반대로 왼쪽 여백엔
   * 못 가고, 창 크기가 바뀌면 #fit 이 되돌려 캐릭터가 순간이동했다.
   */
  #clampToWorld(x, y) {
    const w = this.layout?.world
    const maxX = (w?.w ?? 999) - 18, maxY = (w?.h ?? 999) - 32
    return { x: Math.max(2, Math.min(maxX, x)), y: Math.max(2, Math.min(maxY, y)) }
  }

  /** 플레이어를 한 스텝 움직인다. 월드 밖으로는 못 나간다. */
  #moveBy(vec, speed) {
    if (!vec) return
    const [dx, dy] = vec
    if (!dx && !dy) return
    const m = this.me
    const n = Math.hypot(dx, dy) || 1
    m.x += (dx / n) * speed
    m.y += (dy / n) * speed
    if (dx) m.dir = dx > 0 ? 1 : -1
    const p = this.#clampToWorld(m.x, m.y)
    m.x = p.x; m.y = p.y
    m.tx = m.x; m.ty = m.y
    m.lastStepAt = this.frame
    this.#checkNear()
  }

  /**
   * 곁에 다가가면 그 캐릭터가 자동으로 선택된다.
   * 경계에서 깜빡이지 않도록 들어올 때와 나갈 때 반경을 다르게 둔다.
   */
  #checkNear(prefer) {
    const ENTER = 26, LEAVE = 38
    if (prefer && this.seats.some(s => s.name === prefer)) {
      if (this.near !== prefer) { this.near = prefer; this.onApproach?.(prefer) }
      return
    }
    // 특정 캐릭터에게 걸어가는 중이면 도착할 때까지 목표를 유지한다
    const locked = this.me.moving && this.me.goal
    const cx = this.me.x + 8, cy = this.me.y + 12
    let best = null, bestD = Infinity
    for (const s of this.seats) {
      if (s.empty) continue
      const d = Math.hypot(cx - (s.x + s.w / 2), cy - (s.y + s.h / 2))
      if (d < bestD) { bestD = d; best = s.name }
    }
    if (this.near) {
      // 이미 곁에 있는 상대에서 충분히 멀어져야 벗어난 것으로 본다
      const cur = this.seats.find(s => s.name === this.near)
      const dCur = cur ? Math.hypot(cx - (cur.x + cur.w / 2), cy - (cur.y + cur.h / 2)) : Infinity
      if (dCur > LEAVE) this.near = null
      else if (!locked && best !== this.near && bestD < ENTER && bestD < dCur - 6) {
        this.near = best
        this.onApproach?.(best)
      }
      return
    }
    if (best && bestD < ENTER && (!locked || best === this.me.goal)) {
      this.near = best
      this.onApproach?.(best)
    }
  }

  #drawMe(g) {
    const m = this.me
    const stepping = m.moving || m.keys.size || (this.frame - (m.lastStepAt ?? -99) < 12)
    const walk = stepping ? (Math.floor(this.frame / 6) % 2) : 0
    const x = Math.round(m.x), y = Math.round(m.y - m.jump)
    const ME = this.theme.tagInk, ME2 = shade(this.theme.tagInk, -60)

    // 그림자 (점프하면 작아진다)
    const sh = Math.max(0.25, 1 - m.jump / (JUMP_H * 1.2))   // 뜰수록 그림자가 작아진다
    g.fillStyle = `rgba(0,0,0,${0.22 * sh})`
    g.fillRect(Math.round(m.x) + 2 + (1 - sh) * 2, Math.round(m.y) + 21, 12 - (1 - sh) * 4, 3)

    // 사람 — 걸을 때 1px 씩 들썩인다
    if (!drawPerson(g, x, y + 4 - walk, this.myLook, this.myLook.hue)) {
      // 다리
      g.fillStyle = ME2
      g.fillRect(x + 3, y + 17, 4, 5 - walk); g.fillRect(x + 9, y + 17, 4, 5 + walk - 1)
      // 몸
      g.fillStyle = ME; g.fillRect(x + 2, y + 9, 12, 9)
      // 팔
      g.fillRect(x + (m.dir > 0 ? 14 : -1), y + 10 + walk, 2, 6)
      // 머리
      g.fillStyle = SKIN_TONES[0]; g.fillRect(x + 3, y, 10, 9)
      g.fillStyle = shade(this.theme.tagBg, 24); g.fillRect(x + 2, y - 1, 12, 4)
      // 눈 (바라보는 방향)
      g.fillStyle = this.theme.tagBg
      g.fillRect(x + (m.dir > 0 ? 9 : 5), y + 4, 2, 2)
    }

    // 이름표
    g.font = '6px monospace'
    const w = g.measureText('나').width + 4
    g.fillStyle = this.theme.tagBg; g.fillRect(x + 8 - w / 2, y + 23, w, 8)
    g.fillStyle = this.theme.tagInk; g.fillText('나', x + 10 - w / 2, y + 29)

    // 내 말풍선도 같은 큐로 — 다른 캐릭터에 가리지 않는다
    const b = this.meBubble
    if (b && b.until > Date.now()) this.bubbleQueue.push({ x: x + 8, y: y - 3, text: b.text })
    else if (b) this.meBubble = null
  }

  /** 방 껍데기 — 테두리와 이름표 */
  #shell(g, r, hue, label) {
    g.strokeStyle = hue; g.lineWidth = 1
    g.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1)
    // 이름이 없는 방(아직 아무도 없는 방)은 이름표도 안 붙인다.
    // '빈 방 3' 이라는 흐린 글씨는 '여기 뭘 할 수 있다' 는 신호가 못 됐고,
    // 방마다 붙어 있어서 눈만 어지러웠다
    if (!label) return
    g.font = '6px monospace'
    const tw = g.measureText(label).width + 6
    g.fillStyle = hue; g.fillRect(r.x + 4, r.y - 4, tw, 9)
    g.fillStyle = '#0e1518'; g.fillText(label, r.x + 7, r.y + 2.5)
  }

  /** 대표님실 — 내 자리 */
  #bossRoom(g, r) {
    const t = this.theme
    const hue = t.hues[0]
    this.#shell(g, r, hue, '대표님실')
    this.#sprite(g, 'mapL', r.x + 8, r.y + 6, 16, 16)
    this.#sprite(g, 'mapR', r.x + 24, r.y + 6, 16, 16)
    this.#sprite(g, 'frame', r.x + r.w - 26, r.y + 6, 16, 16)
    this.#sprite(g, 'shelf', r.x + 6, r.y + r.h - 20, 16, 16)
    this.#plant(g, r.x + r.w - 16, r.y + r.h - 18)
    // 대표 책상 (세 칸짜리)
    const dx = r.x + (r.w - 48) / 2, dy = r.y + 40
    if (this.#sprite(g, 'deskL', dx, dy, 16, 16)) {
      this.#sprite(g, 'deskR', dx + 16, dy, 16, 16)
      this.#sprite(g, 'deskR', dx + 32, dy, 16, 16)
    } else {
      g.fillStyle = t.deskEdge; g.fillRect(dx, dy + 11, 48, 4)
      g.fillStyle = t.desk; g.fillRect(dx, dy, 48, 12)
      g.fillStyle = t.deskTop; g.fillRect(dx, dy, 48, 3)
    }
    this.#monitor(g, dx + 4, dy - 9, null)
  }

  /** 폴더 방 하나 — 방 이름은 폴더명 */
  #staffRoom(g, r, room) {
    g.save()
    if (room.vacant) g.globalAlpha = 0.45      // 아직 아무도 없는 방
    this.#shell(g, r, room.hue, room.label)
    // 빈 방은 평소엔 그냥 비어 있고, 마우스를 올렸을 때만 무엇을 할 수 있는지 말한다
    if (room.vacant && this.hoverRoom === room.key) {
      g.save(); g.globalAlpha = 1
      g.font = '6px monospace'; g.textAlign = 'center'
      g.fillStyle = room.hue
      g.fillText('빈 책상을 눌러 캐릭터를 앉히세요', r.x + r.w / 2, r.y - 4)
      g.textAlign = 'left'; g.restore()
    }
    this.#sprite(g, 'plant2', r.x + r.w - 24, r.y + r.h - 18, 16, 16)
    this.#sprite(g, 'frame', r.x + r.w - 26, r.y + 5, 16, 16)
    this.#plant(g, r.x + 8, r.y + r.h - 18)

    for (let i = 0; i < room.seats; i++) {
      const sx = r.x + STAFF_PAD_X + (i % SEATS_PER_ROW) * SEAT_W + 6
      const sy = r.y + STAFF_PAD_TOP + Math.floor(i / SEATS_PER_ROW) * SEAT_H
      const c = room.chars[i]
      if (!c) { this.#emptySeat(g, sx, sy + 18, room.cwd); continue }   // cwd 가 null 이면 폴더부터 고른다
      const hue = c.look?.hue ?? room.hue
      const y = sy + 18
      // 앉은 모습이 되도록 몸 → 책상 → 모니터 순으로 겹친다
      const sch = this.sched.get(c.name)
      if (sch) this.schedQueue.push({ x: sx + 11, y: y - 18, ...sch })
      const shake = this.#hitShake(c.name)
      this.#character(g, sx + 11 + shake, y - 18, c, hue, 'body')
      this.#desk(g, sx, y)
      this.#monitor(g, sx, y - 10, c.state)
      this.#character(g, sx + 11 + shake, y - 18, c, hue, 'over')
      this.seats.push({ name: c.name, x: sx - 4, y: y - 20, w: 38, h: 44 })
    }

    this.#seatButtons(g, r, room)
    g.restore()
  }

  /** 빈 좌석 — 눌러서 캐릭터를 앉힐 수 있다 */
  #emptySeat(g, sx, y, cwd) {
    g.save(); g.globalAlpha = 0.34
    this.#desk(g, sx, y)
    g.restore()
    g.strokeStyle = this.theme.tagInk + '44'; g.lineWidth = 1
    g.setLineDash([2, 2])
    g.strokeRect(sx - 3.5, y - 14.5, 36, 31)
    g.setLineDash([])
    g.fillStyle = this.theme.tagInk + '66'; g.font = '8px monospace'; g.textAlign = 'center'
    g.fillText('+', sx + 14, y - 3)
    g.textAlign = 'left'
    this.seats.push({ empty: true, cwd, x: sx - 4, y: y - 15, w: 38, h: 32 })
  }

  /**
   * 좌석 수 조절 — 방 오른쪽 위.
   * 예전엔 6px 글자 세 개라 뭘 누르는 건지 알 수 없었다. 조금 키우고,
   * 그 방에 마우스를 올렸을 때만 '책상' 이라고 밝힌다 (평소엔 숫자만).
   */
  #seatButtons(g, r, room) {
    const t = this.theme
    const bw = 12, bh = 11, gap = 3
    const label = String(room.seats)
    g.font = '7px monospace'
    const lw = Math.max(10, g.measureText(label).width + 4)
    const hovered = this.hoverRoom === room.key
    const cap = hovered ? '책상 ' : ''
    const cw = cap ? g.measureText(cap).width + 2 : 0
    const total = cw + bw + gap + lw + gap + bw
    let x = r.x + r.w - total - 4
    const y = r.y - 6
    if (cap) {
      g.fillStyle = t.tagInk + '99'
      g.fillText(cap, x, y + bh - 3)
      x += cw
    }
    const chip = (txt, delta, enabled) => {
      g.fillStyle = enabled ? t.tagInk : t.tagInk + '44'
      g.fillRect(x, y, bw, bh)
      g.fillStyle = t.tagBg; g.textAlign = 'center'
      g.fillText(txt, x + bw / 2, y + bh - 3)
      g.textAlign = 'left'
      if (enabled) this.buttons.push({ key: room.key, delta, x: x - 3, y: y - 3, w: bw + 6, h: bh + 6 })
      x += bw + gap
    }
    const used = room.chars.length
    chip('-', -1, room.seats > Math.max(1, used))
    g.fillStyle = t.tagInk + 'aa'; g.textAlign = 'center'
    g.fillText(label, x + lw / 2, y + bh - 3)
    g.textAlign = 'left'
    x += lw + gap
    chip('+', +1, room.seats < 24)
  }

  #desk(g, x, y) {
    const t = this.theme
    // 스프라이트 책상이 있으면 두 칸으로 이어 붙인다
    if (this.#sprite(g, 'deskL', x - 2, y - 1, 16, 16)) {
      this.#sprite(g, 'deskR', x + 14, y - 1, 16, 16)
    } else {
      g.fillStyle = t.deskEdge; g.fillRect(x - 2, y + 10, 32, 4)
      g.fillStyle = t.desk; g.fillRect(x - 2, y, 32, 12)
      g.fillStyle = t.deskTop; g.fillRect(x - 2, y, 32, 3)
    }
  }

  /** 모니터는 책상 위에 올라간다 — 일하는 중이면 화면이 켜진다 */
  /**
   * 책상 위 모니터. 상태를 여기서 말한다.
   * 예전엔 이름표 옆 6px 짜리 'z' · '...' · '!' 글리프가 전부였는데,
   * 방이 많아져 사무실이 축소되면 그 글자들이 먼저 안 보이게 된다.
   * 화면(10x8)은 책상에서 가장 큰 면이라 색만 바꿔도 멀리서 읽힌다.
   */
  #monitor(g, x, y, st) {
    // 정전 — 계정 한도로 다 멈췄다. 상태색을 그리면 아직 도는 것처럼 보인다
    if (this.blackout) st = 'asleep'
    const t = this.theme
    g.fillStyle = t.monitor; g.fillRect(x, y, 12, 11)

    let ink = t.screen                       // 꺼짐 (자는 중 · 빈자리)
    if (st === 'working' || st === 'starting') {
      // 켜져서 깜빡인다 — 일하는 중.
      // 조용히 켜진 자리보다 늘 밝아야 한다. 아래쪽을 screenOn 으로 잡고 위로 올린다
      ink = Math.floor(this.frame / 20) % 2 ? shade(t.screenOn, 24) : t.screenOn
    } else if (st === 'blocked') {
      ink = Math.floor(this.frame / 14) % 2 ? '#e0a95c' : mix('#e0a95c', t.screen, 0.5)
    } else if (st === 'error') {
      ink = Math.floor(this.frame / 10) % 2 ? '#e0705c' : mix('#e0705c', t.screen, 0.5)
    } else if (st && st !== 'asleep') {
      // 깨어 있고 할 일 없음 — 켜져 있되 조용하다.
      // asleep 을 빼먹으면 자는 자리도 켜진 색이 돼서 상태가 뒤집힌다.
      // 예전엔 0.58 이라 꺼진 화면과 거의 같은 어둠이었다 — 깨어 있는데 꺼져 보였다.
      // 켜짐/꺼짐이 한눈에 안 갈리면 모니터로 상태를 말하는 의미가 없다
      ink = mix(t.screenOn, t.screen, 0.22)
    }
    g.fillStyle = ink
    g.fillRect(x + 1, y + 1, 10, 8)

    // 화면 불빛이 책상까지 번진다. 축소해도 이건 남는다.
    // 조용히 켜진 자리도 옅게 번져야 '켜져 있다' 가 멀리서 읽힌다
    if (st && st !== 'asleep') {
      const busy = st !== 'idle'
      g.save()
      g.globalAlpha = busy ? 0.18 : 0.10
      g.fillStyle = ink
      g.fillRect(x - 3, y + 9, 18, 4)
      g.restore()
    }
  }

  /**
   * stage 'body' — 의자·몸·머리 (책상 뒤에 깔린다)
   * stage 'over' — 이름표·상태·테두리·말풍선 (책상 위에 뜬다)
   */
  #character(g, x, y, c, hue, stage = 'body') {
    const st = c.state
    const asleep = st === 'asleep'
    const working = st === 'working' || st === 'starting'
    const bob = working ? (Math.floor(this.frame / 8) % 2) : 0
    const t = this.theme

    if (stage === 'over') return this.#characterTags(g, x, y, c, hue, st, asleep, working)

    g.save()
    if (asleep) g.globalAlpha = 0.4

    // 의자 — 등받이만 어깨 뒤로 살짝 보인다
    if (!this.#sprite(g, 'chair', x, y + 13, 16, 16)) {
      g.fillStyle = t.chair; g.fillRect(x + 2, y + 20, 12, 6)
    }

    // 사람 — CC0 스프라이트가 있으면 그걸로, 없으면 도형으로
    if (!drawPerson(g, x, y + 4 + bob, c.look, c.look?.hue ?? hue)) {
      // 몸
      g.fillStyle = hue
      g.fillRect(x + 2, y + 12 + bob, 12, 9)
      // 팔 (작업 중이면 움직임)
      g.fillRect(x, y + 14 + bob + (working ? (this.frame % 16 < 8 ? 0 : 1) : 0), 3, 5)
      g.fillRect(x + 13, y + 14 + bob + (working ? (this.frame % 16 < 8 ? 1 : 0) : 0), 3, 5)
      // 머리
      const skinTone = SKIN_TONES[(c.look?.skin ?? 0) % SKIN_TONES.length]
      g.fillStyle = skinTone; g.fillRect(x + 3, y + 3 + bob, 10, 10)
      g.fillStyle = shade(skinTone, -30); g.fillRect(x + 3, y + 11 + bob, 10, 2)
      // 머리카락 — 캐릭터마다 고를 수 있다
      drawHair(g, c.look?.hair ?? 'short', x, y + 2 + bob, shade(hue, -55))
    }

    g.restore()
  }

  #characterTags(g, x, y, c, hue, st, asleep, working) {
    const t = this.theme

    // 상태 표식 — 손이 필요한 상태만 눈에 띄게.
    // 예전엔 자는 것·일하는 것·막힌 것이 전부 같은 6px 글리프라 급한 게 안 보였다.
    // 게임 HUD 의 원칙대로 급한 순서로 세기를 준다 —
    // 막힘·오류는 배경 칩까지 깔고, 일하는 중은 모니터가 이미 말하므로 조용히,
    // 자는 중은 흐린 몸(알파 0.4)으로 충분하니 글리프를 아예 뺀다.
    if (st === 'blocked' || st === 'error') {
      const col = st === 'error' ? '#e0705c' : '#e0a95c'
      const on = Math.floor(this.frame / (st === 'error' ? 10 : 16)) % 2
      g.fillStyle = on ? col : col + '88'
      g.fillRect(x + 12, y - 6, 9, 9)
      g.fillStyle = t.tagBg
      g.font = 'bold 8px monospace'; g.textAlign = 'center'
      g.fillText('!', x + 16.5, y + 1)
      g.textAlign = 'left'
    } else if (working) {
      const d = Math.floor(this.frame / 12) % 4
      g.fillStyle = t.screenOn; g.font = '6px monospace'
      g.fillText('.'.repeat(d), x + 14, y + 1)
    }

    // 이름표 — 앞에 단축키 번호를 붙인다 (1~9, 0 은 열 번째).
    // 예전엔 8글자에서 그냥 잘라서 'Instagram Reels script analyzer' 가 'Instagra' 였다.
    // 이름은 누구인지 아는 유일한 단서라 두 줄까지 준다
    const idx = this.roster.findIndex(r => r.name === c.name)
    const key = idx >= 0 && idx < 10 ? String((idx + 1) % 10) : null
    g.font = '6px monospace'
    const PER = 9
    const lines = c.name.length <= PER
      ? [c.name]
      : [c.name.slice(0, PER), c.name.slice(PER, PER * 2 - 1) + (c.name.length > PER * 2 - 1 ? '…' : '')]
    const kw = key ? g.measureText(key).width + 4 : 0
    const w = Math.max(...lines.map(l => g.measureText(l).width)) + 4
    const total = kw + w
    const left = x + 8 - total / 2
    const h = 8 * lines.length
    if (key) {
      g.fillStyle = hue
      g.fillRect(left, y + 27, kw, h)
      g.fillStyle = t.tagBg
      g.fillText(key, left + 2, y + 33)
    }
    g.fillStyle = this.active === c.name ? hue : t.tagBg
    g.fillRect(left + kw, y + 27, w, h)
    g.fillStyle = this.active === c.name ? t.tagBg : t.tagInk
    lines.forEach((l, i) => g.fillText(l, left + kw + 2, y + 33 + i * 8))

    // 안 읽은 답변 뱃지 — 머리 오른쪽 위. 기록을 펼치면 사라진다
    // 물어보는 중이면 숫자가 아니라 '?' 다 — 답이 온 게 아니라 내 차례라는 뜻이다
    const asking = !!c.pendingQuestion
    const n = this.unread?.get(c.name) ?? 0
    if (asking || n > 0) {
      const txt = asking ? '?' : n > 99 ? '99+' : String(n)
      g.font = 'bold 7px monospace'
      const bw = Math.max(9, g.measureText(txt).width + 5)
      const bx = x + 13, by = y - 7
      g.fillStyle = asking ? '#e0a95c' : t.screenOn
      g.fillRect(bx, by, bw, 9)
      // 테두리를 한 겹 둘러 어떤 바닥색 위에서도 뜬다
      g.strokeStyle = t.tagBg; g.lineWidth = 1
      g.strokeRect(bx - 0.5, by - 0.5, bw + 1, 10)
      g.fillStyle = t.tagBg
      g.textAlign = 'center'
      g.fillText(txt, bx + bw / 2, by + 7)
      g.textAlign = 'left'
    }

    // 선택/호버 테두리
    if (this.active === c.name || this.hover === c.name) {
      g.strokeStyle = hue; g.lineWidth = 1
      g.strokeRect(x - 5.5, y - 5.5, 27, 42)
    } else if (this.near === c.name) {
      g.strokeStyle = hue + '77'; g.lineWidth = 1
      g.strokeRect(x - 5.5, y - 5.5, 27, 42)
    }

    // 캐릭터가 스스로 알린 상태
    if (c.status && !asleep) {
      const msg = c.status.slice(0, 22)
      g.font = '5px monospace'
      const sw = g.measureText(msg).width + 4
      g.fillStyle = t.tagBg + 'cc'; g.fillRect(x + 8 - sw / 2, y + 36, sw, 7)
      g.fillStyle = hue; g.fillText(msg, x + 10 - sw / 2, y + 41)
    }

    // 말풍선은 방·캐릭터에 가리지 않도록 맨 마지막에 그린다
    const b = this.bubbles.get(c.name)
    if (b && b.until > Date.now()) this.bubbleQueue.push({ x: x + 8, y: y - 4, text: b.text, hue })
    else if (b) this.bubbles.delete(c.name)
  }

  /** 6px monospace 기준으로 maxW 안에 들어가게 줄을 나눈다 (한국어라 공백이 없을 수도 있다) */
  #wrap(g, text, maxW, maxLines) {
    const lines = []
    let line = ''
    // 예전엔 '줄이 꽉 찼는지'로 잘림을 판정해서, 딱 5줄에 들어맞는 말에도 마지막 글자를
    // 깎아 버렸다. 남은 글자 수 비교(text.length > lines.join('').length)도 줄바꿈에서
    // 삼킨 공백을 사라진 글자로 세는 바람에 다 보이는 문장에 … 를 붙였다.
    // 그래서 실제로 버린 게 있는 경로에서만 truncated 를 세운다.
    let truncated = false
    for (const ch of text.replace(/\s+/g, ' ')) {
      const next = line + ch
      if (g.measureText(next).width <= maxW) { line = next; continue }
      if (ch === ' ') { lines.push(line); line = ''; continue }
      // 공백에서 끊을 수 있으면 거기서 끊는다
      const sp = line.lastIndexOf(' ')
      if (sp > maxW / 16) { lines.push(line.slice(0, sp)); line = line.slice(sp + 1) + ch }
      else { lines.push(line); line = ch }
      if (lines.length >= maxLines) { truncated = true; break }
    }
    if (lines.length < maxLines && line) lines.push(line)
    else if (line) truncated = true               // 줄이 꽉 차 꼬리를 못 담았다
    if (lines.length > maxLines) truncated = true // 공백 분기로 넘친 줄은 아래 slice 가 버린다
    if (truncated) {
      // 진짜로 잘렸을 때만 마지막 줄 끝을 … 로
      let last = lines[maxLines - 1]
      while (last.length > 1 && g.measureText(last + '…').width > maxW) last = last.slice(0, -1)
      lines[maxLines - 1] = last + '…'
    }
    return lines.slice(0, maxLines)
  }

  /**
   * (x, y) 를 가리키는 말풍선. 여러 줄로 접고, 캔버스 밖으로 나가면 안쪽으로 민다.
   * 잘라내지 않는 게 목적이라 clip 을 쓰지 않는다.
   */
  #bubble(g, ax, ay, text, hue) {
    const LH = 8, PADX = 4, PADY = 3, TAIL = 3
    const cam = this.layout?.cam ?? { x: 0, y: 0 }
    const W = this.cv.width / this.scale - cam.x, H = this.cv.height / this.scale - cam.y
    const minX = -cam.x, minY = -cam.y
    g.font = '6px monospace'
    const maxW = Math.min(132, Math.max(48, W - 12))
    const lines = this.#wrap(g, text, maxW, 5)
    if (!lines.length) return

    const tw = Math.max(...lines.map(l => g.measureText(l).width))
    const bw = Math.ceil(tw) + PADX * 2
    const bh = lines.length * LH + PADY * 2

    // 기본은 머리 위. 위가 모자라면 아래로 뒤집는다
    const flip = ay - TAIL - bh < minY + 2
    let bx = Math.round(ax - bw / 2)
    let by = flip ? ay + TAIL + 10 : ay - TAIL - bh
    bx = Math.max(minX + 2, Math.min(W - bw - 2, bx))
    by = Math.max(minY + 2, Math.min(H - bh - 2, by))

    const ink = this.theme.tagInk, bg = this.theme.tagBg
    g.fillStyle = ink
    g.fillRect(bx, by, bw, bh)
    // 꼬리 — 말풍선을 밀었어도 가리키는 쪽에 붙어 있게 한다
    const tx = Math.max(bx + 2, Math.min(bx + bw - 6, Math.round(ax) - 2))
    g.fillRect(tx, flip ? by - TAIL : by + bh, 4, TAIL)
    // 테두리 한 줄 — 어느 테마에서도 배경과 구분되도록
    g.strokeStyle = hue ?? bg; g.lineWidth = 1
    g.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1)

    g.fillStyle = bg
    lines.forEach((l, i) => g.fillText(l, bx + PADX, by + PADY + LH * (i + 1) - 2))
  }

  #plant(g, x, y) {
    if (this.#sprite(g, 'plant', x - 2, y - 2, 16, 16)) return
    g.fillStyle = this.theme.pot; g.fillRect(x + 2, y + 8, 8, 6)
    g.fillStyle = this.theme.plant
    g.fillRect(x + 5, y, 3, 9); g.fillRect(x + 1, y + 3, 4, 3); g.fillRect(x + 8, y + 2, 4, 3)
  }

  // ── 던지기 ────────────────────────────────────────────

  setMyThrow(id) { if (THROW_BY_ID.has(id)) this.myThrow = id }

  /** Z. 보고 있는 쪽으로 던진다. 남들 화면에서도 같이 날아간다. */
  throwNow() {
    if (this.throwCool > 0) return
    this.throwCool = TH_COOL
    this.onUse?.('throw')
    this.me.throwSeq = (this.me.throwSeq ?? 0) + 1
    this.#spawnThrow(this.me.x + 8 + this.me.dir * 6, this.me.y + 12, this.me.dir, this.myThrow)
  }

  #spawnThrow(x, y, dir, kind) {
    if (this.throws.length >= TH_MAX) this.throws.shift()
    this.throws.push({
      x, y, z: 9, vx: dir * TH_VX, vz: TH_VZ,
      kind: THROW_BY_ID.has(kind) ? kind : DEFAULT_THROW,
      spin: 0, bounced: false, splat: 0, age: 0,
    })
  }

  #stepThrows(dt) {
    if (this.throwCool > 0) this.throwCool -= dt
    for (let i = this.throws.length - 1; i >= 0; i--) {
      const p = this.throws[i]
      p.age += dt
      if (p.splat > 0) {                       // 터진 뒤 — 자리에 남아 사라진다
        p.splat -= dt
        if (p.splat <= 0) this.throws.splice(i, 1)
        continue
      }
      p.x += p.vx * dt
      p.z += p.vz * dt
      p.vz -= TH_G * dt
      p.spin += dt * 12

      // 던진 직후에는 안 맞는다 — 안 그러면 손에서 놓자마자 자기 옆사람에게 붙는다
      if (p.age > 0.08 && p.z < 16) {
        const who = this.#throwHit(p)
        if (who) { this.#burst(p, who); continue }
      }
      if (p.z > 0) continue

      p.z = 0
      if (!p.bounced) {                        // 한 번만 튄다
        p.bounced = true
        p.vz = TH_VZ * TH_BOUNCE
        p.vx *= 0.55
      } else {
        this.#burst(p, null)
      }
    }
  }

  /** 날아가던 게 앉아 있는 캐릭터나 손님에게 닿았나 */
  #throwHit(p) {
    for (const s of this.seats) {
      if (!s.name) continue
      if (p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h) return s.name
    }
    for (const gu of this.guests) {
      if (gu.id === this.myId) continue
      const j = this.guestState.get(gu.id)
      const gx = j?.x ?? gu.x, gy = j?.y ?? gu.y
      if (!Number.isFinite(gx)) continue
      if (Math.abs(p.x - (gx + 8)) < 10 && Math.abs(p.y - (gy + 10)) < 12) return gu.name || '손님'
    }
    return null
  }

  #burst(p, who) {
    p.splat = TH_SPLAT
    p.z = 0
    p.vx = 0; p.vz = 0
    if (who) this.hits.set(who, this.frame + 20)
  }

  #drawThrows(g) {
    for (const p of this.throws) {
      const it = THROW_BY_ID.get(p.kind)
      if (!it) continue
      if (p.splat > 0) {                       // 터짐 — 조각이 사방으로 튄다
        const k = 1 - p.splat / TH_SPLAT
        g.save()
        g.globalAlpha = Math.max(0, 1 - k)
        g.fillStyle = it.splat
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2
          g.fillRect(Math.round(p.x + Math.cos(a) * k * 7), Math.round(p.y + Math.sin(a) * k * 4 - 2), 1, 1)
        }
        g.restore()
        continue
      }
      // 그림자 — 높이 뜰수록 작고 옅어진다. 이게 있어야 어디쯤 떨어질지 보인다
      const k = Math.max(0, 1 - p.z / 40)
      g.save()
      g.globalAlpha = 0.22 * k
      g.fillStyle = '#000'
      g.fillRect(Math.round(p.x - 3 * k), Math.round(p.y - 1), Math.round(6 * k) || 1, 2)
      g.restore()
      drawThrowable(g, p.kind, p.x, p.y - p.z - 3)
    }
  }

  /**
   * 예약 표식. 캐릭터 왼쪽 위 — 오른쪽 위는 이미 '!'(막힘)와 안 읽은 개수가 나눠 쓴다.
   * 기다리는 중과 한도로 멈춘 것을 색으로 가른다. 정전 중에도 이건 켜 둔다.
   */
  #schedBadge(g, q) {
    const t = this.theme
    const held = q.held
    const label = held ? '⏸' : schedLabel(q.next)
    g.font = '6px monospace'
    const w = Math.ceil(g.measureText(label).width) + 5
    const x = Math.round(q.x - 6 - w), y = q.y - 7
    g.fillStyle = held ? '#e0a95c' : t.tagBg
    g.fillRect(x, y, w, 9)
    if (!held) { g.strokeStyle = t.tagInk + '55'; g.lineWidth = 1; g.strokeRect(x - 0.5, y - 0.5, w + 1, 10) }
    g.fillStyle = held ? '#20160a' : t.tagInk + 'dd'
    g.textAlign = 'left'
    g.fillText(label, x + 2, y + 7)
  }

  /** 맞은 캐릭터가 잠깐 흔들린다 */
  #hitShake(name) {
    const until = this.hits.get(name)
    if (until == null) return 0
    if (this.frame > until) { this.hits.delete(name); return 0 }
    return Math.floor(this.frame / 2) % 2 ? 1 : -1
  }

  // ── 꾸미기 ────────────────────────────────────────────

  /** 서버가 보낸 배치로 통째로 갈아 끼운다 */
  setDecor(map) { this.decor = (map && typeof map === 'object') ? map : {} }

  /** 계정 한도로 사무실이 멈췄다 — 바닥이 어두워지고 모니터가 다 꺼진다 */
  setBlackout(on) { this.blackout = !!on }

  /** 캐릭터별 예약 상태. 이름 → {next: ms, held: boolean} */
  setSchedules(map) { this.sched = map instanceof Map ? map : new Map(Object.entries(map ?? {})) }

  /** 방 하나만 갈아 끼운다 — 서버가 바뀐 방만 알려 준다 */
  setDecorRoom(key, items) {
    if (!key) return
    if (Array.isArray(items) && items.length) this.decor[key] = items
    else delete this.decor[key]
  }

  setDecorMode(on) {
    this.decorMode = !!on
    if (!this.decorMode) { this.dropDecor(); this.decorErase = false }
    this.decorHover = null
    this.cv.style.cursor = 'default'
  }

  setDecorErase(on) {
    this.decorErase = !!on
    if (this.decorErase) this.dropDecor()
  }

  /** 팔레트에서 가구를 집는다 */
  holdDecor(id) {
    if (!DECOR_BY_ID.has(id)) return
    this.dropDecor()
    this.decorErase = false
    this.decorHeld = id
  }

  /** 손에 든 걸 내려놓는다. 사무실에서 들어 올린 것이었다면 원래 자리로 되돌린다. */
  dropDecor() {
    if (this.decorLift) {
      const { key, item } = this.decorLift
      const list = (this.decor[key] ??= [])
      list.push(item)
      this.onDecor?.(key, list)
      this.decorLift = null
    }
    this.decorHeld = null
    this.decorGhost = null
  }

  /** 한 방의 가구를 다 치운다 */
  clearDecorIn(key) {
    if (!this.decor[key]?.length) return
    this.decor[key] = []
    this.onDecor?.(key, [])
  }

  /** 지금 화면에 방이 있는 열쇠들 — '전부 치우기' 가 쓴다 */
  decorKeys() {
    const keys = ['*', 'boss']
    for (const b of this.layout?.boxes ?? []) if (b.kind === 'staff') keys.push(b.room.key)
    return keys
  }

  /** 방 열쇠 → 그 방 왼쪽 위 월드 좌표. 없어진 방이면 null. */
  #anchor(key) {
    if (key === '*') return { x: 0, y: 0 }
    const b = this.layout?.boxes.find(x =>
      key === 'boss' ? x.kind === 'boss' : x.kind === 'staff' && x.room.key === key)
    return b ? { x: b.x, y: b.y } : null
  }

  /** 그 자리를 품은 방의 열쇠. 방 바깥이면 '*'. */
  #keyAt(x, y) {
    const b = this.layout?.boxes.find(b => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)
    if (!b) return '*'
    return b.kind === 'boss' ? 'boss' : b.room.key
  }

  /** 놓여 있는 가구를 월드 좌표로 펼친다. 그리는 순서대로 정렬해서 준다. */
  #placed() {
    const out = []
    for (const [key, items] of Object.entries(this.decor)) {
      if (!Array.isArray(items)) continue
      const a = this.#anchor(key)
      if (!a) continue                       // 사라진 방 — 설정은 남겨 두고 그리지만 않는다
      items.forEach((rec, i) => {
        const it = DECOR_BY_ID.get(rec?.id)
        if (it) out.push({ key, i, rec, it, x: a.x + rec.x, y: a.y + rec.y })
      })
    }
    // 양탄자를 먼저 깔고 그 위에 물건을 얹는다. 같은 층이면 아래쪽이 나중 — 위아래가 겹칠 때 자연스럽다
    out.sort((p, q) => p.it.layer === q.it.layer ? p.y - q.y : (p.it.layer === 'floor' ? -1 : 1))
    return out
  }

  #decorItem(g, it, x, y) { drawDecorItem(g, it, x, y, this.theme) }

  #decor(g, layer) {
    for (const d of this.#placed()) {
      if (d.it.layer !== layer) continue
      if (d.it.live) { this.liveQueue.push(d); continue }   // 시계는 어둠 위에 그린다
      this.#decorItem(g, d.it, d.x, d.y)
    }
    // 미리보기와 지우개 표시는 맨 위에 — 가려지면 어디에 놓이는지 안 보인다
    if (!this.decorMode || layer !== 'object') return

    if (this.decorErase && this.decorHover) {
      const d = this.decorHover
      g.strokeStyle = '#e0705c'; g.lineWidth = 1
      g.strokeRect(d.x + 0.5, d.y + 0.5, d.it.w * T - 1, d.it.h * T - 1)
    }
    const it = this.decorHeld && DECOR_BY_ID.get(this.decorHeld)
    if (!it || !this.decorGhost) return
    const { x, y } = this.decorGhost
    g.save(); g.globalAlpha = 0.7
    this.#decorItem(g, it, x, y)
    g.restore()
    g.strokeStyle = this.theme.hues[0]; g.lineWidth = 1
    g.setLineDash([2, 2])
    g.strokeRect(x + 0.5, y + 0.5, it.w * T - 1, it.h * T - 1)
    g.setLineDash([])
  }

  /** 그 자리에 있는 가구 중 가장 위엣것 */
  #decorAt(p) {
    const all = this.#placed()
    for (let k = all.length - 1; k >= 0; k--) {
      const d = all[k]
      if (p.x >= d.x && p.x < d.x + d.it.w * T && p.y >= d.y && p.y < d.y + d.it.h * T) return d
    }
    return null
  }

  /** 커서 한가운데에 오도록 타일 격자에 맞춘다 */
  #snap(p, it) {
    const r = v => Math.round(v / T) * T
    return { x: r(p.x - it.w * T / 2), y: r(p.y - it.h * T / 2) }
  }

  #decorDown(e) {
    if (!this.decorMode || e.button !== 0) return
    const p = this.#pt(e)
    if (this.decorErase) { e.preventDefault(); this.#eraseAt(p); return }
    if (this.decorHeld) return               // 놓는 건 pointerup 에서
    const found = this.#decorAt(p)
    if (!found) return
    // 이미 놓인 걸 들어 올려 그대로 끈다
    e.preventDefault()
    this.decor[found.key].splice(found.i, 1)
    this.onDecor?.(found.key, this.decor[found.key])
    this.decorLift = { key: found.key, item: found.rec }
    this.decorHeld = found.rec.id
    this.decorGhost = { x: found.x, y: found.y }
  }

  #decorMove(e) {
    if (!this.decorMode) return
    const it = this.decorHeld && DECOR_BY_ID.get(this.decorHeld)
    if (it) { this.decorGhost = this.#snap(this.#pt(e), it); return }
    this.decorHover = this.decorErase ? this.#decorAt(this.#pt(e)) : null
  }

  #decorUp(e) {
    if (!this.decorMode || e.button !== 0) return
    const it = this.decorHeld && DECOR_BY_ID.get(this.decorHeld)
    if (!it || !this.decorGhost) return
    const r = this.cv.getBoundingClientRect()
    const inside = e.clientX >= r.left && e.clientX <= r.right
                && e.clientY >= r.top && e.clientY <= r.bottom
    if (!inside) return                      // 사무실 밖에서 손을 떼면 아직 든 채로 둔다
    const { x, y } = this.decorGhost
    const key = this.#keyAt(x + it.w * T / 2, y + it.h * T / 2)
    const a = this.#anchor(key)
    if (!a) return
    const list = (this.decor[key] ??= [])
    if (list.length >= MAX_DECOR) return
    list.push({ id: it.id, x: Math.round(x - a.x), y: Math.round(y - a.y) })
    this.onDecor?.(key, list)
    // 팔레트에서 집어온 건 계속 들고 있는다 (의자 여러 개를 연달아 놓을 수 있게).
    // 사무실에서 들어 올린 건 옮겨 놨으니 손을 비운다.
    if (this.decorLift) { this.decorLift = null; this.decorHeld = null; this.decorGhost = null }
  }

  #eraseAt(p) {
    const f = this.#decorAt(p)
    if (!f) return
    this.decor[f.key].splice(f.i, 1)
    this.onDecor?.(f.key, this.decor[f.key])
    this.decorHover = null
  }

  // ── 입력 ──────────────────────────────────────────────

  #pt(e) {
    const r = this.cv.getBoundingClientRect()
    // CSS 로 줄여 그릴 수 있으니 실제 표시 크기 기준으로 환산한다
    const kx = this.cv.width / r.width / this.scale
    const ky = this.cv.height / r.height / this.scale
    const cam = this.layout?.cam ?? { x: 0, y: 0 }
    return { x: (e.clientX - r.left) * kx - cam.x, y: (e.clientY - r.top) * ky - cam.y }
  }
  #hit(e) {
    const p = this.#pt(e)
    // 손가락은 마우스보다 뭉툭하다. 터치 기기에서는 좌석 판정을 넓혀준다
    const m = TOUCH ? 10 : 0
    return this.seats.find(s =>
      p.x >= s.x - m && p.x <= s.x + s.w + m && p.y >= s.y - m && p.y <= s.y + s.h + m) ?? null
  }
  #onMove(e) {
    if (this.decorMode) {
      this.hover = null; this.hoverRoom = null
      this.cv.style.cursor = this.decorHeld ? 'grabbing' : this.decorErase ? 'crosshair' : 'grab'
      return
    }
    const p = this.#pt(e)
    const btn = this.buttons.some(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h)
    const hit = this.#hit(e)
    this.hover = hit?.name ?? null
    // 마우스가 올라간 방 — 그 방의 좌석 조절에만 '책상' 이라고 밝힌다.
    // 모든 방에 늘 써 두면 글자가 사무실을 덮는다
    const box = this.layout?.boxes.find(b => b.kind === 'staff'
      && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y - 10 && p.y <= b.y + b.h)
    this.hoverRoom = box?.room.key ?? null
    this.cv.style.cursor = (btn || hit) ? 'pointer' : 'default'
  }
}

/**
 * 예약 표식에 쓸 짧은 글. 6px 글씨라 몇 글자밖에 못 넣는다 —
 * 한 시간 안이면 남은 분, 오늘 안이면 시각, 그 뒤면 날짜.
 * 정확한 시각과 남은 시간을 같이 보는 건 기록창 머리글이 맡는다.
 */
export function schedLabel(next, now = Date.now()) {
  if (!Number.isFinite(next)) return '⏰'
  const left = next - now
  if (left <= 0) return '곧'
  if (left < 60 * 60 * 1000) return `${Math.max(1, Math.round(left / 60000))}분`
  const d = new Date(next)
  const today = new Date(now)
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return sameDay ? hhmm : `${d.getMonth() + 1}/${d.getDate()}`
}

/**
 * 폴더 경로 → 방 이름. 폴더명이 겹치면 상위 폴더까지 붙인다.
 * 구분자를 '/' 로만 자르면 윈도우 경로(C:\\Users\\...\\project)가 통째로 한 조각이 돼서
 * 방 이름이 전체 경로로 나온다. 두 구분자를 다 본다.
 */
function roomLabels(cwds) {
  const parts = p => p.split(/[/\\]/).filter(Boolean)
  const base = p => parts(p).pop() ?? p
  const seen = new Map()
  for (const p of cwds) seen.set(base(p), (seen.get(base(p)) ?? 0) + 1)
  return new Map(cwds.map(p => [p, seen.get(base(p)) > 1 ? parts(p).slice(-2).join('/') : base(p)]))
}

/** a 를 b 쪽으로 k(0~1) 만큼 섞는다 — 모니터 화면의 '조용히 켜짐' 을 만드는 데 쓴다 */
function mix(a, b, k) {
  const rgb = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }
  const [r1, g1, b1] = rgb(a), [r2, g2, b2] = rgb(b)
  const v = (x, y) => Math.round(x + (y - x) * k).toString(16).padStart(2, '0')
  return `#${v(r1, r2)}${v(g1, g2)}${v(b1, b2)}`
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16)
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map(v => Math.max(0, Math.min(255, v + amt)))
  return `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`
}
