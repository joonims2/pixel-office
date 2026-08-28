// npm 스크립트에서 흔히 쓰는 `VAR=1 node x` 는 윈도우 cmd.exe 에서 안 먹는다
// (VAR=1 을 명령어 이름으로 읽는다). cross-env 같은 걸 넣지 않고 노드로 해결한다.
//
//   node scripts/with-env.mjs PO_DEV=1 src/server.js
//   node scripts/with-env.mjs PO_E2E=1 --test test/e2e.test.js
//
// 앞쪽의 NAME=VALUE 들을 환경변수로 세우고 나머지를 node 에 그대로 넘긴다.
import { spawn } from 'node:child_process'

const rest = process.argv.slice(2)
const env = { ...process.env }
while (rest.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[0])) {
  const [k, ...v] = rest.shift().split('=')
  env[k] = v.join('=')
}
if (!rest.length) {
  console.error('쓰는 법: node scripts/with-env.mjs NAME=VALUE... <노드에 넘길 것>')
  process.exit(2)
}

const child = spawn(process.execPath, rest, { stdio: 'inherit', env })
child.on('exit', (code, sig) => process.exit(sig ? 1 : code ?? 0))
child.on('error', e => { console.error(e.message); process.exit(1) })
