'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Tag,
  Plus,
  Search,
  Edit3,
  Trash2,
  Power,
  Loader2,
  BarChart3,
  History,
  CheckCircle2,
  XCircle,
  X,
  RefreshCw,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { invalidateCache } from '@/lib/cacheLayer';
import { recordRead, recordWrite, recordDelete, trackedQuery } from '@/lib/perfMonitor';
import {
  isPromoExpired,
  isPromoNotStarted,
  normalizePromoCode,
  type PromoCode,
  type PromoDiscountType,
  type PromoScope,
} from '@/lib/promoEngine';

interface SimpleOption {
  id: string;
  name: string;
}

interface RedemptionRow {
  id: string;
  code: string;
  orderId: string;
  orderNumber?: string;
  vertical: 'food' | 'grocery' | 'mixed';
  userId?: string;
  itemDiscount: number;
  deliveryDiscount: number;
  totalDiscount: number;
  status: 'APPLIED' | 'REVERSED';
  createdAt: string;
}

const DISCOUNT_TYPE_LABELS: Record<PromoDiscountType, string> = {
  PERCENTAGE: 'Percentage Off Items (%)',
  FIXED_AMOUNT: 'Fixed Amount Off Items (Rs.)',
  FREE_DELIVERY: 'Free Delivery',
  DELIVERY_FIXED_DISCOUNT: 'Fixed Delivery Discount (Rs.)',
  DELIVERY_PERCENT_DISCOUNT: 'Percentage Delivery Discount (%)',
};

const SCOPE_LABELS: Record<PromoScope, string> = {
  ALL: 'All Orders (Food + Grocery)',
  FOOD: 'Food Only',
  GROCERY: 'Grocery Only',
  GROCERY_CATEGORY: 'Specific Grocery Categories',
  RESTAURANT: 'Specific Restaurants',
};

function makeEmptyPromo(): Partial<PromoCode> {
  return {
    code: '',
    description: '',
    discountType: 'FIXED_AMOUNT',
    discountValue: 50,
    maxDiscount: 0,
    scope: 'ALL',
    eligibleCategoryIds: [],
    eligibleRestaurantIds: [],
    minCartValue: 200,
    startDate: '',
    expiryDate: '',
    totalUsageLimit: 0,
    perUserUsageLimit: 1,
    newCustomersOnly: false,
    eligibleUserIds: [],
    allowCombine: false,
    isActive: true,
    usedCount: 0,
    totalDiscountGiven: 0,
  };
}

