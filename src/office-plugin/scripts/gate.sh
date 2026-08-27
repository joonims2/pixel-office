#!/usr/bin/env bash
# 완료 게이트. 조건을 못 채우면 exit 2 로 종료를 막는다.
# 설정은 환경변수로 온다 (오케스트레이터가 spawn 시 주입):
#   PO_GATE_FILE   완료 조건이 되는 파일 (cwd 기준 상대경로 또는 절대경로)
#   PO_GATE_CMD    완료 조건 명령 (exit 0 이면 통과). FILE 보다 우선
#   PO_GATE_MAX    재시도 상한 (기본 3). 넘기면 통과시키되 미완료로 표시
#   PO_GATE_STATE  카운터 파일 경로
cat > /dev/null    # 훅 페이로드는 쓰지 않는다

[ -z "$PO_GATE_FILE" ] && [ -z "$PO_GATE_CMD" ] && exit 0

max="${PO_GATE_MAX:-3}"
state="${PO_GATE_STATE:-/tmp/po-gate-$$.count}"

pass=1
if [ -n "$PO_GATE_CMD" ]; then
  bash -c "$PO_GATE_CMD" >/dev/null 2>&1 || pass=0
else
  [ -e "$PO_GATE_FILE" ] || pass=0
fi

if [ "$pass" = "1" ]; then
  rm -f "$state"
  exit 0
fi

n=0
[ -f "$state" ] && n=$(cat "$state" 2>/dev/null || echo 0)
n=$((n + 1))
echo "$n" > "$state"

if [ "$n" -gt "$max" ]; then
  # 상한 초과 — 갇히지 않도록 통과시키되 미완료 신호를 남긴다
  rm -f "$state"
  echo "PO_GATE_GIVEUP 완료 조건을 ${max}회 안에 못 채웠습니다. 미완료로 종료합니다." >&2
  exit 0
fi

if [ -n "$PO_GATE_CMD" ]; then
  echo "완료 조건 미충족 (${n}/${max}): \`${PO_GATE_CMD}\` 가 실패합니다. 끝내지 말고 해결하세요." >&2
else
  echo "완료 조건 미충족 (${n}/${max}): \`${PO_GATE_FILE}\` 가 아직 없습니다. 끝내지 말고 만드세요." >&2
fi
exit 2
