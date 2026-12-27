import { NextResponse } from 'next/server';
import { fetchPublicFirestoreDoc } from '@/lib/serverAuth';

/**
 * Level-3 Edge CDN Cache Endpoint (zero Redis cost on Vercel Hobby/Pro!).
 * Serves public, non-sensitive catalog metadata & delivery pricing with CDN SWR headers.
 * Cuts Firestore reads to ~1 read per 5 minutes per edge POP under heavy traffic spikes!
 */
export async function GET() {
  try {
    const [appConfig, deliveryPricing, catalogMeta, foodSearchMeta] = await Promise.all([
      fetchPublicFirestoreDoc('settings', 'appConfig'),
      fetchPublicFirestoreDoc('settings', 'deliveryPricing'),
      fetchPublicFirestoreDoc('settings', 'catalogMeta'),
      fetchPublicFirestoreDoc('settings', 'foodSearchMeta'),
    ]);

    return NextResponse.json(
      {
        ok: true,
        cachedAt: new Date().toISOString(),
        appConfig: appConfig
          ? {
              isStoreOpen: appConfig.isStoreOpen !== false,
              estimatedMinutesText: appConfig.estimatedMinutesText || '15 mins',
              catalogVersion: Number(appConfig.catalogVersion || 1),
            }
          : null,
        deliveryPricing,
        catalogSummary: catalogMeta
          ? {
              version: Number(catalogMeta.catalogVersion || 1),
              categoriesCount: Array.isArray(catalogMeta.categories) ? catalogMeta.categories.length : 0,
              productsCount: Array.isArray(catalogMeta.products) ? catalogMeta.products.length : 0,
            }
          : null,
        foodSummary: foodSearchMeta
          ? {
              version: Number(foodSearchMeta.version || 1),
              totalDishes: Number(foodSearchMeta.totalRows || 0),
              chunkCount: Number(foodSearchMeta.chunkCount || 0),
            }
          : null,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        },
      }
    );
  } catch {
    return NextResponse.json({ ok: false, error: 'Catalog summary unavailable.' }, { status: 500 });
  }
}
