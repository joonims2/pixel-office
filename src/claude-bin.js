// claude 실행 파일 찾기.
//
// spawn('claude') 는 macOS 에서는 PATH 를 훑어 잘 찾지만 윈도우에서는 못 찾는다.
// 윈도우의 npm 전역 설치는 claude.cmd(배치 파일)를 만드는데, Node 의 spawn 은
// shell 없이 .cmd 를 실행하지 못한다 (EINVAL / ENOENT).
// PATH × PATHEXT 를 직접 훑어 실제 파일을 찾아 두면 shell 없이도 뜬다 —
// shell:true 는 인자에 따옴표·공백이 섞이면 조용히 깨지므로 쓰지 않는다.
import { existsSync, statSync } from 'node:fs'
import { join, delimiter } from 'node:path'

const WIN = process.platform === 'win32'

function usable(p) {
  try { return statSync(p).isFile() } catch { return false }
}

/** PATH 를 훑어 실행 파일을 찾는다. 못 찾으면 이름 그대로 (PATH 에 맡긴다) */
function which(name) {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  // 윈도우는 확장자를 붙여 봐야 한다. PATHEXT 가 없을 때를 대비해 기본값을 둔다
  const exts = WIN
    ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : ['']
  for (const dir of dirs) {
    for (const ext of exts) {
      const p = join(dir, name + ext)
      if (usable(p)) return p
    }
  }
  return null
}

let cached
/**
 * 띄울 claude 실행 파일.
 * PO_CLAUDE_BIN 으로 직접 지정할 수 있다 — 여러 버전을 두고 쓰는 경우를 위한 탈출구.
 */
export function claudeBin() {
  if (cached !== undefined) return cached
  const forced = process.env.PO_CLAUDE_BIN
  if (forced && usable(forced)) return (cached = forced)
  cached = which('claude') ?? 'claude'
  return cached
}

/** doctor 가 사람에게 보여줄 값 — 찾았는지, 어디서 찾았는지 */
export function claudeBinInfo() {
  const p = claudeBin()
  return { path: p, found: p !== 'claude' || !!which('claude') }
}
