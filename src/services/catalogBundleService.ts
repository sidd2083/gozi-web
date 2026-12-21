import { collection, doc, getDoc, getDocs, increment, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Product, StoreSection } from '@/types';

const MAX_CHUNK_JSON_BYTES = 260_000;

/**
 * Publishes sharded catalog snapshots (`settings/catalogMeta` + `settings/catalogChunk_N`)
 * and increments `settings/appConfig.catalogVersion`.
 *
 * Consumer & Partner apps fetch `settings/catalogMeta` (~8-15 KB, text-only catalog)
 * FIRST so all categories and products appear immediately (< 100ms), then fetch
 * image chunks in parallel and cache each chunk independently under Android SQLite limits.
 */
export async function bumpCatalogVersionAndPublishBundle(): Promise<void> {
  const nowIso = new Date().toISOString();
  try {
    await setDoc(
      doc(db, 'settings', 'appConfig'),
      { catalogVersion: increment(1), updatedAt: nowIso },
      { merge: true }
    );
  } catch {
    await updateDoc(doc(db, 'settings', 'appConfig'), {
      catalogVersion: increment(1),
      updatedAt: nowIso,
    }).catch(() => {});
  }

  await publishCatalogBundleOnly();
}

export async function publishCatalogBundleOnly(): Promise<void> {
  try {
    const [cfgSnap, secsSnap, catsSnap, prodsSnap] = await Promise.all([
      getDoc(doc(db, 'settings', 'appConfig')),
      getDocs(collection(db, 'sections')),
      getDocs(collection(db, 'categories')),
      getDocs(collection(db, 'products')),
    ]);

    const version = Number(cfgSnap.data()?.catalogVersion || 1);
    const nowIso = new Date().toISOString();

    const sections = secsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<StoreSection, 'id'>) }))
      .filter((s) => s.isActive !== false)
      .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));

    const catImagesFull: Record<string, string> = {};
    const categories = catsSnap.docs
      .map((d) => {
        const raw = d.data() as any;
        const img = typeof raw.imageUrl === 'string' ? raw.imageUrl : '';
        if (img && img.startsWith('data:')) {
          catImagesFull[d.id] = img;
        }
        return {
          id: d.id,
          name: raw.name || '',
          slug: raw.slug || '',
          sectionId: raw.sectionId || '',
          sectionName: raw.sectionName || raw.department || 'Grocery & Kitchen',
          department: raw.department || raw.sectionName || 'Grocery & Kitchen',
          // Keep https URLs inline; inline base64 images are stored in catalogChunk_*
          imageUrl: img.startsWith('data:') ? '' : img,
          subCategories: Array.isArray(raw.subCategories) ? raw.subCategories : [],
          displayOrder: raw.displayOrder ?? raw.priorityOrder ?? 0,
          isActive: raw.isActive !== false,
        };
      })
      .filter((c) => c.isActive !== false)
      .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));

    const prodImagesFull: Record<string, string[]> = {};
    const products = prodsSnap.docs
      .map((d) => {
        const raw = d.data() as any;
        const imgs =
          Array.isArray(raw.images) && raw.images.length > 0
            ? raw.images.slice(0, 3)
            : raw.imageUrl
              ? [raw.imageUrl]
              : [];
        const hasDataUri = imgs.some((u: any) => typeof u === 'string' && u.startsWith('data:'));
        if (hasDataUri) {
          prodImagesFull[d.id] = imgs.filter((u: any) => typeof u === 'string' && u.length > 0);
        }
        return {
          id: d.id,
          name: raw.name || '',
          description: typeof raw.description === 'string' ? raw.description.slice(0, 180) : '',
          categoryId: raw.categoryId || '',
          categoryName: raw.categoryName || '',
          sectionId: raw.sectionId || '',
          sectionName: raw.sectionName || raw.department || 'Grocery & Kitchen',
          department: raw.department || raw.sectionName || 'Grocery & Kitchen',
          subCategory: raw.subCategory || '',
          unit: raw.unit || '1 pc',
          mrp: Number(raw.mrp) || 0,
          sellingPrice: Number(raw.sellingPrice) || 0,
          costPrice: Number(raw.costPrice) || 0,
          discountPercent: Number(raw.discountPercent) || 0,
          variants: Array.isArray(raw.variants)
            ? raw.variants
                .filter((v: any) => v && String(v.label || '').trim().length > 0)
                .map((v: any, idx: number) => ({
                  id: String(v.id || `var-${idx + 1}`),
                  label: String(v.label || '').trim(),
                  unit: String(v.unit || v.label || '').trim(),
                  mrp: Number(v.mrp) || Number(v.sellingPrice) || 0,
                  sellingPrice: Number(v.sellingPrice) || 0,
                  costPrice: Number(v.costPrice) || 0,
                  discountPercent:
                    Number(v.mrp) > Number(v.sellingPrice) && Number(v.sellingPrice) > 0
                      ? Math.round(((Number(v.mrp) - Number(v.sellingPrice)) / Number(v.mrp)) * 100)
                      : 0,
                  inStock: v.inStock !== false,
                  imageUrl: typeof v.imageUrl === 'string' && !v.imageUrl.startsWith('data:') ? v.imageUrl : undefined,
                }))
            : undefined,
          images: hasDataUri ? [] : imgs,
          inStock: raw.inStock !== false,
          isHidden: Boolean(raw.isHidden),
          isTrending: Boolean(raw.isTrending),
          isCombo: Boolean(raw.isCombo),
          isFrozen: Boolean(raw.isFrozen),
          feedPriority: Number(raw.feedPriority ?? 50),
          storeId: raw.storeId || 'store-central',
        } as unknown as Product;
      })
      .filter((p) => !p.isHidden)
      .sort((a, b) => ((b as any).feedPriority ?? 50) - ((a as any).feedPriority ?? 50));

    // Pack base64 image entries into <= 260 KB Firestore chunks
    const chunks: Array<{
      catalogVersion: number;
      catImages: Record<string, string>;
      prodImages: Record<string, string[]>;
      updatedAt: string;
    }> = [];

    let curCat: Record<string, string> = {};
    let curProd: Record<string, string[]> = {};
    let curBytes = 80;

    const flushChunk = () => {
      if (Object.keys(curCat).length === 0 && Object.keys(curProd).length === 0) return;
      chunks.push({
        catalogVersion: version,
        catImages: curCat,
        prodImages: curProd,
        updatedAt: nowIso,
      });
      curCat = {};
      curProd = {};
      curBytes = 80;
    };

    for (const [id, dataUrl] of Object.entries(catImagesFull)) {
      const entrySize = id.length + dataUrl.length + 12;
      if (curBytes > 80 && curBytes + entrySize > MAX_CHUNK_JSON_BYTES) {
        flushChunk();
      }
      curCat[id] = dataUrl;
      curBytes += entrySize;
    }

    for (const [id, arr] of Object.entries(prodImagesFull)) {
      const entrySize = id.length + JSON.stringify(arr).length + 12;
      if (curBytes > 80 && curBytes + entrySize > MAX_CHUNK_JSON_BYTES) {
        flushChunk();
      }
      curProd[id] = arr;
      curBytes += entrySize;
    }
    flushChunk();

    // Write image chunks first so catalogMeta's chunkCount always resolves cleanly
    await Promise.all(
      chunks.map((chunkPayload, idx) =>
        setDoc(doc(db, 'settings', `catalogChunk_${idx}`), chunkPayload)
      )
    );

    const metaPayload = {
      catalogVersion: version,
      chunkCount: chunks.length,
      sections,
      categories,
      products,
      updatedAt: nowIso,
    };

    if (JSON.stringify(metaPayload).length < 900_000) {
      await setDoc(doc(db, 'settings', 'catalogMeta'), metaPayload);
    }
  } catch (err) {
    console.warn('[CatalogBundle] Failed to publish catalog shards:', err);
  }
}
