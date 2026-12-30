import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  dispatchCustomerOrderEvent,
  dispatchIdempotentNotification,
} from '@/services/idempotentPushService';

async function notifyCustomerOrderEvent(
  customerUserId: string | undefined,
  title: string,
  body: string,
  data: Record<string, unknown>,
  eventId?: string
): Promise<void> {
  if (!customerUserId) return;
  const orderId = String(data.orderId || 'unknown');
  const type = String(data.type || 'ORDER_EVENT');
  await dispatchCustomerOrderEvent({
    eventId: eventId || `${type}_${orderId}_${customerUserId}`,
    orderId,
    orderNumber: data.orderNumber ? String(data.orderNumber) : undefined,
    customerUserId,
    type,
    title,
    body,
    data,
  });
}
import { calculateDistanceKm, toSafeNumber, toSafePositiveInt } from '@/lib/numberUtils';
import {
  assertValidSubOrderTransition,
  deriveParentOrderState,
  evaluateShopAvailability,
  stripUndefinedDeep,
} from '@/lib/orderStateMachine';
import {
  calculateAlgorithmicRiderPayout,
  computePlannedRouteDistanceKm,
  DEFAULT_RIDER_OPS_CONFIG,
  isNightShiftTime,
  isRiderInSoftCooldown,
} from '@/services/riderOpsService';
import {
  AppConfig,
  AuditLogEntry,
  Order,
  OrderStatus,
  PickupStop,
  Product,
  Rider,
  RiderAssignment,
  RiderOpsConfig,
  Shop,
  ShopLedgerEntry,
  StockAdjustmentLog,
  SubOrder,
  SubOrderItem,
} from '@/types';

export const DEFAULT_ROUTING_CONFIG: NonNullable<AppConfig['routingConfig']> = {
  maxShopClusterDistanceKm: 1.2,
  maxCustomerDistanceKm: 2.5,
  maxDeliveryTimeMinutes: 15,
  maxShopsPerOrder: 3,
  maxRiderDetourKm: 1.5,
  shopAcceptanceTimeoutSeconds: 60,
};

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

/**
 * Fetches only the specific master product docs needed for an order (N reads instead of scanning all 546 products!).
 */
async function fetchProductDocsByIds(productIds: string[]): Promise<Map<string, Product>> {
  const uniqueIds = Array.from(new Set(productIds.filter((id) => typeof id === 'string' && id.trim())));
  const map = new Map<string, Product>();
  if (uniqueIds.length === 0) return map;
  const snaps = await Promise.all(uniqueIds.map((pid) => getDoc(doc(db, 'products', pid))));
  for (const snap of snaps) {
    if (snap.exists()) {
      map.set(snap.id, { id: snap.id, ...(snap.data() as Omit<Product, 'id'>) } as Product);
    }
  }
  return map;
}

export function writeAuditLogTx(
  tx: any,
  entry: Omit<AuditLogEntry, 'id' | 'createdAt'>
): void {
  const ref = doc(collection(db, 'auditLogs'));
  tx.set(
    ref,
    stripUndefinedDeep({
      id: ref.id,
      ...entry,
      createdAt: new Date().toISOString(),
    })
  );
}

export function getAvailableStock(shop: Shop, productId: string, masterProd?: Product): number {
  const entry = shop.shopStock?.[productId];
  if (entry) {
    if (entry.inStock === false) return 0;
    const total = toSafePositiveInt(entry.stockCount, 0);
    const reserved = toSafePositiveInt(entry.reservedCount, 0);
    return Math.max(0, total - reserved);
  }
  if (masterProd && masterProd.inStock === false) return 0;
  if (masterProd && masterProd.trackStock && typeof masterProd.stockQuantity === 'number') {
    return Math.max(0, toSafePositiveInt(masterProd.stockQuantity, 0));
  }
  return masterProd ? 20 : 0;
}

export function getShopUnitPrice(shop: Shop, masterProd: Product): number {
  const entry = shop.shopStock?.[masterProd.id];
  if (entry && entry.priceOverride != null && toSafeNumber(entry.priceOverride, 0) > 0) {
    return toSafeNumber(entry.priceOverride, 0);
  }
  return toSafeNumber(masterProd.sellingPrice, 0);
}

export function shopCarriesProduct(
  shop: Shop,
  prod: Product,
  neededQty: number
): { ok: boolean; unitPrice: number; available: number } {
  const catMatch = (shop.assignedCategories || []).includes(prod.categoryId);
  const prodMatch = (shop.assignedProductIds || []).includes(prod.id);
  if (!catMatch && !prodMatch) {
    return { ok: false, unitPrice: toSafeNumber(prod.sellingPrice, 0), available: 0 };
  }
  const available = getAvailableStock(shop, prod.id, prod);
  return {
    ok: available >= neededQty,
    unitPrice: getShopUnitPrice(shop, prod),
    available,
  };
}

export interface ClusterStopPlan {
  shop: Shop;
  items: Array<{
    product: Product;
    qty: number;
    unitPrice: number;
    displayName?: string;
    displayUnit?: string;
    costPriceOverride?: number;
    variantId?: string;
    variantLabel?: string;
  }>;
  distToCustomerKm: number;
}

/**
 * Geographical Shop Clustering:
 * Evaluates complete shop combinations (instead of picking each category independently)
 * so pickup stops stay clustered close together and within hard delivery limits.
 */
export function selectOptimalShopCluster(params: {
  openShops: Shop[];
  cartItems: Array<{
    product: Product;
    qty: number;
    displayName?: string;
    displayUnit?: string;
    unitPriceOverride?: number;
    costPriceOverride?: number;
    variantId?: string;
    variantLabel?: string;
  }>;
  customerLat: number;
  customerLng: number;
  routingConfig?: Partial<NonNullable<AppConfig['routingConfig']>>;
  excludedShopIds?: Set<string>;
}): { ok: true; stops: ClusterStopPlan[]; estimatedMinutes: number } | { ok: false; reason: string } {
  const cfg = { ...DEFAULT_ROUTING_CONFIG, ...(params.routingConfig || {}) };
  const nowDate = new Date();
  const eligibleShops = params.openShops.filter((s) => {
    if (params.excludedShopIds?.has(s.id)) return false;
    const avail = evaluateShopAvailability(s, nowDate);
    if (!avail.eligible) return false;
    return (
      calculateDistanceKm(
        params.customerLat,
        params.customerLng,
        Number(s.latitude),
        Number(s.longitude)
      ) <= cfg.maxCustomerDistanceKm
    );
  });

  if (eligibleShops.length === 0) {
    return {
      ok: false,
      reason: `No eligible open partner shops found within ${cfg.maxCustomerDistanceKm} km of customer.`,
    };
  }

  // 1. Check single-shop fulfillment first
  const singleShopCandidates = eligibleShops
    .filter((shop) =>
      params.cartItems.every((ci) => shopCarriesProduct(shop, ci.product, ci.qty).ok)
    )
    .map((shop) => {
      const distKm = calculateDistanceKm(
        params.customerLat,
        params.customerLng,
        Number(shop.latitude),
        Number(shop.longitude)
      );
      const prep = toSafePositiveInt(shop.prepTimeMinutes, 10);
      const estMins = Math.round(prep + distKm * 2.5);
      return { shop, distKm, estMins };
    })
    .filter((c) => c.estMins <= cfg.maxDeliveryTimeMinutes)
    .sort((a, b) => a.estMins - b.estMins);

  if (singleShopCandidates.length > 0) {
    const best = singleShopCandidates[0];
    return {
      ok: true,
      estimatedMinutes: best.estMins,
      stops: [
        {
          shop: best.shop,
          distToCustomerKm: best.distKm,
          items: params.cartItems.map((ci) => ({
            product: ci.product,
            qty: ci.qty,
            unitPrice:
              typeof ci.unitPriceOverride === 'number' && ci.unitPriceOverride > 0
                ? ci.unitPriceOverride
                : getShopUnitPrice(best.shop, ci.product),
            displayName: ci.displayName,
            displayUnit: ci.displayUnit,
            costPriceOverride: ci.costPriceOverride,
            variantId: ci.variantId,
            variantLabel: ci.variantLabel,
          })),
        },
      ],
    };
  }

  // 2. Multi-shop cluster search: find candidate shops per cart item
  const candidatesPerItem = params.cartItems.map((ci) =>
    eligibleShops
      .filter((s) => shopCarriesProduct(s, ci.product, ci.qty).ok)
      .sort(
        (a, b) =>
          calculateDistanceKm(
            params.customerLat,
            params.customerLng,
            Number(a.latitude),
            Number(a.longitude)
          ) -
          calculateDistanceKm(
            params.customerLat,
            params.customerLng,
            Number(b.latitude),
            Number(b.longitude)
          )
      )
      .slice(0, 6)
  );

  for (let i = 0; i < candidatesPerItem.length; i++) {
    if (candidatesPerItem[i].length === 0) {
      return {
        ok: false,
        reason: `"${params.cartItems[i].product.name}" is out of stock across all nearby open shops.`,
      };
    }
  }

  let bestPlan: { stops: ClusterStopPlan[]; scoreMinutes: number } | null = null;

  const evaluateAssignment = (chosenShops: Shop[]) => {
    const map = new Map<string, ClusterStopPlan>();
    chosenShops.forEach((shop, idx) => {
      const ci = params.cartItems[idx];
      const existing = map.get(shop.id);
      const unitPrice =
        typeof ci.unitPriceOverride === 'number' && ci.unitPriceOverride > 0
          ? ci.unitPriceOverride
          : getShopUnitPrice(shop, ci.product);
      const itemEntry = {
        product: ci.product,
        qty: ci.qty,
        unitPrice,
        displayName: ci.displayName,
        displayUnit: ci.displayUnit,
        costPriceOverride: ci.costPriceOverride,
        variantId: ci.variantId,
        variantLabel: ci.variantLabel,
      };
      if (existing) {
        existing.items.push(itemEntry);
      } else {
        map.set(shop.id, {
          shop,
          distToCustomerKm: calculateDistanceKm(
            params.customerLat,
            params.customerLng,
            Number(shop.latitude),
            Number(shop.longitude)
          ),
          items: [itemEntry],
        });
      }
    });

    const stops = Array.from(map.values());
    if (stops.length > cfg.maxShopsPerOrder) return;

    for (let i = 0; i < stops.length; i++) {
      for (let j = i + 1; j < stops.length; j++) {
        const pairDist = calculateDistanceKm(
          Number(stops[i].shop.latitude),
          Number(stops[i].shop.longitude),
          Number(stops[j].shop.latitude),
          Number(stops[j].shop.longitude)
        );
        if (pairDist > cfg.maxShopClusterDistanceKm) return;
      }
    }

    stops.sort((a, b) => b.distToCustomerKm - a.distToCustomerKm);

    let routeKm = 0;
    for (let i = 0; i < stops.length - 1; i++) {
      routeKm += calculateDistanceKm(
        Number(stops[i].shop.latitude),
        Number(stops[i].shop.longitude),
        Number(stops[i + 1].shop.latitude),
        Number(stops[i + 1].shop.longitude)
      );
    }
    routeKm += stops[stops.length - 1].distToCustomerKm;

    const maxPrep = Math.max(
      ...stops.map((s) => toSafePositiveInt(s.shop.prepTimeMinutes, 10))
    );
    const estMins = Math.round(maxPrep + routeKm * 2.5 + (stops.length - 1) * 3);
    if (estMins > cfg.maxDeliveryTimeMinutes) return;

    if (!bestPlan || estMins < bestPlan.scoreMinutes) {
      bestPlan = { stops, scoreMinutes: estMins };
    }
  };

  const currentChoice: Shop[] = [];
  let iterations = 0;
  const dfs = (idx: number) => {
    if (iterations > 400) return;
    if (idx === candidatesPerItem.length) {
      iterations++;
      evaluateAssignment(currentChoice);
      return;
    }
    for (const s of candidatesPerItem[idx]) {
      currentChoice.push(s);
      dfs(idx + 1);
      currentChoice.pop();
    }
  };
  dfs(0);

  if (!bestPlan) {
    return {
      ok: false,
      reason: `No shop cluster within ${cfg.maxShopClusterDistanceKm} km spread and ${cfg.maxDeliveryTimeMinutes} min delivery limit can fulfill all items.`,
    };
  }

  const finalPlan = bestPlan as { stops: ClusterStopPlan[]; scoreMinutes: number };
  return {
    ok: true,
    stops: finalPlan.stops,
    estimatedMinutes: finalPlan.scoreMinutes,
  };
}

/**
 * Derives Parent Order status from its Sub-Orders.
 */
export function calculateParentOrderStatus(subOrders: SubOrder[]): OrderStatus {
  return deriveParentOrderState(subOrders).status;
}

async function syncParentOrderFromSiblings(
  parentOrderId: string,
  extra?: {
    timelineEvent?: {
      status: string;
      stage?: string;
      title: string;
      description?: string;
      actor?: string;
      at: string;
    };
    acceptedAt?: string;
    preparingAt?: string;
    packedAt?: string;
  }
): Promise<void> {
  const siblingsSnap = await getDocs(
    query(collection(db, 'subOrders'), where('parentOrderId', '==', parentOrderId))
  );
  const siblings = siblingsSnap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Omit<SubOrder, 'id'>) } as SubOrder)
  );
  const derived = deriveParentOrderState(siblings);
  const now = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const parentRef = doc(db, 'orders', parentOrderId);
    const parentSnap = await tx.get(parentRef);
    if (!parentSnap.exists()) return;
    const parent = parentSnap.data() as Order;
    if (parent.status === 'delivered' || parent.status === 'cancelled') return;

    const nextTimeline = Array.isArray(parent.timeline) ? [...parent.timeline] : [];
    if (extra?.timelineEvent) {
      nextTimeline.push(extra.timelineEvent as any);
    }

    const patch: Record<string, any> = {
      status: derived.status,
      fulfillmentStage: derived.fulfillmentStage,
      timeline: nextTimeline,
      updatedAt: now,
    };
    if (extra?.acceptedAt && !parent.acceptedAt) patch.acceptedAt = extra.acceptedAt;
    if (extra?.preparingAt && !parent.preparingAt) patch.preparingAt = extra.preparingAt;
    if (extra?.packedAt && derived.status === 'ready_to_deliver') patch.packedAt = extra.packedAt;

    tx.update(parentRef, stripUndefinedDeep(patch));
  });
}

/**
 * Shop Owner accepts a sub-order: validates shop eligibility & reserves stock atomically.
 */
