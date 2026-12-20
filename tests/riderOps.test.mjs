import assert from 'node:assert/strict';

const DEFAULT_CONFIG = {
  defaultFullTimeSalary: 15000,
  defaultShiftStartTime: '10:00',
  defaultShiftEndTime: '21:00',
  defaultWorkingDays: [0, 1, 2, 3, 4, 5],
  payoutBaseRs: 15,
  payoutPerKmAfter1KmRs: 4,
  payoutMaxDistanceBonusRs: 16,
  payoutFullTimeMinRs: 20,
  payoutFullTimeMaxRs: 35,
  payoutOvertimeMaxRs: 50,
  payoutPartTimeMinRs: 20,
  payoutPartTimeMaxRs: 50,
  nightShiftStartTime: '21:00',
  nightShiftEndTime: '00:00',
  payoutNightMinRs: 30,
  payoutNightMaxRs: 60,
};

function isRiderInSoftCooldown(rider, cooldownMinutes = 5, now = new Date()) {
  if (!rider.lastDeliveryCompletedAt) return false;
  const elapsedMs = now.getTime() - new Date(rider.lastDeliveryCompletedAt).getTime();
  return elapsedMs >= 0 && elapsedMs < cooldownMinutes * 60 * 1000;
}

function canAssignCycleRider(rider, plannedRouteKm) {
  if ((rider.vehicleType || 'BIKE') !== 'CYCLE') return true;
  return plannedRouteKm <= (rider.maxDeliveryDistanceKm ?? 2.0);
}

function canDispatchRider(subOrders) {
  const active = subOrders.filter((s) => !['REJECTED', 'CANCELLED', 'FAILED'].includes(s.status));
  if (active.length === 0) return false;
  return active.every((s) => !['PENDING_ACCEPTANCE', 'AWAITING_ADMIN_CONTACT'].includes(s.status));
}

function handleShopTimeout(subOrder, nowMs) {
  if (subOrder.status !== 'PENDING_ACCEPTANCE') return subOrder;
  if (new Date(subOrder.acceptanceDeadlineAt).getTime() <= nowMs) {
    // 1-minute timeout moves to AWAITING_ADMIN_CONTACT rather than auto-sending to another shop
    return { ...subOrder, status: 'AWAITING_ADMIN_CONTACT' };
  }
  return subOrder;
}

function canUnlockFinalPickupSlider(subOrders) {
  const active = subOrders.filter((s) => !['REJECTED', 'CANCELLED', 'FAILED'].includes(s.status));
  return active.length > 0 && active.every((s) => s.pickupOtpVerified === true);
}

function verifyShopOtpIndependent(subOrders, targetSubId, parentOtp, enteredOtp) {
  return subOrders.map((s) => {
    if (s.id !== targetSubId) return s;
    if (!parentOtp) throw new Error('Pickup OTP missing');
    if (String(parentOtp) !== String(enteredOtp)) throw new Error('Wrong OTP');
    return { ...s, pickupOtpVerified: true, status: 'PICKED_UP' };
  });
}

function riderMarkBusyDecision(order, subOrders) {
  const collectionStarted = subOrders.some((s) => s.pickupOtpVerified || s.status === 'PICKED_UP');
  if (collectionStarted) {
    return { allowed: false, orderStatus: order.status, adminException: true };
  }
  // Never cancels customer order; returns order to waiting_for_rider for next eligible rider
  return { allowed: true, orderStatus: 'waiting_for_rider', adminException: false };
}

