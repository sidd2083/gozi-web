import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  assertValidFoodOrderTransition,
  computeFoodItemUnitPrice,
} from '@/lib/foodStateMachine';
import { stripUndefinedDeep } from '@/lib/orderStateMachine';
import { calculateDistanceKm, toSafeNumber, toSafePositiveInt } from '@/lib/numberUtils';
import { isRiderInSoftCooldown } from '@/services/riderOpsService';
import { dispatchIdempotentNotification } from '@/services/idempotentPushService';
import {
  FoodCategory,
  FoodImportJob,
  FoodItem,
  FoodMetaBundle,
  FoodOffer,
  FoodOrder,
  FoodOrderEvent,
  FoodOrderItemSnapshot,
  FoodOrderStatus,
  Restaurant,
  RestaurantLedgerEntry,
} from '@/types/food';

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function generateNumericOtp(digits: number): string {
  const min = Math.pow(10, digits - 1);
  const max = Math.pow(10, digits) - 1;
  return String(Math.floor(min + Math.random() * (max - min + 1)));
}

function appendFoodEventTx(
  tx: any,
  order: Pick<FoodOrder, 'id' | 'foodOrderNumber' | 'restaurantId'>,
  fromStatus: FoodOrderStatus | 'NONE',
  toStatus: FoodOrderStatus,
  actorId: string,
  actorRole: FoodOrderEvent['actorRole'],
  note?: string
) {
  const evRef = doc(collection(db, 'foodOrderEvents'));
  tx.set(
    evRef,
    stripUndefinedDeep({
      id: evRef.id,
      foodOrderId: order.id,
      foodOrderNumber: order.foodOrderNumber,
      restaurantId: order.restaurantId,
      fromStatus,
      toStatus,
      actorId,
      actorRole,
      note: note || '',
      createdAt: new Date().toISOString(),
    })
  );
}

/**
 * Rebuilds the v3 ultra-low-read Food cache docs:
 *  - `settings/foodDiscovery` (1 read on Food Home: all restaurants + global categories + 100 balanced real-photo Veg/Non-Veg featured items + offers)
 *  - `settings/foodMenu_{restaurantId}` (1 read per restaurant opened: 100% of items, zero truncation)
 *  - `settings/foodSearchMeta` + `settings/foodSearchChunk_{0..N}` (lazy chunked search across ALL dishes)
 *  - slim `settings/foodMeta` (never exceeds Firestore's 1 MB doc limit!)
 * Pass `onlyRestaurantId` when editing a single restaurant's menu to avoid rewriting all 41 menu docs.
 */
