# 테스트

## 돌리는 법

```bash
npm test          # 빠른 것 전부 (50개, ~25초) — claude 프로세스를 안 띄운다
npm run test:e2e  # 실제 세션을 띄우는 통합 테스트 (4개, ~15초, 구독 사용량 씀)
npm run test:all  # 둘 다
```

UI 는 브라우저에서 돈다.

```bash
npm run start:dev            # PO_DEV=1 로 켜야 /ui-probe.js 가 열린다
```

그다음 브라우저 콘솔에서:

```js
const src = await (await fetch('/ui-probe.js?v=' + Date.now())).text()
new Function(src)()
const r = await window.__uiProbe()
console.log(r.pass, r.fail, r.results.filter(x => !x.ok))
```

## 클로드가 업데이트된 뒤

```bash
npm run doctor
```

우리가 붙잡고 있는 클로드 내부(플래그·대화 파일 구조·세션 명부·앱 경로)를 전부 훑어
**무엇이 바뀌었는지** 알려준다. 캐릭터가 갑자기 안 뜨면 여기부터 본다.
깨진 게 있으면 종료 코드 1 이라 CI 에도 걸 수 있다.

## 무엇을 덮는가

| 파일 | 개수 | 범위 |
|---|---|---|
| `test/protocol.test.js` | 12 | stream-json 한 줄 → UI 이벤트 정규화 |
| `test/args.test.js` | 11 | 명령줄 조립. **`--bare` 가 안 들어가는지**, `-p` 를 안 쓰는지 |
| `test/server.test.js` | 18 | WS 명령 전부, REST, 영속성, 폴더 경계 |
| `test/logs-access.test.js` | 9 | 기록 디스크 저장·이관·삭제, 외부 접속 토글·토큰 |
| `test/e2e.test.js` | 4 | 실제 프로세스 기동 → 세션 생성 → 대화 파일 → 재우기 → 재개 |
| `test/ui-probe.js` | 33 | 반응형·테마·외모·좌석·방·클릭·키보드·모드 전환 |

## 격리

- 서버 테스트는 `PO_STATE_DIR` 로 임시 폴더를 쓴다. 실제 `state/` 를 건드리지 않는다
- 작업 폴더는 프로젝트 안 `.tmp-test-*` 로 만든다 — `browse.js` 의 `confine()` 이
  `$HOME` 밖을 막기 때문에 `/tmp` 는 쓸 수 없다
- `npm test` 는 `claude` 를 절대 띄우지 않는다. `addNew`/`rename`/`seats` 는
  프로세스 없이 도는 경로라서 가능하다

## 하니스에서 조심할 것

`c.until(pred)` 는 **이미 받은 메시지도 본다.** 한 연결에서 여러 명령을 보낼 때는
`const at = c.mark()` 로 지점을 찍고 `c.until(pred, ms, at)` 로 그 뒤만 봐야 한다.
안 그러면 예전 메시지에 걸려 검사가 통과한 것처럼 보인다.
