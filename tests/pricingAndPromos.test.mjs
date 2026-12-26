import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// Load & execute the actual TypeScript engines (zero duplicated test math!)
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

const webRoot = path.resolve(import.meta.dirname, '..');
const pricingPath = path.join(webRoot, 'src', 'lib', 'pricingEngine.ts');
const promoPath = path.join(webRoot, 'src', 'lib', 'promoEngine.ts');

const pricing = loadTsModule(pricingPath);
const promo = loadTsModule(promoPath, { './pricingEngine': pricing });

const t0 = performance.now();
let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. Food fractional-km distance curve
const foodExpect = [
  [0.5, 20, 20],
  [1, 20, 20],
  [1.5, 27.5, 28],
  [2, 35, 35],
  [2.5, 42.5, 43],
  [3, 50, 50],
  [4, 65, 65],
];
for (const [km, raw, payable] of foodExpect) {
  test(`Food ${km} km → raw ${raw} / payable Rs ${payable}`, () => {
    const r = pricing.calculateVerticalDeliveryPricing({
      vertical: 'food',
      itemSubtotal: 300,
      distanceKm: km,
    });
    assert.equal(r.rawDeliveryFee, raw);
    assert.equal(r.deliveryFee, payable);
    assert.equal(r.smallOrderCharge, 0);
  });
}

// 2. Grocery fractional-km distance curve
const groceryExpect = [
  [0.5, 15, 15],
  [1, 15, 15],
  [1.5, 20, 20],
  [2, 25, 25],
  [2.5, 30, 30],
  [3, 35, 35],
  [4, 45, 45],
];
for (const [km, raw, payable] of groceryExpect) {
  test(`Grocery ${km} km → raw ${raw} / payable Rs ${payable}`, () => {
    const r = pricing.calculateVerticalDeliveryPricing({
      vertical: 'grocery',
      itemSubtotal: 200,
      distanceKm: km,
    });
    assert.equal(r.rawDeliveryFee, raw);
    assert.equal(r.deliveryFee, payable);
    assert.equal(r.smallOrderCharge, 0);
  });
}

// 3. Thresholds & independent small-order charge
test('Food Rs 199 adds separate Rs 12 small-order charge', () => {
  const r = pricing.calculateVerticalDeliveryPricing({ vertical: 'food', itemSubtotal: 199, distanceKm: 1 });
  assert.equal(r.smallOrderCharge, 12);
  assert.equal(r.deliveryFee, 20);
});
test('Food Rs 200 has Rs 0 small-order charge', () => {
  const r = pricing.calculateVerticalDeliveryPricing({ vertical: 'food', itemSubtotal: 200, distanceKm: 1 });
  assert.equal(r.smallOrderCharge, 0);
});
test('Food Rs 600 gets free delivery', () => {
  const r = pricing.calculateVerticalDeliveryPricing({ vertical: 'food', itemSubtotal: 600, distanceKm: 3 });
  assert.equal(r.isFreeDeliveryByThreshold, true);
  assert.equal(r.deliveryFee, 0);
  assert.equal(r.smallOrderCharge, 0);
});
test('Free delivery NEVER waives small-order charge (custom config)', () => {
  const r = pricing.calculateVerticalDeliveryPricing({
    vertical: 'food',
    itemSubtotal: 150,
    distanceKm: 2,
    config: { foodFreeDeliveryThreshold: 100, foodSmallOrderThreshold: 200, foodSmallOrderCharge: 12 },
  });
  assert.equal(r.deliveryFee, 0);
  assert.equal(r.smallOrderCharge, 12);
});
test('Grocery Rs 149 adds separate Rs 10 small-order charge', () => {
  const r = pricing.calculateVerticalDeliveryPricing({ vertical: 'grocery', itemSubtotal: 149, distanceKm: 1 });
  assert.equal(r.smallOrderCharge, 10);
  assert.equal(r.deliveryFee, 15);
});
test('Grocery Rs 150 has Rs 0 small-order charge', () => {
  const r = pricing.calculateVerticalDeliveryPricing({ vertical: 'grocery', itemSubtotal: 150, distanceKm: 1 });
  assert.equal(r.smallOrderCharge, 0);
});
test('Grocery Rs 350 gets free delivery', () => {
  const r = pricing.calculateVerticalDeliveryPricing({ vertical: 'grocery', itemSubtotal: 350, distanceKm: 3 });
  assert.equal(r.isFreeDeliveryByThreshold, true);
  assert.equal(r.deliveryFee, 0);
});
test('GPS fallback triggers cleanly on invalid coords', () => {
  const r = pricing.computeExactDistanceKm({ lat: 0, lng: 0 }, { lat: 27.42, lng: 85.03 });
  assert.equal(r.fallbackUsed, true);
  assert.equal(r.distanceKm, 1.5);
});

