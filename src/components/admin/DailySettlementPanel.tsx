'use client';

import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Store, Bike } from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { trackedQuery } from '@/lib/perfMonitor';
import { todayDateString } from '@/services/riderOpsService';
import { Rider, RiderFinancialLedgerEntry, Shop, SubOrder } from '@/types';

interface DailySettlementPanelProps {
  ridersProp?: Rider[];
}

export const DailySettlementPanel: React.FC<DailySettlementPanelProps> = ({ ridersProp }) => {
  const [selectedDate, setSelectedDate] = useState(todayDateString());
  const [shops, setShops] = useState<Shop[]>([]);
  const [localRiders, setLocalRiders] = useState<Rider[]>([]);
  const riders = ridersProp ?? localRiders;
  const [daySubOrders, setDaySubOrders] = useState<SubOrder[]>([]);
  const [dayRiderLedger, setDayRiderLedger] = useState<RiderFinancialLedgerEntry[]>([]);
  const [msg, setMsg] = useState('');

  // Bounded one-shot reads instead of 4 permanent unbounded live listeners!
  useEffect(() => {
    let active = true;
    void Promise.all([
      trackedQuery('settlement:shops', () => getDocs(query(collection(db, 'shops'), limit(100))), (s) => s.size),
      ridersProp
        ? Promise.resolve(null)
        : trackedQuery('settlement:riders', () => getDocs(query(collection(db, 'riders'), limit(100))), (s) => s.size),
    ])
      .then(([shSnap, rSnap]) => {
        if (!active) return;
        setShops(shSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Shop, 'id'>) })));
        if (rSnap) setLocalRiders(rSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Rider, 'id'>) })));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [ridersProp]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      trackedQuery(
        'settlement:subOrders',
        () =>
          getDocs(
            query(
              collection(db, 'subOrders'),
              where('status', '==', 'DELIVERED'),
              orderBy('createdAt', 'desc'),
              limit(200)
            )
          ),
        (s) => s.size
      ),
      trackedQuery(
        'settlement:riderLedger',
        () =>
          getDocs(
            query(collection(db, 'riderFinancialLedger'), where('date', '==', selectedDate), limit(150))
          ),
        (s) => s.size
      ),
    ])
      .then(([subSnap, ledSnap]) => {
        if (!active) return;
        const all = subSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubOrder, 'id'>) }));
        setDaySubOrders(
          all.filter((sub) => (sub.deliveredAt || sub.updatedAt || '').startsWith(selectedDate))
        );
        setDayRiderLedger(ledSnap.docs.map((d) => d.data() as RiderFinancialLedgerEntry));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedDate]);

  const handleSettleShop = async (shop: Shop) => {
    const amount = Math.max(0, shop.pendingPayout || 0);
    if (amount <= 0) return;
    if (!window.confirm(`Mark Rs. ${amount} as paid/settled for ${shop.name}?`)) return;
    await updateDoc(doc(db, 'shops', shop.id), {
      pendingPayout: 0,
      totalPaidOut: increment(amount),
      updatedAt: new Date().toISOString(),
    });
    setMsg(`Settled Rs. ${amount} to ${shop.name}.`);
  };

  const handleSettleRider = async (rider: Rider) => {
    const amount = Math.max(0, rider.unpaidBalance || 0);
    if (amount <= 0) return;
    if (!window.confirm(`Settle Rs. ${amount} payout for ${rider.name}?`)) return;
    const now = new Date().toISOString();
    await updateDoc(doc(db, 'riders', rider.id), {
      unpaidBalance: 0,
      lastPayoutDate: now,
      payoutHistory: [
        {
          id: `PAY-${Date.now()}`,
          amount,
          paymentMethod: 'Cash',
          note: `Settled for ${selectedDate}`,
          recordedBy: auth.currentUser?.email || 'admin',
          createdAt: now,
        },
        ...(rider.payoutHistory || []),
      ],
      updatedAt: now,
    });
    setMsg(`Settled Rs. ${amount} to rider ${rider.name}.`);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Calendar className="text-emerald-600" size={18} />
          <h3 className="text-sm font-black text-gray-900">Exact-Day Sales & Settlement Ledger</h3>
        </div>
        <input
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          className="px-3 py-1.5 text-xs font-black border rounded-xl bg-gray-50"
        />
      </div>

      {msg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 size={15} /> {msg}
        </div>
      )}

      {/* Partner Shops Daily Breakdown */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Store size={18} className="text-emerald-600" />
          <h4 className="text-sm font-black text-gray-900">Partner Shops — {selectedDate}</h4>
        </div>
        <div className="space-y-3">
          {shops.map((shop) => {
            const subs = daySubOrders.filter((s) => s.shopId === shop.id);
            const dayGross = subs.reduce((sum, s) => sum + (s.subtotal || 0), 0);
            const dayNet = subs.reduce((sum, s) => sum + (s.shopEarnings || 0), 0);
            const itemsMap = new Map<string, number>();
            subs.forEach((s) =>
              s.items.forEach((it) => itemsMap.set(it.name, (itemsMap.get(it.name) || 0) + it.qty))
            );
            const itemsSummary = Array.from(itemsMap.entries())
              .map(([name, qty]) => `${qty}x ${name}`)
              .join(', ');

            return (
              <div key={shop.id} className="p-4 rounded-xl border border-gray-100 bg-gray-50 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 flex-1 min-w-[220px]">
                  <p className="text-xs font-black text-gray-900">
                    {shop.name} • {subs.length} orders on {selectedDate}
                  </p>
                  <p className="text-[11px] text-gray-600">
                    {itemsSummary ? `Sold: ${itemsSummary}` : 'No delivered items on this date'}
                  </p>
                  <p className="text-[11px] font-bold text-emerald-700">
                    Day Gross: Rs. {dayGross} • Day Net: Rs. {dayNet} • Total Pending Payout: Rs. {shop.pendingPayout || 0}
                  </p>
                </div>
                {(shop.pendingPayout || 0) > 0 && (
                  <button
                    onClick={() => handleSettleShop(shop)}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-black hover:bg-emerald-700"
                  >
                    Settle Rs. {shop.pendingPayout}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Riders Daily Breakdown */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Bike size={18} className="text-indigo-600" />
          <h4 className="text-sm font-black text-gray-900">Riders — {selectedDate}</h4>
        </div>
        <div className="space-y-3">
          {riders.map((rider) => {
            const entries = dayRiderLedger.filter((e) => e.riderId === rider.id);
            const dayEarned = entries.reduce((sum, e) => sum + (e.riderAmount || 0), 0);
            return (
              <div key={rider.id} className="p-4 rounded-xl border border-gray-100 bg-gray-50 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 flex-1 min-w-[220px]">
                  <p className="text-xs font-black text-gray-900">
                    {rider.name} ({rider.riderType || 'PART_TIME'}) • {entries.length} paid jobs on {selectedDate}
                  </p>
                  <p className="text-[11px] font-bold text-indigo-700">
                    Day Earned: Rs. {dayEarned} • Total Unpaid Balance: Rs. {rider.unpaidBalance || 0} • Cash Owed: Rs. {rider.cashToDeposit || 0}
                  </p>
                </div>
                {(rider.unpaidBalance || 0) > 0 && (
                  <button
                    onClick={() => handleSettleRider(rider)}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-black hover:bg-indigo-700"
                  >
                    Settle Rs. {rider.unpaidBalance}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
