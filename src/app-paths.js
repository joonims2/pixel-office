// 클로드 데스크톱 앱이 자기 데이터를 두는 곳.
//
// 운영체제마다 자리가 다르다. 예전엔 macOS 자리만 박혀 있어서 윈도우에서는
// 세션 제목도, 앱 목록 날짜 갱신도, 세션 옮겨감 감지도 전부 조용히 안 됐다.
// 후보를 늘어놓고 실제로 있는 것을 쓴다 — 앱을 안 깔았으면 null 이고,
// 그때는 그 기능만 빠질 뿐 오피스는 그대로 돈다.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 있을 법한 자리들. 위에서부터 찾는다 */
function candidates() {
  const home = homedir()
  const out = []
  // 사용자가 직접 알려주면 그게 우선 — 흔치 않은 설치 자리를 위한 탈출구
  if (process.env.PO_CLAUDE_APP_DIR) out.push(process.env.PO_CLAUDE_APP_DIR)
  if (process.platform === 'darwin') {
    out.push(join(home, 'Library', 'Application Support', 'Claude'))
  } else if (process.platform === 'win32') {
    // 일렉트론 앱은 보통 APPDATA(로밍) 에 둔다. 못 찾으면 LOCALAPPDATA 도 본다
    if (process.env.APPDATA) out.push(join(process.env.APPDATA, 'Claude'))
    if (process.env.LOCALAPPDATA) out.push(join(process.env.LOCALAPPDATA, 'Claude'))
    out.push(join(home, 'AppData', 'Roaming', 'Claude'))
  } else {
    out.push(join(home, '.config', 'Claude'))
  }
  return out
}

let cached
/** 데스크톱 앱 데이터 폴더. 없으면 null */
export function appDir() {
  if (cached !== undefined) return cached
  cached = candidates().find(p => { try { return existsSync(p) } catch { return false } }) ?? null
  return cached
}

/**
 * 앱 데이터 폴더 아래의 glob 패턴.
 * globSync 는 어느 OS 에서나 '/' 를 구분자로 받으므로 여기서만 '/' 를 쓴다.
 */
export function appGlob(...parts) {
  const dir = appDir()
  return dir ? [dir.replaceAll('\\', '/'), ...parts].join('/') : null
}

/** 어디를 봤는지 — doctor 가 사람에게 보여준다 */
export function searchedPaths() { return candidates() }
