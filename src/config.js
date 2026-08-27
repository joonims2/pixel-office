// 런타임 설정 — 네트워크 개방 토글·토큰·직원실 좌석 수. UI 에서 바꾼다.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { STATE_DIR } from './paths.js'

const FILE = join(STATE_DIR, 'config.json')

// seats = 새 방의 기본 좌석 수, seatsByCwd = 폴더별로 따로 정한 값
const DEFAULTS = { lanEnabled: false, token: null, seats: 6, seatsByCwd: {} }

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
  mkdirSync(dirname(FILE), { recursive: true })
  writeFileSync(FILE, JSON.stringify(v, null, 2), 'utf8')
}
