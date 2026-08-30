// 로그인이 돼 있는가.
//
// 오피스는 claude 를 프로그램 모드로 띄우기 때문에, 로그인이 안 돼 있으면
// 캐릭터 채팅창에 "please run /login" 이라는 글만 뜬다. 그런데 그 /login 은
// 대화형 터미널에서만 도는 것이라, 우리 채팅창에 쳐 넣어도 같은 자리로 되돌아온다.
// 처음 받은 사람은 이 벽에 부딪히면 어디가 문제인지 알 방법이 없다 —
// 그래서 우리가 먼저 물어보고, 아니면 무엇을 해야 하는지 짚어 준다.

import { spawnSync } from 'node:child_process'
import { claudeBin } from './claude-bin.js'

export const LOGIN_CMD = 'claude auth login'

/**
 * @returns {{state: 'in'|'out'|'unknown', text: string}}
 *   in      로그인 돼 있다
 *   out     안 돼 있다 — LOGIN_CMD 를 돌려야 한다
 *   unknown 물어볼 수 없었다 (claude 가 없거나, 이 버전에 auth 하위 명령이 없다)
 */
export function authStatus({ timeout = 10_000 } = {}) {
  let bin
  try { bin = claudeBin() } catch { return { state: 'unknown', text: 'claude 를 찾지 못했습니다' } }
  if (!bin) return { state: 'unknown', text: 'claude 를 찾지 못했습니다' }

  const r = spawnSync(bin, ['auth', 'status'], { encoding: 'utf8', timeout })
  if (r.error) return { state: 'unknown', text: String(r.error.message) }

  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim()
  // 이 버전에 auth 하위 명령이 아예 없으면 사용법이 튀어나온다 — 모르는 것으로 둔다
  if (/unknown command|Usage: claude \[/i.test(out)) {
    return { state: 'unknown', text: '이 CLI 버전에는 `claude auth` 가 없습니다' }
  }

  // 요즘 CLI 는 JSON 을 준다. 글자를 정규식으로 더듬는 것보다 이쪽이 확실하다.
  // 답에는 메일 주소도 들어 있으니 그건 밖으로 안 내보낸다
  try {
    const j = JSON.parse(out)
    if (typeof j.loggedIn === 'boolean') {
      return j.loggedIn
        ? { state: 'in', text: `로그인됨${j.authMethod ? ` (${j.authMethod})` : ''}` }
        : { state: 'out', text: '로그인돼 있지 않습니다' }
    }
  } catch { /* JSON 이 아니면 아래 글자 검사로 */ }

  if (r.status !== 0) return { state: 'out', text: out || '로그인돼 있지 않습니다' }
  if (/not logged in|logged out|로그인.*(안|되지 않)|please run|\/login/i.test(out)) {
    return { state: 'out', text: out }
  }
  return { state: 'in', text: '로그인됨' }
}

/** 캐릭터가 흘린 글이 "로그인 좀 해라" 인가 — 실행 중에도 알아채려고 */
export function looksLikeLoginPrompt(text) {
  if (!text) return false
  return /please run \/login|\/login\b.*(sign in|로그인)|run `?\/login/i.test(String(text))
}
