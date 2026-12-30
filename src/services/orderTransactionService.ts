import {
  collection,
  doc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { calculateDistanceKm, toSafeNumber, toSafePositiveInt } from '@/lib/numberUtils';
import { stripUndefinedDeep } from '@/lib/orderStateMachine';
import { writeAuditLogTx } from '@/services/orderRoutingService';
import {
  dispatchCustomerOrderEvent,
  dispatchIdempotentNotification,
} from '@/services/idempotentPushService';
import {
  calculateAlgorithmicRiderPayout,
  computeNextRiderGoalUpdate,
  DEFAULT_RIDER_OPS_CONFIG,
  isNightShiftTime,
  todayDateString,
} from '@/services/riderOpsService';
import {
  Order,
  Rider,
  RiderAssignment,
  RiderOpsConfig,
  Shop,
  ShopLedgerEntry,
  ShopPayoutRecord,
  SubOrder,
} from '@/types';

function todayKey(): string {
  return todayDateString();
}

/**
 * Finds the oldest order waiting in `queued_for_rider` and dispatches it
 * to the specified rider inside an atomic transaction.
 */
export async function tryDispatchQueuedOrderToRider(riderId: string): Promise<string | null> {
  const queuedQ = query(
    collection(db, 'orders'),
    where('status', 'in', ['queued_for_rider', 'waiting_for_rider']),
    limit(10)
  );
  const queuedSnap = await getDocs(queuedQ);
  if (queuedSnap.empty) return null;

  const sorted = queuedSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) }))
    .filter((o) => o.status !== 'pending_admin_approval' && o.status !== 'pending_shop_acceptance')
    .sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());

  const targetOrder = sorted[0];
  if (!targetOrder) return null;

  return runTransaction(db, async (tx) => {
    const riderRef = doc(db, 'riders', riderId);
    const orderRef = doc(db, 'orders', targetOrder.id);

    const [riderSnap, orderSnap, riderCfgSnap] = await Promise.all([
      tx.get(riderRef),
      tx.get(orderRef),
      tx.get(doc(db, 'settings', 'riderConfig')),
    ]);
    if (!riderSnap.exists() || !orderSnap.exists()) return null;

    const riderData = riderSnap.data() as Rider;
    const orderData = orderSnap.data() as Order;
    const riderCfg: RiderOpsConfig = riderCfgSnap.exists()
      ? { ...DEFAULT_RIDER_OPS_CONFIG, ...(riderCfgSnap.data() as Partial<RiderOpsConfig>) }
      : DEFAULT_RIDER_OPS_CONFIG;

    if (!riderData.isActive || riderData.status !== 'online' || riderData.currentOrderId) {
      return null;
    }
    if (
      (orderData.status !== 'queued_for_rider' && orderData.status !== 'waiting_for_rider') ||
      orderData.riderId
    ) {
      return null;
    }

    const nowIso = new Date().toISOString();
    const assignmentRef = doc(collection(db, 'riderAssignments'));
    const anchorLat = toSafeNumber(orderData.pickupStops?.[0]?.lat ?? orderData.deliveryAddress?.lat, 27.4287);
    const anchorLng = toSafeNumber(orderData.pickupStops?.[0]?.lng ?? orderData.deliveryAddress?.lng, 85.0331);
    const dropLat = toSafeNumber(orderData.deliveryAddress?.lat, 27.4287);
    const dropLng = toSafeNumber(orderData.deliveryAddress?.lng, 85.0331);
    const distKm = Math.max(0.5, Number(calculateDistanceKm(anchorLat, anchorLng, dropLat, dropLng).toFixed(2)));
    const nightShift = isNightShiftTime(new Date(), riderCfg);
    const payout = calculateAlgorithmicRiderPayout({
      rider: riderData,
      distanceKm: distKm,
      todayOrderCount: 0,
      activeOrdersCount: 1,
      onlineRidersCount: 1,
      isOvertime: false,
      isNightShift: nightShift,
      config: riderCfg,
    });
    const ackDeadline = new Date(
      Date.now() + toSafePositiveInt(riderCfg.assignmentAckTimeoutSeconds, 120) * 1000
    ).toISOString();

    const assignmentDoc: RiderAssignment = {
      id: assignmentRef.id,
      orderId: targetOrder.id,
      orderNumber: orderData.orderNumber || targetOrder.id,
      riderId: riderSnap.id,
      riderName: riderData.name,
      riderPhone: riderData.phone,
      riderType: riderData.riderType || 'PART_TIME',
      zone: riderData.zone || 'Hetauda Central',
      shopNames: (orderData.pickupStops || []).map((p) => p.shopName),
      pickupStops: (orderData.pickupStops || []).map((p) => ({
        shopId: p.shopId,
        shopName: p.shopName,
        shopPhone: p.phone || '',
        shopAddress: p.address || 'Hetauda',
        lat: p.lat,
        lng: p.lng,
        subOrderId: p.shopId,
        subOrderNumber: orderData.orderNumber,
        status: 'ACCEPTED',
      })),
      customerName: orderData.customerName || 'Customer',
      customerPhone: orderData.customerPhone || '',
      customerAddress: orderData.deliveryAddress?.fullAddress || 'Hetauda',
      dropoffLat: dropLat,
      dropoffLng: dropLng,
      distanceKm: distKm,
      riderEstimatedEarning: payout.riderAmount,
      paymentMethod: 'cod',
      codAmountToCollect: toSafeNumber(orderData.bill?.grandTotal, 0),
      status: 'ASSIGNED',
      attemptNumber: 1,
      assignedAt: nowIso,
      acknowledgementDeadlineAt: ackDeadline,
      isOvertime: false,
      isNightShift: nightShift,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    tx.set(assignmentRef, stripUndefinedDeep(assignmentDoc));
    tx.update(riderRef, {
      status: 'busy',
      currentOrderId: targetOrder.id,
      currentAssignmentId: assignmentRef.id,
      updatedAt: nowIso,
    });

    const nextTimeline = [
      ...(orderData.timeline || []),
      {
        status: 'rider_assigned',
        stage: 'RIDER_ASSIGNED' as const,
        title: 'Rider Auto-Dispatched',
        description: `Dispatched to ${riderData.name}`,
        actor: 'system',
        at: nowIso,
      },
    ];

    tx.update(orderRef, {
      status: 'rider_assigned',
      fulfillmentStage: 'RIDER_ASSIGNED',
      riderId: riderSnap.id,
      riderName: riderData.name,
      riderPhone: riderData.phone,
      riderDetails: {
        id: riderData.riderNumber || riderSnap.id,
        name: riderData.name,
        phone: riderData.phone,
        vehicleNumber: riderData.vehicleNumber || '',
        lat: riderData.lat ?? 27.421278,
        lng: riderData.lng ?? 85.042722,
      },
      timeline: nextTimeline,
      updatedAt: nowIso,
    });

    return targetOrder.id;
  });
}

