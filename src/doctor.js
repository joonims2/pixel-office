// 클로드가 업데이트되면 우리가 붙잡고 있던 것이 바뀔 수 있다.
// 무엇이 깨졌는지 한눈에 보여준다.   실행:  npm run doctor
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, globSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildArgs } from './claude-args.js'
import { indexSessions } from './sessions.js'

const OK = '\x1b[32m✓\x1b[0m', WARN = '\x1b[33m!\x1b[0m', BAD = '\x1b[31m✗\x1b[0m'
let bad = 0, warn = 0
const ok = m => console.log(`  ${OK} ${m}`)
const nope = (m, why) => { bad++; console.log(`  ${BAD} ${m}${why ? `\n      ${why}` : ''}`) }
const soft = (m, why) => { warn++; console.log(`  ${WARN} ${m}${why ? `\n      ${why}` : ''}`) }

console.log('\n픽셀 오피스 점검\n')

// ── 1. claude 실행 파일 ────────────────────────────────
console.log('클로드 코드')
const ver = spawnSync('claude', ['--version'], { encoding: 'utf8' })
if (ver.error) {
  nope('claude 를 찾을 수 없습니다', String(ver.error.message))
} else {
  ok(`설치됨 — ${ver.stdout.trim()}`)
}

// ── 2. 우리가 쓰는 플래그 ──────────────────────────────
// --help 에 없어도 동작하는 숨은 플래그가 있으므로, 실제로 넘겨서 확인한다
console.log('\n명령줄 플래그 (하나라도 빠지면 캐릭터가 안 뜹니다)')
const FLAGS = [
  ['--output-format', 'stream-json'], ['--input-format', 'stream-json'],
  ['--verbose'], ['--include-partial-messages'], ['--replay-user-messages'],
  ['--permission-mode', 'auto'], ['--permission-prompt-tool', 'stdio'],
  ['--setting-sources=user,project,local'], ['--thinking-display', 'omitted'],
  ['--autocompact', 'auto'], ['--name', '점검'], ['--model', 'claude-sonnet-5'],
  ['--effort', 'low'], ['--resume', '00000000-0000-0000-0000-000000000000'],
  ['--plugin-dir', '/tmp'], ['--allowedTools', 'x'],
]
if (!ver.error) {
  for (const f of FLAGS) {
    const r = spawnSync('claude', ['--output-format', 'stream-json', '--input-format', 'stream-json', ...f],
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
if (!existsSync(PROJ)) {
  nope('폴더가 없습니다', PROJ)
} else {
  const files = globSync(join(PROJ, '*', '*.jsonl'))
    .map(p => ({ p, m: statSync(p).mtimeMs })).sort((a, b) => b.m - a.m).slice(0, 8)
  if (!files.length) soft('세션 파일이 하나도 없습니다 (아직 안 써본 상태면 정상)')
  else {
    const seen = new Set()
    for (const { p } of files) {
      const lines = readFileSync(p, 'utf8').split('\n')
      // 앞뒤를 같이 본다 — ai-title·agent-name 은 뒤쪽에 덧붙는다
      for (const line of [...lines.slice(0, 200), ...lines.slice(-200)]) {
        if (!line.trim()) continue
        try { const o = JSON.parse(line); if (o.type) seen.add(o.type); if (o.cwd) seen.add('cwd') } catch {}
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
const plug = globSync(join(homedir(),
  'Library/Application Support/Claude/local-agent-mode-sessions/*/*/rpm/plugin_*'))
plug.length ? ok(`도메인 스킬팩 ${plug.length}개`)
  : soft('스킬팩 경로를 못 찾았습니다', '슬래시 명령이 줄어들 뿐 동작에는 지장 없습니다')
const recs = globSync(join(homedir(),
  'Library/Application Support/Claude/claude-code-sessions/*/*/local_*.json'))
recs.length ? ok(`앱 세션 레코드 ${recs.length}개`) : soft('앱 세션 제목을 못 읽습니다')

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