export async function rebuildFoodMeta(onlyRestaurantId?: string): Promise<FoodMetaBundle> {
  const [restSnap, catSnap, itemSnap, offerSnap, prevDiscSnap] = await Promise.all([
    getDocs(collection(db, 'restaurants')),
    getDocs(collection(db, 'foodCategories')),
    getDocs(collection(db, 'foodItems')),
    getDocs(collection(db, 'foodOffers')),
    getDoc(doc(db, 'settings', 'foodDiscovery')).catch(() => null),
  ]);

  const prevVer = prevDiscSnap?.exists() ? Number(prevDiscSnap.data()?.version || 0) : 0;
  const now = new Date().toISOString();

  const allItems = itemSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FoodItem, 'id'>) }));

  // Recompute exact live dish counts per restaurant & global category
  const itemsByRest = new Map<string, FoodItem[]>();
  const vegByRest = new Map<string, number>();
  const nonVegByRest = new Map<string, number>();
  const globalCatCounts = new Map<string, number>();
  for (const it of allItems) {
    const arr = itemsByRest.get(it.restaurantId) || [];
    arr.push(it);
    itemsByRest.set(it.restaurantId, arr);
    if (it.isVeg === true) vegByRest.set(it.restaurantId, (vegByRest.get(it.restaurantId) || 0) + 1);
    else if (it.isVeg === false) nonVegByRest.set(it.restaurantId, (nonVegByRest.get(it.restaurantId) || 0) + 1);
    if (it.categoryId) globalCatCounts.set(it.categoryId, (globalCatCounts.get(it.categoryId) || 0) + 1);
  }

  const restaurants = restSnap.docs
    .map((d) => {
      const r = { id: d.id, ...(d.data() as Omit<Restaurant, 'id'>) };
      const rItems = itemsByRest.get(r.id) || [];
      return {
        ...r,
        menuCount: rItems.length,
        vegCount: vegByRest.get(r.id) || 0,
        nonVegCount: nonVegByRest.get(r.id) || 0,
        hasLogo: Boolean(r.logoUrl),
        hasCover: Boolean(r.coverImageUrl),
      };
    })
    .filter((r) => r.isActive !== false && r.isVisible !== false)
    .sort((a, b) => Number(b.orderCount || 0) - Number(a.orderCount || 0));

  const visibleRestIds = new Set(restaurants.map((r) => r.id));

  const categories = catSnap.docs
    .map((d) => {
      const c = { id: d.id, ...(d.data() as Omit<FoodCategory, 'id'>) };
      return { ...c, itemCount: globalCatCounts.get(c.id) ?? (c as any).itemCount ?? 0 };
    })
    .filter((c) => c.isActive !== false && (c.restaurantId === 'GLOBAL' || visibleRestIds.has(c.restaurantId)))
    .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));

  const visibleItems = allItems
    .filter((i) => visibleRestIds.has(i.restaurantId))
    .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));

  const offers = offerSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<FoodOffer, 'id'>) }))
    .filter((o) => o.isActive !== false);

  const pickFeatured = (isVegTarget: boolean, maxTotal: number) => {
    const pool = visibleItems
      .filter((i) => i.isAvailable !== false && i.isVeg === isVegTarget)
      .sort((a, b) => {
        const ai = a.imageUrl ? 1 : 0;
        const bi = b.imageUrl ? 1 : 0;
        if (bi !== ai) return bi - ai;
        return (Number(b.orderCount) || 0) - (Number(a.orderCount) || 0);
      });
    const out: FoodItem[] = [];
    const used = new Map<string, number>();
    for (const it of pool) {
      if (out.length >= maxTotal) break;
      const n = used.get(it.restaurantId) || 0;
      if (n >= 6) continue;
      out.push(it);
      used.set(it.restaurantId, n + 1);
    }
    return out;
  };
  const featuredItems = [...pickFeatured(true, 50), ...pickFeatured(false, 50)];

  const slimRestaurants = restaurants.map(({ grossSales, completedOrders, pendingPayout, totalPaidOut, ...rest }) => rest);

  await setDoc(
    doc(db, 'settings', 'foodDiscovery'),
    stripUndefinedDeep({
      version: prevVer + 1,
      updatedAt: now,
      totals: {
        restaurants: restaurants.length,
        categories: categories.filter((c) => c.restaurantId === 'GLOBAL').length,
        totalItems: visibleItems.length,
        vegItems: visibleItems.filter((i) => i.isVeg === true).length,
        nonVegItems: visibleItems.filter((i) => i.isVeg === false).length,
        realDishImages: visibleItems.filter((i) => Boolean(i.imageUrl)).length,
        realLogos: restaurants.filter((r) => r.hasLogo).length,
        realCovers: restaurants.filter((r) => r.hasCover).length,
      },
      restaurants: slimRestaurants,
      categories,
      featuredItems,
      offers,
    })
  );

  // Rebuild menu docs (either single target restaurant or all active restaurants)
  const targetRests = onlyRestaurantId
    ? restaurants.filter((r) => r.id === onlyRestaurantId)
    : restaurants;
  for (let i = 0; i < targetRests.length; i += 8) {
    const batch = writeBatch(db);
    targetRests.slice(i, i + 8).forEach((r) => {
      const rItems = (itemsByRest.get(r.id) || []).sort(
        (a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999)
      );
      const catCounts = new Map<string, { id: string; count: number }>();
      rItems.forEach((it) => {
        const k = it.categoryName || 'Menu';
        const cur = catCounts.get(k) || { id: it.categoryId || k, count: 0 };
        cur.count++;
        catCounts.set(k, cur);
      });
      const rCats = Array.from(catCounts.entries())
        .sort((a, b) => b[1].count - a[1].count)
        .map(([name, meta], idx) => ({
          id: meta.id,
          restaurantId: r.id,
          name,
          displayOrder: idx + 1,
          isActive: true,
          itemCount: meta.count,
        }));
      batch.set(
        doc(db, 'settings', `foodMenu_${r.id}`),
        stripUndefinedDeep({
          restaurantId: r.id,
          restaurantName: r.name,
          version: prevVer + 1,
          updatedAt: now,
          itemCount: rItems.length,
          categories: rCats,
          items: rItems,
        })
      );
    });
    await batch.commit();
  }

  // Rebuild compact chunked search index (chunks of 750 rows)
  const searchRows = [...visibleItems]
    .sort((a, b) => (Number(b.orderCount) || 0) - (Number(a.orderCount) || 0))
    .map((it) => ({
      id: it.id,
      rId: it.restaurantId,
      rName: it.restaurantName || '',
      cName: it.categoryName || 'Menu',
      n: it.name,
      p: it.price,
      v: it.isVeg === true ? 1 : it.isVeg === false ? 0 : -1,
      img: it.imageUrl || '',
      oc: Number(it.orderCount) || 0,
      ...((it.variants?.length || 0) > 0 || (it.addOns?.length || 0) > 0 ? { hasCustom: true } : {}),
    }));
  const ROWS_PER_CHUNK = 750;
  const chunkCount = Math.ceil(searchRows.length / ROWS_PER_CHUNK);
  const sBatch = writeBatch(db);
  sBatch.set(
    doc(db, 'settings', 'foodSearchMeta'),
    stripUndefinedDeep({ version: prevVer + 1, updatedAt: now, totalRows: searchRows.length, chunkCount })
  );
  for (let c = 0; c < chunkCount; c++) {
    sBatch.set(
      doc(db, 'settings', `foodSearchChunk_${c}`),
      stripUndefinedDeep({
        version: prevVer + 1,
        chunkIndex: c,
        rows: searchRows.slice(c * ROWS_PER_CHUNK, (c + 1) * ROWS_PER_CHUNK),
      })
    );
  }
  await sBatch.commit();

  // Keep slim legacy settings/foodMeta under 1 MB
  await setDoc(
    doc(db, 'settings', 'foodMeta'),
    stripUndefinedDeep({
      version: prevVer + 1,
      updatedAt: now,
      restaurants: slimRestaurants,
      categories,
      items: featuredItems.slice(0, 40),
      offers,
    })
  );

  return {
    version: prevVer + 1,
    updatedAt: now,
    restaurants,
    categories,
    items: visibleItems,
    offers,
  };
}

/**
 * Admin-First Gated Flow: Approve a `pending_confirmation` food order and dispatch it
 * exclusively to the customer-selected restaurant with a strict 60s (1-min) acceptance window.
 */
