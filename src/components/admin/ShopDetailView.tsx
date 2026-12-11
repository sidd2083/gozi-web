'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Store,
  Phone,
  MapPin,
  Clock,
  DollarSign,
  CheckCircle,
  XCircle,
  Package,
  Layers,
  Plus,
  Search,
  Upload,
  ExternalLink,
  CreditCard,
  AlertTriangle,
} from 'lucide-react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  updateDoc,
  where,
  limit,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAdminAuth } from '@/lib/AdminAuthContext';
import { useGlobalLoading } from '@/lib/loadingBar';
import { formatRs, toSafeNumber, toSafePositiveInt } from '@/lib/numberUtils';
import { settleShopPayoutTx } from '@/services/orderTransactionService';
import { adminUpdateShopOperationalStatusTx } from '@/services/orderRoutingService';
import { evaluateShopAvailability } from '@/lib/orderStateMachine';
import {
  generateTempPassword,
  provisionShopAuthAccount,
  setShopAccountActiveStatus,
  triggerShopPasswordReset,
} from '@/services/shopAuthService';
import { uploadImageDirect } from '@/services/uploadService';
import {
  Category,
  Order,
  Product,
  Shop,
  ShopLedgerEntry,
  ShopPayoutRecord,
  ShopStockEntry,
  SubOrder,
} from '@/types';

interface ShopDetailViewProps {
  shop: Shop;
  categories: Category[];
  products: Product[];
  onBack: () => void;
  onEditShop: (shop: Shop) => void;
}

