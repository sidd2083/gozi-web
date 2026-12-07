import assert from 'node:assert/strict';

const DEFAULT_CONFIG = {
  defaultFullTimeSalary: 8000,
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

function calculateAlgorithmicRiderPayout({
  rider,
  distanceKm,
  todayOrderCount,
  activeOrdersCount,
  onlineRidersCount,
  isOvertime,
  isNightShift,
  config,
}) {
  const baseRs = config.payoutBaseRs;
  const distanceRs =
    distanceKm <= 1
      ? 0
      : Math.min(config.payoutMaxDistanceBonusRs, Math.round((distanceKm - 1) * config.payoutPerKmAfter1KmRs));
  const volBonus = todayOrderCount >= 80 ? 6 : todayOrderCount >= 30 ? 3 : 0;
  const supplyRatio = activeOrdersCount / Math.max(1, onlineRidersCount);
  const supplyBonus = supplyRatio >= 2.0 ? 6 : supplyRatio >= 1.0 ? 3 : 0;
  const profBonus = (rider.professionalismScore ?? 100) >= 90 ? 7 : (rider.professionalismScore ?? 100) >= 75 ? 4 : 0;

  let minFloorRs = config.payoutPartTimeMinRs;
  let maxCapRs = config.payoutPartTimeMaxRs;
  if (isNightShift) {
    minFloorRs = config.payoutNightMinRs;
    maxCapRs = config.payoutNightMaxRs;
  } else if (rider.riderType === 'FULL_TIME') {
    minFloorRs = config.payoutFullTimeMinRs;
    maxCapRs = isOvertime ? config.payoutOvertimeMaxRs : config.payoutFullTimeMaxRs;
  }

  const raw = baseRs + distanceRs + volBonus + supplyBonus + profBonus;
  return Math.max(minFloorRs, Math.min(maxCapRs, raw));
}

// 1. Full-Time normal shift capped at Rs. 35 (even for long distance + high surge)
const ftNormalHigh = calculateAlgorithmicRiderPayout({
  rider: { riderType: 'FULL_TIME', professionalismScore: 95 },
  distanceKm: 5,
  todayOrderCount: 90,
  activeOrdersCount: 10,
  onlineRidersCount: 4,
  isOvertime: false,
  isNightShift: false,
  config: DEFAULT_CONFIG,
});
assert.equal(ftNormalHigh, 35);

// 2. Full-Time normal shift floor at Rs. 20
const ftNormalLow = calculateAlgorithmicRiderPayout({
  rider: { riderType: 'FULL_TIME', professionalismScore: 60 },
  distanceKm: 0.8,
  todayOrderCount: 5,
  activeOrdersCount: 1,
  onlineRidersCount: 5,
  isOvertime: false,
  isNightShift: false,
  config: DEFAULT_CONFIG,
});
assert.equal(ftNormalLow, 20);

// 3. Full-Time approved overtime can go up to Rs. 50
const ftOvertime = calculateAlgorithmicRiderPayout({
  rider: { riderType: 'FULL_TIME', professionalismScore: 95 },
  distanceKm: 5,
  todayOrderCount: 90,
  activeOrdersCount: 10,
  onlineRidersCount: 4,
  isOvertime: true,
  isNightShift: false,
  config: DEFAULT_CONFIG,
});
assert.equal(ftOvertime, 50);

// 4. Part-Time normal mid-range calculation
const ptMid = calculateAlgorithmicRiderPayout({
  rider: { riderType: 'PART_TIME', professionalismScore: 85 },
  distanceKm: 2.5,
  todayOrderCount: 40,
  activeOrdersCount: 3,
  onlineRidersCount: 4,
  isOvertime: false,
  isNightShift: false,
  config: DEFAULT_CONFIG,
});
// 15 + 6 + 3 + 0 + 4 = 28
assert.equal(ptMid, 28);

// 5. Night shift (9 PM - 12 AM): min Rs. 30, max Rs. 60
const nightLow = calculateAlgorithmicRiderPayout({
  rider: { riderType: 'PART_TIME', professionalismScore: 60 },
  distanceKm: 0.7,
  todayOrderCount: 5,
  activeOrdersCount: 1,
  onlineRidersCount: 5,
  isOvertime: false,
  isNightShift: true,
  config: DEFAULT_CONFIG,
});
assert.equal(nightLow, 30);

const nightHigh = calculateAlgorithmicRiderPayout({
  rider: { riderType: 'PART_TIME', professionalismScore: 95 },
  distanceKm: 6,
  todayOrderCount: 100,
  activeOrdersCount: 12,
  onlineRidersCount: 4,
  isOvertime: false,
  isNightShift: true,
  config: DEFAULT_CONFIG,
});
// 15 + 16 + 6 + 6 + 7 = 50 (within 30-60)
assert.equal(nightHigh, 50);

console.log('ALL BLINKIT-MODEL RIDER OPS TESTS PASSED (6/6)');
