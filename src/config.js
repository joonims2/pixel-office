// 런타임 설정 — 네트워크 개방 토글·토큰·직원실 좌석 수. UI 에서 바꾼다.
import { readFileSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { STATE_DIR } from './paths.js'
import { writeJson } from './atomic.js'

const FILE = join(STATE_DIR, 'config.json')

// seats = 새 방의 기본 좌석 수, seatsByCwd = 폴더별로 따로 정한 값
// decor = 사용자가 놓은 가구. 방 열쇠(폴더 경로 | 'boss' | 'vacant:N' | '*') → [{id, x, y}]
//
// 처음 켜면 대표님실에 전자시계를 하나 걸어 둔다. 예약이 "몇 시에 돈다" 로 말하는데
// 사무실에 시계가 없으면 지금이 몇 시인지 알 방법이 없다. 치우고 싶으면 지우개로 지운다.
// decor 를 통째로 비워 둔 설정(decor: {})은 이 기본값을 안 받는다 — 일부러 비운 것이므로.
const DEFAULTS = {
  lanEnabled: false, token: null, seats: 6, seatsByCwd: {},
  decor: { boss: [{ id: 'clock', x: 40, y: 8 }] },
}

let cache = null

export function get() {
  if (cache) return cache
  let data = {}
  if (existsSync(FILE)) {
    try { data = JSON.parse(readFileSync(FILE, 'utf8')) } catch {}
  }
  cache = { ...DEFAULTS, ...data }
  if (!cache.token) { cache.token = newToken(); save(cache) }
  return cache
}

export function set(patch) {
  const next = { ...get(), ...patch }
  save(next)
  cache = next
  return next
}

export function regenerateToken() {
  return set({ token: newToken() }).token
}

function newToken() {
  // 사람이 옮겨 적기 쉽게 — 헷갈리는 글자 뺀 8자
  const A = 'abcdefghjkmnpqrstuvwxyz23456789'
  return [...randomBytes(8)].map(b => A[b % A.length]).join('')
}

function save(v) {
  writeJson(FILE, v)
}
