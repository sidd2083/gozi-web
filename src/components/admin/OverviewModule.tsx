'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  ShoppingBag,
  TrendingUp,
  Clock,
  Bike,
  Store,
  Power,
  Plus,
  ArrowRight,
  AlertCircle,
  CheckCircle,
  XCircle,
  Shield,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { evaluateShopAvailability } from '@/lib/orderStateMachine';
import { trackedQuery, recordRead } from '@/lib/perfMonitor';
import { AppConfig, AuditLogEntry, DailyAnalytics, Order, Shop, SubOrder } from '@/types';

interface OverviewModuleProps {
  activeOrdersCount: number;
  onlineRidersCount: number;
  onNavigateTab: (tab: 'orders' | 'products' | 'riders' | 'sections' | 'finance') => void;
}

export const OverviewModule: React.FC<OverviewModuleProps> = ({
  activeOrdersCount,
  onlineRidersCount,
  onNavigateTab,
}) => {
  const [appConfig, setAppConfig] = useState<AppConfig | null>(null);
  const [analytics, setAnalytics] = useState<DailyAnalytics>({
    date: new Date().toISOString().split('T')[0],
    totalOrders: 0,
    deliveredOrders: 0,
    cancelledOrders: 0,
    totalRevenue: 0,
    totalDeliveryFees: 0,
    totalProfit: 0,
    totalPiecesSold: 0,
  });
  const [shops, setShops] = useState<Shop[]>([]);
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [subOrders, setSubOrders] = useState<SubOrder[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [togglingStore, setTogglingStore] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'settings', 'appConfig'), (snap) => {
      recordRead('overview:appConfig', 1);
      if (snap.exists()) {
        setAppConfig(snap.data() as AppConfig);
      } else {
        const initialConfig: AppConfig = {
          deliveryFee: 30,
          freeDeliveryAbove: 500,
          minOrderValue: 99,
          estimatedMinutesText: '10–15 mins',
          isStoreOpen: true,
          catalogVersion: 1,
        };
        setDoc(doc(db, 'settings', 'appConfig'), initialConfig);
        setAppConfig(initialConfig);
      }
    });
    return () => unsub();
  }, []);

  // Bounded one-shot KPI snapshot instead of 5 permanent unbounded live listeners
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    let active = true;
    void Promise.all([
      trackedQuery('overview:daily', () => getDoc(doc(db, 'analytics', `daily_${today}`)), () => 1),
      trackedQuery('overview:shops', () => getDocs(query(collection(db, 'shops'), limit(100))), (s) => s.size),
      trackedQuery(
        'overview:orders',
        () => getDocs(query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(40))),
        (s) => s.size
      ),
      trackedQuery(
        'overview:subOrders',
        () => getDocs(query(collection(db, 'subOrders'), orderBy('createdAt', 'desc'), limit(80))),
        (s) => s.size
      ),
      trackedQuery(
        'overview:auditLogs',
        () => getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(12))),
        (s) => s.size
      ),
    ])
      .then(([dailySnap, shopsSnap, ordSnap, subSnap, logSnap]) => {
        if (!active) return;
        if (dailySnap.exists()) setAnalytics(dailySnap.data() as DailyAnalytics);
        setShops(shopsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as Shop)));
        setRecentOrders(ordSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as Order)));
        setSubOrders(subSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as SubOrder)));
        setAuditLogs(logSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as AuditLogEntry)));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleToggleStoreStatus = async () => {
    if (!appConfig) return;
    try {
      setTogglingStore(true);
      await updateDoc(doc(db, 'settings', 'appConfig'), {
        isStoreOpen: !appConfig.isStoreOpen,
        updatedAt: new Date().toISOString(),
      });
    } catch (e) {
      console.error('Failed to toggle store status:', e);
    } finally {
      setTogglingStore(false);
    }
  };

  const monitor = useMemo(() => {
    const accepting = shops.filter((s) => evaluateShopAvailability(s).eligible);
    const closedOrUnavailable = shops.filter((s) => !evaluateShopAvailability(s).eligible);
    const pendingByShop = new Map<string, number>();
    subOrders.forEach((s) => {
      if (s.status === 'PENDING_ACCEPTANCE' || s.status === 'ACCEPTED' || s.status === 'PREPARING') {
        pendingByShop.set(s.shopId, (pendingByShop.get(s.shopId) || 0) + 1);
      }
    });
    const todayStr = new Date().toISOString().split('T')[0];
    const todayOrders = recentOrders.filter((o) => (o.createdAt || '').startsWith(todayStr));
    const failedOrders = recentOrders.filter(
      (o) => o.status === 'needs_admin_intervention' || o.status === 'failed'
    );
    return {
      accepting,
      closedOrUnavailable,
      pendingByShop,
      todayOrdersCount: Math.max(todayOrders.length, analytics.totalOrders || 0),
      failedCount: failedOrders.length,
    };
  }, [shops, subOrders, recentOrders, analytics.totalOrders]);

  const isStoreOpen = appConfig ? appConfig.isStoreOpen : true;

  return (
    <div className="space-y-6">
      {/* Top Banner / Store Master Status */}
      <div
        className={`p-6 rounded-3xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 transition-all shadow-sm ${
          isStoreOpen
            ? 'bg-emerald-50/80 border-emerald-200'
            : 'bg-red-50/80 border-red-200'
        }`}
      >
        <div className="flex items-center gap-4">
          <div
            className={`w-14 h-14 rounded-2xl flex items-center justify-center font-bold text-white shadow-md ${
              isStoreOpen ? 'bg-emerald-600' : 'bg-red-600'
            }`}
          >
            <Store size={26} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-black text-gray-900">Gozi Operations Control</h2>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-black tracking-wider uppercase ${
                  isStoreOpen
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-red-100 text-red-800'
                }`}
              >
                {isStoreOpen ? 'LIVE & ACCEPTING ORDERS' : 'STORE CURRENTLY CLOSED'}
              </span>
            </div>
            <p className="text-xs text-gray-600 mt-1 font-medium">
              Doorstep Delivery:{' '}
              <strong className="text-gray-900">
                {appConfig?.estimatedMinutesText || '10–15 mins'}
              </strong>{' '}
              • Active Fee:{' '}
              <strong className="text-emerald-700">
                Rs. {appConfig?.deliveryFee ?? 30}
              </strong>{' '}
              (Free above Rs. {appConfig?.freeDeliveryAbove ?? 500})
            </p>
          </div>
        </div>

        <button
          onClick={handleToggleStoreStatus}
          disabled={togglingStore}
          className={`flex items-center gap-2 px-5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-all active:scale-95 text-white shadow-sm ${
            isStoreOpen
              ? 'bg-red-600 hover:bg-red-700'
              : 'bg-emerald-600 hover:bg-emerald-700'
          }`}
        >
          <Power size={16} />
          <span>{isStoreOpen ? 'Close Store' : 'Open Store'}</span>
        </button>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-white border border-gray-200/80 p-6 rounded-3xl shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
              Today&apos;s Revenue
            </span>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <TrendingUp size={20} />
            </div>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="text-3xl font-black text-gray-900">
              Rs. {analytics.totalRevenue.toLocaleString()}
            </span>
            <span className="text-xs text-emerald-600 font-semibold">
              {analytics.deliveredOrders} delivered
            </span>
          </div>
          <div className="mt-2 text-[11px] text-gray-500 font-medium">
            Net Profit:{' '}
            <strong className="text-emerald-700">
              Rs. {(analytics.totalProfit || 0).toLocaleString()}
            </strong>
          </div>
        </div>

        <div className="bg-white border border-gray-200/80 p-6 rounded-3xl shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
              Today&apos;s Orders
            </span>
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <ShoppingBag size={20} />
            </div>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="text-3xl font-black text-gray-900">
              {monitor.todayOrdersCount}
            </span>
            <span className="text-xs text-blue-600 font-semibold">
              {analytics.totalPiecesSold || 0} pieces sold
            </span>
          </div>
          <div className="mt-2 text-[11px] text-gray-500 font-medium">
            Cancelled: <strong className="text-red-500">{analytics.cancelledOrders || 0}</strong>{' '}
            • Failed/Stuck: <strong className="text-amber-700">{monitor.failedCount}</strong>
          </div>
        </div>

        <div
          className="bg-white border border-gray-200/80 p-6 rounded-3xl shadow-sm cursor-pointer hover:border-amber-300 transition"
          onClick={() => onNavigateTab('orders')}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
              Live Active Orders
            </span>
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <Clock size={20} />
            </div>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="text-3xl font-black text-gray-900">{activeOrdersCount}</span>
            <span className="text-xs text-amber-600 font-semibold">in dispatch pipeline</span>
          </div>
          <div className="mt-2 text-[11px] text-amber-600 font-semibold flex items-center gap-1">
            <span>View Live Orders</span>
            <ArrowRight size={12} />
          </div>
        </div>

        <div
          className="bg-white border border-gray-200/80 p-6 rounded-3xl shadow-sm cursor-pointer hover:border-purple-300 transition"
          onClick={() => onNavigateTab('riders')}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
              Online Riders
            </span>
            <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
              <Bike size={20} />
            </div>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="text-3xl font-black text-gray-900">{onlineRidersCount}</span>
            <span className="text-xs text-purple-600 font-semibold">ready for pickup</span>
          </div>
          <div className="mt-2 text-[11px] text-purple-600 font-semibold flex items-center gap-1">
            <span>Manage Riders</span>
            <ArrowRight size={12} />
          </div>
        </div>
      </div>

      {/* Real-Time Shop Availability & Pending Orders Monitor */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-gray-200 rounded-3xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
              <Store size={16} className="text-[#25A689]" />
              <span>Partner Shop Live Availability ({shops.length})</span>
            </h3>
            <span className="text-xs font-bold text-emerald-700">
              {monitor.accepting.length} Accepting • {monitor.closedOrUnavailable.length} Offline
            </span>
          </div>

          <div className="divide-y divide-gray-100 max-h-64 overflow-y-auto text-xs">
            {shops.map((s) => {
              const avail = evaluateShopAvailability(s);
              const pending = monitor.pendingByShop.get(s.id) || 0;
              return (
                <div key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-gray-900 truncate">{s.name}</p>
                    <p className="text-[11px] text-gray-500">
                      {avail.eligible ? 'Accepting Orders' : avail.reason}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {pending > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black">
                        {pending} active
                      </span>
                    )}
                    {avail.eligible ? (
                      <CheckCircle size={15} className="text-emerald-600" />
                    ) : (
                      <XCircle size={15} className="text-red-500" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Recent Admin & Engine Audit Log */}
        <div className="bg-white border border-gray-200 rounded-3xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
              <Shield size={16} className="text-indigo-600" />
              <span>Recent Operations Audit Log</span>
            </h3>
            <span className="text-[11px] font-semibold text-gray-400">Immutable trail</span>
          </div>

          {auditLogs.length === 0 ? (
            <p className="text-xs text-gray-400 py-8 text-center">
              Privileged actions (reassignments, shop toggles, cancellations, payouts) appear here.
            </p>
          ) : (
            <div className="divide-y divide-gray-100 max-h-64 overflow-y-auto text-xs">
              {auditLogs.map((log) => (
                <div key={log.id} className="py-2.5 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-slate-900">{log.action}</span>
                    <span className="text-[10px] text-gray-400">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-gray-600">{log.details}</p>
                  <p className="text-[10px] font-mono text-gray-400">By {log.actorEmail}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Quick Action Shortcuts */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          onClick={() => onNavigateTab('orders')}
          className="flex items-center justify-between p-4 bg-white border border-gray-200 rounded-2xl hover:border-emerald-300 hover:shadow-sm transition text-left"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <ShoppingBag size={20} />
            </div>
            <div>
              <p className="text-sm font-bold text-gray-900">Live Orders Pipeline</p>
              <p className="text-xs text-gray-500">Monitor shops, timeouts & riders</p>
            </div>
          </div>
          <ArrowRight size={16} className="text-gray-400" />
        </button>

        <button
          onClick={() => onNavigateTab('products')}
          className="flex items-center justify-between p-4 bg-white border border-gray-200 rounded-2xl hover:border-emerald-300 hover:shadow-sm transition text-left"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Plus size={20} />
            </div>
            <div>
              <p className="text-sm font-bold text-gray-900">Add / Manage Product</p>
              <p className="text-xs text-gray-500">Catalog, stock toggle & prices</p>
            </div>
          </div>
          <ArrowRight size={16} className="text-gray-400" />
        </button>

        <button
          onClick={() => onNavigateTab('riders')}
          className="flex items-center justify-between p-4 bg-white border border-gray-200 rounded-2xl hover:border-emerald-300 hover:shadow-sm transition text-left"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
              <Bike size={20} />
            </div>
            <div>
              <p className="text-sm font-bold text-gray-900">Add / Settle Rider</p>
              <p className="text-xs text-gray-500">Fleet ledger, commission & PINs</p>
            </div>
          </div>
          <ArrowRight size={16} className="text-gray-400" />
        </button>
      </div>

      {/* Operational Playbook */}
      <div className="bg-emerald-50/70 border border-emerald-200/80 p-5 rounded-3xl space-y-2">
        <h3 className="text-xs font-bold text-emerald-900 uppercase tracking-wider flex items-center gap-2">
          <AlertCircle size={16} className="text-emerald-700" />
          <span>Gozi Multi-Shop Fulfillment Flow</span>
        </h3>
        <p className="text-xs text-emerald-800 leading-relaxed font-medium">
          Orders route exclusively to active, open, accepting partner shops with stock. Each shop confirms and packs its own sub-order in the Shop Portal before rider handover, keeping Customer, Shop, Rider, and Admin dashboards synchronized in real time.
        </p>
      </div>
    </div>
  );
};
