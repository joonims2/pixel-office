// 노드 버전 확인.
//
// package.json 의 engines 는 npm install 때 경고만 낼 뿐 막지 않는다.
// 버전이 낮으면 실행하다가 `fs.globSync is not a function` 같은 말로 죽는데,
// 처음 써 보는 사람은 그게 무슨 뜻인지 알 수가 없다. 먼저 사람 말로 알려준다.
const MIN = 22          // fs.globSync 가 이때 들어왔다. 이걸 6곳에서 쓴다

export function checkNode() {
  const major = Number(process.versions.node.split('.')[0])
  if (major >= MIN) return true
  console.error(
    `\n픽셀 오피스는 Node ${MIN} 이상이 필요합니다. 지금은 ${process.version} 입니다.\n` +
    `  https://nodejs.org 에서 최신 LTS 를 받으세요.\n` +
    `  (Node 24 이상을 권합니다 — 22 에서는 실험 기능 경고가 뜹니다)\n`)
  return false
}
