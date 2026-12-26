// ============================================================================
// GOZI CENTRALIZED PROMO CODE ENGINE
// Supports 5 discount types, category/restaurant scoping, restrictions,
// transparent rejection reasons, and zero negative totals.
// ============================================================================

import { roundNprHalfUp } from './pricingEngine';

export type PromoDiscountType =
  | 'PERCENTAGE'
  | 'FIXED_AMOUNT'
  | 'FREE_DELIVERY'
  | 'DELIVERY_FIXED_DISCOUNT'
  | 'DELIVERY_PERCENT_DISCOUNT';

export type PromoScope =
  | 'ALL'
  | 'FOOD'
  | 'GROCERY'
  | 'GROCERY_CATEGORY'
  | 'RESTAURANT';

export interface PromoCode {
  id: string;
  code: string; // Uppercase trimmed
  description: string;
  discountType: PromoDiscountType;
  discountValue: number; // % (0-100) or flat NPR depending on type
  maxDiscount?: number; // Optional cap in NPR for percentage discounts (0 = uncapped)
  scope: PromoScope;
  eligibleCategoryIds?: string[]; // For GROCERY_CATEGORY
  eligibleRestaurantIds?: string[]; // For RESTAURANT
  minCartValue: number;
  startDate?: string; // ISO date/datetime
  expiryDate?: string; // ISO date/datetime
  totalUsageLimit: number; // 0 = unlimited
  perUserUsageLimit: number; // 0 = unlimited
  usedCount: number;
  totalDiscountGiven: number;
  newCustomersOnly?: boolean;
  eligibleUserIds?: string[]; // Empty/undefined = all customers
  allowCombine?: boolean;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface PromoEvaluationContext {
  userId?: string | null;
  isNewCustomer?: boolean;
  userUsageCount?: number;
  nowMs?: number;
  grocery?: {
    subtotal: number;
    deliveryFee: number;
    smallOrderCharge: number;
    items: Array<{ categoryId?: string; lineTotal: number }>;
  } | null;
  food?: {
    subtotal: number;
    deliveryFee: number;
    smallOrderCharge: number;
    restaurantId: string;
    items: Array<{ categoryId?: string; lineTotal: number }>;
  } | null;
}

export interface PromoEvaluationResult {
  valid: boolean;
  code: string;
  reason?: string;
  eligibleSubtotal: number;
  eligibleDeliveryFee: number;
  itemDiscount: number;
  deliveryDiscount: number;
  totalDiscount: number;
  scope: PromoScope;
  discountType?: PromoDiscountType;
  label?: string;
}

export function normalizePromoCode(raw: string): string {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

export function isPromoExpired(promo: PromoCode, nowMs = Date.now()): boolean {
  if (!promo.expiryDate) return false;
  const raw = String(promo.expiryDate).trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? Date.parse(`${raw}T23:59:59.999Z`)
    : Date.parse(raw);
  return Number.isFinite(parsed) && nowMs > parsed;
}

export function isPromoNotStarted(promo: PromoCode, nowMs = Date.now()): boolean {
  if (!promo.startDate) return false;
  const raw = String(promo.startDate).trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? Date.parse(`${raw}T00:00:00.000Z`)
    : Date.parse(raw);
  return Number.isFinite(parsed) && nowMs < parsed;
}

export function evaluatePromoCode(
  promo: PromoCode | null | undefined,
  ctx: PromoEvaluationContext
): PromoEvaluationResult {
  const code = normalizePromoCode(promo?.code || '');
  const fail = (reason: string): PromoEvaluationResult => ({
    valid: false,
    code,
    reason,
    eligibleSubtotal: 0,
    eligibleDeliveryFee: 0,
    itemDiscount: 0,
    deliveryDiscount: 0,
    totalDiscount: 0,
    scope: promo?.scope || 'ALL',
  });

  if (!promo) return fail('Invalid promo code. Please check spelling and try again.');
  if (promo.isActive === false) return fail('This promo code is currently disabled.');

  const nowMs = ctx.nowMs ?? Date.now();
  if (isPromoNotStarted(promo, nowMs)) return fail('This promo code is not active yet.');
  if (isPromoExpired(promo, nowMs)) return fail('Promo expired.');

  const totalLimit = Number(promo.totalUsageLimit || 0);
  if (totalLimit > 0 && Number(promo.usedCount || 0) >= totalLimit) {
    return fail('Usage limit reached for this promo code.');
  }

  const perUserLimit = Number(promo.perUserUsageLimit || 0);
  if (perUserLimit > 0 && Number(ctx.userUsageCount || 0) >= perUserLimit) {
    return fail('You have already used this promo code the maximum number of times.');
  }

  if (promo.newCustomersOnly && ctx.isNewCustomer === false) {
    return fail('This offer is valid for new customers only.');
  }

  if (
    Array.isArray(promo.eligibleUserIds) &&
    promo.eligibleUserIds.length > 0 &&
    (!ctx.userId || !promo.eligibleUserIds.includes(ctx.userId))
  ) {
    return fail('You are not eligible for this offer.');
  }

  const gSub = Math.max(0, Number(ctx.grocery?.subtotal || 0));
  const gDel = Math.max(0, Number(ctx.grocery?.deliveryFee || 0));
  const fSub = Math.max(0, Number(ctx.food?.subtotal || 0));
  const fDel = Math.max(0, Number(ctx.food?.deliveryFee || 0));

  let eligibleSubtotal = 0;
  let eligibleDeliveryFee = 0;

  switch (promo.scope) {
    case 'FOOD': {
      if (fSub <= 0) return fail('This code is valid only for Food orders.');
      eligibleSubtotal = fSub;
      eligibleDeliveryFee = fDel;
      break;
    }
    case 'GROCERY': {
      if (gSub <= 0) return fail('This code is valid only for Grocery orders.');
      eligibleSubtotal = gSub;
      eligibleDeliveryFee = gDel;
      break;
    }
    case 'GROCERY_CATEGORY': {
      if (gSub <= 0 || !ctx.grocery?.items?.length) {
        return fail('This code is valid only for selected Grocery categories.');
      }
      const allowed = new Set(promo.eligibleCategoryIds || []);
      eligibleSubtotal = ctx.grocery.items
        .filter((it) => it.categoryId && allowed.has(it.categoryId))
        .reduce((sum, it) => sum + Math.max(0, Number(it.lineTotal || 0)), 0);
      if (eligibleSubtotal <= 0) {
        return fail('Your cart does not contain items from the eligible category.');
      }
      eligibleDeliveryFee = gDel;
      break;
    }
    case 'RESTAURANT': {
      const allowed = new Set(promo.eligibleRestaurantIds || []);
      if (fSub <= 0 || !ctx.food?.restaurantId || !allowed.has(ctx.food.restaurantId)) {
        return fail('This code is not valid for the selected restaurant.');
      }
      eligibleSubtotal = fSub;
      eligibleDeliveryFee = fDel;
      break;
    }
    case 'ALL':
    default: {
      eligibleSubtotal = gSub + fSub;
      eligibleDeliveryFee = gDel + fDel;
      break;
    }
  }

  if (eligibleSubtotal <= 0) {
    return fail('Add eligible items to apply this promo code.');
  }

  const minVal = Math.max(0, Number(promo.minCartValue || 0));
  if (minVal > 0 && eligibleSubtotal < minVal) {
    return fail(`Minimum cart value of Rs. ${minVal} not reached (add Rs. ${roundNprHalfUp(minVal - eligibleSubtotal)} more).`);
  }

  const rawVal = Math.max(0, Number(promo.discountValue || 0));
  const maxCap = Math.max(0, Number(promo.maxDiscount || 0));

  let itemDiscount = 0;
  let deliveryDiscount = 0;
  let label = '';

  switch (promo.discountType) {
    case 'PERCENTAGE': {
      const pct = Math.min(100, rawVal);
      let d = (eligibleSubtotal * pct) / 100;
      if (maxCap > 0) d = Math.min(d, maxCap);
      itemDiscount = Math.min(eligibleSubtotal, roundNprHalfUp(d));
      label = `${pct}% OFF${maxCap > 0 ? ` (up to Rs. ${maxCap})` : ''}`;
      break;
    }
    case 'FIXED_AMOUNT': {
      itemDiscount = Math.min(eligibleSubtotal, roundNprHalfUp(rawVal));
      label = `Rs. ${itemDiscount} OFF`;
      break;
    }
    case 'FREE_DELIVERY': {
      deliveryDiscount = eligibleDeliveryFee;
      label = 'FREE DELIVERY';
      if (deliveryDiscount <= 0) {
        return fail('Your delivery is already free on this order.');
      }
      break;
    }
    case 'DELIVERY_FIXED_DISCOUNT': {
      deliveryDiscount = Math.min(eligibleDeliveryFee, roundNprHalfUp(rawVal));
      label = `Rs. ${roundNprHalfUp(rawVal)} off delivery`;
      if (deliveryDiscount <= 0) {
        return fail('Your delivery is already free on this order.');
      }
      break;
    }
    case 'DELIVERY_PERCENT_DISCOUNT': {
      const pct = Math.min(100, rawVal);
      let d = (eligibleDeliveryFee * pct) / 100;
      if (maxCap > 0) d = Math.min(d, maxCap);
      deliveryDiscount = Math.min(eligibleDeliveryFee, roundNprHalfUp(d));
      label = `${pct}% off delivery`;
      if (deliveryDiscount <= 0) {
        return fail('Your delivery is already free on this order.');
      }
      break;
    }
    default:
      return fail('Unsupported promo discount configuration.');
  }

  const totalDiscount = roundNprHalfUp(itemDiscount + deliveryDiscount);
  return {
    valid: true,
    code,
    eligibleSubtotal,
    eligibleDeliveryFee,
    itemDiscount,
    deliveryDiscount,
    totalDiscount,
    scope: promo.scope,
    discountType: promo.discountType,
    label,
  };
}
