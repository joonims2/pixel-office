// UI 자가진단을 사람 손 없이 돌린다.
// test/ui-probe.js 를 헤드리스 크롬에 밀어 넣고 결과를 받아 온다.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TestServer, tempWorkdir } from './harness.js'
import { Chrome, findChrome } from './browser.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PROBE = readFileSync(join(ROOT, 'test', 'ui-probe.js'), 'utf8')

let srv, chrome, work
const skip = findChrome() ? false : '크롬이 없어 UI 검사를 건너뜁니다 (CHROME_PATH 로 지정 가능)'

before(async () => {
  if (skip) return
  // /tmp 는 못 쓴다 — browse.js 의 safeDir 이 $HOME 밖을 막아서 addNew 가 거절한다.
  // 여태 tmpdir 을 쓰는 바람에 캐릭터가 하나도 안 붙었고, 캐릭터가 있어야 도는 검사들이
  // 조용히 건너뛰고 있었다 (72건만 돌고 나머지는 skip). TESTING.md 에 적힌 규칙대로 고친다.
  work = tempWorkdir('.tmp-test-ui-')
  srv = await new TestServer().start()

  // 캐릭터 셋 — 프로세스는 안 뜬다. addNew 는 명부에만 올린다
  const c = await srv.connect()
  for (const [name, dir] of [['가나', 'alpha'], ['다라', 'alpha'], ['마바', 'beta']]) {
    const cwd = join(work, dir)
    mkdirSync(cwd, { recursive: true })
    c.send({ type: 'addNew', name, cwd, model: 'claude-sonnet-5', effort: 'low' })
  }
  await new Promise(r => setTimeout(r, 800))
  c.close()

  chrome = await new Chrome().start()
})

after(async () => {
  await chrome?.stop()
  await srv?.stop()
  if (work) rmSync(work, { recursive: true, force: true })
})

/** 한 뷰포트에서 프로브를 통째로 돌린다 */
async function runProbe(w, h) {
  await chrome.resize(w, h)
  await chrome.goto(srv.url)
  // 명부가 붙고 첫 배치가 끝날 때까지
  await chrome.eval(`(async () => {
    for (let i = 0; i < 150; i++) {
      if (window.__office?.layout?.boxes?.length) return
      await new Promise(r => setTimeout(r, 100))
    }
    throw new Error('사무실이 안 그려집니다')
  })()`)
  await chrome.eval(PROBE)
  return chrome.eval('window.__uiProbe()')
}

function report(label, r) {
  // 건수를 늘 찍는다. 예전에 임시 폴더를 잘못 잡아 34건이 조용히 안 돌았는데
  // 통과 표시만 보고는 알아챌 방법이 없었다
  console.log(`  · ${label} — ${r.pass}건 통과${r.fail ? `, ${r.fail}건 실패` : ''}`)
  const bad = r.results.filter(x => !x.ok)
  if (bad.length) {
    console.error(`\n  ✗ ${label} — ${bad.length}건 실패`)
    for (const b of bad) console.error(`     · ${b.name}${b.detail ? `  (${b.detail})` : ''}`)
  }
  return bad
}

for (const [label, w, h] of [
  ['데스크톱 1440x900', 1440, 900],
  ['노트북 1280x720', 1280, 720],
  ['좁은 창 900x600', 900, 600],
  ['모바일 390x844', 390, 844],
]) {
  test(`UI 자가진단 — ${label}`, { skip }, async () => {
    const r = await runProbe(w, h)
    const bad = report(label, r)
    assert.equal(bad.length, 0, `${bad.length}건 실패: ${bad.map(b => b.name).join(', ')}`)
    assert.ok(r.pass > 40, `검사가 너무 적게 돌았습니다 (${r.pass}건)`)
  })
}
