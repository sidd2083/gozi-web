import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  where,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { calculateDistanceKm, toSafeNumber, toSafePositiveInt } from '@/lib/numberUtils';
import {
  AppConfig,
  Order,
  OrderStatus,
  Product,
  Rider,
  Shop,
  ShopLedgerEntry,
  StockAdjustmentLog,
  SubOrder,
  SubOrderItem,
} from '@/types';

export const DEFAULT_ROUTING_CONFIG: NonNullable<AppConfig['routingConfig']> = {
  maxShopClusterDistanceKm: 4,
  maxCustomerDistanceKm: 8,
  maxDeliveryTimeMinutes: 45,
  maxShopsPerOrder: 3,
  maxRiderDetourKm: 3,
};

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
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
  items: Array<{ product: Product; qty: number; unitPrice: number }>;
  distToCustomerKm: number;
}

/**
 * Geographical Shop Clustering:
 * Evaluates complete shop combinations (instead of picking each category independently)
 * so pickup stops stay clustered close together and within hard delivery limits.
 */
export function selectOptimalShopCluster(params: {
  openShops: Shop[];
  cartItems: Array<{ product: Product; qty: number }>;
  customerLat: number;
  customerLng: number;
  routingConfig?: Partial<NonNullable<AppConfig['routingConfig']>>;
}): { ok: true; stops: ClusterStopPlan[]; estimatedMinutes: number } | { ok: false; reason: string } {
  const cfg = { ...DEFAULT_ROUTING_CONFIG, ...(params.routingConfig || {}) };
  const eligibleShops = params.openShops.filter(
    (s) =>
      s.isActive !== false &&
      s.isOpen !== false &&
      s.isAcceptingOrders !== false &&
      calculateDistanceKm(params.customerLat, params.customerLng, s.latitude, s.longitude) <=
        cfg.maxCustomerDistanceKm
  );

  if (eligibleShops.length === 0) {
    return {
      ok: false,
      reason: `No open partner shops found within ${cfg.maxCustomerDistanceKm} km of customer.`,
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
        shop.latitude,
        shop.longitude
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
            unitPrice: getShopUnitPrice(best.shop, ci.product),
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
          calculateDistanceKm(params.customerLat, params.customerLng, a.latitude, a.longitude) -
          calculateDistanceKm(params.customerLat, params.customerLng, b.latitude, b.longitude)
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
      const unitPrice = getShopUnitPrice(shop, ci.product);
      if (existing) {
        existing.items.push({ product: ci.product, qty: ci.qty, unitPrice });
      } else {
        map.set(shop.id, {
          shop,
          distToCustomerKm: calculateDistanceKm(
            params.customerLat,
            params.customerLng,
            shop.latitude,
            shop.longitude
          ),
          items: [{ product: ci.product, qty: ci.qty, unitPrice }],
        });
      }
    });

    const stops = Array.from(map.values());
    if (stops.length > cfg.maxShopsPerOrder) return;

    // Check max pairwise distance between any two shops in cluster
    for (let i = 0; i < stops.length; i++) {
      for (let j = i + 1; j < stops.length; j++) {
        const pairDist = calculateDistanceKm(
          stops[i].shop.latitude,
          stops[i].shop.longitude,
          stops[j].shop.latitude,
          stops[j].shop.longitude
        );
        if (pairDist > cfg.maxShopClusterDistanceKm) return;
      }
    }

    // Order stops from farthest-from-customer to closest-to-customer (pickup chain toward drop)
    stops.sort((a, b) => b.distToCustomerKm - a.distToCustomerKm);

    let routeKm = 0;
    for (let i = 0; i < stops.length - 1; i++) {
      routeKm += calculateDistanceKm(
        stops[i].shop.latitude,
        stops[i].shop.longitude,
        stops[i + 1].shop.latitude,
        stops[i + 1].shop.longitude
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

  // Bounded DFS over item -> shop assignments (capped to keep search instantaneous)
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
  if (subOrders.length === 0) return 'pending';

  const active = subOrders.filter(
    (s) => s.status !== 'CANCELLED' && s.status !== 'REJECTED' && s.status !== 'FAILED'
  );
  if (active.length === 0) return 'cancelled';

  if (active.every((s) => s.status === 'DELIVERED')) return 'delivered';
  if (active.some((s) => s.status === 'PICKED_UP')) return 'on_the_way';
  if (active.some((s) => s.status === 'ASSIGNED_TO_RIDER')) return 'handover';
  if (active.every((s) => s.status === 'PACKED')) return 'ready_to_deliver';

  return 'pending';
}

/**
 * Shop Owner accepts a sub-order: reserves stock atomically to prevent overselling.
 */
export async function acceptSubOrderTx(subOrderId: string, actorUid: string): Promise<void> {
  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = { id: subSnap.id, ...(subSnap.data() as Omit<SubOrder, 'id'>) } as SubOrder;

    if (sub.status !== 'PENDING_ACCEPTANCE') {
      throw new Error(`Cannot accept order in status ${sub.status}`);
    }

    const shopRef = doc(db, 'shops', sub.shopId);
    const shopSnap = await tx.get(shopRef);
    if (!shopSnap.exists()) throw new Error('Shop not found');
    const shop = shopSnap.data() as Shop;

    const now = new Date().toISOString();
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
}

/**
 * Shop Owner updates status to PREPARING or PACKED.
 */
export async function updateSubOrderPrepStatusTx(
  subOrderId: string,
  nextStatus: 'PREPARING' | 'PACKED'
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = subSnap.data() as SubOrder;

    if (nextStatus === 'PREPARING' && sub.status !== 'ACCEPTED') {
      throw new Error('Order must be ACCEPTED before starting preparation.');
    }
    if (nextStatus === 'PACKED' && sub.status !== 'PREPARING' && sub.status !== 'ACCEPTED') {
      throw new Error('Order must be ACCEPTED or PREPARING before marking as PACKED.');
    }

    const now = new Date().toISOString();
    tx.update(subRef, {
      status: nextStatus,
      ...(nextStatus === 'PREPARING' ? { preparingAt: now } : { packedAt: now }),
      updatedAt: now,
    });
  });
}

