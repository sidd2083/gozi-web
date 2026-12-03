import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { toSafeNumber, toSafePositiveInt } from '@/lib/numberUtils';
import { Order, Rider, Shop, ShopPayoutRecord } from '@/types';

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

/**
 * Finds the oldest order waiting in `queued_for_rider` and dispatches it
 * to the specified rider inside an atomic transaction.
 */
export async function tryDispatchQueuedOrderToRider(riderId: string): Promise<string | null> {
  const queuedQ = query(
    collection(db, 'orders'),
    where('status', '==', 'queued_for_rider'),
    limit(10)
  );
  const queuedSnap = await getDocs(queuedQ);
  if (queuedSnap.empty) return null;

  const sorted = queuedSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) }))
    .sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());

  const targetOrder = sorted[0];
  if (!targetOrder) return null;

  return runTransaction(db, async (tx) => {
    const riderRef = doc(db, 'riders', riderId);
    const orderRef = doc(db, 'orders', targetOrder.id);

    const [riderSnap, orderSnap] = await Promise.all([tx.get(riderRef), tx.get(orderRef)]);
    if (!riderSnap.exists() || !orderSnap.exists()) return null;

    const riderData = riderSnap.data() as Rider;
    const orderData = orderSnap.data() as Order;

    if (!riderData.isActive || riderData.status !== 'online' || riderData.currentOrderId) {
      return null;
    }
    if (orderData.status !== 'queued_for_rider' || orderData.riderId) {
      return null;
    }

    const nowIso = new Date().toISOString();
    tx.update(riderRef, {
      status: 'busy',
      currentOrderId: targetOrder.id,
      updatedAt: nowIso,
    });

    tx.update(orderRef, {
      status: 'pending',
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
      updatedAt: nowIso,
    });

    return targetOrder.id;
  });
}

/**
 * Atomically assigns a specific rider to an order, preventing double-booking.
 */
export async function assignRiderTx(orderId: string, riderId: string, nextStatus: 'handover' | 'pending' = 'handover'): Promise<void> {
  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const riderRef = doc(db, 'riders', riderId);

    const [orderSnap, riderSnap] = await Promise.all([tx.get(orderRef), tx.get(riderRef)]);
    if (!orderSnap.exists()) throw new Error('Order not found');
    if (!riderSnap.exists()) throw new Error('Rider not found');

    const rider = riderSnap.data() as Rider;
    if (!rider.isActive) throw new Error('Rider is suspended');
    if (rider.currentOrderId && rider.currentOrderId !== orderId) {
      throw new Error('Rider is already assigned to another active order');
    }

    const nowIso = new Date().toISOString();
    tx.update(orderRef, {
      status: nextStatus,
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
      ...(nextStatus === 'handover' ? { handoverAt: serverTimestamp() } : {}),
      updatedAt: nowIso,
    });

    tx.update(riderRef, {
      status: 'busy',
      currentOrderId: orderId,
      updatedAt: nowIso,
    });
  });
}

/**
 * Atomically marks an order as Delivered:
 * - Updates order status
 * - Updates each involved shop's grossSales, completedOrders, platformFeesOwed, pendingPayout
 * - Frees rider and updates rider earnings/deliveries
 * - Updates daily & global analytics
 * - Auto-dispatches any queued_for_rider order to the freed rider
 */
