'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  UtensilsCrossed,
  Store,
  ShoppingBag,
  BookOpen,
  Tag,
  Percent,
  Wallet,
  Upload,
  Settings,
  Plus,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  Bike,
  Edit3,
  Power,
  Search,
  Database,
  KeyRound,
  MapPin,
  Copy,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  limit,
  where,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { recordRead, trackedQuery } from '@/lib/perfMonitor';
import {
  adminApproveFoodOrderTx,
  adminAssignRiderToFoodOrderTx,
  adminCancelFoodOrderTx,
  adminRetrySameRestaurantTx,
  autoAssignNearestRiderToFoodOrderTx,
  publishFoodImport,
  rebuildFoodMeta,
  settleRestaurantPayoutTx,
  sweepExpiredFoodOrders,
  updateFoodPrepStatusTx,
} from '@/services/foodService';
import {
  createRestaurantAuthUserOnly,
  generateTempPassword,
  linkRestaurantAccountRecords,
  normalizeLoginId,
} from '@/services/restaurantAuthService';
import { ShopMapPicker } from './ShopMapPicker';
import { getFoodStatusLabel } from '@/lib/foodStateMachine';
import { stripUndefinedDeep } from '@/lib/orderStateMachine';
import { Rider } from '@/types';
import {
  FoodCategory,
  FoodImportJob,
  FoodItem,
  FoodOffer,
  FoodOrder,
  Restaurant,
  RestaurantLedgerEntry,
} from '@/types/food';

type FoodSubTab =
  | 'overview'
  | 'restaurants'
  | 'orders'
  | 'menus'
  | 'categories'
  | 'offers'
  | 'finance'
  | 'import'
  | 'settings';

const SUB_TABS: Array<{ id: FoodSubTab; label: string; icon: React.ReactNode }> = [
  { id: 'overview', label: 'Food Overview', icon: <UtensilsCrossed size={15} /> },
  { id: 'restaurants', label: 'Restaurants', icon: <Store size={15} /> },
  { id: 'orders', label: 'Restaurant Orders', icon: <ShoppingBag size={15} /> },
  { id: 'menus', label: 'Menus', icon: <BookOpen size={15} /> },
  { id: 'categories', label: 'Food Categories', icon: <Tag size={15} /> },
  { id: 'offers', label: 'Offers & Promos', icon: <Percent size={15} /> },
  { id: 'finance', label: 'Restaurant Finance', icon: <Wallet size={15} /> },
  { id: 'import', label: 'Data Import', icon: <Upload size={15} /> },
  { id: 'settings', label: 'Settings', icon: <Settings size={15} /> },
];

interface FoodManagementModuleProps {
  riders: Rider[];
  initialSubTab?: FoodSubTab;
  initialOrderFilter?: 'all' | 'pending_approval' | 'waiting' | 'active' | 'intervention' | 'done';
  onJumpConsumed?: () => void;
}

