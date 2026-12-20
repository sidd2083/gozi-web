import { collection, doc, getDoc, getDocs, increment, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Category, Product, StoreSection } from '@/types';

/**
 * Publishes a single compact `settings/catalogBundle` document and increments
 * `settings/appConfig.catalogVersion`.
 *
 * Consumer & Partner mobile apps read this SINGLE document whenever `catalogVersion`
 * changes, slashing per-user Firestore reads from 200+ docs down to 1 doc read
 * (supporting 10,000+ daily users well inside Firebase quotas).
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

    const sections = secsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<StoreSection, 'id'>) }))
      .filter((s) => s.isActive !== false)
      .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));

    const categories = catsSnap.docs
      .map((d) => {
        const raw = d.data() as any;
        return {
          id: d.id,
          name: raw.name || '',
          slug: raw.slug || '',
          sectionId: raw.sectionId || '',
          sectionName: raw.sectionName || raw.department || 'Grocery & Kitchen',
          department: raw.department || raw.sectionName || 'Grocery & Kitchen',
          imageUrl: raw.imageUrl || '',
          subCategories: Array.isArray(raw.subCategories) ? raw.subCategories : [],
          displayOrder: raw.displayOrder ?? raw.priorityOrder ?? 0,
          isActive: raw.isActive !== false,
        };
      })
      .filter((c) => c.isActive !== false)
      .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));

    const products = prodsSnap.docs
      .map((d) => {
        const raw = d.data() as any;
        const imgs =
          Array.isArray(raw.images) && raw.images.length > 0
            ? raw.images.slice(0, 3)
            : raw.imageUrl
              ? [raw.imageUrl]
              : [];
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
          images: imgs,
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

    const payload = {
      catalogVersion: version,
      sections,
      categories,
      products,
      updatedAt: new Date().toISOString(),
    };

    // Guard against Firestore 1MB doc limit
    const approxBytes = JSON.stringify(payload).length;
    if (approxBytes < 900_000) {
      await setDoc(doc(db, 'settings', 'catalogBundle'), payload);
    }
  } catch (err) {
    console.warn('[Gozi CatalogBundle] Bundle publish skipped:', err);
  }
}
