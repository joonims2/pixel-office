// 로스터 영속화. state/roster.json 하나만 쓴다.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { STATE_DIR } from './paths.js'

const FILE = join(STATE_DIR, 'roster.json')

export function load() {
  if (!existsSync(FILE)) return { characters: [] }
  try {
    const data = JSON.parse(readFileSync(FILE, 'utf8'))
    return { characters: Array.isArray(data.characters) ? data.characters : [] }
  } catch {
    return { characters: [] }
  }
}

export function save(state) {
  mkdirSync(dirname(FILE), { recursive: true })
  writeFileSync(FILE, JSON.stringify(state, null, 2), 'utf8')
}

export const ROSTER_PATH = FILE
