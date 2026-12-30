'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Package,
  Phone,
  MapPin,
  Clock,
  CheckCircle,
  Bike,
  ChevronDown,
  ExternalLink,
  Search,
  Volume2,
  VolumeX,
  AlertTriangle,
  User,
  Store,
  RefreshCw,
  ArrowRightLeft,
  ShieldAlert,
  Info,
  SlidersHorizontal,
  ArrowUpRight,
} from 'lucide-react';
import {
  collection,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  doc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { cachedFetch } from '@/lib/cacheLayer';
import { recordRead, trackedQuery } from '@/lib/perfMonitor';
import { Order, OrderStatus, Rider, Shop, SubOrder, Category } from '@/types';
import { useAdminAuth } from '@/lib/AdminAuthContext';
import { useGlobalLoading } from '@/lib/loadingBar';
import { evaluateShopAvailability, stripUndefinedDeep } from '@/lib/orderStateMachine';
import {
  assignRiderTx,
  markOrderDeliveredTx,
  cancelOrderTx,
} from '@/services/orderTransactionService';
import {
  adminConfirmShopByPhoneTx,
  adminManualAssignWholeOrderToShopTx,
  adminReassignSubOrderToShopTx,
  approveOrderAndDiscoverShopsTx,
  assignRiderToClusterOrderTx,
  escalateOrderToManualFallbackTx,
  markOrderFailedTx,
  markSubOrderDeliveredTx,
  processPendingSubOrderTimeoutsAndClosures,
  rejectOrderByAdminTx,
  riderPickupSubOrderTx,
} from '@/services/orderRoutingService';
import { sweepExpiredRiderAssignments } from '@/services/riderOpsService';
import { calculateDistanceKm, toSafeNumber } from '@/lib/numberUtils';
import {
  playFiveSecondBuzzAlert,
  unlockAudio,
  setAudioMuted,
} from '@/lib/soundAlert';

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

const STATUS_CONFIG: Record<
  string,
  { label: string; color: string; bg: string; border: string }
> = {
  pending: {
    label: 'Pending / Waiting Shop',
    color: 'text-amber-700',
    bg: 'bg-amber-50',
    border: 'border-amber-300',
  },
  placed: {
    label: 'Order Placed',
    color: 'text-amber-700',
    bg: 'bg-amber-50',
    border: 'border-amber-300',
  },
  finding_shops: {
    label: 'Finding Shops',
    color: 'text-amber-700',
    bg: 'bg-amber-50',
    border: 'border-amber-300',
  },
  pending_acceptance: {
    label: 'Pending Acceptance',
    color: 'text-amber-800',
    bg: 'bg-amber-50',
    border: 'border-amber-300',
  },
  shop_accepted: {
    label: 'Shop Accepted',
    color: 'text-sky-700',
    bg: 'bg-sky-50',
    border: 'border-sky-300',
  },
  preparing: {
    label: 'Preparing',
    color: 'text-indigo-700',
    bg: 'bg-indigo-50',
    border: 'border-indigo-300',
  },
  packing: {
    label: 'Packing',
    color: 'text-indigo-700',
    bg: 'bg-indigo-50',
    border: 'border-indigo-300',
  },
  packed: {
    label: 'Packed',
    color: 'text-blue-700',
    bg: 'bg-blue-50',
    border: 'border-blue-300',
  },
  queued_for_rider: {
    label: 'Waiting for Rider',
    color: 'text-orange-700',
    bg: 'bg-orange-50',
    border: 'border-orange-300',
  },
  waiting_for_rider: {
    label: 'Waiting for Rider',
    color: 'text-orange-700',
    bg: 'bg-orange-50',
    border: 'border-orange-300',
  },
  needs_admin_intervention: {
    label: 'Needs Intervention',
    color: 'text-red-800',
    bg: 'bg-red-50',
    border: 'border-red-300',
  },
  ready_to_deliver: {
    label: 'Packed / Ready for Rider',
    color: 'text-blue-700',
    bg: 'bg-blue-50',
    border: 'border-blue-300',
  },
  rider_assigned: {
    label: 'Rider Assigned',
    color: 'text-purple-700',
    bg: 'bg-purple-50',
    border: 'border-purple-300',
  },
  handover: {
    label: 'Rider Assigned / Handover',
    color: 'text-purple-700',
    bg: 'bg-purple-50',
    border: 'border-purple-300',
  },
  picked_up: {
    label: 'Picked Up',
    color: 'text-teal-700',
    bg: 'bg-teal-50',
    border: 'border-teal-300',
  },
  on_the_way: {
    label: 'On The Way',
    color: 'text-indigo-700',
    bg: 'bg-indigo-50',
    border: 'border-indigo-300',
  },
  reached: {
    label: 'Reached Doorstep',
    color: 'text-teal-700',
    bg: 'bg-teal-50',
    border: 'border-teal-300',
  },
  delivered: {
    label: 'Delivered',
    color: 'text-emerald-700',
    bg: 'bg-emerald-50',
    border: 'border-emerald-300',
  },
  cancelled: {
    label: 'Cancelled',
    color: 'text-red-700',
    bg: 'bg-red-50',
    border: 'border-red-300',
  },
  rejected: {
    label: 'Rejected',
    color: 'text-red-700',
    bg: 'bg-red-50',
    border: 'border-red-300',
  },
  failed: {
    label: 'Failed',
    color: 'text-red-800',
    bg: 'bg-red-50',
    border: 'border-red-300',
  },
};

type LiveTabKey =
  | 'all'
  | 'with_shops'
  | 'with_rider'
  | 'intervention'
  | 'delivered'
  | 'cancelled';

interface LiveOrdersModuleProps {
  riders: Rider[];
  onActiveCountChange: (count: number) => void;
  onOpenShop?: (shopId: string) => void;
}

export const LiveOrdersModule: React.FC<LiveOrdersModuleProps> = ({
  riders,
  onActiveCountChange,
  onOpenShop,
}) => {
  const { adminStatus } = useAdminAuth();
  const { withLoading } = useGlobalLoading();
  const actorEmail = adminStatus?.email || 'admin';

  const [activeTab, setActiveTab] = useState<LiveTabKey>('all');
  const [orders, setOrders] = useState<Order[]>([]);
  const [subOrdersByParent, setSubOrdersByParent] = useState<Record<string, SubOrder[]>>({});
  const [todayDelivered, setTodayDelivered] = useState<Order[]>([]);
  const [todayCancelled, setTodayCancelled] = useState<Order[]>([]);
  const [shops, setShops] = useState<Shop[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [showLogicPanel, setShowLogicPanel] = useState(false);
  const [shopFilter, setShopFilter] = useState('all');
  const [riderFilter, setRiderFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'collected'>('all');
  const [dateFilter, setDateFilter] = useState('');
  const [fallbackFilter, setFallbackFilter] = useState<'all' | 'shop' | 'rider'>('all');

  // Modals & Actions
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [assigningRiderOrder, setAssigningRiderOrder] = useState<Order | null>(null);
  const [cancelModalOrder, setCancelModalOrder] = useState<Order | null>(null);
  const [cancelReasonText, setCancelReasonText] = useState('');
  const [failModalOrder, setFailModalOrder] = useState<Order | null>(null);
  const [failReasonText, setFailReasonText] = useState('');
  const [reassignSubOrder, setReassignSubOrder] = useState<SubOrder | null>(null);
  const [reassignTargetShopId, setReassignTargetShopId] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [reassignManualOverride, setReassignManualOverride] = useState(false);

  const [manualShopOrder, setManualShopOrder] = useState<Order | null>(null);
  const [manualShopTargetId, setManualShopTargetId] = useState('');
  const [manualShopReason, setManualShopReason] = useState('Last-choice manual shop fallback');

  const [isProcessing, setIsProcessing] = useState(false);
  const [sweepNotice, setSweepNotice] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const initialLoadRef = useRef(true);
  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  // 1. Live non-terminal orders listener
  useEffect(() => {
    const TERMINAL_STATUSES = new Set(['delivered', 'cancelled', 'failed', 'rejected']);
    const q = query(
      collection(db, 'orders'),
      orderBy('createdAt', 'desc'),
      limit(80)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        recordRead('liveOrders:orders', snapshot.size);
        const liveOrders: Order[] = [];
        let hasNewPendingOrder = false;

        snapshot.docs.forEach((docSnap) => {
          const data = { id: docSnap.id, ...docSnap.data() } as Order;
          const normStatus = String(data.status || '').toLowerCase();
          if (TERMINAL_STATUSES.has(normStatus)) return;
          liveOrders.push(data);

          if (
            !initialLoadRef.current &&
            (data.status === 'pending_admin_approval' ||
              data.status === 'pending' ||
              data.status === 'pending_acceptance') &&
            !seenOrderIdsRef.current.has(data.id)
          ) {
            hasNewPendingOrder = true;
          }
          seenOrderIdsRef.current.add(data.id);
        });

        if (hasNewPendingOrder && soundEnabledRef.current) {
          playFiveSecondBuzzAlert();
        }

        const priority: Record<string, number> = {
          pending_admin_approval: 0,
          needs_admin_intervention: 1,
          exception: 1,
          queued_for_rider: 2,
          waiting_for_rider: 2,
          awaiting_rider_assignment: 2,
          pending: 3,
          pending_acceptance: 3,
          awaiting_shop_confirmation: 3,
          approved: 3,
          finding_shops: 3,
          placed: 3,
          shop_accepted: 4,
          shop_confirmed: 4,
          preparing: 5,
          packing: 5,
          ready_to_deliver: 6,
          packed: 6,
          handover: 7,
          rider_assigned: 7,
          pickup_in_progress: 7,
          picked_up: 8,
          on_the_way: 9,
          out_for_delivery: 9,
          reached: 10,
        };
        liveOrders.sort((a, b) => {
          const pA = priority[a.status] ?? 99;
          const pB = priority[b.status] ?? 99;
          if (pA !== pB) return pA - pB;
          return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
        });

        setOrders(liveOrders);
        onActiveCountChange(liveOrders.length);
        initialLoadRef.current = false;
      },
      (error) => {
        console.error('Live orders snapshot error:', error);
      }
    );

    return () => unsubscribe();
  }, [onActiveCountChange]);

  // 1b. Bounded subOrders + shops live listeners; categories cached (L1+L2 10 min!)
  useEffect(() => {
    const unsubSubs = onSnapshot(
      query(collection(db, 'subOrders'), orderBy('createdAt', 'desc'), limit(120)),
      (snap) => {
        recordRead('liveOrders:subOrders', snap.size);
        const grouped: Record<string, SubOrder[]> = {};
        snap.docs.forEach((d) => {
          const sub = { id: d.id, ...(d.data() as Omit<SubOrder, 'id'>) } as SubOrder;
          if (!grouped[sub.parentOrderId]) grouped[sub.parentOrderId] = [];
          grouped[sub.parentOrderId].push(sub);
        });
        Object.values(grouped).forEach((arr) =>
          arr.sort((a, b) => (a.stopOrder || 0) - (b.stopOrder || 0))
        );
        setSubOrdersByParent(grouped);
      }
    );

    const unsubShops = onSnapshot(collection(db, 'shops'), (snap) => {
      recordRead('liveOrders:shops', snap.size);
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Shop, 'id'>),
      })) as Shop[];
      list.sort((a, b) => a.name.localeCompare(b.name));
      setShops(list);
    });

    let active = true;
    void cachedFetch(
      'admin_categories',
      async () => {
        const snap = await trackedQuery(
          'liveOrders:categories',
          () => getDocs(collection(db, 'categories')),
          (s) => s.size
        );
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Category, 'id'>),
        })) as Category[];
        list.sort((a, b) => a.name.localeCompare(b.name));
        return list;
      },
      { ttlMs: 10 * 60 * 1000, persist: true, staleWhileRevalidate: true }
    )
      .then((list) => {
        if (active) setCategories(list);
      })
      .catch(() => {});

    return () => {
      active = false;
      unsubSubs();
      unsubShops();
    };
  }, []);

  // 2. Today's Delivered & Recent Cancelled/Failed Orders (bounded!)
  useEffect(() => {
    const todayStr = todayKey();
    const qDel = query(
      collection(db, 'orders'),
      where('status', '==', 'delivered'),
      where('deliveredDate', '==', todayStr),
      limit(60)
    );
    const unsubDel = onSnapshot(qDel, (snapshot) => {
      recordRead('liveOrders:todayDelivered', snapshot.size);
      const deliveredList = snapshot.docs.map(
        (docSnap) => ({ id: docSnap.id, ...docSnap.data() } as Order)
      );
      deliveredList.sort(
        (a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
      );
      setTodayDelivered(deliveredList);
    });

    const qCan = query(
      collection(db, 'orders'),
      where('status', 'in', ['cancelled', 'failed', 'rejected']),
      limit(60)
    );
    const unsubCan = onSnapshot(qCan, (snapshot) => {
      recordRead('liveOrders:todayCancelled', snapshot.size);
      const list = snapshot.docs
        .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() } as Order))
        .filter((o) => (o.updatedAt || o.createdAt || '').startsWith(todayStr));
      list.sort(
        (a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
      );
      setTodayCancelled(list);
    });

    return () => {
      unsubDel();
      unsubCan();
    };
  }, []);

  // Zero-idle-read 1-minute cascade sweep for Partner Shops & Riders every 10s
  // Only hits Firestore when an order/sub-order actually needs timeout evaluation!
  const ordersRefForSweep = useRef<Order[]>([]);
  const subOrdersRefForSweep = useRef<Record<string, SubOrder[]>>({});
  useEffect(() => {
    ordersRefForSweep.current = orders;
  }, [orders]);
  useEffect(() => {
    subOrdersRefForSweep.current = subOrdersByParent;
  }, [subOrdersByParent]);

  useEffect(() => {
    let lastShopAvailabilitySweepMs = 0;
    const runSweep = () => {
      const nowMs = Date.now();
      const allSubs = Object.values(subOrdersRefForSweep.current).flat();
      const pendingSubs = allSubs.filter((s) => s.status === 'PENDING_ACCEPTANCE');
      const hasExpiredSub = pendingSubs.some(
        (s) => s.acceptanceDeadlineAt && Date.parse(s.acceptanceDeadlineAt) <= nowMs
      );
      const needsShopAvailabilityCheck =
        pendingSubs.length > 0 && nowMs - lastShopAvailabilitySweepMs >= 60_000;

      const tasks: Array<Promise<unknown>> = [];
      if (hasExpiredSub || needsShopAvailabilityCheck) {
        lastShopAvailabilitySweepMs = nowMs;
        tasks.push(processPendingSubOrderTimeoutsAndClosures(actorEmail));
      }

      const hasRiderWaitingOrder = ordersRefForSweep.current.some((o) =>
        ['rider_assigned', 'handover', 'queued_for_rider', 'waiting_for_rider'].includes(
          String(o.status || '').toLowerCase()
        )
      );
      if (hasRiderWaitingOrder) {
        tasks.push(sweepExpiredRiderAssignments());
      }

      if (tasks.length > 0) {
        void Promise.allSettled(tasks);
      }
    };
    const timer = setInterval(runSweep, 10000);
    return () => clearInterval(timer);
  }, [actorEmail]);

  const handleRunTimeoutSweep = async () => {
    setIsProcessing(true);
    try {
      const [shopCount, riderCount] = await withLoading(() =>
        Promise.all([
          processPendingSubOrderTimeoutsAndClosures(actorEmail),
          sweepExpiredRiderAssignments(),
        ])
      );
      const total = shopCount + riderCount;
      setSweepNotice(
        total > 0
          ? `Processed ${shopCount} shop timeout(s) and ${riderCount} rider timeout(s).`
          : 'All pending shop & rider assignments are active and within 1-minute timeout.'
      );
      setTimeout(() => setSweepNotice(null), 4000);
    } finally {
      setIsProcessing(false);
    }
  };

  // Live selected order object (always synced with snapshot updates!)
  const selectedOrder = useMemo(() => {
    if (!selectedOrderId) return null;
    return (
      orders.find((o) => o.id === selectedOrderId) ||
      todayDelivered.find((o) => o.id === selectedOrderId) ||
      todayCancelled.find((o) => o.id === selectedOrderId) ||
      null
    );
  }, [selectedOrderId, orders, todayDelivered, todayCancelled]);

  const getFallbackCategory = (o: Order): 'SHOP_FALLBACK' | 'RIDER_FALLBACK' | null => {
    if (o.fallbackCategory === 'RIDER_FALLBACK') return 'RIDER_FALLBACK';
    if (o.fallbackCategory === 'SHOP_FALLBACK') return 'SHOP_FALLBACK';
    if (
      (o.status === 'waiting_for_rider' || o.status === 'queued_for_rider') &&
      Boolean(o.failureReason)
    ) {
      return 'RIDER_FALLBACK';
    }
    if (o.status === 'needs_admin_intervention') return 'SHOP_FALLBACK';
    const subs = subOrdersByParent[o.id] || [];
    if (subs.length > 0) {
      const hasRejectedOrFailed = subs.some(
        (s) => s.status === 'REJECTED' || s.status === 'FAILED' || s.status === 'TIMED_OUT'
      );
      const hasActive = subs.some(
        (s) => !['REJECTED', 'FAILED', 'CANCELLED', 'TIMED_OUT'].includes(s.status)
      );
      if (hasRejectedOrFailed && !hasActive) return 'SHOP_FALLBACK';
    }
    return null;
  };

  const isManualFallbackOrder = (o: Order) => getFallbackCategory(o) !== null;

  const fallbackCounts = useMemo(() => {
    let shop = 0;
    let rider = 0;
    for (const o of orders) {
      const cat = getFallbackCategory(o);
      if (cat === 'SHOP_FALLBACK') shop++;
      else if (cat === 'RIDER_FALLBACK') rider++;
    }
    return { shop, rider, total: shop + rider };
  }, [orders, subOrdersByParent]);

  // Operational metrics
  const opsMetrics = useMemo(() => {
    const nowMs = Date.now();
    const acceptingShops = shops.filter((s) => evaluateShopAvailability(s).eligible);
    const unavailableShops = shops.filter((s) => !evaluateShopAvailability(s).eligible);
    const waitingAcceptance = orders.filter((o) =>
      ['pending', 'placed', 'finding_shops', 'pending_acceptance'].includes(o.status)
    );
    const delayedPrep = orders.filter((o) => {
      if (!['shop_accepted', 'preparing', 'packing'].includes(o.status)) return false;
      const ageMins = (nowMs - new Date(o.createdAt || nowMs).getTime()) / 60000;
      return ageMins > 15;
    });
    const waitingRider = orders.filter((o) =>
      ['ready_to_deliver', 'packed', 'queued_for_rider', 'waiting_for_rider'].includes(o.status)
    );
    const activeDeliveries = orders.filter((o) =>
      ['handover', 'rider_assigned', 'picked_up', 'on_the_way', 'reached'].includes(o.status)
    );
    const interventions = orders.filter((o) => isManualFallbackOrder(o));

    return {
      acceptingShopsCount: acceptingShops.length,
      unavailableShopsCount: unavailableShops.length,
      waitingAcceptanceCount: waitingAcceptance.length,
      delayedPrepCount: delayedPrep.length,
      waitingRiderCount: waitingRider.length,
      activeDeliveriesCount: activeDeliveries.length,
      interventionsCount: interventions.length,
    };
  }, [orders, shops, subOrdersByParent]);

  const tabCounts = useMemo(
    () => ({
      all: orders.length,
      with_shops: orders.filter((o) =>
        [
          'pending',
          'placed',
          'finding_shops',
          'pending_acceptance',
          'shop_accepted',
          'preparing',
          'packing',
          'ready_to_deliver',
          'packed',
        ].includes(o.status)
      ).length,
      with_rider: orders.filter((o) =>
        [
          'queued_for_rider',
          'waiting_for_rider',
          'handover',
          'rider_assigned',
          'picked_up',
          'on_the_way',
          'reached',
        ].includes(o.status)
      ).length,
      intervention: orders.filter((o) => isManualFallbackOrder(o)).length,
      delivered: todayDelivered.length,
      cancelled: todayCancelled.length,
    }),
    [orders, todayDelivered, todayCancelled, subOrdersByParent]
  );

  const displayList = useMemo(() => {
    let baseList: Order[] = orders;
    if (activeTab === 'with_shops') {
      baseList = orders.filter((o) =>
        [
          'pending',
          'placed',
          'finding_shops',
          'pending_acceptance',
          'shop_accepted',
          'preparing',
          'packing',
          'ready_to_deliver',
          'packed',
        ].includes(o.status)
      );
    } else if (activeTab === 'with_rider') {
      baseList = orders.filter((o) =>
        [
          'queued_for_rider',
          'waiting_for_rider',
          'handover',
          'rider_assigned',
          'picked_up',
          'on_the_way',
          'reached',
        ].includes(o.status)
      );
    } else if (activeTab === 'intervention') {
      baseList = orders.filter((o) => {
        const cat = getFallbackCategory(o);
        if (!cat) return false;
        if (fallbackFilter === 'shop') return cat === 'SHOP_FALLBACK';
        if (fallbackFilter === 'rider') return cat === 'RIDER_FALLBACK';
        return true;
      });
    } else if (activeTab === 'delivered') {
      baseList = todayDelivered;
    } else if (activeTab === 'cancelled') {
      baseList = todayCancelled;
    }

    return baseList.filter((o) => {
      if (shopFilter !== 'all') {
        const subs = subOrdersByParent[o.id] || [];
        const hasShop =
          (o.shopIds || []).includes(shopFilter) ||
          subs.some((s) => s.shopId === shopFilter);
        if (!hasShop) return false;
      }
      if (riderFilter !== 'all' && o.riderId !== riderFilter) {
        return false;
      }
      if (categoryFilter !== 'all') {
        const hasCat = (o.items || []).some((it) => it.categoryId === categoryFilter);
        if (!hasCat) return false;
      }
      if (paymentFilter !== 'all') {
        const pStatus = o.paymentStatus || (o.status === 'delivered' ? 'collected' : 'pending');
        if (pStatus !== paymentFilter) return false;
      }
      if (dateFilter) {
        if (!(o.createdAt || '').startsWith(dateFilter)) return false;
      }
      if (searchQuery.trim()) {
        const term = searchQuery.toLowerCase().trim();
        const subs = subOrdersByParent[o.id] || [];
        const matchOrder =
          (o.orderNumber && o.orderNumber.toLowerCase().includes(term)) ||
          o.id.toLowerCase().includes(term) ||
          (o.customerName && o.customerName.toLowerCase().includes(term)) ||
          (o.customerPhone && o.customerPhone.includes(term)) ||
          (o.riderName && o.riderName.toLowerCase().includes(term)) ||
          subs.some((s) => s.shopName.toLowerCase().includes(term));
        if (!matchOrder) return false;
      }
      return true;
    });
  }, [
    activeTab,
    fallbackFilter,
    orders,
    todayDelivered,
    todayCancelled,
    shopFilter,
    riderFilter,
    categoryFilter,
    paymentFilter,
    dateFilter,
    searchQuery,
    subOrdersByParent,
  ]);

  const handleAssignRiderAndHandover = async (orderId: string, rider: Rider) => {
    try {
      setIsProcessing(true);
      const subs = subOrdersByParent[orderId] || [];
      if (subs.length > 0) {
        await withLoading(() => assignRiderToClusterOrderTx(orderId, rider.id, actorEmail));
      } else {
        await withLoading(() => assignRiderTx(orderId, rider.id, 'handover', actorEmail));
      }
      setAssigningRiderOrder(null);
    } catch (err: any) {
      alert(err?.message || 'Failed to assign rider');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleUpdateStatus = async (order: Order, nextStatus: OrderStatus) => {
    try {
      setIsProcessing(true);
      const now = new Date().toISOString();
      const nextTimeline = [
        ...(order.timeline || []),
        {
          status: nextStatus,
          title: `Status -> ${STATUS_CONFIG[nextStatus]?.label || nextStatus}`,
          actor: actorEmail,
          at: now,
        },
      ];
      await updateDoc(
        doc(db, 'orders', order.id),
        stripUndefinedDeep({
          status: nextStatus,
          timeline: nextTimeline,
          updatedAt: now,
        })
      );
    } catch (err) {
      console.error('Failed to update status:', err);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleMarkDelivered = async (order: Order) => {
    try {
      setIsProcessing(true);
      await withLoading(() => markOrderDeliveredTx(order.id, actorEmail));
      setSelectedOrderId(null);
    } catch (err: any) {
      alert(err?.message || 'Failed to mark order delivered');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleApproveOrder = async (order: Order) => {
    try {
      setIsProcessing(true);
      await withLoading(() => approveOrderAndDiscoverShopsTx(order.id, actorEmail));
    } catch (err: any) {
      const reason = err?.message || 'No eligible nearby shops matched automatically.';
      const escalate = window.confirm(
        `Auto shop routing could not fulfill #${order.orderNumber}:\n${reason}\n\nMove this order to "Rejected / Manual Fallback" so you can manually assign a shop as last choice?`
      );
      if (escalate) {
        await withLoading(() =>
          escalateOrderToManualFallbackTx({ orderId: order.id, reason, actorEmail })
        );
        setActiveTab('intervention');
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRejectOrderByAdmin = async (order: Order) => {
    const reason = window.prompt('Reason for rejecting order:', 'Items unavailable');
    if (reason === null) return;
    try {
      setIsProcessing(true);
      await withLoading(() => rejectOrderByAdminTx(order.id, reason, actorEmail));
    } catch (err: any) {
      alert(err?.message || 'Failed to reject order');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!cancelModalOrder || !cancelReasonText.trim()) return;
    try {
      setIsProcessing(true);
      await withLoading(() =>
        cancelOrderTx(cancelModalOrder.id, cancelReasonText.trim(), actorEmail)
      );
      setCancelModalOrder(null);
      setCancelReasonText('');
      setSelectedOrderId(null);
    } catch (err: any) {
      alert(err?.message || 'Failed to cancel order');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleMarkOrderFailed = async () => {
    if (!failModalOrder || !failReasonText.trim()) return;
    try {
      setIsProcessing(true);
      await withLoading(() =>
        markOrderFailedTx(failModalOrder.id, failReasonText.trim(), actorEmail)
      );
      setFailModalOrder(null);
      setFailReasonText('');
      setSelectedOrderId(null);
    } catch (err: any) {
      alert(err?.message || 'Failed to mark order failed');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReassignShopSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reassignSubOrder || !reassignTargetShopId) return;
    try {
      setIsProcessing(true);
      await withLoading(() =>
        adminReassignSubOrderToShopTx({
          subOrderId: reassignSubOrder.id,
          targetShopId: reassignTargetShopId,
          reason: reassignReason || 'Manual Admin Reassignment',
          actorEmail,
          allowManualOverride: reassignManualOverride,
        })
      );
      setReassignSubOrder(null);
      setReassignTargetShopId('');
      setReassignReason('');
      setReassignManualOverride(false);
    } catch (err: any) {
      alert(err?.message || 'Failed to reassign shop');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleManualWholeOrderShopSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualShopOrder || !manualShopTargetId) return;
    try {
      setIsProcessing(true);
      await withLoading(() =>
        adminManualAssignWholeOrderToShopTx({
          orderId: manualShopOrder.id,
          targetShopId: manualShopTargetId,
          reason: manualShopReason || 'Last-choice manual shop assignment',
          actorEmail,
        })
      );
      setManualShopOrder(null);
      setManualShopTargetId('');
      setManualShopReason('Last-choice manual shop fallback');
    } catch (err: any) {
      alert(err?.message || 'Failed to manually assign shop');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white p-5 rounded-3xl border border-gray-200/80 shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <span>Live Orders — God&apos;s-Eye View</span>
            {opsMetrics.waitingAcceptanceCount > 0 && (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500 text-white animate-pulse">
                {opsMetrics.waitingAcceptanceCount} NEW
              </span>
            )}
            {opsMetrics.interventionsCount > 0 && (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-600 text-white">
                {opsMetrics.interventionsCount} ATTENTION
              </span>
            )}
          </h2>
          <p className="text-xs text-gray-500 mt-1">
            Monitor every order, shop acceptance, rider assignment, and payout in one clean view
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowLogicPanel((v) => !v)}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition ${
              showLogicPanel
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Info size={14} />
            <span>Order Processing Logic</span>
          </button>

          <button
            onClick={handleRunTimeoutSweep}
            disabled={isProcessing}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-gray-200 hover:bg-gray-50 text-slate-800 rounded-xl text-xs font-semibold transition disabled:opacity-50"
          >
            <RefreshCw size={14} />
            <span>Check Timeouts</span>
          </button>

          <button
            onClick={() => {
              unlockAudio();
              setSoundEnabled(!soundEnabled);
              setAudioMuted(!soundEnabled);
            }}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all shadow-sm ${
              soundEnabled
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                : 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
            }`}
          >
            {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
            <span>{soundEnabled ? 'Buzzer Active' : 'Muted'}</span>
          </button>

          <button
            onClick={() => {
              unlockAudio();
              playFiveSecondBuzzAlert();
            }}
            className="px-3 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition"
          >
            Test Buzz
          </button>
        </div>
      </div>

      {showLogicPanel && (
        <div className="bg-white border border-emerald-200 rounded-3xl p-5 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              How Gozi Order Processing Works (Live Backend Pipeline)
            </h3>
            <button
              onClick={() => setShowLogicPanel(false)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs">
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
              <p className="font-bold text-slate-900">1. Smart Shop Split</p>
              <p className="text-slate-600">
                Picks 1 nearby shop if possible, or a cluster within 4 km (max 3 shops, &le; 45 min ETA) under 1 Order ID.
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 space-y-1">
              <p className="font-bold text-amber-900">2. Shop Accepts</p>
              <p className="text-amber-800">
                Shop gets a 10s buzzer. Clicking ACCEPT reserves stock and auto-assigns the closest free rider.
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-purple-50 border border-purple-200 space-y-1">
              <p className="font-bold text-purple-900">3. Shop Packs</p>
              <p className="text-purple-800">
                Shop taps 1 button (&ldquo;Mark as Packed&rdquo;). If rejected, Gozi auto-reassigns to another nearby shop.
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-teal-50 border border-teal-200 space-y-1">
              <p className="font-bold text-teal-900">4. Rider Picked Up</p>
              <p className="text-teal-800">
                Rider collects from stop(s) &amp; marks Picked Up. Stock is permanently deducted without duplicates.
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1">
              <p className="font-bold text-emerald-900">5. Delivered &amp; Ledger</p>
              <p className="text-emerald-800">
                Only delivered orders credit shop sales, Gozi commission, and net shop payout; parent marks delivered when all stops finish.
              </p>
            </div>
          </div>
        </div>
      )}

      {sweepNotice && (
        <div className="p-3 rounded-2xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-900">
          {sweepNotice}
        </div>
      )}

      {/* Real-time Operational Monitoring Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-gray-200 rounded-2xl p-3.5">
          <p className="text-[10px] font-bold uppercase text-gray-400">Waiting Shop Accept</p>
          <p className="text-xl font-black text-amber-600 mt-0.5">{opsMetrics.waitingAcceptanceCount}</p>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-3.5">
          <p className="text-[10px] font-bold uppercase text-gray-400">Delayed Prep (&gt;15m)</p>
          <p className="text-xl font-black text-orange-600 mt-0.5">{opsMetrics.delayedPrepCount}</p>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-3.5">
          <p className="text-[10px] font-bold uppercase text-gray-400">Waiting for Rider</p>
          <p className="text-xl font-black text-blue-600 mt-0.5">{opsMetrics.waitingRiderCount}</p>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-3.5">
          <p className="text-[10px] font-bold uppercase text-gray-400">Active Deliveries</p>
          <p className="text-xl font-black text-purple-600 mt-0.5">{opsMetrics.activeDeliveriesCount}</p>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-3.5">
          <p className="text-[10px] font-bold uppercase text-gray-400">Failed / Intervention</p>
          <p className="text-xl font-black text-red-600 mt-0.5">{opsMetrics.interventionsCount}</p>
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl p-3.5">
          <p className="text-[10px] font-bold uppercase text-gray-400">Partner Shops Live</p>
          <p className="text-sm font-black text-emerald-700 mt-1">
            {opsMetrics.acceptingShopsCount} Open{' '}
            <span className="text-red-500 font-bold">/ {opsMetrics.unavailableShopsCount} Closed</span>
          </p>
        </div>
      </div>

      {/* Clean 5-Tab Pipeline */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { key: 'all', label: 'All Active', count: tabCounts.all },
            { key: 'with_shops', label: 'With Shops (Accept / Pack)', count: tabCounts.with_shops },
            { key: 'with_rider', label: 'With Rider (Delivery)', count: tabCounts.with_rider },
            { key: 'intervention', label: 'Fallback (Shop / Rider)', count: tabCounts.intervention },
            { key: 'delivered', label: 'Delivered Today', count: tabCounts.delivered },
            ...(tabCounts.cancelled > 0
              ? [{ key: 'cancelled' as LiveTabKey, label: 'Cancelled Today', count: tabCounts.cancelled }]
              : []),
          ] as Array<{ key: LiveTabKey; label: string; count: number }>
        ).map((t) => (
          <button
            key={t.key}
            onClick={() => setActiveTab(t.key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === t.key
                ? t.key === 'intervention'
                  ? 'bg-red-600 text-white'
                  : 'bg-slate-900 text-white shadow-sm'
                : 'bg-white text-gray-700 hover:bg-gray-100 border border-gray-200'
            }`}
          >
            <span>{t.label}</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                activeTab === t.key
                  ? 'bg-white/20 text-white'
                  : 'bg-gray-100 text-gray-700'
              }`}
            >
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {/* Dedicated 2-Category Admin Fallback Filter (No Shop Accepted / No Rider Accepted) */}
      {activeTab === 'intervention' && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <p className="text-xs font-black text-red-900 uppercase tracking-wide">
              Manual Fallback Queue
            </p>
            <p className="text-[11px] font-medium text-red-700">
              Shop 1 &amp; Shop 2 (or Rider 1 &amp; Rider 2) each get 1 minute before escalating here.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { key: 'all', label: `All (${fallbackCounts.total})` },
                { key: 'shop', label: `No Shop Accepted (${fallbackCounts.shop})` },
                { key: 'rider', label: `No Rider Accepted (${fallbackCounts.rider})` },
              ] as const
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFallbackFilter(f.key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                  fallbackFilter === f.key
                    ? f.key === 'rider'
                      ? 'bg-purple-700 text-white'
                      : 'bg-red-700 text-white'
                    : 'bg-white text-slate-700 border border-red-200 hover:bg-red-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Clean Search + Collapsible Advanced Filters */}
      <div className="bg-white p-3.5 rounded-2xl border border-gray-200 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search size={15} className="absolute left-3 top-2.5 text-gray-400" />
            <input
              type="text"
              placeholder="Search Order #, customer, phone, shop, or rider..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-medium"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 ${
              showFilters ||
              shopFilter !== 'all' ||
              riderFilter !== 'all' ||
              categoryFilter !== 'all' ||
              paymentFilter !== 'all' ||
              dateFilter !== ''
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
            }`}
          >
            <SlidersHorizontal size={14} />
            <span>Filters</span>
          </button>
        </div>

        {showFilters && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-gray-100">
            <select
              value={shopFilter}
              onChange={(e) => setShopFilter(e.target.value)}
              className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
            >
              <option value="all">All Shops</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            <select
              value={riderFilter}
              onChange={(e) => setRiderFilter(e.target.value)}
              className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
            >
              <option value="all">All Riders</option>
              {riders.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
            >
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as any)}
              className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
            >
              <option value="all">All Pay</option>
              <option value="pending">COD Pending</option>
              <option value="collected">Collected</option>
            </select>

            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
            />
          </div>
        )}
      </div>

      {/* Orders Grid */}
      {displayList.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-3xl p-12 text-center space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-gray-50 text-gray-400 flex items-center justify-center mx-auto">
            <Package size={30} />
          </div>
          <h3 className="text-base font-bold text-gray-900">No Matching Orders</h3>
          <p className="text-xs text-gray-500 max-w-sm mx-auto">
            New customer orders placed in the mobile app trigger real-time updates across Admin and assigned Partner Shop Dashboards.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {displayList.map((order) => {
            const cfg = STATUS_CONFIG[order.status] || STATUS_CONFIG.pending;
            const itemsCount = (order.items || []).reduce((acc, it) => acc + (it.qty || 1), 0);
            const subs = subOrdersByParent[order.id] || [];

            return (
              <div
                key={order.id}
                className={`bg-white rounded-3xl border ${cfg.border} p-5 shadow-sm hover:shadow-md transition-all flex flex-col justify-between space-y-4`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-black text-gray-900 tracking-tight">
                      #{order.orderNumber || order.id}
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${cfg.bg} ${cfg.color} border ${cfg.border}`}
                    >
                      {cfg.label}
                    </span>
                  </div>

                  <div className="mt-2 text-xs text-gray-600 flex items-center gap-1.5 font-medium">
                    <User size={13} className="text-gray-400 shrink-0" />
                    <span className="font-bold text-gray-900 truncate">{order.customerName}</span>
                    <span>•</span>
                    <a
                      href={`tel:${order.customerPhone}`}
                      className="text-emerald-700 font-semibold hover:underline"
                    >
                      {order.customerPhone}
                    </a>
                  </div>

                  <div className="mt-1 text-xs text-gray-500 flex items-start gap-1.5 font-medium">
                    <MapPin size={13} className="text-gray-400 shrink-0 mt-0.5" />
                    <span className="truncate">
                      {order.deliveryAddress?.fullAddress || 'Hetauda, Nepal'}
                    </span>
                  </div>
                </div>

                {/* Items Summary */}
                <div className="bg-gray-50 rounded-2xl p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between text-gray-500 text-[11px] font-semibold">
                    <span>{itemsCount} Pieces • COD</span>
                    <span className="text-gray-900 font-bold text-xs">
                      Rs. {order.bill?.grandTotal || 0}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {(order.items || []).slice(0, 2).map((item, idx) => (
                      <p key={idx} className="text-gray-700 truncate">
                        • {item.qty}x {item.name} ({item.unit})
                      </p>
                    ))}
                    {(order.items || []).length > 2 && (
                      <p className="text-[10px] text-gray-500 font-semibold">
                        + {(order.items || []).length - 2} more item(s)...
                      </p>
                    )}
                  </div>
                </div>

                {/* Sub-orders Status Preview + Direct Jump to Shop Full Page */}
                {subs.length > 0 ? (
                  <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-2xl p-2.5 text-[11px] space-y-1.5">
                    <p className="font-bold text-emerald-900 flex items-center gap-1">
                      <Store size={12} />
                      <span>Partner Shops ({subs.length})</span>
                    </p>
                    {subs.map((sub) => (
                      <div key={sub.id} className="flex items-center justify-between gap-2 text-emerald-900">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenShop?.(sub.shopId);
                          }}
                          className="truncate font-semibold hover:text-[#25A689] hover:underline inline-flex items-center gap-1 text-left"
                          title="Open Shop Full Page"
                        >
                          <span className="truncate">
                            {sub.stopOrder}. {sub.shopName}
                          </span>
                          <ArrowUpRight size={11} className="shrink-0" />
                        </button>
                        <span className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 text-[9px] font-bold shrink-0">
                          {sub.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  order.pickupStops &&
                  order.pickupStops.length === 0 && (
                    <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                      Legacy / Dark Store order (no shop sub-orders)
                    </div>
                  )
                )}

                {order.riderName ? (
                  <div className="flex items-center gap-2 p-2.5 rounded-xl bg-purple-50 text-purple-900 text-xs font-semibold">
                    <Bike size={15} className="text-purple-600 shrink-0" />
                    <span className="truncate">
                      Rider: {order.riderName} ({order.riderPhone})
                    </span>
                  </div>
                ) : (
                  order.status !== 'delivered' &&
                  order.status !== 'cancelled' && (
                    <div className="flex items-center gap-2 p-2 rounded-xl bg-slate-100 text-slate-600 text-[11px] font-semibold">
                      <Bike size={14} className="text-slate-400 shrink-0" />
                      <span>Rider: Not assigned yet</span>
                    </div>
                  )
                )}

                {/* Clean Card Actions */}
                <div className="space-y-2 pt-1 border-t border-gray-100">
                  {order.status === 'pending_admin_approval' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => handleApproveOrder(order)}
                        disabled={isProcessing}
                        className="py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1"
                      >
                        <CheckCircle size={14} />
                        <span>Approve & Route</span>
                      </button>
                      <button
                        onClick={() => handleRejectOrderByAdmin(order)}
                        disabled={isProcessing}
                        className="py-2.5 px-3 bg-red-100 hover:bg-red-200 text-red-700 font-bold text-xs rounded-xl transition flex items-center justify-center gap-1"
                      >
                        <span>Reject</span>
                      </button>
                    </div>
                  )}

                  {(order.status === 'needs_admin_intervention' || isManualFallbackOrder(order)) && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                            getFallbackCategory(order) === 'RIDER_FALLBACK'
                              ? 'bg-purple-100 text-purple-800'
                              : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {getFallbackCategory(order) === 'RIDER_FALLBACK'
                            ? 'Rider Fallback'
                            : 'Shop Fallback'}
                        </span>
                      </div>
                      {order.failureReason && (
                        <p className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-xl px-2.5 py-1.5">
                          {order.failureReason}
                        </p>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => {
                            const rejectedSub = subs.find(
                              (s) => s.status === 'REJECTED' || s.status === 'FAILED'
                            );
                            if (rejectedSub) {
                              setReassignSubOrder(rejectedSub);
                              setReassignTargetShopId('');
                              setReassignReason('Last-choice manual fallback after auto-routing exhausted');
                              setReassignManualOverride(true);
                            } else {
                              setManualShopOrder(order);
                              setManualShopTargetId('');
                              setManualShopReason('Last-choice manual fallback after auto-routing exhausted');
                            }
                          }}
                          className="py-2.5 px-2.5 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1"
                        >
                          <Store size={14} />
                          <span>Manual Shop</span>
                        </button>
                        <button
                          onClick={() => setAssigningRiderOrder(order)}
                          className="py-2.5 px-2.5 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1"
                        >
                          <Bike size={14} />
                          <span>Manual Rider</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {!order.riderId &&
                    !['delivered', 'cancelled', 'failed', 'needs_admin_intervention'].includes(
                      order.status
                    ) &&
                    !isManualFallbackOrder(order) && (
                      <button
                        onClick={() => setAssigningRiderOrder(order)}
                        disabled={isProcessing}
                        className="w-full py-2 px-3 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5"
                      >
                        <Bike size={14} />
                        <span>Assign Rider</span>
                      </button>
                    )}

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      onClick={() => setSelectedOrderId(order.id)}
                      className="text-xs font-bold text-slate-800 hover:text-[#25A689] flex items-center gap-1"
                    >
                      <span>View Full Order</span>
                      <ChevronDown size={14} />
                    </button>

                    {order.status !== 'delivered' &&
                      order.status !== 'cancelled' &&
                      order.status !== 'failed' && (
                        <button
                          onClick={() => {
                            setCancelModalOrder(order);
                            setCancelReasonText('');
                          }}
                          className="text-xs font-semibold text-red-600 hover:text-red-700"
                        >
                          Cancel
                        </button>
                      )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* FULL ORDER DETAIL MODAL */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b pb-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-xl font-black text-gray-900">
                    #{selectedOrder.orderNumber}
                  </h3>
                  <span
                    className={`px-3 py-0.5 rounded-full text-xs font-black uppercase ${
                      (STATUS_CONFIG[selectedOrder.status] || STATUS_CONFIG.pending).bg
                    } ${(STATUS_CONFIG[selectedOrder.status] || STATUS_CONFIG.pending).color}`}
                  >
                    {(STATUS_CONFIG[selectedOrder.status] || STATUS_CONFIG.pending).label}
                  </span>
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  ID: {selectedOrder.id} • Placed: {new Date(selectedOrder.createdAt).toLocaleString()}
                </p>
              </div>
              <button
                onClick={() => setSelectedOrderId(null)}
                className="w-9 h-9 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-600 font-bold"
              >
                ✕
              </button>
            </div>

            {/* Customer & Delivery Address */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-gray-50 p-4 rounded-2xl text-xs">
              <div>
                <span className="text-gray-400 font-bold uppercase text-[10px]">
                  Customer Information
                </span>
                <p className="text-sm font-bold text-gray-900 mt-1">
                  {selectedOrder.customerName}
                </p>
                <a
                  href={`tel:${selectedOrder.customerPhone}`}
                  className="text-emerald-700 font-bold mt-1 inline-flex items-center gap-1"
                >
                  <Phone size={12} />
                  <span>{selectedOrder.customerPhone}</span>
                </a>
                <p className="text-gray-500 mt-1">Customer UID: {selectedOrder.userId}</p>
              </div>
              <div>
                <span className="text-gray-400 font-bold uppercase text-[10px]">
                  Delivery Address
                </span>
                <p className="text-gray-800 font-medium mt-1">
                  {selectedOrder.deliveryAddress?.fullAddress}
                  {selectedOrder.deliveryAddress?.landmark &&
                    ` (${selectedOrder.deliveryAddress.landmark})`}
                </p>
                {selectedOrder.deliveryAddress?.lat && selectedOrder.deliveryAddress?.lng && (
                  <a
                    href={`https://maps.google.com/?q=${selectedOrder.deliveryAddress.lat},${selectedOrder.deliveryAddress.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-blue-600 font-bold mt-1 inline-flex items-center gap-1 hover:underline"
                  >
                    <ExternalLink size={12} />
                    <span>Open in Google Maps</span>
                  </a>
                )}
              </div>
            </div>

            {(selectedOrder.failureReason || selectedOrder.cancelReason) && (
              <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800 font-semibold">
                <strong>
                  {selectedOrder.cancelReason ? 'Cancellation Reason:' : 'Intervention / Failure Reason:'}
                </strong>{' '}
                {selectedOrder.cancelReason || selectedOrder.failureReason}
              </div>
            )}

            {/* Shop Sub-Orders Breakdown */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                  Shop-Specific Sub-Orders ({(subOrdersByParent[selectedOrder.id] || []).length})
                </h4>
                <div className="flex items-center gap-2">
                  {selectedOrder.status !== 'delivered' &&
                    selectedOrder.status !== 'cancelled' &&
                    selectedOrder.status !== 'failed' && (
                      <button
                        disabled={isProcessing}
                        onClick={async () => {
                          try {
                            setIsProcessing(true);
                            await withLoading(() =>
                              assignRiderToClusterOrderTx(selectedOrder.id, undefined, actorEmail)
                            );
                          } catch (err: any) {
                            alert(err?.message || 'No available rider right now');
                          } finally {
                            setIsProcessing(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl bg-purple-600 text-white text-[11px] font-bold hover:bg-purple-700"
                      >
                        {selectedOrder.riderId ? 'Reassign Best Rider' : 'Auto-Assign Best Rider'}
                      </button>
                    )}
                </div>
              </div>

              <div className="space-y-2">
                {(subOrdersByParent[selectedOrder.id] || []).map((sub) => (
                  <div
                    key={sub.id}
                    className="p-3.5 rounded-2xl border border-gray-200 bg-white space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-gray-900">
                            Stop {sub.stopOrder}: {sub.shopName}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOrderId(null);
                              onOpenShop?.(sub.shopId);
                            }}
                            className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#25A689] hover:underline"
                          >
                            <span>Open Shop Page</span>
                            <ArrowUpRight size={12} />
                          </button>
                        </div>
                        <span className="text-[11px] text-gray-500 font-mono">
                          #{sub.subOrderNumber}
                        </span>
                        <p className="text-[11px] text-gray-500">{sub.shopAddress}</p>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-800 text-[10px] font-black">
                        {sub.status.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-3 text-[11px] text-gray-600">
                      <span>Subtotal: <strong>Rs. {sub.subtotal}</strong></span>
                      <span>Gozi Fee: <strong>Rs. {sub.platformFee}</strong></span>
                      <span>Shop Payout: <strong>Rs. {sub.shopEarnings}</strong></span>
                      <span>
                        Stock:{' '}
                        <strong>
                          {sub.stockCommitted
                            ? 'Committed'
                            : sub.stockReserved
                            ? 'Reserved'
                            : 'Released/Pending'}
                        </strong>
                      </span>
                    </div>

                    {(sub.rejectReason || sub.failureReason) && (
                      <p className="text-[11px] text-red-700 font-semibold">
                        Reason: {sub.rejectReason || sub.failureReason}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1">
                      {(sub.status === 'PENDING_ACCEPTANCE' || sub.status === 'AWAITING_ADMIN_CONTACT') && (
                        <>
                          {sub.shopPhone && (
                            <a
                              href={`tel:${sub.shopPhone}`}
                              className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-bold inline-flex items-center gap-1"
                            >
                              <Phone size={12} />
                              Call Shop ({sub.shopPhone})
                            </a>
                          )}
                          <button
                            disabled={isProcessing}
                            onClick={async () => {
                              try {
                                setIsProcessing(true);
                                await withLoading(() =>
                                  adminConfirmShopByPhoneTx({ subOrderId: sub.id, actorEmail })
                                );
                              } catch (err: any) {
                                alert(err?.message || 'Phone confirmation failed');
                              } finally {
                                setIsProcessing(false);
                              }
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <CheckCircle size={12} />
                            Confirm by Phone
                          </button>
                        </>
                      )}

                      {!['DELIVERED', 'PICKED_UP', 'CANCELLED'].includes(sub.status) && (
                        <button
                          onClick={() => {
                            setReassignSubOrder(sub);
                            setReassignTargetShopId('');
                            setReassignReason('');
                            setReassignManualOverride(
                              sub.status === 'REJECTED' ||
                                sub.status === 'FAILED' ||
                                selectedOrder.status === 'needs_admin_intervention'
                            );
                          }}
                          className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <ArrowRightLeft size={12} />
                          Reassign Shop
                        </button>
                      )}

                      {(sub.status === 'PACKED' || sub.status === 'ASSIGNED_TO_RIDER') && (
                        <button
                          disabled={isProcessing}
                          onClick={async () => {
                            try {
                              setIsProcessing(true);
                              await withLoading(() =>
                                riderPickupSubOrderTx(
                                  sub.id,
                                  sub.riderId || selectedOrder.riderId || 'admin',
                                  actorEmail
                                )
                              );
                            } catch (err: any) {
                              alert(err?.message || 'Failed to mark picked up');
                            } finally {
                              setIsProcessing(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-teal-600 text-white text-[11px] font-bold"
                        >
                          Mark Rider Picked Up
                        </button>
                      )}

                      {sub.status === 'PICKED_UP' && (
                        <button
                          disabled={isProcessing}
                          onClick={async () => {
                            try {
                              setIsProcessing(true);
                              await withLoading(() => markSubOrderDeliveredTx(sub.id, actorEmail));
                            } catch (err: any) {
                              alert(err?.message || 'Failed to mark delivered');
                            } finally {
                              setIsProcessing(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                        >
                          Mark Sub-Order Delivered
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Assignment Attempts History */}
            {(selectedOrder.assignmentAttempts || []).length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                  Shop Assignment Attempts
                </h4>
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-1.5 text-xs">
                  {(selectedOrder.assignmentAttempts || []).map((att, idx) => (
                    <div key={idx} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-800">
                        {att.shopName}{' '}
                        <span className="font-normal text-slate-500">
                          ({new Date(att.attemptedAt).toLocaleTimeString()})
                        </span>
                      </span>
                      <span className="font-black text-[10px] px-2 py-0.5 rounded bg-white border border-slate-200">
                        {att.status}
                        {att.reason ? ` — ${att.reason}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Items & Bill */}
            <div>
              <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider mb-2">
                Ordered Products & Totals
              </h4>
              <div className="border border-gray-200 rounded-2xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-500 font-bold">
                    <tr>
                      <th className="py-2.5 px-3 text-left">Product</th>
                      <th className="py-2.5 px-3 text-left">Shop</th>
                      <th className="py-2.5 px-3 text-center">Qty</th>
                      <th className="py-2.5 px-3 text-right">Price</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(selectedOrder.items || []).map((item, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-3 font-semibold text-gray-900">
                          {item.name} ({item.unit})
                        </td>
                        <td className="py-2.5 px-3 text-gray-500">{item.shopName || '—'}</td>
                        <td className="py-2.5 px-3 text-center font-bold">{item.qty}</td>
                        <td className="py-2.5 px-3 text-right">Rs. {item.price}</td>
                        <td className="py-2.5 px-3 text-right font-bold">
                          Rs. {item.price * item.qty}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-emerald-50/50 border border-emerald-100 p-4 rounded-2xl space-y-1.5 text-xs">
              <div className="flex justify-between text-gray-600">
                <span>Items Subtotal:</span>
                <span>Rs. {selectedOrder.bill?.itemTotal || 0}</span>
              </div>
              <div className="flex justify-between text-gray-600">
                <span>Delivery Fee:</span>
                <span>Rs. {selectedOrder.bill?.deliveryFee || 0}</span>
              </div>
              <div className="flex justify-between text-gray-600">
                <span>Payment Method / Status:</span>
                <span className="font-bold uppercase">
                  {selectedOrder.paymentMethod} • {selectedOrder.paymentStatus || 'pending'}
                </span>
              </div>
              <div className="flex justify-between font-black text-base text-gray-900 border-t border-emerald-200/60 pt-2">
                <span>Grand Total:</span>
                <span className="text-emerald-700">Rs. {selectedOrder.bill?.grandTotal || 0}</span>
              </div>
            </div>

            {/* Timestamped Order Timeline */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                Order Audit Timeline
              </h4>
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2 text-xs">
                {(selectedOrder.timeline && selectedOrder.timeline.length > 0
                  ? selectedOrder.timeline
                  : [
                      {
                        title: 'Order Created',
                        status: selectedOrder.status,
                        at: selectedOrder.createdAt,
                        actor: selectedOrder.customerName,
                      },
                    ]
                ).map((ev, i) => (
                  <div key={i} className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-bold text-slate-900">{ev.title}</p>
                      {ev.description && <p className="text-slate-600">{ev.description}</p>}
                    </div>
                    <div className="text-right text-[11px] text-slate-500 shrink-0">
                      <p>{new Date(ev.at).toLocaleTimeString()}</p>
                      {ev.actor && <p className="font-mono">{ev.actor}</p>}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t">
              <div className="flex flex-wrap gap-2">
                {selectedOrder.status !== 'delivered' &&
                  selectedOrder.status !== 'cancelled' &&
                  selectedOrder.status !== 'failed' && (
                    <>
                      <button
                        onClick={() => setAssigningRiderOrder(selectedOrder)}
                        disabled={isProcessing}
                        className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold rounded-xl"
                      >
                        {selectedOrder.riderId ? 'Reassign Rider' : 'Assign Rider'}
                      </button>
                      <button
                        onClick={() => handleMarkDelivered(selectedOrder)}
                        disabled={isProcessing}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl"
                      >
                        Mark Delivered
                      </button>
                      <button
                        onClick={() => {
                          setFailModalOrder(selectedOrder);
                          setFailReasonText('');
                        }}
                        className="px-4 py-2 bg-red-50 text-red-700 border border-red-200 text-xs font-bold rounded-xl"
                      >
                        Mark Failed
                      </button>
                    </>
                  )}
              </div>

              <button
                onClick={() => setSelectedOrderId(null)}
                className="px-5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold rounded-xl"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ASSIGN RIDER MODAL */}
      {assigningRiderOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="text-base font-black text-gray-900">
                Assign Rider to #{assigningRiderOrder.orderNumber}
              </h3>
              <button
                onClick={() => setAssigningRiderOrder(null)}
                className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-600 font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              {riders.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-6">
                  No riders registered in fleet yet.
                </p>
              ) : (
                riders.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => handleAssignRiderAndHandover(assigningRiderOrder.id, r)}
                    disabled={isProcessing || !r.isActive}
                    className="w-full flex items-center justify-between p-3 rounded-2xl border border-gray-200 hover:border-purple-400 hover:bg-purple-50/50 transition text-left disabled:opacity-50"
                  >
                    <div>
                      <p className="text-xs font-bold text-gray-900">{r.name}</p>
                      <p className="text-[11px] text-gray-500">
                        {r.phone} • {r.vehicleNumber}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                        r.status === 'online'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {r.isActive ? r.status : 'suspended'}
                    </span>
                  </button>
                ))
              )}
            </div>

            <button
              onClick={() => setAssigningRiderOrder(null)}
              className="w-full py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold rounded-xl"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* MANUAL SHOP REASSIGNMENT MODAL */}
      {reassignSubOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleReassignShopSubmit}
            className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-black text-gray-900">
              Reassign Sub-Order #{reassignSubOrder.subOrderNumber}
            </h3>
            <p className="text-xs text-gray-500">
              Current shop: <strong>{reassignSubOrder.shopName}</strong>. Choose a replacement shop.
            </p>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Target Shop *
              </label>
              <select
                required
                value={reassignTargetShopId}
                onChange={(e) => setReassignTargetShopId(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs font-semibold"
              >
                <option value="">Select shop...</option>
                {shops
                  .filter((s) => s.id !== reassignSubOrder.shopId && s.isActive !== false)
                  .sort(
                    (a, b) =>
                      calculateDistanceKm(
                        toSafeNumber(reassignSubOrder.deliveryAddress?.lat, 27.4287),
                        toSafeNumber(reassignSubOrder.deliveryAddress?.lng, 85.0331),
                        toSafeNumber(a.latitude, 27.4287),
                        toSafeNumber(a.longitude, 85.0331)
                      ) -
                      calculateDistanceKm(
                        toSafeNumber(reassignSubOrder.deliveryAddress?.lat, 27.4287),
                        toSafeNumber(reassignSubOrder.deliveryAddress?.lng, 85.0331),
                        toSafeNumber(b.latitude, 27.4287),
                        toSafeNumber(b.longitude, 85.0331)
                      )
                  )
                  .map((s) => {
                    const avail = evaluateShopAvailability(s);
                    const dist = calculateDistanceKm(
                      toSafeNumber(reassignSubOrder.deliveryAddress?.lat, 27.4287),
                      toSafeNumber(reassignSubOrder.deliveryAddress?.lng, 85.0331),
                      toSafeNumber(s.latitude, 27.4287),
                      toSafeNumber(s.longitude, 85.0331)
                    ).toFixed(1);
                    return (
                      <option
                        key={s.id}
                        value={s.id}
                        disabled={!reassignManualOverride && !avail.eligible}
                      >
                        {s.name} • {dist} km ({avail.eligible ? 'Eligible' : avail.reason})
                      </option>
                    );
                  })}
              </select>
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 cursor-pointer">
              <input
                type="checkbox"
                checked={reassignManualOverride}
                onChange={(e) => setReassignManualOverride(e.target.checked)}
                className="accent-amber-600"
              />
              <span>Last-Choice Manual Override (allow any active shop after confirming by phone)</span>
            </label>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Reason (Audit Logged) *
              </label>
              <input
                type="text"
                required
                value={reassignReason}
                onChange={(e) => setReassignReason(e.target.value)}
                placeholder="e.g. Shop unreachable, manual fallback"
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReassignSubOrder(null)}
                className="px-4 py-2 rounded-xl bg-gray-100 text-gray-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isProcessing || !reassignTargetShopId}
                className="px-4 py-2 rounded-xl bg-[#25A689] text-white text-xs font-bold disabled:opacity-50"
              >
                Confirm Reassign
              </button>
            </div>
          </form>
        </div>
      )}

      {/* LAST-CHOICE MANUAL WHOLE ORDER SHOP ASSIGNMENT MODAL */}
      {manualShopOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleManualWholeOrderShopSubmit}
            className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-black text-red-700">
              Last-Choice Manual Shop Assignment — #{manualShopOrder.orderNumber}
            </h3>
            <p className="text-xs text-gray-600">
              Automatic shop routing exhausted all eligible options. Pick any active partner shop manually to fulfill this order:
            </p>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Select Partner Shop (Sorted by Nearest Distance) *
              </label>
              <select
                required
                value={manualShopTargetId}
                onChange={(e) => setManualShopTargetId(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs font-semibold"
              >
                <option value="">Choose shop...</option>
                {shops
                  .filter((s) => s.isActive !== false)
                  .sort(
                    (a, b) =>
                      calculateDistanceKm(
                        toSafeNumber(manualShopOrder.deliveryAddress?.lat, 27.4287),
                        toSafeNumber(manualShopOrder.deliveryAddress?.lng, 85.0331),
                        toSafeNumber(a.latitude, 27.4287),
                        toSafeNumber(a.longitude, 85.0331)
                      ) -
                      calculateDistanceKm(
                        toSafeNumber(manualShopOrder.deliveryAddress?.lat, 27.4287),
                        toSafeNumber(manualShopOrder.deliveryAddress?.lng, 85.0331),
                        toSafeNumber(b.latitude, 27.4287),
                        toSafeNumber(b.longitude, 85.0331)
                      )
                  )
                  .map((s) => {
                    const avail = evaluateShopAvailability(s);
                    const dist = calculateDistanceKm(
                      toSafeNumber(manualShopOrder.deliveryAddress?.lat, 27.4287),
                      toSafeNumber(manualShopOrder.deliveryAddress?.lng, 85.0331),
                      toSafeNumber(s.latitude, 27.4287),
                      toSafeNumber(s.longitude, 85.0331)
                    ).toFixed(1);
                    return (
                      <option key={s.id} value={s.id}>
                        {s.name} • {dist} km ({avail.eligible ? 'Open & Accepting' : avail.reason})
                      </option>
                    );
                  })}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Fallback Reason (Audit Logged) *
              </label>
              <input
                type="text"
                required
                value={manualShopReason}
                onChange={(e) => setManualShopReason(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setManualShopOrder(null)}
                className="px-4 py-2 rounded-xl bg-gray-100 text-gray-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isProcessing || !manualShopTargetId}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
              >
                Assign &amp; Ring Shop
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MARK ORDER FAILED MODAL */}
      {failModalOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-black text-red-700">
              Mark #{failModalOrder.orderNumber} as Failed
            </h3>
            <textarea
              rows={3}
              placeholder="Required failure reason..."
              value={failReasonText}
              onChange={(e) => setFailReasonText(e.target.value)}
              className="w-full p-3 bg-gray-50 border border-gray-200 rounded-2xl text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setFailModalOrder(null)}
                className="px-4 py-2 bg-gray-100 text-gray-700 text-xs font-bold rounded-xl"
              >
                Cancel
              </button>
              <button
                onClick={handleMarkOrderFailed}
                disabled={isProcessing || !failReasonText.trim()}
                className="px-4 py-2 bg-red-600 text-white text-xs font-bold rounded-xl disabled:opacity-50"
              >
                Confirm Failed
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CANCEL ORDER MODAL */}
      {cancelModalOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2 text-red-600">
              <AlertTriangle size={20} />
              <h3 className="text-base font-black text-gray-900">
                Cancel #{cancelModalOrder.orderNumber}?
              </h3>
            </div>
            <p className="text-xs text-gray-500">
              This cancels all active shop sub-orders, releases stock reservations, frees any assigned rider, and records an audit log entry.
            </p>
            <textarea
              rows={3}
              placeholder="Required cancellation reason..."
              value={cancelReasonText}
              onChange={(e) => setCancelReasonText(e.target.value)}
              className="w-full p-3 bg-gray-50 border border-gray-200 rounded-2xl text-xs focus:ring-2 focus:ring-red-500 focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setCancelModalOrder(null)}
                className="px-4 py-2 bg-gray-100 text-gray-700 text-xs font-bold rounded-xl"
              >
                Keep Order
              </button>
              <button
                onClick={handleCancelOrder}
                disabled={isProcessing || !cancelReasonText.trim()}
                className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-xl disabled:opacity-50"
              >
                Confirm Cancellation
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
