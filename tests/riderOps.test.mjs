import assert from 'node:assert/strict';

const DEFAULT_CONFIG = {
  defaultFullTimeSalary: 15000,
  defaultShiftStartTime: '09:00',
  defaultShiftEndTime: '18:00',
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

  let minFloorRs = vehicle === 'CYCLE' ? 15 : config.payoutPartTimeMinRs;
  let maxCapRs = vehicle === 'CYCLE' ? 20 : config.payoutPartTimeMaxRs;
  if (isNightShift) {
    minFloorRs = config.payoutNightMinRs;
    maxCapRs = config.payoutNightMaxRs;
  } else if (rider.riderType === 'FULL_TIME') {
    minFloorRs = config.payoutFullTimeMinRs;
    maxCapRs = isOvertime ? config.payoutOvertimeMaxRs : config.payoutFullTimeMaxRs;
  }

  const raw = baseRs + distanceRs + volBonus + supplyBonus + extraPickupBonus + hotZoneBonusRs + profBonus;
  return Math.max(minFloorRs, Math.min(maxCapRs, raw));
}

// 1. Cycle 2 km enforcement
const cycleRider = { riderType: 'PART_TIME', vehicleType: 'CYCLE', maxDeliveryDistanceKm: 2.0, professionalismScore: 90 };
assert.equal(canAssignCycleRider(cycleRider, 1.8), true);
assert.equal(canAssignCycleRider(cycleRider, 2.5), false);

// 2. Cycle payout bounded 15 - 20
const cyclePay = calculateAlgorithmicRiderPayout({
  rider: cycleRider,
  distanceKm: 1.8,
  todayOrderCount: 10,
  activeOrdersCount: 1,
  onlineRidersCount: 3,
  isOvertime: false,
  isNightShift: false,
  config: DEFAULT_CONFIG,
});
assert.ok(cyclePay >= 15 && cyclePay <= 20);

// 3. Part-Time Bike dynamic payout with multi-shop pickup + > 2km distance
const ptBike = { riderType: 'PART_TIME', vehicleType: 'BIKE', professionalismScore: 85 };
const ptPay = calculateAlgorithmicRiderPayout({
  rider: ptBike,
  distanceKm: 3.5,
  pickupCount: 2,
  hotZoneBonusRs: 5,
  todayOrderCount: 40,
  activeOrdersCount: 4,
  onlineRidersCount: 4,
  isOvertime: false,
  isNightShift: false,
  config: DEFAULT_CONFIG,
});
// 20 + 15 + 3 + 3 + 5 + 5 + 4 = 55 -> capped at 50
assert.equal(ptPay, 50);

// 4. Full-Time normal capped at 35, overtime up to 50
const ftBike = { riderType: 'FULL_TIME', vehicleType: 'BIKE', professionalismScore: 95 };
assert.equal(
  calculateAlgorithmicRiderPayout({
    rider: ftBike,
    distanceKm: 5,
    pickupCount: 3,
    todayOrderCount: 90,
    activeOrdersCount: 8,
    onlineRidersCount: 3,
    isOvertime: false,
    isNightShift: false,
    config: DEFAULT_CONFIG,
  }),
  35
);
assert.equal(
  calculateAlgorithmicRiderPayout({
    rider: ftBike,
    distanceKm: 5,
    pickupCount: 3,
    todayOrderCount: 90,
    activeOrdersCount: 8,
    onlineRidersCount: 3,
    isOvertime: true,
    isNightShift: false,
    config: DEFAULT_CONFIG,
  }),
  50
);

// 5. Night shift (9 PM - 12 AM): min 30, max 60
assert.equal(
  calculateAlgorithmicRiderPayout({
    rider: ptBike,
    distanceKm: 0.8,
    todayOrderCount: 5,
    activeOrdersCount: 1,
    onlineRidersCount: 5,
    isOvertime: false,
    isNightShift: true,
    config: DEFAULT_CONFIG,
  }),
  30
);

// 6. 5-minute soft cooldown check
const now = new Date('2026-12-09T12:00:00Z');
assert.equal(isRiderInSoftCooldown({ lastDeliveryCompletedAt: '2026-12-09T11:57:00Z' }, 5, now), true);
assert.equal(isRiderInSoftCooldown({ lastDeliveryCompletedAt: '2026-12-09T11:54:00Z' }, 5, now), false);

console.log('ALL GOZI MASTER RIDER, CYCLE, COOLDOWN & PAYOUT TESTS PASSED (8/8)');
