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
]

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