// 4. All 5 promo discount types & scoping/restrictions
const basePromo = {
  id: 'P1',
  code: 'P1',
  description: '',
  scope: 'ALL',
  minCartValue: 0,
  totalUsageLimit: 0,
  perUserUsageLimit: 0,
  usedCount: 0,
  totalDiscountGiven: 0,
  isActive: true,
};

test('PERCENTAGE with max cap', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'PCT20', discountType: 'PERCENTAGE', discountValue: 20, maxDiscount: 50 },
    { grocery: { subtotal: 400, deliveryFee: 0, smallOrderCharge: 0, items: [{ categoryId: 'c1', lineTotal: 400 }] } }
  );
  assert.equal(res.valid, true);
  assert.equal(res.itemDiscount, 50);
  assert.equal(res.totalDiscount, 50);
});

test('FIXED_AMOUNT cannot exceed subtotal', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'FLAT500', discountType: 'FIXED_AMOUNT', discountValue: 500 },
    { grocery: { subtotal: 120, deliveryFee: 15, smallOrderCharge: 10, items: [{ categoryId: 'c1', lineTotal: 120 }] } }
  );
  assert.equal(res.valid, true);
  assert.equal(res.itemDiscount, 120);
  assert.equal(res.deliveryDiscount, 0);
});

test('FREE_DELIVERY waives delivery fee only (not small-order)', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'FREEDEL', discountType: 'FREE_DELIVERY' },
    { food: { subtotal: 150, deliveryFee: 28, smallOrderCharge: 12, restaurantId: 'r1', items: [] } }
  );
  assert.equal(res.valid, true);
  assert.equal(res.deliveryDiscount, 28);
  assert.equal(res.itemDiscount, 0);
});

test('DELIVERY_FIXED_DISCOUNT caps at deliveryFee', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'DEL25', discountType: 'DELIVERY_FIXED_DISCOUNT', discountValue: 25 },
    { grocery: { subtotal: 200, deliveryFee: 20, smallOrderCharge: 0, items: [] } }
  );
  assert.equal(res.valid, true);
  assert.equal(res.deliveryDiscount, 20);
});

test('DELIVERY_PERCENT_DISCOUNT rounds half-up', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'DEL50', discountType: 'DELIVERY_PERCENT_DISCOUNT', discountValue: 50 },
    { food: { subtotal: 250, deliveryFee: 35, smallOrderCharge: 0, restaurantId: 'r1', items: [] } }
  );
  assert.equal(res.valid, true);
  assert.equal(res.deliveryDiscount, 18); // 17.5 → 18 half-up
});

test('GROCERY_CATEGORY only discounts matching items', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'SNACK10', discountType: 'PERCENTAGE', discountValue: 10, scope: 'GROCERY_CATEGORY', eligibleCategoryIds: ['cat_snacks'] },
    {
      grocery: {
        subtotal: 500,
        deliveryFee: 0,
        smallOrderCharge: 0,
        items: [
          { categoryId: 'cat_snacks', lineTotal: 150 },
          { categoryId: 'cat_dairy', lineTotal: 350 },
        ],
      },
    }
  );
  assert.equal(res.valid, true);
  assert.equal(res.eligibleSubtotal, 150);
  assert.equal(res.itemDiscount, 15);
});

test('FOOD-only promo rejects Grocery-only cart', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'FOODONLY', discountType: 'FIXED_AMOUNT', discountValue: 40, scope: 'FOOD' },
    { grocery: { subtotal: 300, deliveryFee: 15, smallOrderCharge: 0, items: [] } }
  );
  assert.equal(res.valid, false);
  assert.match(res.reason, /Food orders/i);
});

test('RESTAURANT-restricted promo rejects wrong restaurant', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'RESTA', discountType: 'FIXED_AMOUNT', discountValue: 50, scope: 'RESTAURANT', eligibleRestaurantIds: ['r_alpha'] },
    { food: { subtotal: 400, deliveryFee: 20, smallOrderCharge: 0, restaurantId: 'r_beta', items: [] } }
  );
  assert.equal(res.valid, false);
  assert.match(res.reason, /selected restaurant/i);
});

test('Expired promo rejected cleanly', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'OLD', discountType: 'FIXED_AMOUNT', discountValue: 30, expiryDate: '2020-01-01' },
    { grocery: { subtotal: 300, deliveryFee: 0, smallOrderCharge: 0, items: [] }, nowMs: Date.parse('2026-12-27T00:00:00Z') }
  );
  assert.equal(res.valid, false);
  assert.match(res.reason, /expired/i);
});