export const FoodManagementModule: React.FC<FoodManagementModuleProps> = ({
  riders,
  initialSubTab,
  initialOrderFilter,
  onJumpConsumed,
}) => {
  const [subTab, setSubTab] = useState<FoodSubTab>(initialSubTab || 'overview');
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [categories, setCategories] = useState<FoodCategory[]>([]);
  const [items, setItems] = useState<FoodItem[]>([]);
  const itemsCacheRef = useRef<Map<string, FoodItem[]>>(new Map());
  const [loadingMenu, setLoadingMenu] = useState(false);
  const ledgerLoadedRef = useRef(false);
  const importLoadedRef = useRef(false);
  const [orders, setOrders] = useState<FoodOrder[]>([]);
  const [offers, setOffers] = useState<FoodOffer[]>([]);
  const [ledger, setLedger] = useState<RestaurantLedgerEntry[]>([]);
  const [importJobs, setImportJobs] = useState<FoodImportJob[]>([]);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Filters & modals
  const [orderFilter, setOrderFilter] = useState<
    'all' | 'pending_approval' | 'waiting' | 'active' | 'intervention' | 'done'
  >(initialOrderFilter || 'all');
  const [clockMs, setClockMs] = useState<number>(() => Date.now());
  const [selectedRestId, setSelectedRestId] = useState<string>('');
  const [restSearch, setRestSearch] = useState('');
  const [menuSearch, setMenuSearch] = useState('');
  const [menuLimit, setMenuLimit] = useState(150);
  const [financeDate, setFinanceDate] = useState('');

  // Restaurant form state
  const [editingRest, setEditingRest] = useState<Partial<Restaurant> | null>(null);
  const [restLoginId, setRestLoginId] = useState('');
  const [restPassword, setRestPassword] = useState('');
  const [showRestPassword, setShowRestPassword] = useState(true);
  const [provisionedCreds, setProvisionedCreds] = useState<{
    name: string;
    loginId: string;
    password: string;
  } | null>(null);
  // Menu item form state
  const [editingItem, setEditingItem] = useState<Partial<FoodItem> | null>(null);
  // Category form
  const [newCatName, setNewCatName] = useState('');
  const [newCatRestId, setNewCatRestId] = useState('GLOBAL');
  // Offer form
  const [newOfferTitle, setNewOfferTitle] = useState('');
  const [newOfferCode, setNewOfferCode] = useState('');
  const [newOfferValue, setNewOfferValue] = useState('50');
  const [newOfferMin, setNewOfferMin] = useState('300');
  // Import state
  const [importText, setImportText] = useState('');
  const [importFileName, setImportFileName] = useState('manual_food_import.json');
  const [importPreview, setImportPreview] = useState<{
    restaurants: Partial<Restaurant>[];
    categories: Partial<FoodCategory>[];
    items: Partial<FoodItem>[];
  } | null>(null);
  // Settings state
  const [defaultTimeoutSec, setDefaultTimeoutSec] = useState('60');
  const [defaultCommissionPct, setDefaultCommissionPct] = useState('15');
  // Settle modal
  const [settleRest, setSettleRest] = useState<Restaurant | null>(null);
  const [settleAmt, setSettleAmt] = useState('');
  const [settleNote, setSettleNote] = useState('');
  // Quick Location Pin modal (2-click location saving for any of the 41 restaurants)
  const [pinRest, setPinRest] = useState<{
    id: string;
    name: string;
    lat: number;
    lng: number;
    hasLocation: boolean;
    address: string;
  } | null>(null);
  const [savingPin, setSavingPin] = useState(false);

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
    if (initialOrderFilter) setOrderFilter(initialOrderFilter);
    if (initialSubTab || initialOrderFilter) onJumpConsumed?.();
  }, [initialSubTab, initialOrderFilter, onJumpConsumed]);

  useEffect(() => {
    const hasSent = orders.some((o) => o.status === 'sent_to_restaurant');
    if (!hasSent) return;
    const id = setInterval(() => setClockMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [orders]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    const u1 = onSnapshot(collection(db, 'restaurants'), (s) => {
      recordRead('foodMgmt:restaurants', s.size);
      const list = s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Restaurant, 'id'>) }));
      setRestaurants(list);
      if (!selectedRestId && list[0]) setSelectedRestId(list[0].id);
    });
    const u2 = onSnapshot(collection(db, 'foodCategories'), (s) => {
      recordRead('foodMgmt:categories', s.size);
      setCategories(
        s.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<FoodCategory, 'id'>) }))
          .sort((a, b) => (a.displayOrder ?? 99) - (b.displayOrder ?? 99))
      );
    });
    // Live orders listener stays real-time & bounded (foodItems / ledger / importJobs load lazily!)
    const u4 = onSnapshot(query(collection(db, 'foodOrders'), limit(80)), (s) => {
      recordRead('foodMgmt:orders', s.size);
      const list = s.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<FoodOrder, 'id'>) }))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      setOrders(list);
    });
    const u5 = onSnapshot(collection(db, 'foodOffers'), (s) => {
      setOffers(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FoodOffer, 'id'>) })));
    });
    return () => {
      u1(); u2(); u4(); u5();
    };
  }, []);

  // Lazy per-restaurant menu loader (replaces 3,504-read unbounded foodItems listener!)
  const loadMenuForRestaurant = async (restId: string, force = false) => {
    if (!restId) return;
    if (!force && itemsCacheRef.current.has(restId)) {
      setItems(itemsCacheRef.current.get(restId) || []);
      return;
    }
    setLoadingMenu(true);
    try {
      const snap = await trackedQuery(
        `foodMgmt:menu:${restId}`,
        () => getDocs(query(collection(db, 'foodItems'), where('restaurantId', '==', restId))),
        (s) => s.size
      );
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<FoodItem, 'id'>) }))
        .sort((a, b) => (a.displayOrder ?? 99) - (b.displayOrder ?? 99));
      itemsCacheRef.current.set(restId, list);
      setItems(list);
    } catch (e: any) {
      showToast('err', e?.message || 'Failed to load restaurant menu.');
    } finally {
      setLoadingMenu(false);
    }
  };

  useEffect(() => {
    if (subTab === 'menus' && selectedRestId) {
      loadMenuForRestaurant(selectedRestId);
    }
  }, [subTab, selectedRestId]);

  useEffect(() => {
    if (subTab === 'finance' && !ledgerLoadedRef.current) {
      ledgerLoadedRef.current = true;
      getDocs(query(collection(db, 'restaurantLedger'), limit(120)))
        .then((s) =>
          setLedger(
            s.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<RestaurantLedgerEntry, 'id'>) }))
              .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
          )
        )
        .catch(() => {});
    }
    if (subTab === 'import' && !importLoadedRef.current) {
      importLoadedRef.current = true;
      getDocs(query(collection(db, 'foodImportJobs'), limit(25)))
        .then((s) =>
          setImportJobs(
            s.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<FoodImportJob, 'id'>) }))
              .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
          )
        )
        .catch(() => {});
    }
  }, [subTab]);

  const kpis = useMemo(() => {
    const openCount = restaurants.filter((r) => r.isActive && r.isOpen).length;
    const pendingApprovalCount = orders.filter((o) => o.status === 'pending_confirmation').length;
    const interventionCount = orders.filter(
      (o) => o.status === 'awaiting_admin_intervention' || o.requiresAdminIntervention
    ).length;
    const activeOrdersCount = orders.filter(
      (o) => !['delivered', 'cancelled', 'refunded'].includes(o.status)
    ).length;
    const grossDelivered = ledger.length
      ? ledger
          .filter((l) => l.type === 'FOOD_ORDER_DELIVERED')
          .reduce((acc, l) => acc + (Number(l.grossSales) || 0), 0)
      : restaurants.reduce((acc, r) => acc + (Number(r.grossSales) || 0), 0);
    const totalCommission = ledger.length
      ? ledger
          .filter((l) => l.type === 'FOOD_ORDER_DELIVERED')
          .reduce((acc, l) => acc + (Number(l.commissionDeducted) || 0), 0)
      : Math.round(
          restaurants.reduce(
            (acc, r) =>
              acc + ((Number(r.grossSales) || 0) * (Number(r.commissionPercent) || 0)) / 100,
            0
          )
        );
    const totalDishesCount = restaurants.reduce((acc, r) => acc + (Number(r.menuCount) || 0), 0);
    const pendingPayable = restaurants.reduce((acc, r) => acc + (Number(r.pendingPayout) || 0), 0);
    return {
      openCount,
      pendingApprovalCount,
      interventionCount,
      activeOrdersCount,
      grossDelivered,
      totalCommission,
      pendingPayable,
      totalDishesCount,
    };
  }, [restaurants, orders, ledger]);

  const filteredRestaurants = useMemo(() => {
    const q = restSearch.trim().toLowerCase();
    if (!q) return restaurants;
    return restaurants.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.cuisines || []).join(' ').toLowerCase().includes(q) ||
        (r.address || '').toLowerCase().includes(q)
    );
  }, [restaurants, restSearch]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (orderFilter === 'pending_approval') return o.status === 'pending_confirmation';
      if (orderFilter === 'waiting') return o.status === 'sent_to_restaurant';
      if (orderFilter === 'active') return ['accepted', 'preparing', 'ready_for_pickup', 'rider_assigned', 'picked_up', 'on_the_way'].includes(o.status);
      if (orderFilter === 'intervention') return o.status === 'awaiting_admin_intervention' || o.requiresAdminIntervention;
      if (orderFilter === 'done') return ['delivered', 'cancelled', 'refunded', 'refund_pending'].includes(o.status);
      return true;
    });
  }, [orders, orderFilter]);

  const filteredMenuItems = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    return items.filter((i) => {
      if (selectedRestId && i.restaurantId !== selectedRestId) return false;
      if (q && !i.name.toLowerCase().includes(q) && !i.categoryName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, selectedRestId, menuSearch]);

  const handleRebuildMeta = async () => {
    setBusyMsg('Rebuilding foodMeta cache bundle...');
    try {
      const b = await rebuildFoodMeta();
      showToast('ok', `Synced ${b.restaurants.length} restaurants & ${b.items.length} dishes to v${b.version} discovery, menu & search docs.`);
    } catch (e: any) {
      showToast('err', e?.message || 'Failed to rebuild food cache.');
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSweepExpired = async () => {
    setBusyMsg('Sweeping unanswered food orders...');
    try {
      const count = await sweepExpiredFoodOrders();
      showToast('ok', count > 0 ? `Moved ${count} unanswered order(s) to Admin Intervention.` : 'No expired food orders.');
    } catch (e: any) {
      showToast('err', e?.message || 'Sweep failed.');
    } finally {
      setBusyMsg(null);
    }
  };

  const openRestaurantEditor = (rest: Partial<Restaurant> | null) => {
    if (!rest) {
      setEditingRest(null);
      setRestLoginId('');
      setRestPassword('');
      return;
    }
    setEditingRest(rest);
    const suggested =
      rest.loginId ||
      (rest.name
        ? rest.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20)
        : `rest_${Math.floor(1000 + Math.random() * 9000)}`);
    setRestLoginId(suggested);
    setRestPassword(rest.authUid ? '' : generateTempPassword());
    setShowRestPassword(true);
  };

  const handleSaveRestaurant = async () => {
    if (!editingRest?.name?.trim()) {
      showToast('err', 'Restaurant name is required.');
      return;
    }
    setBusyMsg('Saving restaurant...');
    try {
      const slug = (editingRest.slug || editingRest.name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
      const id = editingRest.id || `rest_${slug}_${Date.now().toString(36)}`;
      const now = new Date().toISOString();
      const hasCoords = editingRest.lat != null && String(editingRest.lat) !== '' && editingRest.lng != null && String(editingRest.lng) !== '';

      // If creating login ID + password (for a new restaurant OR an existing unlinked/replacement restaurant)
      let newlyCreatedAuth: { uid: string; email: string; loginId: string; plainPass: string } | null = null;
      const cleanLogin = normalizeLoginId(restLoginId);
      const wantsNewAuth = Boolean(cleanLogin.length >= 3 && restPassword.length >= 6);
      if (!editingRest.authUid && restPassword && restPassword.length < 6) {
        showToast('err', 'Password must be at least 6 characters.');
        setBusyMsg(null);
        return;
      }
      if (wantsNewAuth) {
        setBusyMsg('Creating Partner App login account...');
        const created = await createRestaurantAuthUserOnly(cleanLogin, restPassword);
        newlyCreatedAuth = { ...created, plainPass: restPassword };
      }

      const docData: Partial<Restaurant> = {
        id,
        name: editingRest.name.trim(),
        slug,
        description: editingRest.description || '',
        logoUrl: editingRest.logoUrl || '',
        coverImageUrl: editingRest.coverImageUrl || '',
        cuisines: typeof editingRest.cuisines === 'string'
          ? String(editingRest.cuisines).split(',').map((s) => s.trim()).filter(Boolean)
          : (editingRest.cuisines || []),
        address: editingRest.address || '',
        city: editingRest.city || 'Hetauda',
        lat: hasCoords ? Number(editingRest.lat) : null,
        lng: hasCoords ? Number(editingRest.lng) : null,
        phone: editingRest.phone || '',
        openingTime: editingRest.openingTime || '',
        closingTime: editingRest.closingTime || '',
        isOpen: editingRest.isOpen ?? true,
        isActive: editingRest.isActive ?? true,
        isVisible: editingRest.isVisible ?? true,
        isAcceptingOrders: editingRest.isAcceptingOrders ?? true,
        prepTimeMinutes: Number(editingRest.prepTimeMinutes) || 25,
        deliveryEstimateLabel: editingRest.deliveryEstimateLabel || '30-45 min',
        minOrderRs: Number(editingRest.minOrderRs) || 0,
        deliveryFeeRs: Number(editingRest.deliveryFeeRs) || 20,
        commissionPercent: Number(editingRest.commissionPercent) || Number(defaultCommissionPct) || 15,
        acceptanceTimeoutSeconds: Number(editingRest.acceptanceTimeoutSeconds) || Number(defaultTimeoutSec) || 180,
        verifiedRating: editingRest.verifiedRating ?? null,
        ratingCount: editingRest.ratingCount ?? null,
        offerTag: editingRest.offerTag || '',
        isPopular: Boolean(editingRest.isPopular),
        isRecommended: Boolean(editingRest.isRecommended),
        imageRightsStatus: editingRest.imageRightsStatus || 'PARTNER_PROVIDED',
        locationVerifiedByAdmin: hasCoords,
        grossSales: editingRest.grossSales ?? 0,
        completedOrders: editingRest.completedOrders ?? 0,
        pendingPayout: editingRest.pendingPayout ?? 0,
        totalPaidOut: editingRest.totalPaidOut ?? 0,
        createdAt: editingRest.createdAt || now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'restaurants', id), stripUndefinedDeep(docData), { merge: true });

      if (newlyCreatedAuth) {
        await linkRestaurantAccountRecords({
          uid: newlyCreatedAuth.uid,
          restaurantId: id,
          loginId: newlyCreatedAuth.loginId,
          email: newlyCreatedAuth.email,
          isActive: docData.isActive !== false,
        });
        setProvisionedCreds({
          name: docData.name || '',
          loginId: newlyCreatedAuth.loginId,
          password: newlyCreatedAuth.plainPass,
        });
      }

      await rebuildFoodMeta(id);
      openRestaurantEditor(null);
      showToast(
        'ok',
        newlyCreatedAuth
          ? `Saved ${docData.name} & created Partner Login (${newlyCreatedAuth.loginId})!`
          : `Saved ${docData.name} and updated live location/cache.`
      );
    } catch (e: any) {
      showToast('err', e?.message || 'Failed to save restaurant.');
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSaveFoodItem = async () => {
    if (!editingItem?.name?.trim() || !(editingItem.restaurantId || selectedRestId)) {
      showToast('err', 'Item name and restaurant are required.');
      return;
    }
    setBusyMsg('Saving food item...');
    try {
      const restId = editingItem.restaurantId || selectedRestId;
      const rest = restaurants.find((r) => r.id === restId);
      const id =
        editingItem.id ||
        `fitem_${restId}_${editingItem.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 36)}_${Date.now().toString(36)}`;
      const now = new Date().toISOString();
      const catName = editingItem.categoryName || 'Menu';
      const itemData: Partial<FoodItem> = {
        id,
        restaurantId: restId,
        restaurantName: rest?.name || '',
        categoryId: editingItem.categoryId || `fcat_${restId}_${catName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        categoryName: catName,
        name: editingItem.name.trim(),
        description: editingItem.description || '',
        price: Math.max(0, Number(editingItem.price) || 0),
        currency: 'NPR',
        isVeg: editingItem.isVeg ?? null,
        imageUrl: editingItem.imageUrl || '',
        imageRightsStatus: editingItem.imageRightsStatus || (editingItem.imageUrl ? 'PARTNER_PROVIDED' : 'MISSING'),
        variants: Array.isArray(editingItem.variants) ? editingItem.variants : [],
        addOns: Array.isArray(editingItem.addOns) ? editingItem.addOns : [],
        isAvailable: editingItem.isAvailable ?? true,
        isPopular: Boolean(editingItem.isPopular),
        isBestSeller: Boolean(editingItem.isBestSeller),
        availabilityNote: editingItem.availabilityNote || '',
        displayOrder: Number(editingItem.displayOrder) || 99,
        createdAt: editingItem.createdAt || now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'foodItems', id), stripUndefinedDeep(itemData), { merge: true });
      itemsCacheRef.current.delete(restId);
      await loadMenuForRestaurant(restId, true);
      await rebuildFoodMeta(restId);
      setEditingItem(null);
      showToast('ok', `Saved ${itemData.name} (Rs. ${itemData.price}) & synced live menu.`);
    } catch (e: any) {
      showToast('err', e?.message || 'Failed to save menu item.');
    } finally {
      setBusyMsg(null);
    }
  };

  const handleParseImportPreview = () => {
    try {
      const parsed = JSON.parse(importText);
      const rests = Array.isArray(parsed.restaurants) ? parsed.restaurants : [];
      const cats = Array.isArray(parsed.categories) ? parsed.categories : [];
      const its = Array.isArray(parsed.items) ? parsed.items : [];
      if (rests.length === 0 && its.length === 0) {
        showToast('err', 'JSON must contain "restaurants" and/or "items" arrays.');
        return;
      }
      setImportPreview({ restaurants: rests, categories: cats, items: its });
      showToast('ok', `Preview ready: ${rests.length} restaurants, ${cats.length} categories, ${its.length} dishes.`);
    } catch {
      showToast('err', 'Invalid JSON format. Export JSON from the Excel Import Structure sheet or paste valid JSON.');
    }
  };

  const handlePublishImport = async () => {
    if (!importPreview) return;
    setBusyMsg('Publishing food catalogue import...');
    try {
      const job = await publishFoodImport(
        { fileName: importFileName, ...importPreview },
        'admin'
      );
      setImportPreview(null);
      setImportText('');
      showToast(
        'ok',
        `Published ${job.restaurantCount} restaurants & ${job.itemCount} items (${job.duplicatesSkipped} duplicates skipped).`
      );
    } catch (e: any) {
      showToast('err', e?.message || 'Import failed.');
    } finally {
      setBusyMsg(null);
    }
  };

  const filteredLedger = useMemo(() => {
    if (!financeDate) return ledger;
    return ledger.filter((l) => l.deliveredDate === financeDate);
  }, [ledger, financeDate]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-5 rounded-2xl border border-gray-200 shadow-sm">
        <div>
          <h2 className="text-xl font-black text-gray-900 flex items-center gap-2">
            <UtensilsCrossed className="text-orange-500" size={22} />
            Food Management
          </h2>
          <p className="text-xs text-gray-500 font-medium mt-0.5">
            Exclusive restaurant routing · Manual intervention queue · Independent from Grocery ops
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleSweepExpired}
            className="px-3 py-2 text-xs font-bold rounded-xl border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 flex items-center gap-1.5"
          >
            <Clock size={14} /> Sweep Unanswered
          </button>
          <button
            onClick={handleRebuildMeta}
            className="px-3 py-2 text-xs font-bold rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1.5"
          >
            <Database size={14} /> Rebuild Food Cache
          </button>
        </div>
      </div>

      {/* Status Toast / Busy */}
      {busyMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-xs font-bold flex items-center gap-2">
          <RefreshCw size={14} className="animate-spin" /> {busyMsg}
        </div>
      )}
      {toast && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${
            toast.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {toast.kind === 'ok' ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
          {toast.text}
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 bg-white p-2 rounded-2xl border border-gray-200 shadow-sm">
        {SUB_TABS.map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
                active
                  ? 'bg-orange-500 text-white shadow-sm'
                  : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.id === 'orders' && kpis.interventionCount > 0 && (
                <span className="ml-1 px-1.5 py-0.5 text-[10px] rounded-full bg-red-600 text-white">
                  {kpis.interventionCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 1. OVERVIEW */}
      {subTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white p-4 rounded-2xl border border-gray-200">
              <div className="text-[11px] font-bold text-gray-500 uppercase">Restaurants</div>
              <div className="text-2xl font-black text-gray-900 mt-1">{restaurants.length}</div>
              <div className="text-xs text-emerald-600 font-semibold mt-0.5">
                {kpis.openCount} open · {restaurants.filter((r) => Boolean(r.loginId)).length} with login
              </div>
              <button
                onClick={() => setSubTab('restaurants')}
                className="mt-2 text-[11px] font-bold text-orange-600 hover:underline"
              >
                Manage ID, Pass &amp; Pin →
              </button>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-gray-200">
              <div className="text-[11px] font-bold text-gray-500 uppercase">Menu Dishes</div>
              <div className="text-2xl font-black text-gray-900 mt-1">{kpis.totalDishesCount || items.length}</div>
              <div className="text-xs text-gray-500 font-semibold mt-0.5">{categories.length} categories</div>
            </div>
            <div className={`p-4 rounded-2xl border ${kpis.interventionCount > 0 ? 'bg-red-50 border-red-200' : 'bg-white border-gray-200'}`}>
              <div className="text-[11px] font-bold text-gray-500 uppercase">Needs Intervention</div>
              <div className="text-2xl font-black text-red-600 mt-1">{kpis.interventionCount}</div>
              <div className="text-xs text-gray-600 font-semibold mt-0.5">{kpis.activeOrdersCount} active food orders</div>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-gray-200">
              <div className="text-[11px] font-bold text-gray-500 uppercase">Gross Food Sales</div>
              <div className="text-2xl font-black text-gray-900 mt-1">Rs. {kpis.grossDelivered}</div>
              <div className="text-xs text-emerald-600 font-semibold mt-0.5">
                Gozi comm: Rs. {kpis.totalCommission}
              </div>
            </div>
          </div>

          {kpis.interventionCount > 0 && (
            <div className="p-4 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <AlertTriangle className="text-red-600 shrink-0" size={20} />
                <div>
                  <div className="text-sm font-black text-red-900">
                    {kpis.interventionCount} Food Order(s) Awaiting Manual Intervention
                  </div>
                  <div className="text-xs text-red-700">
                    Gozi never auto-substitutes restaurants. Retry the same restaurant or contact the customer before cancelling.
                  </div>
                </div>
              </div>
              <button
                onClick={() => {
                  setOrderFilter('intervention');
                  setSubTab('orders');
                }}
                className="px-3 py-2 rounded-xl bg-red-600 text-white text-xs font-bold shrink-0"
              >
                Open Queue
              </button>
            </div>
          )}
        </div>
      )}

      {/* 2. RESTAURANTS */}
      {subTab === 'restaurants' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search size={14} className="absolute left-3 top-3 text-gray-400" />
              <input
                value={restSearch}
                onChange={(e) => setRestSearch(e.target.value)}
                placeholder="Search restaurants, cuisine, area..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-xs font-medium bg-white"
              />
            </div>
            <button
              onClick={() =>
                openRestaurantEditor({
                  name: '',
                  cuisines: [],
                  city: 'Hetauda',
                  address: '',
                  lat: 27.4287,
                  lng: 85.0331,
                  isOpen: true,
                  isActive: true,
                  isVisible: true,
                  isAcceptingOrders: true,
                  prepTimeMinutes: 25,
                  deliveryEstimateLabel: '30-45 min',
                  deliveryFeeRs: 20,
                  minOrderRs: 0,
                  commissionPercent: Number(defaultCommissionPct) || 15,
                  acceptanceTimeoutSeconds: Number(defaultTimeoutSec) || 60,
                })
              }
              className="px-3.5 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Plus size={14} /> Add Restaurant
            </button>
          </div>

          {provisionedCreds && (
            <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-black text-emerald-900 flex items-center gap-1.5">
                  <KeyRound size={14} /> Partner App Login Created for {provisionedCreds.name}
                </div>
                <div className="text-xs text-emerald-800 mt-1 font-mono">
                  Login ID: <strong>{provisionedCreds.loginId}</strong> &nbsp;|&nbsp; Password: <strong>{provisionedCreds.password}</strong>
                </div>
                <div className="text-[11px] text-emerald-700 mt-0.5">
                  Copy and share this ID &amp; password now — passwords are never stored in plain text.
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    navigator.clipboard?.writeText(
                      `Gozi Partner Login (${provisionedCreds.name})\nID: ${provisionedCreds.loginId}\nPassword: ${provisionedCreds.password}`
                    );
                    showToast('ok', 'Copied credentials to clipboard.');
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center gap-1"
                >
                  <Copy size={13} /> Copy
                </button>
                <button
                  onClick={() => setProvisionedCreds(null)}
                  className="px-2.5 py-1.5 rounded-xl border border-emerald-300 text-emerald-900 text-xs font-bold"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {editingRest && (
            <div className="bg-white p-5 rounded-2xl border border-orange-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div className="text-sm font-black text-gray-900">
                  {editingRest.id ? `Edit ${editingRest.name}` : 'Add Partner Restaurant'}
                </div>
                <button
                  onClick={() => openRestaurantEditor(null)}
                  className="text-xs font-bold text-gray-500 hover:text-gray-800"
                >
                  Close ×
                </button>
              </div>

              {/* Partner App Login ID & Password */}
              <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-black text-emerald-900 flex items-center gap-1.5">
                    <KeyRound size={14} /> Partner App Login Credentials (ID &amp; Password)
                  </div>
                  {editingRest.loginId ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-200 text-emerald-900 text-[10px] font-bold">
                      Linked: {editingRest.loginId}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                      Not created yet
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <input
                    value={restLoginId}
                    onChange={(e) => setRestLoginId(e.target.value)}
                    placeholder="Login ID (e.g. everest_biryani)"
                    className="px-3 py-2 rounded-xl border border-emerald-200 bg-white text-xs font-mono"
                  />
                  <div className="relative flex items-center">
                    <input
                      type={showRestPassword ? 'text' : 'password'}
                      value={restPassword}
                      onChange={(e) => setRestPassword(e.target.value)}
                      placeholder={editingRest.authUid ? 'New password (optional)' : 'Password (min 6 chars)'}
                      className="w-full px-3 pr-9 py-2 rounded-xl border border-emerald-200 bg-white text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRestPassword((v) => !v)}
                      className="absolute right-2.5 text-gray-500"
                    >
                      {showRestPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRestPassword(generateTempPassword())}
                    className="px-3 py-2 rounded-xl bg-white border border-emerald-300 text-emerald-800 text-xs font-bold hover:bg-emerald-100"
                  >
                    Generate Password
                  </button>
                </div>
                <div className="text-[11px] text-emerald-800">
                  Owner signs into the <strong>Gozi Partner App</strong> with this exact Login ID &amp; Password to receive and manage only this restaurant&apos;s orders.
                </div>
              </div>

              {/* Exact Location Map Picker */}
              <div className="p-4 rounded-xl bg-gray-50 border border-gray-200 space-y-2.5">
                <div className="text-xs font-black text-gray-900 flex items-center gap-1.5">
                  <MapPin size={14} className="text-orange-500" /> Exact Restaurant Location (for Rider Delivery Pin)
                </div>
                <ShopMapPicker
                  latitude={Number(editingRest.lat) || 27.4287}
                  longitude={Number(editingRest.lng) || 85.0331}
                  hasLocation={Boolean(editingRest.lat && editingRest.lng)}
                  label="Restaurant Pin"
                  onChange={(lat, lng, resolvedAddr) => {
                    setEditingRest((prev) =>
                      prev
                        ? {
                            ...prev,
                            lat,
                            lng,
                            ...(resolvedAddr ? { address: resolvedAddr } : {}),
                          }
                        : prev
                    );
                  }}
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input
                  value={editingRest.name || ''}
                  onChange={(e) => setEditingRest({ ...editingRest, name: e.target.value })}
                  placeholder="Restaurant Name *"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  value={Array.isArray(editingRest.cuisines) ? editingRest.cuisines.join(', ') : (editingRest.cuisines as any) || ''}
                  onChange={(e) => setEditingRest({ ...editingRest, cuisines: e.target.value.split(',').map((s) => s.trim()) })}
                  placeholder="Cuisines (comma separated)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  value={editingRest.phone || ''}
                  onChange={(e) => setEditingRest({ ...editingRest, phone: e.target.value })}
                  placeholder="Phone Number"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  value={editingRest.address || ''}
                  onChange={(e) => setEditingRest({ ...editingRest, address: e.target.value })}
                  placeholder="Full Street Address (Hetauda)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs md:col-span-2"
                />
                <input
                  value={editingRest.openingTime || ''}
                  onChange={(e) => setEditingRest({ ...editingRest, openingTime: e.target.value })}
                  placeholder="Opening Time (e.g. 11:00 AM)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  value={editingRest.closingTime || ''}
                  onChange={(e) => setEditingRest({ ...editingRest, closingTime: e.target.value })}
                  placeholder="Closing Time (e.g. 9:30 PM)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  type="number"
                  step="any"
                  value={editingRest.lat ?? ''}
                  onChange={(e) => setEditingRest({ ...editingRest, lat: e.target.value ? Number(e.target.value) : null })}
                  placeholder="Latitude (manual pin)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  type="number"
                  step="any"
                  value={editingRest.lng ?? ''}
                  onChange={(e) => setEditingRest({ ...editingRest, lng: e.target.value ? Number(e.target.value) : null })}
                  placeholder="Longitude (manual pin)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  value={editingRest.logoUrl || ''}
                  onChange={(e) => setEditingRest({ ...editingRest, logoUrl: e.target.value })}
                  placeholder="Logo Image URL"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  value={editingRest.coverImageUrl || ''}
                  onChange={(e) => setEditingRest({ ...editingRest, coverImageUrl: e.target.value })}
                  placeholder="Cover Image URL"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs md:col-span-2"
                />
                <input
                  type="number"
                  value={editingRest.deliveryFeeRs ?? 20}
                  onChange={(e) => setEditingRest({ ...editingRest, deliveryFeeRs: Number(e.target.value) })}
                  placeholder="Delivery Fee (Rs.)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  type="number"
                  value={editingRest.commissionPercent ?? 15}
                  onChange={(e) => setEditingRest({ ...editingRest, commissionPercent: Number(e.target.value) })}
                  placeholder="Commission %"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  type="number"
                  value={editingRest.acceptanceTimeoutSeconds ?? 180}
                  onChange={(e) => setEditingRest({ ...editingRest, acceptanceTimeoutSeconds: Number(e.target.value) })}
                  placeholder="Accept Timeout (sec)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
              </div>
              <textarea
                value={editingRest.description || ''}
                onChange={(e) => setEditingRest({ ...editingRest, description: e.target.value })}
                placeholder="Restaurant description..."
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs h-16"
              />
              <div className="flex flex-wrap gap-4 text-xs font-semibold text-gray-700">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={editingRest.isOpen ?? true}
                    onChange={(e) => setEditingRest({ ...editingRest, isOpen: e.target.checked })}
                  />
                  Open Now
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={editingRest.isVisible ?? true}
                    onChange={(e) => setEditingRest({ ...editingRest, isVisible: e.target.checked })}
                  />
                  Visible in App
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(editingRest.isPopular)}
                    onChange={(e) => setEditingRest({ ...editingRest, isPopular: e.target.checked })}
                  />
                  Popular
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(editingRest.isRecommended)}
                    onChange={(e) => setEditingRest({ ...editingRest, isRecommended: e.target.checked })}
                  />
                  Recommended
                </label>
              </div>
              <div className="flex gap-2 justify-end">
                <button
                  onClick={() => openRestaurantEditor(null)}
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveRestaurant}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
                >
                  Save Restaurant &amp; Location
                </button>
              </div>
            </div>
          )}

          {pinRest && (
            <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="bg-white rounded-2xl max-w-2xl w-full p-5 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-black text-gray-900 flex items-center gap-1.5">
                      <MapPin size={15} className="text-orange-500" /> Pin Location — {pinRest.name}
                    </div>
                    <p className="text-[11px] text-gray-500">
                      Paste any Google Maps link (short or full), search area, use GPS, or click the map.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPinRest(null)}
                    className="px-2.5 py-1 rounded-lg bg-gray-100 text-xs font-bold text-gray-600"
                  >
                    Close ×
                  </button>
                </div>

                <ShopMapPicker
                  latitude={pinRest.lat}
                  longitude={pinRest.lng}
                  hasLocation={pinRest.hasLocation}
                  label={pinRest.name}
                  onChange={(lat, lng, resolvedAddr) =>
                    setPinRest((prev) =>
                      prev
                        ? {
                            ...prev,
                            lat,
                            lng,
                            hasLocation: true,
                            ...(resolvedAddr ? { address: resolvedAddr } : {}),
                          }
                        : prev
                    )
                  }
                />

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <input
                    value={pinRest.address}
                    onChange={(e) => setPinRest({ ...pinRest, address: e.target.value })}
                    placeholder="Street address / landmark"
                    className="px-3 py-2 rounded-xl border border-gray-200 text-xs md:col-span-2"
                  />
                  <div className="px-3 py-2 rounded-xl border border-gray-200 bg-gray-50 text-[11px] font-mono text-gray-700 flex items-center">
                    {pinRest.lat.toFixed(6)}, {pinRest.lng.toFixed(6)}
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPinRest(null)}
                    className="px-3.5 py-2 rounded-xl border border-gray-200 text-xs font-bold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={savingPin}
                    onClick={async () => {
                      setSavingPin(true);
                      try {
                        await updateDoc(doc(db, 'restaurants', pinRest.id), {
                          lat: pinRest.lat,
                          lng: pinRest.lng,
                          address: pinRest.address.trim(),
                          locationVerifiedByAdmin: true,
                          updatedAt: new Date().toISOString(),
                        });
                        showToast('ok', `Saved exact location for ${pinRest.name}.`);
                        setPinRest(null);
                      } catch (e: any) {
                        showToast('err', e?.message || 'Could not save location.');
                      } finally {
                        setSavingPin(false);
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black"
                  >
                    {savingPin ? 'Saving...' : 'Save Exact Location'}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 border-b border-gray-200 text-gray-500 uppercase text-[10px]">
                <tr>
                  <th className="p-3">Restaurant</th>
                  <th className="p-3">Hours / Address</th>
                  <th className="p-3">Menu</th>
                  <th className="p-3">Delivery / Comm</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredRestaurants.map((r) => {
                  const dishCount = Number(r.menuCount) || 0;
                  return (
                    <tr key={r.id} className="hover:bg-gray-50">
                      <td className="p-3">
                        <div className="flex items-center gap-2.5">
                          {r.logoUrl ? (
                            <img
                              src={r.logoUrl}
                              alt={r.name}
                              className="w-8 h-8 rounded-full object-cover border border-gray-200 shrink-0"
                            />
                          ) : null}
                          <div>
                            <div className="font-bold text-gray-900">{r.name}</div>
                            <div className="text-[11px] text-gray-500">
                              {(r.cuisines || []).join(', ') || 'Cuisine not set'}
                              {r.verifiedRating != null ? ` · ★ ${r.verifiedRating}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3 text-gray-600">
                        <div>{r.address || 'Address pending'}</div>
                        <div className="text-[10px] flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="text-gray-400">
                            {r.openingTime && r.closingTime ? `${r.openingTime} - ${r.closingTime}` : 'Hours unavailable'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setPinRest({
                                id: r.id,
                                name: r.name,
                                lat: Number(r.lat) || 27.4287,
                                lng: Number(r.lng) || 85.0331,
                                hasLocation: Boolean(r.lat && r.lng),
                                address: r.address || '',
                              })
                            }
                            className={`px-2 py-0.5 rounded font-bold cursor-pointer hover:opacity-80 ${
                              r.lat && r.lng
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-amber-100 text-amber-800 border border-amber-300'
                            }`}
                          >
                            {r.lat && r.lng
                              ? `Pin ${Number(r.lat).toFixed(4)}, ${Number(r.lng).toFixed(4)}`
                              : 'Set Pin'}
                          </button>
                          <span
                            className={`px-1.5 py-0.5 rounded font-bold ${
                              r.loginId
                                ? 'bg-sky-50 text-sky-700 font-mono'
                                : 'bg-gray-100 text-gray-500'
                            }`}
                          >
                            {r.loginId ? `ID: ${r.loginId}` : 'No Login'}
                          </span>
                        </div>
                      </td>
                      <td className="p-3 font-bold text-gray-800">{dishCount} dishes</td>
                      <td className="p-3 text-gray-600">
                        Rs. {r.deliveryFeeRs} · {r.commissionPercent}%
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.isActive && r.isOpen
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          {r.isActive ? (r.isOpen ? 'Open' : 'Closed') : 'Disabled'}
                        </span>
                      </td>
                      <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() => openRestaurantEditor(r)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[11px]"
                        >
                          Login &amp; Pin
                        </button>
                        <button
                          onClick={() => {
                            setSelectedRestId(r.id);
                            setSubTab('menus');
                          }}
                          className="px-2 py-1 rounded-lg bg-orange-50 text-orange-700 font-bold text-[11px]"
                        >
                          Menu
                        </button>
                        <button
                          onClick={() => openRestaurantEditor(r)}
                          className="p-1.5 rounded-lg bg-gray-100 text-gray-700"
                          title="Edit"
                        >
                          <Edit3 size={12} />
                        </button>
                        <button
                          onClick={async () => {
                            await updateDoc(doc(db, 'restaurants', r.id), {
                              isOpen: !r.isOpen,
                              updatedAt: new Date().toISOString(),
                            });
                            await rebuildFoodMeta();
                          }}
                          className="p-1.5 rounded-lg bg-gray-100 text-gray-700"
                          title="Toggle Open"
                        >
                          <Power size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filteredRestaurants.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-gray-400 font-medium">
                      No restaurants yet. Add a restaurant manually or use Data Import.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. RESTAURANT ORDERS */}
      {subTab === 'orders' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['all', 'All Orders'],
                ['pending_approval', `Pending Approval (${kpis.pendingApprovalCount})`],
                ['waiting', 'Waiting Restaurant (60s)'],
                ['active', 'Preparing / Active'],
                ['intervention', `Admin Action Needed (${kpis.interventionCount})`],
                ['done', 'Completed / Cancelled'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setOrderFilter(k)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  orderFilter === k
                    ? 'bg-gray-900 text-white border-gray-900'
                    : k === 'pending_approval' && kpis.pendingApprovalCount > 0
                      ? 'bg-amber-50 text-amber-800 border-amber-300'
                      : k === 'intervention' && kpis.interventionCount > 0
                        ? 'bg-red-50 text-red-700 border-red-300'
                        : 'bg-white text-gray-600 border-gray-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {filteredOrders.map((o) => {
              const isPendingAdmin = o.status === 'pending_confirmation';
              const needsAction = o.status === 'awaiting_admin_intervention' || o.requiresAdminIntervention;
              const deadlineMs = o.acceptanceDeadlineAt ? Date.parse(o.acceptanceDeadlineAt) : NaN;
              const secLeft =
                o.status === 'sent_to_restaurant' && Number.isFinite(deadlineMs)
                  ? Math.max(0, Math.ceil((deadlineMs - clockMs) / 1000))
                  : null;
              return (
                <div
                  key={o.id}
                  className={`bg-white p-4 rounded-2xl border shadow-sm space-y-3 ${
                    needsAction
                      ? 'border-red-300 bg-red-50/30'
                      : isPendingAdmin
                        ? 'border-amber-300 bg-amber-50/30'
                        : 'border-gray-200'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-black text-gray-900">{o.foodOrderNumber}</span>
                        <span className="text-xs font-bold text-orange-600">{o.restaurantName}</span>
                        {o.parentCheckoutId && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                            Combined Checkout
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-600 mt-0.5">
                        {o.customerName} ({o.customerPhone}) · {o.deliveryAddress?.fullAddress}
                      </div>
                    </div>
                    <div className="text-right">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          isPendingAdmin
                            ? 'bg-amber-100 text-amber-900'
                            : needsAction
                              ? 'bg-red-100 text-red-800'
                              : 'bg-gray-100 text-gray-800'
                        }`}
                      >
                        {isPendingAdmin ? 'Awaiting Admin Approval' : getFoodStatusLabel(o.status)}
                      </span>
                      {secLeft !== null && (
                        <div className={`text-[11px] font-black mt-1 ${secLeft <= 15 ? 'text-red-600' : 'text-orange-600'}`}>
                          {secLeft > 0 ? `${secLeft}s left for restaurant` : 'Escalating to Admin...'}
                        </div>
                      )}
                      <div className="text-xs font-black text-gray-900 mt-1">Rs. {o.bill?.grandTotal}</div>
                    </div>
                  </div>

                  {o.interventionReason && (
                    <div className="px-3 py-2 rounded-xl bg-red-100 text-red-800 text-xs font-bold">
                      Attention: {o.interventionReason}
                    </div>
                  )}

                  <div className="text-xs text-gray-700 space-y-1 bg-gray-50 p-3 rounded-xl">
                    {(o.items || []).map((it, idx) => (
                      <div key={idx} className="flex justify-between gap-2">
                        <div>
                          <span className="font-bold">{it.qty}x {it.name}</span>
                          {it.selectedVariants?.length > 0 && (
                            <span className="text-gray-500"> [{it.selectedVariants.map((v) => v.label).join(', ')}]</span>
                          )}
                          {it.selectedAddOns?.length > 0 && (
                            <span className="text-gray-500"> (+{it.selectedAddOns.map((a) => a.label).join(', ')})</span>
                          )}
                          {it.specialInstructions && (
                            <div className="text-[11px] text-amber-700 italic">Note: {it.specialInstructions}</div>
                          )}
                        </div>
                        <span className="font-bold">Rs. {it.lineTotal}</span>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-2 items-center">
                    {isPendingAdmin && (
                      <button
                        onClick={async () => {
                          try {
                            await adminApproveFoodOrderTx(o.id, 'admin', Number(defaultTimeoutSec) || 60);
                            showToast('ok', `Approved & sent ${o.foodOrderNumber} to ${o.restaurantName} (60s window).`);
                          } catch (e: any) {
                            showToast('err', e?.message || 'Could not approve food order.');
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black"
                      >
                        Approve &amp; Send to Restaurant (60s)
                      </button>
                    )}
                    {needsAction && (
                      <button
                        onClick={async () => {
                          try {
                            await adminRetrySameRestaurantTx(o.id, 'admin', 60);
                            showToast('ok', `Re-sent ${o.foodOrderNumber} to ${o.restaurantName} (60s window).`);
                          } catch (e: any) {
                            showToast('err', e?.message || 'Retry failed.');
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                      >
                        Retry Same Restaurant (60s)
                      </button>
                    )}
                    {o.status === 'accepted' && (
                      <button
                        onClick={() => updateFoodPrepStatusTx(o.id, 'preparing', 'admin', 'admin')}
                        className="px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-bold"
                      >
                        Mark Preparing
                      </button>
                    )}
                    {(o.status === 'accepted' || o.status === 'preparing') && (
                      <button
                        onClick={() => updateFoodPrepStatusTx(o.id, 'ready_for_pickup', 'admin', 'admin')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                      >
                        Mark Ready for Pickup
                      </button>
                    )}
                    {['ready_for_pickup', 'accepted', 'preparing'].includes(o.status) && !o.riderId && (
                      <>
                        <button
                          onClick={async () => {
                            try {
                              const res = await autoAssignNearestRiderToFoodOrderTx(o.id, 'admin');
                              showToast('ok', `Auto-assigned ${res.riderName} (${res.distanceKm} km, Rs. ${res.earning}) to ${o.foodOrderNumber}.`);
                            } catch (e: any) {
                              showToast('err', e?.message || 'No online rider available.');
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold"
                        >
                          Auto-Assign Nearest Rider
                        </button>
                        <select
                          defaultValue=""
                          onChange={async (e) => {
                            const rId = e.target.value;
                            if (!rId) return;
                            const r = riders.find((x) => x.id === rId);
                            if (!r) return;
                            try {
                              await adminAssignRiderToFoodOrderTx(o.id, r.id, r.name, r.phone, 0, 'admin');
                              showToast('ok', `Assigned ${r.name} to ${o.foodOrderNumber}.`);
                            } catch (err: any) {
                              showToast('err', err?.message || 'Could not assign rider.');
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-gray-300 text-xs font-bold bg-white"
                        >
                          <option value="">Manual Assign Rider...</option>
                          {riders.filter((r) => r.isActive).map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name} ({r.status}{r.currentOrderId ? ' · busy' : ''})
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                    {o.riderName && (
                      <span className="text-xs font-bold text-emerald-700 flex items-center gap-1">
                        <Bike size={13} /> {o.riderName} · Pickup OTP: {o.pickupOtp}
                      </span>
                    )}
                    {!['delivered', 'cancelled', 'refunded'].includes(o.status) && (
                      <button
                        onClick={async () => {
                          await adminCancelFoodOrderTx(o.id, 'admin', 'Cancelled by admin from Food Management', false);
                          showToast('ok', `Cancelled ${o.foodOrderNumber}.`);
                        }}
                        className="ml-auto px-3 py-1.5 rounded-lg bg-red-50 text-red-700 border border-red-200 text-xs font-bold"
                      >
                        Cancel Order
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredOrders.length === 0 && (
              <div className="bg-white p-10 rounded-2xl border border-gray-200 text-center text-xs text-gray-400">
                No food orders in this filter.
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. MENUS */}
      {subTab === 'menus' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 items-center">
            <select
              value={selectedRestId}
              onChange={(e) => setSelectedRestId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold"
            >
              <option value="">All Restaurants</option>
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
            <input
              value={menuSearch}
              onChange={(e) => setMenuSearch(e.target.value)}
              placeholder="Search dishes..."
              className="px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs flex-1 min-w-[180px] max-w-xs"
            />
            <button
              onClick={() =>
                setEditingItem({
                  restaurantId: selectedRestId || restaurants[0]?.id || '',
                  categoryName: 'Main Course',
                  name: '',
                  description: '',
                  price: 0,
                  isAvailable: true,
                  isVeg: null,
                  variants: [],
                  addOns: [],
                })
              }
              className="px-3.5 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Plus size={14} /> Add Food Item
            </button>
          </div>

          {editingItem && (
            <div className="bg-white p-4 rounded-2xl border border-orange-200 space-y-3">
              <div className="text-sm font-black">{editingItem.id ? 'Edit Dish' : 'Add Food Item'}</div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <select
                  value={editingItem.restaurantId || selectedRestId}
                  onChange={(e) => setEditingItem({ ...editingItem, restaurantId: e.target.value })}
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                >
                  {restaurants.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
                <input
                  value={editingItem.name || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
                  placeholder="Dish name *"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  value={editingItem.categoryName || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, categoryName: e.target.value })}
                  placeholder="Category (e.g. MoMo, Pizza)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  type="number"
                  value={editingItem.price ?? 0}
                  onChange={(e) => setEditingItem({ ...editingItem, price: Number(e.target.value) })}
                  placeholder="Price (NPR)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  value={editingItem.imageUrl || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, imageUrl: e.target.value })}
                  placeholder="Food Image URL"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
                <input
                  value={editingItem.availabilityNote || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, availabilityNote: e.target.value })}
                  placeholder="Availability note (e.g. Saturday Only)"
                  className="px-3 py-2 rounded-xl border border-gray-200 text-xs"
                />
              </div>
              <textarea
                value={editingItem.description || ''}
                onChange={(e) => setEditingItem({ ...editingItem, description: e.target.value })}
                placeholder="Description"
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs h-14"
              />
              <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={editingItem.isAvailable ?? true}
                    onChange={(e) => setEditingItem({ ...editingItem, isAvailable: e.target.checked })}
                  />
                  Available
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(editingItem.isBestSeller)}
                    onChange={(e) => setEditingItem({ ...editingItem, isBestSeller: e.target.checked })}
                  />
                  Best Seller
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(editingItem.isPopular)}
                    onChange={(e) => setEditingItem({ ...editingItem, isPopular: e.target.checked })}
                  />
                  Popular
                </label>
                <label className="flex items-center gap-1.5">
                  <span className="text-gray-600">Dietary:</span>
                  <select
                    value={editingItem.isVeg === true ? 'veg' : editingItem.isVeg === false ? 'nonveg' : 'unknown'}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        isVeg: e.target.value === 'veg' ? true : e.target.value === 'nonveg' ? false : null,
                      })
                    }
                    className="px-2 py-1 border border-gray-200 rounded-lg text-xs font-bold bg-white"
                  >
                    <option value="unknown">Unknown</option>
                    <option value="veg">Veg</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </label>
              </div>
              <div className="flex justify-end gap-2">
                <button onClick={() => setEditingItem(null)} className="px-3 py-1.5 border rounded-xl text-xs font-bold">
                  Cancel
                </button>
                <button onClick={handleSaveFoodItem} className="px-4 py-1.5 bg-emerald-600 text-white rounded-xl text-xs font-bold">
                  Save Dish
                </button>
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 border-b text-[10px] uppercase text-gray-500">
                <tr>
                  <th className="p-3">Dish</th>
                  <th className="p-3">Restaurant</th>
                  <th className="p-3">Category</th>
                  <th className="p-3">Price</th>
                  <th className="p-3">Available</th>
                  <th className="p-3 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredMenuItems.slice(0, menuLimit).map((it) => (
                  <tr key={it.id} className="hover:bg-gray-50">
                    <td className="p-3 font-bold text-gray-900">
                      <span
                        className={`inline-block w-2 h-2 rounded-full mr-1.5 ${
                          it.isVeg === true ? 'bg-green-600' : it.isVeg === false ? 'bg-red-600' : 'bg-gray-300'
                        }`}
                        title={it.isVeg === true ? 'Veg' : it.isVeg === false ? 'Non-Veg' : 'Unknown'}
                      />
                      {it.name}
                    </td>
                    <td className="p-3 text-gray-600">{it.restaurantName || it.restaurantId}</td>
                    <td className="p-3 text-gray-500">{it.categoryName}</td>
                    <td className="p-3 font-bold">Rs. {it.price}</td>
                    <td className="p-3">
                      <button
                        onClick={async () => {
                          await updateDoc(doc(db, 'foodItems', it.id), {
                            isAvailable: !it.isAvailable,
                            updatedAt: new Date().toISOString(),
                          });
                          itemsCacheRef.current.delete(it.restaurantId);
                          setItems((prev) =>
                            prev.map((x) => (x.id === it.id ? { ...x, isAvailable: !it.isAvailable } : x))
                          );
                          await rebuildFoodMeta(it.restaurantId);
                          showToast('ok', `${it.name} marked ${!it.isAvailable ? 'Available' : 'Unavailable'} & synced.`);
                        }}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          it.isAvailable ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'
                        }`}
                      >
                        {it.isAvailable ? 'Available' : 'Unavailable'}
                      </button>
                    </td>
                    <td className="p-3 text-right space-x-1 whitespace-nowrap">
                      <button onClick={() => setEditingItem(it)} className="p-1.5 rounded-lg bg-gray-100" title="Edit item">
                        <Edit3 size={12} />
                      </button>
                      <button
                        onClick={async () => {
                          if (!window.confirm(`Remove "${it.name}" from menu?`)) return;
                          await deleteDoc(doc(db, 'foodItems', it.id));
                          itemsCacheRef.current.delete(it.restaurantId);
                          setItems((prev) => prev.filter((x) => x.id !== it.id));
                          await rebuildFoodMeta(it.restaurantId);
                          showToast('ok', `Deleted ${it.name} and updated live Food cache.`);
                        }}
                        className="p-1.5 rounded-lg bg-red-50 text-red-600"
                        title="Delete item"
                      >
                        <XCircle size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredMenuItems.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-gray-400">
                      {loadingMenu
                        ? 'Loading restaurant menu...'
                        : 'No dishes yet. Add items or import the Excel catalogue JSON.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {filteredMenuItems.length > menuLimit && (
              <div className="p-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-600">
                <span>
                  Showing {menuLimit} of {filteredMenuItems.length} dishes
                </span>
                <button
                  onClick={() => setMenuLimit(filteredMenuItems.length)}
                  className="px-3 py-1.5 rounded-lg bg-gray-900 text-white font-bold"
                >
                  Show all {filteredMenuItems.length}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5. CATEGORIES */}
      {subTab === 'categories' && (
        <div className="bg-white p-5 rounded-2xl border border-gray-200 space-y-4">
          <div className="flex flex-wrap gap-2">
            <input
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="Category name (e.g. MoMo, Biryani, Pizza)"
              className="px-3 py-2 rounded-xl border border-gray-200 text-xs flex-1 min-w-[200px]"
            />
            <select
              value={newCatRestId}
              onChange={(e) => setNewCatRestId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-gray-200 text-xs font-bold"
            >
              <option value="GLOBAL">Global Discovery Chip</option>
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
            <button
              onClick={async () => {
                if (!newCatName.trim()) return;
                const id = `fcat_${newCatRestId}_${newCatName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
                await setDoc(doc(db, 'foodCategories', id), {
                  id,
                  restaurantId: newCatRestId,
                  name: newCatName.trim(),
                  displayOrder: categories.length + 1,
                  isActive: true,
                  createdAt: new Date().toISOString(),
                });
                setNewCatName('');
                await rebuildFoodMeta();
                showToast('ok', 'Added food category.');
              }}
              className="px-4 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold"
            >
              Add Category
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {categories.map((c) => (
              <div key={c.id} className="p-3 rounded-xl border border-gray-200 flex items-center justify-between text-xs">
                <div>
                  <div className="font-bold text-gray-900">{c.name}</div>
                  <div className="text-[10px] text-gray-400">{c.restaurantId}</div>
                </div>
                <button
                  onClick={async () => {
                    await deleteDoc(doc(db, 'foodCategories', c.id));
                    await rebuildFoodMeta();
                  }}
                  className="text-red-500 font-bold"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. OFFERS */}
      {subTab === 'offers' && (
        <div className="bg-white p-5 rounded-2xl border border-gray-200 space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
            <input value={newOfferTitle} onChange={(e) => setNewOfferTitle(e.target.value)} placeholder="Offer title" className="px-3 py-2 border rounded-xl text-xs" />
            <input value={newOfferCode} onChange={(e) => setNewOfferCode(e.target.value)} placeholder="CODE" className="px-3 py-2 border rounded-xl text-xs uppercase" />
            <input type="number" value={newOfferValue} onChange={(e) => setNewOfferValue(e.target.value)} placeholder="Flat Rs off" className="px-3 py-2 border rounded-xl text-xs" />
            <input type="number" value={newOfferMin} onChange={(e) => setNewOfferMin(e.target.value)} placeholder="Min order Rs" className="px-3 py-2 border rounded-xl text-xs" />
            <button
              onClick={async () => {
                if (!newOfferTitle.trim() || !newOfferCode.trim()) return;
                const id = `foffer_${newOfferCode.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
                await setDoc(doc(db, 'foodOffers', id), {
                  id,
                  title: newOfferTitle.trim(),
                  subtitle: `Min order Rs. ${Number(newOfferMin) || 0}`,
                  code: newOfferCode.trim().toUpperCase(),
                  restaurantId: 'ALL',
                  discountType: 'FLAT',
                  discountValue: Number(newOfferValue) || 0,
                  minOrderRs: Number(newOfferMin) || 0,
                  isActive: true,
                  createdAt: new Date().toISOString(),
                } satisfies FoodOffer);
                setNewOfferTitle('');
                setNewOfferCode('');
                await rebuildFoodMeta();
                showToast('ok', 'Offer published.');
              }}
              className="px-3 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold"
            >
              Add Offer
            </button>
          </div>
          <div className="space-y-2">
            {offers.map((of) => (
              <div key={of.id} className="p-3 rounded-xl border flex justify-between items-center text-xs">
                <div>
                  <span className="font-black text-orange-600">{of.code}</span> · <span className="font-bold">{of.title}</span> ({of.subtitle})
                </div>
                <button
                  onClick={async () => {
                    await deleteDoc(doc(db, 'foodOffers', of.id));
                    await rebuildFoodMeta();
                  }}
                  className="text-red-600 font-bold"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 7. FINANCE */}
      {subTab === 'finance' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 bg-white p-4 rounded-2xl border border-gray-200">
            <input
              type="date"
              value={financeDate}
              onChange={(e) => setFinanceDate(e.target.value)}
              className="px-3 py-2 border rounded-xl text-xs font-bold"
            />
            {financeDate && (
              <button onClick={() => setFinanceDate('')} className="text-xs font-bold text-gray-500 underline">
                Clear date
              </button>
            )}
            <div className="ml-auto flex gap-4 text-xs font-bold">
              <span>Pending Payable: <strong className="text-orange-600">Rs. {kpis.pendingPayable}</strong></span>
              <span>Gozi Commission: <strong className="text-emerald-700">Rs. {kpis.totalCommission}</strong></span>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 border-b text-[10px] uppercase text-gray-500">
                <tr>
                  <th className="p-3">Restaurant</th>
                  <th className="p-3">Completed</th>
                  <th className="p-3">Gross Sales</th>
                  <th className="p-3">Pending Payout</th>
                  <th className="p-3">Paid Out</th>
                  <th className="p-3 text-right">Settle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {restaurants.map((r) => (
                  <tr key={r.id}>
                    <td className="p-3 font-bold">{r.name}</td>
                    <td className="p-3">{r.completedOrders || 0}</td>
                    <td className="p-3">Rs. {r.grossSales || 0}</td>
                    <td className="p-3 font-black text-orange-600">Rs. {r.pendingPayout || 0}</td>
                    <td className="p-3 text-emerald-700">Rs. {r.totalPaidOut || 0}</td>
                    <td className="p-3 text-right">
                      <button
                        onClick={() => {
                          setSettleRest(r);
                          setSettleAmt(String(r.pendingPayout || ''));
                        }}
                        className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                      >
                        Settle
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {settleRest && (
            <div className="bg-emerald-50 p-4 rounded-2xl border border-emerald-200 flex flex-wrap items-center gap-2">
              <span className="text-xs font-black text-emerald-900">Settle {settleRest.name}:</span>
              <input type="number" value={settleAmt} onChange={(e) => setSettleAmt(e.target.value)} placeholder="Amount Rs" className="px-3 py-1.5 border rounded-lg text-xs w-28" />
              <input value={settleNote} onChange={(e) => setSettleNote(e.target.value)} placeholder="Reference / Note" className="px-3 py-1.5 border rounded-lg text-xs flex-1 min-w-[160px]" />
              <button
                onClick={async () => {
                  try {
                    await settleRestaurantPayoutTx(settleRest.id, Number(settleAmt), settleNote, 'admin');
                    setSettleRest(null);
                    setSettleNote('');
                    showToast('ok', 'Settlement recorded in immutable restaurantLedger.');
                  } catch (e: any) {
                    showToast('err', e?.message || 'Settlement failed.');
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
              >
                Confirm Payout
              </button>
              <button onClick={() => setSettleRest(null)} className="px-2 py-1.5 text-xs font-bold">Cancel</button>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-gray-200 p-4">
            <div className="text-xs font-black text-gray-800 mb-2">Ledger Entries ({filteredLedger.length})</div>
            <div className="space-y-1 text-xs max-h-60 overflow-y-auto">
              {filteredLedger.map((l) => (
                <div key={l.id} className="flex justify-between py-1.5 border-b border-gray-100">
                  <span>{l.deliveredDate} · <strong>{l.type}</strong> {l.foodOrderNumber || l.note || ''}</span>
                  <span className="font-bold">Gross Rs. {l.grossSales} · Comm Rs. {l.commissionDeducted} · Net Rs. {l.netEarnings}</span>
                </div>
              ))}
              {filteredLedger.length === 0 && <div className="text-gray-400">No ledger entries for selected filter.</div>}
            </div>
          </div>
        </div>
      )}

      {/* 8. DATA IMPORT */}
      {subTab === 'import' && (
        <div className="bg-white p-5 rounded-2xl border border-gray-200 space-y-4">
          <div>
            <div className="text-sm font-black text-gray-900">Bulk Catalogue Import (with Preview & Duplicate Guard)</div>
            <p className="text-xs text-gray-500 mt-0.5">
              Paste normalized JSON exported from <code>Gozi_Food_Delivery_Master_Catalogue.xlsx</code> (Import Structure sheet). Existing restaurants and duplicate dishes are never overwritten.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input
              value={importFileName}
              onChange={(e) => setImportFileName(e.target.value)}
              className="px-3 py-2 border rounded-xl text-xs w-full max-w-sm"
              placeholder="Source filename"
            />
            <label className="px-3 py-2 rounded-xl border border-gray-300 bg-gray-50 hover:bg-gray-100 text-xs font-bold cursor-pointer">
              Load .json File
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setImportFileName(f.name);
                  const reader = new FileReader();
                  reader.onload = () => setImportText(String(reader.result || ''));
                  reader.readAsText(f);
                }}
              />
            </label>
          </div>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder='{"restaurants": [...], "categories": [...], "items": [...]}'
            className="w-full h-40 p-3 border rounded-xl font-mono text-[11px]"
          />
          <div className="flex gap-2">
            <button onClick={handleParseImportPreview} className="px-4 py-2 rounded-xl bg-gray-900 text-white text-xs font-bold">
              Preview Import
            </button>
            {importPreview && (
              <button onClick={handlePublishImport} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold">
                Publish {importPreview.restaurants.length} Restaurants / {importPreview.items.length} Items
              </button>
            )}
          </div>
          {importJobs.length > 0 && (
            <div className="pt-3 border-t space-y-1 text-xs">
              <div className="font-bold text-gray-700">Recent Import Jobs</div>
              {importJobs.map((j) => (
                <div key={j.id} className="flex justify-between text-gray-600">
                  <span>{j.fileName} — {j.restaurantCount} rests, {j.itemCount} items ({j.duplicatesSkipped} skipped)</span>
                  <span className="font-bold text-emerald-700">{j.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 9. SETTINGS */}
      {subTab === 'settings' && (
        <div className="bg-white p-5 rounded-2xl border border-gray-200 space-y-4 max-w-lg">
          <div className="text-sm font-black text-gray-900">Food Delivery Defaults</div>
          <label className="block text-xs font-bold text-gray-700">
            Default Restaurant Acceptance Timeout (seconds)
            <input type="number" value={defaultTimeoutSec} onChange={(e) => setDefaultTimeoutSec(e.target.value)} className="mt-1 w-full px-3 py-2 border rounded-xl" />
          </label>
          <label className="block text-xs font-bold text-gray-700">
            Default Restaurant Commission (%)
            <input type="number" value={defaultCommissionPct} onChange={(e) => setDefaultCommissionPct(e.target.value)} className="mt-1 w-full px-3 py-2 border rounded-xl" />
          </label>
          <p className="text-[11px] text-gray-500">
            Policy enforced globally: Food orders NEVER auto-substitute to another restaurant. Rejections and timeouts always route to the Admin Intervention queue.
          </p>
        </div>
      )}
    </div>
  );
};