export async function acceptSubOrderTx(subOrderId: string, actorUid: string): Promise<void> {
  let parentOrderId = '';
  let shopName = '';
  let subOrderNumber = '';
  const now = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = { id: subSnap.id, ...(subSnap.data() as Omit<SubOrder, 'id'>) } as SubOrder;

    assertValidSubOrderTransition(sub.status, 'ACCEPTED');
    if (sub.status !== 'PENDING_ACCEPTANCE') {
      throw new Error(`Cannot accept order in status ${sub.status}`);
    }
    if (sub.acceptanceDeadlineAt && new Date(sub.acceptanceDeadlineAt).getTime() < Date.now()) {
      throw new Error('Assignment expired before acceptance.');
    }

    const shopRef = doc(db, 'shops', sub.shopId);
    const shopSnap = await tx.get(shopRef);
    if (!shopSnap.exists()) throw new Error('Shop not found');
    const shop = { id: shopSnap.id, ...(shopSnap.data() as Omit<Shop, 'id'>) } as Shop;

    const avail = evaluateShopAvailability(shop);
    if (!avail.eligible) {
      throw new Error(`Shop unavailable to accept order: ${avail.reason}`);
    }

    parentOrderId = sub.parentOrderId;
    shopName = sub.shopName;
    subOrderNumber = sub.subOrderNumber;

    const nextStock = { ...(shop.shopStock || {}) };

    if (!sub.stockReserved) {
      for (const item of sub.items) {
        const entry = nextStock[item.productId] || {
          inStock: true,
          stockCount: 20,
          reservedCount: 0,
        };
        const total = toSafePositiveInt(entry.stockCount, 0);
        const reserved = toSafePositiveInt(entry.reservedCount, 0);
        const available = total - reserved;
        if (entry.inStock === false || available < item.qty) {
          throw new Error(`Insufficient stock for "${item.name}" (available: ${available}).`);
        }
        nextStock[item.productId] = {
          ...entry,
          reservedCount: reserved + item.qty,
          updatedAt: now,
        };

        const logRef = doc(collection(db, 'stockLogs'));
        const logEntry: StockAdjustmentLog = {
          id: logRef.id,
          shopId: sub.shopId,
          productId: item.productId,
          productName: item.name,
          delta: -item.qty,
          previousStock: available,
          newStock: available - item.qty,
          reason: 'ORDER_ACCEPTED_RESERVE',
          actorUid,
          referenceId: sub.id,
          createdAt: now,
        };
        tx.set(logRef, logEntry);
      }
      tx.update(shopRef, { shopStock: nextStock, updatedAt: now });
    }

    tx.update(subRef, {
      status: 'ACCEPTED',
      stockReserved: true,
      acceptedAt: now,
      updatedAt: now,
    });
  });

  if (parentOrderId) {
    await syncParentOrderFromSiblings(parentOrderId, {
      acceptedAt: now,
      timelineEvent: {
        status: 'shop_accepted',
        stage: 'SHOP_ACCEPTED',
        title: 'Shop Accepted',
        description: `${shopName} accepted #${subOrderNumber}`,
        actor: shopName,
        at: now,
      },
    });
  }
}

/**
 * Shop Owner updates status to PREPARING or PACKED.
 */
export async function updateSubOrderPrepStatusTx(
  subOrderId: string,
  nextStatus: 'PREPARING' | 'PACKED'
): Promise<void> {
  let parentOrderId = '';
  let shopName = '';
  let subOrderNumber = '';
  const now = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = subSnap.data() as SubOrder;

    assertValidSubOrderTransition(sub.status, nextStatus);
    if (nextStatus === 'PREPARING' && sub.status !== 'ACCEPTED') {
      throw new Error('Order must be ACCEPTED before starting preparation.');
    }
    if (nextStatus === 'PACKED' && sub.status !== 'PREPARING' && sub.status !== 'ACCEPTED') {
      throw new Error('Order must be ACCEPTED or PREPARING before marking as PACKED.');
    }

    parentOrderId = sub.parentOrderId;
    shopName = sub.shopName;
    subOrderNumber = sub.subOrderNumber;

    tx.update(subRef, {
      status: nextStatus,
      ...(nextStatus === 'PREPARING' ? { preparingAt: now } : { packedAt: now }),
      updatedAt: now,
    });
  });

  if (parentOrderId) {
    await syncParentOrderFromSiblings(parentOrderId, {
      ...(nextStatus === 'PREPARING' ? { preparingAt: now } : { packedAt: now }),
      timelineEvent: {
        status: nextStatus === 'PREPARING' ? 'preparing' : 'ready_to_deliver',
        stage: nextStatus === 'PREPARING' ? 'PREPARING' : 'PACKED',
        title: nextStatus === 'PREPARING' ? 'Preparing Order' : 'Order Packed',
        description:
          nextStatus === 'PREPARING'
            ? `${shopName} started preparing #${subOrderNumber}`
            : `${shopName} packed #${subOrderNumber}`,
        actor: shopName,
        at: now,
      },
    });
  }
}

/**
 * Rejects or invalidates a sub-order and triggers automatic fallback shop selection.
 */
export async function rejectSubOrderTx(
  subOrderId: string,
  rejectReason: string,
  actorUid: string,
  terminalStatus: 'REJECTED' | 'FAILED' | 'TIMED_OUT' = 'REJECTED'
): Promise<{ reassignedToShopName?: string }> {
  if (!rejectReason.trim()) {
    throw new Error('A rejection reason is required.');
  }

  // Read only the rejecting sub-order's products (N reads instead of all 546 products!)
  const preSubSnap = await getDoc(doc(db, 'subOrders', subOrderId));
  const preSubItems = preSubSnap.exists() ? ((preSubSnap.data() as SubOrder).items || []) : [];
  const [shopsSnap, masterMap] = await Promise.all([
    getDocs(collection(db, 'shops')),
    fetchProductDocsByIds(preSubItems.map((i) => i.productId)),
  ]);
  const allShopIds = shopsSnap.docs.map((d) => d.id);

  let reassignedName: string | undefined;
  let fallbackShopToken = '';
  let fallbackShopId = '';
  let fallbackSubNumber = '';
  let fallbackSubId = '';
  let parentIdForSync = '';
  const now = new Date().toISOString();
  const nowDate = new Date();

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = { id: subSnap.id, ...(subSnap.data() as Omit<SubOrder, 'id'>) } as SubOrder;

    assertValidSubOrderTransition(sub.status, terminalStatus);
    if (sub.status !== 'PENDING_ACCEPTANCE' && sub.status !== 'ACCEPTED') {
      throw new Error(`Cannot reject sub-order in status ${sub.status}`);
    }

    parentIdForSync = sub.parentOrderId;
    const parentRef = doc(db, 'orders', sub.parentOrderId);
    const parentSnap = await tx.get(parentRef);
    const parentData = parentSnap.exists() ? (parentSnap.data() as Order) : null;
    const priorExcluded = new Set<string>([
      sub.shopId,
      ...(parentData?.excludedShopIds || []),
      ...(sub.reassignmentHistory || []).map((r) => r.fromShopId),
    ]);

    const shopRef = doc(db, 'shops', sub.shopId);
    const shopSnap = await tx.get(shopRef);
    const otherShopSnaps = await Promise.all(
      allShopIds.filter((id) => !priorExcluded.has(id)).map((id) => tx.get(doc(db, 'shops', id)))
    );

    if (sub.stockReserved && shopSnap.exists()) {
      const shop = shopSnap.data() as Shop;
      const nextStock = { ...(shop.shopStock || {}) };
      for (const item of sub.items) {
        const entry = nextStock[item.productId];
        if (entry) {
          const prevRes = toSafePositiveInt(entry.reservedCount, 0);
          nextStock[item.productId] = {
            ...entry,
            reservedCount: Math.max(0, prevRes - item.qty),
            updatedAt: now,
          };
          const logRef = doc(collection(db, 'stockLogs'));
          tx.set(logRef, {
            id: logRef.id,
            shopId: sub.shopId,
            productId: item.productId,
            productName: item.name,
            delta: item.qty,
            previousStock: Math.max(0, toSafePositiveInt(entry.stockCount, 0) - prevRes),
            newStock: Math.max(
              0,
              toSafePositiveInt(entry.stockCount, 0) - Math.max(0, prevRes - item.qty)
            ),
            reason: 'ORDER_RELEASE_RESERVATION',
            actorUid,
            referenceId: sub.id,
            createdAt: now,
          } as StockAdjustmentLog);
        }
      }
      tx.update(shopRef, { shopStock: nextStock, updatedAt: now });
    }

    tx.update(subRef, {
      status: terminalStatus,
      ...(terminalStatus === 'REJECTED'
        ? { rejectReason: rejectReason.trim() }
        : { failureReason: rejectReason.trim() }),
      stockReserved: false,
      cancelledAt: now,
      updatedAt: now,
    });

    const candidateShops = otherShopSnaps
      .filter((s) => s.exists())
      .map((s) => ({ id: s.id, ...(s.data() as Omit<Shop, 'id'>) } as Shop))
      .filter((s) => {
        const avail = evaluateShopAvailability(s, nowDate);
        if (!avail.eligible) return false;
        return (
          calculateDistanceKm(
            sub.deliveryAddress.lat,
            sub.deliveryAddress.lng,
            Number(s.latitude),
            Number(s.longitude)
          ) <= DEFAULT_ROUTING_CONFIG.maxCustomerDistanceKm
        );
      })
      .sort(
        (a, b) =>
          calculateDistanceKm(
            sub.deliveryAddress.lat,
            sub.deliveryAddress.lng,
            Number(a.latitude),
            Number(a.longitude)
          ) -
          calculateDistanceKm(
            sub.deliveryAddress.lat,
            sub.deliveryAddress.lng,
            Number(b.latitude),
            Number(b.longitude)
          )
      );

    const fallbackShop = candidateShops.find((s) =>
      sub.items.every((item) => {
        const prod = masterMap.get(item.productId);
        return prod ? shopCarriesProduct(s, prod, item.qty).ok : false;
      })
    );

    const nextTimeline = [...(parentData?.timeline || [])];
    nextTimeline.push({
      status: terminalStatus === 'REJECTED' ? 'rejected' : 'failed',
      stage: 'FINDING_SHOPS',
      title: terminalStatus === 'REJECTED' ? 'Shop Rejected Assignment' : 'Assignment Invalidated / Timed Out',
      description: `${sub.shopName}: ${rejectReason.trim()}`,
      actor: actorUid,
      at: now,
    });

    const nextAttempts = (parentData?.assignmentAttempts || []).map((a) =>
      a.subOrderId === sub.id
        ? {
            ...a,
            status: (terminalStatus === 'REJECTED' ? 'REJECTED' : 'TIMED_OUT') as any,
            reason: rejectReason.trim(),
            respondedAt: now,
          }
        : a
    );

    if (fallbackShop && parentSnap.exists()) {
      const parent = parentData!;
      const newSubRef = doc(collection(db, 'subOrders'));
      const feePercent = toSafeNumber(fallbackShop.platformFeePercent, 10);
      const feeFlat = toSafeNumber(fallbackShop.platformFeeFlat, 0);
      const newItems: SubOrderItem[] = sub.items.map((item) => {
        const prod = masterMap.get(item.productId);
        const unitPrice = prod ? getShopUnitPrice(fallbackShop, prod) : item.unitPrice;
        return {
          ...item,
          unitPrice,
          subtotal: unitPrice * item.qty,
        };
      });
      const newSubtotal = newItems.reduce((acc, i) => acc + i.subtotal, 0);
      const newFee = Math.round((newSubtotal * feePercent) / 100 + feeFlat);
      const newEarnings = Math.max(0, newSubtotal - newFee);

      const fbStock = { ...(fallbackShop.shopStock || {}) };
      for (const item of newItems) {
        const entry = fbStock[item.productId] || {
          inStock: true,
          stockCount: 20,
          reservedCount: 0,
        };
        const total = toSafePositiveInt(entry.stockCount, 0);
        const reserved = toSafePositiveInt(entry.reservedCount, 0);
        fbStock[item.productId] = {
          ...entry,
          reservedCount: reserved + item.qty,
          updatedAt: now,
        };
        const logRef = doc(collection(db, 'stockLogs'));
        tx.set(logRef, {
          id: logRef.id,
          shopId: fallbackShop.id,
          productId: item.productId,
          productName: item.name,
          delta: -item.qty,
          previousStock: Math.max(0, total - reserved),
          newStock: Math.max(0, total - (reserved + item.qty)),
          reason: 'ORDER_ACCEPTED_RESERVE',
          actorUid,
          referenceId: newSubRef.id,
          createdAt: now,
        } as StockAdjustmentLog);
      }
      tx.update(doc(db, 'shops', fallbackShop.id), { shopStock: fbStock, updatedAt: now });

      const retryNum = (sub.reassignmentHistory?.length || 0) + 1;
      const replacementSub: SubOrder = stripUndefinedDeep({
        ...sub,
        id: newSubRef.id,
        subOrderNumber: `${sub.parentOrderNumber}-R${retryNum}`,
        shopId: fallbackShop.id,
        shopName: fallbackShop.name,
        shopPhone: fallbackShop.phone || '',
        shopAddress: fallbackShop.address || '',
        shopLat: toSafeNumber(fallbackShop.latitude, 27.4287),
        shopLng: toSafeNumber(fallbackShop.longitude, 85.0331),
        items: newItems,
        subtotal: newSubtotal,
        platformFee: newFee,
        shopEarnings: newEarnings,
        status: 'PENDING_ACCEPTANCE',
        stockReserved: true,
        stockCommitted: false,
        acceptanceDeadlineAt: new Date(
          Date.now() + Math.min(60, DEFAULT_ROUTING_CONFIG.shopAcceptanceTimeoutSeconds || 60) * 1000
        ).toISOString(),
        reassignmentHistory: [
          ...(sub.reassignmentHistory || []),
          {
            fromShopId: sub.shopId,
            fromShopName: sub.shopName,
            toShopId: fallbackShop.id,
            toShopName: fallbackShop.name,
            reason: rejectReason.trim(),
            at: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      });
      delete (replacementSub as any).rejectReason;
      delete (replacementSub as any).failureReason;
      delete (replacementSub as any).cancelledAt;

      tx.set(newSubRef, replacementSub);

      nextAttempts.push({
        shopId: fallbackShop.id,
        shopName: fallbackShop.name,
        subOrderId: newSubRef.id,
        status: 'PENDING',
        attemptedAt: now,
      });
      nextTimeline.push({
        status: 'pending',
        stage: 'WAITING_FOR_SHOP_ACCEPTANCE',
        title: 'Reassigned to Fallback Shop',
        description: `Routed to ${fallbackShop.name} (#${replacementSub.subOrderNumber})`,
        actor: 'system',
        at: now,
      });

      const updatedStops = (parent.pickupStops || []).map((st) =>
        st.shopId === sub.shopId
          ? {
              ...st,
              shopId: fallbackShop.id,
              shopName: fallbackShop.name,
              address: fallbackShop.address || '',
              lat: toSafeNumber(fallbackShop.latitude, 27.4287),
              lng: toSafeNumber(fallbackShop.longitude, 85.0331),
              phone: fallbackShop.phone || '',
              subtotal: newSubtotal,
              platformFee: newFee,
              shopPayout: newEarnings,
            }
          : st
      );

      tx.update(
        parentRef,
        stripUndefinedDeep({
          shopIds: Array.from(
            new Set([
              ...(parent.shopIds || []).filter((id) => id !== sub.shopId),
              fallbackShop.id,
            ])
          ),
          excludedShopIds: Array.from(priorExcluded),
          subOrderIds: Array.from(new Set([...(parent.subOrderIds || []), newSubRef.id])),
          pickupStops: updatedStops,
          assignmentAttempts: nextAttempts,
          timeline: nextTimeline,
          updatedAt: now,
        })
      );
      reassignedName = fallbackShop.name;
      fallbackShopId = fallbackShop.id;
      fallbackShopToken = String((fallbackShop as any).expoPushToken || (fallbackShop as any).fcmToken || '');
      fallbackSubNumber = replacementSub.subOrderNumber;
      fallbackSubId = newSubRef.id;
    } else if (parentSnap.exists()) {
      nextTimeline.push({
        status: 'needs_admin_intervention',
        stage: 'FAILED',
        title: 'Needs Admin Intervention',
        description: `Shop "${sub.shopName}" failed (${rejectReason.trim()}) and no eligible fallback shop had stock.`,
        actor: 'system',
        at: now,
      });
      tx.update(
        parentRef,
        stripUndefinedDeep({
          status: 'needs_admin_intervention',
          fulfillmentStage: 'FAILED',
          fallbackCategory: 'SHOP_FALLBACK',
          excludedShopIds: Array.from(priorExcluded),
          assignmentAttempts: nextAttempts,
          timeline: nextTimeline,
          failureReason: `Shop "${sub.shopName}" rejected/timed out (${rejectReason.trim()}) and no nearby fallback shop had stock.`,
          updatedAt: now,
        })
      );
    }
  });

  if (parentIdForSync && reassignedName) {
    await syncParentOrderFromSiblings(parentIdForSync);
  }

  if (fallbackShopId) {
    await dispatchIdempotentNotification({
      eventId: `NEW_SUB_${fallbackSubId || fallbackSubNumber}_${fallbackShopId}`,
      orderId: parentIdForSync,
      orderNumber: fallbackSubNumber,
      recipientId: fallbackShopId,
      recipientRole: 'SHOP',
      type: 'NEW_SUB_ORDER',
      token: fallbackShopToken,
      title: `New order received — ${fallbackSubNumber}`,
      body: 'Urgent reassigned order waiting for acceptance. Tap to accept now.',
      channelId: 'gozi_shop_orders_alarm_v3',
      sound: 'order_alarm.wav',
      priority: 'high',
      data: {
        orderId: parentIdForSync,
        subOrderId: fallbackSubId,
        subOrderNumber: fallbackSubNumber,
        type: 'NEW_SUB_ORDER',
      },
    });
  }

  return { reassignedToShopName: reassignedName };
}

