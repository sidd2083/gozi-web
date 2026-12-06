import {
  collection,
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
  defaultFullTimeSalary: 22000,
  defaultShiftStartTime: '09:00',
  defaultShiftEndTime: '18:00',
  defaultBreakMinutes: 45,
  defaultWorkingDays: [0, 1, 2, 3, 4, 5],
  overtimeRiderPct: 80,
  partTimeRiderPct: 90,
  assignmentAckTimeoutSeconds: 120,
  missedAssignmentPenaltyRs: 50,
  slotCancellationWindowMinutes: 60,
  zones: ['Hetauda Central', 'Hetauda Main Road', 'Chaughada', 'Hatiya', 'Basamadi', 'TCN Road'],
};

export function todayDateString(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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

/**
 * Pure calculation helper for rider earning on a delivered order.
 */
export function calculateRiderDeliveryShare(params: {
  rider: Pick<Rider, 'riderType' | 'overtimeRiderPct' | 'partTimeRiderPct'>;
  deliveryCharge: number;
  isOvertime: boolean;
  config: RiderOpsConfig;
}): { riderAmount: number; goziAmount: number; riderSharePct: number; goziSharePct: number } {
  const charge = Math.max(0, toSafeNumber(params.deliveryCharge, 0));
  const riderType = params.rider.riderType || 'PART_TIME';

  if (riderType === 'FULL_TIME') {
    if (!params.isOvertime) {
      // Full-time riders earn fixed monthly salary during normal shift; no per-order commission or deduction
      return { riderAmount: 0, goziAmount: charge, riderSharePct: 0, goziSharePct: 100 };
    }
    const pct = Math.min(100, Math.max(0, params.rider.overtimeRiderPct ?? params.config.overtimeRiderPct));
    const riderAmount = Math.round((charge * pct) / 100);
    return { riderAmount, goziAmount: Math.max(0, charge - riderAmount), riderSharePct: pct, goziSharePct: 100 - pct };
  }

  const pct = Math.min(100, Math.max(0, params.rider.partTimeRiderPct ?? params.config.partTimeRiderPct));
  const riderAmount = Math.round((charge * pct) / 100);
  return { riderAmount, goziAmount: Math.max(0, charge - riderAmount), riderSharePct: pct, goziSharePct: 100 - pct };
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
  now?: Date;
}): { eligible: boolean; isOvertime: boolean; reason?: string } {
  const now = params.now || new Date();
  const { rider } = params;

  if (!rider.isActive) return { eligible: false, isOvertime: false, reason: 'Account suspended' };
  if (rider.status !== 'online') return { eligible: false, isOvertime: false, reason: `Status is ${rider.status}` };
  if (rider.currentOrderId) return { eligible: false, isOvertime: false, reason: 'Already on active delivery' };

  const nowMins = currentTimeMinutes(now);
  const riderType = rider.riderType || 'PART_TIME';

  if (riderType === 'FULL_TIME') {
    const workingDays = rider.workingDays || params.config.defaultWorkingDays;
    const isWorkingDay = workingDays.includes(now.getDay());
    const start = rider.shiftStartTime || params.config.defaultShiftStartTime;
    const end = rider.shiftEndTime || params.config.defaultShiftEndTime;

    if (isWorkingDay && isTimeWithinRange(nowMins, start, end)) {
      return { eligible: true, isOvertime: false };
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
  const bookingId = `${params.slotId}_${params.riderId}`;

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
  await updateDoc(doc(db, 'riderOvertimeRequests', params.requestId), {
    status: params.status,
    ...(params.approvedStartTime ? { approvedStartTime: params.approvedStartTime } : {}),
    ...(params.approvedEndTime ? { approvedEndTime: params.approvedEndTime } : {}),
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

  const [ridersSnap, bookingsSnap, otSnap, subsSnap] = await Promise.all([
    getDocs(collection(db, 'riders')),
    getDocs(query(collection(db, 'riderSlotBookings'), where('date', '==', today))),
    getDocs(query(collection(db, 'riderOvertimeRequests'), where('date', '==', today))),
    getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', params.orderId))),
  ]);

  const bookings = bookingsSnap.docs.map((d) => d.data() as RiderSlotBooking);
  const overtime = otSnap.docs.map((d) => d.data() as RiderOvertimeRequest);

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
  const ackDeadline = new Date(now.getTime() + config.assignmentAckTimeoutSeconds * 1000).toISOString();

  return runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', params.orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) return { assigned: false };
    const order = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) };

    if (order.riderId || order.status === 'delivered' || order.status === 'cancelled') {
      return { assigned: false };
    }

    const freshSnaps = await Promise.all(candidates.map((c) => tx.get(doc(db, 'riders', c.rider.id))));
    const anchorLat = toSafeNumber(order.pickupStops?.[0]?.lat ?? order.deliveryAddress?.lat, 27.4287);
    const anchorLng = toSafeNumber(order.pickupStops?.[0]?.lng ?? order.deliveryAddress?.lng, 85.0331);

    const valid = freshSnaps
      .map((s, idx) => ({ snap: s, isOvertime: candidates[idx].check.isOvertime }))
      .filter((x) => x.snap.exists())
      .map((x) => ({
        rider: { id: x.snap.id, ...(x.snap.data() as Omit<Rider, 'id'>) },
        isOvertime: x.isOvertime,
      }))
      .filter((x) => x.rider.isActive && x.rider.status === 'online' && !x.rider.currentOrderId)
      .sort((a, b) => {
        const dA = calculateDistanceKm(anchorLat, anchorLng, a.rider.lat ?? 27.4212, a.rider.lng ?? 85.0427);
        const dB = calculateDistanceKm(anchorLat, anchorLng, b.rider.lat ?? 27.4212, b.rider.lng ?? 85.0427);
        return dA - dB;
      });

    if (valid.length === 0) {
      tx.update(orderRef, { status: 'queued_for_rider', updatedAt: nowIso });
      return { assigned: false };
    }

    const chosen = valid[0];
    const assignmentRef = doc(collection(db, 'riderAssignments'));
    const deliveryCharge = toSafeNumber((order as any).deliveryFee ?? (order as any).pricing?.deliveryFee ?? (order as any).totals?.deliveryFee, 0);
    const orderTotal = toSafeNumber((order as any).total ?? (order as any).pricing?.total ?? (order as any).totals?.total, 0);
    const isCod = String(order.paymentMethod || '').toLowerCase() === 'cod';
    const share = calculateRiderDeliveryShare({
      rider: chosen.rider,
      deliveryCharge,
      isOvertime: chosen.isOvertime,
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
      zone: chosen.rider.zone || 'Hetauda Central',
      shopNames: (order.pickupStops || []).map((p) => p.shopName),
      pickupStops: order.pickupStops || [],
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      customerAddress: order.deliveryAddress?.fullAddress || 'Hetauda',
      dropoffLat: toSafeNumber(order.deliveryAddress?.lat, 27.4287),
      dropoffLng: toSafeNumber(order.deliveryAddress?.lng, 85.0331),
      deliveryCharge,
      riderEstimatedEarning: share.riderAmount,
      paymentMethod: isCod ? 'cod' : 'online',
      codAmountToCollect: isCod ? orderTotal : 0,
      status: 'PENDING_ACK',
      attemptNumber: params.attemptNumber || 1,
      assignedAt: nowIso,
      acknowledgementDeadlineAt: ackDeadline,
      isOvertime: chosen.isOvertime,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    tx.set(assignmentRef, assignment);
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
      title: 'Delivery Rider Assigned',
      description: `${chosen.rider.name} (${chosen.rider.phone}) assigned — awaiting confirmation.`,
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
        riderId: chosen.rider.id,
        riderName: chosen.rider.name,
        riderPhone: chosen.rider.phone,
        updatedAt: nowIso,
      });
    }

    return { assigned: true, assignmentId: assignment.id, riderName: chosen.rider.name };
  });
}

