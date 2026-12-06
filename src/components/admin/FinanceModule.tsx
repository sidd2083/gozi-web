'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Calendar,
  Package,
  ChevronLeft,
  ChevronRight,
  Store,
  Bike,
  Clock,
  Layers,
} from 'lucide-react';
import { doc, getDoc, collection, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { formatRs, toSafeNumber } from '@/lib/numberUtils';
import { isOrderActive } from '@/lib/orderStateMachine';
import {
  DailyAnalytics,
  GlobalAnalytics,
  Order,
  Rider,
  Shop,
  ShopLedgerEntry,
  SoldProductDailySummary,
  SubOrder,
} from '@/types';

function formatDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const FinanceModule: React.FC = () => {
  const [selectedDate, setSelectedDate] = useState<string>(formatDateInput(new Date()));
  const [dailyData, setDailyData] = useState<DailyAnalytics | null>(null);
  const [globalData, setGlobalData] = useState<GlobalAnalytics>({
    allTimeOrders: 0,
    allTimeDelivered: 0,
    allTimeRevenue: 0,
    allTimeProfit: 0,
    allTimePiecesSold: 0,
  });
  const [orders, setOrders] = useState<Order[]>([]);
  const [subOrders, setSubOrders] = useState<SubOrder[]>([]);
  const [shops, setShops] = useState<Shop[]>([]);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<ShopLedgerEntry[]>([]);
  const [isLoadingDate, setIsLoadingDate] = useState(false);

  // 1. Fetch authoritative collections & global analytics
  useEffect(() => {
    const fetchAll = async () => {
      try {
        const [gSnap, ordSnap, subSnap, shopSnap, riderSnap, ledSnap] = await Promise.all([
          getDoc(doc(db, 'analytics', 'global')),
          getDocs(collection(db, 'orders')),
          getDocs(collection(db, 'subOrders')),
          getDocs(collection(db, 'shops')),
          getDocs(collection(db, 'riders')),
          getDocs(collection(db, 'shopLedger')),
        ]);
        if (gSnap.exists()) setGlobalData(gSnap.data() as GlobalAnalytics);
        setOrders(ordSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as Order)));
        setSubOrders(subSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as SubOrder)));
        setShops(shopSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as Shop)));
        setRiders(riderSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as Rider)));
        setLedgerEntries(
          ledSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as ShopLedgerEntry))
        );
      } catch (err) {
        console.error('Error fetching analytics:', err);
      }
    };
    fetchAll();
  }, []);

  // 2. Fetch Selected Date Analytics
  useEffect(() => {
    const fetchDay = async () => {
      try {
        setIsLoadingDate(true);
        const snap = await getDoc(doc(db, 'analytics', `daily_${selectedDate}`));
        if (snap.exists()) {
          setDailyData(snap.data() as DailyAnalytics);
        } else {
          setDailyData({
            date: selectedDate,
            totalOrders: 0,
            deliveredOrders: 0,
            cancelledOrders: 0,
            totalRevenue: 0,
            totalDeliveryFees: 0,
            totalProfit: 0,
            totalPiecesSold: 0,
            productsSold: {},
          });
        }
      } catch (err) {
        console.error('Error fetching daily analytics:', err);
      } finally {
        setIsLoadingDate(false);
      }
    };
    fetchDay();
  }, [selectedDate]);

  const handleShiftDate = (days: number) => {
    const current = new Date(selectedDate);
    current.setDate(current.getDate() + days);
    setSelectedDate(formatDateInput(current));
  };

  // Authoritative operational & financial metrics computed from backend records
  const opsAnalytics = useMemo(() => {
    const todayStr = formatDateInput(new Date());
    const totalOrders = orders.length;
    const ordersToday = orders.filter((o) => (o.createdAt || '').startsWith(todayStr)).length;
    const deliveredOrders = orders.filter((o) => o.status === 'delivered').length;
    const cancelledOrders = orders.filter((o) => o.status === 'cancelled').length;
    const failedOrders = orders.filter(
      (o) =>
        o.status === 'failed' ||
        o.status === 'rejected' ||
        o.status === 'needs_admin_intervention'
    ).length;
    const pendingOrders = orders.filter((o) => isOrderActive(o.status)).length;

    // Average durations (in minutes)
    const acceptDurations: number[] = [];
    const prepDurations: number[] = [];
    for (const s of subOrders) {
      if (s.createdAt && s.acceptedAt) {
        const mins = (new Date(s.acceptedAt).getTime() - new Date(s.createdAt).getTime()) / 60000;
        if (mins >= 0 && mins < 600) acceptDurations.push(mins);
      }
      if (s.acceptedAt && s.packedAt) {
        const mins = (new Date(s.packedAt).getTime() - new Date(s.acceptedAt).getTime()) / 60000;
        if (mins >= 0 && mins < 600) prepDurations.push(mins);
      }
    }

    const deliveryDurations: number[] = [];
    for (const o of orders) {
      if (o.status === 'delivered' && o.createdAt && o.deliveredAt) {
        const dAt =
          typeof o.deliveredAt === 'string'
            ? o.deliveredAt
            : o.deliveredAt?.toDate?.()?.toISOString?.() || '';
        if (dAt) {
          const mins = (new Date(dAt).getTime() - new Date(o.createdAt).getTime()) / 60000;
          if (mins >= 0 && mins < 600) deliveryDurations.push(mins);
        }
      }
    }

    const avg = (arr: number[]) =>
      arr.length > 0 ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null;

    // Category breakdown
    const categoryMap = new Map<string, { name: string; orders: number; revenue: number }>();
    for (const o of orders) {
      if (o.status === 'cancelled' || o.status === 'failed') continue;
      const seenCatsInOrder = new Set<string>();
      for (const item of o.items || []) {
        const catKey = item.categoryId || 'uncategorized';
        const catName = item.categoryName || item.categoryId || 'General';
        const cur = categoryMap.get(catKey) || { name: catName, orders: 0, revenue: 0 };
        if (!seenCatsInOrder.has(catKey)) {
          cur.orders += 1;
          seenCatsInOrder.add(catKey);
        }
        cur.revenue += toSafeNumber(item.price, 0) * toSafeNumber(item.qty, 1);
        categoryMap.set(catKey, cur);
      }
    }

    // Shop breakdown & rejection rate
    const shopStats = shops.map((s) => {
      const sSubs = subOrders.filter((sub) => sub.shopId === s.id);
      const totalAssigned = sSubs.length;
      const rejected = sSubs.filter((sub) => sub.status === 'REJECTED').length;
      const delivered = sSubs.filter((sub) => sub.status === 'DELIVERED').length;
      const commissionEarned = ledgerEntries
        .filter((l) => l.shopId === s.id && l.type === 'ORDER_DELIVERED')
        .reduce((sum, l) => sum + toSafeNumber(l.commissionDeducted, 0), 0);
      const rejectionRate =
        totalAssigned > 0 ? Math.round((rejected / totalAssigned) * 1000) / 10 : 0;
      return {
        id: s.id,
        name: s.name,
        totalAssigned,
        delivered,
        rejected,
        rejectionRate,
        grossSales: toSafeNumber(s.grossSales, 0),
        commissionEarned,
      };
    });

    const totalCommission = ledgerEntries
      .filter((l) => l.type === 'ORDER_DELIVERED')
      .reduce((sum, l) => sum + toSafeNumber(l.commissionDeducted, 0), 0);
    const totalDeliveredRevenue = orders
      .filter((o) => o.status === 'delivered')
      .reduce((sum, o) => sum + toSafeNumber(o.bill?.grandTotal, 0), 0);

    return {
      totalOrders,
      ordersToday,
      deliveredOrders,
      cancelledOrders,
      failedOrders,
      pendingOrders,
      avgAcceptMins: avg(acceptDurations),
      avgPrepMins: avg(prepDurations),
      avgDeliveryMins: avg(deliveryDurations),
      categories: Array.from(categoryMap.values()).sort((a, b) => b.revenue - a.revenue),
      shopStats: shopStats.sort((a, b) => b.totalAssigned - a.totalAssigned),
      totalCommission,
      totalDeliveredRevenue,
    };
  }, [orders, subOrders, shops, ledgerEntries]);

  const productsList: SoldProductDailySummary[] = dailyData?.productsSold
    ? Object.values(dailyData.productsSold).sort((a, b) => b.qty - a.qty)
    : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white p-5 rounded-3xl border border-gray-200/80 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-gray-900">
            Operational & Financial Analytics
          </h2>
          <p className="text-xs text-gray-500 mt-1">
            Authoritative backend metrics across orders, shops, riders, and ledger commissions
          </p>
        </div>

        <div className="flex items-center gap-2 bg-gray-50 p-1.5 rounded-2xl border border-gray-200">
          <button
            onClick={() => handleShiftDate(-1)}
            className="p-1.5 rounded-xl hover:bg-gray-200 text-gray-600 transition"
          >
            <ChevronLeft size={16} />
          </button>
          <div className="flex items-center gap-2 px-2">
            <Calendar size={14} className="text-emerald-700" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="bg-transparent text-xs font-bold text-gray-900 focus:outline-none cursor-pointer"
            />
          </div>
          <button
            onClick={() => handleShiftDate(1)}
            className="p-1.5 rounded-xl hover:bg-gray-200 text-gray-600 transition"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {/* Authoritative Order & Speed KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-gray-200">
          <span className="text-[10px] font-bold text-gray-400 uppercase">Total Orders</span>
          <p className="text-2xl font-black text-gray-900 mt-1">{opsAnalytics.totalOrders}</p>
          <p className="text-[11px] text-gray-500">{opsAnalytics.ordersToday} today</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-gray-200">
          <span className="text-[10px] font-bold text-emerald-600 uppercase">Delivered</span>
          <p className="text-2xl font-black text-emerald-700 mt-1">
            {opsAnalytics.deliveredOrders}
          </p>
          <p className="text-[11px] text-gray-500">Active: {opsAnalytics.pendingOrders}</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-gray-200">
          <span className="text-[10px] font-bold text-red-500 uppercase">Cancelled / Failed</span>
          <p className="text-2xl font-black text-red-600 mt-1">
            {opsAnalytics.cancelledOrders} / {opsAnalytics.failedOrders}
          </p>
          <p className="text-[11px] text-gray-500">Authoritative count</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-gray-200">
          <span className="text-[10px] font-bold text-gray-400 uppercase flex items-center gap-1">
            <Clock size={11} /> Avg Shop Accept
          </span>
          <p className="text-2xl font-black text-gray-900 mt-1">
            {opsAnalytics.avgAcceptMins !== null ? `${opsAnalytics.avgAcceptMins}m` : '—'}
          </p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-gray-200">
          <span className="text-[10px] font-bold text-gray-400 uppercase flex items-center gap-1">
            <Clock size={11} /> Avg Prep Time
          </span>
          <p className="text-2xl font-black text-gray-900 mt-1">
            {opsAnalytics.avgPrepMins !== null ? `${opsAnalytics.avgPrepMins}m` : '—'}
          </p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-gray-200">
          <span className="text-[10px] font-bold text-gray-400 uppercase flex items-center gap-1">
            <Clock size={11} /> Avg Delivery
          </span>
          <p className="text-2xl font-black text-gray-900 mt-1">
            {opsAnalytics.avgDeliveryMins !== null ? `${opsAnalytics.avgDeliveryMins}m` : '—'}
          </p>
        </div>
      </div>

      {/* Revenue & Commission Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-3xl border border-gray-200/80 shadow-sm space-y-1">
          <span className="text-[10px] font-bold text-gray-400 uppercase">
            Delivered Gross Revenue
          </span>
          <p className="text-2xl font-black text-gray-900">
            {formatRs(Math.max(opsAnalytics.totalDeliveredRevenue, globalData.allTimeRevenue))}
          </p>
          <p className="text-[11px] text-gray-500">
            {opsAnalytics.deliveredOrders} Delivered Orders
          </p>
        </div>

        <div className="bg-white p-5 rounded-3xl border border-gray-200/80 shadow-sm space-y-1">
          <span className="text-[10px] font-bold text-emerald-600 uppercase">
            Platform Commissions (Ledger)
          </span>
          <p className="text-2xl font-black text-emerald-700">
            {formatRs(opsAnalytics.totalCommission)}
          </p>
          <p className="text-[11px] text-emerald-600 font-semibold">
            From {ledgerEntries.length} shop ledger entries
          </p>
        </div>

        <div className="bg-white p-5 rounded-3xl border border-gray-200/80 shadow-sm space-y-1">
          <span className="text-[10px] font-bold text-gray-400 uppercase">
            Lifetime Net Profit (Tracked)
          </span>
          <p className="text-2xl font-black text-blue-600">
            {formatRs(globalData.allTimeProfit)}
          </p>
          <p className="text-[11px] text-gray-500">
            {(globalData.allTimePiecesSold || 0).toLocaleString()} pcs sold
          </p>
        </div>

        <div className="bg-white p-5 rounded-3xl border border-gray-200/80 shadow-sm space-y-1">
          <span className="text-[10px] font-bold text-gray-400 uppercase">
            Fleet Rider Earnings
          </span>
          <p className="text-2xl font-black text-gray-900">
            {formatRs(riders.reduce((s, r) => s + toSafeNumber(r.totalEarnings, 0), 0))}
          </p>
          <p className="text-[11px] text-gray-500">{riders.length} registered riders</p>
        </div>
      </div>

      {/* Shop Performance & Rejection Rate + Category Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-3xl border border-gray-200 p-5 space-y-3">
          <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
            <Store size={16} className="text-[#25A689]" />
            <span>Orders & Rejection Rate by Shop</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-500 font-bold">
                <tr>
                  <th className="py-2 px-3">Shop</th>
                  <th className="py-2 px-2 text-center">Assigned</th>
                  <th className="py-2 px-2 text-center">Delivered</th>
                  <th className="py-2 px-2 text-center">Reject %</th>
                  <th className="py-2 px-3 text-right">Commission</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {opsAnalytics.shopStats.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-gray-400">
                      No partner shops recorded yet.
                    </td>
                  </tr>
                ) : (
                  opsAnalytics.shopStats.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2 px-3 font-bold text-gray-900">{s.name}</td>
                      <td className="py-2 px-2 text-center">{s.totalAssigned}</td>
                      <td className="py-2 px-2 text-center text-emerald-700 font-bold">
                        {s.delivered}
                      </td>
                      <td className="py-2 px-2 text-center font-bold text-red-600">
                        {s.rejectionRate}%
                      </td>
                      <td className="py-2 px-3 text-right font-bold">
                        {formatRs(s.commissionEarned)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded-3xl border border-gray-200 p-5 space-y-3">
          <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
            <Layers size={16} className="text-[#F26A1B]" />
            <span>Orders by Category & Rider Performance</span>
          </h3>

          <div className="space-y-2 max-h-40 overflow-y-auto text-xs">
            {opsAnalytics.categories.length === 0 ? (
              <p className="text-gray-400 py-3 text-center">No category order data yet.</p>
            ) : (
              opsAnalytics.categories.map((c, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between py-1.5 border-b border-gray-100"
                >
                  <span className="font-bold text-gray-800">{c.name}</span>
                  <span className="text-gray-600">
                    {c.orders} orders • <strong>{formatRs(c.revenue)}</strong>
                  </span>
                </div>
              ))
            )}
          </div>

          <h4 className="text-xs font-black text-gray-700 uppercase pt-2 flex items-center gap-1.5">
            <Bike size={14} className="text-purple-600" />
            <span>Rider Performance</span>
          </h4>
          <div className="space-y-1.5 max-h-36 overflow-y-auto text-xs">
            {riders.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between py-1.5 border-b border-gray-100"
              >
                <span className="font-bold text-gray-800">
                  {r.name} ({r.status})
                </span>
                <span className="text-gray-600">
                  {r.totalDeliveries || 0} deliv. •{' '}
                  <strong>{formatRs(r.totalEarnings)}</strong>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Selected Day Snapshot */}
      <div className="bg-white rounded-3xl border border-gray-200/80 p-6 shadow-sm space-y-5">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h3 className="text-base font-black text-gray-900">
              Daily Snapshot for <span className="text-emerald-700">{selectedDate}</span>
            </h3>
          </div>
          {isLoadingDate && (
            <span className="text-xs text-emerald-600 font-bold animate-pulse">Loading...</span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-gray-50 p-4 rounded-2xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase">Orders Completed</span>
            <p className="text-xl font-black text-gray-900 mt-1">
              {dailyData?.deliveredOrders || 0}
            </p>
          </div>
          <div className="bg-gray-50 p-4 rounded-2xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase">Pieces Sold</span>
            <p className="text-xl font-black text-gray-900 mt-1">
              {dailyData?.totalPiecesSold || 0} pcs
            </p>
          </div>
          <div className="bg-gray-50 p-4 rounded-2xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase">Gross Sales</span>
            <p className="text-xl font-black text-gray-900 mt-1">
              Rs. {(dailyData?.totalRevenue || 0).toLocaleString()}
            </p>
          </div>
          <div className="bg-emerald-50/80 border border-emerald-200 p-4 rounded-2xl">
            <span className="text-[10px] font-bold text-emerald-800 uppercase">Net Profit</span>
            <p className="text-xl font-black text-emerald-700 mt-1">
              Rs. {(dailyData?.totalProfit || 0).toLocaleString()}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="text-xs font-black text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
            <Package size={14} className="text-emerald-600" />
            <span>Product Breakdown for {selectedDate}</span>
          </h4>
          <div className="border border-gray-200 rounded-2xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 text-gray-500 font-bold border-b">
                <tr>
                  <th className="py-2.5 px-4 text-left">Product ID</th>
                  <th className="py-2.5 px-4 text-left">Product Name</th>
                  <th className="py-2.5 px-4 text-center">Pieces Sold</th>
                  <th className="py-2.5 px-4 text-right">Revenue</th>
                  <th className="py-2.5 px-4 text-right">Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {productsList.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-gray-400 font-medium">
                      No delivered orders recorded on {selectedDate}.
                    </td>
                  </tr>
                ) : (
                  productsList.map((p, idx) => (
                    <tr key={idx}>
                      <td className="py-2.5 px-4 font-mono font-bold text-gray-600">
                        {p.productId}
                      </td>
                      <td className="py-2.5 px-4 font-bold text-gray-900">{p.name}</td>
                      <td className="py-2.5 px-4 text-center font-black">{p.qty}</td>
                      <td className="py-2.5 px-4 text-right font-bold">
                        Rs. {p.revenue.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-black text-emerald-700">
                        Rs. {p.profit.toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