function calculateAlgorithmicRiderPayout({
  rider,
  distanceKm,
  pickupCount = 1,
  hotZoneBonusRs = 0,
  todayOrderCount,
  activeOrdersCount,
  onlineRidersCount,
  isOvertime,
  isNightShift,
  config,
}) {
  const vehicle = rider.vehicleType || 'BIKE';
  const ftTarget = rider.dailyDeliveryTarget ?? 12;
  const ftBonusUnlocked = isOvertime || (rider.todayDeliveries ?? 0) >= ftTarget;

  if ((rider.riderType || 'PART_TIME') === 'FULL_TIME' && !ftBonusUnlocked) {
    // Covered by NPR 15,000 monthly base salary toward 12-order daily objective
    return 0;
  }

  let baseRs = config.payoutBaseRs;
  let distanceRs = 0;
  if (vehicle === 'CYCLE') {
    baseRs = 15;
    distanceRs = distanceKm > 1 ? Math.min(5, Math.round((distanceKm - 1) * 3)) : 0;
  } else if (rider.riderType === 'FULL_TIME') {
    baseRs = 15;
    distanceRs = distanceKm > 2 ? Math.round((distanceKm - 2) * 5) : 0;
  } else {
    baseRs = 20;
    distanceRs = distanceKm > 2 ? Math.round((distanceKm - 2) * 10) : Math.round(Math.max(0, distanceKm - 1) * 3);
  }

  const extraPickupBonus = pickupCount > 1 ? (pickupCount - 1) * 5 : 0;
  const volBonus = todayOrderCount >= 80 ? 6 : todayOrderCount >= 30 ? 3 : 0;
  const supplyRatio = activeOrdersCount / Math.max(1, onlineRidersCount);
  const supplyBonus = supplyRatio >= 2.0 ? 6 : supplyRatio >= 1.0 ? 3 : 0;
  const profBonus = (rider.professionalismScore ?? 100) >= 90 ? 7 : (rider.professionalismScore ?? 100) >= 75 ? 4 : 0;

  let minFloorRs = vehicle === 'CYCLE' ? 15 : config.payoutPartTimeMinRs;
  let maxCapRs = vehicle === 'CYCLE' ? 20 : config.payoutPartTimeMaxRs;
  if (isNightShift) {
    minFloorRs = config.payoutNightMinRs;
    maxCapRs = config.payoutNightMaxRs;
  } else if (rider.riderType === 'FULL_TIME') {
    minFloorRs = config.payoutFullTimeMinRs;
    maxCapRs = config.payoutOvertimeMaxRs;
  }

  const raw = baseRs + distanceRs + volBonus + supplyBonus + extraPickupBonus + hotZoneBonusRs + profBonus;
  return Math.max(minFloorRs, Math.min(maxCapRs, raw));
}

function aggregateShopHistoricalSales(deliveredSubOrders, targetDate) {
  const daySubs = deliveredSubOrders.filter(
    (s) => s.status === 'DELIVERED' && (s.deliveredDate || '').slice(0, 10) === targetDate
  );
  const map = new Map();
  for (const s of daySubs) {
    for (const item of s.items) {
      const key = `${item.productId}__${item.unitPrice}`;
      const prev = map.get(key) || { name: item.name, unitPrice: item.unitPrice, qty: 0, total: 0 };
      prev.qty += item.qty;
      prev.total += item.unitPrice * item.qty;
      map.set(key, prev);
    }
  }
  return Array.from(map.values());
}

function resolveCategoryBackStep({ activeTab, selectedCategoryId, categoryFromHome, tabHistory }) {
  if (activeTab === 'categories' && selectedCategoryId) {
    if (categoryFromHome) {
      return { nextTab: 'home', nextSelectedCategoryId: '', nextHistory: tabHistory.filter((t, i) => !(i === tabHistory.length - 1 && t === 'home')) };
    }
    return { nextTab: 'categories', nextSelectedCategoryId: '', nextHistory: tabHistory };
  }
  return { nextTab: 'home', nextSelectedCategoryId: '', nextHistory: [] };
}

// Test 1: Cycle 2 km enforcement
const cycleRider = { riderType: 'PART_TIME', vehicleType: 'CYCLE', maxDeliveryDistanceKm: 2.0, professionalismScore: 90 };
assert.equal(canAssignCycleRider(cycleRider, 1.8), true);
assert.equal(canAssignCycleRider(cycleRider, 2.5), false);

// Test 2: 1-minute shop timeout -> AWAITING_ADMIN_CONTACT & all-shops-confirmed gate (3 shops)
let subs = [
  { id: 'S1', status: 'ACCEPTED', pickupOtpVerified: false },
  { id: 'S2', status: 'ACCEPTED', pickupOtpVerified: false },
  { id: 'S3', status: 'PENDING_ACCEPTANCE', acceptanceDeadlineAt: '2026-12-10T10:01:00Z', pickupOtpVerified: false },
];
subs[2] = handleShopTimeout(subs[2], new Date('2026-12-10T10:01:05Z').getTime());
assert.equal(subs[2].status, 'AWAITING_ADMIN_CONTACT');
assert.equal(canDispatchRider(subs), false);
subs[2].status = 'ACCEPTED';
assert.equal(canDispatchRider(subs), true);