export const ShopDetailView: React.FC<ShopDetailViewProps> = ({
  shop: initialShop,
  categories,
  products,
  onBack,
  onEditShop,
}) => {
  const { adminStatus } = useAdminAuth();
  const { withLoading } = useGlobalLoading();

  const [shop, setShop] = useState<Shop>(initialShop);
  const [shopOrders, setShopOrders] = useState<Order[]>([]);
  const [shopSubOrders, setShopSubOrders] = useState<SubOrder[]>([]);
  const [shopLedger, setShopLedger] = useState<ShopLedgerEntry[]>([]);
  const [activeSection, setActiveSection] = useState<'sales' | 'catalog' | 'orders' | 'payouts'>(
    'sales'
  );

  // Catalog Manager State
  const [productSearch, setProductSearch] = useState('');
  const [showAddProductPicker, setShowAddProductPicker] = useState(false);
  const [uploadingProductId, setUploadingProductId] = useState<string | null>(null);
  const [savingStockId, setSavingStockId] = useState<string | null>(null);

  // Settle Payout Modal
  const [showPayoutModal, setShowPayoutModal] = useState(false);
  const [payoutAmount, setPayoutAmount] = useState<string>(
    String(Math.round(toSafeNumber(initialShop.pendingPayout, 0)))
  );
  const [payoutMethod, setPayoutMethod] = useState<ShopPayoutRecord['paymentMethod']>('Cash');
  const [payoutNote, setPayoutNote] = useState('');
  const [isSettling, setIsSettling] = useState(false);

  // Credentials Modal
  const [showCredModal, setShowCredModal] = useState(false);
  const [credLoginId, setCredLoginId] = useState(initialShop.loginId || '');
  const [credPassword, setCredPassword] = useState('');
  const [credSuccess, setCredSuccess] = useState<string | null>(null);
  const [savingCreds, setSavingCreds] = useState(false);

  // Live subscribe to this shop document
  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'shops', initialShop.id), (snap) => {
      if (snap.exists()) {
        const updated = { id: snap.id, ...(snap.data() as Omit<Shop, 'id'>) } as Shop;
        setShop(updated);
      }
    });
    return () => unsub();
  }, [initialShop.id]);

  // Live subscribe to orders involving this shop
  useEffect(() => {
    const q = query(
      collection(db, 'orders'),
      where('shopIds', 'array-contains', initialShop.id),
      limit(50)
    );
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) })) as Order[];
      list.sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      );
      setShopOrders(list);
    });
    return () => unsub();
  }, [initialShop.id]);

  // Live subscribe to subOrders and shopLedger for this shop
  useEffect(() => {
    const qSubs = query(
      collection(db, 'subOrders'),
      where('shopId', '==', initialShop.id),
      limit(100)
    );
    const unsubSubs = onSnapshot(qSubs, (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<SubOrder, 'id'>),
      })) as SubOrder[];
      list.sort(
        (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      );
      setShopSubOrders(list);
    });

    const qLed = query(
      collection(db, 'shopLedger'),
      where('shopId', '==', initialShop.id),
      limit(100)
    );
    const unsubLed = onSnapshot(qLed, (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ShopLedgerEntry, 'id'>),
      })) as ShopLedgerEntry[];
      setShopLedger(list);
    });

    return () => {
      unsubSubs();
      unsubLed();
    };
  }, [initialShop.id]);

  // Aggregate Product-wise Sales & Pricing from delivered sub-orders / ledger with Date Filters
  const todayStr = new Date().toISOString().slice(0, 10);
  const [salesPreset, setSalesPreset] = useState<'today' | 'yesterday' | '7d' | '30d' | 'month' | 'exact' | 'range' | 'all'>('all');
  const [salesExactDate, setSalesExactDate] = useState(todayStr);
  const [salesStartDate, setSalesStartDate] = useState(todayStr);
  const [salesEndDate, setSalesEndDate] = useState(todayStr);

  const dateBounds = useMemo(() => {
    const now = new Date();
    const yest = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
    if (salesPreset === 'today') return { start: todayStr, end: todayStr };
    if (salesPreset === 'yesterday') return { start: yest, end: yest };
    if (salesPreset === '7d') return { start: new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10), end: todayStr };
    if (salesPreset === '30d') return { start: new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10), end: todayStr };
    if (salesPreset === 'month') return { start: `${todayStr.slice(0, 7)}-01`, end: todayStr };
    if (salesPreset === 'exact') return { start: salesExactDate, end: salesExactDate };
    if (salesPreset === 'range') return { start: salesStartDate || '2000-01-01', end: salesEndDate || '2099-12-31' };
    return { start: '2000-01-01', end: '2099-12-31' };
  }, [salesPreset, salesExactDate, salesStartDate, salesEndDate, todayStr]);

  const filteredDeliveredSubs = useMemo(() => {
    return shopSubOrders.filter((s) => {
      if (s.status !== 'DELIVERED') return false;
      const dStr = (s.deliveredDate || s.deliveredAt || s.updatedAt || s.createdAt || '').slice(0, 10);
      return dStr >= dateBounds.start && dStr <= dateBounds.end;
    });
  }, [shopSubOrders, dateBounds]);

  const filteredRefunds = useMemo(() => {
    return shopLedger
      .filter((l) => {
        if (l.type !== 'REFUND_ADJUSTMENT') return false;
        const dStr = (l.deliveredDate || l.createdAt || '').slice(0, 10);
        return dStr >= dateBounds.start && dStr <= dateBounds.end;
      })
      .reduce((sum, l) => sum + Math.abs(toSafeNumber(l.refundAdjustment, 0)), 0);
  }, [shopLedger, dateBounds]);

  const filteredFinanceSummary = useMemo(() => {
    const gross = filteredDeliveredSubs.reduce((sum, s) => sum + toSafeNumber(s.subtotal, 0), 0);
    const fee = filteredDeliveredSubs.reduce((sum, s) => sum + toSafeNumber(s.platformFee, 0), 0);
    const net = filteredDeliveredSubs.reduce(
      (sum, s) => sum + toSafeNumber(s.shopEarnings, Math.max(0, toSafeNumber(s.subtotal, 0) - toSafeNumber(s.platformFee, 0))),
      0
    );
    return {
      gross,
      fee,
      refunds: filteredRefunds,
      net: Math.max(0, net - filteredRefunds),
      orderCount: filteredDeliveredSubs.length,
    };
  }, [filteredDeliveredSubs, filteredRefunds]);

  const productSalesRows = useMemo(() => {
    // Key by productId + historical unitPrice so later price edits never rewrite history
    const map = new Map<
      string,
      {
        productId: string;
        name: string;
        unit: string;
        unitPrice: number;
        qtySold: number;
        grossSales: number;
      }
    >();

    for (const sub of filteredDeliveredSubs) {
      for (const item of sub.items || []) {
        const priceAtSale = toSafeNumber(item.unitPrice, 0);
        const key = `${item.productId}__${priceAtSale}`;
        const prev = map.get(key) || {
          productId: item.productId,
          name: item.name,
          unit: item.unit || '',
          unitPrice: priceAtSale,
          qtySold: 0,
          grossSales: 0,
        };
        prev.qtySold += toSafePositiveInt(item.qty, 0);
        prev.grossSales += toSafeNumber(item.subtotal, priceAtSale * item.qty);
        map.set(key, prev);
      }
    }

    return Array.from(map.values()).sort((a, b) => b.grossSales - a.grossSales);
  }, [filteredDeliveredSubs]);

  const assignedCategories = useMemo(
    () => (Array.isArray(shop.assignedCategories) ? shop.assignedCategories : []),
    [shop.assignedCategories]
  );

  const assignedProductIds = useMemo(
    () => (Array.isArray(shop.assignedProductIds) ? shop.assignedProductIds : []),
    [shop.assignedProductIds]
  );

  // Union of products via assignedCategories OR assignedProductIds
  const effectiveProducts = useMemo(() => {
    const catSet = new Set(assignedCategories);
    const prodSet = new Set(assignedProductIds);
    return products.filter((p) => catSet.has(p.categoryId) || prodSet.has(p.id));
  }, [products, assignedCategories, assignedProductIds]);

  const filteredEffectiveProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return effectiveProducts;
    return effectiveProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.categoryName || '').toLowerCase().includes(q) ||
        (p.productNumber || '').toLowerCase().includes(q)
    );
  }, [effectiveProducts, productSearch]);

  const unassignedProducts = useMemo(() => {
    const effectiveSet = new Set(effectiveProducts.map((p) => p.id));
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (effectiveSet.has(p.id)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.categoryName || '').toLowerCase().includes(q)
      );
    });
  }, [products, effectiveProducts, productSearch]);

  const handleToggleShopFlag = async (
    field: 'isOpen' | 'isActive' | 'isAcceptingOrders' | 'isTemporarilyClosed'
  ) => {
    const actorEmail = adminStatus?.email || 'admin';
    await withLoading(async () => {
      if (field === 'isActive') {
        await setShopAccountActiveStatus(shop.id, shop.authUid, !shop.isActive);
      } else if (field === 'isOpen') {
        await adminUpdateShopOperationalStatusTx({
          shopId: shop.id,
          patch: { isOpen: !shop.isOpen },
          actorEmail,
        });
      } else if (field === 'isAcceptingOrders') {
        const current = shop.isAcceptingOrders !== false;
        await adminUpdateShopOperationalStatusTx({
          shopId: shop.id,
          patch: { isAcceptingOrders: !current },
          actorEmail,
        });
      } else if (field === 'isTemporarilyClosed') {
        const nextTemp = !(shop.isTemporarilyClosed === true);
        await adminUpdateShopOperationalStatusTx({
          shopId: shop.id,
          patch: {
            isTemporarilyClosed: nextTemp,
            temporaryClosedReason: nextTemp ? 'Temporarily closed by Admin' : '',
          },
          actorEmail,
        });
      }
    });
  };

  const handleResetOrReissueCredentials = () => {
    setCredLoginId(
      shop.loginId ? `${shop.loginId}_2` : `shop_${Math.floor(1000 + Math.random() * 9000)}`
    );
    setCredPassword(generateTempPassword());
    setCredSuccess(null);
    setShowCredModal(true);
  };

  const handleSubmitNewCreds = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!credLoginId.trim() || credPassword.length < 6) {
      alert('Login ID and Password (min 6 chars) are required.');
      return;
    }
    setSavingCreds(true);
    try {
      await withLoading(() =>
        provisionShopAuthAccount({
          shopId: shop.id,
          loginId: credLoginId.trim(),
          password: credPassword,
          isActive: shop.isActive,
        })
      );
      setCredSuccess(
        `Credentials active! Login ID: ${credLoginId.trim()} | Password: ${credPassword}`
      );
    } catch (err: any) {
      alert(err?.message || 'Failed to provision credentials');
    } finally {
      setSavingCreds(false);
    }
  };

  const handleToggleCategory = async (categoryId: string) => {
    await withLoading(async () => {
      const exists = assignedCategories.includes(categoryId);
      const next = exists
        ? assignedCategories.filter((id) => id !== categoryId)
        : [...assignedCategories, categoryId];
      await updateDoc(doc(db, 'shops', shop.id), {
        assignedCategories: next,
        updatedAt: new Date().toISOString(),
      });
    });
  };

  const handleAddSingleProduct = async (productId: string) => {
    if (assignedProductIds.includes(productId)) return;
    await withLoading(async () => {
      const nextIds = [...assignedProductIds, productId];
      const currentStock = { ...(shop.shopStock || {}) };
      if (!currentStock[productId]) {
        currentStock[productId] = {
          inStock: true,
          stockCount: 20,
          priceOverride: null,
          updatedAt: new Date().toISOString(),
        };
      }
      await updateDoc(doc(db, 'shops', shop.id), {
        assignedProductIds: nextIds,
        shopStock: currentStock,
        updatedAt: new Date().toISOString(),
      });
    });
  };

  const handleRemoveSingleProduct = async (productId: string) => {
    await withLoading(async () => {
      const nextIds = assignedProductIds.filter((id) => id !== productId);
      await updateDoc(doc(db, 'shops', shop.id), {
        assignedProductIds: nextIds,
        updatedAt: new Date().toISOString(),
      });
    });
  };

  const handleUpdateStockEntry = async (
    productId: string,
    patch: Partial<ShopStockEntry>
  ) => {
    setSavingStockId(productId);
    try {
      const existing: ShopStockEntry = shop.shopStock?.[productId] || {
        inStock: true,
        stockCount: 20,
        priceOverride: null,
      };
      const nextEntry: ShopStockEntry = {
        ...existing,
        ...patch,
        stockCount: toSafePositiveInt(
          patch.stockCount !== undefined ? patch.stockCount : existing.stockCount,
          0
        ),
        updatedAt: new Date().toISOString(),
      };
      await updateDoc(doc(db, 'shops', shop.id), {
        [`shopStock.${productId}`]: nextEntry,
        updatedAt: new Date().toISOString(),
      });
    } finally {
      setSavingStockId(null);
    }
  };

  const handleReplaceMasterProductImage = async (
    productId: string,
    file: File | undefined
  ) => {
    if (!file) return;
    setUploadingProductId(productId);
    try {
      await withLoading(async () => {
        const url = await uploadImageDirect(file, 'products');
        await updateDoc(doc(db, 'products', productId), {
          images: [url],
          updatedAt: new Date().toISOString(),
        });
      });
    } catch (err: any) {
      alert(err?.message || 'Failed to upload product image');
    } finally {
      setUploadingProductId(null);
    }
  };

  const handleSettlePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = toSafeNumber(payoutAmount, 0);
    if (amount <= 0) {
      alert('Enter a valid payout amount greater than 0.');
      return;
    }

    setIsSettling(true);
    try {
      await withLoading(async () => {
        await settleShopPayoutTx(
          shop.id,
          amount,
          payoutMethod,
          adminStatus?.email || 'admin',
          payoutNote
        );
      });
      setShowPayoutModal(false);
      setPayoutNote('');
    } catch (err: any) {
      alert(err?.message || 'Failed to settle payout');
    } finally {
      setIsSettling(false);
    }
  };

  const grossSales = toSafeNumber(shop.grossSales, 0);
  const completedOrders = toSafePositiveInt(shop.completedOrders, 0);
  const cancelledOrders = toSafePositiveInt(shop.cancelledOrders, 0);
  const platformFeesOwed = toSafeNumber(shop.platformFeesOwed, 0);
  const pendingPayout = toSafeNumber(shop.pendingPayout, 0);
  const totalPaidOut = toSafeNumber(shop.totalPaidOut, 0);

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-gray-200 shadow-sm">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-2 rounded-xl border border-gray-200 hover:bg-gray-50 text-slate-700"
            title="Back to Shops"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-[#25A689]">
            <Store size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xl font-black text-slate-900">{shop.name}</h2>
              {shop.shopNumber && (
                <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                  {shop.shopNumber}
                </span>
              )}
              {(() => {
                const avail = evaluateShopAvailability(shop);
                return (
                  <span
                    className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                      avail.eligible
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {avail.eligible ? 'Live & Accepting' : avail.reason || 'Unavailable'}
                  </span>
                );
              })()}
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Owner: {shop.ownerName} • {shop.phone} • Hours: {shop.openTime} - {shop.closeTime}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => handleToggleShopFlag('isActive')}
            className={`px-3 py-2 rounded-xl text-xs font-bold border ${
              shop.isActive
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-red-50 text-red-700 border-red-200'
            }`}
          >
            {shop.isActive ? 'Deactivate Account' : 'Activate Account'}
          </button>
          <button
            onClick={handleResetOrReissueCredentials}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200"
          >
            Reset Password / ID
          </button>
          <button
            onClick={() => handleToggleShopFlag('isOpen')}
            className={`px-3 py-2 rounded-xl text-xs font-bold border ${
              shop.isOpen
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 text-slate-700 border-slate-200'
            }`}
          >
            {shop.isOpen ? 'Mark Closed' : 'Mark Open'}
          </button>
          <button
            onClick={() => handleToggleShopFlag('isAcceptingOrders')}
            className={`px-3 py-2 rounded-xl text-xs font-bold border ${
              shop.isAcceptingOrders !== false
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            Accepting: {shop.isAcceptingOrders !== false ? 'ON' : 'OFF'}
          </button>
          <button
            onClick={() => handleToggleShopFlag('isTemporarilyClosed')}
            className={`px-3 py-2 rounded-xl text-xs font-bold border ${
              shop.isTemporarilyClosed
                ? 'bg-red-50 text-red-700 border-red-200'
                : 'bg-slate-100 text-slate-700 border-slate-200'
            }`}
          >
            {shop.isTemporarilyClosed ? 'End Temp Close' : 'Temp Close'}
          </button>
          <button
            onClick={() => onEditShop(shop)}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800"
          >
            Edit Shop Details
          </button>
          <button
            onClick={() => {
              setPayoutAmount(String(Math.round(pendingPayout)));
              setShowPayoutModal(true);
            }}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-[#25A689] hover:bg-[#1e8c73] text-white inline-flex items-center gap-1.5"
          >
            <CreditCard size={14} />
            Settle Payout
          </button>
        </div>
      </div>

      {/* Location, Google Maps Preview & Fee Info Strip */}
      <div className="bg-white p-4 rounded-2xl border border-gray-200 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-slate-700 font-medium">
            <MapPin size={15} className="text-[#F26A1B] shrink-0" />
            <span>
              {shop.address}
              {shop.landmark ? ` (Near ${shop.landmark})` : ''} •{' '}
              <span className="font-mono text-slate-500">
                {toSafeNumber(shop.latitude, 27.4287).toFixed(5)},{' '}
                {toSafeNumber(shop.longitude, 85.0331).toFixed(5)}
              </span>
            </span>
            <a
              href={`https://www.google.com/maps?q=${toSafeNumber(shop.latitude, 27.4287)},${toSafeNumber(
                shop.longitude,
                85.0331
              )}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[#25A689] font-bold hover:underline ml-1"
            >
              Open Google Maps <ExternalLink size={12} />
            </a>
          </div>
          <div className="flex items-center gap-4 text-slate-600 font-semibold">
            <span>Login ID: <strong className="font-mono text-slate-900">{shop.loginId || 'Not provisioned'}</strong></span>
            <span>Platform Fee: {toSafeNumber(shop.platformFeePercent, 10)}%</span>
            {toSafeNumber(shop.platformFeeFlat, 0) > 0 && (
              <span>+ {formatRs(shop.platformFeeFlat)}/order</span>
            )}
          </div>
        </div>
        <div className="w-full h-44 rounded-xl overflow-hidden border border-gray-200">
          <iframe
            title="Shop Google Maps View"
            src={`https://maps.google.com/maps?q=${toSafeNumber(shop.latitude, 27.4287)},${toSafeNumber(
              shop.longitude,
              85.0331
            )}&z=16&output=embed`}
            className="w-full h-full border-0"
            loading="lazy"
          />
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-gray-200">
          <p className="text-[11px] font-bold text-slate-500 uppercase">Gross Sales</p>
          <p className="text-lg font-black text-slate-900 mt-1">{formatRs(grossSales)}</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-gray-200">
          <p className="text-[11px] font-bold text-slate-500 uppercase">Completed</p>
          <p className="text-lg font-black text-emerald-700 mt-1">{completedOrders}</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-gray-200">
          <p className="text-[11px] font-bold text-slate-500 uppercase">Cancelled</p>
          <p className="text-lg font-black text-red-600 mt-1">{cancelledOrders}</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-gray-200">
          <p className="text-[11px] font-bold text-slate-500 uppercase">Platform Fees</p>
          <p className="text-lg font-black text-slate-900 mt-1">{formatRs(platformFeesOwed)}</p>
        </div>
        <div className="bg-amber-50 p-4 rounded-2xl border border-amber-200">
          <p className="text-[11px] font-bold text-amber-800 uppercase">Pending Payout</p>
          <p className="text-lg font-black text-amber-900 mt-1">{formatRs(pendingPayout)}</p>
        </div>
        <div className="bg-emerald-50 p-4 rounded-2xl border border-emerald-200">
          <p className="text-[11px] font-bold text-emerald-800 uppercase">Total Paid Out</p>
          <p className="text-lg font-black text-emerald-900 mt-1">{formatRs(totalPaidOut)}</p>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-2">
        <button
          onClick={() => setActiveSection('sales')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
            activeSection === 'sales'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 border border-gray-200 hover:bg-gray-50'
          }`}
        >
          Product Sales &amp; Pricing ({productSalesRows.length})
        </button>
        <button
          onClick={() => setActiveSection('catalog')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
            activeSection === 'catalog'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 border border-gray-200 hover:bg-gray-50'
          }`}
        >
          Inventory &amp; Stock ({effectiveProducts.length})
        </button>
        <button
          onClick={() => setActiveSection('orders')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
            activeSection === 'orders'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 border border-gray-200 hover:bg-gray-50'
          }`}
        >
          Shop Orders ({shopOrders.length})
        </button>
        <button
          onClick={() => setActiveSection('payouts')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
            activeSection === 'payouts'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 border border-gray-200 hover:bg-gray-50'
          }`}
        >
          Payout Ledger ({(shop.payoutHistory || []).length})
        </button>
      </div>

      {/* SECTION 0: PRODUCT SALES & PRICING BREAKDOWN */}
      {activeSection === 'sales' && (
        <div className="bg-white p-5 rounded-2xl border border-gray-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                What {shop.name} Has Sold &amp; Shop Finance
              </h3>
              <p className="text-xs text-slate-500">
                Uses historical order item prices &amp; quantities. Cancelled orders are excluded. Commission: {toSafeNumber(shop.platformFeePercent, 10)}%
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'today', label: 'Today' },
                  { id: 'yesterday', label: 'Yesterday' },
                  { id: '7d', label: '7D' },
                  { id: '30d', label: '30D' },
                  { id: 'month', label: 'Month' },
                  { id: 'exact', label: 'Exact Date' },
                  { id: 'range', label: 'Custom Range' },
                  { id: 'all', label: 'All Time' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  onClick={() => setSalesPreset(p.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold ${
                    salesPreset === p.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {(salesPreset === 'exact' || salesPreset === 'range') && (
            <div className="flex flex-wrap items-center gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
              {salesPreset === 'exact' ? (
                <>
                  <span className="font-bold text-slate-700">Select Date:</span>
                  <input
                    type="date"
                    value={salesExactDate}
                    onChange={(e) => setSalesExactDate(e.target.value)}
                    className="px-2.5 py-1.5 border rounded-lg bg-white font-bold"
                  />
                </>
              ) : (
                <>
                  <span className="font-bold text-slate-700">From:</span>
                  <input
                    type="date"
                    value={salesStartDate}
                    onChange={(e) => setSalesStartDate(e.target.value)}
                    className="px-2.5 py-1.5 border rounded-lg bg-white font-bold"
                  />
                  <span className="font-bold text-slate-700">To:</span>
                  <input
                    type="date"
                    value={salesEndDate}
                    onChange={(e) => setSalesEndDate(e.target.value)}
                    className="px-2.5 py-1.5 border rounded-lg bg-white font-bold"
                  />
                </>
              )}
            </div>
          )}

          {/* Period Financial KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border">
              <p className="text-[10px] font-bold text-slate-500 uppercase">Completed Orders</p>
              <p className="text-base font-black text-slate-900 mt-0.5">{filteredFinanceSummary.orderCount}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border">
              <p className="text-[10px] font-bold text-slate-500 uppercase">Period Sales</p>
              <p className="text-base font-black text-slate-900 mt-0.5">{formatRs(filteredFinanceSummary.gross)}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border">
              <p className="text-[10px] font-bold text-slate-500 uppercase">Gozi Commission</p>
              <p className="text-base font-black text-slate-700 mt-0.5">{formatRs(filteredFinanceSummary.fee)}</p>
            </div>
            <div className="p-3 rounded-xl bg-red-50 border border-red-100">
              <p className="text-[10px] font-bold text-red-700 uppercase">Refunds/Adj.</p>
              <p className="text-base font-black text-red-700 mt-0.5">{formatRs(filteredFinanceSummary.refunds)}</p>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <p className="text-[10px] font-bold text-emerald-800 uppercase">Net Payable (Period)</p>
              <p className="text-base font-black text-emerald-900 mt-0.5">{formatRs(filteredFinanceSummary.net)}</p>
            </div>
          </div>

          {productSalesRows.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              No delivered product sales recorded for {shop.name} in this selected date range.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-200 text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 pr-3">Product</th>
                    <th className="py-2.5 px-3">Price at Sale</th>
                    <th className="py-2.5 px-3">Qty Sold</th>
                    <th className="py-2.5 px-3">Gross Sales</th>
                    <th className="py-2.5 px-3">Gozi Commission ({toSafeNumber(shop.platformFeePercent, 10)}%)</th>
                    <th className="py-2.5 pl-3 text-right">Shop Net Payable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {productSalesRows.map((row) => {
                    const feePct = toSafeNumber(shop.platformFeePercent, 10);
                    const estFee = Math.round((row.grossSales * feePct) / 100);
                    const netShop = Math.max(0, row.grossSales - estFee);
                    return (
                      <tr key={`${row.productId}__${row.unitPrice}`} className="hover:bg-slate-50">
                        <td className="py-3 pr-3 font-bold text-slate-900">
                          {row.name}
                          {row.unit ? (
                            <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                              ({row.unit})
                            </span>
                          ) : null}
                        </td>
                        <td className="py-3 px-3 text-slate-700">{formatRs(row.unitPrice)}</td>
                        <td className="py-3 px-3 font-bold text-slate-900">{row.qtySold}</td>
                        <td className="py-3 px-3 font-bold text-slate-900">{formatRs(row.grossSales)}</td>
                        <td className="py-3 px-3 text-slate-600">{formatRs(estFee)}</td>
                        <td className="py-3 pl-3 text-right font-bold text-emerald-700">
                          {formatRs(netShop)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SECTION 1: CATALOG & STOCK MANAGER */}
      {activeSection === 'catalog' && (
        <div className="space-y-5">
          {/* Assigned Categories */}
          <div className="bg-white p-5 rounded-2xl border border-gray-200 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers size={16} className="text-[#25A689]" />
                <h3 className="text-sm font-black text-slate-900">
                  Assigned Categories (Auto-includes all products in category)
                </h3>
              </div>
              <span className="text-xs font-bold text-slate-500">
                {assignedCategories.length} selected
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {categories.map((cat) => {
                const selected = assignedCategories.includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleToggleCategory(cat.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                      selected
                        ? 'bg-[#25A689] text-white border-[#25A689]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {cat.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Products & Per-Shop Stock Table */}
          <div className="bg-white p-5 rounded-2xl border border-gray-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Package size={16} className="text-[#F26A1B]" />
                <h3 className="text-sm font-black text-slate-900">
                  Shop Inventory & Master Image Manager
                </h3>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Search products..."
                    className="pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-xl w-52"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddProductPicker(!showAddProductPicker)}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#F26A1B] text-white inline-flex items-center gap-1"
                >
                  <Plus size={14} />
                  Assign Single Product
                </button>
              </div>
            </div>

            {showAddProductPicker && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <p className="text-xs font-bold text-slate-700">
                  Pick individual products from Master Catalog ({unassignedProducts.length} available):
                </p>
                <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {unassignedProducts.slice(0, 30).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleAddSingleProduct(p.id)}
                      className="flex items-center justify-between p-2 rounded-lg bg-white border border-gray-200 hover:border-[#25A689] text-left"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="text-xs font-bold text-slate-900 truncate">{p.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {formatRs(p.sellingPrice)} • {p.unit}
                        </p>
                      </div>
                      <Plus size={14} className="text-[#25A689] shrink-0" />
                    </button>
                  ))}
                  {unassignedProducts.length === 0 && (
                    <p className="text-xs text-slate-500">All matching master products are already assigned.</p>
                  )}
                </div>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-200 text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 pr-3">Master Product</th>
                    <th className="py-2.5 px-3">Master Price</th>
                    <th className="py-2.5 px-3">Shop Price Override</th>
                    <th className="py-2.5 px-3">Stock Count</th>
                    <th className="py-2.5 px-3">In Stock</th>
                    <th className="py-2.5 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredEffectiveProducts.map((p) => {
                    const stockEntry = shop.shopStock?.[p.id] || {
                      inStock: true,
                      stockCount: 20,
                      priceOverride: null,
                    };
                    const isDirectlyAssigned = assignedProductIds.includes(p.id);
                    return (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-lg border border-gray-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                              {p.images?.[0] ? (
                                <img
                                  src={p.images[0]}
                                  alt={p.name}
                                  className="w-full h-full object-contain"
                                />
                              ) : (
                                <Package size={16} className="text-slate-300" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 truncate max-w-[200px]">
                                {p.name}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {p.unit} • {p.categoryName || 'Uncategorized'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-800">
                          {formatRs(p.sellingPrice)}
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="number"
                            min={0}
                            placeholder={String(toSafeNumber(p.sellingPrice, 0))}
                            defaultValue={
                              stockEntry.priceOverride != null
                                ? String(stockEntry.priceOverride)
                                : ''
                            }
                            onBlur={(e) => {
                              const val = e.target.value.trim();
                              const nextOverride = val === '' ? null : toSafeNumber(val, 0);
                              if (nextOverride !== (stockEntry.priceOverride ?? null)) {
                                handleUpdateStockEntry(p.id, { priceOverride: nextOverride });
                              }
                            }}
                            className="w-24 px-2 py-1 border border-gray-200 rounded-lg text-xs"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <input
                            type="number"
                            min={0}
                            defaultValue={String(toSafePositiveInt(stockEntry.stockCount, 0))}
                            onBlur={(e) => {
                              const nextCount = toSafePositiveInt(e.target.value, 0);
                              if (nextCount !== stockEntry.stockCount) {
                                handleUpdateStockEntry(p.id, {
                                  stockCount: nextCount,
                                  inStock: nextCount > 0 ? stockEntry.inStock : false,
                                });
                              }
                            }}
                            className="w-20 px-2 py-1 border border-gray-200 rounded-lg text-xs font-bold"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            disabled={savingStockId === p.id}
                            onClick={() =>
                              handleUpdateStockEntry(p.id, { inStock: !stockEntry.inStock })
                            }
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                              stockEntry.inStock
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-red-100 text-red-700'
                            }`}
                          >
                            {stockEntry.inStock ? 'In Stock' : 'Out'}
                          </button>
                        </td>
                        <td className="py-3 pl-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <label className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold">
                              <Upload size={12} />
                              <span>
                                {uploadingProductId === p.id ? 'Uploading...' : 'Image'}
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) =>
                                  handleReplaceMasterProductImage(p.id, e.target.files?.[0])
                                }
                              />
                            </label>
                            {isDirectlyAssigned && (
                              <button
                                type="button"
                                onClick={() => handleRemoveSingleProduct(p.id)}
                                className="px-2 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 font-semibold"
                              >
                                Unassign
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredEffectiveProducts.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No categories or products assigned to this shop yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: SHOP ORDERS */}
      {activeSection === 'orders' && (
        <div className="bg-white p-5 rounded-2xl border border-gray-200">
          <h3 className="text-sm font-black text-slate-900 mb-3">
            Orders Routed Through {shop.name}
          </h3>
          {shopOrders.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">No orders recorded for this shop yet.</p>
          ) : (
            <div className="space-y-2.5">
              {shopOrders.map((ord) => (
                <div
                  key={ord.id}
                  className="p-3.5 rounded-xl border border-gray-200 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <p className="font-black text-slate-900">
                      #{ord.orderNumber} • {ord.customerName}
                    </p>
                    <p className="text-slate-500">
                      {new Date(ord.createdAt).toLocaleString()} • {ord.items?.length || 0} items
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-bold text-slate-900">
                      {formatRs(ord.bill?.grandTotal)}
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-full font-bold uppercase text-[10px] ${
                        ord.status === 'delivered'
                          ? 'bg-emerald-100 text-emerald-700'
                          : ord.status === 'cancelled'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {ord.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: PAYOUT LEDGER */}
      {activeSection === 'payouts' && (
        <div className="bg-white p-5 rounded-2xl border border-gray-200 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">Payout Settlement History</h3>
            <button
              onClick={() => {
                setPayoutAmount(String(Math.round(pendingPayout)));
                setShowPayoutModal(true);
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#25A689] text-white"
            >
              Settle Payout
            </button>
          </div>
          {(shop.payoutHistory || []).length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">No payouts recorded yet.</p>
          ) : (
            <div className="divide-y divide-gray-100 text-xs">
              {(shop.payoutHistory || []).map((rec) => (
                <div key={rec.id} className="py-3 flex items-center justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      {formatRs(rec.amount)} via {rec.paymentMethod}
                    </p>
                    <p className="text-slate-500">
                      {new Date(rec.createdAt).toLocaleString()} • By {rec.recordedBy}
                      {rec.note ? ` • ${rec.note}` : ''}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold">
                    Paid
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Settle Payout Modal */}
      {showPayoutModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSettlePayout}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-lg font-black text-slate-900">Settle Shop Payout</h3>
            <p className="text-xs text-slate-500">
              Pending balance for <strong>{shop.name}</strong>: {formatRs(pendingPayout)}
            </p>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Payout Amount (Rs.)
              </label>
              <input
                type="number"
                min={1}
                step="any"
                required
                value={payoutAmount}
                onChange={(e) => setPayoutAmount(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Payment Method
              </label>
              <select
                value={payoutMethod}
                onChange={(e) =>
                  setPayoutMethod(e.target.value as ShopPayoutRecord['paymentMethod'])
                }
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              >
                <option value="Cash">Cash</option>
                <option value="eSewa">eSewa</option>
                <option value="Khalti">Khalti</option>
                <option value="Bank Transfer">Bank Transfer</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Note (Optional)
              </label>
              <input
                type="text"
                value={payoutNote}
                onChange={(e) => setPayoutNote(e.target.value)}
                placeholder="Weekly settlement reference..."
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPayoutModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSettling}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#25A689] text-white disabled:opacity-60"
              >
                {isSettling ? 'Recording...' : 'Confirm Payout'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Credentials / Password Reset Modal */}
      {showCredModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitNewCreds}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-lg font-bold text-slate-900">
              Issue Shop Portal Credentials
            </h3>
            <p className="text-xs text-slate-500">
              Current Login ID: <strong className="font-mono">{shop.loginId || 'None'}</strong>.
              Set a new Login ID and visible password for <strong>{shop.name}</strong>.
            </p>

            {credSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-mono text-emerald-900">
                {credSuccess}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Shop Login ID
              </label>
              <input
                type="text"
                required
                value={credLoginId}
                onChange={(e) => setCredLoginId(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Temporary Password (Visible)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={credPassword}
                  onChange={(e) => setCredPassword(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-200 rounded-xl text-sm font-mono"
                />
                <button
                  type="button"
                  onClick={() => setCredPassword(generateTempPassword())}
                  className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold"
                >
                  Generate
                </button>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCredModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={savingCreds}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#25A689] text-white disabled:opacity-60"
              >
                {savingCreds ? 'Creating...' : 'Save & Activate Login'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
