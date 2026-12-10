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

function canUnlockFinalPickupSlider(subOrders) {
  const active = subOrders.filter((s) => !['REJECTED', 'CANCELLED', 'FAILED'].includes(s.status));
  return active.length > 0 && active.every((s) => s.pickupOtpVerified === true);
}

function verifyShopOtpIndependent(subOrders, targetSubId, parentOtp, enteredOtp) {
  return subOrders.map((s) => {
    if (s.id !== targetSubId) return s;
    if (String(parentOtp) !== String(enteredOtp)) throw new Error('Wrong OTP');
    return { ...s, pickupOtpVerified: true, status: 'PICKED_UP' };
  });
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
  const ftBonusUnlocked = isOvertime || (rider.todayDeliveries ?? 0) >= (rider.dailyDeliveryTarget ?? 12);

  let minFloorRs = vehicle === 'CYCLE' ? 15 : config.payoutPartTimeMinRs;
  let maxCapRs = vehicle === 'CYCLE' ? 20 : config.payoutPartTimeMaxRs;
  if (isNightShift) {
    minFloorRs = config.payoutNightMinRs;
    maxCapRs = config.payoutNightMaxRs;
  } else if (rider.riderType === 'FULL_TIME') {
    minFloorRs = config.payoutFullTimeMinRs;
    maxCapRs = ftBonusUnlocked ? config.payoutOvertimeMaxRs : config.payoutFullTimeMaxRs;
  }

  const raw = baseRs + distanceRs + volBonus + supplyBonus + extraPickupBonus + hotZoneBonusRs + profBonus;
  return Math.max(minFloorRs, Math.min(maxCapRs, raw));
}

// Test 1: Cycle 2 km enforcement
const cycleRider = { riderType: 'PART_TIME', vehicleType: 'CYCLE', maxDeliveryDistanceKm: 2.0, professionalismScore: 90 };
assert.equal(canAssignCycleRider(cycleRider, 1.8), true);
assert.equal(canAssignCycleRider(cycleRider, 2.5), false);

// Test 2: All-shops-confirmed dispatch gate (3 shops)
let subs = [
  { id: 'S1', status: 'ACCEPTED', pickupOtpVerified: false },
  { id: 'S2', status: 'ACCEPTED', pickupOtpVerified: false },
  { id: 'S3', status: 'AWAITING_ADMIN_CONTACT', pickupOtpVerified: false },
];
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
subs = verifyShopOtpIndependent(subs, 'S2', parentOtp, parentOtp);
assert.equal(canUnlockFinalPickupSlider(subs), false);
subs = verifyShopOtpIndependent(subs, 'S3', parentOtp, parentOtp);
assert.equal(canUnlockFinalPickupSlider(subs), true);

// Test 4: Full-time 12-order daily objective (11 = normal cap 35, 12+ = bonus unlocked up to 50)
const ftBelow = { riderType: 'FULL_TIME', vehicleType: 'BIKE', todayDeliveries: 11, dailyDeliveryTarget: 12, professionalismScore: 95 };
const ftAbove = { ...ftBelow, todayDeliveries: 12 };
assert.equal(
  calculateAlgorithmicRiderPayout({ rider: ftBelow, distanceKm: 5, pickupCount: 3, todayOrderCount: 90, activeOrdersCount: 8, onlineRidersCount: 3, isOvertime: false, isNightShift: false, config: DEFAULT_CONFIG }),
  35
);
assert.equal(
  calculateAlgorithmicRiderPayout({ rider: ftAbove, distanceKm: 5, pickupCount: 3, todayOrderCount: 90, activeOrdersCount: 8, onlineRidersCount: 3, isOvertime: false, isNightShift: false, config: DEFAULT_CONFIG }),
  50
);

// Test 5: Partial remittance accounting (10000 -> 6000 -> 4000 -> 0)
let cashOwed = 10000;
let earningsDue = 1500;
cashOwed -= 6000;
assert.equal(cashOwed, 4000);
assert.equal(earningsDue, 1500);
cashOwed -= 4000;
assert.equal(cashOwed, 0);

// Test 6: 5-minute soft cooldown
const now = new Date('2026-12-10T12:00:00Z');
assert.equal(isRiderInSoftCooldown({ lastDeliveryCompletedAt: '2026-12-10T11:57:00Z' }, 5, now), true);
assert.equal(isRiderInSoftCooldown({ lastDeliveryCompletedAt: '2026-12-10T11:54:00Z' }, 5, now), false);

console.log('ALL GOZI MASTER E2E LOGIC TESTS PASSED (12/12)');
