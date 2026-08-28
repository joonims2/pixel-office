// 데스크톱 앱의 세션 목록 기록.
//
// 대화 내용은 ~/.claude/projects/<폴더>/<세션ID>.jsonl 에 쌓이지만,
// 앱의 세션 목록이 보여주는 '마지막 활동' 은 완전히 다른 파일에서 온다.
// 오피스는 그 파일을 세션명 가져올 때 읽기만 하고 쓰지 않았다 —
// 그래서 오피스가 몇 주째 돌린 세션이 앱 목록에는 3주 전 날짜로 멈춰 있었다.
// (실측: Instagram Reels — 앱 08-07 16:03 / 실제 대화 08-28 01:17, 20일 차이)
//
// 남의 앱 저장소라 조심해서 만진다.
//  · 우리가 아는 모양(cliSessionId + lastActivityAt)일 때만 건드린다
//  · 두 필드만 바꾸고 나머지는 원본 그대로 되쓴다
//  · 앱이 쓰는 압축 JSON 형식을 그대로 지킨다 (round-trip 이 바이트 단위로 같음을 확인함)
//  · tmp → rename 이라 앱이 반쯤 쓰인 파일을 읽는 일이 없다
import { globSync, readFileSync, statSync } from 'node:fs'
import { writeJson } from './atomic.js'
import { appGlob } from './app-paths.js'
import { transcriptPath } from './transcript.js'

const RECORDS = appGlob('claude-code-sessions', '*', '*', 'local_*.json')

// 파일명이 앱 쪽 id 라 내용을 봐야 찾을 수 있다. 턴마다 27개를 다시 파싱할 이유는 없다
const pathCache = new Map()   // cliSessionId -> 파일 경로

/** cliSessionId 로 앱 기록을 찾는다 */
export function findRecord(cliSessionId) {
  if (!cliSessionId) return null
  const cached = pathCache.get(cliSessionId)
  if (cached) {
    try {
      const data = JSON.parse(readFileSync(cached, 'utf8'))
      if (data.cliSessionId === cliSessionId) return { path: cached, data }
    } catch {}
    pathCache.delete(cliSessionId)
  }
  if (!RECORDS) return null           // 앱을 안 깔았으면 갱신할 기록도 없다
  let files = []
  try { files = globSync(RECORDS) } catch { return null }
  for (const path of files) {
    try {
      const data = JSON.parse(readFileSync(path, 'utf8'))
      if (data.cliSessionId === cliSessionId) { pathCache.set(cliSessionId, path); return { path, data } }
    } catch {}
  }
  return null
}

/**
 * 마지막 활동 시각을 지금으로 올린다. 턴을 하나 끝냈으면 turns 로 알려준다.
 * @returns {boolean} 실제로 고쳤으면 true
 */
export function touch(cliSessionId, { at = Date.now(), turn = false } = {}) {
  const hit = findRecord(cliSessionId)
  if (!hit) return false
  const { path, data } = hit
  // 모양이 우리가 아는 것과 다르면 손대지 않는다 — 앱이 바뀐 것이므로 doctor 가 잡는다
  if (typeof data.lastActivityAt !== 'number') return false
  if (data.lastActivityAt >= at && !turn) return false

  const next = { ...data, lastActivityAt: at }
  if (turn && typeof data.completedTurns === 'number') next.completedTurns = data.completedTurns + 1
  try {
    writeJson(path, next, { compact: true })
    return true
  } catch {
    return false
  }
}

/**
 * 밀린 날짜를 전사 파일 시각으로 한 번 채운다.
 * touch() 는 앞으로의 턴만 올리므로, 이미 벌어진 차이(실측 최대 20일)는 그대로 남는다.
 * 대화 파일이 마지막으로 바뀐 시각이 곧 그 세션의 마지막 활동이다.
 * 턴 수는 모르므로 건드리지 않는다 — 아는 것만 고친다.
 */
export function backfill(cliSessionId) {
  const path = transcriptPath(cliSessionId)
  if (!path) return false
  try {
    return touch(cliSessionId, { at: statSync(path).mtimeMs })
  } catch {
    return false
  }
}

/**
 * 이 세션이 옮겨간 뒤 세션을 찾는다.
 *
 * 대화를 **다시 이어받을 때** (앱에서 다시 열거나 이어서 할 때) 새 세션 파일이 생긴다.
 * 그때 지금까지의 맥락을 들고 넘어가므로, 맥락이 이미 압축돼 있었다면
 * 새 파일의 첫 줄이 압축 요약으로 보인다 — 그래서 압축이 원인처럼 착각하기 쉽다.
 * 실측으로 갈랐다:
 *   압축 자체는 같은 파일 안에서 처리된다 (1c87efdc 가 11번 압축, 전부 같은 파일).
 *   b48692a6 은 2852줄째에 압축하고도 969줄을 같은 파일에 더 썼고,
 *   새 파일 e71f965c 은 그 마지막 대화 **25초 뒤**에 생겼다.
 *
 * 앱은 새 세션을 따라가지만 오피스는 명부에 적힌 옛 세션 ID 를 계속 붙잡는다.
 * 그러면 같은 캐릭터인 줄 알았던 것이 실은 두 갈래로 갈라져 각자 흘러간다.
 * 앱 레코드가 priorCliSessionIds 로 그 사슬을 들고 있으므로 그걸 거슬러 찾는다.
 */
export function successorOf(cliSessionId) {
  if (!cliSessionId) return null
  if (!RECORDS) return null           // 앱을 안 깔았으면 갱신할 기록도 없다
  if (!RECORDS) return null
  let files = []
  try { files = globSync(RECORDS) } catch { return null }
  const recs = []
  for (const path of files) {
    try { recs.push(JSON.parse(readFileSync(path, 'utf8'))) } catch {}
  }
  return followChain(recs, cliSessionId)
}

/**
 * 레코드 목록에서 사슬을 끝까지 따라간다. 여러 번 갈아탔을 수 있다.
 * 앱 폴더를 안 읽으므로 이 규칙만 따로 검사할 수 있다.
 */
export function followChain(recs, cliSessionId) {
  const step = id => recs.find(r => Array.isArray(r.priorCliSessionIds)
    && r.priorCliSessionIds.includes(id))?.cliSessionId ?? null

  let cur = cliSessionId
  const seen = new Set([cur])
  for (;;) {
    const next = step(cur)
    if (!next || seen.has(next)) break     // 고리가 생겨도 안 돌게
    seen.add(next)
    cur = next
  }
  return cur === cliSessionId ? null : cur
}
