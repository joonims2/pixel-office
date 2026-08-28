// stream-json 한 줄을 UI 이벤트로 정규화한다.
// 순수 함수 — 프로세스나 소켓을 모른다.

/**
 * @param {object} msg  claude stdout 한 줄을 JSON.parse 한 것
 * @returns {object[]}  UI 이벤트 배열 (0개 이상)
 */
export function normalize(msg) {
  if (!msg || typeof msg !== 'object') return []

  switch (msg.type) {
    case 'system':
      if (msg.subtype === 'init') return [initEvent(msg)]
      if (msg.subtype === 'hook_response') return hookEvents(msg)
      if (msg.subtype === 'compact_boundary' || String(msg.subtype ?? '').includes('compact')) {
        return [{ kind: 'compacted', trigger: msg.trigger ?? msg.compact_metadata?.trigger ?? null }]
      }
      if (msg.subtype === 'api_retry') return [{
        kind: 'retry',
        attempt: msg.attempt ?? null, max: msg.max_retries ?? null,
        error: msg.error ?? null, status: msg.error_status ?? null,
        delayMs: msg.retry_delay_ms ?? null,
      }]
      return [{ kind: 'system', subtype: msg.subtype, raw: msg }]

    case 'assistant':
      return assistantEvents(msg)

    case 'user':
      return userEvents(msg)

    case 'attachment':
      return attachmentEvents(msg)

    case 'queue-operation':
      return [{
        kind: 'queue',
        op: msg.operation,                 // enqueue | remove
        reason: msg.reason ?? null,        // absorbed_mid_turn 등
        preview: String(msg.content ?? '').slice(0, 400),
      }]

    case 'stream_event':
      return streamEvents(msg)

    case 'control_request':
      return controlEvents(msg)

    case 'result':
      return [resultEvent(msg)]

    case 'rate_limit_event': {
      const w = msg.rate_limit_info?.unifiedWindows ?? {}
      return [{
        kind: 'rateLimit',
        fiveHour: w.five_hour?.utilization ?? null,      // 0~1
        sevenDay: w.seven_day?.utilization ?? null,
        fiveHourResetsAt: w.five_hour?.resetsAt ?? null,
        sevenDayResetsAt: w.seven_day?.resetsAt ?? null,
        status: msg.rate_limit_info?.status ?? null,
      }]
    }

    case 'stop_failure':
      return [{ kind: 'error', text: `턴이 API 오류로 끝났습니다: ${msg.error ?? msg.subtype ?? '원인 불명'}` }]

    default:
      return [{ kind: 'other', type: msg.type, raw: msg }]
  }
}

/** Stop 훅이 종료를 막았을 때 UI 에 알린다 */
function hookEvents(m) {
  if (m.hook_event !== 'Stop') return []
  const err = String(m.stderr ?? m.output ?? '').trim()
  if (!err) return []
  if (err.includes('PO_GATE_GIVEUP')) {
    return [{ kind: 'gateGaveUp', reason: err.replace('PO_GATE_GIVEUP', '').trim().slice(0, 300) }]
  }
  // exit_code 필드가 어떻게 오든, stderr 가 있으면 게이트가 뭔가 막은 것
  return [{ kind: 'gateBlocked', reason: err.slice(0, 300), exitCode: m.exit_code ?? null }]
}

/** --permission-prompt-tool stdio 로 오는 권한 요청 */
function controlEvents(m) {
  const r = m.request
  if (r?.subtype !== 'can_use_tool') return [{ kind: 'control', subtype: r?.subtype, raw: m }]

  // 사람에게 물어보는 도구는 권한 요청과 같은 통로로 오지만 성격이 다르다 —
  // '해도 되나요' 가 아니라 '어느 쪽으로 할까요' 다.
  // 그냥 허용하면 "The user did not answer the questions." 가 되고 아무 답도 안 간다.
  // 답은 updatedInput.answers 에 {질문: 고른답} 으로 실어야 한다 (실측으로 확인).
  if (r.tool_name === 'AskUserQuestion' && Array.isArray(r.input?.questions)) {
    return [{
      kind: 'question',
      requestId: m.request_id,
      toolUseId: r.tool_use_id ?? null,
      questions: r.input.questions,
      input: r.input,
    }]
  }

  return [{
    kind: 'permissionRequest',
    requestId: m.request_id,
    toolName: r.tool_name,
    displayName: r.display_name ?? r.tool_name,
    input: r.input ?? {},
    description: r.description ?? '',
    blockedPath: r.blocked_path ?? null,
    toolUseId: r.tool_use_id ?? null,
    suggestions: (r.permission_suggestions ?? []).map(s => ({
      type: s.type,
      behavior: s.behavior ?? null,
      destination: s.destination ?? null,
      rules: s.rules ?? null,
      directories: s.directories ?? null,
    })),
  }]
}

