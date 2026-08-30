#!/usr/bin/env node
// 테스트 → 확인 → 해결 루프의 '테스트·확인' 쪽.
// 단계를 순서대로 돌리고, 깨진 지점을 사람이 바로 고칠 수 있는 형태로 모아 보여준다.
//   node test/loop.js          한 바퀴
//   node test/loop.js --watch  고칠 때마다 다시 (파일이 바뀌면 재실행)
//   node test/loop.js --fast   느린 단계(실제 세션 e2e) 빼고
import { spawn } from 'node:child_process'
import { watch } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FAST = process.argv.includes('--fast')
const WATCH = process.argv.includes('--watch')

const C = { r: '\x1b[31m', g: '\x1b[32m', y: '\x1b[33m', d: '\x1b[2m', b: '\x1b[1m', x: '\x1b[0m' }

const STEPS = [
  {
    name: '환경 점검',
    why: 'claude CLI 플래그·전사 형식·라이브 등록부가 우리가 기대하는 그대로인가',
    cmd: ['node', ['src/doctor.js']],
  },
  {
    name: '예약',
    why: 'cron 해석, 밀린 것 몰아치지 않기, 일하는 중 미루기, 한도에 걸리면 잡아두기, 껐다 켜도 남기',
    cmd: ['node', ['--test', 'test/cron.test.js', 'test/schedules.test.js']],
  },
  {
    name: '서버·프로토콜',
    why: '명부, 이름 변경, 로그 보존·상한, 앱·터미널 대화 연동, 손님 연동, 접근 제어, 폴더 경계, 인자 조립',
    cmd: ['node', ['--test', 'test/protocol.test.js', 'test/args.test.js',
                  'test/server.test.js', 'test/logs-access.test.js',
                  'test/browse.test.js', 'test/logcap.test.js',
                  'test/app-record.test.js', 'test/transcript-sync.test.js',
                  'test/guest-session.test.js']],
  },
  {
    name: 'UI (헤드리스 크롬 4종 화면)',
    why: '반응형·좌석·테마·외모·말풍선·점프·던지기·가구 배치·사용량 게이지·한도 띠·정전·예약 표식',
    cmd: ['node', ['--test', '--test-timeout=360000', 'test/ui.test.js']],
    slow: true,
  },
  {
    name: '실제 세션 왕복',
    why: 'claude 를 진짜 띄워 전사 파일까지 닿는가',
    cmd: ['node', ['--test', '--test-timeout=300000', 'test/e2e.test.js']],
    env: { PO_E2E: '1' },
    slow: true,
  },
]

function run(step) {
  return new Promise(resolve => {
    const [bin, args] = step.cmd
    const p = spawn(bin, args, {
      cwd: ROOT, env: { ...process.env, ...step.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    p.stdout.on('data', d => { out += d })
    p.stderr.on('data', d => { out += d })
    p.on('close', code => resolve({ ...step, code, out }))
  })
}

/** 출력에서 사람이 바로 볼 지점만 남긴다 */
function digest(out) {
  const lines = out.split('\n')
  const keep = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^✖|^not ok|^\s+·|✗|AssertionError|Error:|✘|^\s*✕/.test(l)) keep.push(l.trimEnd())
    else if (/^\s+at .*\/(src|public|test)\//.test(l) && keep.length) keep.push(l.trimEnd())
  }
  return [...new Set(keep)].slice(0, 40)
}

async function once() {
  const t0 = Date.now()
  console.log(`\n${C.b}픽셀 오피스 점검${C.x} ${C.d}${new Date().toLocaleTimeString('ko-KR')}${C.x}`)
  const steps = FAST ? STEPS.filter(s => !s.slow) : STEPS
  const broken = []

  for (const s of steps) {
    process.stdout.write(`  ${C.d}…${C.x} ${s.name}`)
    const r = await run(s)
    const secs = ''
    if (r.code === 0) {
      console.log(`\r  ${C.g}✔${C.x} ${s.name}${secs}          `)
    } else {
      console.log(`\r  ${C.r}✘${C.x} ${s.name}${secs}          `)
      broken.push(r)
    }
  }

  const dur = ((Date.now() - t0) / 1000).toFixed(0)
  if (!broken.length) {
    console.log(`\n  ${C.g}${C.b}전부 통과${C.x} ${C.d}(${dur}초)${C.x}\n`)
    return 0
  }

  console.log(`\n  ${C.r}${C.b}${broken.length}단계 실패${C.x} ${C.d}(${dur}초)${C.x}`)
  for (const b of broken) {
    console.log(`\n${C.r}── ${b.name}${C.x}  ${C.d}${b.why}${C.x}`)
    const d = digest(b.out)
    if (d.length) d.forEach(l => console.log(`  ${l}`))
    else console.log(b.out.split('\n').slice(-25).join('\n'))
  }
  console.log(`\n  ${C.y}고친 뒤 다시:${C.x} npm run loop${FAST ? ' -- --fast' : ''}\n`)
  return 1
}

if (!WATCH) {
  process.exit(await once())
} else {
  let busy = false, again = false
  const go = async () => {
    if (busy) { again = true; return }
    busy = true
    await once()
    busy = false
    if (again) { again = false; go() }
  }
  for (const d of ['src', 'public', 'test']) {
    watch(join(ROOT, d), { recursive: true }, (_, f) => {
      if (f && /\.(js|css|html)$/.test(f)) go()
    })
  }
  console.log(`${C.d}src/ public/ test/ 를 지켜봅니다. Ctrl-C 로 종료.${C.x}`)
  go()
}
