'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Image from 'next/image';
import {
  LayoutDashboard,
  ShoppingBag,
  Bike,
  Grid3X3,
  Clock,
  Settings,
  LogOut,
  Volume2,
  VolumeX,
  Menu,
  X,
  Store,
  DollarSign,
  Layers,
  Package,
  Bell,
  CalendarCheck2,
  UtensilsCrossed,
  Tag,
  Activity
} from 'lucide-react';
import { AdminAuthProvider, useAdminAuth } from '@/lib/AdminAuthContext';
import { AdminLogin } from '@/components/admin/AdminLogin';
import { AdminErrorBoundary } from '@/components/admin/AdminErrorBoundary';
import { OverviewModule } from '@/components/admin/OverviewModule';
import { LiveOrdersModule } from '@/components/admin/LiveOrdersModule';
import { FoodManagementModule } from '@/components/admin/FoodManagementModule';
import { SectionsModule } from '@/components/admin/SectionsModule';
import { ProductsModule } from '@/components/admin/ProductsModule';
import { FinanceModule } from '@/components/admin/FinanceModule';
import { RidersModule } from '@/components/admin/RidersModule';
import { ShopsModule } from '@/components/admin/ShopsModule';
import { OrderHistoryModule } from '@/components/admin/OrderHistoryModule';
import { SettingsModule } from '@/components/admin/SettingsModule';
import { NotificationsModule } from '@/components/admin/NotificationsModule';
import { DailySettlementPanel } from '@/components/admin/DailySettlementPanel';
import { PromoCodesModule } from '@/components/admin/PromoCodesModule';
import { PerfMonitorModule } from '@/components/admin/PerfMonitorModule';
import { setPerfApp, recordRead } from '@/lib/perfMonitor';
import { LoadingBarProvider, useGlobalLoading } from '@/lib/loadingBar';
import { setAudioMuted, isAudioMuted, unlockAudio, playFiveSecondBuzzAlert } from '@/lib/soundAlert';
import { Rider } from '@/types';
import { FoodOrder } from '@/types/food';
import { sweepExpiredFoodOrders, sweepExpiredFoodRiderAcks } from '@/services/foodService';
import { collection, onSnapshot, doc, query, where, limit } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { seedDefaultGoziCatalog } from '@/services/catalogSeeder';

type TabId =
  | 'orders'
  | 'food'
  | 'overview'
  | 'shops'
  | 'sections'
  | 'products'
  | 'finance'
  | 'riders'
  | 'settlement'
  | 'promos'
  | 'notifications'
  | 'history'
  | 'perf'
  | 'settings';

interface TabItem {
  id: TabId;
  label: string;
  icon: React.ReactNode;
  group: 'primary' | 'secondary';
}

const TABS: TabItem[] = [
  { id: 'orders', label: 'Live Orders', icon: <ShoppingBag size={18} />, group: 'primary' },
  { id: 'food', label: 'Food Management', icon: <UtensilsCrossed size={18} />, group: 'primary' },
  { id: 'finance', label: 'Finance', icon: <DollarSign size={18} />, group: 'primary' },
  { id: 'shops', label: 'Partner Shops', icon: <Store size={18} />, group: 'primary' },
  { id: 'riders', label: 'Riders', icon: <Bike size={18} />, group: 'primary' },
  { id: 'overview', label: 'Overview KPIs', icon: <LayoutDashboard size={18} />, group: 'secondary' },
  { id: 'sections', label: 'Catalog & Categories', icon: <Layers size={18} />, group: 'secondary' },
  { id: 'products', label: 'Master Products', icon: <Package size={18} />, group: 'secondary' },
  { id: 'promos', label: 'Marketing · Promos', icon: <Tag size={18} />, group: 'secondary' },
  { id: 'notifications', label: 'Push Alerts', icon: <Bell size={18} />, group: 'secondary' },
  { id: 'history', label: 'Order History', icon: <Clock size={18} />, group: 'secondary' },
  { id: 'settlement', label: 'Daily Settlement', icon: <CalendarCheck2 size={18} />, group: 'secondary' },
  { id: 'perf', label: 'Perf & DB Monitor', icon: <Activity size={18} />, group: 'secondary' },
  { id: 'settings', label: 'Settings', icon: <Settings size={18} />, group: 'secondary' },
];