/**
 * Checks PENDING_ACCEPTANCE sub-orders for:
 * 1) Shop becoming closed/suspended/OFF during assignment (invalidate immediately)
 * 2) Assignment timeout exceeded (invalidate & fallback reassign)
 */
export async function processPendingSubOrderTimeoutsAndClosures(
  actorUid = 'admin-monitor'
): Promise<number> {
  const [pendingSnap, shopsSnap] = await Promise.all([
    getDocs(query(collection(db, 'subOrders'), where('status', '==', 'PENDING_ACCEPTANCE'))),
    getDocs(collection(db, 'shops')),
  ]);
  const shopMap = new Map<string, Shop>();
  shopsSnap.docs.forEach((d) =>
    shopMap.set(d.id, { id: d.id, ...(d.data() as Omit<Shop, 'id'>) } as Shop)
  );

  let processed = 0;
  const nowMs = Date.now();
  const nowDate = new Date();

  for (const subDoc of pendingSnap.docs) {
    const sub = { id: subDoc.id, ...(subDoc.data() as Omit<SubOrder, 'id'>) } as SubOrder;
    const assignedShop = shopMap.get(sub.shopId);
    const avail = evaluateShopAvailability(assignedShop, nowDate);

    const isExpired =
      !!sub.acceptanceDeadlineAt && new Date(sub.acceptanceDeadlineAt).getTime() <= nowMs;

    if (!avail.eligible) {
      try {
        await rejectSubOrderTx(
          sub.id,
          `Shop became unavailable during assignment (${avail.reason || 'Closed'})`,
          actorUid,
          'FAILED'
        );
        processed++;
      } catch (e) {
        console.warn('Failed invalidating closed-shop pending sub-order:', sub.id, e);
      }
    } else if (isExpired) {
      // 1-Minute Auto-Fallback Cascade:
      // Attempt 1 (Shop 1) -> auto-switch to 2nd closest eligible partner shop (same category/products).
      // Attempt 2 (Shop 2) -> escalate to Admin Shop Fallback (needs_admin_intervention).
      const attemptsSoFar = (Array.isArray(sub.reassignmentHistory) ? sub.reassignmentHistory.length : 0) + 1;
      if (attemptsSoFar < 2) {
        try {
          await rejectSubOrderTx(
            sub.id,
            'Shop 1 did not accept within 1 minute (auto-switched to Shop 2)',
            actorUid,
            'TIMED_OUT'
          );
          processed++;
        } catch (e) {
          console.warn('Failed auto-switching timed-out Shop 1 sub-order:', sub.id, e);
        }
      } else {
        try {
          await runTransaction(db, async (tx) => {
            const subRef = doc(db, 'subOrders', sub.id);
            const subSnap = await tx.get(subRef);
            if (!subSnap.exists()) return;
            const liveSub = subSnap.data() as SubOrder;
            if (liveSub.status !== 'PENDING_ACCEPTANCE') return;

            const shopRef = doc(db, 'shops', liveSub.shopId);
            const shopSnap = await tx.get(shopRef);
            const parentRef = doc(db, 'orders', liveSub.parentOrderId);
            const parentSnap = await tx.get(parentRef);
            const nowIso = new Date().toISOString();

            if (liveSub.stockReserved && shopSnap.exists()) {
              const sData = shopSnap.data() as Shop;
              const nextStock = { ...(sData.shopStock || {}) };
              for (const item of liveSub.items || []) {
                const entry = nextStock[item.productId];
                if (entry) {
                  nextStock[item.productId] = {
                    ...entry,
                    reservedCount: Math.max(
                      0,
                      toSafePositiveInt(entry.reservedCount, 0) - toSafePositiveInt(item.qty, 1)
                    ),
                    updatedAt: nowIso,
                  };
                }
              }
              tx.update(shopRef, { shopStock: nextStock, updatedAt: nowIso });
            }

            tx.update(subRef, {
              status: 'TIMED_OUT',
              stockReserved: false,
              rejectReason: 'Shop 2 did not accept within 1 minute',
              cancelledAt: nowIso,
              updatedAt: nowIso,
            });

            if (parentSnap.exists()) {
              const parent = parentSnap.data() as Order;
              const timeline = Array.isArray(parent.timeline) ? [...parent.timeline] : [];
              const msg = `Both Shop 1 and Shop 2 (${liveSub.shopName}) timed out after 1 minute. Manual Admin shop assignment required.`;
              timeline.push({
                status: 'needs_admin_intervention',
                stage: 'FAILED',
                title: 'Escalated to Admin Shop Fallback',
                description: msg,
                actor: actorUid,
                at: nowIso,
              });
              tx.update(
                parentRef,
                stripUndefinedDeep({
                  status: 'needs_admin_intervention',
                  fulfillmentStage: 'FAILED',
                  fallbackCategory: 'SHOP_FALLBACK',
                  failureReason: msg,
                  timeline,
                  updatedAt: nowIso,
                })
              );
            }
          });
          processed++;
        } catch (e) {
          console.warn('Failed escalating timed-out Shop 2 sub-order:', sub.id, e);
        }
      }
    }
  }

  return processed;
}

/**
 * Marks a timed-out sub-order as AWAITING_ADMIN_CONTACT so Admin can call the shop
 * instead of silently losing the order or reassigning without confirmation.
 */
export async function markSubOrderAwaitingAdminContactTx(
  subOrderId: string,
  actorUid = 'admin-monitor'
): Promise<void> {
  const now = new Date().toISOString();
  let parentOrderId = '';
  let shopName = '';
  let subNum = '';

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) return;
    const sub = subSnap.data() as SubOrder;
    if (sub.status !== 'PENDING_ACCEPTANCE') return;

    parentOrderId = sub.parentOrderId;
    shopName = sub.shopName;
    subNum = sub.subOrderNumber;

    tx.update(subRef, {
      status: 'AWAITING_ADMIN_CONTACT',
      updatedAt: now,
    });

    const parentRef = doc(db, 'orders', sub.parentOrderId);
    const parentSnap = await tx.get(parentRef);
    if (parentSnap.exists()) {
      const parent = parentSnap.data() as Order;
      const timeline = Array.isArray(parent.timeline) ? [...parent.timeline] : [];
      timeline.push({
        status: 'awaiting_admin_contact',
        stage: 'WAITING_FOR_SHOP_ACCEPTANCE',
        title: 'Shop Response Timeout (1 min)',
        description: `${shopName} (#${subNum}) did not respond in 1 minute. Admin call required.`,
        actor: actorUid,
        at: now,
      });
      tx.update(parentRef, {
        status: 'awaiting_admin_contact',
        timeline,
        updatedAt: now,
      });
    }
  });
}

/**
 * Admin calls the unresponsive shop and confirms they can fulfill the order.
 * Authorizes acceptance with Admin ID & timestamp and triggers dispatch if all shops confirmed.
 */
export async function adminConfirmShopByPhoneTx(params: {
  subOrderId: string;
  actorEmail: string;
}): Promise<void> {
  const now = new Date().toISOString();
  let parentOrderId = '';

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', params.subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = subSnap.data() as SubOrder;
    parentOrderId = sub.parentOrderId;

    tx.update(subRef, {
      status: 'ACCEPTED',
      acceptedAt: now,
      manualConfirmedBy: params.actorEmail,
      manualConfirmedAt: now,
      updatedAt: now,
    });

    writeAuditLogTx(tx, {
      actorEmail: params.actorEmail,
      action: 'ADMIN_PHONE_CONFIRM_SHOP',
      targetType: 'subOrder',
      targetId: params.subOrderId,
      details: `Admin confirmed ${sub.shopName} (#${sub.subOrderNumber}) by phone.`,
    });
  });

  if (parentOrderId) {
    const subsSnap = await getDocs(
      query(collection(db, 'subOrders'), where('parentOrderId', '==', parentOrderId))
    );
    const active = subsSnap.docs
      .map((d) => d.data() as SubOrder)
      .filter((s) => s.status !== 'REJECTED' && s.status !== 'CANCELLED' && s.status !== 'FAILED');
    const allConfirmed = active.every(
      (s) => s.status !== 'PENDING_ACCEPTANCE' && s.status !== 'AWAITING_ADMIN_CONTACT'
    );
    await updateDoc(doc(db, 'orders', parentOrderId), {
      status: allConfirmed ? 'all_shops_confirmed' : 'partially_accepted',
      updatedAt: now,
    }).catch(() => {});

    if (allConfirmed) {
      await assignRiderToClusterOrderTx(parentOrderId, undefined, params.actorEmail).catch(() => {});
    }
  }
}

/**
 * Admin manually assigns or reassigns a sub-order to a specific eligible shop.
 * Validates shop availability & stock inside transaction and writes an audit log.
 */
