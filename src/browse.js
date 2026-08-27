// 브라우저는 파일시스템을 못 읽으므로 서버가 폴더 목록을 준다.
// 홈 디렉터리 밖으로는 나가지 않는다.
import { readdirSync, existsSync, statSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, join, dirname, sep } from 'node:path'

// 홈 자체가 링크인 환경이 있다. 여기서 안 풀면 아래 접두사 검사가 통째로 어긋난다.
const HOME = real(homedir()) || homedir()

// resolve() 는 문자열만 정규화하고 링크를 안 따라가는데 readdirSync/statSync 는 따라간다.
// 그 틈 때문에 홈 안에 `ln -s /etc ~/x` 하나만 있으면 홈 밖이 그대로 열렸다.
// 경계 검사는 전부 realpath 로 한다.
function real(p) {
  try { return realpathSync(resolve(p)) } catch { return null }
}

function inHome(abs) {
  return abs === HOME || abs.startsWith(HOME + sep)
}

function confine(p) {
  const abs = real(p || HOME)
  // 아직 없는 경로는 예전처럼 문자열로만 판정한다 — 여기서 홈으로 폴백하면
  // 오타 하나에 탐색기가 조용히 홈으로 점프해 버린다.
  if (!abs) {
    const guess = resolve(p || HOME)
    return inHome(guess) ? guess : HOME
  }
  return inHome(abs) ? abs : HOME
}

// Dirent 의 타입은 lstat 기준이라 폴더를 가리키는 링크가 목록에서 통째로 빠졌었다.
// 홈 밖을 가리키는 링크는 어차피 confine() 이 튕기므로 목록에도 안 올린다 —
// 보이는데 못 들어가는 폴더가 생기면 그게 더 헷갈린다.
// 깨진 링크 하나 때문에 폴더 전체가 비지 않도록 예외는 링크별로 삼킨다.
function isDirEntry(path, d) {
  if (d.isDirectory()) return true
  if (!d.isSymbolicLink()) return false
  try {
    const target = real(join(path, d.name))
    return !!target && inHome(target) && statSync(target).isDirectory()
  } catch {
    return false
  }
}

export function listDirs(requested, { showHidden = false } = {}) {
  const path = confine(requested)
  let entries = []
  try {
    entries = readdirSync(path, { withFileTypes: true })
      .filter(d => isDirEntry(path, d))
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
    // resolve(p) 와 비교하면 홈 안에 머무는 정상 링크(~/code/foo -> ~/dev/foo)까지
    // 거부돼서 server.js 의 addNew 가 멀쩡한 폴더를 '쓸 수 없다' 고 막는다.
    return abs === real(p) && statSync(abs).isDirectory()
  } catch {
    return false
  }
}
