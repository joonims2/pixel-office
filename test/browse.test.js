// 폴더 탐색기의 홈 경계. 링크 하나로 홈 밖이 열렸던 적이 있어 여기에 못을 박는다.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { listDirs, isUsableDir } from '../src/browse.js'

// confine() 이 홈 밖을 막으므로 /tmp 를 못 쓴다. 홈 안에 숨은 폴더로 만든다
let T
const HOME = listDirs().home

before(() => {
  T = mkdtempSync(join(homedir(), '.po-browse-'))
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