function initEvent(m) {
  return {
    kind: 'init',
    sessionId: m.session_id,
    model: m.model,
    permissionMode: m.permissionMode,
    cwd: m.cwd,
    version: m.claude_code_version,
    slashCommands: m.slash_commands ?? [],
    agents: m.agents ?? [],
    skills: m.skills ?? [],
    plugins: m.plugins ?? [],
    mcpServers: (m.mcp_servers ?? []).map(s => ({ name: s.name, status: s.status })),
    socket: m.messaging_socket_path ?? null,
  }
}

function assistantEvents(m) {
  const parent = m.parent_tool_use_id ?? null   // 있으면 서브에이전트
  const blocks = m.message?.content ?? []
  const out = []

  // 이번 요청이 실제로 들고 간 맥락. 한 요청 기준이라 창 크기와 바로 비교된다.
  // result 의 contextUsed 는 한 턴 안의 여러 요청을 합친 값이라 창을 훌쩍 넘는다 —
  // 그걸 창으로 나눠 'ctx 440%' 를 보여주고 있었다 (실측: 6,584,101 / 1,000,000).
  const u = m.message?.usage
  if (u && !parent) {
    const held = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
    if (held > 0) out.push({ kind: 'context', tokens: held })
  }

  for (const b of blocks) {
    if (b.type === 'text' && b.text?.trim()) {
      out.push({ kind: 'text', text: b.text, parent })
    } else if (b.type === 'thinking') {
      out.push({ kind: 'thinking', text: b.thinking ?? '', parent })
    } else if (b.type === 'tool_use') {
      out.push({ kind: 'tool', id: b.id, name: b.name, input: b.input ?? {}, parent })
    }
  }
  return out
}

function userEvents(m) {
  const parent = m.parent_tool_use_id ?? null
  const content = m.message?.content
  if (typeof content === 'string') {
    // --replay-user-messages 로 되돌아온 내 입력
    return [{ kind: 'echo', text: content }]
  }
  if (!Array.isArray(content)) return []

  const out = []
  for (const b of content) {
    if (b.type === 'tool_result') {
      out.push({
        kind: 'toolResult',
        id: b.tool_use_id,
        isError: Boolean(b.is_error),
        text: flattenResult(b.content),
        parent,
      })
    } else if (b.type === 'text' && b.text?.trim()) {
      out.push({ kind: 'echo', text: b.text })
    }
  }
  return out
}

function flattenResult(c) {
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map(x => (typeof x === 'string' ? x : x?.text ?? '')).join('')
  return ''
}

// 외부에서 세션으로 주입된 것: 다른 캐릭터의 메시지(peer) 또는 채널(channel)
function attachmentEvents(m) {
  const a = m.attachment
  if (!a || a.type !== 'queued_command') return []
  const o = a.origin ?? {}

  if (o.kind === 'peer') {
    return [{
      kind: 'peerMessage',
      from: o.name ?? '알 수 없음',
      fromSocket: o.from ?? null,
      messageId: o.msg_id ?? null,
      text: o.body ?? stripTag(a.prompt),
    }]
  }
  if (o.kind === 'channel') {
    return [{ kind: 'channelMessage', server: o.server ?? null, text: stripTag(a.prompt) }]
  }
  return [{ kind: 'injected', originKind: o.kind ?? null, text: stripTag(a.prompt) }]
}

function stripTag(s) {
  if (!s) return ''
  const m = String(s).match(/^<[^>]+>\n?([\s\S]*?)\n?<\/[^>]+>$/)
  return m ? m[1] : String(s)
}

function streamEvents(m) {
  const e = m.event
  if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
    return [{ kind: 'delta', text: e.delta.text, parent: m.parent_tool_use_id ?? null }]
  }
  return []
}

function resultEvent(m) {
  const usage = m.modelUsage ?? m.model_usage ?? {}
  const models = Object.entries(usage).map(([id, u]) => ({
    model: id,
    costUSD: u.costUSD ?? 0,
    inputTokens: u.inputTokens ?? 0,
    outputTokens: u.outputTokens ?? 0,
    cacheRead: u.cacheReadInputTokens ?? 0,
    cacheCreate: u.cacheCreationInputTokens ?? 0,
    contextWindow: u.contextWindow ?? null,
  }))
  // 컨텍스트 사용량: 이번 턴에 실제로 모델에 들어간 토큰
  const primary = models[0] ?? null
  const used = primary ? primary.inputTokens + primary.cacheRead + primary.cacheCreate : null

  const sub = String(m.subtype ?? '')
  return {
    kind: 'result',
    subtype: m.subtype,
    isBudgetExceeded: sub.includes('budget'),
    isMaxTurns: sub.includes('max_turns'),
    isError: Boolean(m.is_error),
    totalCostUSD: m.total_cost_usd ?? 0,
    durationMs: m.duration_ms ?? null,
    ttftMs: m.ttft_ms ?? null,
    numTurns: m.num_turns ?? null,
    stopReason: m.stop_reason ?? null,
    permissionDenials: m.permission_denials ?? [],
    models,
    contextUsed: used,
    contextWindow: primary?.contextWindow ?? null,
  }
}