export async function adminApproveFoodOrderTx(
  foodOrderId: string,
  adminId: string,
  timeoutSeconds = 60
): Promise<{ restaurantId: string; restaurantName: string; foodOrderNumber: string }> {
  const safeTimeout = Math.min(60, Math.max(30, Number(timeoutSeconds) || 60));
  let restaurantId = '';
  let restaurantName = '';
  let foodOrderNumber = foodOrderId;
  let restaurantToken = '';

  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'foodOrders', foodOrderId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Food order not found.');
    const order = snap.data() as FoodOrder;
    if (order.status === 'sent_to_restaurant') {
      restaurantId = order.restaurantId;
      restaurantName = order.restaurantName;
      foodOrderNumber = order.foodOrderNumber;
      return;
    }
    if (order.status !== 'pending_confirmation') {
      throw new Error(`Order ${order.foodOrderNumber} is already ${order.status}.`);
    }
    assertValidFoodOrderTransition(order.status, 'sent_to_restaurant');

    const restSnap = await tx.get(doc(db, 'restaurants', order.restaurantId));
    if (restSnap.exists()) {
      const rData = restSnap.data() as any;
      restaurantToken = String(rData.expoPushToken || rData.fcmToken || '');
    }

    const now = new Date().toISOString();
    const deadline = new Date(Date.now() + safeTimeout * 1000).toISOString();
    tx.update(ref, {
      status: 'sent_to_restaurant',
      adminApprovalStatus: 'APPROVED',
      adminApprovedBy: adminId,
      adminApprovedAt: now,
      acceptanceDeadlineAt: deadline,
      requiresAdminIntervention: false,
      interventionReason: null,
      updatedAt: now,
      timeline: [
        ...(order.timeline || []),
        {
          status: 'sent_to_restaurant',
          label: `Approved by Gozi Admin & sent to ${order.restaurantName} (${safeTimeout}s to accept)`,
          actorRole: 'admin',
          actorId: adminId,
          timestamp: now,
        },
      ],
    });
    appendFoodEventTx(
      tx,
      order,
      order.status,
      'sent_to_restaurant',
      adminId,
      'admin',
      `Approved and dispatched to ${order.restaurantName} (${safeTimeout}s window)`
    );
    restaurantId = order.restaurantId;
    restaurantName = order.restaurantName;
    foodOrderNumber = order.foodOrderNumber;
  });

  if (restaurantId && restaurantToken) {
    void dispatchIdempotentNotification({
      eventId: `FOOD_ORDER_SENT_${foodOrderId}_${restaurantId}`,
      orderId: foodOrderId,
      orderNumber: foodOrderNumber,
      recipientId: restaurantId,
      recipientRole: 'SHOP',
      type: 'NEW_FOOD_ORDER',
      token: restaurantToken,
      title: `New Food Order — ${foodOrderNumber}`,
      body: `Tap to accept within ${safeTimeout} seconds!`,
      channelId: 'gozi_shop_orders_alarm_v3',
      sound: 'order_alarm.wav',
      priority: 'high',
      data: {
        foodOrderId,
        orderNumber: foodOrderNumber,
        restaurantId,
        type: 'NEW_FOOD_ORDER',
      },
    });
  }

  return { restaurantId, restaurantName, foodOrderNumber };
}

/**
 * Restaurant Partner: Accept an exclusive food order.
 * Atomic & idempotent — double-taps never duplicate transitions.
 */
export async function acceptFoodOrderTx(
  foodOrderId: string,
  actorId: string,
  restaurantId: string
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'foodOrders', foodOrderId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Food order not found.');
    const order = snap.data() as FoodOrder;
    if (order.restaurantId !== restaurantId) {
      throw new Error('Unauthorized: order belongs to a different restaurant.');
    }
    if (order.status === 'accepted') return;
    assertValidFoodOrderTransition(order.status, 'accepted');
    const now = new Date().toISOString();
    tx.update(ref, {
      status: 'accepted',
      acceptedAt: now,
      requiresAdminIntervention: false,
      updatedAt: now,
      timeline: [
        ...(order.timeline || []),
        { status: 'accepted', label: 'Restaurant accepted order', actorRole: 'restaurant', actorId, timestamp: now },
      ],
    });
    appendFoodEventTx(tx, order, order.status, 'accepted', actorId, 'restaurant', 'Accepted by restaurant');
  });
}

/**
 * Restaurant Partner: Reject an exclusive food order.
 * NEVER auto-substitutes to another restaurant! Strictly moves to `awaiting_admin_intervention`.
 */
export async function rejectFoodOrderTx(
  foodOrderId: string,
  actorId: string,
  restaurantId: string,
  reason: string
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'foodOrders', foodOrderId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Food order not found.');
    const order = snap.data() as FoodOrder;
    if (order.restaurantId !== restaurantId) {
      throw new Error('Unauthorized: order belongs to a different restaurant.');
    }
    if (order.status === 'awaiting_admin_intervention' || order.status === 'rejected') return;
    assertValidFoodOrderTransition(order.status, 'awaiting_admin_intervention');
    const now = new Date().toISOString();
    const cleanReason = (reason || 'Restaurant rejected the order').trim().slice(0, 300);
    tx.update(ref, {
      status: 'awaiting_admin_intervention',
      rejectedAt: now,
      rejectReason: cleanReason,
      requiresAdminIntervention: true,
      interventionReason: `REJECTED_BY_RESTAURANT: ${cleanReason}`,
      updatedAt: now,
      timeline: [
        ...(order.timeline || []),
        { status: 'rejected', label: 'Rejected by restaurant', note: cleanReason, actorRole: 'restaurant', actorId, timestamp: now },
        { status: 'awaiting_admin_intervention', label: 'Queued for admin intervention (never auto-substituted)', actorRole: 'system', timestamp: now },
      ],
    });
    appendFoodEventTx(tx, order, order.status, 'awaiting_admin_intervention', actorId, 'restaurant', cleanReason);
  });
}

