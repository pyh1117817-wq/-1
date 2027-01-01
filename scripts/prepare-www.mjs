#!/usr/bin/env node
// 웹 빌드(../dist-web)를 복사해 Android WebView 용 www/ 를 만듭니다.
//   1) ../dist-web → www (기존 웹 빌드/배포는 건드리지 않음)
//   2) Capacitor/AdMob/결제 플러그인 UMD 번들을 www/vendor 로 복사
//   3) native/native-bridge.js → www/native/
//   4) www/index.html 에 브리지 스크립트와 네이티브 전용 구매 버튼을 삽입
//   5) native-config.json → www/native-config.json 반영 (apply-config)
//
// 사용: node scripts/prepare-www.mjs [--source ../dist-web]
import { cpSync, rmSync, mkdirSync, existsSync, readFileSync, writeFileSync, copyFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { applyConfig } from './apply-config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const srcIdx = args.indexOf('--source');
const webSrc = path.resolve(root, srcIdx >= 0 && args[srcIdx + 1] ? args[srcIdx + 1] : process.env.WEB_BUILD_DIR || '../dist-web');
const wwwDir = path.join(root, 'www');

if (!existsSync(path.join(webSrc, 'index.html'))) {
  console.error(`[prepare-www] 웹 빌드를 찾을 수 없습니다: ${webSrc} (index.html 없음)`);
  process.exit(1);
}

// 1) 웹 빌드 복사
rmSync(wwwDir, { recursive: true, force: true });
mkdirSync(wwwDir, { recursive: true });
cpSync(webSrc, wwwDir, { recursive: true });
console.log(`[prepare-www] web → www 복사: ${webSrc} → ${wwwDir}`);

// 2) 벤더 번들 (Capacitor core + AdMob 플러그인 + Google Play Billing 플러그인)
const vendorDir = path.join(wwwDir, 'vendor');
mkdirSync(vendorDir, { recursive: true });
const vendorFiles = [
  ['@capacitor/core/dist/capacitor.js', 'capacitor.js'],
  ['@capacitor-community/admob/dist/plugin.js', 'admob-plugin.js'],
  ['@capgo/native-purchases/dist/plugin.js', 'native-purchases-plugin.js'],
];
for (const [from, to] of vendorFiles) {
  const src = path.join(root, 'node_modules', from);
  if (!existsSync(src)) {
    console.error(`[prepare-www] 플러그인 번들이 없습니다: ${from} — 먼저 npm install 을 실행하세요`);
    process.exit(1);
  }
  copyFileSync(src, path.join(vendorDir, to));
}
console.log('[prepare-www] vendor:', readdirSync(vendorDir).join(', '));

// 3) 네이티브 브리지 복사
const nativeSrc = path.join(root, 'native');
const nativeOut = path.join(wwwDir, 'native');
mkdirSync(nativeOut, { recursive: true });
for (const f of readdirSync(nativeSrc)) {
  if (f.endsWith('.js')) copyFileSync(path.join(nativeSrc, f), path.join(nativeOut, f));
}
console.log('[prepare-www] native:', readdirSync(nativeOut).join(', '));

// 4) index.html 패치 (앵커가 없으면 실패 — 웹 빌드가 바뀌었다는 뜻)
const indexPath = path.join(wwwDir, 'index.html');
let html = readFileSync(indexPath, 'utf8');

const HEAD_ANCHOR = '  <script type="module"';
const HEAD_SNIPPET = `  <!-- [android-native] Capacitor + AdMob + Google Play Billing 브리지 (scripts/prepare-www.mjs 자동 삽입) -->
  <script src="./vendor/capacitor.js"></script>
  <script src="./vendor/admob-plugin.js"></script>
  <script src="./vendor/native-purchases-plugin.js"></script>
  <script src="./native/native-bridge.js"></script>
`;

const BUY_ANCHOR = '      <button class="btn btn-sub" id="premiumCloseBtn"';
const BUY_SNIPPET = `      <div class="native-iap-row" id="nativeIapRow" style="display:none;flex-direction:column;gap:8px;margin-top:8px;">
        <button class="btn btn-primary" id="nativeBuyShipBtn">🔓 이 기체 해금 · ₩2,200</button>
        <button class="btn btn-sub" id="nativeBuyPackBtn">🔓 히든 3종 팩 해금 · ₩4,900</button>
      </div>
${BUY_ANCHOR}`;

if (html.includes('native-bridge.js')) {
  console.log('[prepare-www] index.html 에 이미 브리지가 삽입되어 있습니다 (원본 복사 직후라면 발생하지 않음)');
} else {
  if (!html.includes(HEAD_ANCHOR)) {
    console.error('[prepare-www] index.html 에서 앱 모듈 스크립트(<script type="module") 앵커를 찾지 못했습니다');
    process.exit(1);
  }
  html = html.replace(HEAD_ANCHOR, HEAD_SNIPPET + HEAD_ANCHOR);
  if (!html.includes(BUY_ANCHOR)) {
    console.error('[prepare-www] index.html 에서 프리미엄 모달 닫기 버튼 앵커를 찾지 못했습니다');
    process.exit(1);
  }
  html = html.replace(BUY_ANCHOR, BUY_SNIPPET);
  writeFileSync(indexPath, html, 'utf8');
  console.log('[prepare-www] index.html 패치 완료 (브리지 스크립트 4개 + 네이티브 구매 버튼 2개)');
}

// 5) native-config.json 반영
applyConfig(root);
console.log('[prepare-www] 완료 — 다음: node scripts/cap.mjs sync android');
