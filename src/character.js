// 캐릭터 하나 = claude 프로세스 하나.
// 상태: asleep | starting | idle | working | blocked | error
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { EventEmitter } from 'node:events'
import { pathToFileURL } from 'node:url'
import { claudeBin } from './claude-bin.js'
import { buildArgs, userTurn } from './claude-args.js'
import { normalize } from './protocol.js'
import { TranscriptTail } from './transcript.js'

export class Character extends EventEmitter {
  /**
   * @param {{name:string, cwd:string, model?:string, effort?:string, sessionId?:string}} def
   */
  constructor(def) {
    super()
    this.name = def.name
    this.cwd = def.cwd
    this.model = def.model ?? null
    this.effort = def.effort ?? null
    this.permissionMode = def.permissionMode ?? 'auto'
    this.gate = def.gate ?? null   // {file?, command?, maxRetries?}
    this.status = null            // 캐릭터가 set_status 로 알린 현재 상태
    // 구독 한도 상한 (5시간 창의 %). null 이면 제한 없음.
    this.maxUsagePct = def.maxUsagePct ?? null
    this.usageAtWake = null      // 깨어난 시점의 전역 사용률 (0~1)
    this.usageShare = 0          // 그 이후 증가분 = 이 캐릭터의 기여 근사
    this.look = def.look ?? null   // {hair, skin, hue}
    this.sessionId = def.sessionId ?? null

    this.state = 'asleep'
    this.proc = null
    this.queue = []
    this.buf = ''
    this.slashCommands = []
    this.lastResult = null
    this.totalCostUSD = 0    // API 기준 추정치. 구독 사용자는 청구되지 않는다
    this.lastActiveAt = Date.now()
    this.tail = null
    this.pendingPermission = null   // {requestId, toolName, input, ...}
    this.pendingQuestion = null    // {id, questions[]} — 사람이 골라야 넘어간다
    this.contextTokens = null      // 마지막 요청이 들고 간 맥락 (토큰)
    this.contextWindow = null      // 이 모델의 맥락 창
  }

  get isAwake() {
    return this.proc !== null
  }