export async function markOrderDeliveredTx(orderId: string): Promise<void> {
  let freedRiderId: string | null = null;

  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error('Order not found');

    const order = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) } as Order;
    if (order.status === 'delivered') return;

    const nowIso = new Date().toISOString();
    const dateKey = todayKey();

    // Read rider if assigned
    let riderSnap = null;
    if (order.riderId) {
      riderSnap = await tx.get(doc(db, 'riders', order.riderId));
    }

    // Read involved shops
    const stops = Array.isArray(order.pickupStops) ? order.pickupStops : [];
    const shopIds = Array.from(
      new Set([
        ...stops.map((s) => s.shopId).filter(Boolean),
        ...(order.shopIds || []),
      ])
    );

    const shopSnaps = await Promise.all(
      shopIds.map((sid) => tx.get(doc(db, 'shops', sid)))
    );

    // Read daily & global analytics
    const dailyRef = doc(db, 'analytics', `daily_${dateKey}`);
    const globalRef = doc(db, 'analytics', 'global');
    const [dailySnap, globalSnap] = await Promise.all([tx.get(dailyRef), tx.get(globalRef)]);

    // Compute financials safely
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

    // 1. Update order
    tx.update(orderRef, {
      status: 'delivered',
      deliveredAt: serverTimestamp(),
      deliveredDate: dateKey,
      updatedAt: nowIso,
    });

    // 2. Update shops
    for (const shopSnap of shopSnaps) {
      if (!shopSnap.exists()) continue;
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

    // 3. Free rider & credit earnings
    if (riderSnap && riderSnap.exists()) {
      const rider = riderSnap.data() as Rider;
      const commission =
        rider.commissionType === 'percentage'
          ? Math.round((grandTotal * toSafeNumber(rider.commissionRate, 10)) / 100)
          : toSafeNumber(rider.commissionRate, 35);

      tx.update(riderSnap.ref, {
        status: 'online',
        currentOrderId: null,
        todayDeliveries: toSafePositiveInt(rider.todayDeliveries, 0) + 1,
        todayEarnings: toSafeNumber(rider.todayEarnings, 0) + commission,
        totalDeliveries: toSafePositiveInt(rider.totalDeliveries, 0) + 1,
        unpaidBalance: toSafeNumber(rider.unpaidBalance, 0) + commission,
        totalEarnings: toSafeNumber(rider.totalEarnings, 0) + commission,
        updatedAt: nowIso,
      });
      freedRiderId = riderSnap.id;
    }

    // 4. Update analytics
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
  });

  // Auto-assign queued order to freed rider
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
 * - Restores stock in shops and master products
 * - Frees any assigned rider
 * - Increments shop cancelledOrders
 * - Auto-dispatches queued order if a rider was freed
 */
export async function cancelOrderTx(orderId: string, cancelReason: string): Promise<void> {
  let freedRiderId: string | null = null;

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

    // Read rider if assigned
    const riderSnap = order.riderId
      ? await tx.get(doc(db, 'riders', order.riderId))
      : null;

    // Read involved shops
    const stops = Array.isArray(order.pickupStops) ? order.pickupStops : [];
    const shopIds = Array.from(
      new Set([
        ...stops.map((s) => s.shopId).filter(Boolean),
        ...(order.shopIds || []),
      ])
    );
    const shopSnaps = await Promise.all(shopIds.map((sid) => tx.get(doc(db, 'shops', sid))));

    // Read involved master products
    const productIds = Array.from(new Set((order.items || []).map((i) => i.productId).filter(Boolean)));
    const productSnaps = await Promise.all(
      productIds.map((pid) => tx.get(doc(db, 'products', pid)))
    );

    const dailyRef = doc(db, 'analytics', `daily_${dateKey}`);
    const dailySnap = await tx.get(dailyRef);

    // 1. Update order
    tx.update(orderRef, {
      status: 'cancelled',
      cancelReason: cancelReason.trim() || 'Cancelled by Admin',
      updatedAt: nowIso,
    });

    // 2. Restore master product stock if tracked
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

    // 3. Restore shop stock & increment cancelledOrders
    for (const shopSnap of shopSnaps) {
      if (!shopSnap.exists()) continue;
      const shop = shopSnap.data() as Shop;
      const updatedStock = { ...(shop.shopStock || {}) };
      const stop = stops.find((s) => s.shopId === shopSnap.id);

      const itemsToRestore = stop
        ? stop.items
        : (order.items || [])
            .filter((i) => !i.shopId || i.shopId === shopSnap.id)
            .map((i) => ({ productId: i.productId, qty: i.qty }));

      for (const item of itemsToRestore) {
        const entry = updatedStock[item.productId];
        if (entry) {
          const nextCount = toSafePositiveInt(entry.stockCount, 0) + toSafePositiveInt(item.qty, 0);
          updatedStock[item.productId] = {
            ...entry,
            stockCount: nextCount,
            inStock: nextCount > 0 ? true : entry.inStock,
            updatedAt: nowIso,
          };
        }
      }

      tx.update(shopSnap.ref, {
        shopStock: updatedStock,
        cancelledOrders: toSafePositiveInt(shop.cancelledOrders, 0) + 1,
        updatedAt: nowIso,
      });
    }

    // 4. Free rider
    if (riderSnap && riderSnap.exists()) {
      tx.update(riderSnap.ref, {
        status: 'online',
        currentOrderId: null,
        updatedAt: nowIso,
      });
      freedRiderId = riderSnap.id;
    }

    // 5. Update daily analytics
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
  });
}