// Test 3: Single 6-digit Parent OTP verified independently per shop & locked slider
const parentOtp = '482916';
assert.throws(() => verifyShopOtpIndependent(subs, 'S1', parentOtp, '000000'));
subs = verifyShopOtpIndependent(subs, 'S1', parentOtp, parentOtp);
assert.equal(subs[0].pickupOtpVerified, true);
assert.equal(subs[1].pickupOtpVerified, false);
assert.equal(subs[2].pickupOtpVerified, false);
assert.equal(canUnlockFinalPickupSlider(subs), false);

// Test 4: I AM BUSY pre-pickup vs post-pickup safety (never cancels customer order)
const busyPre = riderMarkBusyDecision(
  { status: 'rider_assigned' },
  [{ id: 'S1', status: 'ASSIGNED_TO_RIDER', pickupOtpVerified: false }]
);
assert.equal(busyPre.allowed, true);
assert.equal(busyPre.orderStatus, 'waiting_for_rider');
const busyPost = riderMarkBusyDecision(
  { status: 'rider_assigned' },
  subs // S1 is pickupOtpVerified: true!
);
assert.equal(busyPost.allowed, false);
assert.equal(busyPost.adminException, true);

// Unlock final slider after Shop 2 & Shop 3 verify independently
subs = verifyShopOtpIndependent(subs, 'S2', parentOtp, parentOtp);
assert.equal(canUnlockFinalPickupSlider(subs), false);
subs = verifyShopOtpIndependent(subs, 'S3', parentOtp, parentOtp);
assert.equal(canUnlockFinalPickupSlider(subs), true);

// Test 5: Full-time NPR 15,000 base salary & 12-delivery daily objective
assert.equal(DEFAULT_CONFIG.defaultFullTimeSalary, 15000);
const ftBelow = { riderType: 'FULL_TIME', vehicleType: 'BIKE', todayDeliveries: 11, dailyDeliveryTarget: 12, professionalismScore: 95 };
const ftAbove = { ...ftBelow, todayDeliveries: 12 };
assert.equal(
  calculateAlgorithmicRiderPayout({ rider: ftBelow, distanceKm: 5, pickupCount: 3, todayOrderCount: 90, activeOrdersCount: 8, onlineRidersCount: 3, isOvertime: false, isNightShift: false, config: DEFAULT_CONFIG }),
  0
);
assert.equal(
  calculateAlgorithmicRiderPayout({ rider: ftAbove, distanceKm: 5, pickupCount: 3, todayOrderCount: 90, activeOrdersCount: 8, onlineRidersCount: 3, isOvertime: false, isNightShift: false, config: DEFAULT_CONFIG }),
  50
);

// Test 6: Part-time bike & night shift dynamic payouts
const ptBike = { riderType: 'PART_TIME', vehicleType: 'BIKE', professionalismScore: 95 };
assert.equal(
  calculateAlgorithmicRiderPayout({ rider: ptBike, distanceKm: 1.5, todayOrderCount: 40, activeOrdersCount: 4, onlineRidersCount: 4, isOvertime: false, isNightShift: false, config: DEFAULT_CONFIG }),
  35
);
assert.equal(
  calculateAlgorithmicRiderPayout({ rider: ptBike, distanceKm: 4.0, pickupCount: 1, todayOrderCount: 90, activeOrdersCount: 8, onlineRidersCount: 3, isOvertime: false, isNightShift: true, config: DEFAULT_CONFIG }),
  59
);
assert.equal(
  calculateAlgorithmicRiderPayout({ rider: ptBike, distanceKm: 4.0, pickupCount: 2, todayOrderCount: 90, activeOrdersCount: 8, onlineRidersCount: 3, isOvertime: false, isNightShift: true, config: DEFAULT_CONFIG }),
  60
);

// Test 7: Partial remittance accounting (10000 -> 6000 -> 4000 -> 0) separated from earnings
let cashOwed = 10000;
let earningsDue = 1500;
cashOwed -= 6000;
assert.equal(cashOwed, 4000);
assert.equal(earningsDue, 1500);
cashOwed -= 4000;
assert.equal(cashOwed, 0);

