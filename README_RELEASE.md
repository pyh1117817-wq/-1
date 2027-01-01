# 스타 디펜더: 레트로 — Android(Capacitor 9) 릴리스 준비 문서

> 패키지명 `com.aiinvestment.stardefender` · 앱 이름 `스타 디펜더: 레트로`
> 이 폴더(`star-defender/android-app/`)는 기존 웹 빌드(`../dist-web/`, 라이브 `star-defender-game.surge.sh`)를 **읽기만 해서 복사**해 만든 독립 Android 프로젝트입니다. 기존 웹 소스·빌드·배포는 손대지 않았습니다.

## 1. 구성

```
android-app/
├─ package.json / package-lock.json     Capacitor 9.2.1 · AdMob 9.1.2 · native-purchases 9.0.2
├─ capacitor.config.json                appId · appName · webDir(www)
├─ native-config.json                   ★ AdMob 앱 ID·광고 단위 ID·테스트 모드 교체하는 단 한 곳
├─ native/native-bridge.js              ★ 네이티브 브리지 (AdMob 보상형/전면 + Play Billing + UI 연결)
├─ www/                                 WebView 자산 (../dist-web 복사 + 브리지 삽입 + vendor 번들)
│  ├─ index.html                        브리지 스크립트 4개 + 네이티브 구매 버튼 2개 삽입됨
│  ├─ vendor/capacitor.js               @capacitor/core UMD
│  ├─ vendor/admob-plugin.js            @capacitor-community/admob UMD
│  ├─ vendor/native-purchases-plugin.js @capgo/native-purchases UMD
│  ├─ native/native-bridge.js           native/ 복사본
│  └─ native-config.json                native-config.json 런타임 사본
├─ android/                             Capacitor 가 생성한 Gradle 프로젝트 (커스터마이즈 완료)
│  ├─ app/build.gradle                  서명(환경변수) 조건부 + 버전 + R8
│  ├─ app/proguard-rules.pro            Capacitor/AdMob/Billing 유지 규칙
│  ├─ app/src/main/AndroidManifest.xml  AdMob APPLICATION_ID meta-data + BILLING 권한
│  ├─ app/src/main/res/...              적응형 아이콘·스플래시·strings.xml(admob_app_id)
│  └─ gradle/wrapper                    Gradle 9.8.2 · AGP 9.4.1 · compileSdk 37 · JDK 21
├─ scripts/
│  ├─ prepare-www.mjs                   ../dist-web → www 복사 + index.html 패치 + config 반영
│  ├─ apply-config.mjs                  native-config.json → www/native-config.json + strings.xml
│  ├─ make_android_assets.py            아이콘(적응형)·스플래시 PNG 생성 (PIL)
│  ├─ verify.mjs                        정적 검증 (JS·JSON·설정·상품ID·워크플로)
│  ├─ smoke-bridge.mjs                  브리지 스모크 테스트 (가짜 Capacitor vm, 19 체크)
│  ├─ e2e_www.py                        (선택) 실제 Chromium Playwright 통합 테스트 22 체크 — python3 + playwright 필요
│  ├─ cap.mjs / cap-userinfo-shim.cjs   `npx cap` 대체 (컨테이너에서도 동작)
├─ store-assets/icon_512.png            아이콘 원본 (= ../store-assets/gplay/icon_512.png)
├─ INAPP_PRODUCTS.md                    ★ 인앱 상품 ID 전체 표 (4개) + 등록 방법
├─ README_RELEASE.md                    이 문서
└─ .github/workflows/build-aab.yml      ★ GitHub Actions 서명/unsigned .aab 자동 빌드
```

### 버전 (2027-01-01 npm 최신 호환 확인)

| 패키지 | 버전 | 비고 |
|---|---|---|
| `@capacitor/core` / `@capacitor/cli` / `@capacitor/android` | 9.2.1 | CLI 는 Node ≥ 24 요구 |
| `@capacitor-community/admob` | 9.1.2 | Capacitor 9 전용, Google Mobile Ads Next-Gen 1.7.0 + UMP 4.0.0 |
| `@capgo/native-purchases` | 9.0.2 | Capacitor 9 전용, Google Play Billing Library **9.1.0**, 무료·제3자 서비스 불필요 (RevenueCat 불필요) |
| Gradle / AGP | 9.8.2 / 9.4.1 | Capacitor 9 템플릿 기본값, **JDK 21**, compileSdk/targetSdk **37**, minSdk 26 |
| Android SDK 플랫폼 | `platforms;android-37.0` + `build-tools;37.0.0` | API 37 부터는 마이너 버전 포함 이름(`android-37.0`)이 실제 패키지 |

