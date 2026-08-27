# Kenney — Roguelike Indoors

`tiles.png` 는 Kenney 의 **Roguelike Indoors** 팩에 들어있는
`Tilesheets/roguelikeIndoor_transparent.png` 를 그대로 가져온 것이다.

- 출처: https://kenney.nl/assets/roguelike-indoors
- 라이선스: **CC0 1.0 (퍼블릭 도메인)** — `LICENSE.txt` 참고.
  개인·상업 프로젝트 모두 자유롭게 쓸 수 있고 출처 표기 의무도 없다.
- 시트 형태: 458×305 RGBA / 타일 16×16 / 타일 사이 여백 1px / 27열 × 18행

## 좌표 계산

`(행 r, 열 c)` 타일의 시트 내 위치:

```
x = c * (16 + 1)
y = r * (16 + 1)
```

`public/themes.js` 의 `THEMES.cozy.sprites` 가 `[행, 열]` 쌍을 들고 있고,
`drawSprite()` 가 위 식으로 잘라 그린다.

## 실제로 쓰는 타일

| 이름 | (행, 열) | 쓰이는 곳 |
|---|---|---|
| `deskL` / `deskR` | (4,4) / (4,5) | 책상 — 두 칸을 이어 붙여 32px 폭 |
| `chair` | (2,2) | 캐릭터 뒤 의자 |
| `plant` / `plant2` | (0,16) / (0,17) | 방 구석 화분 |
| `shelf` | (17,20) | 아래쪽 벽 선반 |
| `books` | (0,12) | 선반 옆 책 |
| `frame` | (12,19) | 오른쪽 벽 액자 |
| `mapL` / `mapR` | (12,20) / (12,21) | 왼쪽 벽 지도 — 두 칸 |

## 왜 하이브리드인가

이 팩은 판타지 인테리어라 **현대식 모니터가 없다.** 그래서 가구·화분·액자만
스프라이트로 쓰고, 모니터와 바닥·캐릭터는 기존대로 절차적으로 그린다.
시트가 아직 안 왔거나 로드에 실패하면 `drawSprite()` 가 `false` 를 돌려주고
호출부가 절차적 도형으로 대신 그리므로, 이미지가 없어도 화면은 깨지지 않는다.
