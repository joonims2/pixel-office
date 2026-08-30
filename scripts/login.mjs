#!/usr/bin/env node
// 로그인용 터미널 창을 띄운다. 오피스 안에서는 /login 을 돌릴 수 없기 때문이다
// (캐릭터는 stream-json 프로그램 모드라 대화형 흐름이 들어설 자리가 없다).
import { openTerminal } from '../src/open-terminal.js'
import { authStatus, LOGIN_CMD } from '../src/auth-check.js'

const a = authStatus()
if (a.state === 'in') {
  console.log(`\n  이미 로그인돼 있습니다 — ${a.text}\n`)
  process.exit(0)
}

const r = await openTerminal(LOGIN_CMD, '픽셀 오피스 — 클로드 코드 로그인')
if (r.ok) {
  console.log(`\n  ${r.how} 을 띄웠습니다. 그 창에서 Enter 를 누르세요.`)
  console.log(`  로그인이 끝나면 오피스 서버를 다시 켜세요 (npm start).\n`)
} else {
  console.log(`\n  창을 못 띄웠습니다 — ${r.why}`)
  console.log(`  터미널에서 직접 돌려 주세요:\n\n      ${LOGIN_CMD}\n`)
  process.exit(1)
}