## 2. GitHub 푸시 & Secret 4개

### 2.1 저장소 만들기 (아직 안 함 — 메인이 진행)

```bash
cd work/apps-in-toss/star-defender/android-app
git init -b main
git add -A
git commit -m "feat: 스타 디펜더: 레트로 Android(Capacitor 9) + AdMob + Play Billing + AAB 워크플로"
gh repo create star-defender-android --private --source=. --remote=origin --push
# 또는 저장소를 먼저 만들고:
# git remote add origin https://github.com/pyh1117817-wq/star-defender-android.git && git push -u origin main
```

- `.gitignore` 는 `node_modules/`, `android/.gradle`, `android/app/build`, `android/keystore`, `android/app/src/main/assets/public`(cap sync 산출물) 등을 제외합니다.
- `android/app/src/main/assets/capacitor.config.json`·`capacitor.plugins.json` 등 cap sync 가 만드는 파일은 커밋하지 않아도 워크플로의 `cap sync` 가 다시 만듭니다.

### 2.2 GitHub Secrets (Settings → Secrets and variables → Actions → **Secrets**)

| Secret 이름 | 값 | 설명 |
|---|---|---|
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 release.jks` 결과 문자열 | 업로드 키스토어(.jks) 전체를 base64 로 |
| `KEYSTORE_PASSWORD` | 키스토어 비밀번호 | |
| `KEY_ALIAS` | 키 별칭 (예: `upload`) | |
| `KEY_PASSWORD` | 키 비밀번호 | 보통 키스토어와 동일 |

4개가 모두 있으면 **서명된 `.aab`**, 하나라도 없으면 **unsigned `.aab`** 로 빌드되어 Artifact 로 올라갑니다. (워크플로는 unsigned 도 실패로 보지 않습니다)

키스토어 만들기 (최초 1회, 로컬 PC):

```bash
keytool -genkeypair -v -keystore upload-keystore.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 upload-keystore.jks > upload-keystore.jks.b64   # 이 파일 내용을 ANDROID_KEYSTORE_BASE64 에
```

> 서명 키를 잃으면 같은 패키지명으로 앱을 업데이트할 수 없습니다. 키스토어와 비밀번호는 별도 안전한 곳(금고 등)에 보관하세요. `android/keystore/` 는 `.gitignore` 로 제외되어 커밋되지 않습니다.

### 2.3 선택 사항 — 저장소 Variables (Settings → … → **Variables**)

| Variable | 용도 |
|---|---|
| `ADMOB_APP_ID` | 실제 AdMob 앱 ID (`ca-app-pub-…~…`) — 지정 시 `native-config.json` 값보다 우선 |
| `ADMOB_INTERSTITIAL_ID` | 실제 전면 광고 단위 ID |
| `ADMOB_REWARDED_ID` | 실제 보상형 광고 단위 ID |
| `ADMOB_TEST_MODE` | `false` 로 설정해야 실제 광고 ID 가 운영 광고로 동작 (기본 `true`) |
| `APP_VERSION_CODE` / `APP_VERSION_NAME` | Play 업로드마다 올리는 versionCode / versionName (기본 1 / 1.0.0) |

## 3. AdMob ID 교체 위치

AdMob 앱 ID 와 광고 단위 ID 를 바꾸는 곳은 **`native-config.json` 한 곳**입니다.

```json
{
  "admob": {
    "testMode": true,
    "appId": "ca-app-pub-3940256099942544~3347511713",
    "interstitialId": "ca-app-pub-3940256099942544/1033173712",
    "rewardedId": "ca-app-pub-3940256099942544/5224354917"
  },
  "ads": { "interstitialEveryN": 2, "preloadOnStart": true },
  "billing": { "enabled": true }
}
```

1. 값 3개를 실제 ID 로 바꾸고 `testMode` 를 `false` 로.
2. `node scripts/apply-config.mjs` 실행 → 자동 반영
   - `www/native-config.json` (런타임 브리지가 읽는 광고 단위 ID·테스트 모드)
   - `android/app/src/main/res/values/strings.xml` 의 `<string name="admob_app_id">` ← `AndroidManifest.xml` 의 `com.google.android.gms.ads.APPLICATION_ID` meta-data 가 참조
3. `node scripts/cap.mjs sync android` 로 WebView 자산에 복사.

현재 값은 **Google 공식 테스트 ID** 입니다 (앱 ID `…~3347511713`, 전면 `…/1033173712`, 보상형 `…/5224354917`). 이 값 그대로면 어떤 기기에서도 테스트 광고만 나오고 계정에 무효 트래픽 위험이 없습니다.

## 4. 인앱 상품 (Google Play 인앱 상품 ID 전체 표 — 4개)

| # | 상품 ID | 이름 | 가격 | 내용 |
|---|---|---|---|---|
| 1 | `ship_seraphim_2200` | 세라핌 | ₩2,200 | 히든 기체 `seraphim` 해금 |
| 2 | `ship_bahamut_2200` | 바하무트 | ₩2,200 | 히든 기체 `bahamut` 해금 |
| 3 | `ship_void_2200` | 보이드 | ₩2,200 | 히든 기체 `void` 해금 |
| 4 | `hidden_pack_3` | 히든 기체 3종 팩 | ₩4,900 | 히든 기체 3대 전부 해금 |

자세한 등록 방법·결제 흐름·수동 확인 명령은 **[INAPP_PRODUCTS.md](./INAPP_PRODUCTS.md)** 참고. 상품 정의의 단일 소스는 `native/native-bridge.js` 의 `PRODUCTS` 입니다.

## 5. 기능 연결 포인트 (게임 ↔ 네이티브)

### 5.1 광고 (AdMob)

| 게임 동작 | 원래 웹 빌드 | Android 빌드에서 |
|---|---|---|
| 게임오버 **"광고 보고 부활"** (`reviveBtn`) | 광고 SDK 없는 웹 → 무료 부활 | 브리지가 `window.sdk.showRewarded()` 를 제공 → 게임의 `getReviveMode()` 가 `'ext'` 로 바뀌어 **실제 AdMob 보상형 광고** 재생, `{ rewarded:true }` 일 때만 `grantRevive()` |
| 전면 광고 | 웹 빌드에 없음 | `window.__STAR_NATIVE__.showInterstitial()` (UMP 동의 → initialize → prepare → show → 닫힘까지 대기) 로 준비. 2판마다 1회 등 흐름에 연결할 때 호출 |
| 기타 | — | `window.__STAR_NATIVE__.showRewarded()` 로 언제든 보상형 1회 |

- 브리지는 시작 시 자동으로 광고를 띄우지 않습니다. 동의(UMP: `requestConsentInfo` → 필요 시 `showConsentForm` → `canRequestAds` 확인) → `initialize` → `prepare*` → `show*` 순서를 지킵니다.
- `native-config.json` 의 `admob.testMode: true` 면 각 광고 요청에 `isTesting: true` 를 붙입니다.
- 광고 로드/표시 실패·취소는 게임을 막지 않습니다(토스트 안내만).

### 5.2 결제 (Google Play Billing)

- 프리미엄 기체 모달에 Android 전용 버튼 2개(`#nativeBuyShipBtn` "이 기체 해금", `#nativeBuyPackBtn` "히든 3종 팩")가 `www/index.html` 에 삽입되어 있습니다 (`display:none` → 브리지가 네이티브일 때만 표시).
- 결제 성공 → `localStorage['star_def_premium_owned']` 에 기체 id 추가 → 페이지 새로고침 → 카드 잠금 해제. 앱 시작 시 보유 내역 자동 복원.
- 웹 빌드(`dist-web`)의 원래 버튼/문구/동작은 그대로입니다 (`window.__STAR_NATIVE__.native === false` 인 일반 브라우저에서는 아무 것도 하지 않음).
- 게임 소스에서 프리미엄 해금을 읽는 키: `star_def_premium_owned` (배열: `"seraphim"`, `"bahamut"`, `"void"`). → `src/main.js` `isPremiumOwned()`.