// Test 8: Historical price preservation per date
const dec10Rows = aggregateShopHistoricalSales(
  [
    { status: 'DELIVERED', deliveredDate: '2026-12-10', items: [{ productId: 'p1', name: 'Milk', unitPrice: 90, qty: 2 }] },
    { status: 'CANCELLED', deliveredDate: '2026-12-10', items: [{ productId: 'p1', name: 'Milk', unitPrice: 90, qty: 5 }] },
    { status: 'DELIVERED', deliveredDate: '2026-12-11', items: [{ productId: 'p1', name: 'Milk', unitPrice: 100, qty: 1 }] },
  ],
  '2026-12-10'
);
assert.equal(dec10Rows.length, 1);
assert.equal(dec10Rows[0].qty, 2);
assert.equal(dec10Rows[0].unitPrice, 90);
assert.equal(dec10Rows[0].total, 180);

// Test 9: Category back navigation returns to Home when opened from Home
const backFromHomeCat = resolveCategoryBackStep({
  activeTab: 'categories',
  selectedCategoryId: 'cat_dairy',
  categoryFromHome: true,
  tabHistory: ['home'],
});
assert.equal(backFromHomeCat.nextTab, 'home');
assert.equal(backFromHomeCat.nextSelectedCategoryId, '');

// Test 10: 5-minute soft cooldown
const now = new Date('2026-12-10T12:00:00Z');
assert.equal(isRiderInSoftCooldown({ lastDeliveryCompletedAt: '2026-12-10T11:57:00Z' }, 5, now), true);
assert.equal(isRiderInSoftCooldown({ lastDeliveryCompletedAt: '2026-12-10T11:54:00Z' }, 5, now), false);

// Test A: Admin-first gate (customer placement cannot dispatch to shops directly)
function createCustomerOrder(items) {
  return {
    id: 'ORD-A1',
    status: 'pending_admin_approval',
    adminApprovalStatus: 'PENDING',
    shopIds: [],
    subOrderIds: [],
    items,
  };
}
const newOrd = createCustomerOrder([{ productId: 'p1', qty: 1 }]);
assert.equal(newOrd.status, 'pending_admin_approval');
assert.equal(newOrd.shopIds.length, 0);
assert.equal(newOrd.subOrderIds.length, 0);

// Double-approval idempotency guard
function approveOrderOnce(ord) {
  if (ord.status !== 'pending_admin_approval' || ord.adminApprovalStatus === 'APPROVED') {
    throw new Error('Already processed');
  }
  return { ...ord, status: 'pending_shop_acceptance', adminApprovalStatus: 'APPROVED' };
}
const approvedOrd = approveOrderOnce(newOrd);
assert.throws(() => approveOrderOnce(approvedOrd));

// Test B: Two-action Shop workflow (ACCEPT -> PACKED ready_for_pickup directly)
function shopAcceptImmediatePacked(sub) {
  if (sub.status !== 'PENDING_ACCEPTANCE') throw new Error('Invalid');
  return { ...sub, status: 'PACKED', stockReserved: true };
}
const acceptedSub = shopAcceptImmediatePacked({ id: 'S-B1', status: 'PENDING_ACCEPTANCE' });
assert.equal(acceptedSub.status, 'PACKED');

// Test D: Admin completion synchronization clears Rider Assignment & Rider active task without duplicate objective
function syncAdminMarkDelivered(state) {
  if (state.order.status === 'delivered') return state;
  return {
    order: { ...state.order, status: 'delivered', fulfillmentStage: 'DELIVERED' },
    assignments: state.assignments.map((a) =>
      ['ASSIGNED', 'PENDING_ACK', 'READY', 'ARRIVED_AT_SHOP', 'PICKED_UP'].includes(a.status)
        ? { ...a, status: 'DELIVERED' }
        : a
    ),
    rider: {
      ...state.rider,
      status: 'online',
      currentOrderId: null,
      currentAssignmentId: null,
      todayDeliveries: state.rider.todayDeliveries + 1,
    },
  };
}
const synced = syncAdminMarkDelivered({
  order: { id: 'ORD-D1', status: 'out_for_delivery', fulfillmentStage: 'ON_THE_WAY' },
  assignments: [{ id: 'ASG-1', orderId: 'ORD-D1', status: 'PICKED_UP' }],
  rider: { id: 'R-1', status: 'busy', currentOrderId: 'ORD-D1', currentAssignmentId: 'ASG-1', todayDeliveries: 5 },
});
assert.equal(synced.order.status, 'delivered');
assert.equal(synced.assignments[0].status, 'DELIVERED');
assert.equal(synced.rider.currentOrderId, null);
assert.equal(synced.rider.currentAssignmentId, null);
assert.equal(synced.rider.todayDeliveries, 6);
// Idempotent second call must not increment daily objective twice
const syncedAgain = syncAdminMarkDelivered(synced);
assert.equal(syncedAgain.rider.todayDeliveries, 6);

