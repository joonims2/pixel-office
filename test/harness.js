// 테스트용 서버 기동기. 실제 state/ 를 건드리지 않게 임시 폴더로 격리한다.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { createServer as createNetServer } from 'node:net'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export class TestServer {
  constructor() {
    this.stateDir = mkdtempSync(join(tmpdir(), 'po-test-'))
    this.port = null          // start() 에서 비어 있는 포트를 받아온다
    this.proc = null
    this.stderr = ''
  }

  get url() { return `http://127.0.0.1:${this.port}` }

  /** OS 에게 비어 있는 포트를 물어본다 — 테스트 파일이 동시에 돌아도 안 겹친다 */
  static freePort() {
    return new Promise((resolve, reject) => {
      const srv = createNetServer()
      srv.once('error', reject)
      srv.listen(0, '127.0.0.1', () => {
        const { port } = srv.address()
        srv.close(() => resolve(port))
      })
    })
  }

  async start() {
    if (!this.port) this.port = await TestServer.freePort()
    this.proc = spawn(process.execPath, [join(ROOT, 'src', 'server.js')], {
      env: { ...process.env, PORT: String(this.port), PO_STATE_DIR: this.stateDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.proc.stderr.on('data', d => { this.stderr += d })
    await this.#waitReady()
    return this
  }

  async #waitReady() {
    const deadline = Date.now() + 15000
    for (;;) {
      try {
        const r = await fetch(this.url + '/api/roster')
        if (r.ok) return
      } catch {}
      if (Date.now() > deadline) throw new Error(`서버가 안 뜹니다\n${this.stderr}`)
      await new Promise(r => setTimeout(r, 60))
    }
  }

  /** 서버만 껐다 켠다 (임시 state 는 유지) — 영속성 확인용 */
  async restart() {
    await this.stop({ keepState: true })
    return this.start()
  }

  async stop({ keepState = false } = {}) {
    if (this.proc) {
      const p = this.proc
      this.proc = null
      p.kill('SIGTERM')
      await new Promise(r => { p.once('exit', r); setTimeout(r, 3000) })
    }
    if (!keepState) rmSync(this.stateDir, { recursive: true, force: true })
  }

  json(path) { return fetch(this.url + path).then(r => r.json()) }
  raw(path, opts) { return fetch(this.url + path, opts) }

  readState(name) {
    const f = join(this.stateDir, name)
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null
  }

  /** WS 를 열고, 원하는 메시지가 올 때까지 기다릴 수 있는 클라이언트를 준다 */
  async connect() {
    const ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`)
    const seen = []
    const waiters = []
    ws.on('message', buf => {
      const m = JSON.parse(buf)
      seen.push(m)
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].pred(m)) { waiters[i].resolve(m); waiters.splice(i, 1) }
      }
    })
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
    return {
      ws, seen,
      send: m => ws.send(JSON.stringify(m)),
      /** 지금까지 받은 개수. until(pred, ms, 여기부터) 로 '새로 온 것만' 기다릴 수 있다 */
      mark() { return seen.length },
      /**
       * 원하는 메시지를 기다린다.
       * from 을 주면 그 지점 이후에 온 것만 본다 — 안 주면 예전 메시지에
       * 걸려 검사가 통과한 것처럼 보인다.
       */
      until(pred, ms = 5000, from = 0) {
        const hit = seen.slice(from).reverse().find(pred)
        if (hit) return Promise.resolve(hit)
        return new Promise((resolve, reject) => {
          const w = { pred, resolve }
          waiters.push(w)
          setTimeout(() => {
            const i = waiters.indexOf(w)
            if (i >= 0) { waiters.splice(i, 1); reject(new Error('기다리던 메시지가 안 옵니다: ' + pred)) }
          }, ms)
        })
      },
      // 이미 닫힌 소켓을 또 닫으면 'close' 가 다시 안 와서 영영 기다린다.
      // after() 에서 한 번 더 닫는 흔한 모양에 그대로 걸린다
      close: () => new Promise(r => {
        if (ws.readyState === 3) return r()          // CLOSED
        ws.once('close', r)
        if (ws.readyState !== 2) ws.close()          // CLOSING 이면 기다리기만 한다
      }),
    }
  }
}

/**
 * 캐릭터를 실제로 띄우지 않고 로스터에만 올리기 위한 임시 작업 폴더.
 * browse.js 의 confine() 이 $HOME 밖을 막으므로 프로젝트 안에 만든다.
 */
export function tempWorkdir(prefix = '.tmp-test-') {
  return mkdtempSync(join(ROOT, prefix))
}
