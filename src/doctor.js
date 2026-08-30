// 클로드가 업데이트되면 우리가 붙잡고 있던 것이 바뀔 수 있다.
// 무엇이 깨졌는지 한눈에 보여준다.   실행:  npm run doctor
import { spawnSync } from 'node:child_process'
import { claudeBin, claudeBinInfo } from './claude-bin.js'
import { appDir, searchedPaths } from './app-paths.js'
import { existsSync, readFileSync, globSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildArgs } from './claude-args.js'
import { indexSessions } from './sessions.js'
import { authStatus, LOGIN_CMD } from './auth-check.js'

const OK = '\x1b[32m✓\x1b[0m', WARN = '\x1b[33m!\x1b[0m', BAD = '\x1b[31m✗\x1b[0m'
let bad = 0, warn = 0
const ok = m => console.log(`  ${OK} ${m}`)
const nope = (m, why) => { bad++; console.log(`  ${BAD} ${m}${why ? `\n      ${why}` : ''}`) }
const soft = (m, why) => { warn++; console.log(`  ${WARN} ${m}${why ? `\n      ${why}` : ''}`) }

console.log('\n픽셀 오피스 점검\n')

// ── 1. claude 실행 파일 ────────────────────────────────
console.log('클로드 코드')
{
  const major = Number(process.versions.node.split('.')[0])
  const plat = process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? '윈도우' : process.platform
  major >= 24 ? ok(`${plat} · Node ${process.version}`)
    : major >= 22 ? soft(`${plat} · Node ${process.version}`, 'Node 24 이상을 권합니다 — 22 에서는 실험 기능 경고가 뜹니다')
    : nope(`Node ${process.version} 은 너무 낮습니다`, 'Node 22 이상이 필요합니다 (fs.globSync)')
}
{
  const b = claudeBinInfo()
  b.found ? ok(`claude 실행 파일 — ${b.path}`)
          : nope('claude 를 PATH 에서 못 찾았습니다', 'PO_CLAUDE_BIN 으로 직접 알려줄 수 있습니다')
}
const ver = spawnSync(claudeBin(), ['--version'], { encoding: 'utf8' })
if (ver.error) {
  nope('claude 를 찾을 수 없습니다', String(ver.error.message))
} else {
  ok(`설치됨 — ${ver.stdout.trim()}`)
}

// ── 2. 우리가 쓰는 플래그 ──────────────────────────────
// --help 에 없어도 동작하는 숨은 플래그가 있으므로, 실제로 넘겨서 확인한다
console.log('\n명령줄 플래그 (하나라도 빠지면 캐릭터가 안 뜹니다)')
// 목록을 손으로 베껴 적었더니 buildArgs 가 --mcp-config 를 넣기 시작한 걸 놓쳤다.
// 베끼지 말고 buildArgs 가 실제로 만든 인자에서 뽑는다.
const PROBE = buildArgs({
  name: '점검', model: 'claude-sonnet-5', effort: 'low',
  sessionId: '00000000-0000-0000-0000-000000000000',
  gate: { file: 'x' },
})
const FLAGS = []
const seenFlag = new Set()
for (let i = 0; i < PROBE.length; i++) {
  const tok = PROBE[i]
  if (!tok.startsWith('--')) continue
  const nameOnly = tok.split('=')[0]
  if (seenFlag.has(nameOnly)) continue   // --plugin-dir 는 플러그인 개수만큼 반복된다
  seenFlag.add(nameOnly)
  // 값 없는 플래그(--verbose)와 = 로 붙인 것(--setting-sources=...)은 토큰 하나로 둔다
  const next = PROBE[i + 1]
  const pair = tok.includes('=') || next === undefined || next.startsWith('--') ? [tok] : [tok, next]
  // 존재만 확인하면 되므로 진짜 office MCP 는 띄우지 않는다 (핸드셰이크 기다리다 늘어진다)
  if (nameOnly === '--mcp-config') pair[1] = JSON.stringify({ mcpServers: {} })
  FLAGS.push(pair)
}
if (!ver.error) {
  for (const f of FLAGS) {
    const r = spawnSync(claudeBin(), ['--output-format', 'stream-json', '--input-format', 'stream-json', ...f],
      { encoding: 'utf8', input: '', timeout: 15000 })
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    if (/unknown option|unknown argument/i.test(out)) {
      nope(`${f[0]} 이 없어졌습니다`, out.split('\n').find(l => /unknown/i.test(l)))
    } else ok(f[0])
  }
  // --bare 는 절대 쓰면 안 된다 (스킬·훅·MCP 자동 발견을 전부 끈다)
  const args = buildArgs({ name: 'x' })
  args.includes('--bare') ? nope('--bare 가 명령줄에 들어갔습니다') : ok('--bare 없음 (그대로 유지)')
}

