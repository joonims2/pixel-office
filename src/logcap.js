// 기록에 담기 전에 이벤트 하나의 크기를 자른다.
// server.js 안에 있으면 켜보지 않고는 확인할 길이 없어서 따로 뺐다.
// permissionRequest 도 input 을 통째로 들고 온다. 여기 빠져 있으면 상한을 만든
// 의미가 없다 — 같은 구멍이 다른 이름으로 남는다.
export const EV_CAP = { toolResult: 4000, tool: 4000, permissionRequest: 4000, text: 20000, sent: 20000, peerMessage: 20000, channelMessage: 20000, error: 4000 }
const cut = (s, n) => (s.length > n ? s.slice(0, n) + '…(잘림)' : s)

/**
 * input 은 키를 살린 채 값만 자른다.
 * 통째로 `{_잘림: '<JSON>'}` 로 바꿨더니 app.js 의 요약줄이
 * `Object.values(e.input)[0]` 로 첫 값을 집어서, `Write  /a/b.txt` 가
 * `Write  {"file_path":"/a/b…` 로 깨졌다. file_path 는 file_path 자리에 남아야 한다.
 */
function trimInput(input, n) {
  let 잘림 = false
  const out = {}
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === 'string') {
      if (v.length > n) { out[k] = cut(v, n); 잘림 = true } else out[k] = v
      continue
    }
    const j = JSON.stringify(v) ?? ''
    if (j.length > n) { out[k] = cut(j, n); 잘림 = true } else out[k] = v
  }
  return 잘림 ? out : null
}

/** 메모리·디스크·replay 에 같은 값이 나가도록, 담기 전에 한 번만 자른다 */
export function trimEvent(ev) {
  const n = EV_CAP[ev.kind]
  if (!n) return ev
  let out = ev
  if (typeof ev.text === 'string' && ev.text.length > n) out = { ...out, text: cut(ev.text, n), truncated: true }
  // Write·MultiEdit 은 결과보다 입력이 크다. input 도 같이 잘라야 한다
  if (ev.input && typeof ev.input === 'object') {
    const t = trimInput(ev.input, n)
    if (t) out = { ...out, input: t, truncated: true }
  }
  return out
}

