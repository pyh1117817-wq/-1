/*!
 * 스타 디펜더: 레트로 — Android(Capacitor 9) 네이티브 브리지
 * ---------------------------------------------------------------------------
 * 이 파일은 www/index.html 의 <head> 에서 앱 모듈보다 먼저 실행됩니다.
 * (vendor/capacitor.js → vendor/admob-plugin.js → vendor/native-purchases-plugin.js 뒤)
 *
 *  1) AdMob (UMP 동의 → initialize → 전면/보상형)
 *     - 보상형: 게임오버 "광고 보고 부활" 버튼이 쓰는 window.sdk.showRewarded() 를 제공합니다.
 *       (게임의 getReviveMode() 가 'ext' 로 바뀌어 실제 AdMob 보상형 광고가 재생됩니다)
 *     - 전면  : window.__STAR_NATIVE__.showInterstitial() — 2판마다 1회 등 게임 흐름에 연결
 *  2) Google Play 인앱 결제 (@capgo/native-purchases, Play Billing 9.x)
 *     - 히든 기체 3대(세라핌·바하무트·보이드) 개별 ₩2,200 / 3종 팩 ₩4,900
 *     - 결제 성공 시 localStorage('star_def_premium_owned') 에 반영하고 페이지를 새로고침합니다.
 *     - 앱 시작 시 restore(보유 복원)로 기기를 바꿔도 해금 상태를 되살립니다.
 *
 * AdMob 앱 ID·광고 단위 ID·테스트 모드는 android-app/native-config.json 한 곳에서 바꾸고
 * `node scripts/apply-config.mjs` 를 실행하면 www/native-config.json 과 strings.xml 에 반영됩니다.
 * (지금 값은 Google 공식 테스트 ID — 실제 ID 로 바꾸기 전까지는 테스트 광고만 나옵니다)
 */
