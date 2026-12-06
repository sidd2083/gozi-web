import assert from 'node:assert/strict';

const DEFAULT_CONFIG = {
  defaultFullTimeSalary: 22000,
  defaultShiftStartTime: '09:00',
  defaultShiftEndTime: '18:00',
  defaultWorkingDays: [0, 1, 2, 3, 4, 5],
  overtimeRiderPct: 80,
  partTimeRiderPct: 90,
};

function timeStringToMinutes(hhmm) {
  const [h, m] = (hhmm || '00:00').split(':').map((n) => Number(n) || 0);
  return h * 60 + m;
}

function isTimeWithinRange(nowMins, startHHMM, endHHMM) {
  const s = timeStringToMinutes(startHHMM);
  const e = timeStringToMinutes(endHHMM);
  if (e >= s) return nowMins >= s && nowMins <= e;
  return nowMins >= s || nowMins <= e;
}

function calculateRiderDeliveryShare({ rider, deliveryCharge, isOvertime, config }) {
  const charge = Math.max(0, Number(deliveryCharge) || 0);
  const riderType = rider.riderType || 'PART_TIME';

  if (riderType === 'FULL_TIME') {
    if (!isOvertime) return { riderAmount: 0, goziAmount: charge, riderSharePct: 0, goziSharePct: 100 };
    const pct = rider.overtimeRiderPct ?? config.overtimeRiderPct;
    const riderAmount = Math.round((charge * pct) / 100);
    return { riderAmount, goziAmount: Math.max(0, charge - riderAmount), riderSharePct: pct, goziSharePct: 100 - pct };
  }
  const pct = rider.partTimeRiderPct ?? config.partTimeRiderPct;
  const riderAmount = Math.round((charge * pct) / 100);
  return { riderAmount, goziAmount: Math.max(0, charge - riderAmount), riderSharePct: pct, goziSharePct: 100 - pct };
}

function evaluateRiderEligibility({ rider, todayBookings, todayOvertime, config, now }) {
  if (!rider.isActive) return { eligible: false, isOvertime: false, reason: 'Account suspended' };
  if (rider.status !== 'online') return { eligible: false, isOvertime: false, reason: 'Offline/Busy' };
  if (rider.currentOrderId) return { eligible: false, isOvertime: false, reason: 'Busy' };

  const nowMins = now.getHours() * 60 + now.getMinutes();
  if ((rider.riderType || 'PART_TIME') === 'FULL_TIME') {
    const workingDays = rider.workingDays || config.defaultWorkingDays;
    if (workingDays.includes(now.getDay()) && isTimeWithinRange(nowMins, rider.shiftStartTime || config.defaultShiftStartTime, rider.shiftEndTime || config.defaultShiftEndTime)) {
      return { eligible: true, isOvertime: false };
    }
    const ot = todayOvertime.find(
      (o) => o.riderId === rider.id && (o.status === 'approved' || o.status === 'modified') && isTimeWithinRange(nowMins, o.approvedStartTime || o.requestedStartTime, o.approvedEndTime || o.requestedEndTime)
    );
    if (ot) return { eligible: true, isOvertime: true };
    return { eligible: false, isOvertime: false, reason: 'Outside shift' };
  }
  const slot = todayBookings.find((b) => b.riderId === rider.id && b.status === 'BOOKED' && isTimeWithinRange(nowMins, b.startTime, b.endTime));
  return slot ? { eligible: true, isOvertime: false } : { eligible: false, isOvertime: false, reason: 'No active slot' };
}

// 1. Part-Time 90/10 split
const ptShare = calculateRiderDeliveryShare({
  rider: { riderType: 'PART_TIME', partTimeRiderPct: 90 },
  deliveryCharge: 100,
  isOvertime: false,
  config: DEFAULT_CONFIG,
});
assert.deepEqual(ptShare, { riderAmount: 90, goziAmount: 10, riderSharePct: 90, goziSharePct: 10 });

// 2. Full-Time normal shift (no per-delivery commission or deduction)
const ftNormal = calculateRiderDeliveryShare({
  rider: { riderType: 'FULL_TIME' },
  deliveryCharge: 100,
  isOvertime: false,
  config: DEFAULT_CONFIG,
});
assert.deepEqual(ftNormal, { riderAmount: 0, goziAmount: 100, riderSharePct: 0, goziSharePct: 100 });

// 3. Full-Time approved overtime (80/20 split)
const ftOt = calculateRiderDeliveryShare({
  rider: { riderType: 'FULL_TIME', overtimeRiderPct: 80 },
  deliveryCharge: 100,
  isOvertime: true,
  config: DEFAULT_CONFIG,
});
assert.deepEqual(ftOt, { riderAmount: 80, goziAmount: 20, riderSharePct: 80, goziSharePct: 20 });

// 4. Eligibility checks
const monday10am = new Date('2026-12-07T10:00:00');
const monday8pm = new Date('2026-12-07T20:00:00');
const ftRider = { id: 'r1', isActive: true, status: 'online', currentOrderId: null, riderType: 'FULL_TIME', shiftStartTime: '09:00', shiftEndTime: '18:00' };

assert.equal(evaluateRiderEligibility({ rider: ftRider, todayBookings: [], todayOvertime: [], config: DEFAULT_CONFIG, now: monday10am }).eligible, true);
assert.equal(evaluateRiderEligibility({ rider: ftRider, todayBookings: [], todayOvertime: [], config: DEFAULT_CONFIG, now: monday8pm }).eligible, false);
assert.deepEqual(
  evaluateRiderEligibility({
    rider: ftRider,
    todayBookings: [],
    todayOvertime: [{ riderId: 'r1', status: 'approved', requestedStartTime: '18:00', requestedEndTime: '21:00' }],
    config: DEFAULT_CONFIG,
    now: monday8pm,
  }),
  { eligible: true, isOvertime: true }
);

const ptRider = { id: 'r2', isActive: true, status: 'online', currentOrderId: null, riderType: 'PART_TIME' };
assert.equal(evaluateRiderEligibility({ rider: ptRider, todayBookings: [], todayOvertime: [], config: DEFAULT_CONFIG, now: monday10am }).eligible, false);
assert.equal(
  evaluateRiderEligibility({
    rider: ptRider,
    todayBookings: [{ riderId: 'r2', status: 'BOOKED', startTime: '09:00', endTime: '12:00' }],
    todayOvertime: [],
    config: DEFAULT_CONFIG,
    now: monday10am,
  }).eligible,
  true
);

// 5. Suspended rider blocked
assert.equal(
  evaluateRiderEligibility({ rider: { ...ptRider, isActive: false }, todayBookings: [{ riderId: 'r2', status: 'BOOKED', startTime: '09:00', endTime: '12:00' }], todayOvertime: [], config: DEFAULT_CONFIG, now: monday10am }).eligible,
  false
);

console.log('ALL RIDER OPS UNIT TESTS PASSED (5/5)');
