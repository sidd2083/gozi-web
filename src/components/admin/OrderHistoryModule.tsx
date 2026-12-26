'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  Search,
  Clock,
  CheckCircle,
  XCircle,
  ChevronDown,
  ChevronUp,
  Phone,
  MapPin,
  ArrowRight,
  Loader2,
  AlertTriangle,
  Store,
} from 'lucide-react';
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getDocs,
  QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Category, Order, OrderStatus, Rider, Shop, SubOrder } from '@/types';

const HistoryCard: React.FC<{ order: Order; subOrders: SubOrder[] }> = ({
  order,
  subOrders,
}) => {
  const [expanded, setExpanded] = useState(false);

  const isDelivered = order.status === 'delivered';
  const isFailed = order.status === 'failed' || order.status === 'rejected';
  const statusColor = isDelivered
    ? 'text-green-600'
    : isFailed
    ? 'text-amber-600'
    : 'text-red-500';
  const StatusIcon = isDelivered
    ? CheckCircle
    : isFailed
    ? AlertTriangle
    : XCircle;

  return (
    <div className="border border-gray-200 rounded-2xl bg-white overflow-hidden">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left"
      >
        <div className="flex items-center gap-3 min-w-0">
          <StatusIcon size={18} className={statusColor} />
          <div className="min-w-0">
            <p className="text-sm font-bold text-gray-900 truncate">
              #{order.orderNumber} · {order.customerName}
            </p>
            <p className="text-xs text-gray-500 mt-0.5 flex items-center gap-1.5">
              <Clock size={11} />
              {new Date(order.createdAt).toLocaleString('en-NP', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
              {' · '}Rs. {order.bill?.grandTotal || 0}
              {order.pickupStops && order.pickupStops.length > 0
                ? ` · ${order.pickupStops.map((s) => s.shopName).join(', ')}`
                : ''}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase ${
              isDelivered
                ? 'bg-green-50 text-green-700'
                : isFailed
                ? 'bg-amber-50 text-amber-800'
                : 'bg-red-50 text-red-600'
            }`}
          >
            {order.status}
          </span>
          {expanded ? (
            <ChevronUp size={16} className="text-gray-400" />
          ) : (
            <ChevronDown size={16} className="text-gray-400" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="px-5 pb-5 space-y-3 border-t border-gray-100 pt-4">
          <div className="flex flex-wrap gap-2 text-xs">
            <a
              href={`tel:${order.customerPhone}`}
              className="flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-700 rounded-full font-medium"
            >
              <Phone size={11} /> {order.customerPhone}
            </a>
            <span className="flex items-center gap-1 px-2.5 py-1 bg-gray-50 text-gray-600 rounded-full">
              <MapPin size={11} /> {order.deliveryAddress?.fullAddress}
            </span>
          </div>

          {subOrders.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5 text-xs">
              <p className="font-bold text-slate-800 flex items-center gap-1.5">
                <Store size={13} className="text-[#25A689]" />
                <span>Shop Sub-Orders ({subOrders.length})</span>
              </p>
              {subOrders.map((sub) => (
                <div key={sub.id} className="flex items-center justify-between gap-2">
                  <span>
                    #{sub.subOrderNumber} · {sub.shopName}
                  </span>
                  <span className="font-bold text-slate-700">
                    {sub.status} · Rs. {sub.subtotal}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Items */}
          <div className="border border-gray-100 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-gray-50">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold text-gray-600">Item</th>
                  <th className="text-center px-3 py-2 font-semibold text-gray-600">Qty</th>
                  <th className="text-right px-3 py-2 font-semibold text-gray-600">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {(order.items || []).map((item, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 text-gray-800">{item.name}</td>
                    <td className="px-3 py-2 text-center text-gray-700">{item.qty}</td>
                    <td className="px-3 py-2 text-right font-medium text-gray-900">
                      Rs. {item.price * item.qty}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-gray-50 font-semibold text-gray-900">
                <tr>
                  <td className="px-3 py-2" colSpan={2}>
                    Subtotal: Rs. {order.bill?.itemTotal || 0} · Delivery: Rs.{' '}
                    {order.bill?.deliveryFee || 0}
                    {typeof order.bill?.distanceKm === 'number'
                      ? ` (${order.bill.distanceKm.toFixed(2)} km)`
                      : ''}
                    {(order.bill?.smallOrderCharge || 0) > 0
                      ? ` · Small-Order: Rs. ${order.bill?.smallOrderCharge}`
                      : ''}
                    {(order.bill?.promoDiscount || 0) > 0
                      ? ` · Promo${order.bill?.promoCode ? ` (${order.bill.promoCode})` : ''}: -Rs. ${order.bill?.promoDiscount}`
                      : ''}
                  </td>
                  <td className="px-3 py-2 text-right">Rs. {order.bill?.grandTotal || 0}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {order.riderDetails && (
            <p className="text-xs text-gray-500">
              Rider: <strong>{order.riderDetails.name}</strong> ({order.riderDetails.phone})
            </p>
          )}
          {(order.cancelReason || order.failureReason) && (
            <p className="text-xs text-red-600 font-medium">
              {order.cancelReason ? 'Cancel reason:' : 'Failure reason:'}{' '}
              {order.cancelReason || order.failureReason}
            </p>
          )}
          {order.deliveredAt && (
            <p className="text-xs text-green-600">
              Delivered at:{' '}
              {new Date(order.deliveredAt).toLocaleString('en-NP', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

const PAGE_SIZE = 25;

export const OrderHistoryModule: React.FC = () => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [subOrdersByParent, setSubOrdersByParent] = useState<Record<string, SubOrder[]>>({});
  const [shops, setShops] = useState<Shop[]>([]);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<'all' | 'delivered' | 'cancelled' | 'failed'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [shopFilter, setShopFilter] = useState('all');
  const [riderFilter, setRiderFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');

  useEffect(() => {
    Promise.all([
      getDocs(collection(db, 'shops')),
      getDocs(collection(db, 'riders')),
      getDocs(collection(db, 'categories')),
      getDocs(collection(db, 'subOrders')),
    ])
      .then(([sSnap, rSnap, cSnap, subSnap]) => {
        setShops(sSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as Shop)));
        setRiders(rSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as Rider)));
        setCategories(cSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as Category)));
        const grouped: Record<string, SubOrder[]> = {};
        subSnap.docs.forEach((d) => {
          const sub = { id: d.id, ...(d.data() as any) } as SubOrder;
          if (!grouped[sub.parentOrderId]) grouped[sub.parentOrderId] = [];
          grouped[sub.parentOrderId].push(sub);
        });
        setSubOrdersByParent(grouped);
      })
      .catch(() => {});
  }, []);

  const fetchOrders = useCallback(
    async (reset = false) => {
      setLoading(true);
      try {
        const statuses: OrderStatus[] =
          statusFilter === 'all'
            ? ['delivered', 'cancelled', 'failed', 'rejected']
            : statusFilter === 'failed'
            ? ['failed', 'rejected']
            : [statusFilter];

        const q =
          reset || !lastDoc
            ? query(
                collection(db, 'orders'),
                where('status', 'in', statuses),
                orderBy('createdAt', 'desc'),
                limit(PAGE_SIZE)
              )
            : query(
                collection(db, 'orders'),
                where('status', 'in', statuses),
                orderBy('createdAt', 'desc'),
                startAfter(lastDoc),
                limit(PAGE_SIZE)
              );

        const snap = await getDocs(q);
        const fetched = snap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        })) as Order[];

        if (reset) {
          setOrders(fetched);
        } else {
          setOrders((prev) => [...prev, ...fetched]);
        }

        setLastDoc(snap.docs[snap.docs.length - 1] || null);
        setHasMore(snap.docs.length === PAGE_SIZE);
      } catch (e) {
        console.error('Error fetching order history:', e);
      }
      setLoading(false);
    },
    [statusFilter, lastDoc]
  );

  const handleFilterChange = (status: 'all' | 'delivered' | 'cancelled' | 'failed') => {
    setStatusFilter(status);
    setLastDoc(null);
    setOrders([]);
    setHasMore(true);
  };

  useEffect(() => {
    fetchOrders(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  const displayedOrders = useMemo(() => {
    return orders.filter((o) => {
      if (shopFilter !== 'all' && !(o.shopIds || []).includes(shopFilter)) return false;
      if (riderFilter !== 'all' && o.riderId !== riderFilter) return false;
      if (categoryFilter !== 'all' && !(o.items || []).some((i) => i.categoryId === categoryFilter))
        return false;
      if (dateFilter && !(o.createdAt || '').startsWith(dateFilter)) return false;
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        return (
          o.orderNumber?.toLowerCase().includes(term) ||
          o.customerPhone?.includes(term) ||
          o.customerName?.toLowerCase().includes(term) ||
          (o.riderName || '').toLowerCase().includes(term)
        );
      }
      return true;
    });
  }, [orders, shopFilter, riderFilter, categoryFilter, dateFilter, searchTerm]);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-gray-900">Order History</h2>
        <p className="text-xs text-gray-500 mt-0.5">
          Delivered, cancelled, and failed orders with sub-order breakdown
        </p>
      </div>

      {/* Filters Bar */}
      <div className="bg-white p-4 rounded-2xl border border-gray-200 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by order ID, name, phone, rider..."
              className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-xl text-xs focus:ring-2 focus:ring-emerald-500 outline-none"
            />
          </div>
          {(['all', 'delivered', 'cancelled', 'failed'] as const).map((s) => (
            <button
              key={s}
              onClick={() => handleFilterChange(s)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition capitalize ${
                statusFilter === s
                  ? 'bg-emerald-600 text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {s === 'all' ? 'All History' : s}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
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
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
          />
        </div>
      </div>

      {/* Orders List */}
      {displayedOrders.length === 0 && !loading ? (
        <div className="text-center py-16 text-gray-400">
          <Clock size={40} className="mx-auto mb-3 opacity-40" />
          <p className="text-sm font-medium">No matching orders found</p>
        </div>
      ) : (
        <div className="space-y-3">
          {displayedOrders.map((order) => (
            <HistoryCard
              key={order.id}
              order={order}
              subOrders={subOrdersByParent[order.id] || []}
            />
          ))}
        </div>
      )}

      {hasMore && !searchTerm && (
        <div className="flex justify-center pt-2">
          <button
            onClick={() => fetchOrders(false)}
            disabled={loading}
            className="flex items-center gap-2 px-6 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold rounded-xl transition disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 size={14} className="animate-spin" /> Loading...
              </>
            ) : (
              <>
                Load More <ArrowRight size={14} />
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
};