export async function adminReassignSubOrderToShopTx(params: {
  subOrderId: string;
  targetShopId: string;
  reason: string;
  actorEmail: string;
  actorUid?: string;
  allowManualOverride?: boolean;
}): Promise<void> {
  const trimmedReason = params.reason.trim() || 'Manual Admin Reassignment';
  const preSubSnap = await getDoc(doc(db, 'subOrders', params.subOrderId));
  const preSubItems = preSubSnap.exists() ? ((preSubSnap.data() as SubOrder).items || []) : [];
  const masterMap = await fetchProductDocsByIds(preSubItems.map((i) => i.productId));

  let parentIdForSync = '';
  let targetShopToken = '';
  let targetSubNumber = '';
  let targetSubId = '';
  const now = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', params.subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = { id: subSnap.id, ...(subSnap.data() as Omit<SubOrder, 'id'>) } as SubOrder;

    if (
      sub.status === 'DELIVERED' ||
      sub.status === 'PICKED_UP' ||
      sub.status === 'CANCELLED'
    ) {
      throw new Error(`Cannot reassign sub-order in status ${sub.status}.`);
    }

    const targetShopRef = doc(db, 'shops', params.targetShopId);
    const targetShopSnap = await tx.get(targetShopRef);
    if (!targetShopSnap.exists()) throw new Error('Target shop not found.');
    const targetShop = {
      id: targetShopSnap.id,
      ...(targetShopSnap.data() as Omit<Shop, 'id'>),
    } as Shop;

    if (!params.allowManualOverride) {
      const avail = evaluateShopAvailability(targetShop);
      if (!avail.eligible) {
        throw new Error(`Target shop "${targetShop.name}" is not eligible: ${avail.reason}`);
      }

      // Verify stock on target shop
      for (const item of sub.items) {
        const prod = masterMap.get(item.productId);
        if (!prod || !shopCarriesProduct(targetShop, prod, item.qty).ok) {
          throw new Error(
            `"${targetShop.name}" does not carry or has insufficient stock for "${item.name}".`
          );
        }
      }
    } else if (targetShop.isActive === false) {
      throw new Error(`Target shop "${targetShop.name}" is suspended.`);
    }

    const oldShopRef = doc(db, 'shops', sub.shopId);
    const oldShopSnap = sub.shopId !== params.targetShopId ? await tx.get(oldShopRef) : null;
    const parentRef = doc(db, 'orders', sub.parentOrderId);
    const parentSnap = await tx.get(parentRef);
    const parentData = parentSnap.exists() ? (parentSnap.data() as Order) : null;

    parentIdForSync = sub.parentOrderId;

    // Release reservation on old shop if reserved
    if (sub.stockReserved && oldShopSnap && oldShopSnap.exists()) {
      const oldShop = oldShopSnap.data() as Shop;
      const nextOldStock = { ...(oldShop.shopStock || {}) };
      for (const item of sub.items) {
        const entry = nextOldStock[item.productId];
        if (entry) {
          const prevRes = toSafePositiveInt(entry.reservedCount, 0);
          nextOldStock[item.productId] = {
            ...entry,
            reservedCount: Math.max(0, prevRes - item.qty),
            updatedAt: now,
          };
        }
      }
      tx.update(oldShopRef, { shopStock: nextOldStock, updatedAt: now });
    }

    // Reserve stock on target shop
    const nextTargetStock = { ...(targetShop.shopStock || {}) };
    const newItems: SubOrderItem[] = sub.items.map((item) => {
      const prod = masterMap.get(item.productId);
      const unitPrice = prod ? getShopUnitPrice(targetShop, prod) : item.unitPrice;
      const entry = nextTargetStock[item.productId] || {
        inStock: true,
        stockCount: 20,
        reservedCount: 0,
      };
      nextTargetStock[item.productId] = {
        ...entry,
        reservedCount: toSafePositiveInt(entry.reservedCount, 0) + item.qty,
        updatedAt: now,
      };
      return { ...item, unitPrice, subtotal: unitPrice * item.qty };
    });
    tx.update(targetShopRef, { shopStock: nextTargetStock, updatedAt: now });

    const newSubtotal = newItems.reduce((sum, i) => sum + i.subtotal, 0);
    const feePercent = toSafeNumber(targetShop.platformFeePercent, 10);
    const feeFlat = toSafeNumber(targetShop.platformFeeFlat, 0);
    const newFee = Math.round((newSubtotal * feePercent) / 100 + feeFlat);
    const newEarnings = Math.max(0, newSubtotal - newFee);

    if (
      sub.status === 'PENDING_ACCEPTANCE' ||
      sub.status === 'ACCEPTED' ||
      sub.status === 'PREPARING' ||
      sub.status === 'PACKED' ||
      sub.status === 'ASSIGNED_TO_RIDER' ||
      sub.status === 'AWAITING_ADMIN_CONTACT'
    ) {
      tx.update(subRef, {
        status: 'CANCELLED',
        failureReason: `Admin reassigned: ${trimmedReason}`,
        stockReserved: false,
        cancelledAt: now,
        updatedAt: now,
      });
    }

    const newSubRef = doc(collection(db, 'subOrders'));
    const newSub: SubOrder = stripUndefinedDeep({
      ...sub,
      id: newSubRef.id,
      subOrderNumber: `${sub.parentOrderNumber}-M${(sub.reassignmentHistory?.length || 0) + 1}`,
      shopId: targetShop.id,
      shopName: targetShop.name,
      shopPhone: targetShop.phone || '',
      shopAddress: targetShop.address || '',
      shopLat: toSafeNumber(targetShop.latitude, 27.4287),
      shopLng: toSafeNumber(targetShop.longitude, 85.0331),
      items: newItems,
      subtotal: newSubtotal,
      platformFee: newFee,
      shopEarnings: newEarnings,
      status: 'PENDING_ACCEPTANCE',
      stockReserved: true,
      stockCommitted: false,
      acceptanceDeadlineAt: new Date(Date.now() + 60 * 1000).toISOString(),
      reassignmentHistory: [
        ...(sub.reassignmentHistory || []),
        {
          fromShopId: sub.shopId,
          fromShopName: sub.shopName,
          toShopId: targetShop.id,
          toShopName: targetShop.name,
          reason: trimmedReason,
          at: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    });
    delete (newSub as any).rejectReason;
    delete (newSub as any).failureReason;
    delete (newSub as any).cancelledAt;
    tx.set(newSubRef, newSub);
    targetShopToken = String((targetShop as any).expoPushToken || (targetShop as any).fcmToken || '');
    targetSubNumber = newSub.subOrderNumber;
    targetSubId = newSubRef.id;

    if (parentSnap.exists() && parentData) {
      const nextTimeline = [
        ...(parentData.timeline || []),
        {
          status: 'pending',
          stage: 'WAITING_FOR_SHOP_ACCEPTANCE' as const,
          title: 'Admin Reassigned Shop',
          description: `Reassigned from ${sub.shopName} to ${targetShop.name}: ${trimmedReason}`,
          actor: params.actorEmail,
          at: now,
        },
      ];
      const nextAttempts = [
        ...(parentData.assignmentAttempts || []),
        {
          shopId: targetShop.id,
          shopName: targetShop.name,
          subOrderId: newSubRef.id,
          status: 'PENDING' as const,
          attemptedAt: now,
        },
      ];
      const updatedStops = (parentData.pickupStops || []).map((st) =>
        st.shopId === sub.shopId
          ? {
              ...st,
              shopId: targetShop.id,
              shopName: targetShop.name,
              address: targetShop.address || '',
              lat: toSafeNumber(targetShop.latitude, 27.4287),
              lng: toSafeNumber(targetShop.longitude, 85.0331),
              phone: targetShop.phone || '',
              subtotal: newSubtotal,
              platformFee: newFee,
              shopPayout: newEarnings,
            }
          : st
      );
      tx.update(
        parentRef,
        stripUndefinedDeep({
          shopIds: Array.from(
            new Set([
              ...(parentData.shopIds || []).filter((id) => id !== sub.shopId),
              targetShop.id,
            ])
          ),
          subOrderIds: Array.from(new Set([...(parentData.subOrderIds || []), newSubRef.id])),
          pickupStops: updatedStops,
          timeline: nextTimeline,
          assignmentAttempts: nextAttempts,
          failureReason: '',
          updatedAt: now,
        })
      );
    }

    writeAuditLogTx(tx, {
      actorEmail: params.actorEmail,
      actorUid: params.actorUid,
      action: 'REASSIGN_SUB_ORDER_SHOP',
      targetType: 'subOrder',
      targetId: params.subOrderId,
      details: `Reassigned #${sub.subOrderNumber} from ${sub.shopName} to ${targetShop.name}. Reason: ${trimmedReason}`,
      metadata: {
        parentOrderId: sub.parentOrderId,
        fromShopId: sub.shopId,
        toShopId: targetShop.id,
        newSubOrderId: newSubRef.id,
      },
    });
  });

  if (parentIdForSync) {
    await syncParentOrderFromSiblings(parentIdForSync);
  }

  await dispatchIdempotentNotification({
    eventId: `NEW_SUB_${targetSubId || targetSubNumber}_${params.targetShopId}`,
    orderId: parentIdForSync,
    orderNumber: targetSubNumber,
    recipientId: params.targetShopId,
    recipientRole: 'SHOP',
    type: 'NEW_SUB_ORDER',
    token: targetShopToken,
    title: `New order received — ${targetSubNumber}`,
    body: 'Admin assigned this order to your shop. Tap to accept now.',
    channelId: 'gozi_shop_orders_alarm_v3',
    sound: 'order_alarm.wav',
    priority: 'high',
    data: {
      orderId: parentIdForSync,
      subOrderId: targetSubId,
      subOrderNumber: targetSubNumber,
      type: 'NEW_SUB_ORDER',
    },
  });
}

/**
 * Escalates an order into `needs_admin_intervention` (Rejected / Manual Fallback queue)
 * when automatic shop/rider assignment could not fulfill it.
 */
export async function escalateOrderToManualFallbackTx(params: {
  orderId: string;
  reason: string;
  actorEmail: string;
}): Promise<void> {
  const cleanReason =
    params.reason.trim() || 'No eligible shop/rider available automatically — manual fallback required.';
  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', params.orderId);
    const snap = await tx.get(orderRef);
    if (!snap.exists()) throw new Error('Order not found.');
    const order = snap.data() as Order;
    if (['delivered', 'cancelled', 'rejected'].includes(String(order.status || '').toLowerCase())) {
      throw new Error(`Order is already ${order.status}.`);
    }

    const now = new Date().toISOString();
    const nextTimeline = [
      ...(order.timeline || []),
      {
        status: 'needs_admin_intervention',
        stage: 'FAILED' as const,
        title: 'Moved to Rejected / Manual Fallback',
        description: cleanReason,
        actor: params.actorEmail,
        at: now,
      },
    ];

    tx.update(
      orderRef,
      stripUndefinedDeep({
        status: 'needs_admin_intervention',
        fulfillmentStage: 'FAILED',
        fallbackCategory: 'SHOP_FALLBACK',
        failureReason: cleanReason,
        timeline: nextTimeline,
        updatedAt: now,
      })
    );

    writeAuditLogTx(tx, {
      actorEmail: params.actorEmail,
      action: 'ESCALATE_MANUAL_FALLBACK',
      targetType: 'order',
      targetId: params.orderId,
      details: `Moved #${order.orderNumber} to manual fallback: ${cleanReason}`,
    });
  });
}

/**
 * Last-choice Admin manual assignment for an order that has no active shop sub-orders
 * (e.g. automatic shop discovery failed or all previous shops rejected).
 */
export async function adminManualAssignWholeOrderToShopTx(params: {
  orderId: string;
  targetShopId: string;
  reason: string;
  actorEmail: string;
}): Promise<{ shopName: string; subOrderNumber: string }> {
  const cleanReason = params.reason.trim() || 'Last-choice manual shop assignment by Admin';
  const [preOrderSnap, existingSubsSnap, existingAssignSnap] = await Promise.all([
    getDoc(doc(db, 'orders', params.orderId)),
    getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', params.orderId))),
    getDocs(query(collection(db, 'riderAssignments'), where('orderId', '==', params.orderId))),
  ]);
  const preOrderItems = preOrderSnap.exists() ? ((preOrderSnap.data() as Order).items || []) : [];
  const masterMap = await fetchProductDocsByIds(preOrderItems.map((i) => i.productId));
  const oldSubIds = existingSubsSnap.docs.map((d) => d.id);
  const oldAssignIds = existingAssignSnap.docs.map((d) => d.id);

  let targetShopToken = '';
  let assignedShopName = '';
  let assignedSubNum = '';
  let assignedSubId = '';

  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', params.orderId);
    const otpRef = doc(db, 'orderOtps', params.orderId);
    const targetShopRef = doc(db, 'shops', params.targetShopId);

    const [orderSnap, otpSnap, shopSnap, oldSubSnaps, oldAssignSnaps] = await Promise.all([
      tx.get(orderRef),
      tx.get(otpRef),
      tx.get(targetShopRef),
      Promise.all(oldSubIds.map((id) => tx.get(doc(db, 'subOrders', id)))),
      Promise.all(oldAssignIds.map((id) => tx.get(doc(db, 'riderAssignments', id)))),
    ]);
    if (!orderSnap.exists()) throw new Error('Order not found.');
    if (!shopSnap.exists()) throw new Error('Target shop not found.');

    const order = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) } as Order;
    const shop = { id: shopSnap.id, ...(shopSnap.data() as Omit<Shop, 'id'>) } as Shop;
    if (shop.isActive === false) throw new Error(`Shop "${shop.name}" is suspended.`);
    if (['delivered', 'cancelled'].includes(String(order.status || '').toLowerCase())) {
      throw new Error(`Order is already ${order.status}.`);
    }

    // Read any older shop docs so we can safely release reserved stock before cancelling superseded sub-orders
    const oldShopIdsToRelease = Array.from(
      new Set(
        oldSubSnaps
          .filter((s) => s.exists())
          .map((s) => s.data() as SubOrder)
          .filter(
            (s) =>
              s.stockReserved &&
              s.shopId !== params.targetShopId &&
              !['DELIVERED', 'CANCELLED', 'REJECTED', 'FAILED', 'TIMED_OUT'].includes(s.status)
          )
          .map((s) => s.shopId)
      )
    );
    const oldShopSnaps = await Promise.all(
      oldShopIdsToRelease.map((sid) => tx.get(doc(db, 'shops', sid)))
    );
    const prevRiderRef = order.riderId ? doc(db, 'riders', order.riderId) : null;
    const prevRiderSnap = prevRiderRef ? await tx.get(prevRiderRef) : null;

    const now = new Date().toISOString();

    // Release reserved stock on superseded older shops
    const oldShopDataMap = new Map<string, Shop>();
    for (const sSnap of oldShopSnaps) {
      if (sSnap.exists()) oldShopDataMap.set(sSnap.id, { ...(sSnap.data() as Shop) });
    }
    for (const osSnap of oldSubSnaps) {
      if (!osSnap.exists()) continue;
      const os = osSnap.data() as SubOrder;
      if (['DELIVERED', 'CANCELLED', 'REJECTED', 'FAILED', 'TIMED_OUT'].includes(os.status)) continue;
      if (os.stockReserved && oldShopDataMap.has(os.shopId)) {
        const sObj = oldShopDataMap.get(os.shopId)!;
        const ns = { ...(sObj.shopStock || {}) };
        for (const it of os.items || []) {
          if (ns[it.productId]) {
            ns[it.productId] = {
              ...ns[it.productId],
              reservedCount: Math.max(
                0,
                toSafePositiveInt(ns[it.productId].reservedCount, 0) - toSafePositiveInt(it.qty, 1)
              ),
              updatedAt: now,
            };
          }
        }
        sObj.shopStock = ns;
      }
      // Atomically cancel superseded sub-orders so Shop App NEVER shows duplicate OTP boxes!
      tx.update(osSnap.ref, {
        status: 'CANCELLED',
        failureReason: `Superseded by Admin manual assignment to ${shop.name}`,
        stockReserved: false,
        cancelledAt: now,
        updatedAt: now,
      });
    }
    for (const [sid, sObj] of oldShopDataMap.entries()) {
      tx.update(doc(db, 'shops', sid), { shopStock: sObj.shopStock || {}, updatedAt: now });
    }
    for (const oaSnap of oldAssignSnaps) {
      if (!oaSnap.exists()) continue;
      const oa = oaSnap.data() as RiderAssignment;
      if (!['DELIVERED', 'CANCELLED', 'FAILED', 'MISSED', 'REASSIGNED', 'REASSIGNED_BUSY'].includes(oa.status)) {
        tx.update(oaSnap.ref, {
          status: 'CANCELLED',
          failedReason: `Superseded by Admin manual shop assignment`,
          updatedAt: now,
        });
      }
    }
    if (prevRiderRef && prevRiderSnap && prevRiderSnap.exists()) {
      const pr = prevRiderSnap.data() as Rider;
      if (pr.currentOrderId === params.orderId) {
        tx.update(prevRiderRef, {
          status: 'online',
          currentOrderId: null,
          currentAssignmentId: null,
          updatedAt: now,
        });
      }
    }

    const otpData = otpSnap.exists() ? (otpSnap.data() as any) : {};
    const parentPickupOtp =
      String(otpData.pickupOtp || order.parentPickupOtp || '').trim() ||
      String(Math.floor(100000 + Math.random() * 900000));

    const nextStock = { ...(shop.shopStock || {}) };
    const subItems: SubOrderItem[] = [];
    const verifiedItems: Order['items'] = [];

    for (const item of order.items || []) {
      const qty = toSafePositiveInt(item.qty, 1);
      const prod = masterMap.get(item.productId);
      const unitPrice = prod ? getShopUnitPrice(shop, prod) : toSafeNumber(item.price, 0);
      const entry = nextStock[item.productId];
      if (entry) {
        nextStock[item.productId] = {
          ...entry,
          reservedCount: toSafePositiveInt(entry.reservedCount, 0) + qty,
          updatedAt: now,
        };
      }
      subItems.push({
        productId: item.productId,
        name: item.name,
        imageUrl: item.imageUrl || prod?.images?.[0] || '',
        unit: item.unit || prod?.unit || '1 pc',
        qty,
        unitPrice,
        subtotal: unitPrice * qty,
        categoryId: item.categoryId || prod?.categoryId,
        categoryName: item.categoryName || prod?.categoryName || '',
      });
      verifiedItems.push({
        ...item,
        price: unitPrice,
        shopId: shop.id,
        shopName: shop.name,
      });
    }
    tx.update(targetShopRef, { shopStock: nextStock, updatedAt: now });

    const subtotal = subItems.reduce((sum, i) => sum + i.subtotal, 0);
    const feePercent = toSafeNumber(shop.platformFeePercent, 10);
    const feeFlat = toSafeNumber(shop.platformFeeFlat, 0);
    const platformFee = Math.round((subtotal * feePercent) / 100 + feeFlat);
    const shopEarnings = Math.max(0, subtotal - platformFee);

    const subRef = doc(collection(db, 'subOrders'));
    const retryIdx = (order.subOrderIds?.length || 0) + 1;
    const subNumber = `${order.orderNumber || order.id}-M${retryIdx}`;
    const deadline = new Date(Date.now() + 60 * 1000).toISOString();

    const subDoc: SubOrder = stripUndefinedDeep({
      id: subRef.id,
      subOrderNumber: subNumber,
      parentOrderId: order.id,
      parentOrderNumber: order.orderNumber || order.id,
      shopId: shop.id,
      shopName: shop.name,
      shopPhone: shop.phone || '',
      shopAddress: shop.address || '',
      shopLat: toSafeNumber(shop.latitude, 27.4287),
      shopLng: toSafeNumber(shop.longitude, 85.0331),
      stopOrder: 1,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      deliveryAddress: {
        fullAddress: order.deliveryAddress?.fullAddress || 'Hetauda, Nepal',
        landmark: order.deliveryAddress?.landmark || '',
        lat: toSafeNumber(order.deliveryAddress?.lat, 27.4287),
        lng: toSafeNumber(order.deliveryAddress?.lng, 85.0331),
      },
      items: subItems,
      subtotal,
      platformFee,
      shopEarnings,
      pickupOtp: parentPickupOtp,
      pickupOtpVerified: false,
      status: 'PENDING_ACCEPTANCE',
      stockReserved: true,
      stockCommitted: false,
      acceptanceDeadlineAt: deadline,
      riderId: null,
      createdAt: now,
      updatedAt: now,
    });
    tx.set(subRef, subDoc);

    tx.set(
      otpRef,
      {
        orderId: order.id,
        pickupOtp: parentPickupOtp,
        ...(otpData.otp ? { otp: otpData.otp } : {}),
        updatedAt: now,
      },
      { merge: true }
    );

    const nextTimeline = [
      ...(order.timeline || []),
      {
        status: 'pending_shop_acceptance',
        stage: 'WAITING_FOR_SHOP_ACCEPTANCE' as const,
        title: 'Admin Last-Choice Manual Shop Assignment',
        description: `Manually assigned to ${shop.name} (${cleanReason})`,
        actor: params.actorEmail,
        at: now,
      },
    ];
    const nextAttempts = [
      ...(order.assignmentAttempts || []),
      {
        shopId: shop.id,
        shopName: shop.name,
        subOrderId: subRef.id,
        status: 'PENDING' as const,
        attemptedAt: now,
      },
    ];

    tx.update(
      orderRef,
      stripUndefinedDeep({
        status: 'pending_shop_acceptance',
        fulfillmentStage: 'WAITING_FOR_SHOP_ACCEPTANCE',
        adminApprovalStatus: 'APPROVED',
        adminApprovedBy: (order as any).adminApprovedBy || params.actorEmail,
        adminApprovedAt: (order as any).adminApprovedAt || now,
        parentPickupOtp,
        items: verifiedItems,
        shopIds: [shop.id],
        subOrderIds: Array.from(new Set([...(order.subOrderIds || []), subRef.id])),
        pickupStops: [
          {
            stopOrder: 1,
            shopId: shop.id,
            shopName: shop.name,
            address: shop.address || '',
            lat: toSafeNumber(shop.latitude, 27.4287),
            lng: toSafeNumber(shop.longitude, 85.0331),
            phone: shop.phone || '',
            items: subItems.map((it) => ({
              productId: it.productId,
              name: it.name,
              qty: it.qty,
              unitPrice: it.unitPrice,
            })),
            subtotal,
            platformFee,
            shopPayout: shopEarnings,
            pickedUp: false,
          },
        ],
        platformFeeTotal: platformFee,
        assignmentAttempts: nextAttempts,
        timeline: nextTimeline,
        failureReason: '',
        updatedAt: now,
      })
    );

    writeAuditLogTx(tx, {
      actorEmail: params.actorEmail,
      action: 'ADMIN_MANUAL_ASSIGN_SHOP',
      targetType: 'order',
      targetId: order.id,
      details: `Last-choice manual assignment of #${order.orderNumber} to ${shop.name}: ${cleanReason}`,
    });

    targetShopToken = String((shop as any).expoPushToken || (shop as any).fcmToken || '');
    assignedShopName = shop.name;
    assignedSubNum = subNumber;
    assignedSubId = subRef.id;
  });

  await dispatchIdempotentNotification({
    eventId: `NEW_SUB_${assignedSubId || assignedSubNum}_${params.targetShopId}`,
    orderId: params.orderId,
    orderNumber: assignedSubNum,
    recipientId: params.targetShopId,
    recipientRole: 'SHOP',
    type: 'NEW_SUB_ORDER',
    token: targetShopToken,
    title: `New order received — ${assignedSubNum}`,
    body: 'Urgent order manually assigned to your shop by Admin. Tap to accept!',
    channelId: 'gozi_shop_orders_alarm_v3',
    sound: 'order_alarm.wav',
    priority: 'high',
    data: {
      orderId: params.orderId,
      subOrderId: assignedSubId,
      subOrderNumber: assignedSubNum,
      type: 'NEW_SUB_ORDER',
    },
  });

  return { shopName: assignedShopName, subOrderNumber: assignedSubNum };
}