  /** 프로세스를 띄운다. init 을 기다리지 않는다 — 기다리면 교착. */
  wake() {
    if (this.proc) return
    this.#setState('starting')
    // 깨우는 것도 활동이다 — 안 갱신하면 오래 자던 캐릭터를 깨우는 순간
    // #reap 이 10분 넘은 lastActiveAt 을 보고 60초 안에 도로 재운다 (깨움 버튼이 먹통처럼 보였다)
    this.lastActiveAt = Date.now()

    const args = buildArgs({
      name: this.name,
      model: this.model,
      effort: this.effort,
      sessionId: this.sessionId,
      permissionMode: this.permissionMode,
      gate: this.gate,
      officeTools: true,
    })

    this.proc = spawn(claudeBin(), args, {
      cwd: this.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...this.#gateEnv(), PO_CHAR: this.name, PO_URL: process.env.PO_URL ?? 'http://localhost:4300/api/tool' },
    })

    this.proc.stdout.on('data', chunk => this.#onStdout(chunk))
    this.proc.stderr.on('data', chunk => {
      const s = chunk.toString().trim()
      if (s) this.emit('event', { kind: 'stderr', text: s.slice(0, 2000) })
    })
    this.proc.on('error', err => {
      this.#setState('error')
      this.emit('event', { kind: 'error', text: String(err?.message ?? err) })
    })
    this.proc.on('close', code => {
      const wasBusy = this.state === 'working' || this.state === 'starting' || this.state === 'blocked'
      this.status = null
      this.pendingPermission = null
      this.tail?.stop(); this.tail = null
      this.proc = null
      if (wasBusy && code !== 0 && code !== null) {
        this.#setState('error')
        this.emit('event', { kind: 'error', text: `프로세스가 작업 중 종료됐습니다 (code ${code})` })
      } else {
        this.#setState('asleep')
      }
      this.emit('event', { kind: 'closed', code })
    })

    this.usageAtWake = null   // 첫 rateLimit 이벤트에서 잡는다
    this.usageShare = 0

    // 큐에 쌓여 있던 것을 바로 흘려보낸다 (init 대기 없음)
    // 빈 손으로 깨웠으면 여기서 idle 이다.
    // 여기서 두 번 틀렸다. 처음엔 #flush 가 무조건 working 으로 올려 result 가 올 일이
    // 없는 채로 굳었고, 'init 오면 idle' 로 고쳤더니 starting 에서 굳었다 —
    // claude 는 stdin 에 사용자 턴이 들어가기 전에는 system/init 을 아예 안 내보낸다
    // (실측: 20초 동안 hook_started 만 오고 init 은 안 온다).
    // 세 번째로, 쓴 게 있는지를 queue.length 로 보면 안 된다 — #flush 가 방금 비웠으니
    // 항상 0 이라 갓 보낸 턴까지 idle 로 덮었다. flush 가 직접 알려줘야 한다.
    if (!this.#flush()) this.#setState('idle')
  }

  /** 사용자 턴 전달. 자고 있으면 깨운다. */
  send(text) {
    this.lastActiveAt = Date.now()
    this.queue.push(text)
    if (!this.proc) this.wake()
    else this.#flush()
  }

  /** 진행 중인 턴을 정리시키고 종료. SIGTERM 은 턴을 미완으로 남기므로 쓰지 않는다. */
  async sleep({ timeoutMs = 8000 } = {}) {
    if (!this.proc) return
    const p = this.proc
    const done = new Promise(res => p.once('close', res))
    try { p.stdin.end() } catch {}
    try { p.kill('SIGINT') } catch {}
    const timer = setTimeout(() => { try { p.kill('SIGKILL') } catch {} }, timeoutMs)
    await done
    clearTimeout(timer)
  }

  snapshot() {
    return {
      name: this.name,
      cwd: this.cwd,
      model: this.model,
      effort: this.effort,
      permissionMode: this.permissionMode,
      gate: this.gate,
      status: this.status,
      maxUsagePct: this.maxUsagePct,
      usageShare: this.usageShare,
      look: this.look,
      queued: this.queue.length,
      pendingQuestion: this.pendingQuestion,
      contextTokens: this.contextTokens,
      contextWindow: this.contextWindow,
      sessionId: this.sessionId,
      state: this.state,
      pendingPermission: this.pendingPermission,
      totalCostUSD: this.totalCostUSD,
      slashCommands: this.slashCommands,
      lastResult: this.lastResult,
      lastActiveAt: this.lastActiveAt,
    }
  }

  // ── 내부 ──────────────────────────────────────────────

  #flush() {
    if (!this.proc?.stdin.writable) return
    // 쓴 게 있을 때만 working — 빈 손으로 깨우면(깨움 버튼, rename 뒤 재기동)
    // stdin 에 아무것도 안 썼는데 working 으로 굳어 result 가 올 일이 없었다
    let wrote = false
    while (this.queue.length) {
      const text = this.queue.shift()
      this.proc.stdin.write(userTurn(text))
      this.emit('event', { kind: 'sent', text })
      wrote = true
    }
    if (wrote) this.#setState('working')
    return wrote
  }

  #onStdout(chunk) {
    this.buf += chunk.toString()
    const lines = this.buf.split('\n')
    this.buf = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      for (const ev of normalize(msg)) this.#handle(ev)
    }
  }

  #gateEnv() {
    if (!this.gate?.file && !this.gate?.command) return {}
    const key = this.name.replace(/[^a-zA-Z0-9]/g, '_')
    return {
      PO_GATE_FILE: this.gate.file ? join(this.cwd, this.gate.file) : '',
      PO_GATE_CMD: this.gate.command ?? '',
      PO_GATE_MAX: String(this.gate.maxRetries ?? 3),
      PO_GATE_STATE: join(tmpdir(), `po-gate-${key}.count`),
    }
  }

  /** 권한 요청에 응답한다. behavior: 'allow' | 'deny' */
  answerPermission(requestId, behavior, message) {
    if (!this.proc?.stdin.writable) return false
    if (this.pendingPermission?.requestId !== requestId) return false
    const inner = behavior === 'allow'
      ? { behavior: 'allow' }
      : { behavior: 'deny', message: message || '사용자가 거부했습니다.' }
    this.proc.stdin.write(JSON.stringify({
      type: 'control_response',
      response: { subtype: 'success', request_id: requestId, response: inner },
    }) + '\n')
    this.pendingPermission = null
    this.#setState('working')
    this.emit('event', { kind: 'permissionResolved', requestId, behavior })
    return true
  }

  /**
   * 선택질문에 답한다.
   * 권한 요청과 같은 control_response 통로지만 그냥 허용하면
   * "The user did not answer the questions." 가 되고 아무 답도 안 간다.
   * 고른 답은 updatedInput.answers 에 {질문: 답} 으로 실어야 한다 (실측 확인).
   * 여러 개 고르는 질문(multiSelect)은 배열로 넣는다.
   * @param answers { 질문: 고른답 | [고른답...] }
   */
  answerQuestion(requestId, answers) {
    if (!this.proc?.stdin.writable) return false
    const q = this.pendingQuestion
    if (q?.requestId !== requestId) return false
    this.proc.stdin.write(JSON.stringify({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: requestId,
        response: { behavior: 'allow', updatedInput: { ...q.input, answers } },
      },
    }) + '\n')
    this.pendingQuestion = null
    this.#setState('working')
    this.emit('event', {
      kind: 'questionAnswered', requestId,
      text: Object.entries(answers).map(([k, v]) => `"${k}"="${[v].flat().join(', ')}"`).join(', '),
    })
    return true
  }

  #handle(ev) {
    if (ev.kind === 'rateLimit' && typeof ev.fiveHour === 'number') {
      if (this.usageAtWake == null || ev.fiveHour < this.usageAtWake) {
        // 처음이거나 5시간 창이 초기화됐다 — 기준점을 다시 잡는다
        this.usageAtWake = ev.fiveHour
      }
      this.usageShare = Math.max(0, ev.fiveHour - this.usageAtWake)
      if (this.maxUsagePct != null && this.usageShare * 100 >= this.maxUsagePct) {
        this.emit('event', {
          kind: 'usageCapped',
          usedPct: +(this.usageShare * 100).toFixed(2),
          capPct: this.maxUsagePct,
        })
        this.sleep().catch(() => {})
      }
    }
    if (ev.kind === 'permissionRequest') {
      this.pendingPermission = ev
      this.#setState('blocked')
    }
    if (ev.kind === 'init') {
      // 새로 만든 캐릭터는 여기서 세션 ID 가 처음 생긴다
      if (ev.sessionId && ev.sessionId !== this.sessionId) {
        this.sessionId = ev.sessionId
        this.emit('sessionId', ev.sessionId)
      }
      this.#startTail()
      if (ev.model) this.model = ev.model
      if (ev.slashCommands?.length) this.slashCommands = ev.slashCommands
      // starting 이 남아 있으면 여기서 내린다. working·blocked·error 는 안 덮는다
      if (this.state === 'starting') this.#setState('idle')
    } else if (ev.kind === 'question') {
      // 권한 요청과 같은 자리에 세운다 — 사람이 골라야 못 나아간다
      this.pendingQuestion = { requestId: ev.requestId, questions: ev.questions, input: ev.input }
      this.#setState('blocked')
    } else if (ev.kind === 'context') {
      this.contextTokens = ev.tokens        // 맥락이 얼마나 찼는지 — 한 요청 기준
    } else if (ev.kind === 'result') {
      this.pendingQuestion = null      // 턴이 끝났으면 물음도 끝났다
      this.lastResult = ev
      if (ev.contextWindow) this.contextWindow = ev.contextWindow
      this.totalCostUSD = ev.totalCostUSD || this.totalCostUSD
      this.lastActiveAt = Date.now()
      this.#setState(this.queue.length ? 'working' : 'idle')
    } else if (ev.kind === 'text' || ev.kind === 'tool' || ev.kind === 'delta') {
      if (this.state !== 'working') this.#setState('working')
    }
    this.emit('event', ev)
  }

  /** 수신 메시지는 stdout 에 없다 — 트랜스크립트를 tail 해서 잡는다 */
  #startTail() {
    if (this.tail || !this.sessionId) return
    this.tail = new TranscriptTail(this.sessionId)
    this.tail.on('event', ev => this.emit('event', ev))
    this.tail.start()
  }

  #setState(s) {
    if (this.state === s) return
    this.state = s
    this.emit('state', s)
  }
}

