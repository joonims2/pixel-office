// 사용자 앞에 터미널 창을 하나 띄우고, 명령을 쳐 둔 채 엔터를 기다린다.
//
// 왜 필요한가 — 오피스는 claude 를 프로그램 모드(stream-json)로 띄운다.
// `/login` 은 브라우저를 열고 사람이 돌아오기를 기다리는 대화형 흐름이라
// 그 모드에는 들어설 자리가 없다. 그래서 CLI 는 "please run /login" 이라는
// 글만 흘려보내고, 우리 채팅창에 /login 을 쳐도 같은 비대화형 세션으로 들어간다.
// 로그인은 오피스 밖에서 한 번 해야 하고, 그 "밖" 을 우리가 열어 준다.
//
// 실행까지 해 버리지 않고 엔터를 기다리는 이유는, 무엇이 돌아갈지 사용자가
// 먼저 읽을 수 있어야 하기 때문이다. 남의 컴퓨터에서 창이 뜨자마자 뭔가 도는 건 곤란하다.

import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 셸에 넘길 때 홑따옴표를 안전하게 감싼다 (POSIX) */
const sq = s => `'${String(s).replace(/'/g, `'\\''`)}'`
/** AppleScript 문자열 리터럴 */
const asStr = s => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
/** PowerShell 홑따옴표 리터럴 */
const psStr = s => `'${String(s).replace(/'/g, "''")}'`

/**
 * 실행 파일이 없으면 spawn 은 던지지 않고 'error' 이벤트를 비동기로 낸다.
 * 그걸 안 받으면 처리되지 않은 error 로 서버가 통째로 죽는다 —
 * 하필 터미널을 못 띄우는 컴퓨터에서만 죽으니 알아채기도 어렵다.
 * 그래서 잠깐 기다렸다가 성패를 알려 준다.
 */
function launch(bin, args, how) {
  return new Promise(resolve => {
    let done = false
    const finish = v => { if (!done) { done = true; resolve(v) } }
    let child
    try {
      child = spawn(bin, args, { detached: true, stdio: 'ignore' })
    } catch (e) {
      return finish({ ok: false, why: String(e?.message ?? e) })
    }
    child.once('error', e => finish({ ok: false, why: String(e?.message ?? e) }))
    child.unref()
    // 이만큼 조용하면 떴다고 본다. 창이 실제로 그려질 때까지 기다릴 방법은 없다
    setTimeout(() => finish({ ok: true, how }), 400)
  })
}

/**
 * @param {string} cmd  사용자가 엔터를 눌렀을 때 돌아갈 명령
 * @param {string} note 창 맨 위에 띄울 한 줄
 * @returns {Promise<{ok: true, how: string} | {ok: false, why: string}>}
 */
export async function openTerminal(cmd, note = '') {
  const p = process.platform
  try {
    if (p === 'win32') return await win(cmd, note)
    if (p === 'darwin') return await mac(cmd, note)
    return await linux(cmd, note)
  } catch (e) {
    return { ok: false, why: String(e?.message ?? e) }
  }
}

async function win(cmd, note) {
  // 명령을 -Command 에 문자열로 밀어 넣으면 cmd.exe → powershell 로 두 번 파싱되면서
  // 따옴표가 깨진다. 파일로 떨궈서 -File 로 넘기면 그 문제가 통째로 사라진다.
  //
  // BOM 을 붙이는 이유 — PowerShell 5.1(윈도우 기본)은 BOM 없는 파일을 시스템 코드페이지로
  // 읽는다. 한글이 깨져서 안내가 무슨 말인지 알 수 없게 된다.
  // ExecutionPolicy Bypass — 기본 정책이 .ps1 실행을 막는 컴퓨터가 흔하다.
  const script = '\uFEFF' + [
    '$OutputEncoding = [Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `Write-Host ${psStr(note)} -ForegroundColor Cyan`,
    `Write-Host ''`,
    `Write-Host ${psStr('  ' + cmd)} -ForegroundColor Yellow`,
    `Write-Host ''`,
    `Read-Host '계속하려면 Enter 를 누르세요'`,
    cmd,
    `Write-Host ''`,
    `Write-Host '끝났습니다. 오피스 서버를 다시 켜세요 (npm start).' -ForegroundColor Cyan`,
  ].join('\r\n')

  const file = join(tmpdir(), `pixel-office-login-${process.pid}-${Date.now()}.ps1`)
  writeFileSync(file, script, 'utf8')

  // start 로 새 창을 띄운다. 두 번째 인자 '' 는 창 제목 자리 — 비워 두지 않으면
  // start 가 뒤따르는 경로를 제목으로 먹어 버린다.
  return launch('cmd.exe', ['/c', 'start', '', 'powershell',
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-File', file], 'PowerShell 창')
}

async function mac(cmd, note) {
  // do script 는 새 탭에서 셸을 돌린다. read 가 엔터를 기다린다.
  const inner = `clear; printf '%s\\n\\n  %s\\n\\n' ${sq(note)} ${sq(cmd)}; ` +
                `printf '계속하려면 Enter 를 누르세요: '; read _; ${cmd}`
  return launch('osascript', [
    '-e', `tell application "Terminal" to do script ${asStr(inner)}`,
    '-e', 'tell application "Terminal" to activate',
  ], '터미널 창')
}

async function linux(cmd, note) {
  const inner = `printf '%s\\n\\n  %s\\n\\n' ${sq(note)} ${sq(cmd)}; ` +
                `printf '계속하려면 Enter 를 누르세요: '; read _; ${cmd}; exec bash`
  // 배포판마다 터미널이 다르다. 있는 것부터 써 본다.
  // 예전엔 try/catch 로 감쌌는데, 없는 실행 파일은 던지지 않고 error 이벤트를 내므로
  // 첫 후보에서 늘 '성공' 으로 빠져나가 나머지를 아예 안 봤다
  for (const [bin, args] of [
    ['x-terminal-emulator', ['-e', 'bash', '-lc', inner]],
    ['gnome-terminal', ['--', 'bash', '-lc', inner]],
    ['konsole', ['-e', 'bash', '-lc', inner]],
    ['xterm', ['-e', 'bash', '-lc', inner]],
  ]) {
    const r = await launch(bin, args, bin)
    if (r.ok) return r
  }
  return { ok: false, why: '띄울 수 있는 터미널을 못 찾았습니다' }
}
