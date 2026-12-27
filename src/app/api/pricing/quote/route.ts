import { NextRequest, NextResponse } from 'next/server';
import {
  calculateVerticalDeliveryPricing,
  DEFAULT_DELIVERY_PRICING,
  normalizeDeliveryPricingConfig,
  type DeliveryPricingConfig,
} from '@/lib/pricingEngine';
import {
  evaluatePromoCode,
  normalizePromoCode,
  type PromoCode,
} from '@/lib/promoEngine';
import { fetchPublicFirestoreDoc } from '@/lib/serverAuth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';

interface QuoteVerticalInput {
  subtotal: number;
  origin?: { lat?: number | null; lng?: number | null } | null;
  destination?: { lat?: number | null; lng?: number | null } | null;
  restaurantId?: string;
  items?: Array<{ categoryId?: string; lineTotal: number }>;
}

const MAX_BODY_BYTES = 32 * 1024;
const SERVER_CACHE_TTL_MS = 60_000;

let cachedPricing: { value: DeliveryPricingConfig; expiresAt: number } | null = null;
const cachedPromos = new Map<string, { value: PromoCode | null; expiresAt: number }>();

async function getAuthoritativePricingConfig(): Promise<DeliveryPricingConfig> {
  const now = Date.now();
  if (cachedPricing && now < cachedPricing.expiresAt) return cachedPricing.value;
  const raw = await fetchPublicFirestoreDoc('settings', 'deliveryPricing');
  const value = raw
    ? normalizeDeliveryPricingConfig(raw as Partial<DeliveryPricingConfig>)
    : DEFAULT_DELIVERY_PRICING;
  cachedPricing = { value, expiresAt: now + SERVER_CACHE_TTL_MS };
  return value;
}

async function getAuthoritativePromo(code: string): Promise<PromoCode | null> {
  const now = Date.now();
  const hit = cachedPromos.get(code);
  if (hit && now < hit.expiresAt) return hit.value;
  const raw = await fetchPublicFirestoreDoc('promoCodes', code);
  const value = raw ? ({ id: code, ...(raw as Omit<PromoCode, 'id'>) }) : null;
  if (cachedPromos.size > 200) cachedPromos.clear();
  cachedPromos.set(code, { value, expiresAt: now + 30_000 });
  return value;
}

function clampMoney(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 500_000);
}

/**
 * Authoritative quote computation endpoint.
 * SECURITY: NEVER trusts client-supplied `pricingConfig`, `promo` objects, or `distanceKm`.
 * Always reads live `settings/deliveryPricing` and `promoCodes/{code}` server-side!
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req.headers);
    const rl = checkRateLimit(`quote:${ip}`, 120, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many quote requests. Please slow down.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
      );
    }

    const rawText = await req.text();
    if (rawText.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Request payload too large.' }, { status: 413 });
    }

    let body: any;
    try {
      body = JSON.parse(rawText);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const config = await getAuthoritativePricingConfig();

    const groceryInput = body.grocery as QuoteVerticalInput | null | undefined;
    const foodInput = body.food as QuoteVerticalInput | null | undefined;

    const grocery =
      groceryInput && clampMoney(groceryInput.subtotal) > 0
        ? calculateVerticalDeliveryPricing({
            vertical: 'grocery',
            itemSubtotal: clampMoney(groceryInput.subtotal),
            origin: groceryInput.origin || undefined,
            destination: groceryInput.destination || undefined,
            config,
          })
        : null;

    let food = null;
    if (foodInput && clampMoney(foodInput.subtotal) > 0) {
      // Look up authoritative restaurant coordinates when restaurantId is supplied
      let origin = foodInput.origin || undefined;
      if (typeof foodInput.restaurantId === 'string' && foodInput.restaurantId.trim()) {
        const restDoc = await fetchPublicFirestoreDoc('restaurants', foodInput.restaurantId.trim());
        if (restDoc && typeof restDoc.lat === 'number' && typeof restDoc.lng === 'number') {
          origin = { lat: restDoc.lat, lng: restDoc.lng };
        }
      }
      food = calculateVerticalDeliveryPricing({
        vertical: 'food',
        itemSubtotal: clampMoney(foodInput.subtotal),
        origin,
        destination: foodInput.destination || undefined,
        config,
      });
    }

    const cleanCode = normalizePromoCode(
      typeof body.promoCode === 'string' ? body.promoCode : ''
    );
    let promoResult = null;
    if (cleanCode) {
      const serverPromo = await getAuthoritativePromo(cleanCode);
      promoResult = evaluatePromoCode(serverPromo, {
        userId: typeof body.userId === 'string' ? body.userId.slice(0, 128) : null,
        grocery: grocery
          ? {
              subtotal: grocery.itemSubtotal,
              deliveryFee: grocery.deliveryFee,
              smallOrderCharge: grocery.smallOrderCharge,
              items: Array.isArray(groceryInput?.items)
                ? groceryInput!.items.slice(0, 200).map((it) => ({
                    categoryId: typeof it?.categoryId === 'string' ? it.categoryId : undefined,
                    lineTotal: clampMoney(it?.lineTotal),
                  }))
                : [],
            }
          : null,
        food: food
          ? {
              subtotal: food.itemSubtotal,
              deliveryFee: food.deliveryFee,
              smallOrderCharge: food.smallOrderCharge,
              restaurantId: String(foodInput?.restaurantId || '').slice(0, 128),
              items: Array.isArray(foodInput?.items)
                ? foodInput!.items.slice(0, 200).map((it) => ({
                    categoryId: typeof it?.categoryId === 'string' ? it.categoryId : undefined,
                    lineTotal: clampMoney(it?.lineTotal),
                  }))
                : [],
            }
          : null,
      });
    }

    const itemSubtotal = (grocery?.itemSubtotal || 0) + (food?.itemSubtotal || 0);
    const deliveryCharge = (grocery?.deliveryFee || 0) + (food?.deliveryFee || 0);
    const smallOrderCharge = (grocery?.smallOrderCharge || 0) + (food?.smallOrderCharge || 0);
    const promoDiscount = promoResult?.valid ? promoResult.totalDiscount : 0;
    const grandTotal = Math.max(0, itemSubtotal + deliveryCharge + smallOrderCharge - promoDiscount);

    return NextResponse.json(
      {
        pricingConfig: config,
        grocery,
        food,
        promo: promoResult,
        summary: {
          itemSubtotal,
          deliveryCharge,
          smallOrderCharge,
          promoDiscount,
          grandTotal,
        },
        note: 'Order placement atomically re-verifies prices, stock, distance, and promo usage inside Firestore transactions.',
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to compute pricing quote.' },
      { status: 500 }
    );
  }
}