### 5.3 콘솔 디버그 API

```js
window.__STAR_NATIVE__.platform            // 'android' | 'web'
window.__STAR_NATIVE__.products            // 상품 정의 4개
await window.__STAR_NATIVE__.showRewarded()     // { rewarded, reason? }
await window.__STAR_NATIVE__.showInterstitial() // { shown, reason? }
await window.__STAR_NATIVE__.getProducts()      // Play 가격 포함 상품 정보
await window.__STAR_NATIVE__.restore()          // 보유 복원
await window.__STAR_NATIVE__.purchase('hidden_pack_3')
```

## 6. GitHub Actions 워크플로 (`.github/workflows/build-aab.yml`)

- 트리거: `main`/`master` 푸시 · 수동 `workflow_dispatch` (`bundleRelease`/`assembleRelease`/`assembleDebug` 선택)
- 러너: `ubuntu-latest` · Node 24 · Temurin JDK 21 · Android SDK `platforms;android-37.0`, `build-tools;37.0.0`, `platform-tools`
- 단계: checkout → npm ci → `node scripts/verify.mjs` → `apply-config`(Variables 우선) → `cap.mjs sync android` → keystore base64 디코드(시크릿 있을 때만) → `./gradlew --no-daemon bundleRelease` → 산출물 찾기 → `actions/upload-artifact@v7` (보관 30일)
- Artifact 이름: `star-defender-android-<run_number>-signed|unsigned` · 파일은 `app-release.aab`(서명) 또는 `app-release-unsigned.aab`(unsigned)
- 서명은 `android/app/build.gradle` 이 환경변수 `KEYSTORE_FILE`·`KEYSTORE_PASSWORD`·`KEY_ALIAS`·`KEY_PASSWORD` 를 읽어 `signingConfigs.release` 를 적용합니다. 키스토어가 없으면 `signingConfig null` → unsigned.