/**
 * Shop Owner rejects a sub-order with required reason:
 * - Releases any stock reservation
 * - Marks sub-order REJECTED
 * - Attempts fallback reassignment to another eligible shop in cluster limits,
 *   or flags parent order as needs_admin_intervention
 */
export async function rejectSubOrderTx(
  subOrderId: string,
  rejectReason: string,
  actorUid: string
): Promise<{ reassignedToShopName?: string }> {
  if (!rejectReason.trim()) {
    throw new Error('A rejection reason is required.');
  }

  // Pre-fetch candidate shops & master products for potential fallback reassignment
  const [shopsSnap, productsSnap] = await Promise.all([
    getDocs(collection(db, 'shops')),
    getDocs(collection(db, 'products')),
  ]);
  const allShopIds = shopsSnap.docs.map((d) => d.id);
  const masterMap = new Map<string, Product>();
  productsSnap.docs.forEach((d) => {
    masterMap.set(d.id, { id: d.id, ...(d.data() as Omit<Product, 'id'>) } as Product);
  });

  let reassignedName: string | undefined;

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = { id: subSnap.id, ...(subSnap.data() as Omit<SubOrder, 'id'>) } as SubOrder;

    if (sub.status !== 'PENDING_ACCEPTANCE' && sub.status !== 'ACCEPTED') {
      throw new Error(`Cannot reject sub-order in status ${sub.status}`);
    }

    const parentRef = doc(db, 'orders', sub.parentOrderId);
    const parentSnap = await tx.get(parentRef);
    const shopRef = doc(db, 'shops', sub.shopId);
    const shopSnap = await tx.get(shopRef);
    const otherShopSnaps = await Promise.all(
      allShopIds.filter((id) => id !== sub.shopId).map((id) => tx.get(doc(db, 'shops', id)))
    );

    const now = new Date().toISOString();

    // 1. Release reservation if any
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

    // 2. Mark current sub-order REJECTED
    tx.update(subRef, {
      status: 'REJECTED',
      rejectReason: rejectReason.trim(),
      stockReserved: false,
      cancelledAt: now,
      updatedAt: now,
    });

    // 3. Search fallback eligible shop
    const candidateShops = otherShopSnaps
      .filter((s) => s.exists())
      .map((s) => ({ id: s.id, ...(s.data() as Omit<Shop, 'id'>) } as Shop))
      .filter(
        (s) =>
          s.isActive !== false &&
          s.isOpen !== false &&
          s.isAcceptingOrders !== false &&
          calculateDistanceKm(
            sub.deliveryAddress.lat,
            sub.deliveryAddress.lng,
            s.latitude,
            s.longitude
          ) <= DEFAULT_ROUTING_CONFIG.maxCustomerDistanceKm
      )
      .sort(
        (a, b) =>
          calculateDistanceKm(
            sub.deliveryAddress.lat,
            sub.deliveryAddress.lng,
            a.latitude,
            a.longitude
          ) -
          calculateDistanceKm(
            sub.deliveryAddress.lat,
            sub.deliveryAddress.lng,
            b.latitude,
            b.longitude
          )
      );

    const fallbackShop = candidateShops.find((s) =>
      sub.items.every((item) => {
        const prod = masterMap.get(item.productId);
        return prod ? shopCarriesProduct(s, prod, item.qty).ok : false;
      })
    );

    if (fallbackShop && parentSnap.exists()) {
      const parent = parentSnap.data() as Order;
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

      const replacementSub: SubOrder = {
        ...sub,
        id: newSubRef.id,
        subOrderNumber: `${sub.parentOrderNumber}-R`,
        shopId: fallbackShop.id,
        shopName: fallbackShop.name,
        shopPhone: fallbackShop.phone,
        shopAddress: fallbackShop.address,
        shopLat: toSafeNumber(fallbackShop.latitude, 27.4287),
        shopLng: toSafeNumber(fallbackShop.longitude, 85.0331),
        items: newItems,
        subtotal: newSubtotal,
        platformFee: newFee,
        shopEarnings: Math.max(0, newSubtotal - newFee),
        status: 'PENDING_ACCEPTANCE',
        rejectReason: undefined,
        stockReserved: false,
        stockCommitted: false,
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
      };

      tx.set(newSubRef, replacementSub);
      tx.update(parentRef, {
        shopIds: Array.from(new Set([...(parent.shopIds || []), fallbackShop.id])),
        subOrderIds: Array.from(new Set([...(parent.subOrderIds || []), newSubRef.id])),
        updatedAt: now,
      });
      reassignedName = fallbackShop.name;
    } else if (parentSnap.exists()) {
      tx.update(parentRef, {
        status: 'needs_admin_intervention',
        failureReason: `Shop "${sub.shopName}" rejected (${rejectReason.trim()}) and no nearby fallback shop had stock.`,
        updatedAt: now,
      });
    }
  });

  return { reassignedToShopName: reassignedName };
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
 * - Idempotently commits stock deduction (stockCount -= qty, reservedCount -= qty)
 * - Prevents duplicate stock deductions via `stockCommitted` flag
 */
