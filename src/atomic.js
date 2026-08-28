// state/ 안의 JSON 을 안전하게 쓴다.
// 예전엔 writeFileSync 로 원본을 곧바로 덮어썼다. 쓰기가 잦은 파일들이라
// (roster 는 캐릭터 추가·제거·이름 변경·세션 ID 생성마다, config 는 토글마다)
// 그 도중 프로세스가 죽으면 파일이 잘린 채 남아 다음 부팅 때 통째로 날아갔다.
// tmp 에 다 쓰고 fsync 로 디스크까지 닿게 한 뒤 같은 디렉터리 안에서 rename 하면
// 원본은 항상 '옛 내용 아니면 새 내용' 둘 중 하나다.
import { mkdirSync, openSync, writeSync, fsyncSync, closeSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

/** compact 는 남의 앱 파일을 되쓸 때 쓴다 — 형식을 바꾸면 그쪽이 놀란다 */
export function writeJson(file, value, { compact = false } = {}) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, compact ? JSON.stringify(value) : JSON.stringify(value, null, 2), null, 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(tmp, file)   // 같은 디렉터리 안이라야 원자적이다
}
