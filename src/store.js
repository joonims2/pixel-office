// 로스터 영속화. state/roster.json 하나만 쓴다.
import { readFileSync, existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { STATE_DIR } from './paths.js'
import { writeJson } from './atomic.js'

const FILE = join(STATE_DIR, 'roster.json')

export function load() {
  if (!existsSync(FILE)) return { characters: [] }
  try {
    const data = JSON.parse(readFileSync(FILE, 'utf8'))
    return { characters: Array.isArray(data.characters) ? data.characters : [] }
  } catch (e) {
    // 예전엔 파싱 실패를 조용히 삼키고 빈 로스터를 돌려줬다. 그러면 서버가 아무 말 없이
    // 텅 빈 오피스로 뜨고, 거기서 캐릭터를 하나 추가하는 순간 save() 가 한 명짜리 로스터로
    // 원본을 덮어 나머지 전원이 영구 소실됐다. 손상본을 옆으로 치워 덮어쓰기를 막고 소리를 낸다.
    const bak = `${FILE}.${Date.now()}.bak`   // 고정 .bak 이면 손상이 두 번 날 때 진짜 로스터를 덮는다
    try {
      renameSync(FILE, bak)
      console.error(`[치명] roster.json 을 읽을 수 없습니다: ${e.message}\n  손상된 파일을 ${bak} 로 옮겼습니다. 캐릭터 목록이 비어 있으니 복구 후 다시 띄우세요.`)
    } catch (e2) {
      // 권한 문제 등으로 백업이 실패해도 여기서 던지면 서버가 아예 못 뜬다 — 원래 증상보다 나쁘다.
      console.error(`[치명] roster.json 손상 + 백업 실패: ${e.message} / ${e2.message}`)
    }
    return { characters: [] }
  }
}

export function save(state) {
  writeJson(FILE, state)
}