export async function riderPickupSubOrderTx(
  subOrderId: string,
  riderId: string,
  actorUid = 'rider'
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = { id: subSnap.id, ...(subSnap.data() as Omit<SubOrder, 'id'>) } as SubOrder;

    if (sub.status === 'PICKED_UP' || sub.status === 'DELIVERED') return;

    const shopRef = doc(db, 'shops', sub.shopId);
    const shopSnap = await tx.get(shopRef);
    const parentRef = doc(db, 'orders', sub.parentOrderId);
    const parentSnap = await tx.get(parentRef);
    const now = new Date().toISOString();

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
      stockCommitted: true,
      stockReserved: false,
      pickedUpAt: now,
      updatedAt: now,
    });

    if (parentSnap.exists()) {
      tx.update(parentRef, {
        status: 'on_the_way',
        updatedAt: now,
      });
    }
  });
}

/**
 * Rider marks a sub-order DELIVERED:
 * - Writes an immutable ShopLedgerEntry in `shopLedger`
 * - Updates shop grossSales, completedOrders, platformFeesOwed, pendingPayout
 * - Recalculates Parent Order status (ONLY marks parent delivered when all active sub-orders are DELIVERED)
 */
export async function markSubOrderDeliveredTx(subOrderId: string): Promise<void> {
  let parentOrderIdForCheck: string | null = null;
  let assignedRiderId: string | null = null;

  await runTransaction(db, async (tx) => {
    const subRef = doc(db, 'subOrders', subOrderId);
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists()) throw new Error('Sub-order not found');
    const sub = { id: subSnap.id, ...(subSnap.data() as Omit<SubOrder, 'id'>) } as SubOrder;
    if (sub.status === 'DELIVERED') return;

    parentOrderIdForCheck = sub.parentOrderId;
    assignedRiderId = sub.riderId || null;

    const shopRef = doc(db, 'shops', sub.shopId);
    const shopSnap = await tx.get(shopRef);
    const dateKey = todayKey();
    const now = new Date().toISOString();

    const grossSales = toSafeNumber(sub.subtotal, 0);
    const commission = toSafeNumber(sub.platformFee, 0);
    const netEarnings = toSafeNumber(sub.shopEarnings, Math.max(0, grossSales - commission));

    tx.update(subRef, {
      status: 'DELIVERED',
      deliveredAt: now,
      deliveredDate: dateKey,
      updatedAt: now,
    });

    // Write immutable ledger record (idempotent ID per subOrder)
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

  // Recalculate parent order status across all sibling sub-orders
  if (parentOrderIdForCheck) {
    const siblingsSnap = await getDocs(
      query(collection(db, 'subOrders'), where('parentOrderId', '==', parentOrderIdForCheck))
    );
    const siblings = siblingsSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Omit<SubOrder, 'id'>) } as SubOrder)
    );
    const derivedStatus = calculateParentOrderStatus(siblings);
    const now = new Date().toISOString();

    await runTransaction(db, async (tx) => {
      const parentRef = doc(db, 'orders', parentOrderIdForCheck!);
      const parentSnap = await tx.get(parentRef);
      if (!parentSnap.exists()) return;

      tx.update(parentRef, {
        status: derivedStatus,
        ...(derivedStatus === 'delivered'
          ? { deliveredAt: now, deliveredDate: todayKey() }
          : {}),
        updatedAt: now,
      });

      if (derivedStatus === 'delivered' && assignedRiderId) {
        const riderRef = doc(db, 'riders', assignedRiderId);
        const riderSnap = await tx.get(riderRef);
        if (riderSnap.exists()) {
          const rider = riderSnap.data() as Rider;
          const parent = parentSnap.data() as Order;
          const grandTotal = toSafeNumber(parent.bill?.grandTotal, 0);
          const commission =
            rider.commissionType === 'percentage'
              ? Math.round((grandTotal * toSafeNumber(rider.commissionRate, 10)) / 100)
              : toSafeNumber(rider.commissionRate, 35);

          tx.update(riderRef, {
            status: 'online',
            currentOrderId: null,
            todayDeliveries: toSafePositiveInt(rider.todayDeliveries, 0) + 1,
            todayEarnings: toSafeNumber(rider.todayEarnings, 0) + commission,
            totalDeliveries: toSafePositiveInt(rider.totalDeliveries, 0) + 1,
            unpaidBalance: toSafeNumber(rider.unpaidBalance, 0) + commission,
            totalEarnings: toSafeNumber(rider.totalEarnings, 0) + commission,
            updatedAt: now,
          });
        }
      }
    });
  }
}

