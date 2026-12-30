import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  dispatchCustomerOrderEvent,
  dispatchIdempotentNotification,
} from '@/services/idempotentPushService';

function toSafeNumber(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function calculateDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}
import {
  Order,
  Rider,
  RiderAssignment,
  RiderAssignmentStatus,
  RiderCashLedgerEntry,
  RiderFinancialLedgerEntry,
  RiderHotspot,
  RiderOpsConfig,
  RiderOvertimeRequest,
  RiderPenalty,
  RiderSlot,
  RiderSlotBooking,
} from '@/types';

export const DEFAULT_RIDER_OPS_CONFIG: RiderOpsConfig = {
  defaultFullTimeSalary: 15000,
  defaultShiftStartTime: '10:00',
  defaultShiftEndTime: '21:00',
  defaultBreakMinutes: 45,
  defaultWorkingDays: [0, 1, 2, 3, 4, 5],
  overtimeRiderPct: 80,
  partTimeRiderPct: 90,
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
  assignmentAckTimeoutSeconds: 60,
  missedAssignmentPenaltyRs: 50,
  slotCancellationWindowMinutes: 60,
  zones: ['Hetauda Central', 'Hetauda Main Road', 'Chaughada', 'Hatiya', 'Basamadi', 'TCN Road'],
};

