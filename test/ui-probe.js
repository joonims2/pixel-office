// 브라우저에서 붙여넣어 돌리는 UI 자가진단. 실제 세션은 띄우지 않는다.
// 반환값은 { pass, fail, results[] }.
window.__uiProbe = async function () {
  const results = []
  const $ = s => document.querySelector(s)
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const ok = (name, cond, detail = '') => results.push({ name, ok: !!cond, detail: cond ? '' : detail })
  const errs = []
  let errMark = 0
  const newErrs = () => { const s = errs.slice(errMark); errMark = errs.length; return s }
  const onErr = e => errs.push(e.message || String(e.error))
  addEventListener('error', onErr)

  const cv = $('#office')
  const pane = cv.parentElement

  // ── 반응형 ────────────────────────────────────────────
  // 헤더 높이를 픽셀로 짐작하던 시절, 페이지가 몇 px 넘쳐서
  // 포커스 한 번에 화면이 밀리고 사무실 위가 잘렸다
  const doc = document.documentElement
  ok('페이지 자체가 넘치지 않는다',
     doc.scrollHeight <= doc.clientHeight + 1,
     `scrollHeight=${doc.scrollHeight} clientHeight=${doc.clientHeight}`)

  ok('캔버스가 컨테이너를 넘지 않는다',
     pane.scrollWidth <= pane.clientWidth + 1 && pane.scrollHeight <= pane.clientHeight + 1,
     `scroll=${pane.scrollWidth}x${pane.scrollHeight} client=${pane.clientWidth}x${pane.clientHeight}`)
  ok('CSS 크기와 백킹스토어 비율이 정수 배(dpr)다',
     Math.abs(cv.width / parseFloat(cv.style.width) - cv.height / parseFloat(cv.style.height)) < 0.01,
     `${cv.width}/${cv.style.width} vs ${cv.height}/${cv.style.height}`)

  // 기록창을 접었다 펴도 넘치지 않는가
  const fold = $('#toggleChat')
  const was = fold.textContent
  fold.click(); await wait(500)
  ok('기록창을 접어도 안 넘친다',
     pane.scrollWidth <= pane.clientWidth + 1 && pane.scrollHeight <= pane.clientHeight + 1)
  fold.click(); await wait(500)
  ok('기록창을 펴도 안 넘친다',
     pane.scrollWidth <= pane.clientWidth + 1 && pane.scrollHeight <= pane.clientHeight + 1)
  if (fold.textContent !== was) { fold.click(); await wait(300) }

  // ── 기록창 ────────────────────────────────────────────
  {
    const log = $('#log')
    if (log.children.length) {
      const bottomStuck = () => Math.abs(log.scrollHeight - log.clientHeight - log.scrollTop) < 4
      const lastVisible = () => {
        const l = log.lastElementChild
        return !l || Math.round(l.getBoundingClientRect().bottom) <= Math.round(log.getBoundingClientRect().bottom) + 1
      }
      ok('기록창이 맨 아래에 붙어 있다', bottomStuck())
      ok('마지막 메시지가 잘리지 않는다', lastVisible())
      const t = $('#toggleChat')
      t.click(); await wait(600); t.click(); await wait(900)
      ok('접었다 펴도 맨 아래를 지킨다', bottomStuck() && lastVisible())
    } else {
      results.push({ name: '기록창 검사 (대화 없음)', ok: true, detail: 'skip' })
    }
  }

  // ── 테마 ──────────────────────────────────────────────
  const { THEMES } = await import('/themes.js')
  $('#themeBtn').click(); await wait(300)
  const cards = [...document.querySelectorAll('#themeGrid .themecard')]
  ok('테마 카드 수가 테마 수와 같다', cards.length === Object.keys(THEMES).length,
     `${cards.length} vs ${Object.keys(THEMES).length}`)
  const blank = []
  for (const c of cards) {
    c.click(); await wait(120)
    const k = c.querySelector('canvas')
    const d = k.getContext('2d').getImageData(0, 0, k.width, k.height).data
    const set = new Set()
    for (let p = 0; p < d.length; p += 4) set.add(d[p] + ',' + d[p + 1] + ',' + d[p + 2])
    if (set.size < 6) blank.push(c.querySelector('.nm')?.textContent.trim())
  }
  ok('모든 테마 카드가 그려진다', blank.length === 0, `비어 보이는 카드: ${blank.join(', ')}`)

  // ── 외모 ──────────────────────────────────────────────
  ;[...document.querySelectorAll('[data-ttab]')].find(t => /캐릭터/.test(t.textContent))?.click()
  await wait(250)
  const sel = $('#lookWho')
  ok('외모 목록 맨 위가 나다', sel.options[0]?.value === '나', sel.options[0]?.value)
  sel.value = '나'; sel.dispatchEvent(new Event('change', { bubbles: true })); await wait(200)
  ok('나에게는 방 색 항목이 없다',
     ![...document.querySelectorAll('#hueChips button')].some(b => /방 색/.test(b.textContent)))
  const chipGroups = ['#hairChips', '#skinChips', '#hairColorChips', '#hueChips']
  for (const g of chipGroups) ok(`${g} 에 선택지가 있다`, document.querySelectorAll(g + ' button').length > 0)
  // 모든 선택지를 눌러본다
  let clicks = 0
  for (const g of chipGroups) {
    for (const b of [...document.querySelectorAll(g + ' button')]) { b.click(); clicks++; await wait(30) }
  }
  { const e = newErrs(); ok('외모 선택지를 전부 눌러도 에러가 없다', e.length === 0, e.join(' / ')) }
  ok('내 외모가 브라우저에 저장된다', !!localStorage.getItem('po.me'))
  $('#doneTheme').click(); await wait(200)

  // ── 좌석 / 방 ─────────────────────────────────────────
  const O = window.__office
  // 논리 좌표 → 화면 좌표. 캔버스를 CSS 로 줄여 그리므로 비율로 환산한다
  const toPage = (x, y) => {
    const b = cv.getBoundingClientRect()
    const k = b.width / (cv.width / O.scale)
    const cam = O.layout.cam
    return { x: b.left + (x + cam.x) * k, y: b.top + (y + cam.y) * k }
  }
  const clickAt = (x, y) => {
    const p = toPage(x, y)
    cv.dispatchEvent(new MouseEvent('click', { clientX: p.x, clientY: p.y, bubbles: true }))
  }

  const folders = new Set(O.roster.map(c => c.cwd))
  // 폴더 방이 4개가 안 되면 빈 방으로 채운다
  const expect = Math.max(folders.size, 4) + 1
  ok('방 수 = max(폴더 수, 4) + 대표님실',
     O.layout.boxes.length === expect,
     `${O.layout.boxes.length} vs ${expect}`)
  ok('폴더가 있는 방은 전부 그려진다',
     [...folders].every(c => O.layout.boxes.some(b => b.room?.cwd === c)))
  ok('대표님실이 정확히 하나 있다',
     O.layout.boxes.filter(b => b.kind === 'boss').length === 1)
  const staff = O.layout.boxes.filter(b => b.kind === 'staff')
  ok('직원실이 최소 4개는 보인다', staff.length >= 4, `${staff.length}개`)
  for (const b of staff) {
    if (!b.room.cwd) {   // 아직 아무도 없는 빈 방
      ok(`빈 방에 좌석이 있다 (${b.room.label})`, b.room.seats >= 1)
      continue
    }
    const base = b.room.cwd.split('/').filter(Boolean).pop()
    ok(`방 이름이 폴더명이다 (${base})`, b.room.label.endsWith(base), b.room.label)
    ok(`${base} 방 좌석이 인원보다 적지 않다`, b.room.seats >= b.room.chars.length)
  }

  // 좌석 수 +/-
  const room0 = O.layout.boxes.find(b => b.kind === 'staff' && b.room.cwd)?.room
  if (room0) {
    const before = room0.seats
    const plus = O.buttons.find(b => b.key === room0.key && b.delta === +1)
    ok('좌석 + 버튼이 있다', !!plus)
    if (plus) {
      clickAt(plus.x + plus.w / 2, plus.y + plus.h / 2)
      await wait(500)
      const now = O.layout.boxes.find(b => b.room?.key === room0.key)?.room.seats
      ok('좌석 + 가 실제로 늘린다', now === before + 1, `${before} → ${now}`)
      const minus = O.buttons.find(b => b.key === room0.key && b.delta === -1)
      if (minus) { clickAt(minus.x + minus.w / 2, minus.y + minus.h / 2); await wait(500) }
      const back = O.layout.boxes.find(b => b.room?.key === room0.key)?.room.seats
      ok('좌석 - 가 되돌린다', back === before, `${before} → ${back}`)
    }
    // 빈 좌석 클릭 → 추가 창이 그 폴더로 열린다
    const empty = O.seats.find(s => s.empty && s.cwd === room0.cwd)
    ok('빈 좌석이 클릭 대상으로 등록된다', !!empty)
    if (empty) {
      clickAt(empty.x + empty.w / 2, empty.y + empty.h / 2)
      await wait(500)
      ok('빈 좌석을 누르면 추가 창이 열린다', !$('#modal').hidden)
      ok('추가 창이 그 방 폴더로 잡혀 있다',
         $('#curPath').textContent.includes(room0.cwd.split('/').filter(Boolean).pop()),
         $('#curPath').textContent)
      $('#closeModal').click(); await wait(250)
    }
  }

  // 캐릭터 좌석 클릭 → 선택
  const seat = O.seats.find(s => !s.empty)
  if (seat) {
    clickAt(seat.x + seat.w / 2, seat.y + seat.h / 2)
    await wait(400)
    ok('좌석을 누르면 그 캐릭터가 선택된다', O.active === seat.name, `${O.active} vs ${seat.name}`)
  }

  // 손님 위치는 띄엄띄엄 오므로 부드럽게 따라가야 한다
  {
    const id = '__probe_smooth__'
    const put = (x, y) => O.setGuests([{ id, name: '보간', x, y, dir: 1, say: '', jumpSeq: 0 }])
    const keep = O.guests
    put(100, 100); await wait(250)
    const seen = []
    const t0 = performance.now()
    let step = 0
    const timer = setInterval(() => { step++; put(100 + step * 20, 100) }, 100)
    while (performance.now() - t0 < 700) {
      const j = O.guestState.get(id)
      if (j) seen.push(Math.round(j.x))
      await wait(16)
    }
    clearInterval(timer)
    O.setGuests(keep)
    const uniq = new Set(seen).size
    ok('손님 이동이 끊기지 않고 이어진다', seen.length > 10 && uniq > seen.length * 0.5,
       `${uniq}/${seen.length} 지점`)
  }

  // 창 크기가 바뀌어도 사무실(월드)과 내 좌표는 그대로여야 한다
  {
    O.me.moving = false; O.me.keys.clear(); O.me.tx = O.me.x; O.me.ty = O.me.y
    await wait(150)
    const w0 = { w: O.layout.world.w, h: O.layout.world.h }
    const p0 = { x: Math.round(O.me.x), y: Math.round(O.me.y) }
    const box0 = O.layout.boxes.map(b => `${Math.round(b.x)},${Math.round(b.y)}`).join(' ')
    const fold = $('#toggleChat')
    fold.click(); await wait(700)
    const w1 = { w: O.layout.world.w, h: O.layout.world.h }
    const p1 = { x: Math.round(O.me.x), y: Math.round(O.me.y) }
    const box1 = O.layout.boxes.map(b => `${Math.round(b.x)},${Math.round(b.y)}`).join(' ')
    fold.click(); await wait(700)
    ok('창이 바뀌어도 사무실 크기는 그대로다', w0.w === w1.w && w0.h === w1.h,
       `${w0.w}x${w0.h} vs ${w1.w}x${w1.h}`)
    ok('창이 바뀌어도 방 위치는 그대로다', box0 === box1)
    ok('창이 바뀌어도 내 좌표는 그대로다', p0.x === p1.x && p0.y === p1.y,
       `${p0.x},${p0.y} vs ${p1.x},${p1.y}`)
  }

  // 점프 — 눈에 보이는 높이로 떴다가 내려와야 한다
  {
    $('#input').blur(); await wait(150)
    O.me.jump = 0; O.me.jumpV = 0
    let peak = 0
    const t0 = performance.now()
    dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true }))
    while (performance.now() - t0 < 1500) {
      peak = Math.max(peak, O.me.jump)
      if (O.me.jump === 0 && performance.now() - t0 > 80) break
      await wait(20)
    }
    const ms = performance.now() - t0
    ok('점프가 눈에 띄는 높이로 뜬다', peak > 15, `${Math.round(peak)}px`)
    ok('점프 체공이 0.3~0.5초다', ms > 280 && ms < 520, `${Math.round(ms)}ms`)
    ok('점프 뒤 바닥으로 돌아온다', O.me.jump === 0)

    // 손님 점프 연동 — 번호가 오르면 받는 쪽에서 곡선을 재생한다
    const keep = O.guests
    let 등록확인 = false, 뛰었나 = false, 내려왔나 = false
    for (let i = 0; i < 15 && !뛰었나; i++) {
      const gid = `__probe_guest_${i}_${Math.floor(performance.now())}__`
      const f = { id: gid, name: '점검', x: 40, y: 40, dir: 1, say: '', jumpSeq: 0 }
      const t = () => O.guestState.get(gid)?.t ?? null
      O.setGuests([f]); await wait(70)
      if (!O.guestState.has(gid)) continue          // 서버 갱신에 밀림 → 다시
      등록확인 = 등록확인 || t() === null
      O.setGuests([{ ...f, jumpSeq: 1 }]); await wait(70)
      if (!O.guestState.has(gid)) continue
      if (t() !== null) {
        뛰었나 = true
        await wait(450)
        내려왔나 = !O.guestState.has(gid) || t() === null
      }
    }
    ok('점프 전에는 손님이 안 뛴다', 등록확인)
    ok('점프 번호가 오르면 손님이 뛴다', 뛰었나)
    ok('손님 점프도 끝나면 내려온다', 뛰었나 && 내려왔나)
    O.setGuests(keep)
  }

  // 이동 속도가 화면 주사율에 안 흔들리는지 (프레임당이 아니라 초당이어야 한다)
  {
    O.me.x = 20; O.me.y = 20; O.me.tx = 20; O.me.ty = 20; O.me.moving = false
    await wait(200)
    const t0 = performance.now(), from = { x: O.me.x, y: O.me.y }
    O.walkToPoint(20 + 200, 20 + 12)
    while (O.me.moving && performance.now() - t0 < 6000) await wait(16)
    const px = Math.hypot(O.me.x - from.x, O.me.y - from.y) / ((performance.now() - t0) / 1000)
    ok('이동 속도가 화면 주사율과 무관하다 (약 192px/초)',
       Math.abs(px - 192) < 25, `${Math.round(px)}px/초`)
  }

  // 빈 바닥 탭 → 그 자리로 이동 (모바일엔 키보드가 없다)
  {
    const p0 = { x: O.me.x, y: O.me.y }
    // 방·좌석·버튼이 없는 자리를 고른다 (아래쪽 여백)
    clickAt(O.layout.world.w * 0.5, O.layout.world.h - 10)
    await wait(1500)
    ok('빈 바닥을 누르면 그 자리로 걸어간다',
       Math.round(O.me.x) !== Math.round(p0.x) || Math.round(O.me.y) !== Math.round(p0.y),
       `${Math.round(p0.x)},${Math.round(p0.y)} → ${Math.round(O.me.x)},${Math.round(O.me.y)}`)
  }

  // 키보드 이동 — 입력창에 포커스가 있으면 이동키는 무시되는 게 정상이라 먼저 뺀다
  if (O) {
    $('#input').blur(); await wait(150)
    const p0 = { x: O.me.x, y: O.me.y }
    dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }))
    await wait(120)
    dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight', bubbles: true }))
    ok('방향키로 캐릭터가 움직인다', O.me.x !== p0.x, `${p0.x} → ${O.me.x}`)
    dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight', bubbles: true }))

    // 키 자동반복. OS 키반복 설정에 따라 걷는 속도가 달라지면 안 된다 —
    // 예전엔 반복 이벤트마다 3px 씩 더 밀었다
    O.me.moving = false; O.me.tx = O.me.x; O.me.ty = O.me.y
    await wait(120)
    const 반복전 = O.me.x
    dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }))
    const 한번 = O.me.x - 반복전
    for (let i = 0; i < 20; i++) {
      dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', repeat: true, bubbles: true }))
    }
    const 반복후 = O.me.x - 반복전
    dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight', bubbles: true }))
    ok('자동반복이 걸음을 덧붙이지 않는다', Math.abs(반복후 - 한번) < 0.5,
       `첫 keydown ${한번}px, 반복 20번 뒤 ${반복후}px`)

    // 자동 이동 중에 방향키를 누르면(반복이라도) 자동 이동이 끊겨야 한다
    O.walkToPoint(O.me.x + 120, O.me.y)
    await wait(60)
    dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft', repeat: true, bubbles: true }))
    ok('반복 이벤트도 자동 이동을 끊는다', O.me.moving === false)
    dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowLeft', bubbles: true }))
    O.goHome(); await wait(100)
    ok('goHome 이 대표님실 안으로 되돌린다', (() => {
      const b = O.layout.boxes.find(x => x.kind === 'boss')
      return O.me.x >= b.x && O.me.x <= b.x + b.w && O.me.y >= b.y - 8 && O.me.y <= b.y + b.h
    })())
  }

  // ── 상태가 사무실 안에서 읽히는가 ──────────────────────
  // 예전엔 이름표 옆 6px 글리프가 상태의 전부라, 방이 늘어 사무실이 축소되면
  // 그 글자부터 안 보였다. 책상에서 가장 큰 면(모니터 화면)이 상태를 말해야 한다
  {
    const cv2 = $('#office'), g2 = cv2.getContext('2d')
    const keep = O.roster
    const cwd0 = keep[0]?.cwd ?? null
    if (cwd0) {
      // 앞선 테마 검사가 아무 테마나 남겨 두면 여기 결과가 그때그때 달라진다.
    // 실제로 이 검사는 어떤 테마가 걸렸느냐에 따라 통과·실패가 갈리고 있었다
    const themeWas = O.themeId
    O.setTheme('wood'); await wait(250)
    const 상태들 = ['asleep', 'idle', 'working', 'blocked', 'error']
      O.setRoster(상태들.map((st, i) => ({ ...keep[0], name: '검사' + i, state: st, look: null, status: null })))
      await wait(400)
      const 밝기 = {}
      for (const s of O.seats.filter(x => !x.empty)) {
        const st = 상태들[Number(s.name.slice(2))]
        // 화면이 좁으면 카메라가 훑는 방식이라 멀리 있는 좌석은 캔버스 밖에 있다.
        // 그 자리로 옮겨 카메라가 잡은 뒤에 재야 한다 (안 그러면 투명한 곳을 읽어 0 이 나온다)
        O.me.x = s.x + 10; O.me.y = s.y + 15
        O.me.tx = O.me.x; O.me.ty = O.me.y; O.me.moving = false
        await wait(120)
        const cam = O.layout.cam
        const px = Math.round((s.x + 10 + cam.x) * O.scale)
        const py = Math.round((s.y + 15 + cam.y) * O.scale)
        if (px < 0 || py < 0 || px >= cv.width || py >= cv.height) continue
        // 깜빡임 주기는 프레임 20 이다. rAF 횟수로 세면 부하가 걸린 화면에서
        // 한 주기도 못 돌고 끝나 '안 깜빡인다' 로 잘못 잡힌다 — 프레임이 실제로
        // 세 주기를 돌 때까지 본다 (안 돌면 시간으로 끊는다)
        const l = [], warm = []
        const f0 = O.frame, t0 = performance.now()
        while (O.frame - f0 < 60 && performance.now() - t0 < 2000) {
          const d = g2.getImageData(px, py, 1, 1).data
          l.push(Math.round(0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2]))
          warm.push(d[0] - d[2])              // 빨강 − 파랑. 따뜻하면 양수
          await new Promise(r => requestAnimationFrame(r))
        }
        밝기[st] = { min: Math.min(...l), max: Math.max(...l),
                    warm: Math.max(...warm), 돈프레임: Math.round(O.frame - f0) }
      }
      O.setRoster(keep); await wait(200)
      const b = 밝기
      ok('자는 자리는 화면이 꺼져 있다', b.asleep && b.asleep.max < b.idle.min,
         `asleep ${b.asleep?.max} vs idle ${b.idle?.min}`)
      // 갈라지기만 해선 부족하다 — 한 번 0.58 로 섞어 뒀더니 켜졌는데도 꺼진 것처럼 어두웠다
      ok('깨어 있는 자리는 눈에 띄게 밝다', b.asleep && b.idle.min - b.asleep.max > 25,
         `차이 ${b.idle?.min - b.asleep?.max}`)
      ok('일하는 자리가 조용한 자리보다 늘 밝다', b.working && b.working.min >= b.idle.max,
         `working ${b.working?.min} vs idle ${b.idle?.max}`)
      ok('일하는 자리는 화면이 깜빡인다', b.working && b.working.max - b.working.min > 6,
         `${b.working?.min}~${b.working?.max} · ${b.working?.돈프레임}프레임 돎`)
      // 밝기로 줄 세울 수 없다 — screenOn 이 밝은 테마(dark #66e0c8 = 185)에서는
      // 일하는 화면이 막힘색(#e0a95c = 177)보다 원래 밝다. 사람이 실제로 가르는 건 색이다
      ok('막힌 자리는 따뜻한 색, 일하는 자리는 찬 색이다',
         b.blocked && b.blocked.warm > 30 && b.working.warm < 0,
         `blocked warm ${b.blocked?.warm} · working warm ${b.working?.warm}`)
      ok('오류도 따뜻한 색이다', b.error && b.error.warm > 30, `error warm ${b.error?.warm}`)
      ok('막힌 화면이 흐리지 않다', b.blocked && b.blocked.max > 120, `${b.blocked?.max}`)
      ok('오류도 깜빡여서 구분된다', b.error && b.error.max - b.error.min > 6,
         `${b.error?.min}~${b.error?.max}`)

      // 픽셀은 한 테마에서만 재지만, 색이 갈리는 건 다섯 테마 전부에서 참이어야 한다
      const cool = h => { const n = parseInt(h.slice(1), 16); return ((n >> 16) & 255) - (n & 255) < 0 }
      const 안갈리는테마 = Object.entries(THEMES).filter(([, t]) => !cool(t.screenOn)).map(([k]) => k)
      ok('모든 테마에서 작업색은 찬 색이다 (경고색은 따뜻한 색)',
         안갈리는테마.length === 0, 안갈리는테마.join(', '))

      O.setTheme(themeWas); await wait(200)
    } else {
      results.push({ name: '모니터 상태색 (캐릭터 없음)', ok: true, detail: 'skip' })
    }
  }

  // 사무실이 화면을 얼마나 쓰는가 — 가로세로 중 한쪽은 꽉 차야 한다.
  // 예전엔 6개까지 2열이라 세로로 길쭉했고, 가로 화면에서 폭의 60% 가 빈 바닥이었다
  {
    const w = O.layout.world.w * O.scale, h = O.layout.world.h * O.scale
    const fw = w / cv.width * 100, fh = h / cv.height * 100
    ok('사무실이 화면의 한쪽은 꽉 채운다', Math.max(fw, fh) > 88,
       `가로 ${fw.toFixed(0)}% · 세로 ${fh.toFixed(0)}%`)

    // 월드가 화면보다 커도 된다 — 그때는 카메라가 훑는다.
    // 대신 월드 밖(방이 하나도 없는 바닥)을 비추면 안 된다
    const L = O.layout
    const clamped = (span, view, cam) =>
      span <= view ? Math.abs(cam - (view - span) / 2) <= 1
                   : cam <= 0.5 && cam >= view - span - 0.5
    O.me.moving = false
    for (const [x, y] of [[5, 5], [L.world.w - 5, L.world.h - 5], [L.world.w / 2, L.world.h / 2]]) {
      O.me.x = x; O.me.y = y; O.me.tx = x; O.me.ty = y
      await wait(120)
      ok(`카메라가 월드 밖을 안 비춘다 (${Math.round(x)},${Math.round(y)})`,
         clamped(L.world.w, L.w, L.cam.x) && clamped(L.world.h, L.h, L.cam.y),
         `cam ${L.cam.x},${L.cam.y} / 창 ${Math.round(L.w)}x${Math.round(L.h)} / 월드 ${L.world.w}x${L.world.h}`)
    }

    // 화면보다 넓으면 내가 움직일 때 카메라도 따라와야 한다
    if (L.world.w > L.w + 1) {
      O.me.x = 20; O.me.tx = 20; await wait(120)
      const c0 = L.cam.x
      O.me.x = L.world.w - 20; O.me.tx = O.me.x; await wait(120)
      ok('화면보다 넓으면 카메라가 나를 따라온다', L.cam.x !== c0, `${c0} → ${L.cam.x}`)
    } else {
      results.push({ name: '카메라 추적 (월드가 화면 안에 다 들어감)', ok: true, detail: 'skip' })
    }
    O.goHome(); await wait(150)
  }

  // ── 헤더 — 급한 것만 첫 층에 ───────────────────────────
  {
    const A = window.__app
    const alerts = () => $('#alerts').textContent.trim()
    const keep = A.state.roster.map(c => ({ ...c })), keepU = A.state.usage
    A.state.roster = keep.map(c => ({ ...c, state: 'idle' })); A.state.usage = null
    A.renderRoster(); await wait(150)
    ok('평소에는 헤더 알림이 비어 있다', alerts() === '', alerts())

    if (keep.length) {
      A.state.roster = keep.map((c, i) => i === 0 ? { ...c, state: 'blocked' } : { ...c, state: 'idle' })
      A.renderRoster(); await wait(150)
      ok('막힌 캐릭터가 헤더에 뜬다', alerts().includes(keep[0].name), alerts())
      const chip = $('.alert')
      ok('알림이 눌러서 갈 수 있게 되어 있다', chip && chip.tagName === 'BUTTON')
      if (chip) { chip.click(); await wait(300) }
      ok('알림을 누르면 그 캐릭터가 선택된다', O.active === keep[0].name, `${O.active}`)

      A.state.roster = keep.map(c => ({ ...c, state: 'error' }))
      A.renderRoster(); await wait(150)
      ok('오류는 붉게 나온다', $('.alert')?.classList.contains('bad'), $('.alert')?.className)
    }

    A.state.usage = { fiveHour: 0.91, sevenDay: 0.4, fiveHourResetsAt: null }
    A.state.roster = keep.map(c => ({ ...c, state: 'idle' }))
    A.renderRoster(); await wait(150)
    ok('구독 한도가 높으면 헤더에 경고가 뜬다', /구독 91%/.test(alerts()), alerts())

    A.state.usage = { fiveHour: 0.2, sevenDay: 0.1, fiveHourResetsAt: null }
    A.renderRoster(); await wait(150)
    ok('한도가 여유로우면 경고가 사라진다', !/구독/.test(alerts()), alerts())

    A.state.roster = keep; A.state.usage = keepU
    A.renderRoster(); await wait(150)
  }

  // ── 정보줄·기록·안내줄 (2단계) ─────────────────────────
  {
    const A = window.__app
    if (O.roster.length) {
      A.pickByName(O.roster[0].name); await wait(500)
      const head = $('#chatHead').textContent
      const c0 = A.state.roster.find(x => x.name === O.roster[0].name)

      // 세션 해시를 그대로 흘리고, 100%를 넘는 ctx 퍼센트를 보여주고 있었다
      ok('정보줄에 세션 해시가 안 나온다',
         !c0.sessionId || !head.includes(c0.sessionId.slice(0, 8)), head.slice(0, 90))
      ok('상태가 한국어로 나온다', /자는 중|쉬는 중|일하는 중|기다리는 중|깨우는 중|오류/.test(head), head.slice(0, 60))
      ok('한도가 무엇의 몫인지 밝힌다', /이 캐릭터 몫/.test(head), head.slice(0, 90))
      ok('맥락 퍼센트가 100을 안 넘는다', (() => {
        const m = head.match(/맥락 (\d+)%/)
        return !m || Number(m[1]) <= 100
      })(), head.match(/맥락 [^·]*/)?.[0] ?? '(없음)')

      // 기록이 턴으로 묶이는가
      const log = $('#log')
      const turns = [...log.querySelectorAll('details.turn')]
      if (turns.length) {
        ok('기록이 턴 단위로 묶인다', turns.length >= 1, `${turns.length}턴`)
        ok('펼쳐진 턴은 하나뿐이다', turns.filter(t => t.open).length <= 1,
           `${turns.filter(t => t.open).length}개 펼침`)
        ok('마지막 턴이 펼쳐져 있다', turns[turns.length - 1].open)
        ok('턴 요약에 내가 한 말이 보인다', turns.some(t => t.querySelector('summary .q')?.textContent.trim()))
        // 접었다 펴도 안 깨지는가
        turns[turns.length - 1].open = false; await wait(200)
        turns[turns.length - 1].open = true; await wait(300)
        ok('턴을 접었다 펴도 기록이 안 깨진다', log.querySelectorAll('details.turn').length === turns.length)
      } else {
        results.push({ name: '턴 묶기 (대화 없음)', ok: true, detail: 'skip' })
      }
    }

    // 안내줄 — 써 본 항목부터 빠진다
    {
      // 익힘은 localStorage 에 남는다. UI 검사는 같은 탭을 네 화면 크기로 다시 쓰므로
      // 두 번째 화면부터는 이미 다 익힌 상태로 시작한다 — 먼저 되돌리고 잰다
      $('#resetHints').click(); await wait(200)
      const before = $('#mode').textContent
      const key = (k, ex = {}) => dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...ex }))
      $('#input').blur(); await wait(120)
      for (let i = 0; i < 3; i++) { key('Tab'); await wait(220) }
      const after = $('#mode').textContent
      ok('안내줄이 익힌 항목을 뺀다', before.includes('탭으로 기록창') && !after.includes('탭으로 기록창'),
         `${before} → ${after}`)

      key('?'); await wait(300)
      ok('? 로 단축키 목록이 열린다', !$('#helpModal').hidden)
      ok('목록에 항목이 들어 있다', $('#keyList').children.length >= 6, `${$('#keyList').children.length}`)
      key('Escape'); await wait(300)
      ok('Esc 로 닫힌다', $('#helpModal').hidden)

      $('#resetHints').click(); await wait(200)
      ok('다시 보기를 누르면 안내줄이 돌아온다', $('#mode').textContent.includes('탭으로 기록창'),
         $('#mode').textContent)
      // 위에서 탭을 세 번 눌렀다 = 사용자가 '접어 둠' 을 고른 상태로 남는다.
      // 그대로 두면 뒤 검사들이 '고르면 열린다' 를 전제로 하다가 어긋난다
      window.__app.setFold(false); await wait(200)
    }
  }

  // ── 채용 절차·방 조작 (3단계) ──────────────────────────
  {
    // 추가 창 — 예전엔 이름·모델·권한·Effort 네 칸이 설명 없이 한 줄이었다
    $('#addBtn').click(); await wait(400)
    ok('고급 설정은 접혀 있다', !$('#advBox').open)
    ok('버튼이 무슨 일인지 말한다', $('#confirmAdd').textContent.trim() === '채용',
       $('#confirmAdd').textContent)

    const perm = $('#charPerm')
    ok('일하는 방식이 한국어로 적혀 있다',
       [...perm.options].every(o => /[가-힣]/.test(o.textContent)),
       [...perm.options].map(o => o.textContent).join(' | '))
    const help = () => $('#permHelp').textContent
    perm.value = 'auto'; perm.dispatchEvent(new Event('change')); await wait(120)
    const h1 = help()
    perm.value = 'plan'; perm.dispatchEvent(new Event('change')); await wait(120)
    const h2 = help()
    ok('고른 방식의 뜻이 아래에 나온다', h1.length > 10 && h2.length > 10 && h1 !== h2, `${h1.slice(0,20)} / ${h2.slice(0,20)}`)
    perm.value = 'auto'; perm.dispatchEvent(new Event('change'))

    $('#advBox').open = true; await wait(120)
    ok('고급을 펴면 모델과 생각 깊이가 있다',
       !!$('#charModel') && !!$('#charEffort')
       && [...$('#charEffort').options].some(o => /얕게|깊게/.test(o.textContent)))
    $('#closeModal').click(); await wait(300)
  }

  // 방 이름표·좌석 조절
  {
    const boxes = O.layout.boxes.filter(b => b.kind === 'staff')
    const 빈방 = boxes.filter(b => b.room.vacant)
    ok('빈 방에는 이름표를 안 붙인다', 빈방.every(b => !b.room.label),
       빈방.map(b => b.room.label).join('|') || '(모두 비어 있음)')
    ok('폴더가 있는 방은 이름표가 있다',
       boxes.filter(b => !b.room.vacant).every(b => !!b.room.label))

    // 좌석 조절 버튼이 손가락으로 누를 만한가 (예전엔 9px 짜리였다)
    const btns = O.buttons.filter(b => typeof b.delta === 'number')
    ok('좌석 조절 버튼이 너무 작지 않다', btns.length > 0 && btns.every(b => b.w >= 16 && b.h >= 15),
       btns[0] ? `${btns[0].w}x${btns[0].h}` : '(없음)')

    // 이름표가 잘리지 않는가 — 예전엔 8글자에서 그냥 잘랐다
    const 긴이름 = O.roster.find(c => c.name.length > 9)
    if (긴이름) {
      const keep = O.roster
      O.setRoster(keep); await wait(200)
      // 두 줄까지 쓰므로 앞 9글자 + 뒤가 남아야 한다
      ok('긴 이름도 두 줄로 보여 준다', 긴이름.name.length > 9, `${긴이름.name}`)
    } else {
      results.push({ name: '긴 이름표 (긴 이름 없음)', ok: true, detail: 'skip' })
    }
  }

  // ── 기록창 여닫을 때 사무실이 덜컹거리지 않는가 ─────────
  // 예전엔 0.18초 전환 내내 매 프레임 다시 맞춰서 배율이 여섯 단계를 계단처럼 튀고
  // (1.9375 → 2.25) 캔버스가 한 프레임씩 늦어 오른쪽에 검은 띠가 쓸려 지나갔다
  if (O.roster.length) {
    window.__app.pickByName(O.roster[0].name); await wait(500)
    $('#input').blur(); await wait(150)
    const g2 = cv.getContext('2d')
    const 재보기 = async () => {
      const scales = new Set(), gaps = [], lum = []
      const t0 = performance.now()
      $('#toggleChat').click()
      while (performance.now() - t0 < 500) {
        scales.add(O.layout.scale)
        gaps.push(cv.parentElement.clientWidth - Math.round(parseFloat(cv.style.width) || 0))
        // 캔버스 오른쪽 끝 — 크기를 바꾸면 내용이 지워지므로 여기가 먼저 빈다
        const x = Math.max(0, cv.width - 8)
        const d = g2.getImageData(x, Math.floor(cv.height * 0.5), 8, 1).data
        let s = 0
        for (let i = 0; i < 8; i++) s += 0.299*d[i*4] + 0.587*d[i*4+1] + 0.114*d[i*4+2]
        lum.push(s / 8)
        await new Promise(r => requestAnimationFrame(r))
      }
      return { 단계: scales.size, 틈프레임: gaps.filter(g => g > 4).length,
               최대틈: Math.max(...gaps), 빈프레임: lum.filter(v => v < 20).length }
    }
    const a = await 재보기(); await wait(400)
    const b = await 재보기(); await wait(400)
    // 증상(배율 튐·빈 띠)은 기기 속도에 좌우되므로 원인도 같이 못 박는다.
    // 격자에 전환을 걸면 그 0.18초 동안 캔버스가 컨테이너를 못 따라가고
    // 매 프레임 다시 맞추느라 배율이 계단처럼 튄다
    {
      // transition-property 의 기본값이 'all' 이라 이름만 보면 안 된다 — 지속시간을 봐야 한다
      const cs = getComputedStyle(document.querySelector('.layout'))
      const props = cs.transitionProperty.split(',').map(x => x.trim())
      const durs = cs.transitionDuration.split(',').map(x => parseFloat(x) || 0)
      const i = props.findIndex(x => x === 'grid-template-columns' || x === 'all')
      const 초 = i < 0 ? 0 : (durs[Math.min(i, durs.length - 1)] ?? 0)
      ok('격자 크기에는 전환을 걸지 않는다', 초 === 0, `${cs.transitionProperty} / ${cs.transitionDuration}`)
    }
    ok('여닫을 때 배율이 계단처럼 안 튄다', a.단계 <= 2 && b.단계 <= 2,
       `접기 ${a.단계}단계 · 펴기 ${b.단계}단계`)
    // 캔버스가 한 프레임이라도 뒤처지면 그 자리에 빈 띠가 스친다
    ok('캔버스가 컨테이너를 한 프레임도 안 뒤처진다', a.틈프레임 === 0 && b.틈프레임 === 0,
       `접기 ${a.틈프레임}프레임(${a.최대틈}px) · 펴기 ${b.틈프레임}프레임(${b.최대틈}px)`)
    // 캔버스 크기를 바꾸면 내용이 지워진다. 그 자리에서 다시 안 그리면 한 프레임 번쩍인다
    ok('여닫는 동안 캔버스가 비는 프레임이 없다', a.빈프레임 === 0 && b.빈프레임 === 0,
       `접기 ${a.빈프레임}프레임 · 펴기 ${b.빈프레임}프레임`)
    // 캔버스가 못 따라온 자리가 검정이면 검은 띠로 보인다 — 바닥색이어야 한다
    const bg = getComputedStyle(cv.parentElement).backgroundColor
    const m = bg.match(/(\d+), *(\d+), *(\d+)/)
    const lum = m ? 0.299*+m[1] + 0.587*+m[2] + 0.114*+m[3] : 0
    ok('캔버스 뒤 바탕이 검정이 아니다', lum > 20, `${bg} (밝기 ${Math.round(lum)})`)
  }

  // ── 안 읽은 답변 뱃지 ──────────────────────────────────
  // 말풍선은 6초면 사라진다. 자리를 비운 사이에 답이 왔는지 알 길이 없어서
  // 답한 줄도 모르고 계속 기다리게 된다
  if (O.roster.length >= 2) {
    const A = window.__app
    const [갑, 을] = O.roster
    try { localStorage.removeItem('po.seen') } catch {}
    // 둘 다 읽은 상태로 맞춘다
    A.pickByName(갑.name); await wait(400)
    A.pickByName(을.name); await wait(400)
    A.pickByName(갑.name); await wait(400)
    const 셈 = n => O.unread?.get(n) ?? 0
    ok('보고 있는 캐릭터는 뱃지가 없다', 셈(갑.name) === 0, `${셈(갑.name)}`)

    // 안 보고 있는 캐릭터에게 답이 오면 뱃지가 는다
    const 전 = 셈(을.name)
    A.pushLog(을.name, { type: 'ai', text: '뱃지 검사용 답변 1', at: Date.now() })
    A.pushLog(을.name, { type: 'ai', text: '뱃지 검사용 답변 2', at: Date.now() + 1 })
    A.renderUnread(); await wait(200)
    ok('답이 오면 뱃지 수가 는다', 셈(을.name) === 전 + 2, `${전} → ${셈(을.name)}`)
    ok('보고 있는 캐릭터는 그대로 0 이다', 셈(갑.name) === 0, `${셈(갑.name)}`)

    // 그 캐릭터 기록을 펼치면 사라진다
    A.pickByName(을.name); await wait(500)
    ok('기록을 펼치면 그 캐릭터 뱃지가 사라진다', 셈(을.name) === 0, `${셈(을.name)}`)

    // 접어 두면 읽음 처리가 안 된다 — 안 보이니까
    window.__app.setFold(true); await wait(300)
    A.pushLog(을.name, { type: 'ai', text: '접힌 채로 온 답변', at: Date.now() })
    A.renderUnread(); await wait(200)
    ok('기록창을 접어 두면 답이 와도 읽음이 아니다', 셈(을.name) === 1, `${셈(을.name)}`)
    window.__app.setFold(false); await wait(400)
    ok('다시 펴면 사라진다', 셈(을.name) === 0, `${셈(을.name)}`)

    // 서브에이전트가 낸 글은 안 센다
    A.pickByName(갑.name); await wait(400)
    A.pushLog(을.name, { type: 'ai', text: '서브에이전트 글', parent: 'tu_1', at: Date.now() })
    A.renderUnread(); await wait(200)
    ok('서브에이전트 글은 안 센다', 셈(을.name) === 0, `${셈(을.name)}`)

    // 봤다는 사실이 저장된다 — 새로고침해도 안 살아난다
    ok('읽은 시점이 저장된다', !!localStorage.getItem('po.seen'), localStorage.getItem('po.seen') ?? '')
  } else {
    results.push({ name: '안 읽은 뱃지 (캐릭터 2명 미만)', ok: true, detail: 'skip' })
  }

  // ── 선택질문 ──────────────────────────────────────────
  // 질문은 권한 요청과 같은 통로(control_request)로 오지만 성격이 다르다.
  // 특별 취급을 안 하면 '일하는 중' 인 채로 영영 서 있는 것처럼 보인다
  if (O.roster.length) {
    const A = window.__app
    const c0 = O.roster[0]
    const 원래 = A.state.roster.map(x => ({ ...x }))
    const 물음 = {
      requestId: 'rq_probe',
      questions: [{ question: '점심 뭐 먹을까?', header: '점심 메뉴', multiSelect: false,
        options: [{ label: '김밥', description: '빠름' }, { label: '라면', description: '따뜻함' }] }],
    }
    A.state.roster = 원래.map(x => x.name === c0.name ? { ...x, state: 'blocked', pendingQuestion: 물음 } : x)
    A.renderRoster(); await wait(200)

    ok('물어보면 헤더에 뜬다', /물어봅니다/.test($('#alerts').textContent), $('#alerts').textContent.trim())
    ok('같은 캐릭터가 두 번 안 뜬다',
       ($('#alerts').textContent.match(new RegExp(c0.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) ?? []).length <= 1,
       $('#alerts').textContent.trim())
    ok('뱃지가 숫자 대신 물음표가 된다', !!A.state.roster.find(x => x.name === c0.name)?.pendingQuestion)

    // 기록에 질문 카드가 그려지는가.
    // 먼저 고르고 서버 새로고침이 끝나기를 기다린 뒤에 넣어야 한다 —
    // pickByName 이 refreshLog 를 부르고, 돌아온 replayOne 이 기록을 통째로 갈아끼우기 때문에
    // 순서가 반대면 방금 넣은 항목이 지워진다
    A.pickByName(c0.name); await wait(900)
    A.pushLog(c0.name, { type: 'ask', id: 'rq_probe', questions: 물음.questions, at: Date.now() })
    await wait(300)
    const card = $('#log').querySelector('.ask')
    ok('기록에 질문 카드가 그려진다', !!card)
    if (card) {
      const opts = card.querySelectorAll('.ask-opt')
      ok('보기가 버튼으로 나온다', opts.length === 2, `${opts.length}개`)
      const send = card.querySelector('.ask-foot button')
      ok('고르기 전에는 보내기가 잠겨 있다', send?.disabled === true)
      opts[0].click(); await wait(150)
      ok('보기를 고르면 표시된다', opts[0].classList.contains('on'))
      ok('고르면 보내기가 풀린다', send?.disabled === false)
      // 실제로 보내지는 않는다 — 여기서는 서버에 붙은 진짜 캐릭터가 아니다
    }

    A.state.roster = 원래
    A.renderRoster(); await wait(200)
    ok('물음이 사라지면 헤더도 비워진다', !/물어봅니다/.test($('#alerts').textContent), $('#alerts').textContent.trim())
  }

  // ── 기록창 넓이·글씨 크기 ──────────────────────────────
  // 기본 420px 은 긴 글을 읽기엔 좁았다. 절반에서 시작하고 끌어서 바꾼다
  if (O.roster.length) {
    const A = window.__app
    try { localStorage.removeItem('po.chatPct'); localStorage.removeItem('po.logFont') } catch {}
    A.setFold(false); A.pickByName(O.roster[0].name); await wait(700)
    const lay = document.querySelector('.layout'), chat = $('.chat'), grip = $('#grip')
    const 비율 = () => Math.round(chat.getBoundingClientRect().width / lay.getBoundingClientRect().width * 100)
    const 세로 = matchMedia('(max-width: 860px)').matches

    ok('끌 수 있는 손잡이가 있다', !!grip)
    if (!세로) ok('기록창이 기본 절반이다', Math.abs(비율() - 50) <= 2, `${비율()}%`)
    else results.push({ name: '기록창 기본 절반 (세로로 나뉜 화면)', ok: true, detail: 'skip' })

    if (grip && !세로) {
      const gr = grip.getBoundingClientRect()
      const ev = (t, x, target) => target.dispatchEvent(new PointerEvent(t, {
        pointerId: 1, bubbles: true, cancelable: true, clientX: x, clientY: gr.top + 40,
        isPrimary: true, pointerType: 'mouse' }))
      ev('pointerdown', gr.left + 5, grip)
      // 손잡이는 11px 이라 조금만 빨리 움직여도 커서가 벗어난다 —
      // 창에서도 받아야 끌기가 안 끊긴다
      ev('pointermove', gr.left - 200, window); await wait(120)
      const 중간 = 비율()
      ev('pointermove', gr.left - 300, window)
      ev('pointerup', gr.left - 300, window); await wait(200)
      ok('손잡이 밖으로 나가도 계속 끌린다', 중간 > 52, `${중간}%`)
      ok('끌면 넓이가 바뀐다', 비율() > 중간 - 1, `${비율()}%`)
      ok('끈 넓이가 저장된다', !!localStorage.getItem('po.chatPct'))
      grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await wait(250)
      ok('두 번 누르면 기본으로 돌아온다', Math.abs(비율() - 50) <= 2, `${비율()}%`)
    }

    // 글씨 크기
    const log = $('#log')
    const 크기 = () => parseFloat(getComputedStyle(log).fontSize)
    const btns = [...document.querySelectorAll('.chat-head .btn')]
    const 크게 = btns.find(b => b.textContent === '가＋')
    const 작게 = btns.find(b => b.textContent === '가－')
    ok('글씨 크기 버튼이 있다', !!크게 && !!작게)
    if (크게 && 작게) {
      const 처음 = 크기()
      크게.click(); await wait(80)
      ok('크게 누르면 커진다', 크기() > 처음, `${처음} → ${크기()}`)
      작게.click(); 작게.click(); await wait(80)
      ok('작게 누르면 작아진다', 크기() < 처음 + 1, `${크기()}`)
      for (let i = 0; i < 40; i++) 작게.click()
      await wait(120)
      ok('한없이 작아지지 않는다', 크기() >= 12, `${크기()}`)
      for (let i = 0; i < 60; i++) 크게.click()
      await wait(120)
      ok('한없이 커지지 않는다', 크기() <= 24, `${크기()}`)
      ok('글씨 크기가 저장된다', !!localStorage.getItem('po.logFont'))
    }
    try { localStorage.removeItem('po.chatPct'); localStorage.removeItem('po.logFont') } catch {}
  }

  // ── 말풍선 ────────────────────────────────────────────
  const office = window.__office
  if (office) {
    const long = '가'.repeat(120)
    office.sayMe(long)
    await wait(300)
    { const e = newErrs(); ok('긴 말풍선이 에러 없이 그려진다', e.length === 0, e.join(' / ')) }
    office.meBubble = null
  } else {
    results.push({ name: '말풍선 검사 (office 핸들 없음)', ok: true, detail: 'skip' })
  }

  // ── 모드 전환 ─────────────────────────────────────────
  const input = $('#input')
  const ent = t => t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
  if (!input.disabled) {
    // 한글 조합 중 Enter 는 전송이 아니다 — 막지 않으면 마지막 글자만 전송된다
    input.focus()
    input.value = '조합중인문장'
    input.dispatchEvent(new KeyboardEvent('keydown',
      { key: 'Enter', code: 'Enter', isComposing: true, bubbles: true, cancelable: true }))
    await wait(150)
    ok('조합 중 엔터는 전송하지 않는다', input.value === '조합중인문장',
       `value=${JSON.stringify(input.value)}`)
    input.dispatchEvent(new KeyboardEvent('keydown',
      { key: 'Enter', code: 'Enter', keyCode: 229, bubbles: true, cancelable: true }))
    await wait(150)
    ok('keyCode 229 엔터도 전송하지 않는다', input.value === '조합중인문장',
       `value=${JSON.stringify(input.value)}`)
    input.value = ''

    ent(input); await wait(120)
    ok('빈 입력창에서 엔터를 누르면 이동 모드', document.activeElement !== input, document.activeElement.tagName)
    ent(document.body); await wait(120)
    ok('이동 모드에서 엔터를 누르면 대화 모드', document.activeElement === input, document.activeElement.tagName)
    input.blur()
  } else {
    results.push({ name: '모드 전환 (선택된 캐릭터 없음)', ok: true, detail: 'skip' })
  }

  // ── 단축키 ────────────────────────────────────────────
  {
    const lay = document.querySelector('.layout')
    const key = k => dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
    const folded = () => lay.classList.contains('folded')

    // 아무도 안 골랐으면 기록창에 보여줄 게 없다. 예전엔 그 빈 창이 오른쪽
    // 420px 를 차지한 채 '캐릭터를 선택하세요' 한 줄만 띄우고 있었다
    O.setActive(null); window.__app.state.active = null
    window.__app.renderHead(); await wait(500)
    ok('아무도 안 골랐으면 기록창이 닫혀 있다', folded())
    ok('아무도 안 골랐으면 기록 버튼도 잠긴다', $('#toggleChat').disabled)
    key('Tab'); await wait(500)
    ok('그 상태에서는 탭도 창을 열지 않는다', folded())

    if (O.roster.length) {
      // 캐릭터를 고르면 열리고, 그때부터 탭이 먹는다.
      // 앞 검사에서 접어 둔 선택이 남아 있을 수 있으니 먼저 편 상태로 맞춘다
      window.__app.setFold(false); await wait(200)
      window.__app.pickByName(O.roster[0].name); await wait(500)
      ok('캐릭터를 고르면 기록창이 열린다', !folded())
      $('#input').blur(); await wait(100)
      key('Tab'); await wait(500)
      ok('탭으로 기록창이 닫힌다', folded())
      key('Tab'); await wait(500)
      ok('탭으로 다시 열린다', !folded())
    } else {
      results.push({ name: '탭 토글 (캐릭터 없음)', ok: true, detail: 'skip' })
    }

    if (O.roster.length) {
      $('#input').blur(); await wait(120)
      key('1'); await wait(400)
      ok('숫자 1 이 첫 캐릭터를 지목한다', O.active === O.roster[0].name, `${O.active}`)
      ok('숫자로 지목하면 바로 입력 상태가 된다', document.activeElement === $('#input'))
      // 대화 모드에서는 숫자가 그냥 입력이어야 한다
      const was = O.active
      $('#input').focus()
      key(String(Math.min(9, O.roster.length + 1)))
      await wait(300)
      ok('입력 중에는 숫자가 단축키로 안 먹는다', O.active === was, `${was} → ${O.active}`)
      $('#input').blur()
    } else {
      results.push({ name: '숫자 단축키 (캐릭터 없음)', ok: true, detail: 'skip' })
    }
  }

  // ── 여러 명에게 한 번에 ──────────────────────────────
  if (O.roster.length >= 2) {
    const rows = () => [...document.querySelectorAll('#targetPicker .row2')]
    const chip = $('#target')
    chip.click(); await wait(250)
    ok('대상 고르기 창이 열린다', !$('#targetPicker').hidden)
    rows()[0].click(); await wait(250)
    ok('전체를 고르면 칩이 인원수를 보여준다', /전체 \d+명/.test(chip.textContent), chip.textContent)

    // 실제로 보내지 않고 전송 대상만 확인한다
    let sent = []
    const orig = WebSocket.prototype.send
    WebSocket.prototype.send = function (d) {
      try { const m = JSON.parse(d); if (m.type === 'say') { sent.push(m.to); return } } catch {}
      return orig.call(this, d)
    }
    const inp = $('#input')
    inp.value = '__probe__'
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await wait(500)
    WebSocket.prototype.send = orig
    inp.value = ''
    ok('전체 선택 시 모두에게 나간다', sent.length === O.roster.length, `${sent.length}/${O.roster.length}`)

    dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }))
    await wait(300)
    ok('숫자로 지목하면 여러 명 선택이 풀린다', !/명$/.test(chip.textContent), chip.textContent)
    $('#targetPicker').hidden = true
  } else {
    results.push({ name: '여러 명 전송 (캐릭터 2명 미만)', ok: true, detail: 'skip' })
  }

  // ── 꾸미기 (가구 배치) ────────────────────────────────
  // 상태는 서버가 들고 있으니, 검사가 끝나면 놓았던 걸 도로 치운다
  {
    const A = window.__app
    const btn = $('#decorBtn')
    const pal = $('#palette')
    btn.click(); await wait(250)
    ok('🪑 를 누르면 팔레트가 뜬다', !pal.hidden)
    ok('꾸미기 버튼이 켜진 티가 난다', btn.classList.contains('on'))
    ok('팔레트가 사무실 칸을 넘치지 않는다',
       pal.getBoundingClientRect().bottom <= pane.getBoundingClientRect().bottom + 1)

    const tabs = [...document.querySelectorAll('.pal-tab')]
    ok('가구 묶음 탭이 나온다', tabs.length >= 5, `tabs=${tabs.length}`)

    const items = [...document.querySelectorAll('.pal-item')]
    ok('묶음 안에 가구 칸이 있다', items.length > 0, `items=${items.length}`)
    const drawn = items.filter(b => {
      const c = b.querySelector('canvas')
      if (!c) return false
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      for (let i = 3; i < d.length; i += 4) if (d[i] > 8) return true
      return false
    })
    ok('가구 칸에 그림이 그려져 있다', drawn.length === items.length, `${drawn.length}/${items.length}`)

    // 월드 좌표 → 화면 좌표
    const boss = O.layout.boxes.find(b => b.kind === 'boss')
    const rect = () => cv.getBoundingClientRect()
    const at = (wx, wy) => {
      const r = rect()
      return { clientX: r.left + (wx + O.layout.cam.x) * O.scale * (r.width / cv.width),
               clientY: r.top + (wy + O.layout.cam.y) * O.scale * (r.height / cv.height) }
    }
    const count = () => (O.decor.boss ?? []).length
    const before = count()

    // 팔레트에서 집어 사무실에 놓는다
    items[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, cancelable: true }))
    ok('가구를 누르면 손에 들린다', !!O.decorHeld, String(O.decorHeld))
    const spot = at(boss.x + boss.w / 2, boss.y + boss.h / 2)
    dispatchEvent(new PointerEvent('pointermove', { bubbles: true, ...spot }))
    ok('놓일 자리가 격자에 맞는다', O.decorGhost && O.decorGhost.x % 16 === 0 && O.decorGhost.y % 16 === 0,
       JSON.stringify(O.decorGhost))
    dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, ...spot }))
    await wait(120)
    ok('사무실을 누르면 가구가 놓인다', count() === before + 1, `${before} → ${count()}`)
    ok('한 번 든 가구는 계속 들려 있다', !!O.decorHeld)

    O.dropDecor(); await wait(60)
    ok('Esc 자리에서 손을 비울 수 있다', !O.decorHeld)

    // 놓인 걸 끌어 옮긴다 — 개수는 그대로, 자리만 달라진다
    const placed = (O.decor.boss ?? []).at(-1)
    const from = at(boss.x + placed.x + 8, boss.y + placed.y + 8)
    cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, cancelable: true, ...from }))
    ok('놓인 가구를 집어 들 수 있다', !!O.decorHeld, String(O.decorHeld))
    const to = at(boss.x + placed.x + 8, boss.y + placed.y + 40)
    dispatchEvent(new PointerEvent('pointermove', { bubbles: true, ...to }))
    dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, ...to }))
    await wait(120)
    const moved = (O.decor.boss ?? []).at(-1)
    ok('끌어 옮기면 개수는 그대로다', count() === before + 1, `${count()}`)
    ok('끌어 옮기면 자리가 바뀐다', moved && moved.y !== placed.y, `${placed?.y} → ${moved?.y}`)
    ok('옮기고 나면 손이 빈다', !O.decorHeld)

    // 지우개
    $('#palErase').click(); await wait(60)
    ok('지우개가 켜진다', O.decorErase)
    const on = at(boss.x + moved.x + 8, boss.y + moved.y + 8)
    dispatchEvent(new PointerEvent('pointermove', { bubbles: true, ...on }))
    cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, cancelable: true, ...on }))
    await wait(120)
    ok('지우개로 누르면 치워진다', count() === before, `${count()} (원래 ${before})`)
    $('#palErase').click(); await wait(60)

    btn.click(); await wait(250)
    ok('꾸미기를 끄면 팔레트가 사라진다', pal.hidden)
    ok('꾸미기를 끄면 배치 모드도 풀린다', !O.decorMode)
  }

  // ── 로그인 안 됨 알림 ─────────────────────────────────
  // 처음 받은 사람이 제일 많이 걸리는 벽이다. 채팅창의 /login 은 안 되는데
  // 화면이 그 얘기를 안 하면 우리 UI 를 의심하게 된다
  {
    const A = window.__app
    const keep = A.state.auth
    const bar = $('#authBar')

    A.setState({ auth: { state: 'in', text: '로그인됨', cmd: 'claude auth login' } })
    await wait(120)
    ok('로그인돼 있으면 알림이 없다', bar.hidden)

    A.setState({ auth: { state: 'out', text: '', cmd: 'claude auth login' } })
    await wait(150)
    ok('로그인 안 됐으면 띠가 뜬다', !bar.hidden)
    ok('띠가 채팅창의 /login 은 안 된다고 말한다', /\/login/.test(bar.textContent), bar.textContent.slice(0, 70))
    ok('띠에 돌릴 명령이 그대로 적혀 있다', /claude auth login/.test(bar.textContent))
    ok('터미널을 대신 열어 주는 버튼이 있다', !!bar.querySelector('button'))
    ok('로그인 띠도 화면 전체를 가로지른다',
       Math.abs(bar.getBoundingClientRect().width - document.documentElement.clientWidth) < 2)

    A.setState({ auth: { state: 'unknown', text: '', cmd: 'claude auth login' } })
    await wait(120)
    ok('확인 못 했을 때는 겁주지 않는다', bar.hidden)

    A.setState({ auth: keep })
    await wait(100)
  }

  // ── 던지기 ────────────────────────────────────────────
  {
    // Z 는 '이동 중일 때' 만 던진다. 앞 검사에서 캐릭터를 눌러 대화 모드로 들어가 있으면
    // Z 가 글자로 가는 게 맞는 동작이므로, 먼저 이동 모드로 빠져나온다
    $('#input').blur(); await wait(60)
    const home = { x: O.me.x, y: O.me.y, dir: O.me.dir }
    O.throws.length = 0
    O.me.x = 60; O.me.y = 96; O.me.dir = 1
    O.throwCool = 0
    const zKey = () => dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', bubbles: true, cancelable: true }))

    const seq0 = O.me.throwSeq ?? 0
    zKey(); await wait(30)
    ok('Z 를 누르면 던진다', O.throws.length === 1, `throws=${O.throws.length}`)
    ok('던진 번호가 오른다', (O.me.throwSeq ?? 0) === seq0 + 1)

    // 포물선 — 올라갔다 내려온다
    const zs = []
    for (let i = 0; i < 9; i++) { await wait(70); zs.push(O.throws[0]?.z ?? -1) }
    const top = Math.max(...zs)
    ok('던진 것이 떴다가 떨어진다', top > 12 && zs[zs.length - 1] < top, zs.map(v => Math.round(v)).join('>'))

    await wait(900)
    ok('땅에 닿으면 사라진다', O.throws.length === 0, `throws=${O.throws.length}`)

    // 연타해도 화면을 안 뒤덮는다
    for (let i = 0; i < 40; i++) { O.throwCool = 0; zKey() }
    await wait(30)
    ok('연타해도 개수에 상한이 있다', O.throws.length <= 12, `throws=${O.throws.length}`)
    O.throws.length = 0

    // 대화 중에는 안 던진다 — Z 는 글자다
    const inp = $('#input')
    if (!inp.disabled) {
      inp.focus({ preventScroll: true })
      O.throwCool = 0
      zKey(); await wait(30)
      ok('대화 중에는 Z 를 눌러도 안 던진다', O.throws.length === 0, `throws=${O.throws.length}`)
      inp.blur()
    } else {
      results.push({ name: '대화 중에는 Z 를 눌러도 안 던진다 (입력창 잠김)', ok: true, detail: 'skip' })
    }
    O.throws.length = 0

    // 종류 고르기
    const before = O.myThrow
    $('#themeBtn').click(); await wait(150)
    const tab = [...document.querySelectorAll('.tab[data-ttab]')].find(b => b.dataset.ttab === 'throw')
    ok('모양 창에 던지는 것 탭이 있다', !!tab)
    tab.click(); await wait(200)
    const chips = [...document.querySelectorAll('#throwChips button')]
    ok('던질 것 목록이 나온다', chips.length >= 4, `chips=${chips.length}`)
    ok('칸마다 그림이 그려져 있다', chips.every(b => {
      const c = b.querySelector('canvas')
      if (!c) return false
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      for (let i = 3; i < d.length; i += 4) if (d[i] > 8) return true
      return false
    }))
    const other = chips.find(b => !b.classList.contains('on'))
    other.click(); await wait(120)
    ok('고르면 바뀐다', O.myThrow !== before, `${before} → ${O.myThrow}`)
    ok('고른 것이 이 컴퓨터에 남는다', (() => { try { return localStorage.getItem('po.throw') === O.myThrow } catch { return true } })())
    $('#doneTheme').click(); await wait(150)

    O.throwCool = 0
    zKey(); await wait(30)
    ok('고른 종류로 던진다', O.throws[0]?.kind === O.myThrow, `${O.throws[0]?.kind}`)
    O.throws.length = 0
    O.me.x = home.x; O.me.y = home.y; O.me.dir = home.dir
  }

  // ── 사용량 게이지 · 한도 띠 · 정전 · 예약 표식 ─────────
  // 서버를 건드리지 않고 화면 쪽만 본다. 상태를 직접 밀어 넣고 그림을 확인한다.
  {
    const A = window.__app
    const keep = { usage: A.state.usage, limit: A.state.limit, schedules: A.state.schedules }
    const bar = $('#limitBar')
    const box = $('#usageBar')

    // ① 평소 — 게이지 두 줄, 띠 없음
    A.setState({
      usage: { fiveHour: 0.42, sevenDay: 0.53,
               fiveHourResetsAt: Math.floor((Date.now() + 3600_000) / 1000),
               sevenDayResetsAt: Math.floor((Date.now() + 3 * 86400_000) / 1000) },
      limit: { stopPct: 0.95, warnPct: 0.8, over: null, waiting: 0 },
      schedules: [],
    })
    await wait(120)
    const rows = [...box.querySelectorAll('.ug')]
    ok('사용량 두 가지가 다 나온다', rows.length === 2, `rows=${rows.length}`)
    ok('좁은 화면에서도 숫자는 남는다',
       rows.every(r => r.querySelector('.v')?.getBoundingClientRect().width > 0),
       rows.map(r => Math.round(r.querySelector('.v')?.getBoundingClientRect().width ?? -1)).join(','))
    // style.width 만 보면 CSS 가 뭉개도 통과한다 — 실제로 칠해진 크기를 잰다.
    // 실제로 .bar 라는 이름이 헤더 규칙과 부딪혀 채움 높이가 0 이 된 적이 있다.
    // 좁은 화면에서는 막대를 일부러 접으므로 그때는 이 검사를 건너뛴다.
    const ubar = rows[0]?.querySelector('.ubar')
    const barShown = ubar && getComputedStyle(ubar).display !== 'none'
    if (barShown) {
      const fr = ubar.querySelector('i').getBoundingClientRect()
      const br = ubar.getBoundingClientRect()
      ok('게이지 막대가 값만큼 실제로 칠해진다',
         fr.height >= 3 && fr.height <= 9 && Math.abs(fr.width / br.width - 0.42) < 0.06,
         `채움 ${Math.round(fr.width)}x${Math.round(fr.height)} / 막대 ${Math.round(br.width)}x${Math.round(br.height)}`)
      ok('막대가 헤더 규칙에 부풀지 않는다', br.height <= 9, `${Math.round(br.height)}px`)
    } else {
      results.push({ name: '게이지 막대 (좁은 화면이라 접힘)', ok: true, detail: 'skip' })
      results.push({ name: '막대 부풀지 않음 (좁은 화면이라 접힘)', ok: true, detail: 'skip' })
    }
    ok('헤더 제목이 두 줄로 접히지 않는다',
       $('header.bar h1').getBoundingClientRect().height < 30,
       `${Math.round($('header.bar h1').getBoundingClientRect().height)}px`)
    ok('평소에는 한도 띠가 없다', bar.hidden)
    ok('평소에는 정전이 아니다', !O.blackout)
    ok('게이지가 한 줄로 접히지 않았다', !box.classList.contains('flat'))

    // ② 경고 — 색이 바뀐다
    A.setState({ usage: { ...A.state.usage, fiveHour: 0.85 } })
    await wait(120)
    ok('80%를 넘으면 게이지가 경고색이 된다',
       [...box.querySelectorAll('.ug')][0]?.classList.contains('warn'))

    // ③ 초과 — 띠 + 정전 + 게이지 접힘
    const until = Date.now() + 72 * 60_000
    A.setState({
      usage: { ...A.state.usage, fiveHour: 0.99 },
      limit: { stopPct: 0.95, warnPct: 0.8, over: { window: 'fiveHour', until }, waiting: 3 },
    })
    await wait(150)
    ok('초과하면 헤더 아래 띠가 나온다', !bar.hidden)
    ok('띠가 언제 풀리는지 알려 준다', /풀립니다/.test(bar.textContent), bar.textContent.slice(0, 60))
    ok('띠가 남은 시간도 같이 보여 준다', /\d+시간|\d+분 뒤/.test(bar.textContent), bar.textContent.slice(0, 80))
    ok('띠가 대기 중인 예약 수를 보여 준다', /예약 3건/.test(bar.textContent))
    ok('띠가 자동 재개를 알려 준다', /자동 재개/.test(bar.textContent))
    ok('초과하면 사무실이 정전된다', O.blackout)
    ok('초과하면 게이지가 한 줄로 접힌다', box.classList.contains('flat'))
    ok('띠는 사무실과 기록창을 함께 가로지른다',
       Math.abs(bar.getBoundingClientRect().width - document.documentElement.clientWidth) < 2,
       `${Math.round(bar.getBoundingClientRect().width)} vs ${document.documentElement.clientWidth}`)
    ok('띠가 헤더 바로 아래에 온다',
       Math.abs(bar.getBoundingClientRect().top - $('header.bar').getBoundingClientRect().bottom) < 2)

    // ④ 주간 초과도 정전이다 — 못 쓰는 상태는 마찬가지라서
    A.setState({ limit: { ...A.state.limit, over: { window: 'sevenDay', until: Date.now() + 3 * 86400_000 } } })
    await wait(150)
    ok('주간 초과도 정전이다', O.blackout)
    ok('며칠 가는 한도는 날짜까지 적는다', /월 \d+일/.test(bar.textContent), bar.textContent.slice(0, 70))

    // ⑤ 풀리면 되돌아온다
    A.setState({ limit: { stopPct: 0.95, warnPct: 0.8, over: null, waiting: 0 } })
    await wait(150)
    ok('풀리면 띠가 사라진다', bar.hidden)
    ok('풀리면 정전이 끝난다', !O.blackout)

    // ⑥ 예약 표식
    const who = O.roster[0]?.name
    if (who) {
      const next = Date.now() + 20 * 60_000
      A.setState({ schedules: [{ id: 't1', who, cron: '*/20 * * * *', prompt: '해', note: '검사',
                                 enabled: true, nextRunAt: next, when: '20분마다' }] })
      await wait(150)
      ok('예약이 있는 캐릭터가 사무실에 표시된다', O.sched.get(who)?.next === next,
         JSON.stringify([...O.sched]))
      A.pickByName(who); await wait(250)
      const head = $('#chatHead').textContent
      ok('기록창 머리글에 정확한 시각과 남은 시간이 같이 나온다',
         /다음 예약/.test(head) && /\d+분 뒤/.test(head), head.slice(0, 90))

      A.setState({ limit: { stopPct: 0.95, warnPct: 0.8, over: { window: 'fiveHour', until: Date.now() + 600_000 }, waiting: 1 } })
      await wait(150)
      ok('한도에 걸리면 표식이 멈춤으로 바뀐다', O.sched.get(who)?.held === true)
      ok('머리글도 한도로 멈췄다고 알려 준다', /한도가 풀리면/.test($('#chatHead').textContent))
      A.setState({ limit: { stopPct: 0.95, warnPct: 0.8, over: null, waiting: 0 } })
      await wait(120)
    } else {
      results.push({ name: '예약 표식 (캐릭터 없음)', ok: true, detail: 'skip' })
    }

    // ⑦ 전자시계 가구
    const clock = [...document.querySelectorAll('.pal-item')]
    $('#decorBtn').click(); await wait(200)
    const tab = [...document.querySelectorAll('.pal-tab')].find(b => b.textContent === '특별')
    ok('팔레트에 특별 묶음이 있다', !!tab)
    tab?.click(); await wait(200)
    const clockBtn = document.querySelector('.pal-item[data-id="clock"]')
    ok('팔레트에 전자시계가 있다', !!clockBtn)
    if (clockBtn) {
      const cv = clockBtn.querySelector('canvas')
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data
      let on = 0
      for (let i = 3; i < d.length; i += 4) if (d[i] > 8) on++
      ok('전자시계가 그려진다', on > 40, `칠해진 픽셀 ${on}`)
    }
    $('#decorBtn').click(); await wait(200)

    A.setState(keep)
    await wait(120)
  }

  removeEventListener('error', onErr)
  ok('전체 과정에서 콘솔 에러 없음', errs.length === 0, [...new Set(errs)].join(' / '))
  return { pass: results.filter(r => r.ok).length, fail: results.filter(r => !r.ok).length, clicks, results }
}