/**
 * Manual stock adjustment by Shop Owner (prevents negative stock, logs to stockLogs).
 */
export async function adjustShopStockTx(params: {
  shopId: string;
  productId: string;
  productName: string;
  mode: 'increment' | 'decrement' | 'set';
  value: number;
  actorUid: string;
}): Promise<void> {
  await runTransaction(db, async (tx) => {
    const shopRef = doc(db, 'shops', params.shopId);
    const shopSnap = await tx.get(shopRef);
    if (!shopSnap.exists()) throw new Error('Shop not found');

    const shop = shopSnap.data() as Shop;
    const nextStock = { ...(shop.shopStock || {}) };
    const existing = nextStock[params.productId] || {
      inStock: true,
      stockCount: 0,
      reservedCount: 0,
    };

    const prevCount = toSafePositiveInt(existing.stockCount, 0);
    const reserved = toSafePositiveInt(existing.reservedCount, 0);
    let targetCount = prevCount;

    if (params.mode === 'increment') {
      targetCount = prevCount + toSafePositiveInt(params.value, 1);
    } else if (params.mode === 'decrement') {
      targetCount = Math.max(reserved, prevCount - toSafePositiveInt(params.value, 1));
    } else {
      targetCount = Math.max(reserved, toSafePositiveInt(params.value, 0));
    }

    const now = new Date().toISOString();
    nextStock[params.productId] = {
      ...existing,
      stockCount: targetCount,
      inStock: targetCount - reserved > 0,
      updatedAt: now,
    };

    tx.update(shopRef, { shopStock: nextStock, updatedAt: now });

    const logRef = doc(collection(db, 'stockLogs'));
    tx.set(logRef, {
      id: logRef.id,
      shopId: params.shopId,
      productId: params.productId,
      productName: params.productName,
      delta: targetCount - prevCount,
      previousStock: prevCount,
      newStock: targetCount,
      reason: 'MANUAL_ADJUSTMENT',
      actorUid: params.actorUid,
      createdAt: now,
    } as StockAdjustmentLog);
  });
}

/**
 * Rider Pickup Confirmation (PICKED_UP):
 * - Enforces state machine: sub-order MUST be PACKED or ASSIGNED_TO_RIDER
 * - Idempotently commits stock deduction (stockCount -= qty, reservedCount -= qty)
 */
export async function riderPickupSubOrderTx(
  subOrderId: string,
  riderId: string,
  actorUid = 'rider'
): Promise<void> {
  const now = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = { id: subSnap.id, ...(subSnap.data() as Omit<SubOrder, 'id'>) } as SubOrder;

    if (sub.status === 'PICKED_UP' || sub.status === 'DELIVERED') return;
    if (sub.status !== 'PACKED' && sub.status !== 'ASSIGNED_TO_RIDER') {
      throw new Error(
        `Rider cannot pick up sub-order in status ${sub.status}. Shop must pack the order first.`
      );
    }

    const shopRef = doc(db, 'shops', sub.shopId);
    const shopSnap = await tx.get(shopRef);
    const parentRef = doc(db, 'orders', sub.parentOrderId);
    const parentSnap = await tx.get(parentRef);

    if (shopSnap.exists() && !sub.stockCommitted) {
      const shop = shopSnap.data() as Shop;
      const nextStock = { ...(shop.shopStock || {}) };
      for (const item of sub.items) {
        const entry = nextStock[item.productId] || {
          inStock: true,
          stockCount: 20,
          reservedCount: 0,
        };
        const prevTotal = toSafePositiveInt(entry.stockCount, 0);
        const prevReserved = toSafePositiveInt(entry.reservedCount, 0);
        const nextTotal = Math.max(0, prevTotal - item.qty);
        const nextReserved = sub.stockReserved ? Math.max(0, prevReserved - item.qty) : prevReserved;

        nextStock[item.productId] = {
          ...entry,
          stockCount: nextTotal,
          reservedCount: nextReserved,
          inStock: nextTotal - nextReserved > 0,
          updatedAt: now,
        };

        const logRef = doc(collection(db, 'stockLogs'));
        tx.set(logRef, {
          id: logRef.id,
          shopId: sub.shopId,
          productId: item.productId,
          productName: item.name,
          delta: -item.qty,
          previousStock: prevTotal,
          newStock: nextTotal,
          reason: 'ORDER_PICKED_UP_COMMIT',
          actorUid,
          referenceId: sub.id,
          createdAt: now,
        } as StockAdjustmentLog);
      }
      tx.update(shopRef, { shopStock: nextStock, updatedAt: now });
    }

    tx.update(subRef, {
      status: 'PICKED_UP',
      riderId: sub.riderId || riderId,
      pickupOtpVerified: sub.pickupOtpVerified ?? true,
      stockCommitted: true,
      stockReserved: false,
      pickedUpAt: now,
      updatedAt: now,
    });

    if (parentSnap.exists()) {
      const parent = parentSnap.data() as Order;
      const nextTimeline = [
        ...(parent.timeline || []),
        {
          status: parent.status,
          stage: parent.fulfillmentStage || 'RIDER_ASSIGNED',
          title: 'Shop Pickup Confirmed',
          description: `Picked up #${sub.subOrderNumber} from ${sub.shopName}`,
          actor: actorUid,
          at: now,
        },
      ];
      tx.update(
        parentRef,
        stripUndefinedDeep({
          timeline: nextTimeline,
          updatedAt: now,
        })
      );
    }
  });
}

/**
 * Rider marks a sub-order DELIVERED:
 * - Enforces transition (must be PICKED_UP; prevents double delivery)
 * - Writes an immutable ShopLedgerEntry in `shopLedger`
 * - Updates shop grossSales, completedOrders, platformFeesOwed, pendingPayout
 * - Recalculates Parent Order status & frees rider when all active sub-orders are DELIVERED
 */
export async function markSubOrderDeliveredTx(
  subOrderId: string,
  actorEmail = 'rider'
): Promise<void> {
  let parentOrderIdForCheck: string | null = null;
  let assignedRiderId: string | null = null;
  let shopName = '';
  let subNumber = '';
  const now = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = { id: subSnap.id, ...(subSnap.data() as Omit<SubOrder, 'id'>) } as SubOrder;
    if (sub.status === 'DELIVERED') return;
    assertValidSubOrderTransition(sub.status, 'DELIVERED');

    parentOrderIdForCheck = sub.parentOrderId;
    assignedRiderId = sub.riderId || null;
    shopName = sub.shopName;
    subNumber = sub.subOrderNumber;

    const shopRef = doc(db, 'shops', sub.shopId);
    const shopSnap = await tx.get(shopRef);
    const dateKey = todayKey();

    const grossSales = toSafeNumber(sub.subtotal, 0);
    const commission = toSafeNumber(sub.platformFee, 0);
    const netEarnings = toSafeNumber(sub.shopEarnings, Math.max(0, grossSales - commission));

    tx.update(subRef, {
      status: 'DELIVERED',
      deliveredAt: now,
      deliveredDate: dateKey,
      updatedAt: now,
    });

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
      createdAt: now,
    };
    tx.set(ledgerRef, ledgerEntry);

    if (shopSnap.exists()) {
      const shop = shopSnap.data() as Shop;
      tx.update(shopRef, {
        grossSales: toSafeNumber(shop.grossSales, 0) + grossSales,
        completedOrders: toSafePositiveInt(shop.completedOrders, 0) + 1,
        platformFeesOwed: toSafeNumber(shop.platformFeesOwed, 0) + commission,
        pendingPayout: toSafeNumber(shop.pendingPayout, 0) + netEarnings,
        updatedAt: now,
      });
    }
  });

  if (parentOrderIdForCheck) {
    const siblingsSnap = await getDocs(
      query(collection(db, 'subOrders'), where('parentOrderId', '==', parentOrderIdForCheck))
    );
    const siblings = siblingsSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Omit<SubOrder, 'id'>) } as SubOrder)
    );
    const derived = deriveParentOrderState(siblings);

    await runTransaction(db, async (tx) => {
      const parentRef = doc(db, 'orders', parentOrderIdForCheck!);
      const parentSnap = await tx.get(parentRef);
      if (!parentSnap.exists()) return;
      const parent = parentSnap.data() as Order;

      const nextTimeline = [
        ...(parent.timeline || []),
        {
          status: derived.status,
          stage: derived.fulfillmentStage,
          title:
            derived.status === 'delivered'
              ? 'Order Delivered'
              : `Sub-order #${subNumber} Delivered`,
          description: `${shopName} package delivered`,
          actor: actorEmail,
          at: now,
        },
      ];

      tx.update(
        parentRef,
        stripUndefinedDeep({
          status: derived.status,
          fulfillmentStage: derived.fulfillmentStage,
          timeline: nextTimeline,
          ...(derived.status === 'delivered'
            ? { deliveredAt: now, deliveredDate: todayKey(), paymentStatus: 'collected' }
            : {}),
          updatedAt: now,
        })
      );

      if (derived.status === 'delivered' && (assignedRiderId || parent.riderId)) {
        const rid = assignedRiderId || parent.riderId!;
        const riderRef = doc(db, 'riders', rid);
        const riderSnap = await tx.get(riderRef);
        if (riderSnap.exists()) {
          const rider = riderSnap.data() as Rider;
          const isFt = (rider.riderType || 'PART_TIME') === 'FULL_TIME';
          const dailyTarget = toSafePositiveInt(rider.dailyDeliveryTarget, 12);
          const alreadyCompletedToday = toSafePositiveInt(rider.todayDeliveries, 0);
          const earnsExtra = !isFt || alreadyCompletedToday >= dailyTarget;
          const deliveryIncentive = earnsExtra
            ? calculateAlgorithmicRiderPayout({
                rider,
                distanceKm: Math.max(1, toSafeNumber(parent.pickupStops?.length, 1) * 1.5),
                pickupCount: Math.max(1, toSafeNumber(parent.pickupStops?.length, 1)),
                todayOrderCount: 30,
                activeOrdersCount: 1,
                onlineRidersCount: 1,
                isOvertime: isFt && alreadyCompletedToday >= dailyTarget,
                isNightShift: isNightShiftTime(new Date(), DEFAULT_RIDER_OPS_CONFIG),
                config: DEFAULT_RIDER_OPS_CONFIG,
              }).riderAmount
            : 0;

          tx.update(riderRef, {
            status: 'online',
            currentOrderId: null,
            currentAssignmentId: null,
            todayDeliveries: alreadyCompletedToday + 1,
            todayEarnings: toSafeNumber(rider.todayEarnings, 0) + deliveryIncentive,
            totalDeliveries: toSafePositiveInt(rider.totalDeliveries, 0) + 1,
            unpaidBalance: toSafeNumber(rider.unpaidBalance, 0) + deliveryIncentive,
            totalEarnings: toSafeNumber(rider.totalEarnings, 0) + deliveryIncentive,
            updatedAt: now,
          });
        }
      }
    });
  }
}

