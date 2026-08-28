// ~/.claude/projects 의 기존 세션을 인덱싱한다.
// 폴더명은 경로를 인코딩한 것이라 한글이 대시로 뭉개져 역변환이 안 된다.
// 대신 JSONL 앞부분의 cwd 필드에서 원본 경로를 얻는다.
import { appGlob } from './app-paths.js'
import { openSync, readSync, closeSync, statSync, fstatSync, globSync, readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, basename } from 'node:path'

const PROJECTS = join(homedir(), '.claude', 'projects')
const LIVE_DIR = join(homedir(), '.claude', 'sessions')
// 앱 폴더 자리는 OS 마다 다르다 — app-paths.js 가 찾아 준다 (없으면 null)
const APP_RECORDS = appGlob('claude-code-sessions', '*', '*', 'local_*.json')

const HEAD_BYTES = 96 * 1024   // 63MB 짜리 세션도 있으므로 앞부분만 읽는다
// 세션명(ai-title)·주소(agent-name)·마지막 프롬프트는 대화가 진행되며 뒤에 덧붙는다.
// 앞부분만 읽으면 못 찾으므로 꼬리도 같이 훑는다.
const TAIL_BYTES = 256 * 1024
const cache = new Map()        // path -> { mtimeMs, entry }

/** @returns {{sessionId,cwd,title,mtime,sizeKB,isLive,liveName}[]} */
export function indexSessions({ limit = 400 } = {}) {
  const live = liveSessions()
  const titles = appTitles()

  // 같은 세션 ID 가 폴더 두 곳에 있을 수 있다 — 한글 폴더명이 대시로 뭉개지면서 갈라진다.
  // 그대로 두면 세션 목록에 같은 대화가 두 번 뜬다 (실측: 200개 중 8건).
  // 최근에 쓰인 쪽이 지금 그 세션이므로 정렬한 뒤 처음 것만 남긴다.
  const seenId = new Set()
  const files = globSync(join(PROJECTS, '*', '*.jsonl'))
    .map(p => { try { return { p, st: statSync(p) } } catch { return null } })
    .filter(Boolean)
    .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)
    .filter(({ p }) => {
      const id = basename(p, '.jsonl')
      if (seenId.has(id)) return false
      seenId.add(id)
      return true
    })
    .slice(0, limit)

  const out = []
  for (const { p, st } of files) {
    const hit = cache.get(p)
    let head
    if (hit && hit.mtimeMs === st.mtimeMs) {
      head = hit.head
    } else {
      head = readHead(p)
      cache.set(p, { mtimeMs: st.mtimeMs, head })
    }
    const sessionId = basename(p, '.jsonl')
    const l = live.get(sessionId)
    // 세션명 우선순위: 앱 레코드 제목 → 자동 생성 제목 → 살아있는 이름 → 주소 → 첫 프롬프트
    const name = titles.get(sessionId) ?? head.aiTitle ?? l?.name ?? head.agentName ?? null
    out.push({
      sessionId,
      cwd: head.cwd,
      title: name ?? head.firstPrompt ?? sessionId.slice(0, 8),
      named: Boolean(name),                       // 진짜 이름인지, 프롬프트를 대신 쓴 건지
      agentName: head.agentName ?? l?.name ?? null,
      preview: head.lastPrompt ?? head.firstPrompt ?? null,
      mtime: st.mtimeMs,
      sizeKB: Math.round(st.size / 1024),
      isLive: Boolean(l),
      liveName: l?.name ?? null,
    })
  }
  return out
}

/** 세션 인덱스의 cwd 를 집계한 최근 폴더 */
export function recentFolders({ max = 15 } = {}) {
  const agg = new Map()
  for (const s of indexSessions({ limit: 400 })) {
    if (!s.cwd) continue
    const cur = agg.get(s.cwd) ?? { path: s.cwd, sessionCount: 0, lastUsed: 0 }
    cur.sessionCount += 1
    cur.lastUsed = Math.max(cur.lastUsed, s.mtime)
    agg.set(s.cwd, cur)
  }
  return [...agg.values()]
    .filter(f => existsSync(f.path))   // 지워진 폴더는 빼고
    .sort((a, b) => b.lastUsed - a.lastUsed).slice(0, max)
}

/** 살아있는 세션 명부 (~/.claude/sessions/<pid>.json) */
export function liveSessions() {
  const m = new Map()
  let files = []
  try { files = globSync(join(LIVE_DIR, '*.json')) } catch { return m }
  for (const f of files) {
    try {
      const o = JSON.parse(readFileSync(f, 'utf8'))
      if (o.sessionId) m.set(o.sessionId, o)
    } catch {}
  }
  return m
}

