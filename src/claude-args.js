// 데스크톱 앱이 claude 를 띄우는 명령줄을 재현한다.
// 앱의 실제 프로세스에서 추출한 플래그 조합이며 -p 는 쓰지 않는다.
import { globSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appGlob } from './app-paths.js'

const SRC = dirname(fileURLToPath(import.meta.url))
export const GATE_PLUGIN = join(SRC, 'office-plugin')
export const OFFICE_MCP = join(SRC, 'office-mcp.cjs')

// 앱 폴더 자리는 OS 마다 다르다 — app-paths.js 가 찾아 준다 (없으면 null)
const APP_PLUGIN_GLOB = appGlob('local-agent-mode-sessions', '*', '*', 'rpm', 'plugin_*')

let cached = null

/** 앱이 세션마다 넘기는 도메인 스킬팩 경로. UUID 가 박혀 있어 런타임에 찾는다. */
export function pluginDirs() {
  if (cached) return cached
  if (!APP_PLUGIN_GLOB) return (cached = [])   // 앱을 안 깔았으면 스킬팩도 없다
  try {
    cached = globSync(APP_PLUGIN_GLOB).sort()
  } catch {
    cached = []
  }
  return cached
}

export const OFFICE_TOOLS = [
  'set_status', 'note',
  'schedule_self', 'list_my_schedules', 'cancel_schedule',
]

/**
 * 캐릭터가 켜질 때마다 붙는 안내.
 *
 * 예약을 도구 목록에만 올려 두면, 이미 CronCreate·ScheduleWakeup 을 쓰던 세션은
 * 하던 대로 계속한다 — 그리고 재우는 순간 그 예약이 사라진다.
 * 사람이 세션마다 "그거 말고 이걸 써" 라고 말해야 하는 건 자동이 아니다.
 * 그래서 오피스가 한 번에, 모든 캐릭터에게, 켜질 때마다 말해 준다.
 */
export const OFFICE_BRIEF = [
  '이 세션은 "픽셀 오피스" 안에서 돌고 있습니다. 사용자는 사무실 화면으로 당신을 봅니다.',
  '',
  '■ 예약 (정해진 시각에 다시 시작하기)',
  '반드시 mcp__office__schedule_self 를 쓰세요.',
  'CronCreate 와 ScheduleWakeup 은 이 프로세스 메모리에만 남습니다. 오피스가 당신을 재우거나',
  '서버를 다시 켜면 그 예약은 사라지고, 아무도 당신을 깨우지 않습니다.',
  'schedule_self 로 건 예약은 파일에 남고, 예약이 걸린 캐릭터는 오피스가 재우지 않습니다.',
  '이미 건 것은 mcp__office__list_my_schedules 로 확인하고, mcp__office__cancel_schedule 로 지웁니다.',
  '같은 예약을 두 번 걸지 않도록 새로 걸기 전에 목록을 먼저 보세요.',
  '',
  '■ 화면에 알리기',
  '긴 작업의 단계가 바뀌면 mcp__office__set_status 로 한 줄 남기세요 — 머리 위에 표시됩니다.',
  '사용자가 알아야 할 일은 mcp__office__note 로 말풍선을 띄우세요.',
].join('\n')

/**
 * @param {{name?:string, model?:string, effort?:string, sessionId?:string, permissionMode?:string}} opts
 * @returns {string[]} claude 에 넘길 인자 배열. cwd 는 spawn 옵션으로 따로 넘긴다.
 */
export function buildArgs({ name, model, effort, sessionId, permissionMode, gate, officeTools } = {}) {
  const args = [
    '--output-format', 'stream-json',
    '--input-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--replay-user-messages',
    '--permission-mode', permissionMode || 'auto',
    '--permission-prompt-tool', 'stdio',   // 막히는 건 UI 다이얼로그로
    '--setting-sources=user,project,local',
    '--thinking-display', 'omitted',
    '--autocompact', 'auto',   // 컨텍스트가 차면 알아서 압축 (CLI·앱 기본 동작)
  ]
  if (name) args.push('--name', name)
  if (model) args.push('--model', model)
  if (effort) args.push('--effort', effort)
  if (sessionId) args.push('--resume', sessionId)
  for (const dir of pluginDirs()) args.push('--plugin-dir', dir)
  if (gate?.file || gate?.command) args.push('--plugin-dir', GATE_PLUGIN)
  if (officeTools !== false) {
    args.push('--mcp-config', JSON.stringify({
      mcpServers: { office: { command: process.execPath, args: [OFFICE_MCP] } },
    }))
    // 허용 목록에 없으면 부를 때마다 권한 창이 뜬다 — 도구를 늘리면 여기도 같이 늘려야 한다
    args.push('--allowedTools', OFFICE_TOOLS.map(t => `mcp__office__${t}`).join(','))
    args.push('--append-system-prompt', OFFICE_BRIEF)
  }
  return args
}

/** stdin 에 한 줄로 흘려보낼 사용자 턴 */
export function userTurn(text) {
  return JSON.stringify({
    type: 'user',
    message: { role: 'user', content: text },
    parent_tool_use_id: null,
  }) + '\n'
}


