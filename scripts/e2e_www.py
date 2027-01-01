#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""스타 디펜더 www/ 를 실제 Chromium(Playwright)으로 (선택 도구: pip install playwright && playwright install chromium) 띄워 브리지 + 프리미엄 결제 버튼 + 보상형 부활 훅을 검증."""
import functools, http.server, socketserver, threading, sys, os
from playwright.sync_api import sync_playwright

WWW = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'www')

FAKE_NATIVE_JS = r"""
(() => {
  const listeners = {};
  let cbSeq = 0;
  window.androidBridge = { postMessage() {} };
  window.__purchased = new Set();
  window.__calls = [];
  window.Capacitor = {
    nativePromise(plugin, method, options) {
      window.__calls.push(plugin + '.' + method);
      return new Promise((resolve, reject) => setTimeout(() => {
        try {
          switch (plugin + '.' + method) {
            case 'AdMob.requestConsentInfo': resolve({ status: 'NOT_REQUIRED', canRequestAds: true, isConsentFormAvailable: false }); break;
            case 'AdMob.initialize': resolve(); break;
            case 'AdMob.prepareInterstitial': resolve({ adUnitId: options && options.adId }); break;
            case 'AdMob.showInterstitial': (listeners.interstitialAdDismissed || []).forEach((fn) => fn({})); resolve(); break;
            case 'AdMob.prepareRewardVideoAd': resolve({ adUnitId: options && options.adId }); break;
            case 'AdMob.showRewardVideoAd': resolve({ type: 'reward', amount: 1 }); break;
            case 'NativePurchases.isBillingSupported': resolve({ isBillingSupported: true }); break;
            case 'NativePurchases.getProducts': resolve({ products: (options.productIdentifiers || []).map((id) => ({ identifier: id, title: id, description: '', price: 2200, priceString: '₩2,200', currencyCode: 'KRW' })) }); break;
            case 'NativePurchases.getPurchases': resolve({ purchases: [] }); break;
            case 'NativePurchases.purchaseProduct': {
              const id = options.productIdentifier;
              if (window.__purchased.has(id)) { const e = new Error('already'); e.code = 'ITEM_ALREADY_OWNED'; reject(e); break; }
              window.__purchased.add(id);
              resolve({ productIdentifier: id, purchaseToken: 'tok-' + id, transactionId: 'tx-' + id, productType: 'inapp', isAcknowledged: true });
              break;
            }
            default: reject(new Error('unhandled ' + plugin + '.' + method));
          }
        } catch (e) { reject(e); }
      }, 5));
    },
    nativeCallback(plugin, method, options, callback) {
      const id = 'cb' + (++cbSeq);
      if (method === 'addListener') { (listeners[options.eventName] = listeners[options.eventName] || []).push(callback); }
      return id;
    },
    PluginHeaders: [
      { name: 'AdMob', methods: ['requestConsentInfo','showConsentForm','initialize','prepareInterstitial','showInterstitial','prepareRewardVideoAd','showRewardVideoAd','removeListener'].map(n => ({ name: n, rtype: 'promise' })).concat([{ name: 'addListener', rtype: 'callback' }]) },
      { name: 'NativePurchases', methods: ['isBillingSupported','getProducts','getPurchases','purchaseProduct','acknowledgePurchase','consumePurchase','restorePurchases'].map(n => ({ name: n, rtype: 'promise' })) },
    ],
  };
})();
"""

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def serve(directory):
    handler = functools.partial(Quiet, directory=directory)
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port

results = []
def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('✅ ' if cond else '❌ ') + name + ((' — ' + str(detail)) if (detail and not cond) else ''))

httpd, port = serve(WWW)
url = f"http://127.0.0.1:{port}/index.html?lang=ko"