/**
 * Sweeps expired PENDING_ACK assignments (> 2 mins), records missed penalty,
 * frees rider, and attempts reassignment to next eligible rider.
 */
export async function sweepExpiredRiderAssignments(): Promise<number> {
  const config = await getRiderOpsConfig();
  const nowIso = new Date().toISOString();
  const pendingSnap = await getDocs(
    query(collection(db, 'riderAssignments'), where('status', '==', 'PENDING_ACK'))
  );

  let processed = 0;
  for (const d of pendingSnap.docs) {
    const a = { id: d.id, ...(d.data() as Omit<RiderAssignment, 'id'>) };
    if (a.acknowledgementDeadlineAt > nowIso) continue;

    await runTransaction(db, async (tx) => {
      const aRef = doc(db, 'riderAssignments', a.id);
      const aSnap = await tx.get(aRef);
      if (!aSnap.exists()) return;
      const cur = aSnap.data() as RiderAssignment;
      if (cur.status !== 'PENDING_ACK') return;

      tx.update(aRef, { status: 'MISSED', updatedAt: nowIso });

      const riderRef = doc(db, 'riders', cur.riderId);
      const riderSnap = await tx.get(riderRef);
      if (riderSnap.exists()) {
        const r = riderSnap.data() as Rider;
        tx.update(riderRef, {
          status: 'online',
          currentOrderId: null,
          currentAssignmentId: null,
          missedAssignmentsCount: (r.missedAssignmentsCount || 0) + 1,
          penaltiesTotal: (r.penaltiesTotal || 0) + config.missedAssignmentPenaltyRs,
          updatedAt: nowIso,
        });
      }

      const orderRef = doc(db, 'orders', cur.orderId);
      const orderSnap = await tx.get(orderRef);
      if (orderSnap.exists()) {
        tx.update(orderRef, {
          riderId: null,
          riderName: null,
          riderPhone: null,
          status: 'queued_for_rider',
          updatedAt: nowIso,
        });
      }

      if (config.missedAssignmentPenaltyRs > 0) {
        const penaltyRef = doc(db, 'riderPenalties', `PEN_${cur.id}`);
        const penalty: RiderPenalty = {
          id: penaltyRef.id,
          riderId: cur.riderId,
          riderName: cur.riderName,
          assignmentId: cur.id,
          orderId: cur.orderId,
          orderNumber: cur.orderNumber,
          reason: 'MISSED_ASSIGNMENT',
          description: `Missed assignment acknowledgement within ${config.assignmentAckTimeoutSeconds}s.`,
          amount: config.missedAssignmentPenaltyRs,
          status: 'ACTIVE',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        tx.set(penaltyRef, penalty);
      }
    });

    await assignRiderWithEligibilityTx({
      orderId: a.orderId,
      excludeRiderIds: [a.riderId],
      attemptNumber: (a.attemptNumber || 1) + 1,
    }).catch(() => {});

    processed += 1;
  }

  return processed;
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
    const [riderSnap, orderSnap] = await Promise.all([tx.get(riderRef), tx.get(orderRef)]);

    if (!riderSnap.exists() || !orderSnap.exists()) throw new Error('Order or rider missing.');
    const rider = { id: riderSnap.id, ...(riderSnap.data() as Omit<Rider, 'id'>) };
    const order = orderSnap.data() as Order;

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
      tx.update(orderRef, { status: 'out_for_delivery', updatedAt: nowIso });
      for (const sid of subIds) {
        tx.update(doc(db, 'subOrders', sid), { status: 'PICKED_UP', pickedUpAt: nowIso, updatedAt: nowIso });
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
      const ledgerId =
        rider.riderType === 'FULL_TIME'
          ? `OT_${assignment.orderId}_${rider.id}`
          : `PT_${assignment.orderId}_${rider.id}`;
      const ledgerRef = doc(db, 'riderFinancialLedger', ledgerId);
      const existingLedger = await tx.get(ledgerRef);

      const share = calculateRiderDeliveryShare({
        rider,
        deliveryCharge: assignment.deliveryCharge,
        isOvertime: Boolean(assignment.isOvertime),
        config,
      });

      if (!existingLedger.exists() && share.riderAmount > 0) {
        const entry: RiderFinancialLedgerEntry = {
          id: ledgerId,
          riderId: rider.id,
          riderName: rider.name,
          riderType: rider.riderType || 'PART_TIME',
          orderId: assignment.orderId,
          orderNumber: assignment.orderNumber,
          assignmentId: assignment.id,
          entryType:
            rider.riderType === 'FULL_TIME' ? 'FULL_TIME_OVERTIME_SHARE' : 'PART_TIME_DELIVERY_SHARE',
          grossDeliveryCharge: assignment.deliveryCharge,
          riderSharePct: share.riderSharePct,
          goziSharePct: share.goziSharePct,
          riderAmount: share.riderAmount,
          goziAmount: share.goziAmount,
          date: today,
          createdAt: nowIso,
        };
        tx.set(ledgerRef, entry);
      }

      let codIncrement = 0;
      if (String(order.paymentMethod || '').toLowerCase() === 'cod' && assignment.codAmountToCollect > 0) {
        const cashId = `COD_${assignment.orderId}`;
        const cashRef = doc(db, 'riderCashLedger', cashId);
        const existingCash = await tx.get(cashRef);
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
        paymentStatus: 'paid',
        deliveredAt: nowIso,
        deliveredDate: today,
        updatedAt: nowIso,
      });

      for (const sid of subIds) {
        tx.update(doc(db, 'subOrders', sid), {
          status: 'DELIVERED',
          deliveredAt: nowIso,
          updatedAt: nowIso,
        });
      }

      tx.update(riderRef, {
        status: 'online',
        currentOrderId: null,
        currentAssignmentId: null,
        todayDeliveries: (rider.todayDeliveries || 0) + 1,
        totalDeliveries: (rider.totalDeliveries || 0) + 1,
        todayEarnings: (rider.todayEarnings || 0) + share.riderAmount,
        totalEarnings: (rider.totalEarnings || 0) + share.riderAmount,
        unpaidBalance: (rider.unpaidBalance || 0) + share.riderAmount,
        cashToDeposit: (rider.cashToDeposit || 0) + codIncrement,
        updatedAt: nowIso,
      });
    }
  });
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

