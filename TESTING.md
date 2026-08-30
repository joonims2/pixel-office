# 테스트

## 돌리는 법

한 번에 다 보고 싶으면 **루프**를 쓴다. 단계별로 돌려서 깨진 검사 이름만 모아 준다.

```bash
npm run loop             # 환경 → 예약 → 서버 → UI → 실제 세션. 전부 (~7분 30초)
npm run loop -- --fast   # 느린 단계(UI·실제 세션) 빼고 (~35초)
npm run loop -- --watch  # src/ public/ test/ 가 바뀔 때마다 다시
```

화면마다 **통과 건수를 늘 찍는다.** 예전에 임시 폴더를 잘못 잡아 34건이 조용히 안 돌았는데,
초록 표시만 보고는 알아챌 방법이 없었다. 건수가 갑자기 줄면 검사가 빠진 것이다.

고칠 게 있으면 이렇게 나온다 — 검사 이름이 그대로 찍히니 어디를 볼지 바로 안다.

```
  ✘ UI (헤드리스 크롬 4종 화면)
── UI (헤드리스 크롬 4종 화면)  반응형·좌석·테마·외모·말풍선·점프·던지기·가구 배치·…
    · 데스크톱 1440x900 — 201건 통과, 1건 실패
     · 게이지 막대가 값만큼 실제로 칠해진다  (채움 0x0 / 막대 0x0)
```

단계별로 따로 돌릴 수도 있다.

```bash
npm test          # 예약·서버·프로토콜 (132개, ~13초) — claude 프로세스를 안 띄운다
npm run test:ui   # UI 자가진단을 헤드리스 크롬으로 (202검사 × 4 화면, ~2분 50초)
npm run test:e2e  # 실제 세션을 띄우는 통합 테스트 (6개, ~2분 30초, 구독 사용량 씀)
npm run doctor    # 클로드 CLI 쪽이 그대로인지
```

### UI 검사는 어떻게 도나

`test/ui-probe.js` 하나를 두 가지로 쓴다.

- `npm run test:ui` — `test/browser.js` 가 크롬을 `--headless=new` 로 띄우고
  개발자도구 프로토콜(CDP)로 붙어서 프로브를 밀어 넣는다.
  playwright 를 넣으면 100MB 짜리 브라우저가 딸려 오므로, 이미 있는 `ws` 하나로 직접 말한다.
  크롬이 없으면 검사를 건너뛴다 (`CHROME_PATH` 로 지정 가능).
- 눈으로 보면서 디버깅할 때는 브라우저 콘솔에서 직접:

  ```bash
  npm run start:dev            # PO_DEV=1 로 켜야 /ui-probe.js 가 열린다
  ```

  ```js
  const src = await (await fetch('/ui-probe.js?v=' + Date.now())).text()
  new Function(src)()
  const r = await window.__uiProbe()
  console.log(r.pass, r.fail, r.results.filter(x => !x.ok))
  ```

검사는 1440x900 / 1280x720 / 900x600 / 390x844 네 화면에서 각각 돈다.
반응형 문제는 한 화면에서만 안 보이는 경우가 많아서다.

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
| `test/ui-probe.js` | 138 | 반응형·테마·외모·좌석·방·말풍선·점프·이동·손님 연동·여러 명 전송·헤더·기록 트레이스·안내줄·채용 창 |
| `test/ui.test.js` | 4×138 | 위 프로브를 네 화면 크기에서 헤드리스로 |

## 운영체제

macOS 와 윈도우에서 돈다. 자리가 다른 것들은 실행할 때 찾는다 —
데스크톱 앱 데이터 폴더(`src/app-paths.js`), `claude` 실행 파일(`src/claude-bin.js`),
크롬(`test/browser.js`). 못 찾으면 그 기능만 빠지고 나머지는 그대로 돈다.

npm 스크립트의 `VAR=1 node x` 는 윈도우 cmd 에서 안 먹으므로
`node scripts/with-env.mjs VAR=1 x` 를 쓴다 (cross-env 같은 의존성 없이).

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
