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
    args.push('--allowedTools', 'mcp__office__set_status,mcp__office__note')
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