with sync_playwright() as p:
    browser = p.chromium.launch()

    # ── 1) 네이티브 모드 ──
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script(FAKE_NATIVE_JS)
    page.goto(url, wait_until="load")
    page.wait_for_timeout(1200)

    check("페이지 JS 오류 없음", len(errors) == 0, errors[:3])
    check("__STAR_NATIVE__ 준비", page.evaluate("!!window.__STAR_NATIVE__ && window.__STAR_NATIVE__.native === true"))
    check("window.sdk.showRewarded 설치", page.evaluate("!!(window.sdk && typeof window.sdk.showRewarded === 'function')"))
    check("상품 4개 정의", page.evaluate("Object.keys(window.__STAR_NATIVE__.products).length") == 4)
    check("프리미엄 카드 3개 렌더", page.locator("#premiumGrid .ship-opt").count() == 3, page.locator("#premiumGrid .ship-opt").count())

    # 보상형 부활 훅
    r = page.evaluate("window.sdk.showRewarded()")
    check("window.sdk.showRewarded → { rewarded:true }", r.get("rewarded") is True, r)
    r = page.evaluate("window.__STAR_NATIVE__.showInterstitial()")
    check("showInterstitial → shown", r.get("shown") is True, r)

    # 첫 번째 프리미엄 카드(세라핌) 클릭 → 모달 → 구매 버튼 표시
    page.locator("#premiumGrid .ship-opt").first.click()
    page.wait_for_timeout(400)
    check("프리미엄 모달 열림", page.evaluate("!document.getElementById('premiumModal').classList.contains('hide')"))
    check("모달 제목 = 세라핌/SERAPHIM", page.locator("#premiumName").inner_text().strip().upper() in ("세라핌", "SERAPHIM"), page.locator("#premiumName").inner_text())
    disp = page.evaluate("getComputedStyle(document.getElementById('nativeIapRow')).display")
    check("#nativeIapRow 표시(flex)", disp == "flex", disp)
    label = page.locator("#nativeBuyShipBtn").inner_text()
    check("이 기체 해금 버튼 라벨(₩2,200)", "이 기체 해금" in label and "2,200" in label, label)
    pack_label = page.locator("#nativeBuyPackBtn").inner_text()
    check("3종 팩 버튼 라벨", ("3종 팩" in pack_label or "3-Pack" in pack_label), pack_label)

    # 세라핌 개별 구매 → localStorage 반영 + 새로고침
    page.click("#nativeBuyShipBtn")
    page.wait_for_timeout(300)
    check("결제 중: star_def_premium_owned 에 seraphim 이후 반영 예정(대기 전)",
          page.evaluate("localStorage.getItem('star_def_premium_owned')") in (None, "[]", '["seraphim"]'))
    page.wait_for_timeout(1800)  # 0.9초 뒤 reload
    page.wait_for_load_state("load")
    page.wait_for_timeout(800)
    owned = page.evaluate("localStorage.getItem('star_def_premium_owned')")
    check("결제 후 star_def_premium_owned = [seraphim]", owned is not None and "seraphim" in owned, owned)
    check("reload 후에도 JS 오류 없음", len(errors) == 0, errors[:3])

    # 다시 세라핌 모달 → 이미 보유 표시 + 버튼 비활성
    page.locator("#premiumGrid .ship-opt").first.click()
    page.wait_for_timeout(400)
    check("보유 기체 모달: 구매 버튼 '이미 보유' 비활성", page.locator("#nativeBuyShipBtn").is_disabled() and "보유" in page.locator("#nativeBuyShipBtn").inner_text(), page.locator("#nativeBuyShipBtn").inner_text())
    # 팩 구매
    page.click("#nativeBuyPackBtn")
    page.wait_for_timeout(2200)
    page.wait_for_load_state("load")
    owned2 = page.evaluate("JSON.parse(localStorage.getItem('star_def_premium_owned') || '[]')")
    check("3종 팩 결제 후 3대 모두 보유", sorted(owned2) == ["bahamut", "seraphim", "void"], owned2)
    check("팩 결제 후 JS 오류 없음", len(errors) == 0, errors[:3])
    ctx.close()

    # ── 2) 웹 모드 (Capacitor 없음) ──
    ctx2 = browser.new_context(viewport={"width": 390, "height": 844})
    page2 = ctx2.new_page()
    errors2 = []
    page2.on("pageerror", lambda e: errors2.append(str(e)))
    page2.goto(url, wait_until="load")
    page2.wait_for_timeout(1000)
    check("웹 모드: JS 오류 없음", len(errors2) == 0, errors2[:3])
    check("웹 모드: window.sdk 미생성", page2.evaluate("window.sdk === undefined"))
    check("웹 모드: __STAR_NATIVE__.native=false", page2.evaluate("window.__STAR_NATIVE__ && window.__STAR_NATIVE__.native === false"))
    page2.locator("#premiumGrid .ship-opt").first.click()
    page2.wait_for_timeout(300)
    disp2 = page2.evaluate("getComputedStyle(document.getElementById('nativeIapRow')).display")
    check("웹 모드: 구매 버튼 숨김(display:none)", disp2 == "none", disp2)
    ctx2.close()
    browser.close()

httpd.shutdown()
fails = [r for r in results if not r[1]]
print(f"\n결과: 통과 {len(results)-len(fails)} / 실패 {len(fails)}")
if fails:
    for name, _, detail in fails: print(' -', name, detail)
    sys.exit(1)
print("✅ star-defender www Playwright 통합 테스트 통과")