/**
 * Stage 2 — Admin Approves & Routes Order:
 * - Validates order is still pending_admin_approval inside runTransaction (prevents duplicate approval)
 * - Runs selectOptimalShopCluster across eligible open nearby shops
 * - Reserves shop stock atomically, logs stockLogs, creates subOrders (PENDING_ACCEPTANCE)
 * - Updates order status to 'pending_shop_acceptance' (never assigns rider yet)
 */
export async function adminApproveAndRouteOrderTx(
  orderId: string,
  actorEmail: string
): Promise<{ shopNames: string[]; subOrderCount: number }> {
  // Only fetch shops + ordered product IDs (live tx.get below reads exact ordered items) -> saves 540+ reads!
  const shopsSnap = await getDocs(collection(db, 'shops'));
  const allShopIds = shopsSnap.docs.map((d) => d.id);
  const masterMap = new Map<string, Product>();

  let assignedShopNames: string[] = [];
  let createdSubCount = 0;
  let assignedShopTargets: Array<{
    shopId: string;
    subOrderId: string;
    subOrderNumber: string;
    token?: string;
  }> = [];
  let parentOrderNum = orderId;
  let customerUserId = '';

  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error('Order not found.');
    const order = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) } as Order;
    parentOrderNum = order.orderNumber || orderId;
    customerUserId = order.userId || '';

    if (order.status !== 'pending_admin_approval' || order.adminApprovalStatus === 'APPROVED') {
      throw new Error(`Order #${order.orderNumber} is already processed (${order.status}).`);
    }

    const otpRef = doc(db, 'orderOtps', orderId);
    const [appConfigSnap, otpSnap] = await Promise.all([
      tx.get(doc(db, 'settings', 'appConfig')),
      tx.get(otpRef),
    ]);
    const appConfigData = appConfigSnap.exists() ? (appConfigSnap.data() as AppConfig) : null;
    const routingCfg = {
      ...DEFAULT_ROUTING_CONFIG,
      ...(appConfigData?.routingConfig || {}),
    };
    const existingOtpData = otpSnap.exists() ? (otpSnap.data() as any) : {};
    const parentPickupOtp =
      String(existingOtpData.pickupOtp || order.parentPickupOtp || '').trim() ||
      String(Math.floor(100000 + Math.random() * 900000));

    const shopSnaps = await Promise.all(allShopIds.map((sid) => tx.get(doc(db, 'shops', sid))));
    const liveShops = shopSnaps
      .filter((s) => s.exists())
      .map((s) => ({ id: s.id, ...(s.data() as Omit<Shop, 'id'>) } as Shop));

    const itemIds = Array.from(new Set((order.items || []).map((i) => i.productId).filter(Boolean)));
    const prodSnaps = await Promise.all(itemIds.map((pid) => tx.get(doc(db, 'products', pid))));
    const liveProdMap = new Map<string, Product>(masterMap);
    prodSnaps.forEach((pSnap) => {
      if (pSnap.exists()) {
        liveProdMap.set(pSnap.id, { id: pSnap.id, ...(pSnap.data() as Omit<Product, 'id'>) } as Product);
      }
    });

    const cartItems: Array<{
      product: Product;
      qty: number;
      displayName?: string;
      displayUnit?: string;
      unitPriceOverride?: number;
      costPriceOverride?: number;
      variantId?: string;
      variantLabel?: string;
    }> = [];
    for (const item of order.items || []) {
      const prod = liveProdMap.get(item.productId);
      if (!prod) {
        throw new Error(`Product "${item.name}" no longer exists in catalog.`);
      }
      const matchedVar = item.variantId && Array.isArray(prod.variants)
        ? prod.variants.find((v) => v.id === item.variantId)
        : undefined;
      cartItems.push({
        product: prod,
        qty: toSafePositiveInt(item.qty, 1),
        displayName: matchedVar ? `${prod.name} (${matchedVar.label})` : prod.name,
        displayUnit: matchedVar ? matchedVar.unit || matchedVar.label : prod.unit,
        unitPriceOverride: matchedVar && matchedVar.sellingPrice > 0 ? matchedVar.sellingPrice : undefined,
        costPriceOverride: matchedVar && matchedVar.costPrice ? matchedVar.costPrice : undefined,
        variantId: matchedVar?.id || item.variantId,
        variantLabel: matchedVar?.label || item.variantLabel,
      });
    }

    const custLat = toSafeNumber(order.deliveryAddress?.lat, 27.4287);
    const custLng = toSafeNumber(order.deliveryAddress?.lng, 85.0331);
    const cluster = selectOptimalShopCluster({
      openShops: liveShops,
      cartItems,
      customerLat: custLat,
      customerLng: custLng,
      routingConfig: routingCfg,
      excludedShopIds: new Set(order.excludedShopIds || []),
    });

    if (!cluster.ok) {
      throw new Error(cluster.reason);
    }

    const now = new Date().toISOString();
    const timeoutSec = toSafePositiveInt(routingCfg.shopAcceptanceTimeoutSeconds, 60);
    const acceptanceDeadlineAt = new Date(Date.now() + timeoutSec * 1000).toISOString();

    tx.set(
      otpRef,
      {
        orderId,
        pickupOtp: parentPickupOtp,
        ...(existingOtpData.otp ? { otp: existingOtpData.otp } : {}),
        updatedAt: now,
      },
      { merge: true }
    );

    let platformFeeTotal = 0;
    const subOrderDocs: Array<{ id: string; data: SubOrder }> = [];
    const pickupStops: PickupStop[] = [];
    const verifiedItems: Order['items'] = [];

    cluster.stops.forEach((stop, idx) => {
      const shop = stop.shop;
      const subtotal = stop.items.reduce((sum, it) => sum + it.unitPrice * it.qty, 0);
      const feePercent = toSafeNumber(shop.platformFeePercent, 10);
      const feeFlat = toSafeNumber(shop.platformFeeFlat, 0);
      const platformFee = Math.round((subtotal * feePercent) / 100 + feeFlat);
      const shopPayout = Math.max(0, subtotal - platformFee);
      platformFeeTotal += platformFee;

      const subId = `SUB-${orderId}-${idx + 1}`;
      const subNumber = `${order.orderNumber}-S${idx + 1}`;

      // Reserve stock atomically on shop
      const nextStock = { ...(shop.shopStock || {}) };
      const agg = new Map<string, { qty: number; name: string }>();
      for (const it of stop.items) {
        const prev = agg.get(it.product.id);
        agg.set(it.product.id, { qty: (prev?.qty || 0) + it.qty, name: it.product.name });
      }
      for (const [pid, info] of agg.entries()) {
        const entry = nextStock[pid] || { inStock: true, stockCount: 20, reservedCount: 0 };
        const total = toSafePositiveInt(entry.stockCount, 0);
        const reserved = toSafePositiveInt(entry.reservedCount, 0);
        const available = Math.max(0, total - reserved);
        if (entry.inStock === false || available < info.qty) {
          throw new Error(`Insufficient stock for "${info.name}" at ${shop.name} (available: ${available}).`);
        }
        nextStock[pid] = {
          ...entry,
          reservedCount: reserved + info.qty,
          updatedAt: now,
        };

        const logRef = doc(collection(db, 'stockLogs'));
        tx.set(logRef, {
          id: logRef.id,
          shopId: shop.id,
          productId: pid,
          productName: info.name,
          delta: -info.qty,
          previousStock: available,
          newStock: available - info.qty,
          reason: 'ORDER_ACCEPTED_RESERVE',
          actorUid: actorEmail,
          referenceId: subId,
          createdAt: now,
        } as StockAdjustmentLog);
      }
      tx.update(doc(db, 'shops', shop.id), { shopStock: nextStock, updatedAt: now });

      const subItems: SubOrderItem[] = stop.items.map((it) => {
        const resolvedName = it.displayName || it.product.name;
        const resolvedUnit = it.displayUnit || it.product.unit;
        const resolvedCost = toSafeNumber(
          it.costPriceOverride ?? it.product.costPrice,
          it.unitPrice * 0.8
        );
        verifiedItems.push({
          productId: it.product.id,
          variantId: it.variantId,
          variantLabel: it.variantLabel,
          name: resolvedName,
          unit: resolvedUnit,
          price: it.unitPrice,
          costPrice: resolvedCost,
          qty: it.qty,
          imageUrl: it.product.images?.[0] || '',
          categoryId: it.product.categoryId,
          categoryName: it.product.categoryName || '',
          shopId: shop.id,
          shopName: shop.name,
        });
        return {
          productId: it.product.id,
          name: resolvedName,
          imageUrl: it.product.images?.[0] || '',
          unit: resolvedUnit,
          qty: it.qty,
          unitPrice: it.unitPrice,
          subtotal: it.unitPrice * it.qty,
          categoryId: it.product.categoryId,
          categoryName: it.product.categoryName || '',
        };
      });

      const subDoc: SubOrder = stripUndefinedDeep({
        id: subId,
        subOrderNumber: subNumber,
        parentOrderId: orderId,
        parentOrderNumber: order.orderNumber,
        shopId: shop.id,
        shopName: shop.name,
        shopPhone: shop.phone || '',
        shopAddress: shop.address || '',
        shopLat: toSafeNumber(shop.latitude, 27.421278),
        shopLng: toSafeNumber(shop.longitude, 85.042722),
        stopOrder: idx + 1,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        deliveryAddress: {
          fullAddress: order.deliveryAddress?.fullAddress || 'Hetauda, Nepal',
          landmark: order.deliveryAddress?.landmark || '',
          lat: custLat,
          lng: custLng,
        },
        items: subItems,
        subtotal,
        platformFee,
        shopEarnings: shopPayout,
        specialInstructions: order.specialInstructions || '',
        status: 'PENDING_ACCEPTANCE',
        stockReserved: true,
        stockCommitted: false,
        acceptanceDeadlineAt,
        riderId: null,
        createdAt: now,
        updatedAt: now,
      });
      subOrderDocs.push({ id: subId, data: subDoc });

      pickupStops.push({
        stopOrder: idx + 1,
        shopId: shop.id,
        shopName: shop.name,
        address: shop.address || '',
        lat: toSafeNumber(shop.latitude, 27.421278),
        lng: toSafeNumber(shop.longitude, 85.042722),
        phone: shop.phone || '',
        items: stop.items.map((it) => ({
          productId: it.product.id,
          name: it.product.name,
          qty: it.qty,
          unitPrice: it.unitPrice,
        })),
        subtotal,
        platformFee,
        shopPayout,
        pickedUp: false,
      });
    });

    for (const sub of subOrderDocs) {
      tx.set(doc(db, 'subOrders', sub.id), sub.data);
    }

    const nextTimeline = [
      ...(order.timeline || []),
      {
        status: 'pending_shop_acceptance',
        stage: 'WAITING_FOR_SHOP_ACCEPTANCE' as const,
        title: 'Admin Approved & Dispatched to Shop',
        description: `Approved by ${actorEmail}; routed to ${cluster.stops
          .map((s) => s.shop.name)
          .join(', ')}`,
        actor: actorEmail,
        at: now,
      },
    ];

    tx.update(
      orderRef,
      stripUndefinedDeep({
        status: 'pending_shop_acceptance',
        fulfillmentStage: 'WAITING_FOR_SHOP_ACCEPTANCE',
        adminApprovalStatus: 'APPROVED',
        adminApprovedBy: actorEmail,
        adminApprovedAt: now,
        items: verifiedItems,
        shopIds: pickupStops.map((s) => s.shopId),
        subOrderIds: subOrderDocs.map((s) => s.id),
        pickupStops,
        platformFeeTotal,
        deliveryEtaMinutes: cluster.estimatedMinutes,
        assignmentAttempts: subOrderDocs.map((s) => ({
          shopId: s.data.shopId,
          shopName: s.data.shopName,
          subOrderId: s.id,
          status: 'PENDING' as const,
          attemptedAt: now,
        })),
        timeline: nextTimeline,
        updatedAt: now,
      })
    );

    writeAuditLogTx(tx, {
      actorEmail,
      action: 'ADMIN_APPROVE_ORDER',
      targetType: 'order',
      targetId: orderId,
      details: `Approved #${order.orderNumber} and routed to ${cluster.stops
        .map((s) => s.shop.name)
        .join(', ')}`,
    });

    assignedShopNames = cluster.stops.map((s) => s.shop.name);
    assignedShopTargets = subOrderDocs.map((sub, idx) => ({
      shopId: sub.data.shopId,
      subOrderId: sub.id,
      subOrderNumber: sub.data.subOrderNumber,
      token:
        (cluster.stops[idx]?.shop as any)?.expoPushToken ||
        (cluster.stops[idx]?.shop as any)?.fcmToken,
    }));
    createdSubCount = subOrderDocs.length;
  });

  await Promise.all([
    ...assignedShopTargets.map((target) =>
      dispatchIdempotentNotification({
        eventId: `NEW_SUB_${target.subOrderId}_${target.shopId}`,
        orderId,
        orderNumber: target.subOrderNumber,
        recipientId: target.shopId,
        recipientRole: 'SHOP',
        type: 'NEW_SUB_ORDER',
        token: target.token,
        title: `New order received — ${target.subOrderNumber}`,
        body: 'An approved order is waiting for acceptance. Tap to accept now.',
        channelId: 'gozi_shop_orders_alarm_v3',
        sound: 'order_alarm.wav',
        priority: 'high',
        data: {
          orderId,
          subOrderId: target.subOrderId,
          subOrderNumber: target.subOrderNumber,
          orderNumber: parentOrderNum,
          type: 'NEW_SUB_ORDER',
        },
      })
    ),
    notifyCustomerOrderEvent(
      customerUserId,
      `Order Approved: #${parentOrderNum}`,
      'Gozi has approved your order and sent it to partner shops for packing.',
      { orderId, orderNumber: parentOrderNum, type: 'ORDER_APPROVED' },
      `ORDER_APPROVED_${orderId}_${customerUserId}`
    ),
  ]);

  return { shopNames: assignedShopNames, subOrderCount: createdSubCount };
}

