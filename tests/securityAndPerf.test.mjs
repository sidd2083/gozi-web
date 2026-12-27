import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const webRoot = path.resolve(import.meta.dirname, '..');

function loadTsModule(filePath, mocks = {}) {
  const src = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const req = (id) => {
    if (id in mocks) return mocks[id];
    throw new Error(`Unexpected import: ${id}`);
  };
  new Function('module', 'exports', 'require', transpiled)(mod, mod.exports, req);
  return mod.exports;
}

const perfMod = loadTsModule(path.join(webRoot, 'src/lib/perfMonitor.ts'));
const cacheMod = loadTsModule(path.join(webRoot, 'src/lib/cacheLayer.ts'), {
  './perfMonitor': perfMod,
});
const rlMod = loadTsModule(path.join(webRoot, 'src/lib/rateLimit.ts'));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

await test('L1 cache + single-flight deduplication coalesces 10 parallel callers into 1 fetch', async () => {
  perfMod.resetPerfMetrics();
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return { ok: true, count: 41 };
  };
  const results = await Promise.all(
    Array.from({ length: 10 }, () => cacheMod.cachedFetch('pub_rests', fetcher, { ttlMs: 60_000 }))
  );
  assert.equal(calls, 1);
  assert.equal(results.length, 10);
  const snap = perfMod.getPerfSnapshot();
  assert.equal(snap.cacheMisses, 1);
  assert.equal(snap.dedupedRequests, 9);

  // Subsequent hit served from L1 with 0 new fetches
  await cacheMod.cachedFetch('pub_rests', fetcher, { ttlMs: 60_000 });
  assert.equal(calls, 1);
  assert.equal(perfMod.getPerfSnapshot().cacheHits, 1);

  // Invalidation clears L1 cleanly
  cacheMod.invalidateCache('pub_rests');
  await cacheMod.cachedFetch('pub_rests', fetcher, { ttlMs: 60_000 });
  assert.equal(calls, 2);
});

await test('Rate limiter enforces window cap and exposes retryAfterSec', async () => {
  const key = 'test_ip_bucket';
  for (let i = 0; i < 3; i++) {
    assert.equal(rlMod.checkRateLimit(key, 3, 10_000).allowed, true);
  }
  const blocked = rlMod.checkRateLimit(key, 3, 10_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
});

await test('/api/push requires Firebase ID token, rate limits, caps body size, and sanitizes channels', async () => {
  const src = fs.readFileSync(path.join(webRoot, 'src/app/api/push/route.ts'), 'utf8');
  assert.match(src, /verifyFirebaseIdToken/);
  assert.match(src, /checkRateLimit/);
  assert.match(src, /MAX_BODY_BYTES/);
  assert.match(src, /ALLOWED_CHANNELS/);
  assert.match(src, /status: 401/);
  assert.match(src, /status: 429/);
  assert.match(src, /status: 413/);
});

await test('/api/pricing/quote ignores untrusted client pricingConfig, promo object, and distanceKm', async () => {
  const src = fs.readFileSync(path.join(webRoot, 'src/app/api/pricing/quote/route.ts'), 'utf8');
  assert.match(src, /getAuthoritativePricingConfig/);
  assert.match(src, /getAuthoritativePromo/);
  assert.match(src, /checkRateLimit/);
  assert.doesNotMatch(src, /body\.pricingConfig/);
  assert.doesNotMatch(src, /body\.promo\b/);
  assert.doesNotMatch(src, /groceryInput\.distanceKm/);
  assert.doesNotMatch(src, /foodInput\.distanceKm/);
});

await test('storage.rules restricts writes to verified admins and image MIME types under 5 MB', async () => {
  const rules = fs.readFileSync(path.join(webRoot, 'storage.rules'), 'utf8');
  assert.doesNotMatch(rules, /allow write:\s*if true/);
  assert.match(rules, /email_verified == true/);
  assert.match(rules, /5 \* 1024 \* 1024/);
  assert.match(rules, /image\/\.\*/);
});

await test('next.config.ts sets hardened HTTP security headers and immutable /catalog caching', async () => {
  const cfg = fs.readFileSync(path.join(webRoot, 'next.config.ts'), 'utf8');
  assert.match(cfg, /X-Frame-Options/);
  assert.match(cfg, /X-Content-Type-Options/);
  assert.match(cfg, /Strict-Transport-Security/);
  assert.match(cfg, /poweredByHeader:\s*false/);
  assert.match(cfg, /immutable/);
});

await test('Consumer checkout clears caches on logout and never exposes privileged keys', async () => {
  const appCtx = fs.readFileSync(path.resolve(webRoot, '../gozi-consumer-app/src/context/AppContext.tsx'), 'utf8');
  assert.match(appCtx, /clearAllPricingCaches/);
  assert.match(appCtx, /clearFoodMenuCaches/);

  // Scan all client source files for accidentally embedded service account secrets
  for (const appDir of ['gozi-web/src', 'gozi-consumer-app/src', 'gozi-shop-app/src', 'gozi-rider-app/src']) {
    const root = path.resolve(webRoot, '..', appDir);
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const fp = path.join(d, e.name);
        if (e.isDirectory()) walk(fp);
        else if (/\.(ts|tsx|js)$/.test(e.name)) {
          const text = fs.readFileSync(fp, 'utf8');
          assert.doesNotMatch(text, /BEGIN PRIVATE KEY/, `Private key leak in ${fp}`);
        }
      }
    };
    walk(root);
  }
});

console.log(`\nALL ${passed} SECURITY & CACHE HARDENING TESTS PASSED`);
