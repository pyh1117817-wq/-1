#!/usr/bin/env node
// 정적 검증 — 빌드 전에 JS 문법, JSON, 설정 일관성, 상품 ID 문서 일치, 필수 파일을 확인합니다.
// 실행: node scripts/verify.mjs   (실패 시 exit code 1)
import { readFileSync, existsSync, readdirSync, statSync, mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_ID = 'com.aiinvestment.stardefender';
const EXPECTED_PRODUCTS = ['ship_seraphim_2200', 'ship_bahamut_2200', 'ship_void_2200', 'hidden_pack_3'];

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed += 1; console.log(`  ✅ ${name}`); }
  else { failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}
function read(p) { return readFileSync(path.join(root, p), 'utf8'); }
function exists(p) { return existsSync(path.join(root, p)); }
function walk(dir, out = []) {
  const abs = path.join(root, dir);
  if (!existsSync(abs)) return out;
  for (const name of readdirSync(abs)) {
    const rel = path.join(dir, name);
    if (statSync(path.join(root, rel)).isDirectory()) walk(rel, out);
    else out.push(rel);
  }
  return out;
}

// ── 1. JS 문법 검사 (node --check, ESM 파일은 임시 .mjs 로) ─────────────────
function syntaxCheck(rel) {
  const abs = path.join(root, rel);
  const src = readFileSync(abs, 'utf8');
  const isEsm = /^\s*(import|export)\s/m.test(src);
  if (!isEsm) {
    const r = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
    return r.status === 0 ? null : (r.stderr || r.stdout || 'syntax error').trim();
  }
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'verify-esm-'));
  try {
    const copy = path.join(tmp, 'check.mjs');
    copyFileSync(abs, copy);
    const r = spawnSync(process.execPath, ['--check', copy], { encoding: 'utf8' });
    return r.status === 0 ? null : (r.stderr || r.stdout || 'syntax error').trim();
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const jsFiles = [
  ...walk('native'),
  ...walk('scripts').filter((f) => f.endsWith('.js') || f.endsWith('.mjs') || f.endsWith('.cjs')),
  ...walk('www/native'),
  ...walk('www/vendor'),
  ...walk('www/assets').filter((f) => f.endsWith('.js')),
  ...walk('www/src').filter((f) => f.endsWith('.js')),
].filter((f) => f.endsWith('.js') || f.endsWith('.mjs') || f.endsWith('.cjs'));

console.log('▶ JS 문법 (node --check)');
for (const f of jsFiles) {
  const err = syntaxCheck(f);
  check(`node --check ${f}`, !err, err ? err.split('\n').slice(0, 3).join(' ') : '');
}

// ── 2. JSON 파싱 ───────────────────────────────────────────────────────────
console.log('▶ JSON');
for (const f of ['package.json', 'capacitor.config.json', 'native-config.json', 'www/native-config.json']) {
  let ok = false; let detail = '';
  try { JSON.parse(read(f)); ok = true; } catch (e) { detail = e.message; }
  check(`JSON ${f}`, ok, detail);
}

// ── 3. capacitor.config / Android 프로젝트 일관성 ───────────────────────────
console.log('▶ Capacitor · Android 설정');
const capCfg = JSON.parse(read('capacitor.config.json'));
check('capacitor.config appId', capCfg.appId === APP_ID, capCfg.appId);
check('capacitor.config webDir = www', capCfg.webDir === 'www', String(capCfg.webDir));
check('capacitor.config appName', capCfg.appName === '스타 디펜더: 레트로', String(capCfg.appName));

const gradle = exists('android/app/build.gradle') ? read('android/app/build.gradle') : '';
check('android/app/build.gradle namespace', gradle.includes(`namespace = "${APP_ID}"`));
check('android/app/build.gradle applicationId', gradle.includes(`applicationId "${APP_ID}"`));
check('android/app/build.gradle 서명 환경변수 4종', ['KEYSTORE_FILE', 'KEYSTORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD'].every((k) => gradle.includes(k)));
check('android/app/build.gradle keystore 없으면 unsigned (signingConfig 조건부)', gradle.includes('hasReleaseKeystore ? signingConfigs.release : null'));

const manifest = exists('android/app/src/main/AndroidManifest.xml') ? read('android/app/src/main/AndroidManifest.xml') : '';
check('AndroidManifest AdMob APPLICATION_ID meta-data', manifest.includes('com.google.android.gms.ads.APPLICATION_ID') && manifest.includes('@string/admob_app_id'));
check('AndroidManifest BILLING 권한', manifest.includes('com.android.vending.BILLING'));
check('AndroidManifest INTERNET 권한', manifest.includes('android.permission.INTERNET'));

const strings = exists('android/app/src/main/res/values/strings.xml') ? read('android/app/src/main/res/values/strings.xml') : '';
check('strings.xml app_name', strings.includes('<string name="app_name">스타 디펜더: 레트로</string>'));
const nativeCfg = JSON.parse(read('native-config.json'));
const wwwCfg = JSON.parse(read('www/native-config.json'));
check('strings.xml admob_app_id == native-config appId', strings.includes(`<string name="admob_app_id">${nativeCfg.admob.appId}</string>`), nativeCfg.admob.appId);
check('www/native-config.json == native-config.json (admob)', JSON.stringify(wwwCfg.admob) === JSON.stringify(nativeCfg.admob));

const mainActivity = exists(`android/app/src/main/java/${APP_ID.replace(/\./g, '/')}/MainActivity.java`);
check('MainActivity.java 패키지 경로', mainActivity);

// ── 4. www 구성 + index.html 브리지 삽입 ────────────────────────────────────
console.log('▶ www (WebView 자산)');
const indexHtml = exists('www/index.html') ? read('www/index.html') : '';
check('www/index.html 존재', !!indexHtml);
for (const asset of ['./vendor/capacitor.js', './vendor/admob-plugin.js', './vendor/native-purchases-plugin.js', './native/native-bridge.js']) {
  check(`index.html → ${asset} 참조`, indexHtml.includes(`src="${asset}"`));
  check(`www/${asset.slice(2)} 파일 존재`, exists('www/' + asset.slice(2)));
}
check('index.html 에 구매 버튼 2개 (#nativeBuyShipBtn/#nativeBuyPackBtn)', indexHtml.includes('id="nativeBuyShipBtn"') && indexHtml.includes('id="nativeBuyPackBtn"'));
check('브리지 스크립트가 앱 모듈보다 먼저 (<script type="module")', (() => {
  const bridgeIdx = indexHtml.indexOf('./native/native-bridge.js');
  const moduleIdx = indexHtml.indexOf('<script type="module"');
  return bridgeIdx > 0 && moduleIdx > 0 && bridgeIdx < moduleIdx;
})());

// ── 5. 인앱 상품 ID (브리지 ↔ 문서) ─────────────────────────────────────────
console.log('▶ 인앱 상품 ID');
const bridgeSrc = read('native/native-bridge.js');
const productsBlock = (bridgeSrc.match(/var PRODUCTS = \{([\s\S]*?)\n  \};/) || [])[1] || '';
const bridgeIds = Array.from(productsBlock.matchAll(/^\s{4}([a-z][a-z0-9_]*):\s*\{/gm)).map((m) => m[1]);
check(`브리지 상품 ID ${EXPECTED_PRODUCTS.length}개`, JSON.stringify(bridgeIds) === JSON.stringify(EXPECTED_PRODUCTS), bridgeIds.join(','));
check('모든 상품 ID 가 Play 상품 ID 규칙(소문자·숫자·_ , 40자 이내)', bridgeIds.every((id) => /^[a-z][a-z0-9_]*$/.test(id) && id.length <= 40));

const inappDoc = exists('INAPP_PRODUCTS.md') ? read('INAPP_PRODUCTS.md') : '';
check('INAPP_PRODUCTS.md 존재', !!inappDoc);
for (const id of EXPECTED_PRODUCTS) check(`INAPP_PRODUCTS.md 에 ${id}`, inappDoc.includes(id));
const docIds = Array.from(new Set(Array.from(inappDoc.matchAll(/`([a-z][a-z0-9_]{3,40})`/g)).map((m) => m[1]).filter((id) => /^(ship_|hidden_pack_)/.test(id))));
check('INAPP_PRODUCTS.md 상품 ID 집합 == 브리지', JSON.stringify(docIds.sort()) === JSON.stringify([...EXPECTED_PRODUCTS].sort()), docIds.join(','));

// ── 6. GitHub Actions 워크플로 ──────────────────────────────────────────────
console.log('▶ GitHub Actions 워크플로');
const wfPath = '.github/workflows/build-aab.yml';
check('워크플로 파일 존재', exists(wfPath));
const wf = exists(wfPath) ? read(wfPath) : '';
for (const s of ['ANDROID_KEYSTORE_BASE64', 'KEYSTORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD']) check(`워크플로 시크릿 ${s}`, wf.includes(`secrets.${s}`));
check('워크플로 runs-on ubuntu-latest', wf.includes('runs-on: ubuntu-latest'));
check('워크플로 JDK 21', /java-version:\s*['"]?21['"]?/.test(wf));
check('워크플로 Android platform 37.0', wf.includes('platforms;android-37.0'));
check('워크플로 bundleRelease', wf.includes('bundleRelease'));
check('워크플로 upload-artifact', wf.includes('actions/upload-artifact'));

// ── 7. 릴리스 문서 ──────────────────────────────────────────────────────────
console.log('▶ 릴리스 문서');
check('README_RELEASE.md 존재', exists('README_RELEASE.md'));
const readme = exists('README_RELEASE.md') ? read('README_RELEASE.md') : '';
for (const s of ['ANDROID_KEYSTORE_BASE64', 'KEYSTORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD']) check(`README_RELEASE.md 시크릿 ${s}`, readme.includes(s));
check('README_RELEASE.md 에 AdMob 교체 위치(native-config.json)', readme.includes('native-config.json'));

// ── 결과 ────────────────────────────────────────────────────────────────────
console.log(`\n결과: 통과 ${passed} / 실패 ${failures.length}`);
if (failures.length) {
  console.log('실패 항목:'); for (const f of failures) console.log(' - ' + f);
  process.exit(1);
}
console.log('✅ 스타 디펜더: 레트로 android-app 정적 검증 통과');