/**
 * Atomically assigns a specific rider to an order, preventing double-booking.
 */
export async function assignRiderTx(
  orderId: string,
  riderId: string,
  nextStatus: 'handover' | 'pending' = 'handover',
  actorEmail = 'admin'
): Promise<void> {
  let pushToken = '';
  let pushRiderId = riderId;
  let pushAssignmentId = '';
  let pushOrderNum = orderId;
  let customerUserId = '';

  const [subsSnap, priorAssignSnap] = await Promise.all([
    getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', orderId))),
    getDocs(query(collection(db, 'riderAssignments'), where('orderId', '==', orderId))),
  ]);
  const subIds = subsSnap.docs.map((d) => d.id);
  const priorAssignIds = priorAssignSnap.docs.map((d) => d.id);

  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const riderRef = doc(db, 'riders', riderId);
    const otpRef = doc(db, 'orderOtps', orderId);

    const [orderSnap, riderSnap, otpSnap, priorAssignSnaps, subSnaps] = await Promise.all([
      tx.get(orderRef),
      tx.get(riderRef),
      tx.get(otpRef),
      Promise.all(priorAssignIds.map((aid) => tx.get(doc(db, 'riderAssignments', aid)))),
      Promise.all(subIds.map((sid) => tx.get(doc(db, 'subOrders', sid)))),
    ]);
    if (!orderSnap.exists()) throw new Error('Order not found');
    if (!riderSnap.exists()) throw new Error('Rider not found');

    const order = orderSnap.data() as Order;
    const rider = riderSnap.data() as Rider;
    if (order.status === 'pending_admin_approval' || order.status === 'pending_shop_acceptance') {
      throw new Error('Cannot assign rider before Admin approval and Shop acceptance.');
    }
    if (!rider.isActive) throw new Error('Rider is suspended');
    if (rider.currentOrderId && rider.currentOrderId !== orderId) {
      throw new Error('Rider is already assigned to another active order');
    }

    const nowIso = new Date().toISOString();
    const prevRiderRef =
      order.riderId && order.riderId !== riderId ? doc(db, 'riders', order.riderId) : null;
    const prevRiderSnap = prevRiderRef ? await tx.get(prevRiderRef) : null;

    // Sweep ALL prior non-terminal riderAssignments so stale copies never show duplicate OTPs
    for (const oaSnap of priorAssignSnaps) {
      if (!oaSnap.exists()) continue;
      const oa = oaSnap.data() as RiderAssignment;
      if (!['DELIVERED', 'CANCELLED', 'FAILED', 'MISSED', 'REASSIGNED', 'REASSIGNED_BUSY'].includes(oa.status)) {
        tx.update(oaSnap.ref, { status: 'REASSIGNED', updatedAt: nowIso });
      }
    }

    if (prevRiderRef && prevRiderSnap && prevRiderSnap.exists()) {
      tx.update(prevRiderRef, {
        status: 'online',
        currentOrderId: null,
        currentAssignmentId: null,
        updatedAt: nowIso,
      });
    }

    const nextTimeline = [
      ...(order.timeline || []),
      {
        status: nextStatus,
        stage: 'RIDER_ASSIGNED' as const,
        title: 'Rider Assigned',
        description: `Assigned to ${rider.name}`,
        actor: actorEmail,
        at: nowIso,
      },
    ];

    const assignRef = doc(collection(db, 'riderAssignments'));
    const otpDoc = otpSnap.exists() ? (otpSnap.data() as any) : {};
    const otpCode = String(
      otpDoc.pickupOtp || order.parentPickupOtp || Math.floor(100000 + Math.random() * 900000)
    );
    const activeSubs = subSnaps
      .filter((s) => s.exists())
      .map((s) => ({ id: s.id, ...(s.data() as any) }))
      .filter((s) => !['REJECTED', 'CANCELLED', 'FAILED'].includes(s.status));
    const pickupOtps: Record<string, { otp: string; verified: boolean }> = {};
    activeSubs.forEach((s) => {
      pickupOtps[s.shopId] = { otp: otpCode, verified: Boolean(s.pickupOtpVerified) };
    });

    tx.set(assignRef, {
      id: assignRef.id,
      orderId,
      orderNumber: order.orderNumber || orderId,
      riderId: riderSnap.id,
      riderName: rider.name,
      riderPhone: rider.phone,
      riderType: rider.riderType || 'PART_TIME',
      vehicleType: rider.vehicleType || 'BIKE',
      zone: rider.zone || 'Hetauda Central',
      shopNames: activeSubs.length > 0 ? activeSubs.map((s) => s.shopName) : ['Gozi Dark Store'],
      pickupStops: activeSubs.map((s) => ({
        shopId: s.shopId,
        shopName: s.shopName,
        shopPhone: s.shopPhone || '',
        shopAddress: s.shopAddress || 'Hetauda',
        lat: toSafeNumber(s.shopLat, 27.4287),
        lng: toSafeNumber(s.shopLng, 85.0331),
        subOrderId: s.id,
        subOrderNumber: s.subOrderNumber,
        status: s.status,
      })),
      parentPickupOtp: otpCode,
      pickupOtps,
      customerName: order.customerName || 'Customer',
      customerPhone: order.customerPhone || '',
      customerAddress: order.deliveryAddress?.fullAddress || 'Hetauda',
      dropoffLat: order.deliveryAddress?.lat ?? 27.4287,
      dropoffLng: order.deliveryAddress?.lng ?? 85.0331,
      distanceKm: 1.5,
      riderEstimatedEarning: 25,
      paymentMethod: String(order.paymentMethod || 'cod').toLowerCase() === 'online' ? 'online' : 'cod',
      codAmountToCollect: String(order.paymentMethod || 'cod').toLowerCase() === 'cod' ? Number(order.bill?.grandTotal || 0) : 0,
      status: 'ASSIGNED',
      attemptNumber: 1,
      assignedAt: nowIso,
      acknowledgementDeadlineAt: new Date(Date.now() + 60 * 1000).toISOString(),
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    tx.set(
      otpRef,
      {
        orderId,
        pickupOtp: otpCode,
        assignedRiderId: riderSnap.id,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    activeSubs.forEach((s) => {
      if (['ACCEPTED', 'PREPARING', 'PACKED'].includes(s.status)) {
        tx.update(doc(db, 'subOrders', s.id), {
          status: 'ASSIGNED_TO_RIDER',
          riderId: riderSnap.id,
          riderName: rider.name,
          riderPhone: rider.phone,
          updatedAt: nowIso,
        });
      }
    });

    tx.update(orderRef, {
      status: nextStatus,
      fulfillmentStage: 'RIDER_ASSIGNED',
      parentPickupOtp: otpCode,
      riderId: riderSnap.id,
      riderName: rider.name,
      riderPhone: rider.phone,
      riderDetails: {
        id: rider.riderNumber || riderSnap.id,
        name: rider.name,
        phone: rider.phone,
        vehicleNumber: rider.vehicleNumber || '',
        lat: rider.lat ?? 27.421278,
        lng: rider.lng ?? 85.042722,
      },
      timeline: nextTimeline,
      ...(nextStatus === 'handover' ? { handoverAt: serverTimestamp() } : {}),
      updatedAt: nowIso,
    });

    tx.update(riderRef, {
      status: 'busy',
      currentOrderId: orderId,
      currentAssignmentId: assignRef.id,
      updatedAt: nowIso,
    });

    writeAuditLogTx(tx, {
      actorEmail,
      action: 'ASSIGN_RIDER',
      targetType: 'order',
      targetId: orderId,
      details: `Assigned rider ${rider.name} to #${order.orderNumber}`,
      metadata: { riderId: riderSnap.id },
    });

    pushToken = String((rider as any).expoPushToken || rider.fcmToken || '');
    pushRiderId = riderSnap.id;
    pushAssignmentId = assignRef.id;
    pushOrderNum = order.orderNumber || orderId;
    customerUserId = order.userId || '';
  });

  void Promise.all([
    dispatchIdempotentNotification({
      eventId: `RIDER_ASSIGNED_${pushAssignmentId || orderId}_${pushRiderId}`,
      orderId,
      orderNumber: pushOrderNum,
      recipientId: pushRiderId,
      recipientRole: 'RIDER',
      type: 'RIDER_ASSIGNED',
      token: pushToken,
      title: `New Delivery Assigned: #${pushOrderNum}`,
      body: 'Admin assigned a delivery to you. Open Gozi Rider and tap READY.',
      channelId: 'gozi_rider_orders_alarm_v3',
      sound: 'order_alarm.wav',
      priority: 'high',
      data: { orderId, assignmentId: pushAssignmentId, type: 'RIDER_ASSIGNED' },
    }),
    dispatchCustomerOrderEvent({
      eventId: `CUST_RIDER_ASSIGNED_${orderId}_${customerUserId}`,
      orderId,
      orderNumber: pushOrderNum,
      customerUserId,
      type: 'RIDER_ASSIGNED',
      title: `Rider Assigned: #${pushOrderNum}`,
      body: 'A Gozi delivery partner is heading to pick up your order.',
      data: { orderId, type: 'RIDER_ASSIGNED' },
    }),
  ]);
}

/**
 * Atomically marks an order as Delivered:
 * - Updates order status & timeline
 * - Marks any non-terminal subOrders DELIVERED & writes idempotent shopLedger entries
 * - Updates each involved shop's grossSales, completedOrders, platformFeesOwed, pendingPayout
 * - Frees rider and updates rider earnings/deliveries
 * - Updates daily & global analytics
 * - Auto-dispatches any queued_for_rider order to the freed rider
 */
export async function markOrderDeliveredTx(
  orderId: string,
  actorEmail = 'admin'
): Promise<void> {
  let freedRiderId: string | null = null;
  let deliveredSoldItems: Array<{ productId: string; qty: number; revenue: number }> = [];
  const [subsSnap, assignSnap] = await Promise.all([
    getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', orderId))),
    getDocs(query(collection(db, 'riderAssignments'), where('orderId', '==', orderId))),
  ]);
  const subIds = subsSnap.docs.map((d) => d.id);
  const assignIds = assignSnap.docs.map((d) => d.id);

  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error('Order not found');

    const order = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) } as Order;
    if (order.status === 'delivered') return;

    const nowIso = new Date().toISOString();
    const dateKey = todayKey();

    const riderRef = order.riderId ? doc(db, 'riders', order.riderId) : null;
    const cashId = `COD_${orderId}`;
    const cashRef = doc(db, 'riderCashLedger', cashId);

    const [riderSnap, cashSnap, subSnaps, assignSnaps] = await Promise.all([
      riderRef ? tx.get(riderRef) : Promise.resolve(null),
      tx.get(cashRef),
      Promise.all(subIds.map((sid) => tx.get(doc(db, 'subOrders', sid)))),
      Promise.all(assignIds.map((aid) => tx.get(doc(db, 'riderAssignments', aid)))),
    ]);

    const stops = Array.isArray(order.pickupStops) ? order.pickupStops : [];
    const shopIds = Array.from(
      new Set([
        ...stops.map((s) => s.shopId).filter(Boolean),
        ...(order.shopIds || []),
      ])
    );
    const shopSnaps = await Promise.all(shopIds.map((sid) => tx.get(doc(db, 'shops', sid))));

    const dailyRef = doc(db, 'analytics', `daily_${dateKey}`);
    const globalRef = doc(db, 'analytics', 'global');
    const [dailySnap, globalSnap] = await Promise.all([tx.get(dailyRef), tx.get(globalRef)]);

    const riderData = riderSnap && riderSnap.exists() ? (riderSnap.data() as Rider) : null;
    const isFt = (riderData?.riderType || 'PART_TIME') === 'FULL_TIME';
    const ledgerId = riderData
      ? isFt
        ? `FT_${orderId}_${riderData.id}`
        : `PT_${orderId}_${riderData.id}`
      : '';
    const existingRiderLedger = ledgerId ? await tx.get(doc(db, 'riderFinancialLedger', ledgerId)) : null;

    const itemTotal = toSafeNumber(order.bill?.itemTotal, 0);
    const deliveryFee = toSafeNumber(order.bill?.deliveryFee, 0);
    const grandTotal = toSafeNumber(order.bill?.grandTotal, itemTotal + deliveryFee);

    let totalCost = 0;
    let totalPieces = 0;
    for (const item of order.items || []) {
      const qty = toSafePositiveInt(item.qty, 1);
      const sell = toSafeNumber(item.price, 0);
      const cost = toSafeNumber(item.costPrice, sell * 0.8);
      totalPieces += qty;
      totalCost += cost * qty;
    }
    const netProfit = Math.max(0, itemTotal - totalCost);

    const nextTimeline = [
      ...(order.timeline || []),
      {
        status: 'delivered',
        stage: 'DELIVERED' as const,
        title: 'Delivered Successfully',
        description: 'Cash on delivery collected and order completed',
        actor: actorEmail,
        at: nowIso,
      },
    ];

    tx.update(
      orderRef,
      stripUndefinedDeep({
        status: 'delivered',
        fulfillmentStage: 'DELIVERED',
        paymentStatus: 'collected',
        deliveredAt: nowIso,
        deliveredDate: dateKey,
        timeline: nextTimeline,
        updatedAt: nowIso,
      })
    );

    const activeSubs = subSnaps
      .filter((s) => s.exists())
      .map((s) => ({ id: s.id, ...(s.data() as Omit<SubOrder, 'id'>) } as SubOrder))
      .filter((s) => s.status !== 'CANCELLED' && s.status !== 'REJECTED' && s.status !== 'FAILED');

    const alreadyDeliveredShopIds = new Set<string>();
    for (const sub of activeSubs) {
      if (sub.status === 'DELIVERED') {
        alreadyDeliveredShopIds.add(sub.shopId);
        continue;
      }
      tx.update(doc(db, 'subOrders', sub.id), {
        status: 'DELIVERED',
        deliveredAt: nowIso,
        deliveredDate: dateKey,
        updatedAt: nowIso,
      });

      const grossSales = toSafeNumber(sub.subtotal, 0);
      const commission = toSafeNumber(sub.platformFee, 0);
      const netEarnings = toSafeNumber(sub.shopEarnings, Math.max(0, grossSales - commission));
      const ledgerRef = doc(db, 'shopLedger', `LED-${sub.id}`);
      const ledgerEntry: ShopLedgerEntry = {
        id: ledgerRef.id,
        shopId: sub.shopId,
        subOrderId: sub.id,
        subOrderNumber: sub.subOrderNumber,
        parentOrderId: sub.parentOrderId,
        parentOrderNumber: sub.parentOrderNumber,
        type: 'ORDER_DELIVERED',
        grossSales,
        commissionDeducted: commission,
        refundAdjustment: 0,
        netEarnings,
        itemsSummary: sub.items.map((i) => ({
          productId: i.productId,
          name: i.name,
          qty: i.qty,
          revenue: i.subtotal,
        })),
        deliveredDate: dateKey,
        createdAt: nowIso,
      };
      tx.set(ledgerRef, ledgerEntry);
    }

    for (const shopSnap of shopSnaps) {
      if (!shopSnap.exists()) continue;
      if (alreadyDeliveredShopIds.has(shopSnap.id)) continue;
      const shop = shopSnap.data() as Shop;
      const stop = stops.find((s) => s.shopId === shopSnap.id);

      const stopSubtotal = stop
        ? toSafeNumber(stop.subtotal, 0)
        : shopSnaps.length === 1
        ? itemTotal
        : 0;
      const feePercent = toSafeNumber(shop.platformFeePercent, 10);
      const feeFlat = toSafeNumber(shop.platformFeeFlat, 0);
      const stopFee = stop
        ? toSafeNumber(stop.platformFee, (stopSubtotal * feePercent) / 100 + feeFlat)
        : (stopSubtotal * feePercent) / 100 + feeFlat;
      const stopPayout = stop
        ? toSafeNumber(stop.shopPayout, Math.max(0, stopSubtotal - stopFee))
        : Math.max(0, stopSubtotal - stopFee);

      tx.update(shopSnap.ref, {
        grossSales: toSafeNumber(shop.grossSales, 0) + stopSubtotal,
        completedOrders: toSafePositiveInt(shop.completedOrders, 0) + 1,
        platformFeesOwed: toSafeNumber(shop.platformFeesOwed, 0) + stopFee,
        pendingPayout: toSafeNumber(shop.pendingPayout, 0) + stopPayout,
        updatedAt: nowIso,
      });
    }

    // Synchronize all active riderAssignments to DELIVERED so Rider App clears Active Delivery immediately
    let assignmentEstEarning = 0;
    for (const aSnap of assignSnaps) {
      if (!aSnap.exists()) continue;
      const aData = aSnap.data() as RiderAssignment;
      if (aData.riderEstimatedEarning > 0) assignmentEstEarning = aData.riderEstimatedEarning;
      if (!['CANCELLED', 'MISSED', 'REASSIGNED', 'REASSIGNED_BUSY', 'DELIVERED'].includes(aData.status)) {
        tx.update(aSnap.ref, {
          status: 'DELIVERED',
          deliveredAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    if (riderSnap && riderSnap.exists()) {
      const rider = riderSnap.data() as Rider;
      const completedBefore = toSafePositiveInt(rider.todayDeliveries, 0);
      const dailyTarget = toSafePositiveInt(rider.dailyDeliveryTarget, 12);
      const isFtRider = (rider.riderType || 'PART_TIME') === 'FULL_TIME';
      const earnsIncentive = !isFtRider || completedBefore >= dailyTarget;
      const payoutAmt = earnsIncentive
        ? assignmentEstEarning > 0
          ? assignmentEstEarning
          : calculateAlgorithmicRiderPayout({
              rider,
              distanceKm: 1.5,
              pickupCount: Math.max(1, stops.length),
              todayOrderCount: 30,
              activeOrdersCount: 1,
              onlineRidersCount: 1,
              isOvertime: isFtRider && completedBefore >= dailyTarget,
              isNightShift: isNightShiftTime(new Date(), DEFAULT_RIDER_OPS_CONFIG),
              config: DEFAULT_RIDER_OPS_CONFIG,
            }).riderAmount
        : 0;

      if (ledgerId && existingRiderLedger && !existingRiderLedger.exists() && payoutAmt > 0) {
        tx.set(doc(db, 'riderFinancialLedger', ledgerId), {
          id: ledgerId,
          riderId: rider.id,
          riderName: rider.name,
          riderType: rider.riderType || 'PART_TIME',
          orderId,
          orderNumber: order.orderNumber,
          entryType: isFtRider ? 'FULL_TIME_OVERTIME_SHARE' : 'PART_TIME_DELIVERY_SHARE',
          grossDeliveryCharge: 0,
          riderSharePct: 0,
          goziSharePct: 0,
          riderAmount: payoutAmt,
          goziAmount: 0,
          note: `Admin verified delivery #${order.orderNumber}`,
          date: dateKey,
          createdAt: nowIso,
        });
      }

      const isCod = String(order.paymentMethod || '').toLowerCase() === 'cod';
      let codIncrement = 0;
      if (isCod && grandTotal > 0 && !cashSnap.exists()) {
        codIncrement = grandTotal;
        tx.set(cashRef, {
          id: cashId,
          riderId: rider.id,
          riderName: rider.name,
          orderId,
          orderNumber: order.orderNumber,
          type: 'COD_COLLECTED',
          amount: codIncrement,
          status: 'CONFIRMED',
          date: dateKey,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      const goalNext = computeNextRiderGoalUpdate(rider, true);
      const baseTodayEarnings = goalNext.todayEarningsBaseReset ? 0 : toSafeNumber(rider.todayEarnings, 0);
      tx.update(riderSnap.ref, {
        status: 'online',
        currentOrderId: null,
        currentAssignmentId: null,
        lastDeliveryCompletedAt: nowIso,
        todayDeliveries: goalNext.todayDeliveries,
        goalDate: goalNext.goalDate,
        goalWindowClosedDate: goalNext.goalWindowClosedDate,
        goalHistory: goalNext.goalHistory,
        totalDeliveries: toSafePositiveInt(rider.totalDeliveries, 0) + 1,
        todayEarnings: baseTodayEarnings + payoutAmt,
        totalEarnings: toSafeNumber(rider.totalEarnings, 0) + payoutAmt,
        unpaidBalance: toSafeNumber(rider.unpaidBalance, 0) + payoutAmt,
        cashToDeposit: toSafeNumber(rider.cashToDeposit, 0) + codIncrement,
        updatedAt: nowIso,
      });
      freedRiderId = riderSnap.id;
    }

    const prevDaily = dailySnap.exists() ? dailySnap.data() : {};
    tx.set(
      dailyRef,
      {
        date: dateKey,
        totalOrders: toSafePositiveInt(prevDaily.totalOrders, 0) + 1,
        deliveredOrders: toSafePositiveInt(prevDaily.deliveredOrders, 0) + 1,
        totalRevenue: toSafeNumber(prevDaily.totalRevenue, 0) + grandTotal,
        totalDeliveryFees: toSafeNumber(prevDaily.totalDeliveryFees, 0) + deliveryFee,
        totalProfit: toSafeNumber(prevDaily.totalProfit, 0) + netProfit,
        totalPiecesSold: toSafePositiveInt(prevDaily.totalPiecesSold, 0) + totalPieces,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    const prevGlobal = globalSnap.exists() ? globalSnap.data() : {};
    tx.set(
      globalRef,
      {
        allTimeOrders: toSafePositiveInt(prevGlobal.allTimeOrders, 0) + 1,
        allTimeDelivered: toSafePositiveInt(prevGlobal.allTimeDelivered, 0) + 1,
        allTimeRevenue: toSafeNumber(prevGlobal.allTimeRevenue, 0) + grandTotal,
        allTimeProfit: toSafeNumber(prevGlobal.allTimeProfit, 0) + netProfit,
        allTimePiecesSold: toSafePositiveInt(prevGlobal.allTimePiecesSold, 0) + totalPieces,
        lastUpdated: nowIso,
      },
      { merge: true }
    );

    writeAuditLogTx(tx, {
      actorEmail,
      action: 'MARK_ORDER_DELIVERED',
      targetType: 'order',
      targetId: orderId,
      details: `Marked #${order.orderNumber} delivered (Rs. ${grandTotal})`,
    });

    deliveredSoldItems = (order.items || [])
      .filter((it) => it?.productId && (Number(it.qty) || 0) > 0)
      .map((it) => ({
        productId: it.productId,
        qty: Math.max(1, Number(it.qty) || 1),
        revenue: Math.max(0, (Number(it.price) || 0) * (Number(it.qty) || 1)),
      }));
  });

  // Update product totalSold & totalRevenue outside tx to avoid hot-doc contention
  if (deliveredSoldItems.length > 0) {
    const agg = new Map<string, { qty: number; revenue: number }>();
    for (const it of deliveredSoldItems) {
      const prev = agg.get(it.productId) || { qty: 0, revenue: 0 };
      agg.set(it.productId, { qty: prev.qty + it.qty, revenue: prev.revenue + it.revenue });
    }
    await Promise.all(
      Array.from(agg.entries()).map(([pid, s]) =>
        updateDoc(doc(db, 'products', pid), {
          totalSold: increment(s.qty),
          totalRevenue: increment(s.revenue),
          updatedAt: new Date().toISOString(),
        }).catch(() => {})
      )
    );
  }

  if (freedRiderId) {
    try {
      await tryDispatchQueuedOrderToRider(freedRiderId);
    } catch (e) {
      console.warn('Queued order auto-dispatch check failed:', e);
    }
  }
}

/**
 * Atomically cancels an order:
 * - Cancels all active sub-orders
 * - Releases reserved stock (reservedCount -= qty) or restores committed stock
 * - Frees any assigned rider
 * - Increments shop cancelledOrders
 * - Writes audit log
 */
export async function cancelOrderTx(
  orderId: string,
  cancelReason: string,
  actorEmail = 'admin'
): Promise<void> {
  let freedRiderId: string | null = null;
  const [subsSnap, assignSnap] = await Promise.all([
    getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', orderId))),
    getDocs(query(collection(db, 'riderAssignments'), where('orderId', '==', orderId))),
  ]);
  const subIds = subsSnap.docs.map((d) => d.id);
  const assignIds = assignSnap.docs.map((d) => d.id);

  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error('Order not found');

    const order = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) } as Order;
    if (order.status === 'cancelled' || order.status === 'delivered') {
      return;
    }

    const nowIso = new Date().toISOString();
    const dateKey = todayKey();

    const riderSnap = order.riderId
      ? await tx.get(doc(db, 'riders', order.riderId))
      : null;

    const [subSnaps, assignSnaps] = await Promise.all([
      Promise.all(subIds.map((sid) => tx.get(doc(db, 'subOrders', sid)))),
      Promise.all(assignIds.map((aid) => tx.get(doc(db, 'riderAssignments', aid)))),
    ]);
    const activeSubs = subSnaps
      .filter((s) => s.exists())
      .map((s) => ({ id: s.id, ...(s.data() as Omit<SubOrder, 'id'>) } as SubOrder))
      .filter((s) => s.status !== 'CANCELLED' && s.status !== 'REJECTED' && s.status !== 'FAILED' && s.status !== 'DELIVERED');

    const stops = Array.isArray(order.pickupStops) ? order.pickupStops : [];
    const shopIds = Array.from(
      new Set([
        ...stops.map((s) => s.shopId).filter(Boolean),
        ...(order.shopIds || []),
        ...activeSubs.map((s) => s.shopId),
      ])
    );
    const shopSnaps = await Promise.all(shopIds.map((sid) => tx.get(doc(db, 'shops', sid))));

    const productIds = Array.from(
      new Set((order.items || []).map((i) => i.productId).filter(Boolean))
    );
    const productSnaps = await Promise.all(
      productIds.map((pid) => tx.get(doc(db, 'products', pid)))
    );

    const dailyRef = doc(db, 'analytics', `daily_${dateKey}`);
    const dailySnap = await tx.get(dailyRef);

    const trimmedReason = cancelReason.trim() || 'Cancelled by Admin';
    const nextTimeline = [
      ...(order.timeline || []),
      {
        status: 'cancelled',
        stage: 'CANCELLED' as const,
        title: 'Order Cancelled',
        description: trimmedReason,
        actor: actorEmail,
        at: nowIso,
      },
    ];

    tx.update(
      orderRef,
      stripUndefinedDeep({
        status: 'cancelled',
        fulfillmentStage: 'CANCELLED',
        cancelReason: trimmedReason,
        timeline: nextTimeline,
        updatedAt: nowIso,
      })
    );

    for (const sub of activeSubs) {
      tx.update(doc(db, 'subOrders', sub.id), {
        status: 'CANCELLED',
        failureReason: trimmedReason,
        stockReserved: false,
        cancelledAt: nowIso,
        updatedAt: nowIso,
      });
    }

    for (const pSnap of productSnaps) {
      if (!pSnap.exists()) continue;
      const pData = pSnap.data();
      if (pData.trackStock && typeof pData.stockQuantity === 'number') {
        const restoreQty = (order.items || [])
          .filter((i) => i.productId === pSnap.id)
          .reduce((sum, i) => sum + toSafePositiveInt(i.qty, 0), 0);
        if (restoreQty > 0) {
          tx.update(pSnap.ref, {
            stockQuantity: toSafePositiveInt(pData.stockQuantity, 0) + restoreQty,
            inStock: true,
            updatedAt: nowIso,
          });
        }
      }
    }

    for (const shopSnap of shopSnaps) {
      if (!shopSnap.exists()) continue;
      const shop = shopSnap.data() as Shop;
      const updatedStock = { ...(shop.shopStock || {}) };
      const shopActiveSubs = activeSubs.filter((s) => s.shopId === shopSnap.id);

      if (shopActiveSubs.length > 0) {
        for (const sub of shopActiveSubs) {
          for (const item of sub.items) {
            const entry = updatedStock[item.productId];
            if (!entry) continue;
            const prevTotal = toSafePositiveInt(entry.stockCount, 0);
            const prevReserved = toSafePositiveInt(entry.reservedCount, 0);
            if (sub.stockCommitted) {
              const nextTotal = prevTotal + toSafePositiveInt(item.qty, 0);
              updatedStock[item.productId] = {
                ...entry,
                stockCount: nextTotal,
                inStock: nextTotal - prevReserved > 0,
                updatedAt: nowIso,
              };
            } else if (sub.stockReserved) {
              const nextReserved = Math.max(0, prevReserved - toSafePositiveInt(item.qty, 0));
              updatedStock[item.productId] = {
                ...entry,
                reservedCount: nextReserved,
                inStock: prevTotal - nextReserved > 0,
                updatedAt: nowIso,
              };
            }
          }
        }
      } else {
        const stop = stops.find((s) => s.shopId === shopSnap.id);
        const itemsToRestore = stop
          ? stop.items
          : (order.items || [])
              .filter((i) => !i.shopId || i.shopId === shopSnap.id)
              .map((i) => ({ productId: i.productId, qty: i.qty }));

        for (const item of itemsToRestore || []) {
          const entry = updatedStock[item.productId];
          if (entry) {
            const nextCount =
              toSafePositiveInt(entry.stockCount, 0) + toSafePositiveInt(item.qty, 0);
            updatedStock[item.productId] = {
              ...entry,
              stockCount: nextCount,
              inStock: nextCount > 0 ? true : entry.inStock,
              updatedAt: nowIso,
            };
          }
        }
      }

      tx.update(shopSnap.ref, {
        shopStock: updatedStock,
        cancelledOrders: toSafePositiveInt(shop.cancelledOrders, 0) + 1,
        updatedAt: nowIso,
      });
    }

    for (const aSnap of assignSnaps) {
      if (!aSnap.exists()) continue;
      const aData = aSnap.data() as RiderAssignment;
      if (!['DELIVERED', 'CANCELLED', 'MISSED', 'REASSIGNED', 'REASSIGNED_BUSY'].includes(aData.status)) {
        tx.update(aSnap.ref, {
          status: 'CANCELLED',
          failedReason: trimmedReason,
          updatedAt: nowIso,
        });
      }
    }

    if (riderSnap && riderSnap.exists()) {
      tx.update(riderSnap.ref, {
        status: 'online',
        currentOrderId: null,
        currentAssignmentId: null,
        updatedAt: nowIso,
      });
      freedRiderId = riderSnap.id;
    }

    const prevDaily = dailySnap.exists() ? dailySnap.data() : {};
    tx.set(
      dailyRef,
      {
        date: dateKey,
        cancelledOrders: toSafePositiveInt(prevDaily.cancelledOrders, 0) + 1,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    writeAuditLogTx(tx, {
      actorEmail,
      action: 'CANCEL_ORDER',
      targetType: 'order',
      targetId: orderId,
      details: `Cancelled #${order.orderNumber}: ${trimmedReason}`,
    });

    // Keep redemption audit trail immutable; mark REVERSED when cancelling a promo order
    if (order.bill?.promoCode) {
      const redemptionRef = doc(db, 'promoRedemptions', `${orderId}_${order.bill.promoCode}`);
      tx.set(
        redemptionRef,
        {
          status: 'REVERSED',
          reversedAt: nowIso,
          reversedReason: trimmedReason,
        },
        { merge: true }
      );
    }
  });

  if (freedRiderId) {
    try {
      await tryDispatchQueuedOrderToRider(freedRiderId);
    } catch (e) {
      console.warn('Queued order auto-dispatch check failed:', e);
    }
  }
}

/**
 * Atomically settles a payout for a Partner Shop.
 */
export async function settleShopPayoutTx(
  shopId: string,
  amount: number,
  paymentMethod: ShopPayoutRecord['paymentMethod'],
  recordedBy: string,
  note?: string
): Promise<void> {
  const safeAmount = toSafeNumber(amount, 0);
  if (safeAmount <= 0) {
    throw new Error('Payout amount must be greater than zero');
  }

  await runTransaction(db, async (tx) => {
    const shopRef = doc(db, 'shops', shopId);
    const shopSnap = await tx.get(shopRef);
    if (!shopSnap.exists()) throw new Error('Shop not found');

    const shop = shopSnap.data() as Shop;
    const currentPending = toSafeNumber(shop.pendingPayout, 0);
    const settleAmount = Math.min(safeAmount, currentPending > 0 ? currentPending : safeAmount);
    const nowIso = new Date().toISOString();

    const record: ShopPayoutRecord = {
      id: `PAY-${Date.now()}`,
      amount: settleAmount,
      paymentMethod,
      note: note?.trim() || '',
      recordedBy,
      createdAt: nowIso,
    };

    const nextHistory = [record, ...(shop.payoutHistory || [])];

    tx.update(shopRef, {
      pendingPayout: Math.max(0, currentPending - settleAmount),
      totalPaidOut: toSafeNumber(shop.totalPaidOut, 0) + settleAmount,
      payoutHistory: nextHistory,
      updatedAt: nowIso,
    });

    writeAuditLogTx(tx, {
      actorEmail: recordedBy,
      action: 'SETTLE_SHOP_PAYOUT',
      targetType: 'shop',
      targetId: shopId,
      details: `Settled Rs. ${settleAmount} via ${paymentMethod} for ${shop.name}`,
    });
  });
}