// ── 3. 대화 파일 ───────────────────────────────────────
console.log('\n대화 파일 (~/.claude/projects)')
const PROJ = join(homedir(), '.claude', 'projects')
// 앞뒤 몇백 줄 보자고 통째로 읽었더니 최근 8개 합이 148MB 였다 (단일 62MB).
// sessions.js 와 같은 이유로 앞뒤 일부만 읽는다. 판정에 쓰는 필드는 전부 앞이나 뒤에 있다.
const HEAD_BYTES = 256 * 1024
const TAIL_BYTES = 1024 * 1024   // ai-title·agent-name 은 뒤에 덧붙으므로 꼬리를 넉넉히 본다

/** 파일의 [from, from+len) 구간을 줄 단위로 파싱한다. 잘린 양끝 줄은 버린다 */
function* chunkLines(fd, from, len, size) {
  if (len <= 0) return
  const buf = Buffer.alloc(len)
  const n = readSync(fd, buf, 0, len, from)
  const lines = buf.subarray(0, n).toString('utf8').split('\n')
  if (from > 0) lines.shift()          // 가운데부터 읽었으면 첫 줄이 잘려 있다
  if (from + n < size) lines.pop()     // 끝까지 안 읽었으면 마지막 줄이 잘려 있다
  for (const line of lines) {
    if (!line.trim()) continue
    try { yield JSON.parse(line) } catch { /* 잘린 줄은 넘긴다 */ }
  }
}

if (!existsSync(PROJ)) {
  nope('폴더가 없습니다', PROJ)
} else {
  const files = globSync(join(PROJ, '*', '*.jsonl'))
    .map(p => { try { return { p, m: statSync(p).mtimeMs } } catch { return null } })
    .filter(Boolean)
    .sort((a, b) => b.m - a.m).slice(0, 8)
  if (!files.length) soft('세션 파일이 하나도 없습니다 (아직 안 써본 상태면 정상)')
  else {
    const seen = new Set()
    for (const { p } of files) {
      // 점검 도중 파일이 사라지거나 권한이 없어도 요약까지는 찍어야 한다
      let fd
      try {
        fd = openSync(p, 'r')
        const size = statSync(p).size
        const from = Math.max(0, size - TAIL_BYTES)
        // 앞뒤를 같이 본다 — ai-title·agent-name 은 뒤쪽에 덧붙는다
        const chunks = from === 0
          ? [chunkLines(fd, 0, size, size)]
          : [chunkLines(fd, 0, HEAD_BYTES, size), chunkLines(fd, from, size - from, size)]
        for (const chunk of chunks) {
          for (const o of chunk) {
            if (o.type) seen.add(o.type)
            if (o.cwd) seen.add('cwd')
          }
        }
      } catch {} finally {
        if (fd !== undefined) try { closeSync(fd) } catch {}
      }
    }
    seen.has('cwd') ? ok('cwd — 실제 작업 폴더를 읽을 수 있음')
      : nope('cwd 가 안 보입니다', '폴더 표시와 세션 인덱싱이 깨집니다')
    for (const t of ['ai-title', 'agent-name']) {
      seen.has(t) ? ok(`${t} — 세션명·주소`)
        : soft(`${t} 가 안 보입니다`, '세션 목록이 첫 프롬프트로 대신 표시됩니다')
    }
  }
}

// ── 4. 살아있는 세션 명부 ──────────────────────────────
console.log('\n살아있는 세션 명부 (~/.claude/sessions)')
const LIVE = join(homedir(), '.claude', 'sessions')
if (!existsSync(LIVE)) soft('폴더가 없습니다 (도는 세션이 없으면 정상)')
else {
  const fs2 = globSync(join(LIVE, '*.json'))
  if (!fs2.length) soft('지금 도는 세션이 없습니다')
  else {
    const rec = fs2.map(f => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return {} } })
    rec.some(r => r.name) ? ok('name — 캐릭터 주소') : soft('name 필드가 안 보입니다')
    rec.some(r => r.cwd) ? ok('cwd') : soft('cwd 필드가 안 보입니다')
  }
}

// ── 5. 데스크톱 앱 연동 (있으면 좋은 것) ────────────────
console.log('\n데스크톱 앱 연동 (없어도 동작합니다)')
{
  const dir = appDir()
  dir ? ok(`앱 데이터 폴더 — ${dir}`)
      : soft('앱 데이터 폴더를 못 찾았습니다',
             `본 자리: ${searchedPaths().join(' · ')}\n  PO_CLAUDE_APP_DIR 로 직접 알려줄 수 있습니다`)
}
const plug = globSync(join(homedir(),
  'Library/Application Support/Claude/local-agent-mode-sessions/*/*/rpm/plugin_*'))