/**
 * Sweep unanswered food orders past `acceptanceDeadlineAt` strictly into admin intervention queue.
 */
export async function sweepExpiredFoodOrders(candidateOrderIds?: string[]): Promise<number> {
  const nowMs = Date.now();
  let targetIds: string[] = [];

  if (Array.isArray(candidateOrderIds)) {
    if (candidateOrderIds.length === 0) return 0;
    targetIds = Array.from(new Set(candidateOrderIds.filter(Boolean)));
  } else {
    const q = query(
      collection(db, 'foodOrders'),
      where('status', '==', 'sent_to_restaurant')
    );
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const order = d.data() as FoodOrder;
      const deadlineMs = order.acceptanceDeadlineAt ? Date.parse(order.acceptanceDeadlineAt) : NaN;
      if (Number.isFinite(deadlineMs) && nowMs > deadlineMs) {
        targetIds.push(d.id);
      }
    }
  }

  let intervened = 0;

  for (const id of targetIds) {
    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'foodOrders', id);
        const curSnap = await tx.get(ref);
        if (!curSnap.exists()) return;
        const cur = curSnap.data() as FoodOrder;
        if (cur.status !== 'sent_to_restaurant') return;
        const deadlineMs = cur.acceptanceDeadlineAt ? Date.parse(cur.acceptanceDeadlineAt) : NaN;
        if (!Number.isFinite(deadlineMs) || Date.now() <= deadlineMs) return;
        const now = new Date().toISOString();
        tx.update(ref, {
          status: 'awaiting_admin_intervention',
          requiresAdminIntervention: true,
          interventionReason: 'RESTAURANT_ACCEPTANCE_TIMEOUT',
          updatedAt: now,
          timeline: [
            ...(cur.timeline || []),
            {
              status: 'awaiting_admin_intervention',
              label: 'Restaurant did not accept within 1 minute — Admin action required',
              actorRole: 'system',
              timestamp: now,
            },
          ],
        });
        appendFoodEventTx(tx, cur, cur.status, 'awaiting_admin_intervention', 'system', 'system', '60s acceptance window expired');
      });
      intervened++;
    } catch {
      // ignore concurrent transition
    }
  }
  return intervened;
}

export async function updateFoodPrepStatusTx(
  foodOrderId: string,
  nextStatus: 'preparing' | 'ready_for_pickup',
  actorId: string,
  actorRole: 'restaurant' | 'admin'
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'foodOrders', foodOrderId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Food order not found.');
    const order = snap.data() as FoodOrder;
    if (order.status === nextStatus) return;
    assertValidFoodOrderTransition(order.status, nextStatus);
    const now = new Date().toISOString();
    tx.update(ref, {
      status: nextStatus,
      ...(nextStatus === 'preparing' ? { preparingAt: now } : { readyAt: now }),
      updatedAt: now,
      timeline: [
        ...(order.timeline || []),
        {
          status: nextStatus,
          label: nextStatus === 'preparing' ? 'Kitchen started preparing' : 'Food is ready for pickup',
          actorRole,
          actorId,
          timestamp: now,
        },
      ],
    });
    appendFoodEventTx(tx, order, order.status, nextStatus, actorId, actorRole);
  });
}

export async function adminRetrySameRestaurantTx(
  foodOrderId: string,
  adminId: string,
  extraTimeoutSeconds = 60
): Promise<void> {
  const safeTimeout = Math.min(60, Math.max(30, Number(extraTimeoutSeconds) || 60));
  let restaurantId = '';
  let foodOrderNumber = foodOrderId;
  let restaurantToken = '';

  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'foodOrders', foodOrderId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Food order not found.');
    const order = snap.data() as FoodOrder;
    assertValidFoodOrderTransition(order.status, 'sent_to_restaurant');
    const restSnap = await tx.get(doc(db, 'restaurants', order.restaurantId));
    if (restSnap.exists()) {
      const rData = restSnap.data() as any;
      restaurantToken = String(rData.expoPushToken || rData.fcmToken || '');
    }
    const now = new Date().toISOString();
    const deadline = new Date(Date.now() + safeTimeout * 1000).toISOString();
    tx.update(ref, {
      status: 'sent_to_restaurant',
      acceptanceDeadlineAt: deadline,
      requiresAdminIntervention: false,
      interventionReason: null,
      updatedAt: now,
      timeline: [
        ...(order.timeline || []),
        {
          status: 'sent_to_restaurant',
          label: `Admin re-sent order to ${order.restaurantName} (${safeTimeout}s to accept)`,
          actorRole: 'admin',
          actorId: adminId,
          timestamp: now,
        },
      ],
    });
    appendFoodEventTx(tx, order, order.status, 'sent_to_restaurant', adminId, 'admin', 'Retried same restaurant');
    restaurantId = order.restaurantId;
    foodOrderNumber = order.foodOrderNumber;
  });

  if (restaurantId && restaurantToken) {
    void dispatchIdempotentNotification({
      eventId: `FOOD_ORDER_RETRY_${foodOrderId}_${Date.now()}`,
      orderId: foodOrderId,
      orderNumber: foodOrderNumber,
      recipientId: restaurantId,
      recipientRole: 'SHOP',
      type: 'NEW_FOOD_ORDER',
      token: restaurantToken,
      title: `Reminder: Food Order ${foodOrderNumber}`,
      body: `Please accept within ${safeTimeout} seconds!`,
      channelId: 'gozi_shop_orders_alarm_v3',
      sound: 'order_alarm.wav',
      priority: 'high',
      data: {
        foodOrderId,
        orderNumber: foodOrderNumber,
        restaurantId,
        type: 'NEW_FOOD_ORDER',
      },
    });
  }
}