## 7. 로컬 빌드·갱신 명령

```bash
cd work/apps-in-toss/star-defender/android-app
# 웹 빌드를 새로 만들었을 때만 (../dist-web → www 재복사 + 패치 + config 반영)
node scripts/prepare-www.mjs
# 검증 (JS 문법·JSON·상품 ID 문서 일치·워크플로 등) + 브리지 스모크
npm run verify        # = node scripts/verify.mjs && node scripts/smoke-bridge.mjs
# (선택) 실제 브라우저 통합 테스트 — python3 + playwright 설치 시
python3 scripts/e2e_www.py
# Android 프로젝트로 복사 + 플러그인 동기화
node scripts/cap.mjs sync android
# 로컬에서 실제 빌드하려면 JDK 21 + Android SDK 필요 (이 작업 환경에는 없음 → GitHub Actions 에서 수행)
cd android && ./gradlew bundleRelease
```

- 아이콘·스플래시 재생성: `python3 scripts/make_android_assets.py` (원본 `store-assets/icon_512.png`, PIL 필요)
- `npx cap ...` 대신 `node scripts/cap.mjs ...` 를 쓰면 `os.userInfo()` 가 없는 컨테이너에서도 동작합니다 (CI 에서는 둘 다 무방).

## 8. 검증 결과 (2027-01-01, 이 환경)

- `node scripts/verify.mjs` → **통과 65 / 실패 0** (JS 문법, JSON, 설정, 상품 ID 4개, 워크플로, 문서)
- `node scripts/smoke-bridge.mjs` → **통과 19 / 실패 0** (가짜 Capacitor 브리지에서 동의→initialize→prepare→show 순서, 보상형·전면, `window.sdk.showRewarded`, 4상품 결제·해금·중복 구매·보유 복원, 웹 모드 no-op)
- `python3 scripts/e2e_www.py` (실제 Chromium/Playwright) → **통과 22 / 실패 0** (프리미엄 카드→모달→`#nativeIapRow` 표시→세라핌 구매→새로고침 후 해금 유지→3종 팩 구매, 웹 모드에서는 구매 버튼 숨김·JS 오류 0)
- `python3 -c "import yaml; …"` 로 `.github/workflows/build-aab.yml` YAML 파싱 성공, `on`·`jobs.build-aab.steps` 구조 확인
- 모든 JSON(`package.json`, `package-lock.json`, `capacitor.config.json`, `native-config.json`, `www/native-config.json`) 파싱 성공
- `node --check` 통과: `native/native-bridge.js`, `scripts/*.mjs`, `scripts/*.cjs`, `www/native/native-bridge.js`, `www/vendor/*.js`, `www/assets/index-*.js`
- 이 환경에는 JDK/Android SDK 가 없어 **Gradle `.aab` 빌드는 실행하지 못했습니다** → GitHub Actions 에서 첫 빌드로 확인합니다.

## 9. 남은 일 (사람이 해야 하는 것)

1. GitHub 비공개 저장소 생성 + 푸시 (§2.1), Secret 4개 등록 (§2.2)
2. Actions `Build Android AAB` 실행 → Artifact 에서 `.aab` 확인 (서명 여부 확인)
3. Play Console: AdMob 앱 계정·광고 단위 생성 → `native-config.json` 에 실제 ID 반영, 인앱 상품 4개 생성 (`INAPP_PRODUCTS.md`)
4. 내부 테스트 트랙에 `.aab` 업로드 → 라이선스 테스터 계정으로 광고(테스트/실제)·결제 테스트
5. 실제 출시(프로덕션) 제출은 메인/사용자 확인 후