const AdminDashboard: React.FC = () => {
  const { adminStatus, logout } = useAdminAuth();
  const { startLoading, stopLoading } = useGlobalLoading();
  const [activeTab, setActiveTab] = useState<TabId>('orders');
  const [focusedShopId, setFocusedShopId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [muted, setMuted] = useState(false);

  // Global counts
  const [activeOrdersCount, setActiveOrdersCount] = useState(0);
  const [foodPendingApprovalCount, setFoodPendingApprovalCount] = useState(0);
  const [foodInterventionCount, setFoodInterventionCount] = useState(0);
  const [foodJumpTarget, setFoodJumpTarget] = useState<'pending_approval' | 'intervention' | null>(null);
  const [onlineRidersCount, setOnlineRidersCount] = useState(0);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [storeOpen, setStoreOpen] = useState(true);
  const seenFoodAlertIdsRef = React.useRef<Set<string>>(new Set());
  const foodInitDoneRef = React.useRef(false);
  const sentFoodOrdersRef = React.useRef<Array<{ id: string; deadlineMs: number }>>([]);
  const foodRiderPendingRef = React.useRef<Array<{ id: string; deadlineMs: number }>>([]);
  const foodActionTotal = foodPendingApprovalCount + foodInterventionCount;

  // 1. Subscribe to Riders (single shared stream reused by LiveOrders, Food, Finance, Settlement, Riders!)
  useEffect(() => {
    setPerfApp('admin');
    const unsub = onSnapshot(collection(db, 'riders'), (snap) => {
      recordRead('admin:riders', snap.size);
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as Rider[];
      setRiders(list);
      setOnlineRidersCount(list.filter((r) => r.status === 'online' && r.isActive).length);
    });
    return () => unsub();
  }, []);

  // 1b. Bounded global Food Orders watcher (pending admin approval, waiting on restaurant, needs intervention)
  useEffect(() => {
    const qFood = query(
      collection(db, 'foodOrders'),
      where('status', 'in', [
        'pending_confirmation',
        'sent_to_restaurant',
        'awaiting_admin_intervention',
        'rider_assigned',
      ]),
      limit(30)
    );
    const unsub = onSnapshot(
      qFood,
      (snap) => {
        recordRead('admin:foodOrdersActive', snap.size);
        let pendingCount = 0;
        let interventionCount = 0;
        const sentList: Array<{ id: string; deadlineMs: number }> = [];
        const riderAckList: Array<{ id: string; deadlineMs: number }> = [];
        let shouldBuzz = false;

        snap.docs.forEach((d) => {
          const f = d.data() as any;
          if (f.status === 'pending_confirmation') {
            pendingCount++;
            const alertKey = `pending:${d.id}`;
            if (!seenFoodAlertIdsRef.current.has(alertKey)) {
              seenFoodAlertIdsRef.current.add(alertKey);
              if (foodInitDoneRef.current) shouldBuzz = true;
            }
          } else if (f.status === 'awaiting_admin_intervention' || f.requiresAdminIntervention) {
            interventionCount++;
            const alertKey = `intervention:${d.id}`;
            if (!seenFoodAlertIdsRef.current.has(alertKey)) {
              seenFoodAlertIdsRef.current.add(alertKey);
              if (foodInitDoneRef.current) shouldBuzz = true;
            }
          } else if (f.status === 'sent_to_restaurant') {
            const ms = f.acceptanceDeadlineAt ? Date.parse(f.acceptanceDeadlineAt) : NaN;
            if (Number.isFinite(ms)) sentList.push({ id: d.id, deadlineMs: ms });
          } else if (f.status === 'rider_assigned' && !f.riderAckedAt && !f.pickupOtpVerified) {
            const ms = f.riderAckDeadlineAt ? Date.parse(f.riderAckDeadlineAt) : NaN;
            if (Number.isFinite(ms)) riderAckList.push({ id: d.id, deadlineMs: ms });
          }
        });

        sentFoodOrdersRef.current = sentList;
        foodRiderPendingRef.current = riderAckList;
        setFoodPendingApprovalCount(pendingCount);
        setFoodInterventionCount(interventionCount);
        foodInitDoneRef.current = true;
        if (shouldBuzz) {
          playFiveSecondBuzzAlert();
        }
      },
      (err) => {
        console.warn('Global foodOrders watcher error:', err);
      }
    );

    // Zero-idle-read 1-minute acceptance timeout sweepers (both restaurants & assigned food riders)
    const timer = setInterval(() => {
      const now = Date.now();
      const expiredIds = sentFoodOrdersRef.current
        .filter((item) => now > item.deadlineMs)
        .map((item) => item.id);
      if (expiredIds.length > 0) {
        void sweepExpiredFoodOrders(expiredIds);
      }
      const expiredRiderIds = foodRiderPendingRef.current
        .filter((item) => now > item.deadlineMs)
        .map((item) => item.id);
      if (expiredRiderIds.length > 0) {
        void sweepExpiredFoodRiderAcks(expiredRiderIds);
      }
    }, 10000);

    return () => {
      unsub();
      clearInterval(timer);
    };
  }, []);

  // 2. Subscribe to store settings
  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'settings', 'appConfig'), (snap) => {
      recordRead('admin:appConfig', 1);
      if (snap.exists()) {
        setStoreOpen(snap.data().isStoreOpen ?? true);
      }
    });
    return () => unsub();
  }, []);

  const handleToggleMute = () => {
    const newMuted = !muted;
    setMuted(newMuted);
    setAudioMuted(newMuted);
    if (!newMuted) {
      unlockAudio();
    }
  };

  const handleTabChange = (tabId: TabId) => {
    startLoading();
    try {
      setActiveTab(tabId);
      if (tabId !== 'shops') {
        setFocusedShopId(null);
      }
      setSidebarOpen(false);
    } finally {
      setTimeout(() => stopLoading(), 180);
    }
  };

  const handleOpenShopFromOrder = (shopId: string) => {
    setFocusedShopId(shopId);
    setActiveTab('shops');
    setSidebarOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Sidebar Overlay (Mobile) */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden backdrop-blur-sm"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Main Sidebar Navigation */}
      <aside
        className={`fixed z-50 top-0 left-0 h-full w-64 bg-white border-r border-gray-200/80 flex flex-col transition-transform lg:translate-x-0 lg:static lg:z-auto shadow-sm ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand */}
        <div className="p-5 border-b border-gray-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl overflow-hidden relative shrink-0 shadow-sm border border-emerald-500/20">
              <Image src="/gozi-logo.png" alt="Gozi" fill className="object-cover" priority />
            </div>
            <div>
              <h1 className="text-sm font-black text-gray-900 tracking-tight">Gozi Operations</h1>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className={`w-2 h-2 rounded-full ${storeOpen ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`} />
                <span className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">
                  {storeOpen ? 'Hetauda Hub Live' : 'Store Closed'}
                </span>
              </div>
            </div>
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="p-1 rounded-lg hover:bg-gray-100 lg:hidden text-gray-400"
          >
            <X size={18} />
          </button>
        </div>

        {/* Navigation Tabs */}
        <nav className="flex-1 py-4 px-3 space-y-4 overflow-y-auto">
          <div className="space-y-1">
            <p className="px-3 pb-1 text-[10px] font-black uppercase tracking-wider text-gray-400">
              Main Operations
            </p>
            {TABS.filter((t) => t.group === 'primary').map((tab) => (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-xs font-bold transition-all ${
                  activeTab === tab.id
                    ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
                    : 'text-gray-700 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                <span className={activeTab === tab.id ? 'text-white' : 'text-gray-400'}>
                  {tab.icon}
                </span>
                <span className="truncate">{tab.label}</span>
                {tab.id === 'orders' && activeOrdersCount > 0 && (
                  <span
                    className={`ml-auto px-2 py-0.5 text-[10px] font-black rounded-full ${
                      activeTab === 'orders'
                        ? 'bg-white text-emerald-700'
                        : 'bg-amber-500 text-white animate-pulse'
                    }`}
                  >
                    {activeOrdersCount}
                  </span>
                )}
                {tab.id === 'food' && foodActionTotal > 0 && (
                  <span
                    className={`ml-auto px-2 py-0.5 text-[10px] font-black rounded-full ${
                      activeTab === 'food'
                        ? 'bg-white text-orange-700'
                        : 'bg-red-600 text-white animate-pulse'
                    }`}
                  >
                    {foodActionTotal}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="pt-2 border-t border-gray-100 space-y-1">
            <p className="px-3 pb-1 text-[10px] font-black uppercase tracking-wider text-gray-400">
              Catalog & Settings
            </p>
            {TABS.filter((t) => t.group === 'secondary').map((tab) => (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[11px] font-bold transition-all ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                <span className={activeTab === tab.id ? 'text-white' : 'text-gray-400'}>
                  {tab.icon}
                </span>
                <span className="truncate">{tab.label}</span>
              </button>
            ))}
          </div>
        </nav>

        {/* Sidebar Footer */}
        <div className="p-4 border-t border-gray-100 space-y-3 bg-gray-50/50">
          {/* Sound Alarm Quick Toggle */}
          <button
            onClick={handleToggleMute}
            className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-bold transition shadow-2xs ${
              muted
                ? 'bg-red-50 text-red-700 border border-red-200'
                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
            }`}
          >
            <span className="flex items-center gap-2">
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
              <span>5s Buzzer Alert</span>
            </span>
            <span className="text-[10px] uppercase font-black">{muted ? 'Muted' : 'Active'}</span>
          </button>

          {/* User Email & Sign Out */}
          <div className="flex items-center justify-between pt-1">
            <div className="min-w-0 pr-2">
              <p className="text-xs font-bold text-gray-900 truncate">{adminStatus?.email}</p>
              <p className="text-[10px] text-emerald-700 font-black uppercase tracking-wider">
                {adminStatus?.role || 'Admin'}
              </p>
            </div>
            <button
              onClick={logout}
              className="p-2 rounded-xl text-gray-400 hover:text-red-600 hover:bg-red-50 transition"
              title="Sign Out"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 flex flex-col">
        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-30 bg-white border-b border-gray-200 px-4 py-3.5 flex items-center justify-between lg:hidden shadow-xs">
          <button
            onClick={() => setSidebarOpen(true)}
            className="p-1.5 rounded-xl hover:bg-gray-100 text-gray-700"
          >
            <Menu size={20} />
          </button>
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-black text-gray-900">
              {TABS.find((t) => t.id === activeTab)?.label}
            </h2>
            {activeOrdersCount > 0 && (
              <span className="px-1.5 py-0.2 bg-amber-500 text-white rounded-full text-[10px] font-black">
                {activeOrdersCount}
              </span>
            )}
            {foodActionTotal > 0 && (
              <span className="px-1.5 py-0.2 bg-red-600 text-white rounded-full text-[10px] font-black animate-pulse">
                {foodActionTotal}F
              </span>
            )}
          </div>
          <button
            onClick={handleToggleMute}
            className="p-1.5 rounded-xl hover:bg-gray-100 text-emerald-600"
          >
            {muted ? <VolumeX size={18} className="text-red-500" /> : <Volume2 size={18} />}
          </button>
        </header>

        {/* Dynamic Page Component with Error Boundaries */}
        <div className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {foodActionTotal > 0 && activeTab !== 'food' && (
            <div className="mb-4 px-4 py-3 rounded-2xl bg-orange-50 border border-orange-300 flex flex-wrap items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-2.5 text-xs font-bold text-orange-950">
                <UtensilsCrossed size={16} className="text-orange-600 shrink-0" />
                <span>
                  {foodPendingApprovalCount > 0
                    ? `${foodPendingApprovalCount} food order(s) waiting for Admin approval`
                    : ''}
                  {foodPendingApprovalCount > 0 && foodInterventionCount > 0 ? ' · ' : ''}
                  {foodInterventionCount > 0
                    ? `${foodInterventionCount} food order(s) need Admin Action (restaurant missed 1-min window or rejected)`
                    : ''}
                </span>
              </div>
              <button
                onClick={() => {
                  setFoodJumpTarget(foodPendingApprovalCount > 0 ? 'pending_approval' : 'intervention');
                  setActiveTab('food');
                }}
                className="px-3.5 py-1.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black transition shrink-0"
              >
                Review Food Orders
              </button>
            </div>
          )}

          {activeTab === 'orders' && (
            <AdminErrorBoundary moduleName="Live Orders">
              <LiveOrdersModule
                riders={riders}
                onActiveCountChange={setActiveOrdersCount}
                onOpenShop={handleOpenShopFromOrder}
              />
            </AdminErrorBoundary>
          )}

          {activeTab === 'overview' && (
            <AdminErrorBoundary moduleName="Executive Dashboard">
              <OverviewModule
                activeOrdersCount={activeOrdersCount}
                onlineRidersCount={onlineRidersCount}
                onNavigateTab={(tab) => {
                  if (tab === 'orders') setActiveTab('orders');
                  else if (tab === 'products') setActiveTab('products');
                  else if (tab === 'riders') setActiveTab('riders');
                  else if (tab === 'sections') setActiveTab('sections');
                  else if (tab === 'finance') setActiveTab('finance');
                }}
              />
            </AdminErrorBoundary>
          )}

          {activeTab === 'shops' && (
            <AdminErrorBoundary moduleName="Partner Shops">
              <ShopsModule
                initialShopId={focusedShopId}
                onClearInitialShop={() => setFocusedShopId(null)}
              />
            </AdminErrorBoundary>
          )}

          {activeTab === 'food' && (
            <AdminErrorBoundary moduleName="Food Management">
              <FoodManagementModule
                riders={riders}
                initialSubTab={foodJumpTarget ? 'orders' : undefined}
                initialOrderFilter={foodJumpTarget || undefined}
                onJumpConsumed={() => setFoodJumpTarget(null)}
              />
            </AdminErrorBoundary>
          )}

          {activeTab === 'sections' && (
            <AdminErrorBoundary moduleName="Sections & Categories">
              <SectionsModule />
            </AdminErrorBoundary>
          )}

          {activeTab === 'products' && (
            <AdminErrorBoundary moduleName="Products & Stock">
              <ProductsModule />
            </AdminErrorBoundary>
          )}

          {activeTab === 'finance' && (
            <AdminErrorBoundary moduleName="Finance & Profit">
              <FinanceModule riders={riders} />
            </AdminErrorBoundary>
          )}

          {activeTab === 'promos' && (
            <AdminErrorBoundary moduleName="Marketing · Promo Codes">
              <PromoCodesModule />
            </AdminErrorBoundary>
          )}

          {activeTab === 'riders' && (
            <AdminErrorBoundary moduleName="Riders & Ledger">
              <RidersModule ridersProp={riders} onOnlineCountChange={setOnlineRidersCount} />
            </AdminErrorBoundary>
          )}

          {activeTab === 'settlement' && (
            <AdminErrorBoundary moduleName="Daily Settlement">
              <DailySettlementPanel ridersProp={riders} />
            </AdminErrorBoundary>
          )}

          {activeTab === 'perf' && (
            <AdminErrorBoundary moduleName="Perf & DB Monitor">
              <PerfMonitorModule />
            </AdminErrorBoundary>
          )}

          {activeTab === 'notifications' && (
            <AdminErrorBoundary moduleName="Push Alerts">
              <NotificationsModule />
            </AdminErrorBoundary>
          )}

          {activeTab === 'history' && (
            <AdminErrorBoundary moduleName="Order History">
              <OrderHistoryModule />
            </AdminErrorBoundary>
          )}

          {activeTab === 'settings' && (
            <AdminErrorBoundary moduleName="Store Settings">
              <SettingsModule />
            </AdminErrorBoundary>
          )}
        </div>
      </main>
    </div>
  );
};

const AdminPageInner: React.FC = () => {
  const { user, adminStatus, loading } = useAdminAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-3 border-emerald-200 border-t-emerald-600 rounded-full animate-spin mx-auto" />
          <p className="text-xs text-gray-500 font-bold uppercase tracking-wider">
            Authenticating Gozi Admin...
          </p>
        </div>
      </div>
    );
  }

  if (!user || !adminStatus?.authorized) {
    return (
      <AdminLogin
        onLoginSuccess={() => {}}
        initialError={adminStatus?.error}
      />
    );
  }

  return <AdminDashboard />;
};

export default function AdminPage() {
  return (
    <LoadingBarProvider>
      <AdminAuthProvider>
        <AdminPageInner />
      </AdminAuthProvider>
    </LoadingBarProvider>
  );
}
