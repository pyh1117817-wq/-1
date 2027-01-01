#!/usr/bin/env node
// 네이티브 브리지 스모크 테스트 (Node vm, 외부 의존성 없음)
//   vendor/capacitor.js → admob-plugin.js → native-purchases-plugin.js → native/native-bridge.js 를
//   가짜 Capacitor 네이티브 브리지 환경에서 실제 순서대로 실행해 AdMob·결제·해금 반영을 검증합니다.
// 실행: node scripts/smoke-bridge.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const www = path.join(root, 'www');

let passed = 0;
const fails = [];
function expect(name, cond, detail) {
  if (cond) { passed += 1; console.log(`  ✅ ${name}`); }
  else { fails.push(name + (detail ? ' — ' + detail : '')); console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}

function createBrowserContext({ native }) {
  const storage = new Map();
  const logs = [];
  const listeners = {};
  let callbackSeq = 0;
  const win = {};
  win.window = win; win.self = win; win.globalThis = win;
  win.console = { log: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) };
  win.setTimeout = (fn, ms) => { const t = globalThis.setTimeout(fn, Math.min(ms || 0, 5)); if (t.unref) t.unref(); return t; };
  win.clearTimeout = (t) => { try { globalThis.clearTimeout(t); } catch (e) { /* ignore */ } };
  win.setInterval = (fn, ms) => { const t = globalThis.setInterval(fn, ms); if (t.unref) t.unref(); return t; };
  win.clearInterval = (t) => { try { globalThis.clearInterval(t); } catch (e) { /* ignore */ } };
  win.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  win.fetch = async (url) => {
    if (String(url).includes('native-config.json')) return { ok: true, json: async () => JSON.parse(readFileSync(path.join(www, 'native-config.json'), 'utf8')) };
    throw new Error('unexpected fetch ' + url);
  };
  win.location = { search: '', reload: () => { logs.push('[reload]'); } };
  win.navigator = { userAgent: 'node' };

  // 가짜 DOM (브리지가 다루는 요소만)
  const elements = {};
  function el(id, tag = 'div') {
    const e = {
      id, tagName: tag.toUpperCase(), style: {}, textContent: '', innerHTML: '', disabled: false,
      _classes: new Set(),
      classList: { add(c) { e._classes.add(c); }, remove(c) { e._classes.delete(c); }, contains(c) { return e._classes.has(c); } },
      addEventListener() {}, querySelectorAll() { return []; }, querySelector() { return null; }, closest() { return null; },
    };
    elements[id] = e;
    return e;
  }
  for (const id of ['toast', 'premiumModal', 'premiumName', 'premiumGrid', 'nativeIapRow', 'nativeBuyShipBtn', 'nativeBuyPackBtn']) el(id);
  win.document = {
    readyState: 'complete',
    documentElement: { lang: 'ko' },
    getElementById: (id) => elements[id] || null,
    addEventListener: () => {},
    createElement: (tag) => el('tmp-' + Math.random(), tag),
    body: { appendChild() {} },
  };

  const nativeCalls = [];
  const purchased = new Set();
  if (native) {
    win.androidBridge = { postMessage() {} };
    win.Capacitor = {
      nativePromise(plugin, method, options) {
        nativeCalls.push({ plugin, method, options });
        return new Promise((resolve, reject) => {
          globalThis.setTimeout(() => {
            try {
              switch (plugin + '.' + method) {
                case 'AdMob.requestConsentInfo': resolve({ status: 'NOT_REQUIRED', canRequestAds: true, isConsentFormAvailable: false }); break;
                case 'AdMob.initialize': resolve(); break;
                case 'AdMob.prepareInterstitial': resolve({ adUnitId: options && options.adId }); break;
                case 'AdMob.showInterstitial': (listeners.interstitialAdDismissed || []).forEach((fn) => fn({})); resolve(); break;
                case 'AdMob.prepareRewardVideoAd': resolve({ adUnitId: options && options.adId }); break;
                case 'AdMob.showRewardVideoAd': resolve({ type: 'reward', amount: 1 }); break;
                case 'NativePurchases.isBillingSupported': resolve({ isBillingSupported: true }); break;
                case 'NativePurchases.getProducts':
                  resolve({ products: (options.productIdentifiers || []).map((id) => ({ identifier: id, title: id, description: '', price: 2200, priceString: '₩2,200', currencyCode: 'KRW' })) }); break;
                case 'NativePurchases.getPurchases': resolve({ purchases: [] }); break;
                case 'NativePurchases.purchaseProduct': {
                  const id = options.productIdentifier;
                  if (purchased.has(id)) { const e = new Error('Item already owned'); e.code = 'ITEM_ALREADY_OWNED'; reject(e); break; }
                  purchased.add(id);
                  resolve({ productIdentifier: id, purchaseToken: 'tok-' + id, transactionId: 'tx-' + id, productType: 'inapp', isAcknowledged: true });
                  break;
                }
                default: reject(new Error('fake native: unhandled ' + plugin + '.' + method));
              }
            } catch (e) { reject(e); }
          }, 0);
        });
      },
      nativeCallback(plugin, method, options, callback) {
        const id = 'cb' + (++callbackSeq);
        if (method === 'addListener') { (listeners[options.eventName] = listeners[options.eventName] || []).push(callback); return id; }
        return id;
      },
      PluginHeaders: [
        { name: 'AdMob', methods: [
          { name: 'requestConsentInfo', rtype: 'promise' }, { name: 'showConsentForm', rtype: 'promise' },
          { name: 'initialize', rtype: 'promise' }, { name: 'prepareInterstitial', rtype: 'promise' },
          { name: 'showInterstitial', rtype: 'promise' }, { name: 'prepareRewardVideoAd', rtype: 'promise' },
          { name: 'showRewardVideoAd', rtype: 'promise' }, { name: 'addListener', rtype: 'callback' },
          { name: 'removeListener', rtype: 'promise' },
        ] },
        { name: 'NativePurchases', methods: [
          { name: 'isBillingSupported', rtype: 'promise' }, { name: 'getProducts', rtype: 'promise' },
          { name: 'getPurchases', rtype: 'promise' }, { name: 'purchaseProduct', rtype: 'promise' },
          { name: 'acknowledgePurchase', rtype: 'promise' }, { name: 'consumePurchase', rtype: 'promise' },
          { name: 'restorePurchases', rtype: 'promise' },
        ] },
      ],
    };
  }
  return { win, storage, logs, nativeCalls, listeners, elements };
}