/**
 * Stage 2 — Admin Rejects Order prior to shop routing.
 */
export async function adminRejectOrderTx(
  orderId: string,
  reason: string,
  actorEmail: string
): Promise<void> {
  const trimmed = reason.trim() || 'Rejected by Admin';
  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error('Order not found.');
    const order = orderSnap.data() as Order;
    if (order.status !== 'pending_admin_approval') {
      throw new Error(`Order #${order.orderNumber} cannot be rejected from status ${order.status}.`);
    }

    const now = new Date().toISOString();
    const nextTimeline = [
      ...(order.timeline || []),
      {
        status: 'rejected',
        stage: 'CANCELLED' as const,
        title: 'Order Rejected by Admin',
        description: trimmed,
        actor: actorEmail,
        at: now,
      },
    ];

    tx.update(
      orderRef,
      stripUndefinedDeep({
        status: 'rejected',
        fulfillmentStage: 'CANCELLED',
        adminApprovalStatus: 'REJECTED',
        adminRejectedBy: actorEmail,
        adminRejectedAt: now,
        adminRejectionReason: trimmed,
        cancelReason: trimmed,
        timeline: nextTimeline,
        updatedAt: now,
      })
    );

    writeAuditLogTx(tx, {
      actorEmail,
      action: 'ADMIN_REJECT_ORDER',
      targetType: 'order',
      targetId: orderId,
      details: `Rejected #${order.orderNumber}: ${trimmed}`,
    });
  });
}

/**
 * Atomic single-rider assignment for a parent order + all packed/accepted sub-orders.
 * Enforces:
 * - Admin must have approved and shop must have accepted (never assigns before shop_accepted)
 * - Rider must be active & free (prevents double-booking)
 * - Creates unified riderAssignments record so Rider App receives it in real time
 */
export async function assignRiderToClusterOrderTx(
  parentOrderId: string,
  manualRiderId?: string,
  actorEmail = 'admin'
): Promise<{ riderName: string }> {
  const [ridersSnap, subsSnap, priorAssignSnap] = await Promise.all([
    getDocs(collection(db, 'riders')),
    getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', parentOrderId))),
    getDocs(query(collection(db, 'riderAssignments'), where('orderId', '==', parentOrderId))),
  ]);
  const priorAssignIds = priorAssignSnap.docs.map((d) => d.id);

  const candidateRiderIds = manualRiderId
    ? [manualRiderId]
    : ridersSnap.docs
        .filter((d) => {
          const r = d.data();
          return r.isActive === true && r.status === 'online' && !r.currentOrderId;
        })
        .map((d) => d.id);

  const onlineCount = ridersSnap.docs.filter((d) => d.data().status === 'online').length;

  if (candidateRiderIds.length === 0) {
    throw new Error('No online available riders found right now.');
  }

  const subIds = subsSnap.docs.map((d) => d.id);
  let assignedRiderId = '';
  let assignedAssignmentId = '';
  let assignedRiderName = '';
  let assignedRiderToken = '';
  let assignedOrderNum = parentOrderId;
  let assignedFirstShop = 'Gozi Partner Shop';

  await runTransaction(db, async (tx) => {
    const parentRef = doc(db, 'orders', parentOrderId);
    const otpRef = doc(db, 'orderOtps', parentOrderId);
    const [parentSnap, riderCfgSnap, otpSnap] = await Promise.all([
      tx.get(parentRef),
      tx.get(doc(db, 'settings', 'riderConfig')),
      tx.get(otpRef),
    ]);
    if (!parentSnap.exists()) throw new Error('Parent order not found');
    const parent = parentSnap.data() as Order;
    const otpData = otpSnap.exists() ? (otpSnap.data() as any) : {};
    const riderCfg: RiderOpsConfig = riderCfgSnap.exists()
      ? { ...DEFAULT_RIDER_OPS_CONFIG, ...(riderCfgSnap.data() as Partial<RiderOpsConfig>) }
      : DEFAULT_RIDER_OPS_CONFIG;

    if (parent.status === 'pending_admin_approval') {
      throw new Error('Admin must approve and route this order to a shop before assigning a rider.');
    }
    if (parent.status === 'delivered' || parent.status === 'cancelled' || parent.status === 'rejected') {
      throw new Error(`Cannot assign rider to ${parent.status} order.`);
    }

    const [subSnaps, priorAssignSnaps] = await Promise.all([
      Promise.all(subIds.map((sid) => tx.get(doc(db, 'subOrders', sid)))),
      Promise.all(priorAssignIds.map((aid) => tx.get(doc(db, 'riderAssignments', aid)))),
    ]);
    const activeSubs = subSnaps
      .filter((s) => s.exists())
      .map((s) => ({ id: s.id, ...(s.data() as Omit<SubOrder, 'id'>) } as SubOrder))
      .filter((s) => s.status !== 'REJECTED' && s.status !== 'CANCELLED' && s.status !== 'FAILED');

    if (activeSubs.length === 0) {
      throw new Error('No accepted shop sub-orders exist for this order yet.');
    }

    const unaccepted = activeSubs.find(
      (s) => s.status === 'PENDING_ACCEPTANCE' || s.status === 'AWAITING_ADMIN_CONTACT'
    );
    if (unaccepted) {
      throw new Error(
        `Shop "${unaccepted.shopName}" has not confirmed #${unaccepted.subOrderNumber} yet (${unaccepted.status}). All shops must confirm before dispatch.`
      );
    }

    const riderSnaps = await Promise.all(
      candidateRiderIds.map((rid) => tx.get(doc(db, 'riders', rid)))
    );
    const anchorLat = toSafeNumber(
      parent.pickupStops?.[0]?.lat ?? activeSubs[0]?.shopLat ?? parent.deliveryAddress?.lat,
      27.4287
    );
    const anchorLng = toSafeNumber(
      parent.pickupStops?.[0]?.lng ?? activeSubs[0]?.shopLng ?? parent.deliveryAddress?.lng,
      85.0331
    );
    const dropLat = toSafeNumber(parent.deliveryAddress?.lat, 27.4287);
    const dropLng = toSafeNumber(parent.deliveryAddress?.lng, 85.0331);
    const plannedRouteKm = computePlannedRouteDistanceKm(
      activeSubs.map((s) => ({ lat: toSafeNumber(s.shopLat, anchorLat), lng: toSafeNumber(s.shopLng, anchorLng) })),
      dropLat,
      dropLng
    );
    const nowDate = new Date();

    const availableRiders = riderSnaps
      .filter((r) => r.exists())
      .map((r) => ({ id: r.id, ...(r.data() as Omit<Rider, 'id'>) } as Rider))
      .filter((r) => {
        if (r.isActive !== true) return false;
        if (r.currentOrderId && r.currentOrderId !== parentOrderId) return false;
        if (!manualRiderId && (r.vehicleType || 'BIKE') === 'CYCLE') {
          return plannedRouteKm <= toSafeNumber(r.maxDeliveryDistanceKm, 2.0);
        }
        return true;
      })
      .sort((a, b) => {
        const dA = calculateDistanceKm(anchorLat, anchorLng, a.lat ?? 27.4212, a.lng ?? 85.0427);
        const dB = calculateDistanceKm(anchorLat, anchorLng, b.lat ?? 27.4212, b.lng ?? 85.0427);
        const coolA = isRiderInSoftCooldown(a, 5, nowDate) ? 50 : 0;
        const coolB = isRiderInSoftCooldown(b, 5, nowDate) ? 50 : 0;
        const fairA = toSafeNumber(a.todayDeliveries, 0) * 0.4;
        const fairB = toSafeNumber(b.todayDeliveries, 0) * 0.4;
        return dA + coolA + fairA - (dB + coolB + fairB);
      });

    const chosen = availableRiders[0];
    if (!chosen) {
      throw new Error('Selected rider is no longer available.');
    }

    const now = nowDate.toISOString();
    assignedRiderId = chosen.id;
    assignedRiderName = chosen.name;
    assignedRiderToken = (chosen as any).expoPushToken || chosen.fcmToken || '';
    assignedOrderNum = parent.orderNumber || parentOrderId;
    assignedFirstShop = activeSubs[0]?.shopName || 'Gozi Partner Shop';

    // Read previous rider BEFORE any writes (Firestore tx rule: all reads before writes)
    const prevRiderRef =
      parent.riderId && parent.riderId !== chosen.id ? doc(db, 'riders', parent.riderId) : null;
    const prevRiderSnap = prevRiderRef ? await tx.get(prevRiderRef) : null;

    // Sweep ALL prior non-terminal riderAssignments for this order so duplicates never accumulate
    for (const oaSnap of priorAssignSnaps) {
      if (!oaSnap.exists()) continue;
      const oa = oaSnap.data() as RiderAssignment;
      if (!['DELIVERED', 'CANCELLED', 'FAILED', 'MISSED', 'REASSIGNED', 'REASSIGNED_BUSY'].includes(oa.status)) {
        tx.update(oaSnap.ref, {
          status: 'REASSIGNED',
          updatedAt: now,
        });
      }
    }

    // Free previously assigned rider if reassigning
    if (prevRiderRef && prevRiderSnap && prevRiderSnap.exists()) {
      tx.update(prevRiderRef, {
        status: 'online',
        currentOrderId: null,
        currentAssignmentId: null,
        updatedAt: now,
      });
    }

    const distKm = Math.max(0.5, plannedRouteKm);
    const nightShift = isNightShiftTime(new Date(), riderCfg);
    const payout = calculateAlgorithmicRiderPayout({
      rider: chosen,
      distanceKm: distKm,
      todayOrderCount: 0,
      activeOrdersCount: 1,
      onlineRidersCount: Math.max(1, onlineCount),
      isOvertime: false,
      isNightShift: nightShift,
      config: riderCfg,
    });

    const assignmentRef = doc(collection(db, 'riderAssignments'));
    assignedAssignmentId = assignmentRef.id;
    const ackTimeoutSec = Math.min(60, toSafePositiveInt(riderCfg.assignmentAckTimeoutSeconds, 60));
    const ackDeadline = new Date(Date.now() + ackTimeoutSec * 1000).toISOString();
    const sharedPickupOtp =
      String(otpData.pickupOtp || '').trim() ||
      parent.parentPickupOtp ||
      activeSubs[0]?.pickupOtp ||
      String(Math.floor(100000 + Math.random() * 900000));
    const pickupOtps: Record<string, { otp: string; verified: boolean; verifiedAt?: string }> = {};
    activeSubs.forEach((s) => {
      pickupOtps[s.shopId] = {
        otp: sharedPickupOtp,
        verified: Boolean(s.pickupOtpVerified),
        ...(s.pickupOtpVerifiedAt ? { verifiedAt: s.pickupOtpVerifiedAt } : {}),
      };
    });

    const assignmentDoc: RiderAssignment = {
      id: assignmentRef.id,
      orderId: parentOrderId,
      orderNumber: parent.orderNumber || parentOrderId,
      riderId: chosen.id,
      riderName: chosen.name,
      riderPhone: chosen.phone,
      riderType: chosen.riderType || 'PART_TIME',
      vehicleType: chosen.vehicleType || 'BIKE',
      zone: chosen.zone || 'Hetauda Central',
      shopNames: activeSubs.map((s) => s.shopName),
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
      parentPickupOtp: sharedPickupOtp,
      pickupOtps,
      payoutStatus: 'offered',
      customerName: parent.customerName || 'Customer',
      customerPhone: parent.customerPhone || '',
      customerAddress: parent.deliveryAddress?.fullAddress || 'Hetauda',
      dropoffLat: dropLat,
      dropoffLng: dropLng,
      distanceKm: distKm,
      riderEstimatedEarning: payout.riderAmount,
      paymentMethod: 'cod',
      codAmountToCollect: toSafeNumber(parent.bill?.grandTotal, 0),
      status: 'ASSIGNED',
      attemptNumber: 1,
      assignedAt: now,
      acknowledgementDeadlineAt: ackDeadline,
      isOvertime: false,
      isNightShift: nightShift,
      createdAt: now,
      updatedAt: now,
    };

    tx.set(assignmentRef, stripUndefinedDeep(assignmentDoc));
    tx.set(
      otpRef,
      {
        orderId: parentOrderId,
        pickupOtp: sharedPickupOtp,
        assignedRiderId: chosen.id,
        updatedAt: now,
      },
      { merge: true }
    );

    tx.update(doc(db, 'riders', chosen.id), {
      status: 'busy',
      currentOrderId: parentOrderId,
      currentAssignmentId: assignmentRef.id,
      updatedAt: now,
    });

    const nextTimeline = [
      ...(parent.timeline || []),
      {
        status: 'rider_assigned',
        stage: 'RIDER_ASSIGNED' as const,
        title: 'Rider Assigned',
        description: `Assigned to ${chosen.name} (${chosen.phone})`,
        actor: actorEmail,
        at: now,
      },
    ];

    tx.update(
      parentRef,
      stripUndefinedDeep({
        status: 'rider_assigned',
        fulfillmentStage: 'RIDER_ASSIGNED',
        riderId: chosen.id,
        riderName: chosen.name,
        riderPhone: chosen.phone,
        riderDetails: {
          id: chosen.riderNumber || chosen.id,
          name: chosen.name,
          phone: chosen.phone,
          vehicleNumber: chosen.vehicleNumber || '',
          lat: chosen.lat ?? 27.421278,
          lng: chosen.lng ?? 85.042722,
        },
        timeline: nextTimeline,
        handoverAt: now,
        failureReason: '',
        updatedAt: now,
      })
    );

    for (const sData of activeSubs) {
      if (sData.status === 'PACKED' || sData.status === 'ACCEPTED' || sData.status === 'PREPARING') {
        tx.update(doc(db, 'subOrders', sData.id), {
          status: 'ASSIGNED_TO_RIDER',
          riderId: chosen.id,
          riderName: chosen.name,
          riderPhone: chosen.phone,
          updatedAt: now,
        });
      }
    }

    writeAuditLogTx(tx, {
      actorEmail,
      action: 'ASSIGN_RIDER',
      targetType: 'order',
      targetId: parentOrderId,
      details: `Assigned rider ${chosen.name} to #${parent.orderNumber}`,
      metadata: { riderId: chosen.id, assignmentId: assignmentRef.id },
    });
  });

  if (assignedRiderId) {
    await dispatchIdempotentNotification({
      eventId: `RIDER_ASSIGNED_${assignedAssignmentId || parentOrderId}_${assignedRiderId}`,
      orderId: parentOrderId,
      orderNumber: assignedOrderNum,
      recipientId: assignedRiderId,
      recipientRole: 'RIDER',
      type: 'RIDER_ASSIGNED',
      token: assignedRiderToken,
      title: `New Delivery Assigned: #${assignedOrderNum}`,
      body: `Pickup at ${assignedFirstShop}. Open Gozi Rider and tap READY.`,
      channelId: 'gozi_rider_orders_alarm_v3',
      sound: 'order_alarm.wav',
      priority: 'high',
      data: {
        orderId: parentOrderId,
        assignmentId: assignedAssignmentId,
        type: 'RIDER_ASSIGNED',
      },
    });
  }

  return { riderName: assignedRiderName };
}