export function getKathmanduClock(now = new Date()): {
  dateKey: string;
  minsFromMidnight: number;
  hour: number;
} {
  const nst = new Date(now.getTime() + 345 * 60_000);
  const y = nst.getUTCFullYear();
  const m = String(nst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(nst.getUTCDate()).padStart(2, '0');
  const hour = nst.getUTCHours();
  const min = nst.getUTCMinutes();
  return {
    dateKey: `${y}-${m}-${d}`,
    minsFromMidnight: hour * 60 + min,
    hour,
  };
}

export function todayDateString(now = new Date()): string {
  return getKathmanduClock(now).dateKey;
}

/**
 * Daily 12-order goal window ONLY counts between 9:00 AM and 11:00 PM Nepal time.
 * After 11:00 PM, today's goal is archived to `goalHistory` and reset to 0.
 */
export function isWithinDailyGoalWindow(now = new Date()): boolean {
  const { minsFromMidnight } = getKathmanduClock(now);
  return minsFromMidnight >= 9 * 60 && minsFromMidnight < 23 * 60;
}

export function computeNextRiderGoalUpdate(
  rider: Partial<Rider>,
  incrementOnDelivery = false,
  now = new Date()
): {
  todayDeliveries: number;
  todayEarningsBaseReset: boolean;
  goalDate: string;
  goalWindowClosedDate: string | null;
  goalHistory: NonNullable<Rider['goalHistory']>;
} {
  const { dateKey, minsFromMidnight } = getKathmanduClock(now);
  const target = Math.max(1, toSafeNumber(rider.dailyDeliveryTarget, 12));
  const history: NonNullable<Rider['goalHistory']> = { ...(rider.goalHistory || {}) };
  let count = Math.max(0, toSafeNumber(rider.todayDeliveries, 0));
  let goalDate = rider.goalDate || dateKey;
  let closedDate = rider.goalWindowClosedDate || null;
  let resetEarnings = false;

  // Roll over prior day's active count into history if date changed
  if (goalDate !== dateKey) {
    if (!history[goalDate]) {
      history[goalDate] = {
        date: goalDate,
        completed: count,
        target,
        status: count >= target ? 'COMPLETED' : 'MISSED',
        leftBy: Math.max(0, target - count),
      };
    }
    count = 0;
    goalDate = dateKey;
    resetEarnings = true;
  }

  // At/after 11:00 PM (23:00 NST), finalize today's goal window & reset live goal counter
  if (minsFromMidnight >= 23 * 60) {
    if (closedDate !== dateKey) {
      history[dateKey] = {
        date: dateKey,
        completed: count,
        target,
        status: count >= target ? 'COMPLETED' : 'MISSED',
        leftBy: Math.max(0, target - count),
      };
      closedDate = dateKey;
      count = 0;
      resetEarnings = true;
    }
    return {
      todayDeliveries: 0,
      todayEarningsBaseReset: resetEarnings,
      goalDate: dateKey,
      goalWindowClosedDate: closedDate,
      goalHistory: pruneGoalHistory(history),
    };
  }

  if (incrementOnDelivery && minsFromMidnight >= 9 * 60 && minsFromMidnight < 23 * 60) {
    count += 1;
    history[dateKey] = {
      date: dateKey,
      completed: count,
      target,
      status: count >= target ? 'COMPLETED' : 'MISSED',
      leftBy: Math.max(0, target - count),
    };
  }

  return {
    todayDeliveries: count,
    todayEarningsBaseReset: resetEarnings,
    goalDate,
    goalWindowClosedDate: closedDate,
    goalHistory: pruneGoalHistory(history),
  };
}

function pruneGoalHistory(
  map: NonNullable<Rider['goalHistory']>
): NonNullable<Rider['goalHistory']> {
  const keys = Object.keys(map).sort((a, b) => b.localeCompare(a)).slice(0, 14);
  const out: NonNullable<Rider['goalHistory']> = {};
  keys.forEach((k) => {
    out[k] = map[k];
  });
  return out;
}

export function timeStringToMinutes(hhmm: string): number {
  const [h, m] = (hhmm || '00:00').split(':').map((n) => Number(n) || 0);
  return h * 60 + m;
}

export function currentTimeMinutes(now = new Date()): number {
  return now.getHours() * 60 + now.getMinutes();
}

export function isTimeWithinRange(nowMins: number, startHHMM: string, endHHMM: string): boolean {
  const s = timeStringToMinutes(startHHMM);
  const e = timeStringToMinutes(endHHMM);
  if (e >= s) return nowMins >= s && nowMins <= e;
  // Overnight shift/slot
  return nowMins >= s || nowMins <= e;
}

export async function getRiderOpsConfig(): Promise<RiderOpsConfig> {
  const snap = await getDoc(doc(db, 'settings', 'riderConfig'));
  if (!snap.exists()) return DEFAULT_RIDER_OPS_CONFIG;
  return { ...DEFAULT_RIDER_OPS_CONFIG, ...(snap.data() as Partial<RiderOpsConfig>) };
}

export async function saveRiderOpsConfig(config: Partial<RiderOpsConfig>): Promise<void> {
  await setDoc(
    doc(db, 'settings', 'riderConfig'),
    { ...config, updatedAt: new Date().toISOString() },
    { merge: true }
  );
}

export function isNightShiftTime(now = new Date(), config: RiderOpsConfig = DEFAULT_RIDER_OPS_CONFIG): boolean {
  const mins = currentTimeMinutes(now);
  const start = timeStringToMinutes(config.nightShiftStartTime || '21:00');
  const endRaw = config.nightShiftEndTime || '00:00';
  const end = endRaw === '00:00' ? 24 * 60 : timeStringToMinutes(endRaw);
  if (end >= start) return mins >= start && mins <= end;
  return mins >= start || mins <= end;
}

export function computeProfessionalismScore(
  rider: Pick<Rider, 'professionalismScore' | 'missedAssignmentsCount' | 'failedDeliveriesCount' | 'totalDeliveries'>
): number {
  if (typeof rider.professionalismScore === 'number' && Number.isFinite(rider.professionalismScore)) {
    return Math.max(0, Math.min(100, Math.round(rider.professionalismScore)));
  }
  const missed = toSafeNumber(rider.missedAssignmentsCount, 0);
  const failed = toSafeNumber(rider.failedDeliveriesCount, 0);
  const delivered = toSafeNumber(rider.totalDeliveries, 0);
  const raw = 100 - missed * 10 - failed * 5 + Math.floor(delivered / 10);
  return Math.max(0, Math.min(100, raw));
}

export function computePlannedRouteDistanceKm(
  pickupStops: Array<{ lat: number; lng: number }>,
  dropLat: number,
  dropLng: number
): number {
  if (!pickupStops || pickupStops.length === 0) return 1.0;
  let total = 0;
  for (let i = 0; i < pickupStops.length - 1; i++) {
    total += calculateDistanceKm(
      pickupStops[i].lat,
      pickupStops[i].lng,
      pickupStops[i + 1].lat,
      pickupStops[i + 1].lng
    );
  }
  const last = pickupStops[pickupStops.length - 1];
  total += calculateDistanceKm(last.lat, last.lng, dropLat, dropLng);
  return Math.max(0.5, Number(total.toFixed(2)));
}

export function isRiderInSoftCooldown(rider: Pick<Rider, 'lastDeliveryCompletedAt'>, cooldownMinutes = 5, now = new Date()): boolean {
  if (!rider.lastDeliveryCompletedAt) return false;
  const elapsedMs = now.getTime() - new Date(rider.lastDeliveryCompletedAt).getTime();
  return elapsedMs >= 0 && elapsedMs < cooldownMinutes * 60 * 1000;
}

/**
 * Dynamic Rider Payout Engine:
 * - Uses planned route distance (first shop -> all shops -> customer), NOT rider GPS to shop 1
 * - Supports FULL_TIME BIKE (salary + daily target + extra incentives), PART_TIME BIKE, PART_TIME CYCLE (<= 2 km)
 * - Supports Night Shift (9 PM - 12 AM) higher band (Rs. 30 - 60)
 * Customer deliveryFee is NEVER exposed or used in the rider payout calculation.
 */
export function calculateAlgorithmicRiderPayout(params: {
  rider: Pick<
    Rider,
    | 'riderType'
    | 'vehicleType'
    | 'todayDeliveries'
    | 'dailyDeliveryTarget'
    | 'professionalismScore'
    | 'missedAssignmentsCount'
    | 'failedDeliveriesCount'
    | 'totalDeliveries'
  >;
  distanceKm: number;
  pickupCount?: number;
  hotZoneBonusRs?: number;
  todayOrderCount: number;
  activeOrdersCount: number;
  onlineRidersCount: number;
  isOvertime: boolean;
  isNightShift: boolean;
  config: RiderOpsConfig;
}): {
  riderAmount: number;
  breakdown: {
    baseRs: number;
    distanceRs: number;
    volumeSupplyRs: number;
    professionalismRs: number;
    minFloorRs: number;
    maxCapRs: number;
  };
} {
  const { config, rider } = params;
  const vehicle = rider.vehicleType || 'BIKE';
  const dist = Math.max(0, toSafeNumber(params.distanceKm, 1));
  const pickupCount = Math.max(1, toSafeNumber(params.pickupCount, 1));

  // Base + Distance Pay
  let baseRs = toSafeNumber(config.payoutBaseRs, 15);
  let distanceRs = 0;
  if (vehicle === 'CYCLE') {
    baseRs = 15;
    distanceRs = dist > 1 ? Math.min(5, Math.round((dist - 1) * 3)) : 0;
  } else if ((rider.riderType || 'PART_TIME') === 'FULL_TIME') {
    baseRs = 15;
    distanceRs = dist > 2 ? Math.round((dist - 2) * 5) : 0;
  } else {
    // Part-time bike: NPR 20-25 up to 2 km + NPR 10/km beyond 2 km
    baseRs = 20;
    distanceRs = dist > 2 ? Math.round((dist - 2) * 10) : Math.round(Math.max(0, dist - 1) * 3);
  }

  const extraPickupBonus = pickupCount > 1 ? (pickupCount - 1) * 5 : 0;
  const volBonus = params.todayOrderCount >= 80 ? 6 : params.todayOrderCount >= 30 ? 3 : 0;
  const supplyRatio = params.activeOrdersCount / Math.max(1, params.onlineRidersCount);
  const supplyBonus = supplyRatio >= 2.0 ? 6 : supplyRatio >= 1.0 ? 3 : 0;
  const hotZoneBonus = Math.max(0, toSafeNumber(params.hotZoneBonusRs, 0));
  const volumeSupplyRs = volBonus + supplyBonus + extraPickupBonus + hotZoneBonus;

  const profScore = computeProfessionalismScore(rider);
  const professionalismRs = profScore >= 90 ? 7 : profScore >= 75 ? 4 : 0;

  let minFloorRs = vehicle === 'CYCLE' ? 15 : toSafeNumber(config.payoutPartTimeMinRs, 20);
  let maxCapRs = vehicle === 'CYCLE' ? 20 : toSafeNumber(config.payoutPartTimeMaxRs, 50);
  const ftTarget = toSafeNumber(rider.dailyDeliveryTarget, 12);
  const ftBonusUnlocked = params.isOvertime || toSafeNumber(rider.todayDeliveries, 0) >= ftTarget;

  if ((rider.riderType || 'PART_TIME') === 'FULL_TIME' && !ftBonusUnlocked) {
    // First 12 completed parent deliveries count toward the NPR 15,000 monthly base salary objective.
    return {
      riderAmount: 0,
      breakdown: {
        baseRs: 0,
        distanceRs: 0,
        volumeSupplyRs: 0,
        professionalismRs: 0,
        minFloorRs: 0,
        maxCapRs: 0,
      },
    };
  }

  if (params.isNightShift) {
    minFloorRs = toSafeNumber(config.payoutNightMinRs, 30);
    maxCapRs = toSafeNumber(config.payoutNightMaxRs, 60);
  } else if ((rider.riderType || 'PART_TIME') === 'FULL_TIME') {
    minFloorRs = toSafeNumber(config.payoutFullTimeMinRs, 20);
    maxCapRs = toSafeNumber(config.payoutOvertimeMaxRs, 50);
  }

  const raw = Math.round(baseRs + distanceRs + volumeSupplyRs + professionalismRs);
  const riderAmount = Math.max(minFloorRs, Math.min(maxCapRs, raw));

  return {
    riderAmount,
    breakdown: {
      baseRs,
      distanceRs,
      volumeSupplyRs,
      professionalismRs,
      minFloorRs,
      maxCapRs,
    },
  };
}

/**
 * Determines whether a rider is currently eligible to receive an assignment
 * based on active flag, online status, workload, shift/overtime, or booked slot.
 */
export function evaluateRiderEligibility(params: {
  rider: Rider;
  todayBookings: RiderSlotBooking[];
  todayOvertime: RiderOvertimeRequest[];
  config: RiderOpsConfig;
  plannedRouteKm?: number;
  now?: Date;
}): { eligible: boolean; isOvertime: boolean; reason?: string } {
  const now = params.now || new Date();
  const { rider } = params;

  if (!rider.isActive) return { eligible: false, isOvertime: false, reason: 'Account suspended' };
  if (rider.status !== 'online') return { eligible: false, isOvertime: false, reason: `Status is ${rider.status}` };
  if (rider.currentOrderId) return { eligible: false, isOvertime: false, reason: 'Already on active delivery' };

  if ((rider.vehicleType || 'BIKE') === 'CYCLE' && typeof params.plannedRouteKm === 'number') {
    const maxCycleKm = toSafeNumber(rider.maxDeliveryDistanceKm, 2.0);
    if (params.plannedRouteKm > maxCycleKm) {
      return {
        eligible: false,
        isOvertime: false,
        reason: `Route (${params.plannedRouteKm.toFixed(1)} km) exceeds cycle limit (${maxCycleKm} km)`,
      };
    }
  }

  const nowMins = currentTimeMinutes(now);
  const riderType = rider.riderType || 'PART_TIME';

  if (riderType === 'FULL_TIME') {
    const workingDays = rider.workingDays || params.config.defaultWorkingDays;
    const isWorkingDay = workingDays.includes(now.getDay());
    const start = rider.shiftStartTime || params.config.defaultShiftStartTime;
    const end = rider.shiftEndTime || params.config.defaultShiftEndTime;

    if (isWorkingDay && isTimeWithinRange(nowMins, start, end)) {
      const target = toSafeNumber(rider.dailyDeliveryTarget, 12);
      return { eligible: true, isOvertime: toSafeNumber(rider.todayDeliveries, 0) >= target };
    }

    if (toSafeNumber(rider.todayDeliveries, 0) >= toSafeNumber(rider.dailyDeliveryTarget, 12)) {
      return { eligible: true, isOvertime: true };
    }

    const approvedOt = params.todayOvertime.find(
      (ot) =>
        ot.riderId === rider.id &&
        (ot.status === 'approved' || ot.status === 'modified') &&
        isTimeWithinRange(
          nowMins,
          ot.approvedStartTime || ot.requestedStartTime,
          ot.approvedEndTime || ot.requestedEndTime
        )
    );
    if (approvedOt) {
      return { eligible: true, isOvertime: true };
    }
    return { eligible: false, isOvertime: false, reason: 'Outside scheduled shift & no approved overtime' };
  }

  // PART_TIME: must have an active BOOKED slot covering now
  const activeBooking = params.todayBookings.find(
    (b) =>
      b.riderId === rider.id &&
      b.status === 'BOOKED' &&
      isTimeWithinRange(nowMins, b.startTime, b.endTime)
  );
  if (activeBooking) {
    return { eligible: true, isOvertime: false };
  }
  return { eligible: false, isOvertime: false, reason: 'No active booked slot right now' };
}

/**
 * Atomic slot reservation for Part-Time riders.
 */
export async function bookRiderSlotTx(params: {
  slotId: string;
  riderId: string;
  riderName: string;
}): Promise<RiderSlotBooking> {
  const now = new Date().toISOString();
  const today = todayDateString();
  const bookingId = `${params.slotId}_${params.riderId}`;

  // Phase 10: A part-time rider cannot book another shift while an active/incomplete shift is booked
  const activeBookingsSnap = await getDocs(
    query(
      collection(db, 'riderSlotBookings'),
      where('riderId', '==', params.riderId),
      where('status', '==', 'BOOKED')
    )
  );
  const hasIncompleteBooking = activeBookingsSnap.docs.some((d) => {
    const b = d.data() as RiderSlotBooking;
    return b.slotId !== params.slotId && b.date >= today;
  });
  if (hasIncompleteBooking) {
    throw new Error('You already have an active booked shift. Complete or cancel it before booking another.');
  }

  return runTransaction(db, async (tx) => {
    const slotRef = doc(db, 'riderSlots', params.slotId);
    const bookingRef = doc(db, 'riderSlotBookings', bookingId);

    const [slotSnap, bookingSnap] = await Promise.all([tx.get(slotRef), tx.get(bookingRef)]);
    if (!slotSnap.exists()) throw new Error('Slot not found.');
    const slot = { id: slotSnap.id, ...(slotSnap.data() as Omit<RiderSlot, 'id'>) };

    if (slot.status === 'closed' || slot.status === 'cancelled') {
      throw new Error(`Slot is ${slot.status}.`);
    }
    if (new Date(slot.bookingDeadline).getTime() < Date.now()) {
      throw new Error('Booking deadline has passed.');
    }
    if (bookingSnap.exists() && (bookingSnap.data() as RiderSlotBooking).status === 'BOOKED') {
      throw new Error('You already booked this slot.');
    }
    if (slot.bookedCount >= slot.maxRiders) {
      throw new Error('This slot is already full.');
    }

    const nextCount = (slot.bookedCount || 0) + 1;
    tx.update(slotRef, {
      bookedCount: nextCount,
      status: nextCount >= slot.maxRiders ? 'full' : 'open',
      updatedAt: now,
    });

    const booking: RiderSlotBooking = {
      id: bookingId,
      slotId: slot.id,
      riderId: params.riderId,
      riderName: params.riderName,
      date: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      zone: slot.zone,
      status: 'BOOKED',
      bookedAt: now,
      updatedAt: now,
    };
    tx.set(bookingRef, booking);
    return booking;
  });
}

/**
 * Cancel a slot booking within the configured cancellation window.
 */
export async function cancelSlotBookingTx(params: {
  slotId: string;
  riderId: string;
  reason?: string;
}): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();
  const bookingId = `${params.slotId}_${params.riderId}`;

  await runTransaction(db, async (tx) => {
    const slotRef = doc(db, 'riderSlots', params.slotId);
    const bookingRef = doc(db, 'riderSlotBookings', bookingId);
    const [slotSnap, bookingSnap] = await Promise.all([tx.get(slotRef), tx.get(bookingRef)]);
    if (!slotSnap.exists() || !bookingSnap.exists()) throw new Error('Booking not found.');

    const slot = slotSnap.data() as RiderSlot;
    const booking = bookingSnap.data() as RiderSlotBooking;
    if (booking.status !== 'BOOKED') throw new Error('Booking is not active.');

    const slotStart = new Date(`${slot.date}T${slot.startTime}:00`);
    const minsUntilStart = (slotStart.getTime() - now.getTime()) / 60000;
    const windowMins = slot.cancellationWindowMinutes ?? 60;
    if (minsUntilStart < windowMins) {
      throw new Error(`Cannot cancel within ${windowMins} minutes of slot start.`);
    }

    const nextCount = Math.max(0, (slot.bookedCount || 1) - 1);
    tx.update(slotRef, {
      bookedCount: nextCount,
      status: slot.status === 'full' ? 'open' : slot.status,
      updatedAt: nowIso,
    });
    tx.update(bookingRef, {
      status: 'CANCELLED',
      cancelledAt: nowIso,
      cancelReason: params.reason || 'Rider cancelled',
      updatedAt: nowIso,
    });
  });
}

