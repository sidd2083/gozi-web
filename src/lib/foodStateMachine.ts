import { FoodOrderStatus } from '@/types/food';

/**
 * Strict Food Order State Machine
 * Enforces:
 * - Exclusive restaurant routing (never auto-transfers to another restaurant)
 * - Rejection or acceptance timeout routes strictly to `awaiting_admin_intervention`
 * - Atomic, predictable transitions for restaurant, rider, and admin
 */
export const ALLOWED_FOOD_TRANSITIONS: Record<FoodOrderStatus, readonly FoodOrderStatus[]> = {
  pending_confirmation: ['sent_to_restaurant', 'awaiting_admin_intervention', 'cancelled'],
  sent_to_restaurant: ['accepted', 'rejected', 'awaiting_admin_intervention', 'cancelled'],
  accepted: ['preparing', 'ready_for_pickup', 'awaiting_admin_intervention', 'cancelled'],
  rejected: ['awaiting_admin_intervention', 'sent_to_restaurant', 'cancelled', 'refund_pending'],
  awaiting_admin_intervention: ['sent_to_restaurant', 'cancelled', 'refund_pending', 'refunded'],
  preparing: ['ready_for_pickup', 'awaiting_admin_intervention', 'cancelled'],
  ready_for_pickup: ['rider_assigned', 'picked_up', 'awaiting_admin_intervention', 'cancelled'],
  rider_assigned: ['picked_up', 'ready_for_pickup', 'awaiting_admin_intervention', 'cancelled'],
  picked_up: ['on_the_way', 'delivered', 'cancelled'],
  on_the_way: ['delivered', 'cancelled'],
  delivered: ['refund_pending'],
  cancelled: ['refund_pending', 'refunded'],
  refund_pending: ['refunded'],
  refunded: [],
};

export function canTransitionFoodOrder(
  from: FoodOrderStatus,
  to: FoodOrderStatus
): boolean {
  if (from === to) return true; // Idempotent same-state replay allowed safely
  return ALLOWED_FOOD_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertValidFoodOrderTransition(
  from: FoodOrderStatus,
  to: FoodOrderStatus
): void {
  if (!canTransitionFoodOrder(from, to)) {
    throw new Error(`Invalid food order transition: ${from} -> ${to}`);
  }
}

export function isFoodOrderActive(status: FoodOrderStatus): boolean {
  return ![
    'delivered',
    'cancelled',
    'refunded',
  ].includes(status);
}

export function getFoodStatusLabel(status: FoodOrderStatus): string {
  switch (status) {
    case 'pending_confirmation':
      return 'Pending Confirmation';
    case 'sent_to_restaurant':
      return 'Waiting for Restaurant';
    case 'accepted':
      return 'Restaurant Accepted';
    case 'rejected':
      return 'Rejected by Restaurant';
    case 'awaiting_admin_intervention':
      return 'Needs Admin Action';
    case 'preparing':
      return 'Preparing Food';
    case 'ready_for_pickup':
      return 'Ready for Pickup';
    case 'rider_assigned':
      return 'Rider Assigned';
    case 'picked_up':
      return 'Picked Up';
    case 'on_the_way':
      return 'On the Way';
    case 'delivered':
      return 'Delivered';
    case 'cancelled':
      return 'Cancelled';
    case 'refund_pending':
      return 'Refund Pending';
    case 'refunded':
      return 'Refunded';
    default:
      return status;
  }
}

export function computeFoodItemUnitPrice(
  basePrice: number,
  selectedVariants: Array<{ priceDelta: number; isAbsolutePrice?: boolean }>,
  selectedAddOns: Array<{ price: number }>
): number {
  let unit = Number.isFinite(basePrice) && basePrice > 0 ? basePrice : 0;
  for (const v of selectedVariants || []) {
    if (v.isAbsolutePrice && Number.isFinite(v.priceDelta) && v.priceDelta > 0) {
      unit = v.priceDelta;
    } else if (Number.isFinite(v.priceDelta)) {
      unit += v.priceDelta;
    }
  }
  for (const a of selectedAddOns || []) {
    if (Number.isFinite(a.price) && a.price > 0) {
      unit += a.price;
    }
  }
  return Math.max(0, Math.round(unit));
}