function loadFile(ctx, rel) {
  vm.runInContext(readFileSync(path.join(www, rel), 'utf8'), ctx, { filename: rel });
}
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

// ══════════════════════ 1) 네이티브(Android WebView) 모드 ══════════════════════
console.log('▶ 네이티브 모드 (가짜 Capacitor 브리지)');
{
  const env = createBrowserContext({ native: true });
  const ctx = vm.createContext(env.win);
  vm.runInContext(`window.Capacitor.isNativePlatform = () => true; window.Capacitor.getPlatform = () => 'android';`, ctx);
  for (const f of ['vendor/capacitor.js', 'vendor/admob-plugin.js', 'vendor/native-purchases-plugin.js', 'native/native-bridge.js']) loadFile(ctx, f);
  await flush();
  await new Promise((r) => setTimeout(r, 30));
  await flush();

  const api = env.win.__STAR_NATIVE__;
  expect('__STAR_NATIVE__ 존재', !!api);
  expect('native=true · admobAvailable · billingAvailable', api && api.native === true && api.admobAvailable === true && api.billingAvailable === true);
  expect('window.sdk.showRewarded 설치 (게임 부활 광고 연결)', env.win.sdk && typeof env.win.sdk.showRewarded === 'function');
  expect('상품 4개 정의', Object.keys(api.products).length === 4, Object.keys(api.products).join(','));
  expect('프리미엄 구매 버튼 표시(#nativeIapRow display:flex)', env.elements.nativeIapRow.style.display === 'flex');

  const rw = await api.showRewarded();
  expect('showRewarded → rewarded:true', rw.rewarded === true, JSON.stringify(rw));
  const sdkRw = await env.win.sdk.showRewarded();
  expect('window.sdk.showRewarded → { rewarded:true }', sdkRw.rewarded === true, JSON.stringify(sdkRw));
  const it = await api.showInterstitial();
  expect('showInterstitial → shown:true', it.shown === true, JSON.stringify(it));

  const prods = await api.getProducts();
  expect('getProducts → 4개', Object.keys(prods).length === 4, Object.keys(prods).join(','));

  const buy = await api.purchaseShip('seraphim');
  expect('purchaseShip(seraphim) → ok · seraphim 해금', buy.ok === true && buy.added.includes('seraphim'), JSON.stringify(buy));
  expect('localStorage star_def_premium_owned 에 seraphim', JSON.parse(env.storage.get('star_def_premium_owned')).includes('seraphim'));
  const dup = await api.purchaseShip('seraphim');
  expect('이미 보유 재구매 → ALREADY_OWNED', dup.ok === false && dup.reason === 'ALREADY_OWNED', JSON.stringify(dup));
  const pack = await api.purchaseHiddenPack();
  expect('purchaseHiddenPack → ok · 3종 전부 해금', pack.ok === true && ['seraphim', 'bahamut', 'void'].every((id) => api.ownsShip(id)), JSON.stringify(pack));
  expect('localStorage 값 = bahamut,seraphim,void', JSON.parse(env.storage.get('star_def_premium_owned')).sort().join(',') === 'bahamut,seraphim,void');
  const restored = await api.restore();
  expect('restore() 중복 없음 (added 0)', restored.length === 0, JSON.stringify(restored));

  const seq = env.nativeCalls.filter((c) => c.plugin === 'AdMob').map((c) => c.method);
  expect('AdMob 순서: consent → initialize → prepare → show', seq[0] === 'requestConsentInfo' && seq.indexOf('initialize') > 0 && seq.indexOf('prepareRewardVideoAd') > seq.indexOf('initialize') && seq.indexOf('showRewardVideoAd') > seq.indexOf('prepareRewardVideoAd'), seq.join(' > '));
  expect('AdMob initialize 1회', seq.filter((m) => m === 'initialize').length === 1);
}

// ══════════════════════ 2) 일반 웹 모드 (Capacitor 없음) ══════════════════════
console.log('▶ 일반 웹 모드 (브리지 no-op 확인)');
{
  const env = createBrowserContext({ native: false });
  const ctx = vm.createContext(env.win);
  loadFile(ctx, 'native/native-bridge.js');
  await flush();
  expect('웹에서는 __STAR_NATIVE__.native = false', env.win.__STAR_NATIVE__ && env.win.__STAR_NATIVE__.native === false);
  expect('웹에서는 window.sdk 를 만들지 않음', env.win.sdk === undefined);
}

console.log(`\n결과: 통과 ${passed} / 실패 ${fails.length}`);
if (fails.length) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
console.log('✅ 스타 디펜더 네이티브 브리지 스모크 테스트 통과');