/**
 * Admin reviews a Full-Time rider's overtime request.
 */
export async function reviewOvertimeRequest(params: {
  requestId: string;
  status: 'approved' | 'rejected' | 'modified';
  approvedStartTime?: string;
  approvedEndTime?: string;
  reviewNote?: string;
  actorEmail: string;
}): Promise<void> {
  const now = new Date().toISOString();
  const ref = doc(db, 'riderOvertimeRequests', params.requestId);
  const snap = await getDoc(ref);
  const existing = snap.exists() ? (snap.data() as RiderOvertimeRequest) : null;

  await updateDoc(ref, {
    status: params.status,
    ...(params.status === 'approved' || params.status === 'modified'
      ? {
          approvedStartTime: params.approvedStartTime || existing?.requestedStartTime || '18:00',
          approvedEndTime: params.approvedEndTime || existing?.requestedEndTime || '21:00',
        }
      : {}),
    reviewNote: params.reviewNote || '',
    reviewedBy: params.actorEmail,
    reviewedAt: now,
    updatedAt: now,
  });
}

/**
 * Assigns an eligible rider atomically to an order, creating a RiderAssignment
 * with a 2-minute acknowledgement deadline.
 */
export async function assignRiderWithEligibilityTx(params: {
  orderId: string;
  excludeRiderIds?: string[];
  attemptNumber?: number;
}): Promise<{ assigned: boolean; assignmentId?: string; riderName?: string }> {
  const config = await getRiderOpsConfig();
  const today = todayDateString();
  const excludeSet = new Set(params.excludeRiderIds || []);

  const [ridersSnap, bookingsSnap, otSnap, subsSnap, priorAssignSnap] = await Promise.all([
    getDocs(collection(db, 'riders')),
    getDocs(query(collection(db, 'riderSlotBookings'), where('date', '==', today))),
    getDocs(query(collection(db, 'riderOvertimeRequests'), where('date', '==', today))),
    getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', params.orderId))),
    getDocs(query(collection(db, 'riderAssignments'), where('orderId', '==', params.orderId))),
  ]);

  const bookings = bookingsSnap.docs.map((d) => d.data() as RiderSlotBooking);
  const overtime = otSnap.docs.map((d) => d.data() as RiderOvertimeRequest);
  const priorAssignIds = priorAssignSnap.docs.map((d) => d.id);

  const candidates = ridersSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Rider, 'id'>) }))
    .filter((r) => !excludeSet.has(r.id))
    .map((r) => ({
      rider: r,
      check: evaluateRiderEligibility({ rider: r, todayBookings: bookings, todayOvertime: overtime, config }),
    }))
    .filter((x) => x.check.eligible);

  const subIds = subsSnap.docs.map((d) => d.id);
  const now = new Date();
  const nowIso = now.toISOString();
  const ackTimeoutSec = Math.min(60, Math.max(30, Number(config.assignmentAckTimeoutSeconds) || 60));
  const ackDeadline = new Date(now.getTime() + ackTimeoutSec * 1000).toISOString();

  const assignResult = await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', params.orderId);
    const otpRef = doc(db, 'orderOtps', params.orderId);
    const [orderSnap, otpSnap, priorAssignSnaps, subSnaps] = await Promise.all([
      tx.get(orderRef),
      tx.get(otpRef),
      Promise.all(priorAssignIds.map((aid) => tx.get(doc(db, 'riderAssignments', aid)))),
      Promise.all(subIds.map((sid) => tx.get(doc(db, 'subOrders', sid)))),
    ]);
    if (!orderSnap.exists()) return { assigned: false };
    const order = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) };

    if (
      order.status === 'pending_admin_approval' ||
      order.riderId ||
      order.status === 'delivered' ||
      order.status === 'cancelled'
    ) {
      return { assigned: false };
    }

    const activeSubs = subSnaps
      .filter((s) => s.exists())
      .map((s) => ({ id: s.id, ...(s.data() as any) }))
      .filter((s) => !['REJECTED', 'CANCELLED', 'FAILED'].includes(s.status));

    if (
      activeSubs.length === 0 ||
      activeSubs.some((s) => s.status === 'PENDING_ACCEPTANCE' || s.status === 'AWAITING_ADMIN_CONTACT')
    ) {
      return { assigned: false };
    }

    const freshSnaps = await Promise.all(candidates.map((c) => tx.get(doc(db, 'riders', c.rider.id))));
    const anchorLat = toSafeNumber(order.pickupStops?.[0]?.lat ?? order.deliveryAddress?.lat, 27.4287);
    const anchorLng = toSafeNumber(order.pickupStops?.[0]?.lng ?? order.deliveryAddress?.lng, 85.0331);

    const dropLat = toSafeNumber(order.deliveryAddress?.lat, 27.4287);
    const dropLng = toSafeNumber(order.deliveryAddress?.lng, 85.0331);
    const plannedRouteKm = computePlannedRouteDistanceKm(order.pickupStops || [], dropLat, dropLng);

    const valid = freshSnaps
      .map((s, idx) => ({ snap: s, isOvertime: candidates[idx].check.isOvertime }))
      .filter((x) => x.snap.exists())
      .map((x) => ({
        rider: { id: x.snap.id, ...(x.snap.data() as Omit<Rider, 'id'>) },
        isOvertime: x.isOvertime,
      }))
      .filter((x) => {
        if (!x.rider.isActive || x.rider.status !== 'online' || x.rider.currentOrderId) return false;
        if ((x.rider.vehicleType || 'BIKE') === 'CYCLE') {
          return plannedRouteKm <= toSafeNumber(x.rider.maxDeliveryDistanceKm, 2.0);
        }
        return true;
      })
      .sort((a, b) => {
        const dA = calculateDistanceKm(anchorLat, anchorLng, a.rider.lat ?? 27.4212, a.rider.lng ?? 85.0427);
        const dB = calculateDistanceKm(anchorLat, anchorLng, b.rider.lat ?? 27.4212, b.rider.lng ?? 85.0427);
        const coolA = isRiderInSoftCooldown(a.rider, 5, now) ? 50 : 0;
        const coolB = isRiderInSoftCooldown(b.rider, 5, now) ? 50 : 0;
        const fairA = toSafeNumber(a.rider.todayDeliveries, 0) * 0.4;
        const fairB = toSafeNumber(b.rider.todayDeliveries, 0) * 0.4;
        return dA + coolA + fairA - (dB + coolB + fairB);
      });

    if (valid.length === 0) {
      tx.update(orderRef, { status: 'queued_for_rider', updatedAt: nowIso });
      return { assigned: false };
    }

    const chosen = valid[0];
    const assignmentRef = doc(collection(db, 'riderAssignments'));
    const distanceKm = plannedRouteKm;
    const orderTotal = toSafeNumber((order as any).total ?? (order as any).pricing?.total ?? (order as any).totals?.total ?? order.bill?.grandTotal, 0);
    const isCod = String(order.paymentMethod || '').toLowerCase() === 'cod';
    const isNightShift = isNightShiftTime(now, config);
    const onlineRidersCount = ridersSnap.docs.filter((d) => {
      const r = d.data() as Rider;
      return r.isActive && (r.status === 'online' || r.status === 'busy');
    }).length;
    const existingOtp = otpSnap.exists() ? (otpSnap.data() as any) : {};
    const sharedPickupOtp =
      String(existingOtp.pickupOtp || order.parentPickupOtp || activeSubs[0]?.pickupOtp || '').trim() ||
      String(Math.floor(100000 + Math.random() * 900000));
    const pickupOtps: Record<string, { otp: string; verified: boolean }> = {};
    for (const sub of activeSubs) {
      if (sub.shopId) {
        pickupOtps[sub.shopId] = {
          otp: sharedPickupOtp,
          verified: Boolean(sub.pickupOtpVerified),
        };
      }
    }
    const payout = calculateAlgorithmicRiderPayout({
      rider: chosen.rider,
      distanceKm,
      pickupCount: (order.pickupStops || []).length || 1,
      todayOrderCount: 30,
      activeOrdersCount: valid.length > 0 ? 2 : 1,
      onlineRidersCount: Math.max(1, onlineRidersCount),
      isOvertime: chosen.isOvertime,
      isNightShift,
      config,
    });

    const assignment: RiderAssignment = {
      id: assignmentRef.id,
      orderId: order.id,
      orderNumber: order.orderNumber || order.id,
      riderId: chosen.rider.id,
      riderName: chosen.rider.name,
      riderPhone: chosen.rider.phone,
      riderType: chosen.rider.riderType || 'PART_TIME',
      vehicleType: chosen.rider.vehicleType || 'BIKE',
      zone: chosen.rider.zone || 'Hetauda Central',
      shopNames: (order.pickupStops || []).map((p) => p.shopName),
      pickupStops: order.pickupStops || [],
      parentPickupOtp: sharedPickupOtp,
      pickupOtps,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      customerAddress: order.deliveryAddress?.fullAddress || 'Hetauda',
      dropoffLat: dropLat,
      dropoffLng: dropLng,
      distanceKm,
      plannedRouteDistanceKm: distanceKm,
      pickupCount: (order.pickupStops || []).length || 1,
      cooldownApplied: isRiderInSoftCooldown(chosen.rider, 5, now),
      payoutStatus: 'offered',
      riderEstimatedEarning: payout.riderAmount,
      payoutBreakdown: payout.breakdown,
      paymentMethod: isCod ? 'cod' : 'online',
      codAmountToCollect: isCod ? orderTotal : 0,
      status: 'ASSIGNED',
      attemptNumber: params.attemptNumber || 1,
      assignedAt: nowIso,
      acknowledgementDeadlineAt: ackDeadline,
      isOvertime: chosen.isOvertime,
      isNightShift,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    // Sweep any stale non-terminal assignments before creating the new assignment doc
    for (const oaSnap of priorAssignSnaps) {
      if (!oaSnap.exists()) continue;
      const oa = oaSnap.data() as RiderAssignment;
      if (!['DELIVERED', 'CANCELLED', 'FAILED', 'MISSED', 'REASSIGNED', 'REASSIGNED_BUSY'].includes(oa.status)) {
        tx.update(oaSnap.ref, { status: 'REASSIGNED', updatedAt: nowIso });
      }
    }

    tx.set(assignmentRef, assignment);
    tx.set(
      otpRef,
      {
        orderId: order.id,
        pickupOtp: sharedPickupOtp,
        assignedRiderId: chosen.rider.id,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    tx.update(doc(db, 'riders', chosen.rider.id), {
      status: 'busy',
      currentOrderId: order.id,
      currentAssignmentId: assignment.id,
      updatedAt: nowIso,
    });

    const nextTimeline = Array.isArray(order.timeline) ? [...order.timeline] : [];
    nextTimeline.push({
      status: 'rider_assigned',
      stage: 'RIDER_ASSIGNED',
      title: 'Delivery Rider Auto-Assigned',
      description: `${chosen.rider.name} (${chosen.rider.phone}) dispatched for pickup.`,
      actor: 'System',
      at: nowIso,
    });

    tx.update(orderRef, {
      riderId: chosen.rider.id,
      riderName: chosen.rider.name,
      riderPhone: chosen.rider.phone,
      status: 'rider_assigned',
      timeline: nextTimeline,
      updatedAt: nowIso,
    });

    for (const sid of subIds) {
      tx.update(doc(db, 'subOrders', sid), {
        status: 'ASSIGNED_TO_RIDER',
        riderId: chosen.rider.id,
        riderName: chosen.rider.name,
        riderPhone: chosen.rider.phone,
        updatedAt: nowIso,
      });
    }

      return {
        assigned: true,
        assignmentId: assignment.id,
        riderId: chosen.rider.id,
        riderName: chosen.rider.name,
        riderToken: (chosen.rider as any).expoPushToken || chosen.rider.fcmToken || '',
        orderNumber: order.orderNumber || order.id,
        firstShop: activeSubs[0]?.shopName || 'Gozi Partner Shop',
      };
    }
  );

  if (assignResult.assigned && 'assignmentId' in assignResult && assignResult.riderId) {
    void dispatchIdempotentNotification({
      eventId: `RIDER_ASSIGNED_${assignResult.assignmentId}_${assignResult.riderId}`,
      orderId: params.orderId,
      orderNumber: assignResult.orderNumber,
      recipientId: assignResult.riderId,
      recipientRole: 'RIDER',
      type: 'RIDER_ASSIGNED',
      token: assignResult.riderToken,
      title: `New Delivery Assigned: #${assignResult.orderNumber}`,
      body: `Pickup at ${assignResult.firstShop}. Open Gozi Rider and tap READY.`,
      channelId: 'gozi_rider_orders_alarm_v3',
      sound: 'order_alarm.wav',
      priority: 'high',
      data: {
        orderId: params.orderId,
        assignmentId: assignResult.assignmentId,
        type: 'RIDER_ASSIGNED',
      },
    });
  }

  return {
    assigned: assignResult.assigned,
    assignmentId: 'assignmentId' in assignResult ? assignResult.assignmentId : undefined,
    riderName: 'riderName' in assignResult ? assignResult.riderName : undefined,
  };
}