export async function adminCancelFoodOrderTx(
  foodOrderId: string,
  adminId: string,
  reason: string,
  markRefundPending = false
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'foodOrders', foodOrderId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Food order not found.');
    const order = snap.data() as FoodOrder;
    const target: FoodOrderStatus = markRefundPending ? 'refund_pending' : 'cancelled';
    assertValidFoodOrderTransition(order.status, target);

    // Read assigned rider BEFORE writes so cancelling frees them atomically
    const riderRef = order.riderId ? doc(db, 'riders', order.riderId) : null;
    const riderSnap = riderRef ? await tx.get(riderRef) : null;

    const now = new Date().toISOString();
    tx.update(ref, {
      status: target,
      paymentStatus: markRefundPending ? 'refund_pending' : order.paymentStatus,
      cancelledAt: now,
      requiresAdminIntervention: false,
      adminNotes: reason,
      riderId: null,
      riderName: null,
      riderPhone: null,
      updatedAt: now,
      timeline: [
        ...(order.timeline || []),
        {
          status: target,
          label: markRefundPending ? 'Cancelled — refund pending' : 'Cancelled by admin',
          note: reason,
          actorRole: 'admin',
          actorId: adminId,
          timestamp: now,
        },
      ],
    });
    if (riderRef && riderSnap && riderSnap.exists()) {
      const rData = riderSnap.data() as any;
      if (rData.currentOrderId === foodOrderId) {
        tx.update(riderRef, {
          status: 'online',
          currentOrderId: null,
          currentAssignmentId: null,
          updatedAt: now,
        });
      }
    }
    appendFoodEventTx(tx, order, order.status, target, adminId, 'admin', reason);
    if (order.bill?.promoCode) {
      const redemptionRef = doc(db, 'promoRedemptions', `${foodOrderId}_${order.bill.promoCode}`);
      tx.set(
        redemptionRef,
        {
          status: 'REVERSED',
          reversedAt: now,
          reversedReason: reason,
        },
        { merge: true }
      );
    }
  });
}

export async function adminAssignRiderToFoodOrderTx(
  foodOrderId: string,
  riderId: string,
  riderName: string,
  riderPhone: string,
  riderEstimatedEarning: number,
  adminId: string
): Promise<{ riderName: string; distanceKm: number; earning: number }> {
  let foodOrderNumber = foodOrderId;
  let restaurantName = 'Restaurant';
  let riderToken = '';
  let distanceKm = 1.5;
  let earning = Math.max(20, Math.round(riderEstimatedEarning || 30));

  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'foodOrders', foodOrderId);
    const riderRef = doc(db, 'riders', riderId);
    const [snap, riderSnap] = await Promise.all([tx.get(ref), tx.get(riderRef)]);
    if (!snap.exists()) throw new Error('Food order not found.');
    if (!riderSnap.exists()) throw new Error('Selected rider not found.');
    const order = snap.data() as FoodOrder;
    const rider = riderSnap.data() as any;
    if (rider.isActive === false) throw new Error('Selected rider is suspended.');
    if (rider.currentOrderId && rider.currentOrderId !== foodOrderId) {
      throw new Error(`${rider.name || 'Rider'} is busy on another active delivery.`);
    }
    assertValidFoodOrderTransition(order.status, 'rider_assigned');

    // Read previous rider before any writes so reassigning frees them cleanly
    const prevRiderRef =
      order.riderId && order.riderId !== riderId ? doc(db, 'riders', order.riderId) : null;
    const prevRiderSnap = prevRiderRef ? await tx.get(prevRiderRef) : null;

    riderToken = String(rider.expoPushToken || rider.fcmToken || '');
    const restLat = toSafeNumber(order.restaurantLat, 27.4287);
    const restLng = toSafeNumber(order.restaurantLng, 85.0331);
    const dropLat = toSafeNumber(order.deliveryAddress?.lat, 27.4287);
    const dropLng = toSafeNumber(order.deliveryAddress?.lng, 85.0331);
    distanceKm = Math.max(0.5, Number(calculateDistanceKm(restLat, restLng, dropLat, dropLng).toFixed(2)));
    earning =
      riderEstimatedEarning > 0
        ? Math.round(riderEstimatedEarning)
        : Math.max(25, Math.min(60, Math.round(20 + distanceKm * 6)));

    const now = new Date().toISOString();
    if (prevRiderRef && prevRiderSnap && prevRiderSnap.exists()) {
      const pr = prevRiderSnap.data() as any;
      if (pr.currentOrderId === foodOrderId) {
        tx.update(prevRiderRef, {
          status: 'online',
          currentOrderId: null,
          currentAssignmentId: null,
          updatedAt: now,
        });
      }
    }

    // Lock rider atomically so Grocery dispatch won't double-book them while delivering Food!
    tx.update(riderRef, {
      status: 'busy',
      currentOrderId: foodOrderId,
      currentAssignmentId: null,
      updatedAt: now,
    });

    tx.update(ref, {
      status: 'rider_assigned',
      riderId,
      riderName,
      riderPhone,
      riderEstimatedEarning: earning,
      distanceKm,
      riderAckedAt: null,
      riderAckDeadlineAt: new Date(Date.now() + 60 * 1000).toISOString(),
      arrivedAtRestaurantAt: null,
      requiresAdminIntervention: false,
      interventionReason: null,
      updatedAt: now,
      timeline: [
        ...(order.timeline || []),
        {
          status: 'rider_assigned',
          label: `Delivery partner ${riderName} assigned`,
          actorRole: 'admin',
          actorId: adminId,
          timestamp: now,
        },
      ],
    });
    appendFoodEventTx(tx, order, order.status, 'rider_assigned', adminId, 'admin', `Assigned ${riderName} (${distanceKm} km)`);
    foodOrderNumber = order.foodOrderNumber;
    restaurantName = order.restaurantName;
  });

  if (riderId && riderToken) {
    void dispatchIdempotentNotification({
      eventId: `FOOD_RIDER_${foodOrderId}_${riderId}`,
      orderId: foodOrderId,
      orderNumber: foodOrderNumber,
      recipientId: riderId,
      recipientRole: 'RIDER',
      type: 'RIDER_FOOD_ASSIGNED',
      token: riderToken,
      title: `New Food Delivery: ${foodOrderNumber}`,
      body: `Pickup at ${restaurantName}. Tap READY in Gozi Rider.`,
      channelId: 'gozi_rider_orders_alarm_v3',
      sound: 'order_alarm.wav',
      priority: 'high',
      data: {
        foodOrderId,
        orderNumber: foodOrderNumber,
        vertical: 'food',
        type: 'RIDER_FOOD_ASSIGNED',
      },
    });
  }

  return { riderName, distanceKm, earning };
}

