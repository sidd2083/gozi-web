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

interface QuoteVerticalInput {
  subtotal: number;
  origin?: { lat?: number | null; lng?: number | null } | null;
  destination?: { lat?: number | null; lng?: number | null } | null;
  distanceKm?: number | null;
  restaurantId?: string;
  items?: Array<{ categoryId?: string; lineTotal: number }>;
}

/**
 * Authoritative quote computation endpoint reusing the exact pricing & promo engines.
 * NOTE: Client checkout MUST still re-read Firestore inside `runTransaction` before
 * writing any order document; this endpoint serves preview/audit/cross-platform checks.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const config: DeliveryPricingConfig = normalizeDeliveryPricingConfig(
      (body.pricingConfig as Partial<DeliveryPricingConfig> | undefined) || DEFAULT_DELIVERY_PRICING
    );

    const groceryInput = body.grocery as QuoteVerticalInput | null | undefined;
    const foodInput = body.food as QuoteVerticalInput | null | undefined;

    const grocery =
      groceryInput && Number(groceryInput.subtotal || 0) > 0
        ? calculateVerticalDeliveryPricing({
            vertical: 'grocery',
            itemSubtotal: Number(groceryInput.subtotal || 0),
            distanceKm: typeof groceryInput.distanceKm === 'number' ? groceryInput.distanceKm : undefined,
            origin: groceryInput.origin || undefined,
            destination: groceryInput.destination || undefined,
            config,
          })
        : null;

    const food =
      foodInput && Number(foodInput.subtotal || 0) > 0
        ? calculateVerticalDeliveryPricing({
            vertical: 'food',
            itemSubtotal: Number(foodInput.subtotal || 0),
            distanceKm: typeof foodInput.distanceKm === 'number' ? foodInput.distanceKm : undefined,
            origin: foodInput.origin || undefined,
            destination: foodInput.destination || undefined,
            config,
          })
        : null;

    const promoRaw = body.promo as PromoCode | null | undefined;
    const promoResult =
      promoRaw && normalizePromoCode(promoRaw.code)
        ? evaluatePromoCode(promoRaw, {
            userId: typeof body.userId === 'string' ? body.userId : null,
            isNewCustomer: typeof body.isNewCustomer === 'boolean' ? body.isNewCustomer : undefined,
            userUsageCount: Number(body.userUsageCount || 0),
            nowMs: typeof body.nowMs === 'number' ? body.nowMs : Date.now(),
            grocery: grocery
              ? {
                  subtotal: grocery.itemSubtotal,
                  deliveryFee: grocery.deliveryFee,
                  smallOrderCharge: grocery.smallOrderCharge,
                  items: Array.isArray(groceryInput?.items) ? groceryInput!.items : [],
                }
              : null,
            food: food
              ? {
                  subtotal: food.itemSubtotal,
                  deliveryFee: food.deliveryFee,
                  smallOrderCharge: food.smallOrderCharge,
                  restaurantId: String(foodInput?.restaurantId || ''),
                  items: Array.isArray(foodInput?.items) ? foodInput!.items : [],
                }
              : null,
          })
        : null;

    const itemSubtotal = (grocery?.itemSubtotal || 0) + (food?.itemSubtotal || 0);
    const deliveryCharge = (grocery?.deliveryFee || 0) + (food?.deliveryFee || 0);
    const smallOrderCharge = (grocery?.smallOrderCharge || 0) + (food?.smallOrderCharge || 0);
    const promoDiscount = promoResult?.valid ? promoResult.totalDiscount : 0;
    const grandTotal = Math.max(0, itemSubtotal + deliveryCharge + smallOrderCharge - promoDiscount);

    return NextResponse.json({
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
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to compute pricing quote.' },
      { status: 500 }
    );
  }
}