/**
 * 1-Minute Rider Auto-Fallback Cascade:
 * - Rider 1 gets 60s to tap READY. If missed -> auto-bypass to Rider 2 (excluding Rider 1).
 * - Rider 2 gets 60s to tap READY. If missed (or no Rider 2 available) -> escalate to Admin
 *   Rider Fallback (`fallbackCategory: 'RIDER_FALLBACK'`) for manual assignment.
 */
export async function sweepExpiredRiderAssignments(): Promise<number> {
  const [assignedSnap, pendingAckSnap] = await Promise.all([
    getDocs(query(collection(db, 'riderAssignments'), where('status', '==', 'ASSIGNED'))),
    getDocs(query(collection(db, 'riderAssignments'), where('status', '==', 'PENDING_ACK'))),
  ]);
  const docs = [...assignedSnap.docs, ...pendingAckSnap.docs];
  if (docs.length === 0) return 0;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let processed = 0;

  for (const d of docs) {
    const a = { id: d.id, ...(d.data() as Omit<RiderAssignment, 'id'>) };
    const deadlineIso = a.acknowledgementDeadlineAt;
    const assignedAtMs = a.assignedAt ? new Date(a.assignedAt).getTime() : 0;
    const deadlineMs = deadlineIso
      ? new Date(deadlineIso).getTime()
      : assignedAtMs > 0
      ? assignedAtMs + 60_000
      : 0;
    if (!deadlineMs || deadlineMs > nowMs) continue;

    let shouldTryNextRider = false;
    let orderId = a.orderId;
    let excludeRiderIds: string[] = [];
    const attemptNum = Number(a.attemptNumber) || 1;

    try {
      const subsSnap = orderId
        ? await getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', orderId)))
        : null;
      const subIds = subsSnap ? subsSnap.docs.map((sd) => sd.id) : [];

      await runTransaction(db, async (tx) => {
        const aRef = doc(db, 'riderAssignments', a.id);
        const riderRef = doc(db, 'riders', a.riderId);
        const orderRef = doc(db, 'orders', orderId);
        const [aSnap, rSnap, oSnap, ...subSnaps] = await Promise.all([
          tx.get(aRef),
          tx.get(riderRef),
          tx.get(orderRef),
          ...subIds.map((sid) => tx.get(doc(db, 'subOrders', sid))),
        ]);
        if (!aSnap.exists()) return;
        const liveA = aSnap.data() as RiderAssignment;
        if (liveA.status !== 'ASSIGNED' && liveA.status !== 'PENDING_ACK') return;

        const activeSubs = subSnaps
          .filter((s) => s.exists())
          .map((s) => ({ id: s.id, ...(s.data() as any) }))
          .filter((s) => !['REJECTED', 'CANCELLED', 'FAILED'].includes(s.status));

        // Never auto-reassign once pickup verification has started!
        if (activeSubs.some((s) => Boolean(s.pickupOtpVerified) || s.status === 'PICKED_UP')) {
          return;
        }

        tx.update(aRef, {
          status: 'MISSED',
          missedReason: `Rider did not tap READY within 1 minute (attempt ${attemptNum})`,
          updatedAt: nowIso,
        });

        if (rSnap.exists()) {
          const rData = rSnap.data() as Rider;
          if (rData.currentAssignmentId === a.id || rData.currentOrderId === orderId) {
            tx.update(riderRef, {
              status: 'online',
              currentOrderId: null,
              currentAssignmentId: null,
              updatedAt: nowIso,
            });
          }
        }

        if (oSnap.exists()) {
          const order = oSnap.data() as Order;
          const prevExcluded = Array.isArray((order as any).excludedRiderIds)
            ? (order as any).excludedRiderIds
            : [];
          excludeRiderIds = Array.from(new Set([...prevExcluded, a.riderId]));

          const timeline = Array.isArray(order.timeline) ? [...order.timeline] : [];
          if (attemptNum < 2) {
            shouldTryNextRider = true;
            timeline.push({
              status: 'waiting_for_rider',
              stage: 'WAITING_FOR_RIDER',
              title: 'Rider 1 Timeout (1 min)',
              description: `${a.riderName || 'Rider'} did not tap READY in 1 minute — switching to Rider 2.`,
              actor: 'system',
              at: nowIso,
            });
            tx.update(orderRef, {
              status: 'waiting_for_rider',
              fulfillmentStage: 'WAITING_FOR_RIDER',
              riderId: null,
              riderName: null,
              riderPhone: null,
              riderDetails: null,
              excludedRiderIds: excludeRiderIds,
              timeline,
              updatedAt: nowIso,
            });
          } else {
            const msg = `Rider 1 and Rider 2 (${a.riderName || 'Rider'}) did not tap READY within 1 minute. Manual Admin rider assignment required.`;
            timeline.push({
              status: 'waiting_for_rider',
              stage: 'WAITING_FOR_RIDER',
              title: 'Escalated to Admin Rider Fallback',
              description: msg,
              actor: 'system',
              at: nowIso,
            });
            tx.update(orderRef, {
              status: 'waiting_for_rider',
              fulfillmentStage: 'WAITING_FOR_RIDER',
              fallbackCategory: 'RIDER_FALLBACK',
              failureReason: msg,
              riderId: null,
              riderName: null,
              riderPhone: null,
              riderDetails: null,
              excludedRiderIds: excludeRiderIds,
              timeline,
              updatedAt: nowIso,
            });
          }

          for (const s of activeSubs) {
            tx.update(doc(db, 'subOrders', s.id), {
              riderId: null,
              riderName: null,
              riderPhone: null,
              status: s.status === 'ASSIGNED_TO_RIDER' ? 'PACKED' : s.status,
              updatedAt: nowIso,
            });
          }
        }
      });

      if (shouldTryNextRider && orderId) {
        const nextRes = await assignRiderWithEligibilityTx({
          orderId,
          excludeRiderIds,
          attemptNumber: 2,
        }).catch(() => ({ assigned: false as const }));
        if (!nextRes.assigned) {
          // No second eligible rider online -> immediately land in Admin Rider Fallback
          await updateDoc(doc(db, 'orders', orderId), {
            status: 'waiting_for_rider',
            fulfillmentStage: 'WAITING_FOR_RIDER',
            fallbackCategory: 'RIDER_FALLBACK',
            failureReason: `Rider 1 timed out after 1 minute and no second eligible rider was available. Manual Admin assignment required.`,
            updatedAt: new Date().toISOString(),
          }).catch(() => {});
        }
      }
      processed++;
    } catch (e) {
      console.warn('Failed sweeping expired rider assignment:', a.id, e);
    }
  }

  return processed;
}

