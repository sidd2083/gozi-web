import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const WEB_ROOT = path.resolve(import.meta.dirname, '..');
const SCRATCH_ROOT = path.resolve(WEB_ROOT, '..');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

// 1. Verify push route & idempotent dispatch source invariants
test('push API route contains server-side eventId deduplication', () => {
  const routeSrc = fs.readFileSync(path.join(WEB_ROOT, 'src/app/api/push/route.ts'), 'utf8');
  assert.match(routeSrc, /claimServerEventId/);
  assert.match(routeSrc, /skippedDuplicates/);
});

test('orderRoutingService has zero remaining dispatchExpoPushFast call sites', () => {
  const src = fs.readFileSync(path.join(WEB_ROOT, 'src/services/orderRoutingService.ts'), 'utf8');
  assert.equal(src.includes('dispatchExpoPushFast('), false, 'Found un-migrated dispatchExpoPushFast call');
  assert.match(src, /dispatchIdempotentNotification/);
  assert.match(src, /dispatchCustomerOrderEvent/);
});

test('firestore.rules allows fcmToken on shop updates and validates notificationEvents', () => {
  const rules = fs.readFileSync(path.join(WEB_ROOT, 'firestore.rules'), 'utf8');
  const shopFnMatch = rules.match(/function isValidShopOwnerUpdate\(\)[\s\S]*?\n\}/);
  assert.ok(shopFnMatch, 'Missing isValidShopOwnerUpdate()');
  assert.match(shopFnMatch[0], /'fcmToken'/);
  assert.match(shopFnMatch[0], /'expoPushToken'/);
  assert.match(rules, /match \/notificationEvents\/\{eventId\}/);
  assert.match(rules, /function isValidNotificationEvent\(/);
});

// 2. Simulate server-side eventId dedupe logic
test('eventId dedupe blocks duplicates within TTL and allows distinct events', () => {
  const TTL_MS = 10 * 60 * 1000;
  const seen = new Map();
  function claim(eventId, nowMs) {
    if (!eventId) return true;
    const prev = seen.get(eventId);
    if (prev && nowMs - prev < TTL_MS) return false;
    seen.set(eventId, nowMs);
    return true;
  }
  const t0 = 1_700_000_000_000;
  assert.equal(claim('NEW_SUB_sub1_shopA', t0), true);
  assert.equal(claim('NEW_SUB_sub1_shopA', t0 + 1000), false);
  assert.equal(claim('NEW_SUB_sub2_shopB', t0 + 1000), true);
  assert.equal(claim('NEW_SUB_sub1_shopA', t0 + TTL_MS + 1), true);
});

// 3. Simulate 6-digit OTP verification rules matching shopAppService.ts
test('6-digit OTP enforces length, expiry, 5-attempt lockout, and per-shop independence', () => {
  const MAX_AGE_MS = 6 * 60 * 60 * 1000;
  function makeSubOrder(id, shopId, otp, issuedAtMs) {
    return {
      id,
      shopId,
      status: 'READY_FOR_PICKUP',
      riderId: 'rider-1',
      expectedOtp: otp,
      issuedAtMs,
      pickupOtpVerified: false,
      pickupOtpAttempts: 0,
    };
  }
  function verify(sub, enteredRaw, nowMs) {
    const clean = String(enteredRaw).replace(/[^0-9]/g, '').trim();
    if (clean.length !== 6) throw new Error('Enter all 6 digits');
    if (sub.pickupOtpVerified) return { alreadyVerified: true };
    if (sub.pickupOtpAttempts >= 5) throw new Error('Locked out (5/5)');
    if (nowMs - sub.issuedAtMs > MAX_AGE_MS) throw new Error('Expired');
    if (clean !== sub.expectedOtp) {
      sub.pickupOtpAttempts += 1;
      throw new Error(`Wrong OTP (${5 - sub.pickupOtpAttempts} left)`);
    }
    sub.pickupOtpVerified = true;
    sub.status = 'PICKED_UP';
    return { alreadyVerified: false };
  }

  const t0 = 1_700_000_000_000;
  const subA = makeSubOrder('subA', 'shopA', '482910', t0);
  const subB = makeSubOrder('subB', 'shopB', '482910', t0);

  // Too short rejected
  assert.throws(() => verify(subA, '4829', t0 + 1000), /6 digits/);
  // Wrong OTP increments attempts and locks after 5
  for (let i = 1; i <= 5; i++) {
    assert.throws(() => verify(subB, '000000', t0 + 1000), /Wrong OTP/);
  }
  assert.throws(() => verify(subB, '482910', t0 + 1000), /Locked out/);

  // Expired OTP rejected
  const subExpired = makeSubOrder('subE', 'shopE', '123456', t0);
  assert.throws(() => verify(subExpired, '123456', t0 + MAX_AGE_MS + 1), /Expired/);

  // Independent Shop A still verifies cleanly even when Shop B is locked
  const res1 = verify(subA, '482 910', t0 + 2000);
  assert.equal(res1.alreadyVerified, false);
  assert.equal(subA.pickupOtpVerified, true);
  assert.equal(subB.pickupOtpVerified, false);
  // Idempotent re-verify
  const res2 = verify(subA, '482910', t0 + 3000);
  assert.equal(res2.alreadyVerified, true);
});