test('Not-started promo rejected cleanly', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'FUTURE', discountType: 'FIXED_AMOUNT', discountValue: 30, startDate: '2030-01-01' },
    { grocery: { subtotal: 300, deliveryFee: 0, smallOrderCharge: 0, items: [] }, nowMs: Date.parse('2026-12-27T00:00:00Z') }
  );
  assert.equal(res.valid, false);
  assert.match(res.reason, /not active yet/i);
});

test('Total usage limit enforced', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'CAP5', discountType: 'FIXED_AMOUNT', discountValue: 30, totalUsageLimit: 5, usedCount: 5 },
    { grocery: { subtotal: 300, deliveryFee: 0, smallOrderCharge: 0, items: [] } }
  );
  assert.equal(res.valid, false);
  assert.match(res.reason, /Usage limit/i);
});

test('Per-user usage limit enforced', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'ONCE', discountType: 'FIXED_AMOUNT', discountValue: 30, perUserUsageLimit: 1 },
    { userId: 'u1', userUsageCount: 1, grocery: { subtotal: 300, deliveryFee: 0, smallOrderCharge: 0, items: [] } }
  );
  assert.equal(res.valid, false);
  assert.match(res.reason, /maximum number of times/i);
});

test('newCustomersOnly rejects returning customer', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'WELCOME', discountType: 'FIXED_AMOUNT', discountValue: 50, newCustomersOnly: true },
    { userId: 'u1', isNewCustomer: false, grocery: { subtotal: 300, deliveryFee: 0, smallOrderCharge: 0, items: [] } }
  );
  assert.equal(res.valid, false);
  assert.match(res.reason, /new customers/i);
});

test('eligibleUserIds enforces whitelist', () => {
  const res = promo.evaluatePromoCode(
    { ...basePromo, code: 'VIP', discountType: 'FIXED_AMOUNT', discountValue: 100, eligibleUserIds: ['u_vip'] },
    { userId: 'u_other', grocery: { subtotal: 300, deliveryFee: 0, smallOrderCharge: 0, items: [] } }
  );
  assert.equal(res.valid, false);
  assert.match(res.reason, /not eligible/i);
});

test('Mixed Food + Grocery checkout computes verticals separately & scopes promo accurately', () => {
  const gFee = pricing.calculateVerticalDeliveryPricing({ vertical: 'grocery', itemSubtotal: 140, distanceKm: 1.5 });
  const fFee = pricing.calculateVerticalDeliveryPricing({ vertical: 'food', itemSubtotal: 300, distanceKm: 2.5 });
  assert.equal(gFee.deliveryFee, 20);
  assert.equal(gFee.smallOrderCharge, 10);
  assert.equal(fFee.deliveryFee, 43);
  assert.equal(fFee.smallOrderCharge, 0);

  const pRes = promo.evaluatePromoCode(
    { ...basePromo, code: 'FOOD50', discountType: 'FIXED_AMOUNT', discountValue: 50, scope: 'FOOD' },
    {
      grocery: { subtotal: gFee.itemSubtotal, deliveryFee: gFee.deliveryFee, smallOrderCharge: gFee.smallOrderCharge, items: [] },
      food: { subtotal: fFee.itemSubtotal, deliveryFee: fFee.deliveryFee, smallOrderCharge: fFee.smallOrderCharge, restaurantId: 'r1', items: [] },
    }
  );
  assert.equal(pRes.valid, true);
  assert.equal(pRes.eligibleSubtotal, 300);
  assert.equal(pRes.itemDiscount, 50);
  const grandTotal = gFee.itemSubtotal + gFee.deliveryFee + gFee.smallOrderCharge + fFee.itemSubtotal + fFee.deliveryFee + fFee.smallOrderCharge - pRes.totalDiscount;
  assert.equal(grandTotal, 140 + 20 + 10 + 300 + 43 + 0 - 50);
});

// Verify consumer copies match web engines byte-for-byte (zero drift!)
test('Consumer engines match gozi-web engines byte-for-byte', () => {
  const consumerRoot = path.resolve(webRoot, '..', 'gozi-consumer-app', 'src', 'utils');
  assert.equal(
    fs.readFileSync(pricingPath, 'utf8'),
    fs.readFileSync(path.join(consumerRoot, 'pricingEngine.ts'), 'utf8')
  );
  assert.equal(
    fs.readFileSync(promoPath, 'utf8'),
    fs.readFileSync(path.join(consumerRoot, 'promoEngine.ts'), 'utf8')
  );
});

const elapsedMs = (performance.now() - t0).toFixed(2);
console.log(`\nALL ${passed} PRICING & PROMO TESTS PASSED in ${elapsedMs} ms`);