export const PromoCodesModule: React.FC = () => {
  const [subTab, setSubTab] = useState<'codes' | 'analytics' | 'history'>('codes');
  const [promos, setPromos] = useState<PromoCode[]>([]);
  const [redemptions, setRedemptions] = useState<RedemptionRow[]>([]);
  const [categories, setCategories] = useState<SimpleOption[]>([]);
  const [restaurants, setRestaurants] = useState<SimpleOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'DISABLED' | 'EXPIRED'>('ALL');
  const [scopeFilter, setScopeFilter] = useState<'ALL_SCOPES' | PromoScope>('ALL_SCOPES');
  const [sortBy, setSortBy] = useState<'newest' | 'used' | 'discount'>('newest');

  // Editor modal
  const [editing, setEditing] = useState<Partial<PromoCode> | null>(null);
  const [isNew, setIsNew] = useState(true);
  const [eligibleUsersText, setEligibleUsersText] = useState('');

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 3500);
  };

  const loadPromosAndOptions = async () => {
    setLoading(true);
    try {
      const [pSnap, cSnap, rSnap] = await Promise.all([
        trackedQuery('promos:list', () => getDocs(query(collection(db, 'promoCodes'), limit(200))), (s) => s.size),
        trackedQuery('promos:categories', () => getDocs(query(collection(db, 'categories'), limit(120))), (s) => s.size),
        trackedQuery('promos:restaurants', () => getDocs(query(collection(db, 'restaurants'), limit(100))), (s) => s.size),
      ]);
      setPromos(
        pSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PromoCode, 'id'>),
        }))
      );
      setCategories(
        cSnap.docs
          .map((d) => ({ id: d.id, name: String(d.data()?.name || d.id) }))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
      setRestaurants(
        rSnap.docs
          .map((d) => ({ id: d.id, name: String(d.data()?.name || d.id) }))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
    } catch (e: any) {
      showToast('err', e?.message || 'Failed to load promo codes.');
    } finally {
      setLoading(false);
    }
  };

  const loadRedemptions = async (force = false) => {
    if (historyLoaded && !force) return;
    setLoadingHistory(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'promoRedemptions'), orderBy('createdAt', 'desc'), limit(150))
      );
      setRedemptions(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<RedemptionRow, 'id'>),
        }))
      );
      setHistoryLoaded(true);
    } catch (e: any) {
      showToast('err', e?.message || 'Could not load redemption history.');
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    loadPromosAndOptions();
  }, []);

  useEffect(() => {
    if (subTab === 'history' || subTab === 'analytics') {
      loadRedemptions();
    }
  }, [subTab]);

  const kpis = useMemo(() => {
    const nowMs = Date.now();
    let active = 0;
    let expired = 0;
    let totalRedemptions = 0;
    let totalDiscountGiven = 0;
    for (const p of promos) {
      const exp = isPromoExpired(p, nowMs);
      if (exp) expired += 1;
      else if (p.isActive) active += 1;
      totalRedemptions += Number(p.usedCount || 0);
      totalDiscountGiven += Number(p.totalDiscountGiven || 0);
    }
    return {
      total: promos.length,
      active,
      expired,
      totalRedemptions,
      totalDiscountGiven,
    };
  }, [promos]);

  const filteredPromos = useMemo(() => {
    const q = search.trim().toUpperCase();
    const nowMs = Date.now();
    const rows = promos.filter((p) => {
      if (q && !p.code.toUpperCase().includes(q) && !String(p.description || '').toUpperCase().includes(q)) {
        return false;
      }
      if (scopeFilter !== 'ALL_SCOPES' && p.scope !== scopeFilter) return false;
      const exp = isPromoExpired(p, nowMs);
      if (statusFilter === 'ACTIVE' && (!p.isActive || exp)) return false;
      if (statusFilter === 'DISABLED' && p.isActive) return false;
      if (statusFilter === 'EXPIRED' && !exp) return false;
      return true;
    });
    return rows.sort((a, b) => {
      if (sortBy === 'used') return Number(b.usedCount || 0) - Number(a.usedCount || 0);
      if (sortBy === 'discount')
        return Number(b.totalDiscountGiven || 0) - Number(a.totalDiscountGiven || 0);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  }, [promos, search, scopeFilter, statusFilter, sortBy]);

  const usageByScope = useMemo(() => {
    const map = new Map<PromoScope, { count: number; discount: number }>();
    for (const p of promos) {
      const prev = map.get(p.scope) || { count: 0, discount: 0 };
      prev.count += Number(p.usedCount || 0);
      prev.discount += Number(p.totalDiscountGiven || 0);
      map.set(p.scope, prev);
    }
    return Array.from(map.entries());
  }, [promos]);

  const openCreate = () => {
    setIsNew(true);
    setEditing(makeEmptyPromo());
    setEligibleUsersText('');
  };

  const openEdit = (p: PromoCode) => {
    setIsNew(false);
    setEditing({ ...p });
    setEligibleUsersText((p.eligibleUserIds || []).join(', '));
  };

  const toggleMultiId = (key: 'eligibleCategoryIds' | 'eligibleRestaurantIds', id: string) => {
    if (!editing) return;
    const cur = new Set(editing[key] || []);
    if (cur.has(id)) cur.delete(id);
    else cur.add(id);
    setEditing({ ...editing, [key]: Array.from(cur) });
  };

  const handleSave = async () => {
    if (!editing) return;
    const code = normalizePromoCode(editing.code || '');
    if (code.length < 3) {
      showToast('err', 'Promo code must be at least 3 alphanumeric characters.');
      return;
    }
    if (isNew && promos.some((p) => p.code.toUpperCase() === code)) {
      showToast('err', `Promo code "${code}" already exists.`);
      return;
    }
    const discountType = editing.discountType || 'FIXED_AMOUNT';
    const discountValue =
      discountType === 'FREE_DELIVERY' ? 0 : Math.max(0, Number(editing.discountValue || 0));
    if (
      (discountType === 'PERCENTAGE' || discountType === 'DELIVERY_PERCENT_DISCOUNT') &&
      (discountValue <= 0 || discountValue > 100)
    ) {
      showToast('err', 'Percentage discount must be between 1 and 100.');
      return;
    }
    if (
      (discountType === 'FIXED_AMOUNT' || discountType === 'DELIVERY_FIXED_DISCOUNT') &&
      discountValue <= 0
    ) {
      showToast('err', 'Fixed discount amount must be greater than Rs. 0.');
      return;
    }
    const scope = editing.scope || 'ALL';
    if (scope === 'GROCERY_CATEGORY' && !(editing.eligibleCategoryIds || []).length) {
      showToast('err', 'Select at least one Grocery category.');
      return;
    }
    if (scope === 'RESTAURANT' && !(editing.eligibleRestaurantIds || []).length) {
      showToast('err', 'Select at least one Restaurant.');
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const eligibleUserIds = eligibleUsersText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const record: PromoCode = {
        id: code,
        code,
        description: String(editing.description || '').trim(),
        discountType,
        discountValue,
        maxDiscount: Math.max(0, Number(editing.maxDiscount || 0)),
        scope,
        eligibleCategoryIds: scope === 'GROCERY_CATEGORY' ? editing.eligibleCategoryIds || [] : [],
        eligibleRestaurantIds: scope === 'RESTAURANT' ? editing.eligibleRestaurantIds || [] : [],
        minCartValue: Math.max(0, Number(editing.minCartValue || 0)),
        startDate: String(editing.startDate || '').trim(),
        expiryDate: String(editing.expiryDate || '').trim(),
        totalUsageLimit: Math.max(0, Math.floor(Number(editing.totalUsageLimit || 0))),
        perUserUsageLimit: Math.max(0, Math.floor(Number(editing.perUserUsageLimit || 0))),
        usedCount: isNew ? 0 : Number(editing.usedCount || 0),
        totalDiscountGiven: isNew ? 0 : Number(editing.totalDiscountGiven || 0),
        newCustomersOnly: Boolean(editing.newCustomersOnly),
        eligibleUserIds,
        allowCombine: Boolean(editing.allowCombine),
        isActive: editing.isActive !== false,
        createdAt: isNew ? now : editing.createdAt || now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'promoCodes', code), record, { merge: !isNew });
      recordWrite('promos:save', 1);
      invalidateCache('promoCodes');
      setPromos((prev) =>
        isNew ? [record, ...prev] : prev.map((p) => (p.id === code ? record : p))
      );
      setEditing(null);
      showToast('ok', `Promo code "${code}" saved live.`);
    } catch (e: any) {
      showToast('err', e?.message || 'Failed to save promo code.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (p: PromoCode) => {
    const next = !p.isActive;
    try {
      await updateDoc(doc(db, 'promoCodes', p.id), {
        isActive: next,
        updatedAt: new Date().toISOString(),
      });
      setPromos((prev) => prev.map((x) => (x.id === p.id ? { ...x, isActive: next } : x)));
      showToast('ok', `${p.code} ${next ? 'enabled' : 'disabled'}.`);
    } catch (e: any) {
      showToast('err', e?.message || 'Update failed.');
    }
  };

  const handleDelete = async (p: PromoCode) => {
    if (!confirm(`Delete promo code "${p.code}" permanently?`)) return;
    try {
      await deleteDoc(doc(db, 'promoCodes', p.id));
      recordDelete('promos:delete', 1);
      invalidateCache('promoCodes');
      setPromos((prev) => prev.filter((x) => x.id !== p.id));
      showToast('ok', `Deleted ${p.code}.`);
    } catch (e: any) {
      showToast('err', e?.message || 'Delete failed.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-gray-900 flex items-center gap-2">
            <Tag size={20} className="text-emerald-600" />
            Marketing → Promo Codes
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            5 discount types · Real categories & restaurants · Atomic redemption ledger
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={loadPromosAndOptions}
            className="px-3 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 flex items-center gap-1.5"
          >
            <RefreshCw size={14} /> Refresh
          </button>
          <button
            onClick={openCreate}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus size={14} /> Create Promo Code
          </button>
        </div>
      </div>

      {toast && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${
            toast.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {toast.kind === 'ok' ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <KpiCard label="Total Codes" value={String(kpis.total)} />
        <KpiCard label="Active Now" value={String(kpis.active)} accent="text-emerald-700" />
        <KpiCard label="Expired" value={String(kpis.expired)} accent="text-amber-700" />
        <KpiCard label="Total Redemptions" value={String(kpis.totalRedemptions)} />
        <KpiCard label="Total Discount Given" value={`Rs. ${kpis.totalDiscountGiven}`} accent="text-orange-700" />
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 bg-white border border-gray-200 p-2 rounded-2xl">
        {[
          { id: 'codes' as const, label: 'Promo Codes', Icon: Tag },
          { id: 'analytics' as const, label: 'Analytics & Performance', Icon: BarChart3 },
          { id: 'history' as const, label: 'Redemption History', Icon: History },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setSubTab(id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 ${
              subTab === id ? 'bg-slate-900 text-white' : 'text-gray-600 hover:bg-gray-100'
            }`}
          >
            <Icon size={14} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {subTab === 'codes' && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="bg-white border border-gray-200 rounded-2xl p-4 flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-[180px]">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code or description..."
                className="w-full pl-8 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold outline-none"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="DISABLED">Disabled</option>
              <option value="EXPIRED">Expired</option>
            </select>
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as any)}
              className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
            >
              <option value="ALL_SCOPES">All Scopes</option>
              {Object.entries(SCOPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
            >
              <option value="newest">Sort: Newest</option>
              <option value="used">Sort: Most Used</option>
              <option value="discount">Sort: Highest Discount</option>
            </select>
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl overflow-x-auto">
            {loading ? (
              <div className="p-8 flex items-center justify-center gap-2 text-xs text-gray-500">
                <Loader2 size={14} className="animate-spin" /> Loading promo codes...
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-50 border-b text-[10px] uppercase text-gray-500">
                  <tr>
                    <th className="p-3">Code</th>
                    <th className="p-3">Discount</th>
                    <th className="p-3">Scope</th>
                    <th className="p-3">Min / Limits</th>
                    <th className="p-3">Usage</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredPromos.map((p) => {
                    const expired = isPromoExpired(p);
                    const scheduled = isPromoNotStarted(p);
                    return (
                      <tr key={p.id} className="hover:bg-gray-50">
                        <td className="p-3">
                          <div className="font-black text-gray-900">{p.code}</div>
                          <div className="text-[11px] text-gray-500">{p.description || '—'}</div>
                        </td>
                        <td className="p-3 font-bold text-gray-800">
                          {p.discountType === 'FREE_DELIVERY'
                            ? 'FREE DELIVERY'
                            : p.discountType === 'PERCENTAGE' ||
                              p.discountType === 'DELIVERY_PERCENT_DISCOUNT'
                            ? `${p.discountValue}%${p.maxDiscount ? ` (max Rs.${p.maxDiscount})` : ''}`
                            : `Rs. ${p.discountValue}`}
                          <div className="text-[10px] font-medium text-gray-400">
                            {p.discountType.replace(/_/g, ' ')}
                          </div>
                        </td>
                        <td className="p-3 text-gray-700 font-semibold">
                          {p.scope.replace(/_/g, ' ')}
                          {p.scope === 'GROCERY_CATEGORY' && (
                            <div className="text-[10px] text-gray-400">
                              {(p.eligibleCategoryIds || []).length} categories
                            </div>
                          )}
                          {p.scope === 'RESTAURANT' && (
                            <div className="text-[10px] text-gray-400">
                              {(p.eligibleRestaurantIds || []).length} restaurants
                            </div>
                          )}
                        </td>
                        <td className="p-3 text-gray-600">
                          Min Rs. {p.minCartValue || 0}
                          <div className="text-[10px] text-gray-400">
                            Total: {p.totalUsageLimit || '∞'} · User: {p.perUserUsageLimit || '∞'}
                          </div>
                        </td>
                        <td className="p-3 font-bold text-gray-900">
                          {p.usedCount || 0}×
                          <div className="text-[10px] font-normal text-orange-700">
                            Rs. {p.totalDiscountGiven || 0}
                          </div>
                        </td>
                        <td className="p-3">
                          {expired ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800">
                              EXPIRED
                            </span>
                          ) : scheduled ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-sky-100 text-sky-800">
                              SCHEDULED
                            </span>
                          ) : p.isActive ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800">
                              ACTIVE
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-gray-100 text-gray-600">
                              DISABLED
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-right whitespace-nowrap space-x-1">
                          <button
                            onClick={() => handleToggleActive(p)}
                            className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200"
                            title={p.isActive ? 'Disable' : 'Enable'}
                          >
                            <Power size={12} />
                          </button>
                          <button
                            onClick={() => openEdit(p)}
                            className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200"
                            title="Edit"
                          >
                            <Edit3 size={12} />
                          </button>
                          <button
                            onClick={() => handleDelete(p)}
                            className="p-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100"
                            title="Delete"
                          >
                            <Trash2 size={12} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredPromos.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-400">
                        No promo codes created yet. Click &quot;Create Promo Code&quot; to launch an offer.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {subTab === 'analytics' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-black text-gray-900">Usage by Scope</h3>
            <div className="space-y-2">
              {usageByScope.length === 0 ? (
                <p className="text-xs text-gray-400">No promo usage data yet.</p>
              ) : (
                usageByScope.map(([scope, stats]) => (
                  <div
                    key={scope}
                    className="flex items-center justify-between px-3 py-2.5 bg-gray-50 rounded-xl text-xs"
                  >
                    <span className="font-bold text-gray-800">{SCOPE_LABELS[scope]}</span>
                    <span className="font-black text-gray-900">
                      {stats.count} uses · Rs. {stats.discount}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-black text-gray-900">Top Performing Codes</h3>
            <div className="space-y-2">
              {[...promos]
                .sort((a, b) => Number(b.totalDiscountGiven || 0) - Number(a.totalDiscountGiven || 0))
                .slice(0, 10)
                .map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between px-3 py-2.5 bg-gray-50 rounded-xl text-xs"
                  >
                    <span className="font-black text-gray-900">{p.code}</span>
                    <span className="text-gray-600 font-bold">
                      {p.usedCount || 0} redemptions · Rs. {p.totalDiscountGiven || 0}
                    </span>
                  </div>
                ))}
              {promos.length === 0 && <p className="text-xs text-gray-400">No codes yet.</p>}
            </div>
          </div>
        </div>
      )}

      {subTab === 'history' && (
        <div className="bg-white border border-gray-200 rounded-2xl overflow-x-auto">
          <div className="p-4 border-b flex items-center justify-between">
            <h3 className="text-sm font-black text-gray-900">
              Individual Redemption History (Latest 150)
            </h3>
            <button
              onClick={() => loadRedemptions(true)}
              className="text-xs font-bold text-emerald-700 hover:underline"
            >
              Refresh History
            </button>
          </div>
          {loadingHistory ? (
            <div className="p-8 flex items-center justify-center gap-2 text-xs text-gray-500">
              <Loader2 size={14} className="animate-spin" /> Loading redemptions...
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 border-b text-[10px] uppercase text-gray-500">
                <tr>
                  <th className="p-3">Time</th>
                  <th className="p-3">Code</th>
                  <th className="p-3">Order</th>
                  <th className="p-3">Vertical</th>
                  <th className="p-3">Discount</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {redemptions.map((r) => (
                  <tr key={r.id}>
                    <td className="p-3 text-gray-500">
                      {r.createdAt ? new Date(r.createdAt).toLocaleString() : '—'}
                    </td>
                    <td className="p-3 font-black text-gray-900">{r.code}</td>
                    <td className="p-3 font-semibold text-gray-700">{r.orderNumber || r.orderId}</td>
                    <td className="p-3 uppercase text-[10px] font-bold text-gray-500">
                      {r.vertical}
                    </td>
                    <td className="p-3 font-bold text-emerald-700">
                      Rs. {r.totalDiscount}
                      <span className="text-[10px] text-gray-400 ml-1">
                        (item {r.itemDiscount} / del {r.deliveryDiscount})
                      </span>
                    </td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                          r.status === 'REVERSED'
                            ? 'bg-red-100 text-red-700'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {redemptions.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-gray-400">
                      No promo redemptions recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Create / Edit Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-gray-900">
                {isNew ? 'Create Promo Code' : `Edit ${editing.code}`}
              </h3>
              <button onClick={() => setEditing(null)} className="p-1.5 rounded-lg hover:bg-gray-100">
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                  Promo Code
                </label>
                <input
                  value={editing.code || ''}
                  disabled={!isNew}
                  onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
                  placeholder="HETAUDA50"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-black disabled:opacity-60"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                  Discount Type
                </label>
                <select
                  value={editing.discountType || 'FIXED_AMOUNT'}
                  onChange={(e) =>
                    setEditing({ ...editing, discountType: e.target.value as PromoDiscountType })
                  }
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
                >
                  {Object.entries(DISCOUNT_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                Description (Shown in Checkout Offers)
              </label>
              <input
                value={editing.description || ''}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                placeholder="Rs. 50 off on orders above Rs. 299"
                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {editing.discountType !== 'FREE_DELIVERY' && (
                <div>
                  <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                    {editing.discountType?.includes('PERCENT') ? 'Discount %' : 'Discount Rs.'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editing.discountValue ?? 0}
                    onChange={(e) =>
                      setEditing({ ...editing, discountValue: Number(e.target.value) || 0 })
                    }
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
                  />
                </div>
              )}
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                  Max Discount Cap (Rs.)
                </label>
                <input
                  type="number"
                  min={0}
                  value={editing.maxDiscount ?? 0}
                  onChange={(e) =>
                    setEditing({ ...editing, maxDiscount: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                  Min Cart Value (Rs.)
                </label>
                <input
                  type="number"
                  min={0}
                  value={editing.minCartValue ?? 0}
                  onChange={(e) =>
                    setEditing({ ...editing, minCartValue: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
                />
              </div>
            </div>

            <div>
              <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                Scope
              </label>
              <select
                value={editing.scope || 'ALL'}
                onChange={(e) => setEditing({ ...editing, scope: e.target.value as PromoScope })}
                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
              >
                {Object.entries(SCOPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            {editing.scope === 'GROCERY_CATEGORY' && (
              <div className="bg-emerald-50/50 border border-emerald-200 rounded-2xl p-3 space-y-2">
                <p className="text-[11px] font-black text-emerald-900">
                  Select Eligible Grocery Categories ({(editing.eligibleCategoryIds || []).length})
                </p>
                <div className="max-h-36 overflow-y-auto flex flex-wrap gap-1.5">
                  {categories.map((c) => {
                    const active = (editing.eligibleCategoryIds || []).includes(c.id);
                    return (
                      <button
                        type="button"
                        key={c.id}
                        onClick={() => toggleMultiId('eligibleCategoryIds', c.id)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white text-gray-700 border-gray-200'
                        }`}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {editing.scope === 'RESTAURANT' && (
              <div className="bg-orange-50/50 border border-orange-200 rounded-2xl p-3 space-y-2">
                <p className="text-[11px] font-black text-orange-900">
                  Select Eligible Restaurants ({(editing.eligibleRestaurantIds || []).length})
                </p>
                <div className="max-h-36 overflow-y-auto flex flex-wrap gap-1.5">
                  {restaurants.map((r) => {
                    const active = (editing.eligibleRestaurantIds || []).includes(r.id);
                    return (
                      <button
                        type="button"
                        key={r.id}
                        onClick={() => toggleMultiId('eligibleRestaurantIds', r.id)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                          active
                            ? 'bg-orange-600 text-white border-orange-600'
                            : 'bg-white text-gray-700 border-gray-200'
                        }`}
                      >
                        {r.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  value={editing.startDate || ''}
                  onChange={(e) => setEditing({ ...editing, startDate: e.target.value })}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                  Expiry Date
                </label>
                <input
                  type="date"
                  value={editing.expiryDate || ''}
                  onChange={(e) => setEditing({ ...editing, expiryDate: e.target.value })}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                  Total Usage Limit
                </label>
                <input
                  type="number"
                  min={0}
                  value={editing.totalUsageLimit ?? 0}
                  onChange={(e) =>
                    setEditing({ ...editing, totalUsageLimit: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                  Per-User Limit
                </label>
                <input
                  type="number"
                  min={0}
                  value={editing.perUserUsageLimit ?? 1}
                  onChange={(e) =>
                    setEditing({ ...editing, perUserUsageLimit: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold"
                />
              </div>
            </div>

            <div>
              <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                Eligible User IDs (Optional, comma-separated)
              </label>
              <input
                value={eligibleUsersText}
                onChange={(e) => setEligibleUsersText(e.target.value)}
                placeholder="Leave blank for all customers"
                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
              />
            </div>

            <div className="flex flex-wrap gap-4 text-xs font-bold text-gray-700">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editing.newCustomersOnly)}
                  onChange={(e) => setEditing({ ...editing, newCustomersOnly: e.target.checked })}
                />
                <span>New Customers Only</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editing.allowCombine)}
                  onChange={(e) => setEditing({ ...editing, allowCombine: e.target.checked })}
                />
                <span>Allow Combine</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isActive !== false}
                  onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })}
                />
                <span>Active</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t">
              <button
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-600"
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                {saving && <Loader2 size={14} className="animate-spin" />}
                <span>Save Promo Code</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const KpiCard: React.FC<{ label: string; value: string; accent?: string }> = ({
  label,
  value,
  accent = 'text-gray-900',
}) => (
  <div className="bg-white border border-gray-200 rounded-2xl p-4">
    <p className="text-[10px] font-bold text-gray-500 uppercase">{label}</p>
    <p className={`text-xl font-black mt-1 ${accent}`}>{value}</p>
  </div>
);