// 4. Location staleness threshold (>90s must never render as live)
test('location staleness labels fixes older than 90s as stale', () => {
  const STALE_MS = 90_000;
  function freshness(tsMs, nowMs) {
    const ageMs = Math.max(0, nowMs - tsMs);
    if (ageMs > STALE_MS) {
      return { isStale: true, mins: Math.max(1, Math.round(ageMs / 60_000)) };
    }
    return { isStale: false, mins: 0 };
  }
  const now = 1_700_000_200_000;
  assert.equal(freshness(now - 30_000, now).isStale, false);
  assert.equal(freshness(now - 90_000, now).isStale, false);
  assert.deepEqual(freshness(now - 120_000, now), { isStale: true, mins: 2 });
});

// 5. Verify CartScreen includes variant id in idempotency key signature
test('CartScreen idempotency signature includes variant id', () => {
  const cartSrc = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/screens/CartScreen.tsx'),
    'utf8'
  );
  assert.match(cartSrc, /i\.variant\?\.id \|\| 'base'/);
});

// 6. Verify Shop App wires single 6-digit OTP component and Rider App adds limit(10)
test('Shop App uses OtpSixDigitInput and Consumer/Rider queries are bounded', () => {
  const shopApp = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-shop-app/App.tsx'), 'utf8');
  const shopCard = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-shop-app/src/components/ShopOrderCard.tsx'), 'utf8');
  assert.match(shopCard, /OtpSixDigitInput/);
  assert.match(shopApp, /ShopOrderCard/);
  assert.match(shopApp, /fcmToken:/);
  assert.match(shopApp, /bestByParent/);
  const riderApp = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-rider-app/App.tsx'),
    'utf8'
  );
  assert.match(riderApp, /limit\(10\)/);
  assert.match(riderApp, /setLiveSubOrders/);
  const riderMap = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-rider-app/src/screens/MapScreen.tsx'),
    'utf8'
  );
  assert.equal(riderMap.includes('onSnapshot('), false, 'MapScreen should not duplicate onSnapshot listeners');
  const riderOrders = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-rider-app/src/screens/OrdersScreen.tsx'),
    'utf8'
  );
  assert.equal(riderOrders.includes('onSnapshot('), false, 'OrdersScreen should not duplicate onSnapshot listeners');
  const dataService = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/services/dataService.ts'),
    'utf8'
  );
  assert.match(dataService, /limit\(20\)/);
  assert.match(dataService, /orderDocChannels/);
  assert.match(dataService, /CONFIG_CHECK_TTL_MS/);
});

// 7. Verify live alerts do not double-fire OS local notifications on top of server Expo Push
test('Shop and Rider alert helpers suppress duplicate local OS banner for live orders', () => {
  const shopNotif = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-shop-app/src/services/notificationService.ts'),
    'utf8'
  );
  assert.match(shopNotif, /showLocalBanner\s*=\s*false/);
  assert.match(shopNotif, /if\s*\(!showLocalBanner\)\s*return/);

  const riderNotif = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-rider-app/src/services/notificationService.ts'),
    'utf8'
  );
  assert.match(riderNotif, /showLocalBanner\s*=\s*false/);
  assert.match(riderNotif, /if\s*\(!showLocalBanner\)\s*return/);
});

// 8. Verify 1-minute Shop & Rider fallback cascade + Admin Fallback categories
test('1-minute Shop & Rider fallback cascade and Admin 2-category fallback are wired', () => {
  const routing = fs.readFileSync(path.join(WEB_ROOT, 'src/services/orderRoutingService.ts'), 'utf8');
  assert.match(routing, /attemptsSoFar\s*<\s*2/);
  assert.match(routing, /fallbackCategory:\s*'SHOP_FALLBACK'/);

  const riderOps = fs.readFileSync(path.join(WEB_ROOT, 'src/services/riderOpsService.ts'), 'utf8');
  assert.match(riderOps, /fallbackCategory:\s*'RIDER_FALLBACK'/);
  assert.match(riderOps, /attemptNum\s*<\s*2/);

  const liveOrders = fs.readFileSync(
    path.join(WEB_ROOT, 'src/components/admin/LiveOrdersModule.tsx'),
    'utf8'
  );
  assert.match(liveOrders, /sweepExpiredRiderAssignments/);
  assert.match(liveOrders, /No Shop Accepted/);
  assert.match(liveOrders, /No Rider Accepted/);
});