// ── 내부 ──────────────────────────────────────────────

function appTitles() {
  const m = new Map()
  if (!APP_RECORDS) return m          // 앱을 안 깔았으면 제목은 그냥 없다
  let files = []
  try { files = globSync(APP_RECORDS) } catch { return m }
  for (const f of files) {
    try {
      const o = JSON.parse(readFileSync(f, 'utf8'))
      if (o.cliSessionId && o.title) m.set(o.cliSessionId, o.title)
    } catch {}
  }
  return m
}

function readHead(path) {
  let fd
  try {
    fd = openSync(path, 'r')
    // 크기는 반드시 fd 를 연 뒤에 다시 잰다. 호출부의 st.size 를 그대로 쓰면
    // glob·stat 을 400개 돌고 나서야 여기 닿는 동안 파일이 커지거나(대부분) 줄어들 수 있고,
    // 줄어든 경우 from = size - TAIL_BYTES 가 EOF 를 넘어가 꼬리를 통째로 놓친다.
    const size = fstatSync(fd).size
    let cwd = null, firstPrompt = null
    let aiTitle = null, agentName = null, lastPrompt = null
    // 꼬리 256KB 가 파일 전체를 덮는 크기면 앞부분을 통째로 다시 읽어 같은 줄을 두 번 JSON.parse 했다.
    // 인덱싱 대상 대부분이 여기 해당해서, 작은 파일은 한 번만 훑는다
    const small = size <= TAIL_BYTES

    // 앞부분 — cwd 와 첫 프롬프트
    if (!small) {
      for (const o of parseChunk(fd, 0, HEAD_BYTES, size)) {
        if (!cwd && o.cwd) cwd = o.cwd
        if (!firstPrompt) firstPrompt = extractPrompt(o)
        if (cwd && firstPrompt) break
      }
    }

    // 꼬리 — 세션명·주소·마지막 프롬프트는 뒤쪽에 덧붙는다. 나중 값이 최신이다
    // 큰 파일은 from 을 HEAD_BYTES 까지 밀면 안 된다 — 96KB 경계에 걸친 줄을 양쪽 청크가 다 버려 레코드가 통째로 사라진다
    const from = small ? 0 : size - TAIL_BYTES
    for (const o of parseChunk(fd, from, size - from, size)) {
      // cwd 는 else-if 사슬 밖에 둔다 — ai-title 같은 타입 객체가 cwd 를 들고 있어도 놓치지 않게
      if (!cwd && o.cwd) cwd = o.cwd
      if (small && !firstPrompt) firstPrompt = extractPrompt(o)
      if (o.type === 'ai-title' && o.aiTitle) aiTitle = clip(o.aiTitle)
      else if (o.type === 'agent-name' && o.agentName) agentName = String(o.agentName)
      else if (o.type === 'last-prompt' && typeof o.lastPrompt === 'string') lastPrompt = clip(o.lastPrompt)
    }

    return { cwd, firstPrompt, aiTitle, agentName, lastPrompt }
  } catch {
    return { cwd: null, firstPrompt: null, aiTitle: null, agentName: null, lastPrompt: null }
  } finally {
    if (fd !== undefined) try { closeSync(fd) } catch {}
  }
}

/** 파일의 [from, from+len) 구간을 줄 단위로 파싱한다. 잘린 양끝 줄은 버린다 */
function* parseChunk(fd, from, len, size) {
  if (len <= 0) return
  const buf = Buffer.alloc(len)
  const n = readSync(fd, buf, 0, len, from)
  const lines = buf.subarray(0, n).toString('utf8').split('\n')
  if (from > 0) lines.shift()          // 가운데부터 읽었으면 첫 줄이 잘려 있다
  if (from + n < size) lines.pop()     // 끝까지 안 읽었으면 마지막 줄이 잘려 있다
  for (const line of lines) {
    if (!line.trim()) continue
    try { yield JSON.parse(line) } catch { /* 잘린 줄은 넘긴다 */ }
  }
}

function extractPrompt(o) {
  if (o.type === 'last-prompt' && typeof o.lastPrompt === 'string') return clip(o.lastPrompt)
  if (o.type !== 'user') return null
  const c = o.message?.content
  if (typeof c === 'string') return clip(c)
  if (Array.isArray(c)) {
    for (const b of c) {
      if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) return clip(b.text)
    }
  }
  return null
}

const clip = s => s.replace(/\s+/g, ' ').trim().slice(0, 60) || null
