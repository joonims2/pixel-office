// 상태 파일이 놓이는 자리. 테스트가 실제 state/ 를 건드리지 않도록
// PO_STATE_DIR 로 통째로 옮길 수 있게 한 곳에서만 정한다.
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const STATE_DIR = process.env.PO_STATE_DIR
  ? join(process.env.PO_STATE_DIR)
  : join(ROOT, 'state')