// ── CLI 확인용 ────────────────────────────────────────────
// node src/character.js --name 감독 --cwd /path --say "..." [--say "..."]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const get = flag => {
    const i = argv.indexOf(flag)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const says = argv.reduce((acc, a, i) => (a === '--say' ? [...acc, argv[i + 1]] : acc), [])
  if (!says.length) {
    console.error('사용법: node src/character.js --name 이름 --cwd 경로 --say "메시지" [--say "메시지2"]')
    process.exit(1)
  }

  const c = new Character({
    name: get('--name') ?? 'probe',
    cwd: get('--cwd') ?? process.cwd(),
    model: get('--model'),
    effort: get('--effort'),
    sessionId: get('--resume'),
  })

  let turn = 0
  c.on('sessionId', id => console.log(`\x1b[36m[세션ID] ${id}\x1b[0m`))
  c.on('state', s => console.log(`\x1b[90m[상태] ${s}\x1b[0m`))
  c.on('event', ev => {
    if (ev.kind === 'text') console.log(`\x1b[32m[답]\x1b[0m ${ev.text.trim().slice(0, 600)}`)
    else if (ev.kind === 'tool') console.log(`\x1b[33m[툴]\x1b[0m ${ev.name} ${JSON.stringify(ev.input).slice(0, 160)}`)
    else if (ev.kind === 'peerMessage') console.log(`\x1b[35m[수신 from ${ev.from}]\x1b[0m ${ev.text}`)
    else if (ev.kind === 'stderr') console.log(`\x1b[31m[stderr]\x1b[0m ${ev.text.slice(0, 300)}`)
    else if (ev.kind === 'result') {
      console.log(`\x1b[90m[결과] ${ev.subtype} 추정 $${ev.totalCostUSD.toFixed(4)}(구독은 미청구) ctx=${ev.contextUsed}/${ev.contextWindow}\x1b[0m`)
      turn += 1
      if (turn < says.length) {
        console.log(`\n\x1b[1m>>> ${says[turn]}\x1b[0m`)
        c.send(says[turn])
      } else {
        c.sleep().then(() => process.exit(0))
      }
    }
  })

  console.log(`\x1b[1m>>> ${says[0]}\x1b[0m`)
  c.send(says[0])
  setTimeout(() => { console.error('타임아웃'); process.exit(1) }, 180000)
}