/**
 * Auto-assigns the best online rider to a Food order using the exact same unified
 * scoring algorithm as Grocery: distanceToRestaurantKm + softCooldown(50km if <5m) + fairness(0.4km * todayDeliveries),
 * respecting cycle <= 2.0km route cap.
 */
export async function autoAssignNearestRiderToFoodOrderTx(
  foodOrderId: string,
  adminId: string
): Promise<{ riderName: string; distanceKm: number; earning: number }> {
  const [orderSnap, ridersSnap] = await Promise.all([
    getDoc(doc(db, 'foodOrders', foodOrderId)),
    getDocs(collection(db, 'riders')),
  ]);
  if (!orderSnap.exists()) throw new Error('Food order not found.');
  const order = orderSnap.data() as FoodOrder;
  const restLat = toSafeNumber(order.restaurantLat, 27.4287);
  const restLng = toSafeNumber(order.restaurantLng, 85.0331);
  const dropLat = toSafeNumber(order.deliveryAddress?.lat, 27.4287);
  const dropLng = toSafeNumber(order.deliveryAddress?.lng, 85.0331);
  const routeKm = Math.max(0.5, Number(calculateDistanceKm(restLat, restLng, dropLat, dropLng).toFixed(2)));
  const nowDate = new Date();

  const ranked = ridersSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as any) }))
    .filter((r) => {
      if (r.isActive === false || r.status !== 'online' || r.currentOrderId) return false;
      if ((r.vehicleType || 'BIKE') === 'CYCLE' && routeKm > toSafeNumber(r.maxDeliveryDistanceKm, 2.0)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const dA = calculateDistanceKm(restLat, restLng, toSafeNumber(a.lat, 27.4212), toSafeNumber(a.lng, 85.0427));
      const dB = calculateDistanceKm(restLat, restLng, toSafeNumber(b.lat, 27.4212), toSafeNumber(b.lng, 85.0427));
      const coolA = isRiderInSoftCooldown(a, 5, nowDate) ? 50 : 0;
      const coolB = isRiderInSoftCooldown(b, 5, nowDate) ? 50 : 0;
      const fairA = toSafeNumber(a.todayDeliveries, 0) * 0.4;
      const fairB = toSafeNumber(b.todayDeliveries, 0) * 0.4;
      return dA + coolA + fairA - (dB + coolB + fairB);
    });

  const best = ranked[0];
  if (!best) {
    throw new Error('No online eligible riders available right now.');
  }

  const estEarning = Math.max(25, Math.min(60, Math.round(20 + routeKm * 6)));
  return adminAssignRiderToFoodOrderTx(
    foodOrderId,
    best.id,
    String(best.name || 'Rider'),
    String(best.phone || ''),
    estEarning,
    adminId
  );
}

/**
 * Sweeps Food orders where an assigned rider did not tap READY within 60 seconds,
 * releases that rider cleanly, and escalates to Admin Intervention so orders never stall.
 */
export async function sweepExpiredFoodRiderAcks(candidateOrderIds: string[]): Promise<number> {
  if (!Array.isArray(candidateOrderIds) || candidateOrderIds.length === 0) return 0;
  let released = 0;
  for (const id of Array.from(new Set(candidateOrderIds.filter(Boolean)))) {
    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'foodOrders', id);
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const fo = snap.data() as any;
        if (fo.status !== 'rider_assigned' || fo.riderAckedAt || fo.pickupOtpVerified || !fo.riderId) return;
        const dlMs = fo.riderAckDeadlineAt ? Date.parse(fo.riderAckDeadlineAt) : NaN;
        if (!Number.isFinite(dlMs) || Date.now() <= dlMs) return;

        const riderRef = doc(db, 'riders', fo.riderId);
        const riderSnap = await tx.get(riderRef);
        const now = new Date().toISOString();

        if (riderSnap.exists()) {
          const r = riderSnap.data() as any;
          if (r.currentOrderId === id) {
            tx.update(riderRef, {
              status: 'online',
              currentOrderId: null,
              currentAssignmentId: null,
              updatedAt: now,
            });
          }
        }
        tx.update(ref, {
          status: 'ready_for_pickup',
          riderId: null,
          riderName: null,
          riderPhone: null,
          riderAckDeadlineAt: null,
          requiresAdminIntervention: true,
          interventionReason: 'RIDER_ACCEPTANCE_TIMEOUT',
          updatedAt: now,
          timeline: [
            ...(Array.isArray(fo.timeline) ? fo.timeline : []),
            {
              status: 'ready_for_pickup',
              label: `Rider ${fo.riderName || ''} did not tap READY in 60s — unassigned`,
              actorRole: 'system',
              timestamp: now,
            },
          ],
        });
        appendFoodEventTx(tx, fo, 'rider_assigned', 'ready_for_pickup', 'system', 'system', 'Food rider 60s ack timeout');
      });
      released++;
    } catch {
      // ignore concurrent updates
    }
  }
  return released;
}