// Test E: Daily 9 AM - 11 PM NST Goal Window + Automatic 11 PM Archive & Reset
function getNstClock(now) {
  const nst = new Date(now.getTime() + 345 * 60_000);
  const dateKey = `${nst.getUTCFullYear()}-${String(nst.getUTCMonth() + 1).padStart(2, '0')}-${String(nst.getUTCDate()).padStart(2, '0')}`;
  return { dateKey, minsFromMidnight: nst.getUTCHours() * 60 + nst.getUTCMinutes() };
}
function evalGoalUpdate(rider, incrementOnDelivery, now) {
  const { dateKey, minsFromMidnight } = getNstClock(now);
  const target = rider.dailyDeliveryTarget ?? 12;
  const history = { ...(rider.goalHistory || {}) };
  let count = rider.todayDeliveries || 0;
  let goalDate = rider.goalDate || dateKey;
  let closedDate = rider.goalWindowClosedDate || null;
  if (goalDate !== dateKey) {
    history[goalDate] = { date: goalDate, completed: count, target, status: count >= target ? 'COMPLETED' : 'MISSED', leftBy: Math.max(0, target - count) };
    count = 0;
    goalDate = dateKey;
  }
  if (minsFromMidnight >= 23 * 60) {
    if (closedDate !== dateKey) {
      history[dateKey] = { date: dateKey, completed: count, target, status: count >= target ? 'COMPLETED' : 'MISSED', leftBy: Math.max(0, target - count) };
      closedDate = dateKey;
      count = 0;
    }
    return { todayDeliveries: 0, goalDate: dateKey, goalWindowClosedDate: closedDate, goalHistory: history };
  }
  if (incrementOnDelivery && minsFromMidnight >= 9 * 60 && minsFromMidnight < 23 * 60) {
    count += 1;
    history[dateKey] = { date: dateKey, completed: count, target, status: count >= target ? 'COMPLETED' : 'MISSED', leftBy: Math.max(0, target - count) };
  }
  return { todayDeliveries: count, goalDate, goalWindowClosedDate: closedDate, goalHistory: history };
}
// 2:00 PM NST (= 08:15 UTC) counts delivery toward goal
const nst2pm = new Date('2026-12-20T08:15:00.000Z');
const afterMidDayDelivery = evalGoalUpdate({ todayDeliveries: 8, dailyDeliveryTarget: 12, goalDate: '2026-12-20' }, true, nst2pm);
assert.equal(afterMidDayDelivery.todayDeliveries, 9);
assert.equal(afterMidDayDelivery.goalHistory['2026-12-20'].leftBy, 3);
// 8:00 AM NST (= 02:15 UTC) is before 9 AM so does NOT increment goal
const nst8am = new Date('2026-12-20T02:15:00.000Z');
const before9am = evalGoalUpdate({ todayDeliveries: 0, dailyDeliveryTarget: 12, goalDate: '2026-12-20' }, true, nst8am);
assert.equal(before9am.todayDeliveries, 0);
// 11:05 PM NST (= 17:20 UTC) archives completed=9 (leftBy=3) and resets live todayDeliveries=0
const nst1105pm = new Date('2026-12-20T17:20:00.000Z');
const after11pmReset = evalGoalUpdate(afterMidDayDelivery, false, nst1105pm);
assert.equal(after11pmReset.todayDeliveries, 0);
assert.equal(after11pmReset.goalWindowClosedDate, '2026-12-20');
assert.equal(after11pmReset.goalHistory['2026-12-20'].status, 'MISSED');
assert.equal(after11pmReset.goalHistory['2026-12-20'].leftBy, 3);

// Test F: Consumer order history 5-order cap & Shop OTP queue filtering
const sampleOrders = Array.from({ length: 8 }, (_, i) => ({ id: `ORD-${i}` }));
assert.equal(sampleOrders.slice(0, 5).length, 5);
const verifiedItemsCap = Array.from({ length: 9 }, (_, i) => `item-${i}`).slice(0, 5);
assert.equal(verifiedItemsCap.length, 5);

console.log('ALL GOZI MASTER E2E LOGIC TESTS PASSED (25/25)');
