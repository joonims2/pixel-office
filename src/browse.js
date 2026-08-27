// 브라우저는 파일시스템을 못 읽으므로 서버가 폴더 목록을 준다.
// 홈 디렉터리 밖으로는 나가지 않는다.
import { readdirSync, existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, join, dirname, sep } from 'node:path'

const HOME = homedir()

function confine(p) {
  const abs = resolve(p || HOME)
  if (abs !== HOME && !abs.startsWith(HOME + sep)) return HOME
  return abs
}

export function listDirs(requested, { showHidden = false } = {}) {
  const path = confine(requested)
  let entries = []
  try {
    entries = readdirSync(path, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .filter(d => showHidden || !d.name.startsWith('.'))
      .map(d => {
        const full = join(path, d.name)
        return { name: d.name, path: full, hasClaudeDir: existsSync(join(full, '.claude')) }
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
  } catch {
    entries = []
  }
  const parent = path === HOME ? null : dirname(path)
  return { path, parent, home: HOME, entries }
}

export function isUsableDir(p) {
  try {
    const abs = confine(p)
    return abs === resolve(p) && statSync(abs).isDirectory()
  } catch {
    return false
  }
}
