// 수신 메시지(다른 캐릭터/채널)는 stdout 에 나오지 않는다 — 실측 확인.
// JSONL 트랜스크립트에만 attachment 엔트리로 기록되므로 그 파일을 tail 한다.
import { globSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { normalize } from './protocol.js'

const PROJECTS = join(homedir(), '.claude', 'projects')
const POLL_MS = 700

/**
 * 전사 파일 경로 — 폴더 이름이 손실 인코딩이라 세션 ID 로만 찾는다.
 * 같은 세션 ID 가 폴더 두 곳에 있을 수 있다 (한글 폴더가 대시로 뭉개져 갈라진다).
 * 실측: Instagram Reels 세션이 5.65MB(08-18) 와 5.75MB(08-28) 두 벌로 있었고,
 * 그냥 [0] 을 집으면 오래된 쪽을 읽어 열흘 전 대화를 최신인 양 보여줬다.
 * 가장 최근에 쓰인 것이 지금 그 세션이다.
 */
export function transcriptPath(sessionId) {
  try {
    const hits = globSync(join(PROJECTS, `*`, `${sessionId}.jsonl`))
    if (hits.length <= 1) return hits[0] ?? null
    return hits
      .map(p => { try { return { p, at: statSync(p).mtimeMs } } catch { return null } })
      .filter(Boolean)
      .sort((a, b) => b.at - a.at)[0]?.p ?? null
  } catch { return null }
}

// 전사에서 가져올 이벤트. thinking·queue 는 로그에 안 남긴다.
// error 는 일부러 뺐다 — 오피스가 스스로 내는 오류(프로세스 사망 등)는 전사에 없으므로
// 전사로 갈아끼우면 그게 지워진다. 오류는 오피스 쪽 기록을 그대로 둔다.
const CONV = new Set(['text', 'tool', 'toolResult', 'sent'])

/**
 * 전사 줄 하나 → 로그 이벤트들.
 * 전사 엔트리는 stream-json 메시지와 모양이 같아서 normalize 가 그대로 먹는다 (실측 확인).
 * 사용자 발화는 normalize 가 'echo' 로 내보내는데, 로그에서는 우리가 보낸 것과
 * 같은 취급이라 'sent' 로 바꾼다.
 */
export function rowToEvents(o) {
  const peer = toEvent(o)
  if (peer) return [{ ...peer, at: stamp(o) }]
  let evs = []
  try { evs = normalize(o) ?? [] } catch { return [] }
  const at = stamp(o)
  return evs
    .map(e => (e.kind === 'echo' ? { ...e, kind: 'sent' } : e))
    .filter(e => CONV.has(e.kind))
    .map(e => ({ ...e, at }))
}

const stamp = o => (o.timestamp ? Date.parse(o.timestamp) || null : null)

/**
 * 전사 파일 꼬리에서 대화를 읽어 온다.
 * 앱·터미널에서 한 대화도 여기 다 들어 있다 — 오피스가 이 파일을 안 읽고 있었을 뿐이다.
 * 6MB 넘는 파일이 흔하므로 끝에서 maxBytes 만 읽고, 첫 줄은 잘렸을 수 있으니 버린다.
 */
export function readConversation(sessionId, { maxBytes = 512 * 1024, limit = 400 } = {}) {
  const path = transcriptPath(sessionId)
  if (!path) return []
  let fd, out = []
  try {
    fd = openSync(path, 'r')
    const size = statSync(path).size
    const from = Math.max(0, size - maxBytes)
    const len = size - from
    const buf = Buffer.alloc(len)
    const n = readSync(fd, buf, 0, len, from)
    const lines = buf.subarray(0, n).toString('utf8').split('\n')
    if (from > 0) lines.shift()            // 중간에서 잘린 첫 줄
    for (const line of lines) {
      if (!line.trim()) continue
      let o
      try { o = JSON.parse(line) } catch { continue }
      out.push(...rowToEvents(o))
    }
  } catch {
    return []
  } finally {
    if (fd !== undefined) try { closeSync(fd) } catch {}
  }
  return out.slice(-limit)
}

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

/** 전사가 들고 있는 종류 — 이건 전사가 진실이다 */
export const CONV_KINDS = new Set(['text', 'tool', 'toolResult', 'sent', 'peerMessage', 'channelMessage'])

/**
 * 전사에서 읽은 대화(conv)와 오피스가 들고 있던 기록(local)을 합친다.
 * 대화는 전사가 진실이되, 두 가지는 오피스 것을 남긴다.
 *  · 전사에 아예 없는 종류 — 권한 요청·게이트·오류
 *  · 전사보다 새것 — 진행 중인 턴. CLI 가 파일에 쓰기 전에 맞추면
 *    방금 stdout 으로 받은 글이 사라졌다 돌아와서 눈에는 깜빡임으로 보인다.
 */
export function mergeLog(conv, local, cap = 600) {
  const newest = conv.reduce((m, e) => Math.max(m, e.at ?? 0), 0)
  const keep = (local ?? []).filter(e => !CONV_KINDS.has(e.kind) || (e.at ?? 0) > newest)
  return [...conv, ...keep].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).slice(-cap)
}