(function () {
  'use strict';

  // ── 0. 기본 설정 (native-config.json 을 못 읽었을 때의 안전한 기본값 = Google 테스트 ID) ──
  var DEFAULT_CONFIG = {
    admob: {
      testMode: true,
      appId: 'ca-app-pub-3940256099942544~3347511713',
      interstitialId: 'ca-app-pub-3940256099942544/1033173712',
      rewardedId: 'ca-app-pub-3940256099942544/5224354917'
    },
    ads: { interstitialEveryN: 2, preloadOnStart: true },
    billing: { enabled: true }
  };

  // ── 1. 인앱 상품 정의 (Google Play Console 에 똑같은 ID 로 등록) ──────────────
  //  · kind 'ship' : 히든 기체 1대 해금 (ships key = 게임 SHIPS[].id)
  //  · kind 'pack' : 히든 기체 3종 팩 (hidden_pack_3)
  var PRODUCTS = {
    ship_seraphim_2200: { kind: 'ship', shipId: 'seraphim', price: 2200, title: '세라핌', titleEn: 'Seraphim' },
    ship_bahamut_2200: { kind: 'ship', shipId: 'bahamut', price: 2200, title: '바하무트', titleEn: 'Bahamut' },
    ship_void_2200: { kind: 'ship', shipId: 'void', price: 2200, title: '보이드', titleEn: 'Void' },
    hidden_pack_3: { kind: 'pack', ships: ['seraphim', 'bahamut', 'void'], price: 4900, title: '히든 기체 3종 팩', titleEn: 'Hidden Fighter 3-Pack' }
  };
  var PACK_ID = 'hidden_pack_3';
  var PREMIUM_OWNED_KEY = 'star_def_premium_owned'; // 게임(main.js)이 읽는 키 — 값: ["seraphim", ...]
  var PREMIUM_SHIP_ORDER = ['seraphim', 'bahamut', 'void']; // 시작 화면 프리미엄 카드 순서 (= SHIPS 의 premium 순서)
  var SHIP_PRODUCT = { seraphim: 'ship_seraphim_2200', bahamut: 'ship_bahamut_2200', void: 'ship_void_2200' };

  // ── 2. 플랫폼/플러그인 감지 (일반 브라우저에서는 아무 것도 하지 않음) ─────────
  var win = typeof window !== 'undefined' ? window : {};
  var cap = win.Capacitor || null;
  var isNative = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  var plugins = (cap && cap.Plugins) || {};
  var AdMob = isNative ? (plugins.AdMob || null) : null;
  var Billing = isNative ? (plugins.NativePurchases || null) : null;

  function log() {
    try {
      var args = Array.prototype.slice.call(arguments);
      args.unshift('[star-native]');
      console.log.apply(console, args);
    } catch (e) { /* ignore */ }
  }
  function warn() {
    try {
      var args = Array.prototype.slice.call(arguments);
      args.unshift('[star-native]');
      console.warn.apply(console, args);
    } catch (e) { /* ignore */ }
  }
  function codeOf(err) {
    if (!err) return 'UNKNOWN';
    return String(err.code || err.message || err);
  }
  function isCancelError(err) {
    var c = codeOf(err).toUpperCase();
    return c.indexOf('USER_CANCELED') >= 0 || c.indexOf('USER_CANCELLED') >= 0 || c.indexOf('REWARDED_AD_CANCELLED') >= 0 || c.indexOf('CANCEL') >= 0;
  }

  // ── 3. 설정 로드 (www/native-config.json) ────────────────────────────────
  var configPromise = null;
  function loadConfig() {
    if (configPromise) return configPromise;
    configPromise = new Promise(function (resolve) {
      var done = function (cfg) {
        var merged = {
          admob: Object.assign({}, DEFAULT_CONFIG.admob, (cfg && cfg.admob) || {}),
          ads: Object.assign({}, DEFAULT_CONFIG.ads, (cfg && cfg.ads) || {}),
          billing: Object.assign({}, DEFAULT_CONFIG.billing, (cfg && cfg.billing) || {})
        };
        resolve(merged);
      };
      if (typeof fetch !== 'function') { done(null); return; }
      fetch('./native-config.json', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(done)
        .catch(function () { done(null); });
    });
    return configPromise;
  }

  // ── 4. 토스트 (게임의 #toast / .open 클래스 재사용) ────────────────────────
  function toast(message, ms) {
    try {
      var el = document.getElementById('toast');
      if (!el) return;
      el.textContent = message;
      el.classList.add('open');
      clearTimeout(toast._t);
      toast._t = setTimeout(function () { el.classList.remove('open'); }, ms || 2600);
    } catch (e) { /* ignore */ }
  }
  // 게임(i18n.js detectLang)과 같은 규칙: ?lang= → localStorage('star_def_lang') → navigator.language (ko* 만 한국어, 그 외 영어)
  function currentLang() {
    try {
      var q = win.location && win.location.search ? win.location.search : '';
      var m = /[?&]lang=(ko|en)/i.exec(q);
      if (m) return m[1].toLowerCase();
      var saved = win.localStorage && win.localStorage.getItem('star_def_lang');
      if (saved && /^(ko|en)/i.test(String(saved))) return String(saved).slice(0, 2).toLowerCase();
      var nav = (win.navigator && win.navigator.language) || '';
      if (/^ko/i.test(String(nav))) return 'ko';
      if (nav) return 'en';
    } catch (e) { /* ignore */ }
    return 'ko';
  }
  function isEnglish() { return currentLang() === 'en'; }
  function msg(ko, en) { return isEnglish() ? en : ko; }

  // ══════════════════════════ AdMob ══════════════════════════
  var adsReady = false;
  var adsInitPromise = null;
  var interstitialEventsBound = false;
  var interstitialWaiters = [];

  function ensureAds() {
    if (!AdMob) return Promise.resolve(false);
    if (adsReady) return Promise.resolve(true);
    if (adsInitPromise) return adsInitPromise;
    adsInitPromise = (async function () {
      // 1) UMP 동의 정보 → 필요하면 동의 폼
      try {
        var info = await AdMob.requestConsentInfo();
        if (info && info.isConsentFormAvailable && info.status === 'REQUIRED') {
          info = await AdMob.showConsentForm();
        }
        if (info && info.canRequestAds === false) {
          warn('canRequestAds=false (동의 거부 상태) — 광고를 요청하지 않습니다');
          adsInitPromise = null;
          return false;
        }
      } catch (e) {
        warn('consent info 실패(계속 진행):', codeOf(e));
      }
      // 2) SDK 초기화
      try {
        await AdMob.initialize();
        adsReady = true;
        log('AdMob initialize 완료');
        return true;
      } catch (e) {
        warn('AdMob initialize 실패:', codeOf(e));
        adsInitPromise = null;
        return false;
      }
    })();
    return adsInitPromise;
  }

  function bindInterstitialEvents() {
    if (!AdMob || interstitialEventsBound) return;
    interstitialEventsBound = true;
    try {
      Promise.resolve(AdMob.addListener('interstitialAdDismissed', function () {
        flushInterstitialWaiters({ shown: true });
      })).catch(function () {});
      Promise.resolve(AdMob.addListener('interstitialAdFailedToShow', function (err) {
        flushInterstitialWaiters({ shown: false, reason: 'FAILED_TO_SHOW', detail: codeOf(err) });
      })).catch(function () {});
    } catch (e) {
      warn('interstitial 이벤트 등록 실패:', codeOf(e));
    }
  }
  function flushInterstitialWaiters(result) {
    var list = interstitialWaiters.splice(0, interstitialWaiters.length);
    for (var i = 0; i < list.length; i++) {
      try { list[i](result); } catch (e) { /* ignore */ }
    }
  }

  /** 보상형 광고 1회 → { rewarded:boolean, reason? }  (취소/실패해도 예외를 던지지 않음) */
  async function showRewarded() {
    if (!AdMob) return { rewarded: false, reason: 'unavailable' };
    var ok = await ensureAds();
    if (!ok) return { rewarded: false, reason: 'unavailable' };
    var cfg = await loadConfig();
    var adId = cfg.admob.rewardedId;
    var opts = { adId: adId };
    if (cfg.admob.testMode) opts.isTesting = true;
    try {
      await AdMob.prepareRewardVideoAd(opts);
      var reward = await AdMob.showRewardVideoAd({ adId: adId });
      log('보상형 광고 보상 획득:', reward && reward.type, reward && reward.amount);
      return { rewarded: true, type: reward && reward.type, amount: reward && reward.amount };
    } catch (e) {
      if (isCancelError(e)) return { rewarded: false, reason: 'cancelled' };
      warn('보상형 광고 실패:', codeOf(e));
      return { rewarded: false, reason: 'failed', detail: codeOf(e) };
    }
  }

  /** 전면 광고 1회 → { shown:boolean, reason? }  (광고가 닫힌 뒤 resolve) */
  async function showInterstitial() {
    if (!AdMob) return { shown: false, reason: 'unavailable' };
    var ok = await ensureAds();
    if (!ok) return { shown: false, reason: 'unavailable' };
    var cfg = await loadConfig();
    var adId = cfg.admob.interstitialId;
    var opts = { adId: adId };
    if (cfg.admob.testMode) opts.isTesting = true;
    bindInterstitialEvents();
    var waitPromise = new Promise(function (resolve) {
      interstitialWaiters.push(resolve);
      // 광고가 닫힘 이벤트를 놓쳐도 게임이 영원히 멈추지 않도록 안전 타임아웃
      setTimeout(function () {
        var idx = interstitialWaiters.indexOf(resolve);
        if (idx >= 0) { interstitialWaiters.splice(idx, 1); resolve({ shown: true, timedOut: true }); }
      }, 120000);
    });
    try {
      await AdMob.prepareInterstitial(opts);
      await AdMob.showInterstitial({ adId: adId });
      return await waitPromise;
    } catch (e) {
      flushInterstitialWaiters({ shown: false, reason: 'failed', detail: codeOf(e) });
      warn('전면 광고 실패:', codeOf(e));
      return { shown: false, reason: 'failed', detail: codeOf(e) };
    }
  }

  // ══════════════════════════ Google Play Billing ══════════════════════════
  function readOwned() {
    try {
      var raw = JSON.parse(win.localStorage.getItem(PREMIUM_OWNED_KEY) || '[]');
      return Array.isArray(raw) ? raw.map(String) : [];
    } catch (e) { return []; }
  }
  function writeOwned(ids) {
    var uniq = [];
    for (var i = 0; i < ids.length; i++) if (ids[i] && uniq.indexOf(ids[i]) < 0) uniq.push(ids[i]);
    try { win.localStorage.setItem(PREMIUM_OWNED_KEY, JSON.stringify(uniq)); } catch (e) { /* ignore */ }
    return uniq;
  }
  function productShips(productId) {
    var def = PRODUCTS[productId];
    if (!def) return [];
    return def.kind === 'pack' ? def.ships.slice() : [def.shipId];
  }
  /** 상품(또는 팩)을 로컬 해금 상태에 반영. 새로 해금된 기체 id 배열을 돌려줌 */
  function grantLocal(productId) {
    var ships = productShips(productId);
    if (!ships.length) return [];
    var owned = readOwned();
    var added = [];
    for (var i = 0; i < ships.length; i++) {
      if (owned.indexOf(ships[i]) < 0) { owned.push(ships[i]); added.push(ships[i]); }
    }
    writeOwned(owned);
    return added;
  }
  function ownsShip(shipId) { return readOwned().indexOf(shipId) >= 0; }
  function ownsProduct(productId) { return productShips(productId).every(ownsShip); }

  var billingSupported = null;
  var productCache = {};
  async function ensureBilling() {
    if (!Billing) return false;
    if (billingSupported !== null) return billingSupported;
    try {
      var res = await Billing.isBillingSupported();
      billingSupported = !!(res && res.isBillingSupported);
    } catch (e) {
      warn('isBillingSupported 실패:', codeOf(e));
      billingSupported = false;
    }
    return billingSupported;
  }

  /** 스토어 상품 정보(로컬 통화 가격 포함) 조회 → { productId: {title, priceString, ...} } */
  async function getProducts() {
    if (!(await ensureBilling())) return {};
    try {
      var res = await Billing.getProducts({ productIdentifiers: Object.keys(PRODUCTS), productType: 'inapp' });
      var list = (res && res.products) || [];
      var map = {};
      for (var i = 0; i < list.length; i++) { if (list[i] && list[i].identifier) map[list[i].identifier] = list[i]; }
      productCache = map;
      return map;
    } catch (e) {
      warn('getProducts 실패:', codeOf(e));
      return {};
    }
  }

  /** 보유 복원: Play 에서 비소모성 구매 내역을 읽어 해금 상태에 반영. 새로 반영된 기체 id 배열 반환 */
  async function restoreOwned() {
    if (!(await ensureBilling())) return [];
    var added = [];
    try {
      var res = await Billing.getPurchases({ productType: 'inapp' });
      var purchases = (res && res.purchases) || [];
      for (var i = 0; i < purchases.length; i++) {
        var p = purchases[i];
        if (!p || !p.productIdentifier) continue;
        if (PRODUCTS[p.productIdentifier]) added = added.concat(grantLocal(p.productIdentifier));
      }
    } catch (e) {
      warn('getPurchases 실패:', codeOf(e));
    }
    return added;
  }

  /**
   * 결제 실행 → { ok, productId, added[], cancelled?, reason?, detail? }
   * 비소모성 상품이라 acknowledge 는 플러그인 기본값(autoFinishTransactions=true)으로 자동 처리됩니다.
   */
  async function purchase(productId) {
    var def = PRODUCTS[productId];
    if (!def) return { ok: false, productId: productId, reason: 'UNKNOWN_PRODUCT' };
    if (ownsProduct(productId)) return { ok: false, productId: productId, reason: 'ALREADY_OWNED' };
    if (!(await ensureBilling())) return { ok: false, productId: productId, reason: 'BILLING_UNAVAILABLE' };
    try {
      var result = await Billing.purchaseProduct({
        productIdentifier: productId,
        productType: 'inapp',
        quantity: 1,
        isConsumable: false
      });
      var added = grantLocal(productId);
      log('결제 성공:', productId, '→ 해금', added.join(','));
      return { ok: true, productId: productId, added: added, transactionId: (result && result.transactionId) || null };
    } catch (e) {
      var code = codeOf(e);
      if (isCancelError(e)) return { ok: false, productId: productId, cancelled: true, reason: 'USER_CANCELED' };
      warn('결제 실패:', productId, code);
      return { ok: false, productId: productId, reason: code };
    }
  }

  function purchaseShip(shipId) {
    var pid = SHIP_PRODUCT[shipId];
    if (!pid) return Promise.resolve({ ok: false, reason: 'UNKNOWN_PRODUCT' });
    return purchase(pid);
  }
  function purchaseHiddenPack() { return purchase(PACK_ID); }

  // ══════════════════════════ UI 연결 (구매 버튼 + 언어) ══════════════════════════
  var currentPremiumShip = null;
  function detectPremiumShipFromDom() {
    // 우선순위 1: 프리미엄 카드 클릭 기록(#premiumGrid 안 카드 순서 = seraphim, bahamut, void)
    if (currentPremiumShip) return currentPremiumShip;
    // 우선순위 2: 모달 제목(#premiumName)의 이름으로 추정
    try {
      var name = (document.getElementById('premiumName') || {}).textContent || '';
      var n = name.trim();
      if (n === '세라핌' || /seraphim/i.test(n)) return 'seraphim';
      if (n === '바하무트' || /bahamut/i.test(n)) return 'bahamut';
      if (n === '보이드' || /void/i.test(n)) return 'void';
    } catch (e) { /* ignore */ }
    return null;
  }

  function refreshBuyButtons() {
    if (!isNative) return;
    var row = document.getElementById('nativeIapRow');
    if (!row) return;
    var shipId = detectPremiumShipFromDom();
    var shipBtn = document.getElementById('nativeBuyShipBtn');
    var packBtn = document.getElementById('nativeBuyPackBtn');
    row.style.display = 'flex';
    if (shipBtn) {
      var pid = shipId ? SHIP_PRODUCT[shipId] : null;
      var price = (productCache[pid] && productCache[pid].priceString) || ('₩' + (PRODUCTS[pid] ? PRODUCTS[pid].price.toLocaleString() : '2,200'));
      if (shipId && ownsShip(shipId)) {
        shipBtn.disabled = true;
        shipBtn.textContent = msg('✅ 이미 보유한 기체예요', '✅ Already owned');
      } else {
        shipBtn.disabled = !pid;
        shipBtn.textContent = msg('🔓 이 기체 해금 · ' + price, '🔓 Unlock this fighter · ' + price);
      }
    }
    if (packBtn) {
      var packPrice = (productCache[PACK_ID] && productCache[PACK_ID].priceString) || ('₩' + PRODUCTS[PACK_ID].price.toLocaleString());
      if (ownsProduct(PACK_ID)) {
        packBtn.disabled = true;
        packBtn.textContent = msg('✅ 3종 팩 보유 완료', '✅ 3-Pack owned');
      } else {
        packBtn.disabled = false;
        packBtn.textContent = msg('🔓 히든 3종 팩 해금 · ' + packPrice, '🔓 Hidden 3-Pack · ' + packPrice);
      }
    }
  }

  async function onBuyClick(productId, label) {
    var res = await purchase(productId);
    if (res.ok) {
      toast(msg('✅ 결제 완료! ' + label + ' 해금 — 화면을 새로 고칩니다', '✅ Purchase complete: ' + label + ' unlocked — reloading'), 2200);
      setTimeout(function () { try { win.location.reload(); } catch (e) { /* ignore */ } }, 900);
      return;
    }
    if (res.cancelled) { toast(msg('결제를 취소했어요', 'Purchase canceled')); return; }
    if (res.reason === 'ALREADY_OWNED') { toast(msg('이미 보유하고 있어요', 'Already owned')); refreshBuyButtons(); return; }
    toast(msg('결제할 수 없어요 (' + (res.reason || 'ERROR') + ')', 'Could not complete purchase (' + (res.reason || 'ERROR') + ')'), 3200);
    refreshBuyButtons();
  }

  function bindUi() {
    if (!isNative) return;
    // 1) 프리미엄 카드 클릭 기록 (모달이 열리기 전에 어떤 기체인지 알아둠)
    document.addEventListener('click', function (ev) {
      try {
        var t = ev.target;
        var grid = document.getElementById('premiumGrid');
        if (!grid || !t || !t.closest) return;
        var card = t.closest('.ship-opt');
        if (card && grid.contains(card)) {
          var cards = Array.prototype.slice.call(grid.querySelectorAll('.ship-opt'));
          var idx = cards.indexOf(card);
          if (idx >= 0 && idx < PREMIUM_SHIP_ORDER.length) currentPremiumShip = PREMIUM_SHIP_ORDER[idx];
        }
      } catch (e) { /* ignore */ }
    }, true);

    // 2) 구매 버튼 클릭
    document.addEventListener('click', function (ev) {
      try {
        var t = ev.target;
        if (!t || !t.closest) return;
        if (t.closest('#nativeBuyShipBtn')) {
          var shipId = detectPremiumShipFromDom();
          if (!shipId) { toast(msg('기체를 먼저 선택해 주세요', 'Choose a fighter first')); return; }
          onBuyClick(SHIP_PRODUCT[shipId], msg(PRODUCTS[SHIP_PRODUCT[shipId]].title, PRODUCTS[SHIP_PRODUCT[shipId]].titleEn));
        } else if (t.closest('#nativeBuyPackBtn')) {
          onBuyClick(PACK_ID, msg(PRODUCTS[PACK_ID].title, PRODUCTS[PACK_ID].titleEn));
        }
      } catch (e) { /* ignore */ }
    }, true);

    // 3) 프리미엄 모달이 열릴 때마다 버튼/가격 갱신
    try {
      var modal = document.getElementById('premiumModal');
      if (modal && typeof MutationObserver === 'function') {
        new MutationObserver(function () {
          if (!modal.classList.contains('hide')) refreshBuyButtons();
        }).observe(modal, { attributes: true, attributeFilter: ['class'] });
      }
    } catch (e) { /* ignore */ }
  }

  // ══════════════════════════ window.sdk (게임의 외부 광고 SDK 훅) ══════════════════════════
  // 게임 dist-web(main.js) 은 window.sdk.showRewarded 가 있으면 'ext' 모드로 동작합니다:
  //   · 게임오버 "광고 보고 부활" → window.sdk.showRewarded() → { rewarded:true } 일 때만 부활
  //   · getReviveMode() === 'ext' → 부활 버튼 문구도 "광고 보고 부활"로 표시
  if (isNative && AdMob) {
    win.sdk = win.sdk || {};
    if (typeof win.sdk.showRewarded !== 'function') {
      win.sdk.showRewarded = function () {
        return showRewarded().then(function (r) {
          if (!r.rewarded && r.reason && r.reason !== 'cancelled') toast(msg('지금은 광고를 볼 수 없어요. 잠시 후 다시 시도해 주세요.', 'Ad not available right now. Please try again later.'));
          else if (r.reason === 'cancelled') toast(msg('광고를 끝까지 보면 부활할 수 있어요', 'Watch the full ad to revive'));
          return { rewarded: !!r.rewarded, reason: r.reason || null };
        }).catch(function () { return { rewarded: false, reason: 'error' }; });
      };
    }
  }

  // ══════════════════════════ 공개 API ══════════════════════════
  win.__STAR_NATIVE__ = {
    platform: isNative ? 'android' : 'web',
    native: isNative,
    admobAvailable: !!AdMob,
    billingAvailable: !!Billing,
    products: PRODUCTS,
    loadConfig: loadConfig,
    // 광고
    showRewarded: showRewarded,
    showInterstitial: showInterstitial,
    // 결제
    getProducts: getProducts,
    restore: restoreOwned,
    purchase: purchase,
    purchaseShip: purchaseShip,
    purchaseHiddenPack: purchaseHiddenPack,
    ownedShips: readOwned,
    ownsShip: ownsShip,
    ownsProduct: ownsProduct,
    // UI
    refreshBuyButtons: refreshBuyButtons
  };

  // ══════════════════════════ 앱 시작 시퀀스 ══════════════════════════
  async function boot() {
    if (!isNative) return;
    bindUi();
    try {
      await loadConfig();
      // 보유 복원(기기 변경·재설치 대비) — 새로 해금된 게 있으면 카드가 갱신되도록 1회 새로고침
      var added = await restoreOwned();
      if (added.length) {
        log('보유 복원으로 새로 해금:', added.join(','));
        try { win.location.reload(); } catch (e) { /* ignore */ }
        return;
      }
      await getProducts();
      refreshBuyButtons();
    } catch (e) {
      warn('boot 실패:', codeOf(e));
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    setTimeout(boot, 0);
  }
})();
