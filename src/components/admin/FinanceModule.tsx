'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  BarChart3,
  Bike,
  CheckCircle2,
  Download,
  RefreshCw,
  Store,
  Wallet,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  runTransaction,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { trackedQuery } from '@/lib/perfMonitor';
import { formatRs, toSafeNumber } from '@/lib/numberUtils';
import { verifyCashDepositTx } from '@/services/riderOpsService';
import {
  Rider,
  RiderCashLedgerEntry,
  RiderFinancialLedgerEntry,
  Shop,
  ShopLedgerEntry,
  SubOrder,
} from '@/types';

type FinanceTab = 'reports' | 'shops' | 'rider_earnings' | 'remittances';
type DateRangeFilter = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'exact' | 'range' | 'all';

function todayIsoDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

interface FinanceModuleProps {
  riders?: Rider[];
}

export const FinanceModule: React.FC<FinanceModuleProps> = ({ riders: ridersProp }) => {
  const [tab, setTab] = useState<FinanceTab>('reports');
  const [range, setRange] = useState<DateRangeFilter>('today');
  const [exactDate, setExactDate] = useState(todayIsoDate());
  const [customStart, setCustomStart] = useState(todayIsoDate());
  const [customEnd, setCustomEnd] = useState(todayIsoDate());
  const [shops, setShops] = useState<Shop[]>([]);
  const [localRiders, setLocalRiders] = useState<Rider[]>([]);
  const riders = ridersProp ?? localRiders;
  const [shopLedger, setShopLedger] = useState<ShopLedgerEntry[]>([]);
  const [riderFinLedger, setRiderFinLedger] = useState<RiderFinancialLedgerEntry[]>([]);
  const [riderCashLedger, setRiderCashLedger] = useState<RiderCashLedgerEntry[]>([]);
  const [deliveredSubs, setDeliveredSubs] = useState<SubOrder[]>([]);
  const [loadingFinance, setLoadingFinance] = useState(false);
  const [banner, setBanner] = useState('');

  // Partial Settlement Modal
  const [settleShop, setSettleShop] = useState<Shop | null>(null);
  const [settleShopAmt, setSettleShopAmt] = useState('');
  const [settleRider, setSettleRider] = useState<Rider | null>(null);
  const [settleRiderAmt, setSettleRiderAmt] = useState('');
  const [saving, setSaving] = useState(false);

  // One-shot bounded fetches instead of 6 permanent live listeners (reuses riders prop!)
  const loadFinanceData = async () => {
    setLoadingFinance(true);
    try {
      const [shSnap, slSnap, rflSnap, rclSnap, subSnap, rSnap] = await Promise.all([
        trackedQuery('finance:shops', () => getDocs(query(collection(db, 'shops'), limit(100))), (s) => s.size),
        trackedQuery('finance:shopLedger', () => getDocs(query(collection(db, 'shopLedger'), orderBy('createdAt', 'desc'), limit(120))), (s) => s.size),
        trackedQuery('finance:riderFinLedger', () => getDocs(query(collection(db, 'riderFinancialLedger'), orderBy('createdAt', 'desc'), limit(120))), (s) => s.size),
        trackedQuery('finance:riderCashLedger', () => getDocs(query(collection(db, 'riderCashLedger'), orderBy('createdAt', 'desc'), limit(120))), (s) => s.size),
        trackedQuery('finance:subOrders', () => getDocs(query(collection(db, 'subOrders'), orderBy('createdAt', 'desc'), limit(150))), (s) => s.size),
        ridersProp ? Promise.resolve(null) : trackedQuery('finance:riders', () => getDocs(query(collection(db, 'riders'), limit(100))), (s) => s.size),
      ]);
      setShops(shSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Shop, 'id'>) })));
      if (rSnap) {
        setLocalRiders(rSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Rider, 'id'>) })));
      }
      setShopLedger(slSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ShopLedgerEntry, 'id'>) })));
      setRiderFinLedger(rflSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RiderFinancialLedgerEntry, 'id'>) })));
      setRiderCashLedger(rclSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RiderCashLedgerEntry, 'id'>) })));
      setDeliveredSubs(
        subSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SubOrder, 'id'>) }))
          .filter((sub) => sub.status === 'DELIVERED')
      );
    } finally {
      setLoadingFinance(false);
    }
  };

  useEffect(() => {
    loadFinanceData();
  }, []);

  const dateWindow = useMemo(() => {
    const today = todayIsoDate();
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
    if (range === 'today') return { start: today, end: today };
    if (range === 'yesterday') return { start: yesterday, end: yesterday };
    if (range === '7d') return { start: new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10), end: today };
    if (range === '30d') return { start: new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10), end: today };
    if (range === 'month') return { start: `${today.slice(0, 7)}-01`, end: today };
    if (range === 'exact') return { start: exactDate, end: exactDate };
    if (range === 'range') return { start: customStart || '2000-01-01', end: customEnd || '2099-12-31' };
    return { start: '2000-01-01', end: '2099-12-31' };
  }, [range, exactDate, customStart, customEnd]);

  const handleConfirmShopSettlement = async () => {
    if (!settleShop) return;
    const amt = Math.round(Number(settleShopAmt));
    const maxPayable = Math.max(0, settleShop.pendingPayout || 0);
    if (!amt || amt <= 0 || amt > maxPayable) {
      alert(`Enter an amount between Rs. 1 and Rs. ${maxPayable}`);
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const entryId = `SET_${settleShop.id}_${Date.now()}`;
      await runTransaction(db, async (tx) => {
        const sRef = doc(db, 'shops', settleShop.id);
        const sSnap = await tx.get(sRef);
        if (!sSnap.exists()) throw new Error('Shop not found');
        const curPending = toSafeNumber((sSnap.data() as Shop).pendingPayout, 0);
        if (amt > curPending) throw new Error('Amount exceeds current pending payable.');
        tx.update(sRef, {
          pendingPayout: curPending - amt,
          totalPaidOut: increment(amt),
          updatedAt: now,
        });
        tx.set(doc(db, 'shopLedger', entryId), {
          id: entryId,
          shopId: settleShop.id,
          subOrderId: entryId,
          subOrderNumber: `SETTLE-${Date.now().toString().slice(-5)}`,
          parentOrderId: entryId,
          parentOrderNumber: 'SETTLEMENT',
          type: 'PAYOUT_SETTLED',
          grossSales: 0,
          commissionDeducted: 0,
          refundAdjustment: 0,
          netEarnings: -amt,
          itemsSummary: [],
          deliveredDate: todayIsoDate(),
          createdAt: now,
        });
      });
      setBanner(`Settled ${formatRs(amt)} to ${settleShop.name}.`);
      setSettleShop(null);
      loadFinanceData();
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmRiderSettlement = async () => {
    if (!settleRider) return;
    const amt = Math.round(Number(settleRiderAmt));
    const maxPayable = Math.max(0, settleRider.unpaidBalance || 0);
    if (!amt || amt <= 0 || amt > maxPayable) {
      alert(`Enter an amount between Rs. 1 and Rs. ${maxPayable}`);
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'riders', settleRider.id), {
        unpaidBalance: increment(-amt),
        lastPayoutDate: now,
        payoutHistory: [
          {
            id: `PAY-${Date.now()}`,
            amount: amt,
            paymentMethod: 'Cash',
            note: 'Partial/Full earnings settlement',
            recordedBy: auth.currentUser?.email || 'admin',
            createdAt: now,
          },
          ...(settleRider.payoutHistory || []),
        ],
        updatedAt: now,
      });
      setBanner(`Settled ${formatRs(amt)} earnings to ${settleRider.name}.`);
      setSettleRider(null);
      loadFinanceData();
    } finally {
      setSaving(false);
    }
  };

  const reportMetrics = useMemo(() => {
    const inWindow = (dStr?: string) => {
      const k = (dStr || '').slice(0, 10);
      return k >= dateWindow.start && k <= dateWindow.end;
    };
    const filteredSubs = deliveredSubs.filter((s) => inWindow(s.deliveredDate || s.deliveredAt || s.updatedAt || s.createdAt));
    const uniqueParentOrderCount = new Set(filteredSubs.map((s) => s.parentOrderId).filter(Boolean)).size;
    const totalProductSales = filteredSubs.reduce((sum, s) => sum + toSafeNumber(s.subtotal, 0), 0);
    const goziCommission = filteredSubs.reduce((sum, s) => sum + toSafeNumber(s.platformFee, 0), 0);
    const totalRefunds = shopLedger
      .filter((l) => l.type === 'REFUND_ADJUSTMENT' && inWindow(l.deliveredDate || l.createdAt))
      .reduce((sum, l) => sum + Math.abs(toSafeNumber(l.refundAdjustment, 0)), 0);
    const totalShopPayables = shops.reduce((sum, s) => sum + Math.max(0, toSafeNumber(s.pendingPayout, 0)), 0);
    const totalShopPaid = shops.reduce((sum, s) => sum + Math.max(0, toSafeNumber(s.totalPaidOut, 0)), 0);
    const totalRiderPayables = riders.reduce((sum, r) => sum + Math.max(0, toSafeNumber(r.unpaidBalance, 0)), 0);
    const totalRemittanceOwed = riders.reduce((sum, r) => sum + Math.max(0, toSafeNumber(r.cashToDeposit, 0)), 0);
    const totalRemittedConfirmed = riderCashLedger
      .filter((c) => c.type === 'DEPOSIT_DECLARED' && (c.status === 'VERIFIED' || c.status === 'CONFIRMED') && inWindow(c.date || c.createdAt))
      .reduce((sum, c) => sum + toSafeNumber(c.amount, 0), 0);
    const totalRiderIncentives = riderFinLedger
      .filter((e) => inWindow(e.date || e.createdAt) && e.riderAmount > 0)
      .reduce((sum, e) => sum + toSafeNumber(e.riderAmount, 0), 0);

    const productBreakdownMap = new Map<
      string,
      { productId: string; name: string; unitPrice: number; qty: number; revenue: number }
    >();
    for (const sub of filteredSubs) {
      for (const item of sub.items || []) {
        const priceAtSale = toSafeNumber(item.unitPrice, 0);
        const key = `${item.productId}__${priceAtSale}`;
        const prev = productBreakdownMap.get(key) || {
          productId: item.productId,
          name: item.name,
          unitPrice: priceAtSale,
          qty: 0,
          revenue: 0,
        };
        prev.qty += toSafeNumber(item.qty, 0);
        prev.revenue += toSafeNumber(item.subtotal, priceAtSale * toSafeNumber(item.qty, 0));
        productBreakdownMap.set(key, prev);
      }
    }

    return {
      completedOrders: uniqueParentOrderCount || filteredSubs.length,
      totalProductSales,
      totalRefunds,
      goziCommission,
      totalShopPayables,
      totalShopPaid,
      totalRiderPayables,
      totalRemittanceOwed,
      totalRemittedConfirmed,
      totalRiderIncentives,
      productBreakdown: Array.from(productBreakdownMap.values()).sort((a, b) => b.revenue - a.revenue),
    };
  }, [deliveredSubs, shopLedger, shops, riders, riderCashLedger, riderFinLedger, dateWindow]);

  const exportCsvReport = () => {
    const rows = [
      ['Metric', 'Amount (NPR)', 'Range'],
      ['Total Product Sales', String(reportMetrics.totalProductSales), range],
      ['Gozi Commission Revenue', String(reportMetrics.goziCommission), range],
      ['Shop Settlements Paid', String(reportMetrics.totalShopPaid), 'All Time'],
      ['Outstanding Shop Payables', String(reportMetrics.totalShopPayables), 'Current'],
      ['Rider Incentives Earned', String(reportMetrics.totalRiderIncentives), range],
      ['Outstanding Rider Earnings', String(reportMetrics.totalRiderPayables), 'Current'],
      ['Rider Remittances Confirmed', String(reportMetrics.totalRemittedConfirmed), range],
      ['Outstanding Rider Remittances', String(reportMetrics.totalRemittanceOwed), 'Current'],
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gozi-finance-report-${todayIsoDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* 4 Clean Sub-Tabs */}
      <div className="bg-white p-4 rounded-2xl border border-gray-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'reports', label: '1. Financial Overview & Products', Icon: BarChart3 },
                { id: 'shops', label: '2. Shop Payables', Icon: Store },
                { id: 'rider_earnings', label: '3. Rider Earnings', Icon: Bike },
                { id: 'remittances', label: '4. Rider Remittances', Icon: Banknote },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black transition ${
                  tab === id
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={loadFinanceData}
              disabled={loadingFinance}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-xs font-bold text-gray-700 disabled:opacity-50"
              title="Refresh financial snapshots"
            >
              <RefreshCw size={12} className={loadingFinance ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'yesterday', label: 'Yesterday' },
                { id: '7d', label: '7D' },
                { id: '30d', label: '30D' },
                { id: 'month', label: 'Month' },
                { id: 'exact', label: 'Exact Date' },
                { id: 'range', label: 'Custom Range' },
                { id: 'all', label: 'All' },
              ] as const
            ).map((r) => (
              <button
                key={r.id}
                onClick={() => setRange(r.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black ${
                  range === r.id ? 'bg-slate-900 text-white' : 'bg-gray-100 text-gray-600'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {(range === 'exact' || range === 'range') && (
          <div className="flex flex-wrap items-center gap-3 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200 text-xs">
            {range === 'exact' ? (
              <>
                <span className="font-bold text-slate-700">Exact Date:</span>
                <input
                  type="date"
                  value={exactDate}
                  onChange={(e) => setExactDate(e.target.value)}
                  className="px-2.5 py-1 border rounded-lg bg-white font-bold"
                />
              </>
            ) : (
              <>
                <span className="font-bold text-slate-700">From:</span>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="px-2.5 py-1 border rounded-lg bg-white font-bold"
                />
                <span className="font-bold text-slate-700">To:</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2.5 py-1 border rounded-lg bg-white font-bold"
                />
              </>
            )}
          </div>
        )}
      </div>

      {banner && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between">
          <span className="flex items-center gap-1.5"><CheckCircle2 size={14} /> {banner}</span>
          <button onClick={() => setBanner('')} className="underline">Dismiss</button>
        </div>
      )}

      {/* 1. SHOP SETTLEMENTS */}
      {tab === 'shops' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-gray-50 border-b text-[11px] uppercase text-gray-500">
              <tr>
                <th className="p-3.5">Shop Name</th>
                <th className="p-3.5">Gross Sales</th>
                <th className="p-3.5">Commission</th>
                <th className="p-3.5">Settled</th>
                <th className="p-3.5">Outstanding Payable</th>
                <th className="p-3.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shops.map((s) => (
                <tr key={s.id} className="hover:bg-gray-50/70">
                  <td className="p-3.5 font-black text-gray-900">{s.name}</td>
                  <td className="p-3.5 font-bold">{formatRs(s.grossSales || 0)}</td>
                  <td className="p-3.5 font-bold text-gray-600">{formatRs(s.platformFeesOwed || 0)}</td>
                  <td className="p-3.5 font-bold text-emerald-700">{formatRs(s.totalPaidOut || 0)}</td>
                  <td className="p-3.5 font-black text-amber-700">{formatRs(s.pendingPayout || 0)}</td>
                  <td className="p-3.5 text-right">
                    {(s.pendingPayout || 0) > 0 ? (
                      <button
                        onClick={() => {
                          setSettleShop(s);
                          setSettleShopAmt(String(s.pendingPayout || 0));
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-black hover:bg-emerald-700"
                      >
                        Settle
                      </button>
                    ) : (
                      <span className="text-gray-400 font-bold">Settled</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 2. RIDER EARNINGS (SEPARATE FROM REMITTANCES) */}
      {tab === 'rider_earnings' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-gray-50 border-b text-[11px] uppercase text-gray-500">
              <tr>
                <th className="p-3.5">Rider</th>
                <th className="p-3.5">Category</th>
                <th className="p-3.5">Monthly Base Salary</th>
                <th className="p-3.5">Lifetime Incentives</th>
                <th className="p-3.5">Remaining Payable</th>
                <th className="p-3.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {riders.map((r) => (
                <tr key={r.id} className="hover:bg-gray-50/70">
                  <td className="p-3.5 font-black text-gray-900">{r.name}</td>
                  <td className="p-3.5 font-bold">
                    {r.riderType || 'PART_TIME'} • {r.vehicleType || 'BIKE'}
                  </td>
                  <td className="p-3.5 font-bold">
                    {r.riderType === 'FULL_TIME' ? formatRs(r.monthlySalary ?? 15000) : '—'}
                  </td>
                  <td className="p-3.5 font-bold text-emerald-700">{formatRs(r.totalEarnings || 0)}</td>
                  <td className="p-3.5 font-black text-indigo-700">{formatRs(r.unpaidBalance || 0)}</td>
                  <td className="p-3.5 text-right">
                    {(r.unpaidBalance || 0) > 0 ? (
                      <button
                        onClick={() => {
                          setSettleRider(r);
                          setSettleRiderAmt(String(r.unpaidBalance || 0));
                        }}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-black hover:bg-indigo-700"
                      >
                        Record Payment
                      </button>
                    ) : (
                      <span className="text-gray-400 font-bold">Settled</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 3. RIDER REMITTANCES (CUSTOMER MONEY COLLECTED FOR GOZI) */}
      {tab === 'remittances' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
            <h4 className="text-sm font-black text-gray-900">Pending Remittance Confirmation Requests</h4>
            {riderCashLedger.filter((c) => c.type === 'DEPOSIT_DECLARED' && c.status === 'PENDING_VERIFICATION').length === 0 ? (
              <p className="text-xs text-gray-500">No pending remittance requests from riders.</p>
            ) : (
              riderCashLedger
                .filter((c) => c.type === 'DEPOSIT_DECLARED' && c.status === 'PENDING_VERIFICATION')
                .map((c) => (
                  <div key={c.id} className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-black text-gray-900">
                        {c.riderName} • Requested: {formatRs(c.amount)}
                      </p>
                      <p className="text-[11px] text-gray-600">
                        {c.method || 'CASH_HUB'} {c.reference ? `• Ref: ${c.reference}` : ''} • {c.date}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={async () => {
                          await verifyCashDepositTx({
                            entryId: c.id,
                            approved: true,
                            actorEmail: auth.currentUser?.email || 'admin',
                          });
                          setBanner(`Confirmed receipt of ${formatRs(c.amount)} from ${c.riderName}.`);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-black"
                      >
                        CONFIRM RECEIVED
                      </button>
                      <button
                        onClick={() =>
                          verifyCashDepositTx({
                            entryId: c.id,
                            approved: false,
                            actorEmail: auth.currentUser?.email || 'admin',
                            rejectionReason: 'Cash not received at office',
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-red-100 text-red-700 text-xs font-bold"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))
            )}
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 border-b text-[11px] uppercase text-gray-500">
                <tr>
                  <th className="p-3.5">Rider</th>
                  <th className="p-3.5">Outstanding Remittance Owed to Gozi</th>
                  <th className="p-3.5">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {riders.map((r) => (
                  <tr key={r.id}>
                    <td className="p-3.5 font-black text-gray-900">{r.name}</td>
                    <td className="p-3.5 font-black text-amber-700">{formatRs(r.cashToDeposit || 0)}</td>
                    <td className="p-3.5 text-gray-500">Separate from rider salary/incentives</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. FINANCIAL REPORTS & EXACT PRODUCT SALES */}
      {tab === 'reports' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-slate-600">
              Showing {dateWindow.start} to {dateWindow.end} • Completed Parent Orders: <strong>{reportMetrics.completedOrders}</strong> (Cancelled orders excluded)
            </p>
            <button
              onClick={exportCsvReport}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-black hover:bg-slate-800"
            >
              <Download size={14} /> Export CSV Report
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Customer Product Sales (Period)', val: reportMetrics.totalProductSales, color: 'text-gray-900' },
              { label: 'Gozi Commission Revenue (Period)', val: reportMetrics.goziCommission, color: 'text-emerald-700' },
              { label: 'Refunds & Adjustments (Period)', val: reportMetrics.totalRefunds, color: 'text-red-600' },
              { label: 'Outstanding Shop Payables', val: reportMetrics.totalShopPayables, color: 'text-amber-700' },
              { label: 'Shop Settlements Paid', val: reportMetrics.totalShopPaid, color: 'text-emerald-700' },
              { label: 'Rider Incentives Earned (Period)', val: reportMetrics.totalRiderIncentives, color: 'text-indigo-700' },
              { label: 'Outstanding Rider Earnings', val: reportMetrics.totalRiderPayables, color: 'text-indigo-700' },
              { label: 'Rider Remittances Received (Period)', val: reportMetrics.totalRemittedConfirmed, color: 'text-emerald-700' },
            ].map((card) => (
              <div key={card.label} className="bg-white rounded-2xl border border-gray-200 p-4">
                <p className="text-[11px] font-bold text-gray-500">{card.label}</p>
                <p className={`text-xl font-black mt-1 ${card.color}`}>{formatRs(card.val)}</p>
              </div>
            ))}
          </div>

          {/* Product-Wise Revenue Breakdown for Selected Date / Range */}
          <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <h4 className="text-xs font-black uppercase text-slate-800">
                Products Sold in Selected Period ({reportMetrics.productBreakdown.length})
              </h4>
              <span className="text-[11px] text-slate-500">Preserves historical price at time of sale</span>
            </div>
            {reportMetrics.productBreakdown.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">
                No completed product sales in this selected date range.
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-50 border-b text-[11px] uppercase text-gray-500">
                  <tr>
                    <th className="p-3.5">Product</th>
                    <th className="p-3.5">Selling Price at Sale</th>
                    <th className="p-3.5">Units Sold</th>
                    <th className="p-3.5 text-right">Total Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {reportMetrics.productBreakdown.map((p) => (
                    <tr key={`${p.productId}__${p.unitPrice}`} className="hover:bg-gray-50">
                      <td className="p-3.5 font-black text-slate-900">{p.name}</td>
                      <td className="p-3.5 text-slate-700">{formatRs(p.unitPrice)}</td>
                      <td className="p-3.5 font-bold text-slate-900">{p.qty}</td>
                      <td className="p-3.5 text-right font-black text-emerald-700">{formatRs(p.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Partial Shop Settlement Modal */}
      {settleShop && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Wallet size={18} className="text-emerald-600" />
              <h3 className="text-sm font-black">Settle Shop: {settleShop.name}</h3>
            </div>
            <p className="text-xs text-gray-500">
              Outstanding Payable: <strong>{formatRs(settleShop.pendingPayout || 0)}</strong> (supports partial settlement)
            </p>
            <input
              type="number"
              value={settleShopAmt}
              onChange={(e) => setSettleShopAmt(e.target.value)}
              className="w-full px-3 py-2 text-xs font-bold border rounded-xl"
            />
            <div className="flex gap-2">
              <button onClick={() => setSettleShop(null)} className="flex-1 py-2 rounded-xl bg-gray-100 text-xs font-bold">
                Cancel
              </button>
              <button
                onClick={handleConfirmShopSettlement}
                disabled={saving}
                className="flex-1 py-2 rounded-xl bg-emerald-600 text-white text-xs font-black"
              >
                {saving ? 'Settling...' : 'Confirm Paid'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Partial Rider Settlement Modal */}
      {settleRider && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-3">
            <h3 className="text-sm font-black">Settle Rider Earnings: {settleRider.name}</h3>
            <p className="text-xs text-gray-500">
              Remaining Payable: <strong>{formatRs(settleRider.unpaidBalance || 0)}</strong> (supports partial payment)
            </p>
            <input
              type="number"
              value={settleRiderAmt}
              onChange={(e) => setSettleRiderAmt(e.target.value)}
              className="w-full px-3 py-2 text-xs font-bold border rounded-xl"
            />
            <div className="flex gap-2">
              <button onClick={() => setSettleRider(null)} className="flex-1 py-2 rounded-xl bg-gray-100 text-xs font-bold">
                Cancel
              </button>
              <button
                onClick={handleConfirmRiderSettlement}
                disabled={saving}
                className="flex-1 py-2 rounded-xl bg-indigo-600 text-white text-xs font-black"
              >
                {saving ? 'Saving...' : 'Confirm Payment'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