/**
 * Aggregates recent orders into Hetauda demand hotspots so riders see high-demand zones
 * without querying the entire orders collection from the rider app.
 */
export async function refreshRiderHotspots(): Promise<RiderHotspot[]> {
  const ordersSnap = await getDocs(
    query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(80))
  );

  const buckets: Array<{ id: string; zone: string; label: string; lat: number; lng: number; count: number }> = [
    { id: 'hs_central', zone: 'Hetauda Central', label: 'Main Road & Buddha Chowk', lat: 27.4287, lng: 85.0331, count: 0 },
    { id: 'hs_tcn', zone: 'TCN Road', label: 'TCN & Buspark Hub', lat: 27.4225, lng: 85.0365, count: 0 },
    { id: 'hs_hatiya', zone: 'Hatiya', label: 'Hatiya Market', lat: 27.4198, lng: 85.0558, count: 0 },
    { id: 'hs_chaughada', zone: 'Chaughada', label: 'Chaughada Bazaar', lat: 27.4075, lng: 85.0685, count: 0 },
    { id: 'hs_basamadi', zone: 'Basamadi', label: 'Basamadi Highway', lat: 27.4412, lng: 84.9965, count: 0 },
  ];

  for (const d of ordersSnap.docs) {
    const o = d.data() as Order;
    const lat = toSafeNumber(o.deliveryAddress?.lat, 27.4287);
    const lng = toSafeNumber(o.deliveryAddress?.lng, 85.0331);
    let best = buckets[0];
    let bestDist = Infinity;
    for (const b of buckets) {
      const dist = calculateDistanceKm(lat, lng, b.lat, b.lng);
      if (dist < bestDist) {
        bestDist = dist;
        best = b;
      }
    }
    best.count += 1;
  }

  const nowIso = new Date().toISOString();
  const hotspots: RiderHotspot[] = buckets.map((b) => {
    const demandLevel: RiderHotspot['demandLevel'] =
      b.count >= 20 ? 'SURGE' : b.count >= 10 ? 'HIGH' : b.count >= 4 ? 'MEDIUM' : 'LOW';
    return {
      id: b.id,
      zone: b.zone,
      label: b.label,
      lat: b.lat,
      lng: b.lng,
      orderCount: b.count,
      demandLevel,
      radiusMeters: 650,
      updatedAt: nowIso,
    };
  });

  await Promise.all(hotspots.map((h) => setDoc(doc(db, 'riderHotspots', h.id), h)));
  return hotspots;
}