export async function completeFoodDeliveryTx(
  foodOrderId: string,
  enteredDeliveryOtp: string,
  actorId: string,
  actorRole: 'rider' | 'admin'
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'foodOrders', foodOrderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error('Food order not found.');
    const order = orderSnap.data() as FoodOrder;
    if (order.status === 'delivered') return;

    if (actorRole === 'rider') {
      const clean = String(enteredDeliveryOtp || '').replace(/[^0-9]/g, '');
      if (clean !== String(order.deliveryOtp)) {
        throw new Error('Incorrect delivery OTP.');
      }
    }

    assertValidFoodOrderTransition(order.status, 'delivered');
    const restRef = doc(db, 'restaurants', order.restaurantId);
    const restSnap = await tx.get(restRef);

    const now = new Date().toISOString();
    const dKey = todayKey();
    const ledgerRef = doc(db, 'restaurantLedger', `food_del_${order.id}`);
    const ledgerSnap = await tx.get(ledgerRef);

    tx.update(orderRef, {
      status: 'delivered',
      deliveryOtpVerified: true,
      deliveryOtpVerifiedAt: now,
      paymentStatus: 'collected',
      deliveredAt: now,
      deliveredDate: dKey,
      updatedAt: now,
      timeline: [
        ...(order.timeline || []),
        { status: 'delivered', label: 'Order delivered to customer', actorRole, actorId, timestamp: now },
      ],
    });

    if (!ledgerSnap.exists()) {
      const entry: RestaurantLedgerEntry = {
        id: ledgerRef.id,
        restaurantId: order.restaurantId,
        foodOrderId: order.id,
        foodOrderNumber: order.foodOrderNumber,
        type: 'FOOD_ORDER_DELIVERED',
        grossSales: toSafeNumber(order.bill.itemTotal, 0),
        commissionDeducted: toSafeNumber(order.commissionAmount, 0),
        discountAmount: toSafeNumber(order.bill.discountTotal, 0),
        netEarnings: toSafeNumber(order.restaurantPayout, 0),
        deliveredDate: dKey,
        createdAt: now,
      };
      tx.set(ledgerRef, stripUndefinedDeep(entry));

      if (restSnap.exists()) {
        const r = restSnap.data() as Restaurant;
        tx.update(restRef, {
          grossSales: toSafeNumber(r.grossSales, 0) + entry.grossSales,
          completedOrders: toSafePositiveInt(r.completedOrders, 0) + 1,
          pendingPayout: toSafeNumber(r.pendingPayout, 0) + entry.netEarnings,
          updatedAt: now,
        });
      }
    }

    appendFoodEventTx(tx, order, order.status, 'delivered', actorId, actorRole, 'Delivery completed');
  });
}

export async function settleRestaurantPayoutTx(
  restaurantId: string,
  amountRs: number,
  note: string,
  adminId: string
): Promise<void> {
  const safeAmt = Math.round(toSafeNumber(amountRs, 0));
  if (safeAmt <= 0) throw new Error('Enter a valid settlement amount.');

  await runTransaction(db, async (tx) => {
    const restRef = doc(db, 'restaurants', restaurantId);
    const snap = await tx.get(restRef);
    if (!snap.exists()) throw new Error('Restaurant not found.');
    const r = snap.data() as Restaurant;
    const now = new Date().toISOString();
    const ledgerRef = doc(collection(db, 'restaurantLedger'));
    tx.set(
      ledgerRef,
      stripUndefinedDeep({
        id: ledgerRef.id,
        restaurantId,
        type: 'PAYOUT_SETTLED',
        grossSales: 0,
        commissionDeducted: 0,
        discountAmount: 0,
        netEarnings: -safeAmt,
        note: note || `Settled by ${adminId}`,
        deliveredDate: todayKey(),
        createdAt: now,
      } satisfies RestaurantLedgerEntry)
    );
    tx.update(restRef, {
      pendingPayout: Math.max(0, toSafeNumber(r.pendingPayout, 0) - safeAmt),
      totalPaidOut: toSafeNumber(r.totalPaidOut, 0) + safeAmt,
      updatedAt: now,
    });
  });
}

export interface FoodImportPayload {
  fileName: string;
  restaurants: Partial<Restaurant>[];
  categories: Partial<FoodCategory>[];
  items: Partial<FoodItem>[];
}

/**
 * Bulk-import restaurants, categories, and menu items with duplicate detection.
 * Never overwrites existing restaurants' live stats/balances.
 */