// 9. Verify Consumer App removes blocking "Checking active orders..." spinner and adds Offline UI
test('Consumer App removes active-order spinner and renders OfflineOverlay', () => {
  const activeCard = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/components/ActiveOrderCard.tsx'),
    'utf8'
  );
  assert.equal(activeCard.includes('<ActivityIndicator'), false);
  const home = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/screens/HomeScreen.tsx'),
    'utf8'
  );
  assert.match(home, /OfflineOverlay/);
  assert.match(home, /useNetworkStatus/);
  assert.match(home, /SmartLoader/);
});

// 10. Verify Performance Engineering invariants across all 3 apps
test('Performance invariants: persisted push tokens, debounced search & stock, zero duplicate tracking socket', () => {
  const consumerCtx = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/context/AppContext.tsx'),
    'utf8'
  );
  assert.match(consumerCtx, /@gozi_last_saved_push_tok_v1/);

  const tracking = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/screens/OrderTrackingScreen.tsx'),
    'utf8'
  );
  assert.match(tracking, /orderFromContext/);

  const search = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/screens/SearchScreen.tsx'),
    'utf8'
  );
  assert.match(search, /debouncedQuery/);
  assert.match(search, /haystack/);

  const shopApp = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-shop-app/App.tsx'),
    'utf8'
  );
  assert.match(shopApp, /shopStock\.\$\{pid\}/);
  assert.match(shopApp, /@gozi_shop_saved_push_tok_v1_/);
  assert.match(shopApp, /@gozi_shop_cfg_checked_at_v2/);

  const shopSvc = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-shop-app/src/services/shopAppService.ts'),
    'utf8'
  );
  assert.match(shopSvc, /'catalogMeta'/);

  const riderApp = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-rider-app/App.tsx'),
    'utf8'
  );
  assert.match(riderApp, /@gozi_rider_saved_push_tok_v1_/);
  assert.match(riderApp, /isMapVisible=/);
});

// 11. Verify v1.1.0 CDN image pipeline + native expo-image caching + versionCode 3
test('v1.1.0 release uses jsDelivr CDN manifest, chunk-skip fast path, expo-image memory-disk, and versionCode 3', () => {
  const catalogFiles = fs
    .readdirSync(path.join(WEB_ROOT, 'public/catalog'))
    .filter((f) => f.endsWith('.webp'));
  const expectedCats = catalogFiles.filter((f) => f.startsWith('cat_')).map((f) => f.slice(4, -5));
  const expectedProds = catalogFiles.filter((f) => f.startsWith('prod_')).map((f) => f.slice(5, -5));

  for (const app of ['gozi-consumer-app', 'gozi-shop-app']) {
    const manifest = fs.readFileSync(
      path.join(SCRATCH_ROOT, app, 'src/constants/catalogCdn.ts'),
      'utf8'
    );
    assert.match(manifest, /cdn\.jsdelivr\.net\/gh\/sidd2083\/gozi-web@main\/public\/catalog/);
    for (const id of expectedCats) assert.ok(manifest.includes(`'${id}'`), `${app} missing cat ${id}`);
    for (const id of expectedProds) assert.ok(manifest.includes(`'${id}'`), `${app} missing prod ${id}`);
  }

  const dataService = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/services/dataService.ts'),
    'utf8'
  );
  assert.match(dataService, /from 'expo-image'/);
  assert.match(dataService, /needsChunkFallback/);
  assert.match(dataService, /@gozii_catalog_meta_v5/);
  assert.match(dataService, /Image\.prefetch\(candidates, 'memory-disk'\)/);

  const catCard = fs.readFileSync(
    path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/components/CategoryCard.tsx'),
    'utf8'
  );
  assert.match(catCard, /from 'expo-image'/);
  assert.match(catCard, /cachePolicy="memory-disk"/);

  const shopApp = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-shop-app/App.tsx'), 'utf8');
  assert.match(shopApp, /from 'expo-image'/);
  assert.match(shopApp, /resolveProductPrimaryImage/);

  for (const [app, ver, code] of [
    ['gozi-consumer-app', '1.2.0', 4],
    ['gozi-shop-app', '1.1.0', 3],
    ['gozi-rider-app', '1.1.0', 3],
  ]) {
    const aj = JSON.parse(fs.readFileSync(path.join(SCRATCH_ROOT, app, 'app.json'), 'utf8'));
    assert.equal(aj.expo.version, ver, `${app} version mismatch`);
    assert.equal(aj.expo.android.versionCode, code, `${app} versionCode mismatch`);
  }
});

console.log(`\nRelease readiness tests passed: ${passed}`);
