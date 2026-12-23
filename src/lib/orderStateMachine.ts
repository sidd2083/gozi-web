import { FulfillmentStage, OrderStatus, Shop, SubOrder, SubOrderStatus } from '@/types';

export const TERMINAL_ORDER_STATUSES: ReadonlySet<string> = new Set([
  'delivered',
  'cancelled',
  'failed',
  'rejected',
]);

export function normalizeOrderStatus(status?: string | null): string {
  return String(status || 'pending').trim().toLowerCase();
}

export function isOrderTerminal(status?: string | null): boolean {
  return TERMINAL_ORDER_STATUSES.has(normalizeOrderStatus(status));
}

export function isOrderActive(status?: string | null): boolean {
  return !isOrderTerminal(status);
}

export const ALLOWED_SUB_ORDER_TRANSITIONS: Record<SubOrderStatus, SubOrderStatus[]> = {
  PENDING_ACCEPTANCE: ['AWAITING_ADMIN_CONTACT', 'ACCEPTED', 'REJECTED', 'TIMED_OUT', 'CANCELLED', 'FAILED'],
  AWAITING_ADMIN_CONTACT: ['ACCEPTED', 'REJECTED', 'TIMED_OUT', 'CANCELLED', 'FAILED'],
  ACCEPTED: ['PREPARING', 'PACKED', 'REJECTED', 'CANCELLED', 'FAILED'],
  PREPARING: ['PACKED', 'CANCELLED', 'FAILED'],
  PACKED: ['ASSIGNED_TO_RIDER', 'CANCELLED', 'FAILED'],
  ASSIGNED_TO_RIDER: ['PICKED_UP', 'CANCELLED', 'FAILED'],
  PICKED_UP: ['DELIVERED', 'FAILED'],
  DELIVERED: [],
  REJECTED: [],
  CANCELLED: [],
  TIMED_OUT: [],
  FAILED: [],
};

export function assertValidSubOrderTransition(
  current: SubOrderStatus,
  next: SubOrderStatus
): void {
  if (current === next) return;
  const allowed = ALLOWED_SUB_ORDER_TRANSITIONS[current] || [];
  if (!allowed.includes(next)) {
    throw new Error(`Invalid sub-order status transition from ${current} to ${next}.`);
  }
}

export function deriveParentOrderState(subOrders: SubOrder[]): {
  status: OrderStatus;
  fulfillmentStage: FulfillmentStage;
} {
  if (!subOrders || subOrders.length === 0) {
    return { status: 'pending', fulfillmentStage: 'ORDER_PLACED' };
  }

  const active = subOrders.filter(
    (s) => s.status !== 'CANCELLED' && s.status !== 'REJECTED' && s.status !== 'FAILED'
  );

  if (active.length === 0) {
    const hasFailure = subOrders.some((s) => s.status === 'REJECTED' || s.status === 'FAILED');
    if (hasFailure) {
      return { status: 'needs_admin_intervention', fulfillmentStage: 'FAILED' };
    }
    return { status: 'cancelled', fulfillmentStage: 'CANCELLED' };
  }

  if (active.every((s) => s.status === 'DELIVERED')) {
    return { status: 'delivered', fulfillmentStage: 'DELIVERED' };
  }
  if (active.every((s) => s.status === 'PICKED_UP' || s.status === 'DELIVERED')) {
    return { status: 'out_for_delivery', fulfillmentStage: 'ON_THE_WAY' };
  }
  if (active.some((s) => s.status === 'PICKED_UP' || s.status === 'DELIVERED')) {
    return { status: 'partially_picked_up', fulfillmentStage: 'ON_THE_WAY' };
  }
  if (active.some((s) => s.status === 'ASSIGNED_TO_RIDER')) {
    return { status: 'handover', fulfillmentStage: 'RIDER_ASSIGNED' };
  }
  if (active.every((s) => s.status === 'PACKED')) {
    return { status: 'ready_for_pickup', fulfillmentStage: 'PACKED' };
  }
  if (active.some((s) => s.status === 'PREPARING' || s.status === 'PACKED')) {
    return { status: 'shops_preparing', fulfillmentStage: 'PREPARING' };
  }
  if (active.some((s) => s.status === 'AWAITING_ADMIN_CONTACT')) {
    return { status: 'awaiting_admin_contact', fulfillmentStage: 'WAITING_FOR_SHOP_ACCEPTANCE' };
  }
  if (active.every((s) => s.status === 'ACCEPTED')) {
    return { status: 'all_shops_confirmed', fulfillmentStage: 'SHOP_ACCEPTED' };
  }
  if (active.some((s) => s.status === 'ACCEPTED')) {
    return { status: 'partially_accepted', fulfillmentStage: 'SHOP_ACCEPTED' };
  }

  return { status: 'processing', fulfillmentStage: 'WAITING_FOR_SHOP_ACCEPTANCE' };
}

/**
 * Returns current time in Nepal Standard Time (UTC+05:45) as minutes since midnight (0..1439).
 */
export function getNepalMinutesNow(now = new Date()): number {
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  return (utcMinutes + 5 * 60 + 45) % (24 * 60);
}

export function parseTimeToMinutes(hhmm?: string): number | null {
  if (!hhmm || typeof hhmm !== 'string') return null;
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return h * 60 + min;
}

export function isWithinOperatingHours(
  openTime?: string,
  closeTime?: string,
  now = new Date()
): boolean {
  const openMin = parseTimeToMinutes(openTime);
  const closeMin = parseTimeToMinutes(closeTime);
  if (openMin === null || closeMin === null) return true;
  if (openMin === closeMin) return true; // 24-hour configuration

  const currentMin = getNepalMinutesNow(now);
  if (openMin < closeMin) {
    return currentMin >= openMin && currentMin < closeMin;
  }
  // Overnight window (e.g., 18:00 -> 02:00)
  return currentMin >= openMin || currentMin < closeMin;
}

export function evaluateShopAvailability(
  shop: Partial<Shop> | null | undefined,
  now = new Date()
): { eligible: boolean; reason?: string } {
  if (!shop) {
    return { eligible: false, reason: 'Shop record missing.' };
  }
  if (shop.isActive !== true) {
    return { eligible: false, reason: 'Shop account is suspended or inactive.' };
  }
  if (shop.isOpen !== true) {
    return { eligible: false, reason: 'Shop is marked closed.' };
  }
  if (shop.isTemporarilyClosed === true) {
    if (!shop.temporaryClosedUntil || new Date(shop.temporaryClosedUntil).getTime() > now.getTime()) {
      return {
        eligible: false,
        reason: shop.temporaryClosedReason || 'Shop is temporarily closed.',
      };
    }
  }
  if (shop.isAcceptingOrders === false || String(shop.isAcceptingOrders) === 'false') {
    return { eligible: false, reason: 'Shop is not accepting orders (OFF).' };
  }
  if (shop.operatingHoursEnabled === true && !isWithinOperatingHours(shop.openTime, shop.closeTime, now)) {
    return {
      eligible: false,
      reason: `Shop is outside operating hours (${shop.openTime} - ${shop.closeTime}).`,
    };
  }
  const lat = Number(shop.latitude);
  const lng = Number(shop.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return { eligible: false, reason: 'Shop coordinates are invalid.' };
  }
  return { eligible: true };
}

export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}