/**
 * Handles the Rider "I AM BUSY" action:
 * - Never cancels the customer order.
 * - Blocks release if any shop pickup has already been verified (escalates to Admin).
 * - Releases current assignment and auto-dispatches another eligible rider.
 */
export async function riderMarkBusyAndReassignTx(params: {
  riderId: string;
  assignmentId?: string;
  reason?: string;
}): Promise<{ reassigned: boolean; nextRiderName?: string }> {
  const nowIso = new Date().toISOString();
  let orderIdForDispatch = '';
  let previousExcluded: string[] = [params.riderId];

  const riderSnapInitial = await getDoc(doc(db, 'riders', params.riderId));
  const riderInitial = riderSnapInitial.exists() ? (riderSnapInitial.data() as Rider) : null;
  const targetOrderId = riderInitial?.currentOrderId || '';
  const targetAssignmentId = params.assignmentId || riderInitial?.currentAssignmentId || '';

  const subsSnap = targetOrderId
    ? await getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', targetOrderId)))
    : null;
  const subIds = subsSnap ? subsSnap.docs.map((d) => d.id) : [];

  await runTransaction(db, async (tx) => {
    const riderRef = doc(db, 'riders', params.riderId);
    const riderSnap = await tx.get(riderRef);
    if (!riderSnap.exists()) throw new Error('Rider profile not found.');

    if (!targetAssignmentId && !targetOrderId) {
      tx.update(riderRef, { status: 'offline', updatedAt: nowIso });
      return;
    }

    const aRef = targetAssignmentId ? doc(db, 'riderAssignments', targetAssignmentId) : null;
    const orderRef = targetOrderId ? doc(db, 'orders', targetOrderId) : null;
    const [aSnap, orderSnap, ...subSnaps] = await Promise.all([
      aRef ? tx.get(aRef) : Promise.resolve(null),
      orderRef ? tx.get(orderRef) : Promise.resolve(null),
      ...subIds.map((sid) => tx.get(doc(db, 'subOrders', sid))),
    ]);

    const assignment = aSnap && aSnap.exists() ? (aSnap.data() as RiderAssignment) : null;
    const order = orderSnap && orderSnap.exists() ? (orderSnap.data() as Order) : null;
    const activeSubs = subSnaps
      .filter((s) => s.exists())
      .map((s) => ({ id: s.id, ...(s.data() as any) }))
      .filter((s) => !['REJECTED', 'CANCELLED', 'FAILED'].includes(s.status));

    const collectionStarted =
      assignment?.status === 'PICKED_UP' ||
      order?.status === 'out_for_delivery' ||
      activeSubs.some((s) => Boolean(s.pickupOtpVerified) || s.status === 'PICKED_UP');

    if (collectionStarted) {
      if (aRef && aSnap?.exists()) {
        tx.update(aRef, {
          adminExceptionRequested: true,
          busyReason: params.reason || 'Rider requested reassignment after pickup started',
          updatedAt: nowIso,
        });
      }
      if (orderRef && orderSnap?.exists() && order) {
        const timeline = Array.isArray(order.timeline) ? [...order.timeline] : [];
        timeline.push({
          status: order.status,
          stage: order.fulfillmentStage || 'RIDER_ASSIGNED',
          title: 'Admin Handover Exception Needed',
          description: `${riderInitial?.name || 'Rider'} marked BUSY after collection started.`,
          actor: riderInitial?.name || 'Rider',
          at: nowIso,
        });
        tx.update(orderRef, { timeline, updatedAt: nowIso });
      }
      throw new Error(
        'Collection has already started for this order. Admin has been alerted to coordinate safe handover.'
      );
    }

    if (aRef && aSnap?.exists() && assignment && !['DELIVERED', 'CANCELLED'].includes(assignment.status)) {
      tx.update(aRef, {
        status: 'REASSIGNED_BUSY',
        busyReason: params.reason || 'Rider marked I AM BUSY before pickup',
        reassignedAt: nowIso,
        updatedAt: nowIso,
      });
    }

    tx.update(riderRef, {
      status: 'offline',
      currentOrderId: null,
      currentAssignmentId: null,
      updatedAt: nowIso,
    });

    if (orderRef && orderSnap?.exists() && order) {
      orderIdForDispatch = order.id;
      previousExcluded = Array.from(new Set([...(order.excludedShopIds ? [] : []), ...((order as any).excludedRiderIds || []), params.riderId]));
      const timeline = Array.isArray(order.timeline) ? [...order.timeline] : [];
      timeline.push({
        status: 'waiting_for_rider',
        stage: 'WAITING_FOR_RIDER',
        title: 'Reassigning Delivery Rider',
        description: `${riderInitial?.name || 'Rider'} marked Busy before pickup — finding next eligible rider.`,
        actor: 'System',
        at: nowIso,
      });
      tx.update(orderRef, {
        status: 'waiting_for_rider',
        fulfillmentStage: 'WAITING_FOR_RIDER',
        riderId: null,
        riderName: null,
        riderPhone: null,
        riderDetails: null,
        excludedRiderIds: previousExcluded,
        timeline,
        updatedAt: nowIso,
      });

      for (const s of activeSubs) {
        tx.update(doc(db, 'subOrders', s.id), {
          riderId: null,
          riderName: null,
          riderPhone: null,
          status: s.status === 'ASSIGNED_TO_RIDER' ? 'PACKED' : s.status,
          updatedAt: nowIso,
        });
      }
    }
  });

  if (orderIdForDispatch) {
    const nextRes = await assignRiderWithEligibilityTx({
      orderId: orderIdForDispatch,
      excludeRiderIds: previousExcluded,
      attemptNumber: 2,
    }).catch(() => ({ assigned: false as const }));
    return {
      reassigned: Boolean(nextRes.assigned),
      nextRiderName: 'riderName' in nextRes ? nextRes.riderName : undefined,
    };
  }
  return { reassigned: false };
}