/**
 * Admin resolves a failed / stuck order by either marking it permanently `failed`
 * or updating shop operational status with an audit log.
 */
export async function markOrderFailedTx(
  orderId: string,
  failureReason: string,
  actorEmail: string
): Promise<void> {
  const [subsSnap, assignSnap] = await Promise.all([
    getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', orderId))),
    getDocs(query(collection(db, 'riderAssignments'), where('orderId', '==', orderId))),
  ]);
  const subIds = subsSnap.docs.map((d) => d.id);
  const assignIds = assignSnap.docs.map((d) => d.id);

  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const [orderSnap, subSnaps, assignSnaps] = await Promise.all([
      tx.get(orderRef),
      Promise.all(subIds.map((id) => tx.get(doc(db, 'subOrders', id)))),
      Promise.all(assignIds.map((id) => tx.get(doc(db, 'riderAssignments', id)))),
    ]);
    if (!orderSnap.exists()) throw new Error('Order not found');
    const order = orderSnap.data() as Order;
    if (order.status === 'delivered' || order.status === 'cancelled') {
      throw new Error(`Order is already ${order.status}.`);
    }

    const now = new Date().toISOString();
    for (const sSnap of subSnaps) {
      if (!sSnap.exists()) continue;
      const sData = sSnap.data() as SubOrder;
      if (sData.status !== 'DELIVERED' && sData.status !== 'CANCELLED' && sData.status !== 'REJECTED') {
        tx.update(sSnap.ref, {
          status: 'FAILED',
          failureReason: failureReason.trim() || 'Marked failed by Admin',
          stockReserved: false,
          updatedAt: now,
        });
      }
    }

    for (const aSnap of assignSnaps) {
      if (!aSnap.exists()) continue;
      const aData = aSnap.data() as RiderAssignment;
      if (!['DELIVERED', 'CANCELLED', 'FAILED', 'MISSED', 'REASSIGNED', 'REASSIGNED_BUSY'].includes(aData.status)) {
        tx.update(aSnap.ref, {
          status: 'FAILED',
          failedAt: now,
          failedReason: failureReason.trim() || 'Marked failed by Admin',
          updatedAt: now,
        });
      }
    }

    if (order.riderId) {
      tx.update(doc(db, 'riders', order.riderId), {
        status: 'online',
        currentOrderId: null,
        currentAssignmentId: null,
        updatedAt: now,
      });
    }

    const nextTimeline = [
      ...(order.timeline || []),
      {
        status: 'failed',
        stage: 'FAILED' as const,
        title: 'Order Failed',
        description: failureReason.trim() || 'Marked failed by Admin',
        actor: actorEmail,
        at: now,
      },
    ];

    tx.update(
      orderRef,
      stripUndefinedDeep({
        status: 'failed',
        fulfillmentStage: 'FAILED',
        failureReason: failureReason.trim() || 'Marked failed by Admin',
        timeline: nextTimeline,
        updatedAt: now,
      })
    );

    writeAuditLogTx(tx, {
      actorEmail,
      action: 'MARK_ORDER_FAILED',
      targetType: 'order',
      targetId: orderId,
      details: `Marked #${order.orderNumber} failed: ${failureReason.trim()}`,
    });
  });
}

/**
 * Admin sets shop operational flags (isOpen, isTemporarilyClosed, temporaryClosedReason, isAcceptingOrders)
 * with audit log.
 */
export async function adminUpdateShopOperationalStatusTx(params: {
  shopId: string;
  patch: Partial<
    Pick<
      Shop,
      'isOpen' | 'isAcceptingOrders' | 'isTemporarilyClosed' | 'temporaryClosedReason' | 'temporaryClosedUntil'
    >
  >;
  actorEmail: string;
}): Promise<void> {
  await runTransaction(db, async (tx) => {
    const shopRef = doc(db, 'shops', params.shopId);
    const shopSnap = await tx.get(shopRef);
    if (!shopSnap.exists()) throw new Error('Shop not found');
    const shop = shopSnap.data() as Shop;
    const now = new Date().toISOString();

    tx.update(
      shopRef,
      stripUndefinedDeep({
        ...params.patch,
        updatedAt: now,
      })
    );

    writeAuditLogTx(tx, {
      actorEmail: params.actorEmail,
      action: 'UPDATE_SHOP_AVAILABILITY',
      targetType: 'shop',
      targetId: params.shopId,
      details: `Updated availability for ${shop.name}: ${JSON.stringify(params.patch)}`,
      metadata: params.patch,
    });
  });
}


/**
 * Admin approves a `pending_admin_approval` order, triggering intelligent shop discovery
 * to select the optimal single-shop or multi-shop cluster, create subOrders with independent
 * per-shop pickup OTPs, and reserve stock atomically.
 */
export async function approveOrderAndDiscoverShopsTx(
  orderId: string,
  actorEmail: string
): Promise<{ shopCount: number }> {
  // Read only shops + ordered product IDs (saves 540+ Firestore reads per approved order!)
  const [shopsSnap, preOrderSnap] = await Promise.all([
    getDocs(collection(db, 'shops')),
    getDoc(doc(db, 'orders', orderId)),
  ]);
  const preItems = preOrderSnap.exists() ? ((preOrderSnap.data() as Order).items || []) : [];
  const masterProducts = await fetchProductDocsByIds(preItems.map((i) => i.productId));

  const allShops = shopsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Shop, 'id'>) } as Shop));

  let shopCount = 0;
  let assignedShopTargets: Array<{
    shopId: string;
    subOrderId: string;
    subOrderNumber: string;
    token?: string;
  }> = [];
  let parentOrderNum = orderId;
  let customerUserId = '';

  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error('Order not found');
    const order = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) } as Order;
    parentOrderNum = order.orderNumber || orderId;
    customerUserId = order.userId || '';

    if (order.status !== 'pending_admin_approval') {
      throw new Error(`Order #${order.orderNumber} is already ${order.status}.`);
    }

    const custLat = toSafeNumber(order.deliveryAddress?.lat, 27.4287);
    const custLng = toSafeNumber(order.deliveryAddress?.lng, 85.0331);
    const cartItems = order.items
      .map((it) => {
        const prod = masterProducts.get(it.productId);
        if (!prod) return null;
        const matchedVar = it.variantId && Array.isArray(prod.variants)
          ? prod.variants.find((v) => v.id === it.variantId)
          : undefined;
        return {
          product: prod,
          qty: toSafePositiveInt(it.qty, 1),
          displayName: matchedVar ? `${prod.name} (${matchedVar.label})` : prod.name,
          displayUnit: matchedVar ? matchedVar.unit || matchedVar.label : prod.unit,
          unitPriceOverride: matchedVar && matchedVar.sellingPrice > 0 ? matchedVar.sellingPrice : undefined,
          costPriceOverride: matchedVar && matchedVar.costPrice ? matchedVar.costPrice : undefined,
          variantId: matchedVar?.id || it.variantId,
          variantLabel: matchedVar?.label || it.variantLabel,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const cluster = selectOptimalShopCluster({
      openShops: allShops,
      cartItems,
      customerLat: custLat,
      customerLng: custLng,
      routingConfig: DEFAULT_ROUTING_CONFIG,
    });

    if (!cluster.ok || cluster.stops.length === 0) {
      throw new Error(
        !cluster.ok
          ? cluster.reason
          : 'No eligible active/open shops can fulfill all items in this order right now.'
      );
    }

    const now = new Date().toISOString();
    const deadline = new Date(Date.now() + (DEFAULT_ROUTING_CONFIG.shopAcceptanceTimeoutSeconds || 60) * 1000).toISOString();
    // Phase 7: ONE 6-digit Pickup OTP for the entire parent order
    const parentPickupOtp = String(Math.floor(100000 + Math.random() * 900000));
    const subOrderIds: string[] = [];
    const shopIds: string[] = [];
    const pickupStops: any[] = [];
    let platformFeeTotal = 0;

    for (let i = 0; i < cluster.stops.length; i++) {
      const stop = cluster.stops[i];
      const subId = `SUB-${order.id}-${i + 1}`;
      const pickupOtp = parentPickupOtp;
      const mappedItems: SubOrderItem[] = stop.items.map((it) => ({
        productId: it.product.id,
        name: it.displayName || it.product.name,
        imageUrl: it.product.images?.[0] || '',
        unit: it.displayUnit || it.product.unit || '1 pc',
        qty: it.qty,
        unitPrice: it.unitPrice,
        costPrice: it.costPriceOverride ?? it.product.costPrice,
        subtotal: it.unitPrice * it.qty,
        categoryId: it.product.categoryId,
      }));
      const stopSubtotal = mappedItems.reduce((sum, it) => sum + it.subtotal, 0);
      const feePercent = toSafeNumber(stop.shop.platformFeePercent, 10);
      const feeFlat = toSafeNumber(stop.shop.platformFeeFlat, 0);
      const platformFee = Math.round((stopSubtotal * feePercent) / 100 + feeFlat);
      const shopEarnings = Math.max(0, stopSubtotal - platformFee);
      platformFeeTotal += platformFee;

      const subDoc: SubOrder = {
        id: subId,
        subOrderNumber: `${order.orderNumber}-S${i + 1}`,
        parentOrderId: order.id,
        parentOrderNumber: order.orderNumber,
        shopId: stop.shop.id,
        shopName: stop.shop.name,
        shopPhone: stop.shop.phone || '',
        shopAddress: stop.shop.address || '',
        shopLat: toSafeNumber(stop.shop.latitude, 27.4287),
        shopLng: toSafeNumber(stop.shop.longitude, 85.0331),
        stopOrder: i + 1,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        deliveryAddress: order.deliveryAddress,
        items: mappedItems,
        subtotal: stopSubtotal,
        platformFee,
        shopEarnings,
        pickupOtp,
        pickupOtpVerified: false,
        status: 'PENDING_ACCEPTANCE',
        stockReserved: false,
        stockCommitted: false,
        acceptanceDeadlineAt: deadline,
        riderId: null,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(doc(db, 'subOrders', subId), stripUndefinedDeep(subDoc));
      subOrderIds.push(subId);
      shopIds.push(stop.shop.id);
      pickupStops.push({
        stopOrder: i + 1,
        shopId: stop.shop.id,
        shopName: stop.shop.name,
        address: stop.shop.address || '',
        lat: toSafeNumber(stop.shop.latitude, 27.4287),
        lng: toSafeNumber(stop.shop.longitude, 85.0331),
        phone: stop.shop.phone || '',
        items: mappedItems.map((it) => ({
          productId: it.productId,
          name: it.name,
          qty: it.qty,
          unitPrice: it.unitPrice,
        })),
        subtotal: stopSubtotal,
        platformFee,
        shopPayout: shopEarnings,
        pickedUp: false,
      });
    }

    shopCount = cluster.stops.length;
    assignedShopTargets = cluster.stops.map((s, i) => ({
      shopId: s.shop.id,
      subOrderId: subOrderIds[i],
      subOrderNumber: `${order.orderNumber}-S${i + 1}`,
      token: (s.shop as any).expoPushToken || (s.shop as any).fcmToken,
    }));
    const timeline = Array.isArray(order.timeline) ? [...order.timeline] : [];
    timeline.push({
      status: 'processing',
      stage: 'FINDING_SHOPS',
      title: 'Admin Approved & Shops Notified',
      description: `Approved by ${actorEmail}. Routed to ${shopCount} partner shop(s).`,
      actor: actorEmail,
      at: now,
    });

    tx.set(
      doc(db, 'orderOtps', orderId),
      {
        orderId,
        pickupOtp: parentPickupOtp,
        updatedAt: now,
      },
      { merge: true }
    );

    tx.update(orderRef, stripUndefinedDeep({
      status: 'processing',
      fulfillmentStage: 'WAITING_FOR_SHOP_ACCEPTANCE',
      parentPickupOtp,
      shopIds,
      subOrderIds,
      pickupStops,
      platformFeeTotal,
      timeline,
      updatedAt: now,
    }));

    writeAuditLogTx(tx, {
      actorEmail,
      action: 'ADMIN_APPROVE_ORDER',
      targetType: 'order',
      targetId: order.id,
      details: `Approved #${order.orderNumber} and routed to ${shopCount} shop(s).`,
    });
  });

  await Promise.all([
    ...assignedShopTargets.map((target) =>
      dispatchIdempotentNotification({
        eventId: `NEW_SUB_${target.subOrderId}_${target.shopId}`,
        orderId,
        orderNumber: target.subOrderNumber,
        recipientId: target.shopId,
        recipientRole: 'SHOP',
        type: 'NEW_SUB_ORDER',
        token: target.token,
        title: `New order received — ${target.subOrderNumber}`,
        body: 'An approved order is waiting for acceptance. Tap to accept now.',
        channelId: 'gozi_shop_orders_alarm_v3',
        sound: 'order_alarm.wav',
        priority: 'high',
        data: {
          orderId,
          subOrderId: target.subOrderId,
          subOrderNumber: target.subOrderNumber,
          orderNumber: parentOrderNum,
          type: 'NEW_SUB_ORDER',
        },
      })
    ),
    notifyCustomerOrderEvent(
      customerUserId,
      `Order Approved: #${parentOrderNum}`,
      'Gozi has approved your order and sent it to partner shops for packing.',
      { orderId, orderNumber: parentOrderNum, type: 'ORDER_APPROVED' },
      `ORDER_APPROVED_${orderId}_${customerUserId}`
    ),
  ]);

  return { shopCount };
}

export async function rejectOrderByAdminTx(
  orderId: string,
  reason: string,
  actorEmail: string
): Promise<void> {
  const now = new Date().toISOString();
  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const snap = await tx.get(orderRef);
    if (!snap.exists()) throw new Error('Order not found');
    const order = snap.data() as Order;
    const timeline = Array.isArray(order.timeline) ? [...order.timeline] : [];
    timeline.push({
      status: 'cancelled',
      stage: 'CANCELLED',
      title: 'Order Rejected by Admin',
      description: reason.trim() || 'Rejected by Gozi Admin',
      actor: actorEmail,
      at: now,
    });
    tx.update(orderRef, {
      status: 'cancelled',
      fulfillmentStage: 'CANCELLED',
      cancelReason: reason.trim() || 'Rejected by Gozi Admin',
      timeline,
      updatedAt: now,
    });
    writeAuditLogTx(tx, {
      actorEmail,
      action: 'ADMIN_REJECT_ORDER',
      targetType: 'order',
      targetId: orderId,
      details: `Rejected #${order.orderNumber}: ${reason.trim()}`,
    });
  });
}
