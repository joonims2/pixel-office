// 폴더 탐색기의 홈 경계. 링크 하나로 홈 밖이 열렸던 적이 있어 여기에 못을 박는다.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, existsSync, readdirSync, realpathSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listDirs, isUsableDir, safeDir } from '../src/browse.js'

// confine() 이 홈 밖을 막으므로 /tmp 를 못 쓴다.
// 홈 안이어야 하되 사용자 홈을 어지럽히면 안 되므로 프로젝트 안 .tmp-test-* 를 쓴다
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
let T
const HOME = listDirs().home

before(() => {
  T = mkdtempSync(join(ROOT, '.tmp-test-browse-'))
  mkdirSync(join(T, '진짜폴더'))
  symlinkSync('/etc', join(T, '탈출구'))                    // 홈 밖을 가리키는 링크
  symlinkSync(join(T, '진짜폴더'), join(T, '안쪽링크'))      // 홈 안에 머무는 링크
  symlinkSync('/없는경로-po-test', join(T, '깨진링크'))
})

after(() => rmSync(T, { recursive: true, force: true }))

const names = p => listDirs(p).entries.map(d => d.name)

test('홈 밖을 가리키는 링크는 목록에 안 나온다', () => {
  assert.ok(!names(T).includes('탈출구'))
})

test('홈 밖 링크로 들어가려 하면 홈으로 되돌린다', () => {
  // resolve() 만 쓰던 시절엔 여기서 /etc 목록이 그대로 나왔다
  assert.equal(listDirs(join(T, '탈출구')).path, HOME)
})

test('홈 밖 링크는 작업 폴더로 못 쓴다', () => {
  assert.equal(isUsableDir(join(T, '탈출구')), false)
})

test('홈 안에 머무는 링크는 보이고 쓸 수 있다', () => {
  // Dirent 의 타입은 lstat 기준이라 예전엔 폴더 링크가 통째로 빠졌다
  assert.ok(names(T).includes('안쪽링크'))
  assert.equal(isUsableDir(join(T, '안쪽링크')), true)
})

test('깨진 링크는 목록을 망가뜨리지 않고 조용히 빠진다', () => {
  const n = names(T)
  assert.ok(!n.includes('깨진링크'))
  assert.ok(n.includes('진짜폴더'), '깨진 링크 하나에 폴더 전체가 비면 안 된다')
})

test('평범한 폴더는 그대로 쓸 수 있다', () => {
  assert.equal(isUsableDir(join(T, '진짜폴더')), true)
})

/**
 * `링크/../형제` 로 홈 밖에 실제로 닿는 조합을 하나 찾는다.
 * 후보를 눈으로 고르면 안 된다 — /usr/X11 처럼 링크가 또 걸려 있거나
 * /etc 처럼 자기 자신이 링크라 `..` 가 엉뚱한 데로 가는 자리가 많다.
 * 그래서 실제로 프로세스를 띄워 보고 홈 밖이 열리는 조합만 쓴다.
 */
function 우회조합() {
  const 링크 = join(T, '우회링크')
  for (const 대상 of ['/usr/bin', '/usr/share', '/Library', '/System']) {
    let 형제들 = []
    try { 형제들 = readdirSync(dirname(realpathSync.native(대상))).filter(n => !n.startsWith('.')) } catch { continue }
    for (const 형제 of 형제들) {
      try { unlinkSync(링크) } catch {}
      try { symlinkSync(대상, 링크) } catch { continue }
      // join() 을 쓰면 안 된다 — 얘도 '..' 를 문자열로 접어서 우회가 만들어지기도 전에 사라진다
      const 우회 = `${링크}/../${형제}`
      // 안쪽에도 같은 이름을 만들어 둔다. '..' 를 문자열로 접는 구현은 여기로 착지해서
      // '홈 안이네' 하고 통과시킨다 — 실제로 열리는 곳은 홈 밖인데도.
      // 이게 없으면 착지점이 없어 그냥 실패하므로 우회 자체가 성립하지 않는다
      mkdirSync(join(T, 형제), { recursive: true })
      // /bin/pwd 는 윈도우에 없다. 노드로 실제 작업 폴더를 물어본다
      const 열린곳 = spawnSync(process.execPath,
        ['-e', 'process.stdout.write(process.cwd())'],
        { cwd: 우회, encoding: 'utf8' }).stdout?.trim()
      if (열린곳 && !열린곳.startsWith(HOME)) return { 우회, 열린곳 }
      rmSync(join(T, 형제), { recursive: true, force: true })
    }
  }
  try { unlinkSync(링크) } catch {}
  return null
}

test('링크 뒤의 .. 로 홈 밖을 가리켜도 막힌다', () => {
  const u = 우회조합()
  if (!u) return   // 이 기계에는 쓸 만한 탈출 조합이 없다

  // spawn 이 실제로 홈 밖을 여는 경로다. 검사가 이걸 통과시키면 그대로 뚫린 것이다
  assert.equal(safeDir(u.우회), null, `spawn 은 ${u.열린곳} 를 여는데 통과시키면 안 된다`)
  assert.equal(isUsableDir(u.우회), false)
  assert.equal(listDirs(u.우회).path, HOME, '탐색기도 홈으로 되돌려야 한다')
})

test('safeDir 은 실제로 열릴 경로를 돌려준다', () => {
  // 검사한 경로와 spawn 에 넘기는 경로가 다르면 검사가 의미가 없다
  const 링크 = join(T, '안쪽링크')
  const 진짜 = safeDir(링크)
  assert.equal(진짜, safeDir(join(T, '진짜폴더')))
  assert.notEqual(진짜, 링크, '링크 이름이 아니라 실제 경로여야 한다')
})

test('홈 자체는 열리고 부모가 없다', () => {
  const r = listDirs(HOME)
  assert.equal(r.path, HOME)
  assert.equal(r.parent, null)
})

test('없는 경로는 홈으로 튕기지 않는다 (오타에 화면이 점프하면 안 된다)', () => {
  const p = join(T, '없는하위폴더')
  assert.ok(!existsSync(p))
  assert.equal(listDirs(p).path, p)
})
