import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { HomeShelf, Product, StoreSection } from '@/types';

const MAX_CHUNK_JSON_BYTES = 700_000;

function fastHashString(str: string): string {
  // Fast deterministic FNV-1a 64-bit-ish hex string (browser-safe, zero deps)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0').slice(0, 4);
}

/**
 * ATOMIC sharded catalog publish:
 * 1. Builds text-only `settings/catalogMeta` + packed image chunks (`settings/catalogChunk_N`, <=700KB each)
 *    with deterministic `chunkHashes` so mobile clients only re-download chunks that actually changed.
 * 2. Writes all chunks -> writes `settings/catalogMeta` -> ONLY THEN bumps `settings/appConfig.catalogVersion`.
 *    This guarantees clients never see a newer `appConfig.catalogVersion` pointing at stale/incomplete shards!
 */
export async function bumpCatalogVersionAndPublishBundle(): Promise<void> {
  await publishCatalogBundleOnly({ bumpVersion: true });
}

export async function publishCatalogBundleOnly(opts?: { bumpVersion?: boolean }): Promise<void> {
  const bumpVersion = opts?.bumpVersion ?? false;
  try {
    const [cfgSnap, metaSnap, secsSnap, catsSnap, prodsSnap, shelvesSnap] = await Promise.all([
      getDoc(doc(db, 'settings', 'appConfig')),
      getDoc(doc(db, 'settings', 'catalogMeta')).catch(() => null),
      getDocs(collection(db, 'sections')),
      getDocs(collection(db, 'categories')),
      getDocs(collection(db, 'products')),
      getDoc(doc(db, 'settings', 'homeShelves')).catch(() => null),
    ]);

    const currentCfgVer = Number(cfgSnap.data()?.catalogVersion || 0);
    const currentMetaVer = Number(metaSnap?.exists() ? metaSnap.data()?.catalogVersion || 0 : 0);
    const prevChunkCount = Number(metaSnap?.exists() ? metaSnap.data()?.chunkCount || 0 : 0);
    const version = bumpVersion
      ? Math.max(currentCfgVer, currentMetaVer) + 1
      : Math.max(currentCfgVer, currentMetaVer, 1);
    const nowIso = new Date().toISOString();

    const sections = secsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<StoreSection, 'id'>) }))
      .filter((s) => s.isActive !== false)
      .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));

    const prevMetaData = metaSnap?.exists() ? (metaSnap.data() as any) : null;
    const prevCatUrlById = new Map<string, string>();
    if (Array.isArray(prevMetaData?.categories)) {
      prevMetaData.categories.forEach((c: any) => {
        if (c?.id && typeof c.imageUrl === 'string' && /^https?:\/\//i.test(c.imageUrl)) {
          prevCatUrlById.set(c.id, c.imageUrl);
        }
      });
    }
    const prevProdUrlsById = new Map<string, string[]>();
    if (Array.isArray(prevMetaData?.products)) {
      prevMetaData.products.forEach((p: any) => {
        if (p?.id && Array.isArray(p.images) && p.images.some((u: any) => typeof u === 'string' && /^https?:\/\//i.test(u))) {
          prevProdUrlsById.set(p.id, p.images.filter((u: any) => typeof u === 'string' && /^https?:\/\//i.test(u)));
        }
      });
    }

    const catImagesFull: Record<string, string> = {};
    const categories = catsSnap.docs
      .map((d) => {
        const raw = d.data() as any;
        const img = typeof raw.imageUrl === 'string' ? raw.imageUrl : '';
        const prevCdn = prevCatUrlById.get(d.id) || '';
        const useCdn = /^https?:\/\//i.test(img) ? img : prevCdn;
        if (!useCdn && img && img.startsWith('data:')) {
          catImagesFull[d.id] = img;
        }
        return {
          id: d.id,
          name: raw.name || '',
          slug: raw.slug || '',
          sectionId: raw.sectionId || '',
          sectionName: raw.sectionName || raw.department || 'Grocery & Kitchen',
          department: raw.department || raw.sectionName || 'Grocery & Kitchen',
          // Preserve HTTPS/jsDelivr CDN URLs; inline base64 images are stored in catalogChunk_* only if no CDN URL exists
          imageUrl: useCdn || '',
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
        const httpImgs = imgs.filter((u: any) => typeof u === 'string' && /^https?:\/\//i.test(u));
        const prevCdnImgs = prevProdUrlsById.get(d.id) || [];
        const hasDataUri = imgs.some((u: any) => typeof u === 'string' && u.startsWith('data:'));
        const resolvedHttp = httpImgs.length > 0 ? httpImgs : prevCdnImgs;
        if (resolvedHttp.length === 0 && hasDataUri) {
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
          images: resolvedHttp.length > 0 ? resolvedHttp : (hasDataUri ? [] : imgs),
          inStock: raw.inStock !== false,
          isHidden: Boolean(raw.isHidden),
          isTrending: Boolean(raw.isTrending),
          isCombo: Boolean(raw.isCombo),
          isFrozen: Boolean(raw.isFrozen),
          feedPriority: Number(raw.feedPriority ?? 50),
          totalSold: Number(raw.totalSold) || 0,
          storeId: raw.storeId || 'store-central',
        } as unknown as Product;
      })
      .filter((p) => !p.isHidden)
      .sort((a, b) => ((b as any).feedPriority ?? 50) - ((a as any).feedPriority ?? 50));

    // Pack base64 image entries deterministically into <= 700 KB Firestore chunks with per-chunk hashes
    const chunks: Array<{
      catalogVersion: number;
      hash: string;
      catImages: Record<string, string>;
      prodImages: Record<string, string[]>;
      updatedAt: string;
    }> = [];

    let curCat: Record<string, string> = {};
    let curProd: Record<string, string[]> = {};
    let curBytes = 80;

    const flushChunk = () => {
      if (Object.keys(curCat).length === 0 && Object.keys(curProd).length === 0) return;
      const hash = fastHashString(JSON.stringify({ catImages: curCat, prodImages: curProd }));
      chunks.push({
        catalogVersion: version,
        hash,
        catImages: curCat,
        prodImages: curProd,
        updatedAt: nowIso,
      });
      curCat = {};
      curProd = {};
      curBytes = 80;
    };

    for (const id of Object.keys(catImagesFull).sort()) {
      const dataUrl = catImagesFull[id];
      const entrySize = id.length + dataUrl.length + 16;
      if (curBytes > 80 && curBytes + entrySize > MAX_CHUNK_JSON_BYTES) {
        flushChunk();
      }
      curCat[id] = dataUrl;
      curBytes += entrySize;
    }

    for (const id of Object.keys(prodImagesFull).sort()) {
      const arr = prodImagesFull[id];
      const entrySize = id.length + JSON.stringify(arr).length + 16;
      if (curBytes > 80 && curBytes + entrySize > MAX_CHUNK_JSON_BYTES) {
        flushChunk();
      }
      curProd[id] = arr;
      curBytes += entrySize;
    }
    flushChunk();

    const chunkHashes = chunks.map((c) => c.hash);

    // Step 1: Write image chunks in small batches of 3 (avoids browser stall on slow networks)
    for (let i = 0; i < chunks.length; i += 3) {
      const batch = chunks.slice(i, i + 3);
      await Promise.all(
        batch.map((chunkPayload, offset) =>
          setDoc(doc(db, 'settings', `catalogChunk_${i + offset}`), chunkPayload)
        )
      );
    }

    const rawShelves = shelvesSnap?.exists() ? (shelvesSnap.data() as any)?.shelves : null;
    const homeShelves: HomeShelf[] = Array.isArray(rawShelves)
      ? rawShelves
          .filter((s: any) => s && typeof s.id === 'string' && typeof s.title === 'string')
          .map((s: any, idx: number) => ({
            id: String(s.id),
            title: String(s.title).trim(),
            subtitle: typeof s.subtitle === 'string' ? s.subtitle.trim() : '',
            linkedCategoryId: typeof s.linkedCategoryId === 'string' ? s.linkedCategoryId : '',
            productIds: Array.isArray(s.productIds)
              ? s.productIds.filter((pid: any) => typeof pid === 'string' && pid.trim().length > 0)
              : [],
            displayOrder: Number.isFinite(Number(s.displayOrder)) ? Number(s.displayOrder) : idx + 1,
            isActive: s.isActive !== false,
          }))
          .sort((a, b) => a.displayOrder - b.displayOrder)
      : [];

    // Step 2: Write catalogMeta with matching version & chunkHashes
    const metaPayload = {
      catalogVersion: version,
      chunkCount: chunks.length,
      chunkHashes,
      sections,
      categories,
      homeShelves,
      products,
      updatedAt: nowIso,
    };

    if (JSON.stringify(metaPayload).length >= 900_000) {
      throw new Error('catalogMeta exceeded safe 900 KB Firestore limit');
    }
    await setDoc(doc(db, 'settings', 'catalogMeta'), metaPayload);

    // Step 3: ONLY AFTER chunks + catalogMeta succeed, publish appConfig.catalogVersion atomically!
    if (bumpVersion || currentCfgVer !== version) {
      try {
        await setDoc(
          doc(db, 'settings', 'appConfig'),
          { catalogVersion: version, updatedAt: nowIso },
          { merge: true }
        );
      } catch {
        await updateDoc(doc(db, 'settings', 'appConfig'), {
          catalogVersion: version,
          updatedAt: nowIso,
        });
      }
    }

    // Step 4: Clean up obsolete trailing chunks from prior larger publishes
    if (prevChunkCount > chunks.length) {
      await Promise.all(
        Array.from({ length: prevChunkCount - chunks.length }, (_, k) =>
          deleteDoc(doc(db, 'settings', `catalogChunk_${chunks.length + k}`)).catch(() => {})
        )
      );
    }
  } catch (err) {
    console.error('[CatalogBundle] Failed to publish catalog shards:', err);
    throw err;
  }
}
