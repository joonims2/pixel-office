#!/usr/bin/env node
// 픽셀 오피스가 캐릭터에게 쥐여주는 도구들.
// stdio JSON-RPC(MCP) 서버 — 의존성 없이 최소 구현.
// 호출 내용은 오케스트레이터로 HTTP POST 해서 UI 에 반영한다.
//
// env: PO_CHAR (캐릭터 이름), PO_URL (오케스트레이터 엔드포인트)

const CHAR = process.env.PO_CHAR || '이름없음'
const URL_ = process.env.PO_URL || 'http://localhost:4300/api/tool'

const TOOLS = [
  {
    name: 'set_status',
    description:
      '오피스 화면에서 내 머리 위에 표시될 현재 상태를 설정한다. ' +
      '긴 작업을 시작할 때, 단계가 바뀔 때 호출하면 사용자가 진행 상황을 볼 수 있다. ' +
      '예: "3화 대본 초안 쓰는 중", "렌더링 대기 중"',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: '한 줄 상태 (30자 이내 권장)' } },
      required: ['text'],
    },
  },
  {
    name: 'note',
    description:
      '사용자에게 오피스 화면으로 짧은 알림을 띄운다. 말풍선으로 표시된다. ' +
      '중요한 발견이나 사용자 판단이 필요한 지점에서 쓴다.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: '알림 내용' } },
      required: ['text'],
    },
  },
  {
    name: 'schedule_self',
    description:
      '정해진 시각에 나에게 다시 지시가 들어오도록 오피스에 예약을 걸어 둔다. ' +
      'CronCreate·ScheduleWakeup 과 달리 이 예약은 파일로 남아서, 내가 종료되거나 ' +
      '오피스 서버가 다시 켜져도 살아남는다. 예약이 걸린 캐릭터는 잠들지 않는다. ' +
      '반복 작업이나 "N분 뒤에 다시" 가 필요하면 이걸 쓴다. ' +
      'cron 과 after_minutes 중 하나만 준다.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description:
            '그때 나에게 들어올 지시. 같은 세션에 이어 붙으므로 지금까지의 맥락은 남아 있지만, ' +
            '시간이 지나 잊었을 수 있으니 무엇을 확인하고 무엇을 할지 한 문장으로 적는다.',
        },
        cron: {
          type: 'string',
          description: '반복. 다섯 칸 cron 을 지역 시간으로. 예: "*/20 * * * *", "0 9 * * 1-5"',
        },
        after_minutes: {
          type: 'number',
          description: '한 번만. 지금부터 몇 분 뒤 (1~10080)',
        },
        note: { type: 'string', description: '이 예약이 뭔지 한 줄 (화면에 보인다)' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'list_my_schedules',
    description: '나에게 걸린 예약을 확인한다. 같은 예약을 두 번 걸지 않으려면 먼저 이걸 본다.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'cancel_schedule',
    description: 'list_my_schedules 로 확인한 예약 하나를 지운다.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: '예약 id' } },
      required: ['id'],
    },
  },
]

/** 오케스트레이터에 물어보고 답을 받아 온다 (report 는 보내기만 한다) */
async function ask(kind, payload) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ who: CHAR, kind, ...payload }),
  })
  return res.json()
}

async function report(kind, text) {
  try {
    await fetch(URL_, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ who: CHAR, kind, text }),
    })
  } catch { /* 오케스트레이터가 없어도 캐릭터는 계속 돈다 */ }
}

const out = msg => process.stdout.write(JSON.stringify(msg) + '\n')
const ok = (id, result) => out({ jsonrpc: '2.0', id, result })

let buf = ''
process.stdin.on('data', async chunk => {
  buf += chunk.toString()
  const lines = buf.split('\n')
  buf = lines.pop() ?? ''
  for (const line of lines) {
    if (!line.trim()) continue
    let m
    try { m = JSON.parse(line) } catch { continue }

    if (m.method === 'initialize') {
      ok(m.id, {
        protocolVersion: m.params?.protocolVersion ?? '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'office', version: '0.1.0' },
      })
    } else if (m.method === 'tools/list') {
      ok(m.id, { tools: TOOLS })
    } else if (m.method === 'tools/call') {
      const { name, arguments: args } = m.params ?? {}
      const text = String(args?.text ?? '').slice(0, 200)
      if (name === 'set_status' || name === 'note') {
        await report(name, text)
        ok(m.id, { content: [{ type: 'text', text: name === 'set_status' ? '상태 반영됨' : '알림 표시됨' }] })
      } else if (name === 'schedule_self' || name === 'list_my_schedules' || name === 'cancel_schedule') {
        let r
        try { r = await ask(name, args ?? {}) }
        catch (e) { r = { ok: false, text: `오피스에 닿지 못했습니다: ${e?.message ?? e}` } }
        ok(m.id, { content: [{ type: 'text', text: String(r?.text ?? '') }], ...(r?.ok === false ? { isError: true } : {}) })
      } else {
        ok(m.id, { content: [{ type: 'text', text: `알 수 없는 도구: ${name}` }], isError: true })
      }
    } else if (m.id !== undefined) {
      ok(m.id, {})
    }
    // notifications (id 없음) 은 응답하지 않는다
  }
})

process.stdin.on('end', () => process.exit(0))
