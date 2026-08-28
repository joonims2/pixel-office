// 크롬을 CDP(개발자도구 프로토콜)로 직접 몬다.
// playwright 같은 걸 넣으면 100MB 짜리 의존성이 붙는다. 이미 있는 ws 하나로 충분하다.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'

// OS 마다 자리가 다르다. 위에서부터 있는 것을 쓰고, 없으면 UI 검사를 건너뛴다
function candidates() {
  const out = [process.env.CHROME_PATH]
  if (process.platform === 'win32') {
    const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    for (const base of pf.filter(Boolean)) {
      out.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      out.push(join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    }
  } else if (process.platform === 'darwin') {
    out.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    out.push('/Applications/Chromium.app/Contents/MacOS/Chromium')
    out.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')
  } else {
    out.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser')
  }
  return out.filter(Boolean)
}
const CANDIDATES = candidates()

export function findChrome() {
  return CANDIDATES.find(p => existsSync(p)) ?? null
}

export class Chrome {
  constructor({ headless = true } = {}) {
    this.headless = headless
    this.profile = mkdtempSync(join(tmpdir(), 'po-chrome-'))
    this.proc = null
    this.ws = null
    this.seq = 0
    this.pending = new Map()
  }

  async start(port = 9222 + Math.floor(Math.random() * 500)) {
    const bin = findChrome()
    if (!bin) throw new Error('크롬을 찾을 수 없습니다. CHROME_PATH 로 지정하세요.')
    this.port = port
    this.proc = spawn(bin, [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${this.profile}`,
      ...(this.headless ? ['--headless=new'] : []),
      '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      '--disable-background-timer-throttling',      // 배경 탭 억제 끄기 — rAF 가 멈추면 측정이 안 된다
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--window-size=1280,900',
      'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    this.stderr = ''
    this.proc.stderr.on('data', d => { this.stderr += d })

    const target = await this.#waitTarget()
    await this.#connect(target.webSocketDebuggerUrl)
    await this.send('Page.enable')
    await this.send('Runtime.enable')
    return this
  }

  async #waitTarget() {
    const deadline = Date.now() + 20000
    for (;;) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json()
        const page = list.find(t => t.type === 'page')
        if (page?.webSocketDebuggerUrl) return page
      } catch {}
      if (Date.now() > deadline) throw new Error(`크롬이 안 뜹니다\n${this.stderr.slice(-800)}`)
      await new Promise(r => setTimeout(r, 120))
    }
  }

  #connect(url) {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(url, { maxPayload: 64 * 1024 * 1024 })
      this.ws.on('message', buf => {
        const m = JSON.parse(buf)
        const p = this.pending.get(m.id)
        if (!p) return
        this.pending.delete(m.id)
        m.error ? p.rej(new Error(m.error.message)) : p.res(m.result)
      })
      this.ws.once('open', res)
      this.ws.once('error', rej)
    })
  }

  send(method, params = {}) {
    const id = ++this.seq
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej })
      this.ws.send(JSON.stringify({ id, method, params }))
      setTimeout(() => {
        if (this.pending.delete(id)) rej(new Error(`${method} 응답 없음`))
      }, 120000)
    })
  }

  async goto(url) {
    await this.send('Page.navigate', { url })
    // 문서가 준비될 때까지
    const deadline = Date.now() + 20000
    for (;;) {
      const r = await this.eval('document.readyState')
      if (r === 'complete') break
      if (Date.now() > deadline) throw new Error('페이지 로딩이 안 끝납니다')
      await new Promise(s => setTimeout(s, 100))
    }
  }

  /** 페이지에서 식을 평가한다. 프라미스면 기다린다. */
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', {
      expression: expr, awaitPromise: true, returnByValue: true,
    })
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? '페이지에서 예외')
    }
    return r.result?.value
  }

  async resize(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 2, mobile: false,
    })
  }

  async stop() {
    try { this.ws?.close() } catch {}
    try { this.proc?.kill('SIGTERM') } catch {}
    await new Promise(r => setTimeout(r, 300))
    try { this.proc?.kill('SIGKILL') } catch {}
    rmSync(this.profile, { recursive: true, force: true })
  }
}