/**
 * Transitions a rider assignment through READY -> ARRIVED_AT_SHOP -> PICKED_UP -> DELIVERED / FAILED
 * and records immutable financial & cash ledgers on DELIVERED.
 */
export async function transitionRiderAssignmentTx(params: {
  assignmentId: string;
  nextStatus: Extract<RiderAssignmentStatus, 'READY' | 'ARRIVED_AT_SHOP' | 'PICKED_UP' | 'DELIVERED' | 'FAILED'>;
  deliveryOtp?: string;
  deliveryNote?: string;
  failedReason?: string;
  proofPhotoUrl?: string;
}): Promise<void> {
  const config = await getRiderOpsConfig();
  const nowIso = new Date().toISOString();
  const today = todayDateString();

  const subsSnap = await getDocs(
    query(
      collection(db, 'subOrders'),
      where('parentOrderId', '==', (await getDoc(doc(db, 'riderAssignments', params.assignmentId))).data()?.orderId || '')
    )
  );
  const subIds = subsSnap.docs.map((d) => d.id);

  await runTransaction(db, async (tx) => {
    const aRef = doc(db, 'riderAssignments', params.assignmentId);
    const aSnap = await tx.get(aRef);
    if (!aSnap.exists()) throw new Error('Assignment not found.');
    const assignment = { id: aSnap.id, ...(aSnap.data() as Omit<RiderAssignment, 'id'>) };

    const riderRef = doc(db, 'riders', assignment.riderId);
    const orderRef = doc(db, 'orders', assignment.orderId);
    const otpRef = doc(db, 'orderOtps', assignment.orderId);
    const ledgerId =
      assignment.riderType === 'FULL_TIME'
        ? assignment.isOvertime
          ? `OT_${assignment.orderId}_${assignment.riderId}`
          : `FT_${assignment.orderId}_${assignment.riderId}`
        : `PT_${assignment.orderId}_${assignment.riderId}`;
    const ledgerRef = doc(db, 'riderFinancialLedger', ledgerId);
    const cashId = `COD_${assignment.orderId}`;
    const cashRef = doc(db, 'riderCashLedger', cashId);

    // Execute ALL reads before any writes (Firestore transaction requirement)
    const [riderSnap, orderSnap, otpSnap, existingLedger, existingCash, ...subSnaps] =
      await Promise.all([
        tx.get(riderRef),
        tx.get(orderRef),
        tx.get(otpRef),
        tx.get(ledgerRef),
        tx.get(cashRef),
        ...subIds.map((sid) => tx.get(doc(db, 'subOrders', sid))),
      ]);

    if (!riderSnap.exists() || !orderSnap.exists()) throw new Error('Order or rider missing.');
    const rider = { id: riderSnap.id, ...(riderSnap.data() as Omit<Rider, 'id'>) };
    const order = orderSnap.data() as Order;

    const activeSubPairs = subSnaps
      .filter((s) => s.exists())
      .map((s) => ({ id: s.id, data: s.data() as any }))
      .filter((s) => !['REJECTED', 'CANCELLED', 'FAILED'].includes(s.data.status));

    const uniqueShopIds = Array.from(new Set(activeSubPairs.map((s) => s.data.shopId).filter(Boolean))) as string[];
    const shopLedgersAndDocs =
      params.nextStatus === 'DELIVERED'
        ? await Promise.all([
            Promise.all(uniqueShopIds.map((shId) => tx.get(doc(db, 'shops', shId)))),
            Promise.all(activeSubPairs.map((s) => tx.get(doc(db, 'shopLedger', `LED-${s.id}`)))),
          ])
        : [[], []];

    if (params.nextStatus === 'PICKED_UP') {
      const unverified = activeSubPairs.find((s) => !s.data.pickupOtpVerified);
      if (unverified) {
        throw new Error(
          `Shop "${unverified.data.shopName}" has not verified your 6-digit Pickup OTP yet.`
        );
      }
    }

    if (params.nextStatus === 'DELIVERED') {
      const otpDoc = otpSnap.exists() ? (otpSnap.data() as any) : null;
      if (otpDoc && !otpDoc.verified) {
        const entered = String(params.deliveryOtp || '').trim();
        if (!entered) {
          throw new Error('Ask the customer for their Delivery OTP before marking delivered.');
        }
        if (String(otpDoc.otp || '').trim() !== entered) {
          throw new Error('Incorrect Customer Delivery OTP. Please check with the customer.');
        }
        tx.update(otpRef, { verified: true, verifiedAt: nowIso, updatedAt: nowIso });
      }
    }

    const patch: Partial<RiderAssignment> = {
      status: params.nextStatus,
      updatedAt: nowIso,
      ...(params.deliveryNote ? { deliveryNote: params.deliveryNote } : {}),
      ...(params.proofPhotoUrl ? { proofPhotoUrl: params.proofPhotoUrl } : {}),
      ...(params.deliveryOtp ? { deliveryOtp: params.deliveryOtp } : {}),
    };

    if (params.nextStatus === 'READY') patch.acknowledgedAt = nowIso;
    if (params.nextStatus === 'ARRIVED_AT_SHOP') patch.arrivedAtShopAt = nowIso;
    if (params.nextStatus === 'PICKED_UP') patch.pickedUpAt = nowIso;
    if (params.nextStatus === 'DELIVERED') patch.deliveredAt = nowIso;
    if (params.nextStatus === 'FAILED') {
      patch.failedAt = nowIso;
      patch.failedReason = params.failedReason || 'Customer unreachable';
    }
    tx.update(aRef, patch);

    if (params.nextStatus === 'PICKED_UP') {
      tx.update(orderRef, { status: 'out_for_delivery', fulfillmentStage: 'ON_THE_WAY', updatedAt: nowIso });
      for (const s of activeSubPairs) {
        tx.update(doc(db, 'subOrders', s.id), { status: 'PICKED_UP', pickedUpAt: nowIso, updatedAt: nowIso });
      }
    }

    if (params.nextStatus === 'FAILED') {
      tx.update(orderRef, {
        status: 'failed',
        failureReason: params.failedReason || 'Delivery failed',
        updatedAt: nowIso,
      });
      tx.update(riderRef, {
        status: 'online',
        currentOrderId: null,
        currentAssignmentId: null,
        updatedAt: nowIso,
      });
    }

    if (params.nextStatus === 'DELIVERED') {
      const isFt = (rider.riderType || 'PART_TIME') === 'FULL_TIME';
      const ftTarget = toSafeNumber(rider.dailyDeliveryTarget, 12);
      const completedBefore = toSafeNumber(rider.todayDeliveries, 0);
      const payoutEligible = !isFt || assignment.isOvertime || completedBefore >= ftTarget;
      const payoutAmt = payoutEligible
        ? toSafeNumber(assignment.riderEstimatedEarning, 0) > 0
          ? toSafeNumber(assignment.riderEstimatedEarning, 0)
          : calculateAlgorithmicRiderPayout({
              rider,
              distanceKm: toSafeNumber(assignment.distanceKm, 1.5),
              pickupCount: activeSubPairs.length || 1,
              todayOrderCount: 30,
              activeOrdersCount: 1,
              onlineRidersCount: 1,
              isOvertime: Boolean(assignment.isOvertime),
              isNightShift: Boolean(assignment.isNightShift) || isNightShiftTime(new Date(), config),
              config,
            }).riderAmount
        : 0;

      if (!existingLedger.exists() && payoutAmt > 0) {
        const entry: RiderFinancialLedgerEntry = {
          id: ledgerId,
          riderId: rider.id,
          riderName: rider.name,
          riderType: rider.riderType || 'PART_TIME',
          orderId: assignment.orderId,
          orderNumber: assignment.orderNumber,
          assignmentId: assignment.id,
          entryType:
            isFt ? 'FULL_TIME_OVERTIME_SHARE' : 'PART_TIME_DELIVERY_SHARE',
          grossDeliveryCharge: 0,
          riderSharePct: 0,
          goziSharePct: 0,
          riderAmount: payoutAmt,
          goziAmount: 0,
          note: `${assignment.isNightShift ? 'Night Shift ' : ''}${assignment.distanceKm ?? 1.5} km order payout`,
          date: today,
          createdAt: nowIso,
        };
        tx.set(ledgerRef, entry);
      }

      let codIncrement = 0;
      if (String(order.paymentMethod || '').toLowerCase() === 'cod' && assignment.codAmountToCollect > 0) {
        if (!existingCash.exists()) {
          codIncrement = assignment.codAmountToCollect;
          const cashEntry: RiderCashLedgerEntry = {
            id: cashId,
            riderId: rider.id,
            riderName: rider.name,
            orderId: assignment.orderId,
            orderNumber: assignment.orderNumber,
            type: 'COD_COLLECTED',
            amount: codIncrement,
            status: 'CONFIRMED',
            date: today,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          tx.set(cashRef, cashEntry);
        }
      }

      tx.update(orderRef, {
        status: 'delivered',
        fulfillmentStage: 'DELIVERED',
        paymentStatus: 'paid',
        deliveryOtpVerified: true,
        deliveryOtpVerifiedAt: nowIso,
        deliveredAt: nowIso,
        deliveredDate: today,
        updatedAt: nowIso,
      });

      const [shopSnaps, shopLedgerSnaps] = shopLedgersAndDocs;
      const shopTotalsAcc = new Map<string, { gross: number; fee: number; net: number; orders: number }>();

      activeSubPairs.forEach((s, idx) => {
        tx.update(doc(db, 'subOrders', s.id), {
          status: 'DELIVERED',
          deliveredAt: nowIso,
          deliveredDate: today,
          updatedAt: nowIso,
        });
        const ledSnap = shopLedgerSnaps[idx];
        if (ledSnap && !ledSnap.exists()) {
          const grossSales = toSafeNumber(s.data.subtotal, 0);
          const commission = toSafeNumber(s.data.platformFee, 0);
          const netEarnings = toSafeNumber(s.data.shopEarnings, Math.max(0, grossSales - commission));
          tx.set(doc(db, 'shopLedger', `LED-${s.id}`), {
            id: `LED-${s.id}`,
            shopId: s.data.shopId,
            subOrderId: s.id,
            subOrderNumber: s.data.subOrderNumber,
            parentOrderId: assignment.orderId,
            parentOrderNumber: assignment.orderNumber,
            type: 'ORDER_DELIVERED',
            grossSales,
            commissionDeducted: commission,
            refundAdjustment: 0,
            netEarnings,
            itemsSummary: (s.data.items || []).map((i: any) => ({
              productId: i.productId,
              name: i.name,
              qty: i.qty,
              revenue: toSafeNumber(i.subtotal, toSafeNumber(i.unitPrice, 0) * toSafeNumber(i.qty, 1)),
            })),
            deliveredDate: today,
            createdAt: nowIso,
          });
          const curAcc = shopTotalsAcc.get(s.data.shopId) || { gross: 0, fee: 0, net: 0, orders: 0 };
          shopTotalsAcc.set(s.data.shopId, {
            gross: curAcc.gross + grossSales,
            fee: curAcc.fee + commission,
            net: curAcc.net + netEarnings,
            orders: curAcc.orders + 1,
          });
        }
      });

      shopSnaps.forEach((shSnap) => {
        if (!shSnap.exists()) return;
        const acc = shopTotalsAcc.get(shSnap.id);
        if (!acc) return;
        const sh = shSnap.data() as any;
        tx.update(doc(db, 'shops', shSnap.id), {
          grossSales: toSafeNumber(sh.grossSales, 0) + acc.gross,
          completedOrders: toSafeNumber(sh.completedOrders, 0) + acc.orders,
          platformFeesOwed: toSafeNumber(sh.platformFeesOwed, 0) + acc.fee,
          pendingPayout: toSafeNumber(sh.pendingPayout, 0) + acc.net,
          updatedAt: nowIso,
        });
      });

      const goalNext = computeNextRiderGoalUpdate(rider, true);
      const baseTodayEarnings = goalNext.todayEarningsBaseReset ? 0 : toSafeNumber(rider.todayEarnings, 0);
      tx.update(riderRef, {
        status: 'online',
        currentOrderId: null,
        currentAssignmentId: null,
        lastDeliveryCompletedAt: nowIso,
        todayDeliveries: goalNext.todayDeliveries,
        goalDate: goalNext.goalDate,
        goalWindowClosedDate: goalNext.goalWindowClosedDate,
        goalHistory: goalNext.goalHistory,
        totalDeliveries: (rider.totalDeliveries || 0) + 1,
        todayEarnings: baseTodayEarnings + payoutAmt,
        totalEarnings: (rider.totalEarnings || 0) + payoutAmt,
        unpaidBalance: (rider.unpaidBalance || 0) + payoutAmt,
        cashToDeposit: (rider.cashToDeposit || 0) + codIncrement,
        updatedAt: nowIso,
      });
    }
  });

  // Push immediate customer status alert on PICKED_UP / DELIVERED
  if (params.nextStatus === 'PICKED_UP' || params.nextStatus === 'DELIVERED') {
    try {
      const aSnap = await getDoc(doc(db, 'riderAssignments', params.assignmentId));
      const a = aSnap.data() as RiderAssignment | undefined;
      if (a?.orderId) {
        const ordSnap = await getDoc(doc(db, 'orders', a.orderId));
        const ord = ordSnap.data() as Order | undefined;
        if (ord?.userId) {
          void dispatchCustomerOrderEvent({
            eventId: `CUST_${params.nextStatus}_${ord.id}_${ord.userId}`,
            orderId: ord.id,
            orderNumber: ord.orderNumber,
            customerUserId: ord.userId,
            type: params.nextStatus,
            title:
              params.nextStatus === 'PICKED_UP'
                ? `Out for Delivery: #${ord.orderNumber}`
                : `Delivered: #${ord.orderNumber}`,
            body:
              params.nextStatus === 'PICKED_UP'
                ? `${a.riderName} picked up your order and is heading to your doorstep.`
                : 'Your Gozi order has been delivered! Enjoy fresh groceries.',
            data: { orderId: ord.id, status: params.nextStatus },
          });
        }
      }
    } catch {
      // Non-critical customer push notification
    }
  }
}

export async function declareCashDeposit(params: {
  riderId: string;
  riderName: string;
  amount: number;
  method: 'CASH_HUB' | 'ESEWA' | 'KHALTI' | 'BANK';
  reference?: string;
  note?: string;
}): Promise<void> {
  if (params.amount <= 0) throw new Error('Deposit amount must be greater than zero.');
  const nowIso = new Date().toISOString();
  const id = `DEP_${Date.now()}_${params.riderId}`;
  const entry: RiderCashLedgerEntry = {
    id,
    riderId: params.riderId,
    riderName: params.riderName,
    type: 'DEPOSIT_DECLARED',
    amount: Math.round(params.amount),
    method: params.method,
    reference: params.reference || '',
    note: params.note || '',
    status: 'PENDING_VERIFICATION',
    date: todayDateString(),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await setDoc(doc(db, 'riderCashLedger', id), entry);
}

export async function verifyCashDepositTx(params: {
  entryId: string;
  approved: boolean;
  actorEmail: string;
  rejectionReason?: string;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  await runTransaction(db, async (tx) => {
    const entryRef = doc(db, 'riderCashLedger', params.entryId);
    const entrySnap = await tx.get(entryRef);
    if (!entrySnap.exists()) throw new Error('Deposit entry not found.');
    const entry = entrySnap.data() as RiderCashLedgerEntry;
    if (entry.status !== 'PENDING_VERIFICATION') {
      throw new Error('Deposit entry has already been processed.');
    }

    if (!params.approved) {
      tx.update(entryRef, {
        status: 'REJECTED',
        rejectionReason: params.rejectionReason || 'Rejected by admin',
        verifiedBy: params.actorEmail,
        verifiedAt: nowIso,
        updatedAt: nowIso,
      });
      return;
    }

    const riderRef = doc(db, 'riders', entry.riderId);
    const riderSnap = await tx.get(riderRef);
    if (riderSnap.exists()) {
      const r = riderSnap.data() as Rider;
      tx.update(riderRef, {
        cashToDeposit: Math.max(0, (r.cashToDeposit || 0) - entry.amount),
        updatedAt: nowIso,
      });
    }

    tx.update(entryRef, {
      status: 'VERIFIED',
      verifiedBy: params.actorEmail,
      verifiedAt: nowIso,
      updatedAt: nowIso,
    });
  });
}

export async function disputeRiderPenalty(params: {
  penaltyId: string;
  disputeReason: string;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  await updateDoc(doc(db, 'riderPenalties', params.penaltyId), {
    status: 'DISPUTED',
    disputeReason: params.disputeReason.trim(),
    disputedAt: nowIso,
    updatedAt: nowIso,
  });
}

export async function reviewRiderPenaltyTx(params: {
  penaltyId: string;
  waive: boolean;
  actorEmail: string;
  reviewNote?: string;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  await runTransaction(db, async (tx) => {
    const pRef = doc(db, 'riderPenalties', params.penaltyId);
    const pSnap = await tx.get(pRef);
    if (!pSnap.exists()) throw new Error('Penalty not found.');
    const p = pSnap.data() as RiderPenalty;
    if (p.status === 'WAIVED') return;

    if (params.waive) {
      const rRef = doc(db, 'riders', p.riderId);
      const rSnap = await tx.get(rRef);
      if (rSnap.exists()) {
        const r = rSnap.data() as Rider;
        tx.update(rRef, {
          penaltiesTotal: Math.max(0, (r.penaltiesTotal || 0) - p.amount),
          updatedAt: nowIso,
        });
      }
    }

    tx.update(pRef, {
      status: params.waive ? 'WAIVED' : 'UPHELD',
      reviewedBy: params.actorEmail,
      reviewedAt: nowIso,
      reviewNote: params.reviewNote || '',
      updatedAt: nowIso,
    });
  });
}

function findNearestRiderForPoint(
  lat: number,
  lng: number,
  onlineRiders: Rider[]
): { nearestRiderId?: string; nearestRiderName?: string; nearestRiderDistanceKm?: number } {
  let best: Rider | null = null;
  let bestDist = Infinity;
  for (const r of onlineRiders) {
    if (typeof r.lat !== 'number' || typeof r.lng !== 'number') continue;
    const d = calculateDistanceKm(lat, lng, r.lat, r.lng);
    if (d < bestDist) {
      bestDist = d;
      best = r;
    }
  }
  if (!best) return {};
  return {
    nearestRiderId: best.id,
    nearestRiderName: best.name,
    nearestRiderDistanceKm: Number(bestDist.toFixed(2)),
  };
}

/**
 * Clusters real order coordinates into demand hotspots, preserves admin-created
 * custom hotspots, and attaches the nearest active online rider to each hotspot.
 */
export async function refreshRiderHotspots(): Promise<RiderHotspot[]> {
  const [ordersSnap, ridersSnap, existingHotspotsSnap] = await Promise.all([
    getDocs(query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(120))),
    getDocs(collection(db, 'riders')),
    getDocs(collection(db, 'riderHotspots')),
  ]);

  const onlineRiders = ridersSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Rider, 'id'>) }))
    .filter((r) => r.isActive && (r.status === 'online' || r.status === 'busy'));

  // Remove old auto-generated hotspots; keep admin custom hotspots
  const customHotspots: RiderHotspot[] = [];
  for (const d of existingHotspotsSnap.docs) {
    const h = { id: d.id, ...(d.data() as Omit<RiderHotspot, 'id'>) };
    if (h.isCustom) {
      customHotspots.push(h);
    } else {
      await deleteDoc(doc(db, 'riderHotspots', d.id)).catch(() => {});
    }
  }

  // Greedy 1.0km radius clustering over real order coordinates
  const clusters: Array<{ latSum: number; lngSum: number; lat: number; lng: number; count: number; label: string }> = [];
  for (const d of ordersSnap.docs) {
    const o = d.data() as Order;
    const lat = o.deliveryAddress?.lat;
    const lng = o.deliveryAddress?.lng;
    if (typeof lat !== 'number' || typeof lng !== 'number' || (lat === 0 && lng === 0)) continue;

    let matched = clusters.find((c) => calculateDistanceKm(lat, lng, c.lat, c.lng) <= 1.0);
    if (!matched) {
      clusters.push({
        latSum: lat,
        lngSum: lng,
        lat,
        lng,
        count: 1,
        label: o.deliveryAddress?.landmark || o.deliveryAddress?.fullAddress?.split(',')[0] || 'Order Cluster',
      });
    } else {
      matched.count += 1;
      matched.latSum += lat;
      matched.lngSum += lng;
      matched.lat = matched.latSum / matched.count;
      matched.lng = matched.lngSum / matched.count;
    }
  }

  const nowIso = new Date().toISOString();
  const autoHotspots: RiderHotspot[] = clusters
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map((c, idx) => {
      const demandLevel: RiderHotspot['demandLevel'] =
        c.count >= 15 ? 'SURGE' : c.count >= 8 ? 'HIGH' : c.count >= 3 ? 'MEDIUM' : 'LOW';
      const nearest = findNearestRiderForPoint(c.lat, c.lng, onlineRiders);
      return {
        id: `hs_auto_${idx + 1}`,
        zone: c.label,
        label: `${c.count} real orders clustered here`,
        lat: Number(c.lat.toFixed(6)),
        lng: Number(c.lng.toFixed(6)),
        orderCount: c.count,
        demandLevel,
        radiusMeters: 700,
        isCustom: false,
        ...nearest,
        updatedAt: nowIso,
      };
    });

  // Update order counts & nearest riders for custom hotspots too
  const updatedCustom: RiderHotspot[] = customHotspots.map((ch) => {
    let count = 0;
    for (const d of ordersSnap.docs) {
      const o = d.data() as Order;
      const lat = o.deliveryAddress?.lat;
      const lng = o.deliveryAddress?.lng;
      if (typeof lat === 'number' && typeof lng === 'number') {
        if (calculateDistanceKm(lat, lng, ch.lat, ch.lng) <= (ch.radiusMeters || 700) / 1000) {
          count += 1;
        }
      }
    }
    const nearest = findNearestRiderForPoint(ch.lat, ch.lng, onlineRiders);
    return {
      ...ch,
      orderCount: count,
      ...nearest,
      updatedAt: nowIso,
    };
  });

  const all = [...updatedCustom, ...autoHotspots];
  await Promise.all(all.map((h) => setDoc(doc(db, 'riderHotspots', h.id), h)));
  return all;
}

