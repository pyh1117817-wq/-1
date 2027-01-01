# 스타 디펜더: 레트로 — Google Play 인앱 상품 ID 전체 목록

- 앱 패키지명: `com.aiinvestment.stardefender`
- 결제 플러그인: `@capgo/native-purchases@9.0.2` (Google Play Billing Library 9.1.0, Capacitor 9 호환)
- 브리지 정의 위치: `native/native-bridge.js` 의 `PRODUCTS` 객체 (단일 소스)
- **총 4개 상품** — 전부 일회성 비소모성(in-app, `productType: 'inapp'`, `isConsumable: false`) 상품입니다.

| # | Google Play 상품 ID | 표시 이름 | 가격 | 해금 내용 | 게임 소스 연결 |
|---|---|---|---|---|---|
| 1 | `ship_seraphim_2200` | 세라핌 (Seraphim) | ₩2,200 | 히든 기체 `seraphim` 해금 | `star_def_premium_owned` 에 `"seraphim"` 추가 |
| 2 | `ship_bahamut_2200` | 바하무트 (Bahamut) | ₩2,200 | 히든 기체 `bahamut` 해금 | `star_def_premium_owned` 에 `"bahamut"` 추가 |
| 3 | `ship_void_2200` | 보이드 (Void) | ₩2,200 | 히든 기체 `void` 해금 | `star_def_premium_owned` 에 `"void"` 추가 |
| 4 | `hidden_pack_3` | 히든 기체 3종 팩 (Hidden Fighter 3-Pack) | ₩4,900 | `seraphim` + `bahamut` + `void` 전부 해금 | `star_def_premium_owned` 에 3개 id 모두 추가 |

## 상품 ID를 이렇게 정한 근거 (게임 소스)

- `src/main.js` — `SHIPS` 배열: `seraphim`(세라핌, 헤븐즈 저지먼트), `bahamut`(바하무트, 인페르노 브레스), `void`(보이드, 블랙홀) 3대가 `premium: true` (라인 1068~1076 부근 주석: "premium: true 인 3대는 프리미엄 히든 기체(웹 미리보기 1판 무료 체험 · Google Play 출시 시 인앱 결제 해금)").
- `src/main.js` — `PREMIUM_OWNED_KEY = 'star_def_premium_owned'`: 해금된 기체 id 배열을 localStorage 에 저장하고 `isPremiumOwned(id)` 가 읽습니다. 브리지가 결제 성공 시 이 키에 id 를 추가합니다.
- `src/i18n.js` — `premium.price`: `₩2,200 해금 · 3종 팩 ₩4,900` (ko/en 동일 가격).
- `store-assets/gplay/listing_ko.txt` — 스토어 등록정보에 적은 가격: "개별 ₩2,200 / 3종 팩 ₩4,900".
- 3종 팩 ID 만 `hidden_pack_3` 로 지정된 이름을 그대로 사용했고, 개별 3종은 기존 상품 ID 관례(`ship_<기체id>_<가격>`)로 정했습니다.

## Google Play Console 등록 값

1. Play Console → 앱 `스타 디펜더: 레트로` → **수익 창출 → 제품 → 인앱 상품** → `상품 만들기`.
2. 위 표의 **상품 ID**를 글자 그대로 붙여넣습니다(나중에 바꿀 수 없습니다).
3. 이름·설명은 표의 표시 이름/해금 내용을 그대로 쓰면 됩니다.
4. 가격은 각 행의 원화 가격 입력(Play 가 나라별 가격을 자동 변환).
5. 활성화 → 상태 `활성` 확인. (실제 결제는 앱이 내부 테스트 트랙에 올라가고 라이선스 테스터 계정으로 설치했을 때 테스트 무료 결제로 확인 가능)

> ⚠️ 상품 ID 와 가격을 바꾸려면 `native/native-bridge.js` 의 `PRODUCTS` 와 이 문서를 함께 고쳐야 하며, Google Play Console 의 상품 ID 는 생성 후 변경할 수 없습니다. `node scripts/verify.mjs` 가 브리지 ↔ 이 문서의 ID 집합이 같은지 검사합니다.

## 결제 흐름 (브리지 동작)

1. `www/index.html` 프리미엄 기체 모달(🔒 ???) 아래에 Android 전용 버튼 두 개가 나타납니다.
   - `🔓 이 기체 해금 · ₩2,200` → 현재 열린 기체의 `ship_<id>_2200`
   - `🔓 히든 3종 팩 해금 · ₩4,900` → `hidden_pack_3`
   (가격 문구는 Play 가 알려준 현지 통화 `priceString` 이 있으면 그 값으로 바뀝니다)
2. `NativePurchases.purchaseProduct({ productIdentifier, productType: 'inapp', quantity: 1, isConsumable: false })`
3. 성공 → `localStorage['star_def_premium_owned']` 에 기체 id 추가 → 토스트 → 약 0.9초 뒤 페이지 새로고침 → 시작 화면 카드의 자물쇠/모자이크가 해제된 상태로 표시.
4. 앱을 다시 켜면 `getPurchases({ productType: 'inapp' })` 로 보유 내역을 읽어 자동 복원(기기 변경·재설치 대비).
5. 비소모성 상품은 플러그인 기본값(`autoFinishTransactions: true`)으로 Google Play Billing 의 구매 확인(acknowledge)이 자동 처리됩니다. (3일 안에 확인하지 않으면 Play 가 자동 환불하므로, 이 기본값을 끄지 마세요)
6. 취소(`USER_CANCELED`)·보유 중(`ALREADY_OWNED`)·청구 불가 등은 토스트로 안내하고 앱은 그대로 동작합니다.

## 수동 확인 (기기에서)

```js
// Chrome 원격 디버깅(WebView inspector) 콘솔에서
await window.__STAR_NATIVE__.getProducts();        // Play 상품 정보(가격 포함)
await window.__STAR_NATIVE__.purchaseShip('seraphim'); // 결제 창 → 해금
window.__STAR_NATIVE__.ownedShips();               // ['seraphim']
await window.__STAR_NATIVE__.showRewarded();       // 보상형 광고 1회
await window.__STAR_NATIVE__.showInterstitial();   // 전면 광고 1회
```
