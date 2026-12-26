// ============================================================================
// GOZI CENTRALIZED DYNAMIC DELIVERY PRICING ENGINE
// Single source of truth for Food & Grocery fractional-km delivery fees,
// free-delivery thresholds, separate small-order charges, and NPR half-up rounding.
// ============================================================================

export interface DeliveryPricingConfig {
  foodFirstKmFee: number;
  foodAdditionalKmFee: number;
  foodFreeDeliveryThreshold: number;
  foodSmallOrderThreshold: number;
  foodSmallOrderCharge: number;
  groceryFirstKmFee: number;
  groceryAdditionalKmFee: number;
  groceryFreeDeliveryThreshold: number;
  grocerySmallOrderThreshold: number;
  grocerySmallOrderCharge: number;
  maxValidDistanceKm: number;
  fallbackDistanceKm: number;
  updatedAt?: string;
}

export const DEFAULT_DELIVERY_PRICING: DeliveryPricingConfig = {
  foodFirstKmFee: 20,
  foodAdditionalKmFee: 15,
  foodFreeDeliveryThreshold: 600,
  foodSmallOrderThreshold: 200,
  foodSmallOrderCharge: 12,
  groceryFirstKmFee: 15,
  groceryAdditionalKmFee: 10,
  groceryFreeDeliveryThreshold: 350,
  grocerySmallOrderThreshold: 150,
  grocerySmallOrderCharge: 10,
  maxValidDistanceKm: 25,
  fallbackDistanceKm: 1.5,
};

// Default Gozi Central Grocery Hub (Hetauda)
export const GOZI_DEFAULT_HUB_COORDS = {
  lat: 27.421278,
  lng: 85.042722,
};

export interface GeoPoint {
  lat?: number | null;
  lng?: number | null;
}

export interface VerticalFeeBreakdown {
  vertical: 'food' | 'grocery';
  itemSubtotal: number;
  distanceKm: number; // Exact unrounded fractional km (rounded only to 4 decimals for storage)
  distanceFallbackUsed: boolean;
  distanceSource: 'gps' | 'fallback';
  rawDeliveryFee: number; // Exact unrounded mathematical calculation
  baseDeliveryFee: number; // Half-up rounded payable delivery charge before promo / free-delivery threshold
  deliveryFee: number; // Final delivery charge after free-delivery threshold (before promo)
  isFreeDeliveryByThreshold: boolean;
  freeDeliveryThreshold: number;
  amountLeftForFreeDelivery: number;
  smallOrderCharge: number; // Independent from delivery fee!
  smallOrderThreshold: number;
  pricingSnapshot: {
    firstKmFee: number;
    additionalKmFee: number;
    freeDeliveryThreshold: number;
    smallOrderThreshold: number;
    smallOrderCharge: number;
  };
}

/**
 * Consistent NPR currency rounding policy:
 * Round to nearest whole rupee, with half rupees (e.g. 27.50, 42.50) rounded UPWARD.
 */
export function roundNprHalfUp(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value + 0.5 + 1e-9);
}

/**
 * Validates a pair of coordinates (rejects NaN, null, (0,0), and out-of-bounds).
 */