/**
 * Atomic single-rider assignment for a parent order + all active sub-orders.
 * Prevents two riders from accepting or being assigned to the same order.
 */
export async function assignRiderToClusterOrderTx(
  parentOrderId: string,
  manualRiderId?: string
): Promise<{ riderName: string }> {
  const [ridersSnap, subsSnap] = await Promise.all([
    getDocs(collection(db, 'riders')),
    getDocs(query(collection(db, 'subOrders'), where('parentOrderId', '==', parentOrderId))),
  ]);

  const candidateRiderIds = manualRiderId
    ? [manualRiderId]
    : ridersSnap.docs
        .filter((d) => {
          const r = d.data();
          return r.isActive !== false && r.status === 'online' && !r.currentOrderId;
        })
        .map((d) => d.id);

  if (candidateRiderIds.length === 0) {
    throw new Error('No online available riders found right now.');
  }

  const subIds = subsSnap.docs.map((d) => d.id);
  let assignedRiderName = '';

  await runTransaction(db, async (tx) => {
    const parentRef = doc(db, 'orders', parentOrderId);
    const parentSnap = await tx.get(parentRef);
    if (!parentSnap.exists()) throw new Error('Parent order not found');
    const parent = parentSnap.data() as Order;

    const riderSnaps = await Promise.all(
      candidateRiderIds.map((rid) => tx.get(doc(db, 'riders', rid)))
    );
    const anchorLat = toSafeNumber(
      parent.pickupStops?.[0]?.lat ?? parent.deliveryAddress?.lat,
      27.4287
    );
    const anchorLng = toSafeNumber(
      parent.pickupStops?.[0]?.lng ?? parent.deliveryAddress?.lng,
      85.0331
    );

    const availableRiders = riderSnaps
      .filter((r) => r.exists())
      .map((r) => ({ id: r.id, ...(r.data() as Omit<Rider, 'id'>) } as Rider))
      .filter((r) => r.isActive !== false && (!r.currentOrderId || r.currentOrderId === parentOrderId))
      .sort((a, b) => {
        const dA = calculateDistanceKm(anchorLat, anchorLng, a.lat ?? 27.4212, a.lng ?? 85.0427);
        const dB = calculateDistanceKm(anchorLat, anchorLng, b.lat ?? 27.4212, b.lng ?? 85.0427);
        return dA - dB;
      });

    const chosen = availableRiders[0];
    if (!chosen) {
      throw new Error('Selected rider is no longer available.');
    }

    const now = new Date().toISOString();
    assignedRiderName = chosen.name;

    tx.update(chosen.id ? doc(db, 'riders', chosen.id) : doc(db, 'riders', manualRiderId!), {
      status: 'busy',
      currentOrderId: parentOrderId,
      updatedAt: now,
    });

    tx.update(parentRef, {
      status: 'handover',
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
      handoverAt: now,
      updatedAt: now,
    });

    for (const sid of subIds) {
      const sRef = doc(db, 'subOrders', sid);
      const sSnap = await tx.get(sRef);
      if (!sSnap.exists()) continue;
      const sData = sSnap.data() as SubOrder;
      if (
        sData.status === 'ACCEPTED' ||
        sData.status === 'PREPARING' ||
        sData.status === 'PACKED' ||
        sData.status === 'PENDING_ACCEPTANCE'
      ) {
        tx.update(sRef, {
          status: 'ASSIGNED_TO_RIDER',
          riderId: chosen.id,
          riderName: chosen.name,
          riderPhone: chosen.phone,
          updatedAt: now,
        });
      }
    }
  });

  return { riderName: assignedRiderName };
}