export async function upsertCustomHotspot(params: {
  id?: string;
  zone: string;
  label: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  demandLevel: RiderHotspot['demandLevel'];
}): Promise<void> {
  const ridersSnap = await getDocs(collection(db, 'riders'));
  const onlineRiders = ridersSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Rider, 'id'>) }))
    .filter((r) => r.isActive && (r.status === 'online' || r.status === 'busy'));

  const nearest = findNearestRiderForPoint(params.lat, params.lng, onlineRiders);
  const id = params.id || `hs_custom_${Date.now()}`;
  const hotspot: RiderHotspot = {
    id,
    zone: params.zone.trim(),
    label: params.label.trim() || params.zone.trim(),
    lat: Number(params.lat),
    lng: Number(params.lng),
    orderCount: 0,
    demandLevel: params.demandLevel,
    radiusMeters: Number(params.radiusMeters) || 700,
    isCustom: true,
    ...nearest,
    updatedAt: new Date().toISOString(),
  };
  await setDoc(doc(db, 'riderHotspots', id), hotspot);
}

export async function deleteRiderHotspot(id: string): Promise<void> {
  await deleteDoc(doc(db, 'riderHotspots', id));
}


/**
 * Verifies a shop's independent pickup OTP when the rider arrives for handover.
 * Shop A's OTP cannot verify Shop B's subOrder.
 */