export async function publishFoodImport(
  payload: FoodImportPayload,
  adminId: string
): Promise<FoodImportJob> {
  const [existingRests, existingCats, existingItems] = await Promise.all([
    getDocs(collection(db, 'restaurants')),
    getDocs(collection(db, 'foodCategories')),
    getDocs(collection(db, 'foodItems')),
  ]);

  const restSlugSet = new Set(existingRests.docs.map((d) => String(d.data()?.slug || '').toLowerCase()));
  const restIdBySlug = new Map<string, string>();
  existingRests.docs.forEach((d) => {
    const slug = String(d.data()?.slug || '').toLowerCase();
    if (slug) restIdBySlug.set(slug, d.id);
  });

  const catKeySet = new Set(
    existingCats.docs.map((d) => `${d.data()?.restaurantId}__${String(d.data()?.name || '').toLowerCase().trim()}`)
  );
  const itemKeySet = new Set(
    existingItems.docs.map((d) => `${d.data()?.restaurantId}__${String(d.data()?.name || '').toLowerCase().trim()}`)
  );

  const now = new Date().toISOString();
  let duplicatesSkipped = 0;
  let insertedRests = 0;
  let insertedItems = 0;
  const ops: Array<{ ref: any; data: any }> = [];

  for (const r of payload.restaurants) {
    const slug = String(r.slug || r.name || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    if (!slug || !r.name) continue;
    if (restSlugSet.has(slug)) {
      duplicatesSkipped++;
      continue;
    }
    const id = r.id || `rest_${slug}`;
    restSlugSet.add(slug);
    restIdBySlug.set(slug, id);
    insertedRests++;
    ops.push({
      ref: doc(db, 'restaurants', id),
      data: stripUndefinedDeep({
        id,
        name: r.name,
        slug,
        description: r.description || '',
        logoUrl: r.logoUrl || '',
        coverImageUrl: r.coverImageUrl || '',
        cuisines: Array.isArray(r.cuisines) ? r.cuisines : [],
        address: r.address || '',
        city: r.city || 'Hetauda',
        lat: r.lat ?? null,
        lng: r.lng ?? null,
        phone: r.phone || '',
        openingTime: r.openingTime || '',
        closingTime: r.closingTime || '',
        isOpen: r.isOpen ?? true,
        isActive: r.isActive ?? true,
        isVisible: r.isVisible ?? true,
        isAcceptingOrders: r.isAcceptingOrders ?? true,
        prepTimeMinutes: Number(r.prepTimeMinutes) || 25,
        deliveryEstimateLabel: r.deliveryEstimateLabel || '',
        minOrderRs: Number(r.minOrderRs) || 0,
        deliveryFeeRs: Number(r.deliveryFeeRs) || 20,
        commissionPercent: Number(r.commissionPercent) || 15,
        acceptanceTimeoutSeconds: Number(r.acceptanceTimeoutSeconds) || 60,
        verifiedRating: typeof r.verifiedRating === 'number' ? r.verifiedRating : null,
        ratingCount: typeof r.ratingCount === 'number' ? r.ratingCount : null,
        ratingSource: r.ratingSource || '',
        sourceName: r.sourceName || '',
        sourceUrl: r.sourceUrl || '',
        imageRightsStatus: r.imageRightsStatus || 'COMPETITOR_SOURCE_APPROVAL_REQUIRED',
        locationVerifiedByAdmin: false,
        grossSales: 0,
        completedOrders: 0,
        pendingPayout: 0,
        totalPaidOut: 0,
        createdAt: now,
        updatedAt: now,
      }),
    });
  }

  for (const c of payload.categories) {
    if (!c.restaurantId || !c.name) continue;
    const key = `${c.restaurantId}__${String(c.name).toLowerCase().trim()}`;
    if (catKeySet.has(key)) continue;
    catKeySet.add(key);
    const id = c.id || `fcat_${c.restaurantId}_${String(c.name).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    ops.push({
      ref: doc(db, 'foodCategories', id),
      data: stripUndefinedDeep({
        id,
        restaurantId: c.restaurantId,
        name: c.name,
        imageUrl: c.imageUrl || '',
        displayOrder: Number(c.displayOrder) || 99,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
    });
  }

  for (const item of payload.items) {
    if (!item.restaurantId || !item.name) continue;
    const key = `${item.restaurantId}__${String(item.name).toLowerCase().trim()}`;
    if (itemKeySet.has(key)) {
      duplicatesSkipped++;
      continue;
    }
    itemKeySet.add(key);
    const id =
      item.id ||
      `fitem_${item.restaurantId}_${String(item.name).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 48)}`;
    insertedItems++;
    ops.push({
      ref: doc(db, 'foodItems', id),
      data: stripUndefinedDeep({
        id,
        restaurantId: item.restaurantId,
        restaurantName: item.restaurantName || '',
        categoryId: item.categoryId || `fcat_${item.restaurantId}_general`,
        categoryName: item.categoryName || 'Menu',
        name: item.name,
        description: item.description || '',
        price: Math.max(0, Number(item.price) || 0),
        currency: 'NPR',
        isVeg: item.isVeg ?? null,
        imageUrl: item.imageUrl || '',
        imageSourceUrl: item.imageSourceUrl || '',
        imageRightsStatus: item.imageRightsStatus || 'MISSING',
        variants: Array.isArray(item.variants) ? item.variants : [],
        addOns: Array.isArray(item.addOns) ? item.addOns : [],
        isAvailable: item.isAvailable ?? true,
        isPopular: Boolean(item.isPopular),
        isBestSeller: Boolean(item.isBestSeller),
        availabilityNote: item.availabilityNote || '',
        displayOrder: Number(item.displayOrder) || 99,
        sourceName: item.sourceName || '',
        sourceUrl: item.sourceUrl || '',
        createdAt: now,
        updatedAt: now,
      }),
    });
  }

  // Commit in chunks of 400 to respect Firestore batch limits
  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    ops.slice(i, i + 400).forEach((op) => batch.set(op.ref, op.data, { merge: false }));
    await batch.commit();
  }

  const jobRef = doc(collection(db, 'foodImportJobs'));
  const job: FoodImportJob = {
    id: jobRef.id,
    fileName: payload.fileName,
    restaurantCount: insertedRests,
    itemCount: insertedItems,
    duplicatesSkipped,
    errorsCount: 0,
    status: 'PUBLISHED',
    createdBy: adminId,
    createdAt: now,
  };
  await setDoc(jobRef, stripUndefinedDeep(job));
  await rebuildFoodMeta();
  return job;
}

export { computeFoodItemUnitPrice, generateNumericOtp };