plug.length ? ok(`도메인 스킬팩 ${plug.length}개`)
  : soft('스킬팩 경로를 못 찾았습니다', '슬래시 명령이 줄어들 뿐 동작에는 지장 없습니다')
const recs = globSync(join(homedir(),
  'Library/Application Support/Claude/claude-code-sessions/*/*/local_*.json'))
recs.length ? ok(`앱 세션 레코드 ${recs.length}개`) : soft('앱 세션 제목을 못 읽습니다')

// 앱 목록의 '마지막 활동' 을 우리가 갱신한다. 앱이 형식을 바꾸면 조용히 안 먹으므로
// 여기서 모양을 확인한다 — 필요한 건 cliSessionId(세션 짝짓기)와 lastActivityAt(숫자) 둘뿐이다
if (recs.length) {
  // cliSessionId 가 없는 레코드는 정상이다 — 앱에서 만들었지만 아직 CLI 세션이 안 생긴 것.
  // 우리가 짝지을 수 있는 레코드만 놓고 형식을 본다
  let 짝 = 0, 시각 = 0, 턴 = 0
  for (const r of recs) {
    try {
      const d = JSON.parse(readFileSync(r, 'utf8'))
      if (typeof d.cliSessionId !== 'string') continue
      짝++
      if (typeof d.lastActivityAt === 'number') 시각++
      if (typeof d.completedTurns === 'number') 턴++
    } catch {}
  }
  if (!짝) soft('CLI 세션과 짝지어진 앱 레코드가 없습니다', '앱에서 대화를 한 번 해보면 생깁니다')
  else if (시각 === 짝) ok(`앱 레코드 형식 그대로 — 짝 ${짝}개, 날짜 갱신 가능${턴 === 짝 ? ' (턴 수도)' : ''}`)
  else nope(`앱 레코드에 lastActivityAt 이 없습니다 (${시각}/${짝})`,
            'src/app-record.js 가 날짜를 못 올립니다. 앱 목록이 옛 날짜로 멈춥니다')
}

// ── 5.5 로그인 ─────────────────────────────────────────
// 여기가 막히면 캐릭터 채팅창에 "please run /login" 만 뜬다. 그런데 그 /login 은
// 대화형 터미널 전용이라 우리 채팅창에 쳐 봐야 같은 자리로 돌아온다.
// 처음 받은 사람이 제일 많이 걸리는 벽이라 doctor 가 먼저 물어본다.
console.log('\n로그인')
{
  const a = authStatus()
  if (a.state === 'in') ok(a.text)
  else if (a.state === 'unknown') soft(`확인할 수 없습니다 — ${a.text}`)
  else {
    nope('로그인돼 있지 않습니다',
      `터미널에서 \x1b[1m${LOGIN_CMD}\x1b[0m 을 한 번 돌리세요.\n` +
      '      오피스 채팅창의 /login 은 안 됩니다 — 캐릭터는 대화형 모드가 아닙니다.\n' +
      '      창을 대신 띄워 드리려면: \x1b[1mnpm run login\x1b[0m')
  }
}

// ── 6. 우리 쪽 자산 ────────────────────────────────────
console.log('\n프로젝트 자산')
for (const f of ['public/assets/kenney-indoor/tiles.png', 'public/assets/kenney-char/tiles.png',
                 'src/office-plugin/hooks/hooks.json', 'src/office-mcp.cjs']) {
  existsSync(f) ? ok(f) : nope(`${f} 이 없습니다`)
}

// ── 7. 세션 인덱서가 실제로 도는가 ─────────────────────
console.log('\n세션 인덱서')
try {
  const t0 = Date.now()
  const list = indexSessions({ limit: 200 })
  const named = list.filter(s => s.named).length
  ok(`세션 ${list.length}개 / ${Date.now() - t0}ms / 이름 붙은 것 ${named}개`)
  if (list.length && !named) soft('이름이 붙은 세션이 없습니다', 'ai-title 형식이 바뀌었을 수 있습니다')
} catch (e) {
  nope('인덱싱이 실패했습니다', String(e.message))
}

console.log(
  bad ? `\n\x1b[31m${bad}개가 깨졌습니다.\x1b[0m ${warn ? `(경고 ${warn}개) ` : ''}위 항목을 고쳐야 합니다.\n`
      : warn ? `\n\x1b[33m문제 없음 — 경고 ${warn}개.\x1b[0m 동작에는 지장 없습니다.\n`
      : '\n\x1b[32m전부 정상입니다.\x1b[0m\n')
process.exit(bad ? 1 : 0)