export async function verifyShopPickupOtpTx(params: {
  subOrderId: string;
  enteredOtp: string;
  actorUid: string;
}): Promise<void> {
  const cleanOtp = params.enteredOtp.trim();
  if (!cleanOtp) throw new Error('Enter the 4-digit Pickup OTP shown by the rider.');
  const nowIso = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', params.subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found.');
    const sub = subSnap.data() as any;

    if (sub.pickupOtpVerified) return;
    const expectedOtp = String(sub.pickupOtp || '').trim();
    if (expectedOtp && expectedOtp !== cleanOtp) {
      const attempts = toSafeNumber(sub.pickupOtpAttempts, 0) + 1;
      tx.update(subRef, { pickupOtpAttempts: attempts, updatedAt: nowIso });
      throw new Error('Incorrect Pickup OTP. Please check with the rider.');
    }

    tx.update(subRef, {
      pickupOtpVerified: true,
      pickupOtpVerifiedAt: nowIso,
      status: 'PICKED_UP',
      pickedUpAt: nowIso,
      handoverAt: nowIso,
      updatedAt: nowIso,
    });
  });
}

/**
 * Verifies the Customer Delivery OTP before finalizing delivery and rider payout.
 */
export async function verifyCustomerDeliveryOtpTx(params: {
  assignmentId: string;
  enteredOtp: string;
}): Promise<void> {
  const cleanOtp = params.enteredOtp.trim();
  if (!cleanOtp) throw new Error('Ask the customer for their 4-digit Delivery OTP.');
  const nowIso = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const aRef = doc(db, 'riderAssignments', params.assignmentId);
    const aSnap = await tx.get(aRef);
    if (!aSnap.exists()) throw new Error('Assignment not found.');
    const assignment = aSnap.data() as RiderAssignment;

    const otpRef = doc(db, 'orderOtps', assignment.orderId);
    const otpSnap = await tx.get(otpRef);
    if (otpSnap.exists()) {
      const otpDoc = otpSnap.data() as any;
      if (otpDoc.verified) return;
      if (toSafeNumber(otpDoc.attempts, 0) >= 5) {
        throw new Error('Too many wrong OTP attempts. Ask Admin to verify.');
      }
      if (String(otpDoc.otp || '').trim() !== cleanOtp) {
        tx.update(otpRef, { attempts: toSafeNumber(otpDoc.attempts, 0) + 1, updatedAt: nowIso });
        throw new Error('Incorrect Customer Delivery OTP.');
      }
      tx.update(otpRef, { verified: true, verifiedAt: nowIso, updatedAt: nowIso });
    }
  });
}

/**
 * Exports a JSON snapshot of critical Gozi collections for Backup & Disaster Recovery.
 */
export async function exportSystemBackupSnapshot(actorEmail: string): Promise<{
  createdAt: string;
  counts: Record<string, number>;
  data: Record<string, any[]>;
}> {
  const collectionsToBackup = [
    'orders',
    'subOrders',
    'shops',
    'riders',
    'riderAssignments',
    'riderFinancialLedger',
    'riderCashLedger',
    'riderHotspots',
    'settings',
  ];

  const snaps = await Promise.all(collectionsToBackup.map((c) => getDocs(collection(db, c))));
  const data: Record<string, any[]> = {};
  const counts: Record<string, number> = {};

  collectionsToBackup.forEach((name, idx) => {
    const docs = snaps[idx].docs.map((d) => ({ id: d.id, ...d.data() }));
    data[name] = docs;
    counts[name] = docs.length;
  });

  const nowIso = new Date().toISOString();
  const backupId = `BKP_${Date.now()}`;
  await setDoc(doc(db, 'systemBackups', backupId), {
    id: backupId,
    actorEmail,
    counts,
    createdAt: nowIso,
  });

  return { createdAt: nowIso, counts, data };
}