export function isValidGeoPoint(pt?: GeoPoint | null): pt is { lat: number; lng: number } {
  if (!pt) return false;
  const lat = Number(pt.lat);
  const lng = Number(pt.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false;
  if (Math.abs(lat) < 0.001 && Math.abs(lng) < 0.001) return false;
  return true;
}

/**
 * Haversine distance in exact fractional kilometers (DO NOT round down to integer km!).
 */
export function computeExactDistanceKm(
  origin: GeoPoint | null | undefined,
  destination: GeoPoint | null | undefined,
  config: DeliveryPricingConfig = DEFAULT_DELIVERY_PRICING
): { distanceKm: number; fallbackUsed: boolean; source: 'gps' | 'fallback' } {
  const safeFallback = Number.isFinite(config.fallbackDistanceKm) && config.fallbackDistanceKm > 0
    ? config.fallbackDistanceKm
    : 1.5;
  const maxKm = Number.isFinite(config.maxValidDistanceKm) && config.maxValidDistanceKm > 0
    ? config.maxValidDistanceKm
    : 25;

  if (!isValidGeoPoint(origin) || !isValidGeoPoint(destination)) {
    return { distanceKm: safeFallback, fallbackUsed: true, source: 'fallback' };
  }

  const R = 6371;
  const dLat = ((destination.lat - origin.lat) * Math.PI) / 180;
  const dLng = ((destination.lng - origin.lng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((origin.lat * Math.PI) / 180) *
      Math.cos((destination.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const rawKm = R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));

  if (!Number.isFinite(rawKm) || rawKm < 0 || rawKm > maxKm) {
    return { distanceKm: safeFallback, fallbackUsed: true, source: 'fallback' };
  }

  // Keep 4 decimal precision (0.1 meter resolution) — never floor/truncate km
  return {
    distanceKm: Math.round(rawKm * 10000) / 10000,
    fallbackUsed: false,
    source: 'gps',
  };
}

/**
 * Normalizes and validates admin-configured pricing settings safely.
 */
export function normalizeDeliveryPricingConfig(
  raw?: Partial<DeliveryPricingConfig> | null
): DeliveryPricingConfig {
  const num = (v: unknown, fallback: number, min = 0) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min ? n : fallback;
  };
  return {
    foodFirstKmFee: num(raw?.foodFirstKmFee, DEFAULT_DELIVERY_PRICING.foodFirstKmFee),
    foodAdditionalKmFee: num(raw?.foodAdditionalKmFee, DEFAULT_DELIVERY_PRICING.foodAdditionalKmFee),
    foodFreeDeliveryThreshold: num(
      raw?.foodFreeDeliveryThreshold,
      DEFAULT_DELIVERY_PRICING.foodFreeDeliveryThreshold
    ),
    foodSmallOrderThreshold: num(
      raw?.foodSmallOrderThreshold,
      DEFAULT_DELIVERY_PRICING.foodSmallOrderThreshold
    ),
    foodSmallOrderCharge: num(raw?.foodSmallOrderCharge, DEFAULT_DELIVERY_PRICING.foodSmallOrderCharge),
    groceryFirstKmFee: num(raw?.groceryFirstKmFee, DEFAULT_DELIVERY_PRICING.groceryFirstKmFee),
    groceryAdditionalKmFee: num(
      raw?.groceryAdditionalKmFee,
      DEFAULT_DELIVERY_PRICING.groceryAdditionalKmFee
    ),
    groceryFreeDeliveryThreshold: num(
      raw?.groceryFreeDeliveryThreshold,
      DEFAULT_DELIVERY_PRICING.groceryFreeDeliveryThreshold
    ),
    grocerySmallOrderThreshold: num(
      raw?.grocerySmallOrderThreshold,
      DEFAULT_DELIVERY_PRICING.grocerySmallOrderThreshold
    ),
    grocerySmallOrderCharge: num(
      raw?.grocerySmallOrderCharge,
      DEFAULT_DELIVERY_PRICING.grocerySmallOrderCharge
    ),
    maxValidDistanceKm: num(raw?.maxValidDistanceKm, DEFAULT_DELIVERY_PRICING.maxValidDistanceKm, 1),
    fallbackDistanceKm: num(raw?.fallbackDistanceKm, DEFAULT_DELIVERY_PRICING.fallbackDistanceKm, 0.1),
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

/**
 * Computes delivery fee and independent small-order charge for Food OR Grocery.
 * Formula: firstKmFee + max(0, distanceKm - 1) * additionalKmFee
 * Free delivery removes delivery fee only; small-order charge is independent!
 */
export function calculateVerticalDeliveryPricing(params: {
  vertical: 'food' | 'grocery';
  itemSubtotal: number;
  distanceKm?: number | null;
  origin?: GeoPoint | null;
  destination?: GeoPoint | null;
  config?: Partial<DeliveryPricingConfig> | null;
}): VerticalFeeBreakdown {
  const cfg = normalizeDeliveryPricingConfig(params.config);
  const subtotal = Math.max(0, Number.isFinite(params.itemSubtotal) ? params.itemSubtotal : 0);

  const isFood = params.vertical === 'food';
  const firstKmFee = isFood ? cfg.foodFirstKmFee : cfg.groceryFirstKmFee;
  const additionalKmFee = isFood ? cfg.foodAdditionalKmFee : cfg.groceryAdditionalKmFee;
  const freeDeliveryThreshold = isFood
    ? cfg.foodFreeDeliveryThreshold
    : cfg.groceryFreeDeliveryThreshold;
  const smallOrderThreshold = isFood
    ? cfg.foodSmallOrderThreshold
    : cfg.grocerySmallOrderThreshold;
  const smallOrderChargeCfg = isFood ? cfg.foodSmallOrderCharge : cfg.grocerySmallOrderCharge;

  let distanceKm: number;
  let distanceFallbackUsed = false;
  let distanceSource: 'gps' | 'fallback' = 'gps';

  if (typeof params.distanceKm === 'number' && Number.isFinite(params.distanceKm) && params.distanceKm >= 0) {
    distanceKm = Math.round(params.distanceKm * 10000) / 10000;
  } else {
    const computed = computeExactDistanceKm(
      params.origin || (isFood ? null : GOZI_DEFAULT_HUB_COORDS),
      params.destination,
      cfg
    );
    distanceKm = computed.distanceKm;
    distanceFallbackUsed = computed.fallbackUsed;
    distanceSource = computed.source;
  }

  const extraKm = Math.max(0, distanceKm - 1);
  const rawDeliveryFee =
    subtotal <= 0 ? 0 : Math.round((firstKmFee + extraKm * additionalKmFee) * 100) / 100;
  const baseDeliveryFee = subtotal <= 0 ? 0 : roundNprHalfUp(rawDeliveryFee);

  const isFreeDeliveryByThreshold =
    subtotal > 0 && freeDeliveryThreshold > 0 && subtotal >= freeDeliveryThreshold;
  const deliveryFee = isFreeDeliveryByThreshold ? 0 : baseDeliveryFee;
  const amountLeftForFreeDelivery =
    freeDeliveryThreshold > 0 && subtotal < freeDeliveryThreshold
      ? Math.max(0, Math.round((freeDeliveryThreshold - subtotal) * 100) / 100)
      : 0;

  // Separate small-order charge — never bundled inside delivery fee & never removed by free delivery!
  const smallOrderCharge =
    subtotal > 0 && smallOrderThreshold > 0 && subtotal < smallOrderThreshold
      ? roundNprHalfUp(smallOrderChargeCfg)
      : 0;

  return {
    vertical: params.vertical,
    itemSubtotal: Math.round(subtotal * 100) / 100,
    distanceKm,
    distanceFallbackUsed,
    distanceSource,
    rawDeliveryFee,
    baseDeliveryFee,
    deliveryFee,
    isFreeDeliveryByThreshold,
    freeDeliveryThreshold,
    amountLeftForFreeDelivery,
    smallOrderCharge,
    smallOrderThreshold,
    pricingSnapshot: {
      firstKmFee,
      additionalKmFee,
      freeDeliveryThreshold,
      smallOrderThreshold,
      smallOrderCharge: smallOrderChargeCfg,
    },
  };
}
