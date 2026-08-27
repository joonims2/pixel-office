// 수신 메시지(다른 캐릭터/채널)는 stdout 에 나오지 않는다 — 실측 확인.
// JSONL 트랜스크립트에만 attachment 엔트리로 기록되므로 그 파일을 tail 한다.
import { globSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'

const PROJECTS = join(homedir(), '.claude', 'projects')
const POLL_MS = 700

export class TranscriptTail extends EventEmitter {
  constructor(sessionId) {
    super()
    this.sessionId = sessionId
    this.path = null
    this.offset = 0
    this.buf = ''
    this.timer = null
  }

  start() {
    if (this.timer) return
    this.#locate()
    // 이미 있던 내용은 건너뛴다 — 새로 들어오는 것만 본다
    if (this.path) { try { this.offset = statSync(this.path).size } catch {} }
    this.timer = setInterval(() => this.#poll(), POLL_MS)
    this.timer.unref?.()
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  #locate() {
    if (this.path) return
    try {
      const hits = globSync(join(PROJECTS, '*', `${this.sessionId}.jsonl`))
      if (hits.length) this.path = hits[0]
    } catch {}
  }

  #poll() {
    this.#locate()
    if (!this.path) return
    let size
    try { size = statSync(this.path).size } catch { return }
    if (size < this.offset) this.offset = 0     // 회전/재생성
    if (size === this.offset) return

    let fd
    try {
      fd = openSync(this.path, 'r')
      const len = size - this.offset
      const buf = Buffer.alloc(len)
      const n = readSync(fd, buf, 0, len, this.offset)
      this.offset += n
      this.buf += buf.subarray(0, n).toString('utf8')
    } catch {
      return
    } finally {
      if (fd !== undefined) try { closeSync(fd) } catch {}
    }

    const lines = this.buf.split('\n')
    this.buf = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      let o
      try { o = JSON.parse(line) } catch { continue }
      const ev = toEvent(o)
      if (ev) this.emit('event', ev)
    }
  }
}

function toEvent(o) {
  // 수신 시점의 상태에 따라 두 가지 형태로 기록된다 (실측 확인)
  //  · 수신자가 턴 진행 중 → type:"attachment", attachment.origin
  //  · 수신자가 idle       → type:"user",       최상위 origin + isMeta:true
  let origin = null
  if (o.type === 'attachment' && o.attachment?.type === 'queued_command') {
    origin = o.attachment.origin ?? null
  } else if (o.type === 'user' && o.origin) {
    origin = o.origin
  }
  if (!origin) return null

  const raw = o.attachment?.prompt ?? (typeof o.message?.content === 'string' ? o.message.content : '')

  if (origin.kind === 'peer') {
    return {
      kind: 'peerMessage',
      from: origin.name ?? '알 수 없음',
      fromSocket: origin.from ?? null,
      messageId: origin.msg_id ?? null,
      text: origin.body ?? strip(raw),
    }
  }
  if (origin.kind === 'channel') {
    return { kind: 'channelMessage', server: origin.server ?? null, text: origin.body ?? strip(raw) }
  }
  return null
}

function strip(s) {
  if (!s) return ''
  const m = String(s).match(/<cross-session-message[^>]*>\n?([\s\S]*?)\n?<\/cross-session-message>/)
    ?? String(s).match(/<channel[^>]*>\n?([\s\S]*?)\n?<\/channel>/)
  return (m ? m[1] : String(s)).trim()
}
