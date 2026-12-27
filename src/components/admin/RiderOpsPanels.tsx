'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  Flame,
  MapPin,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import {
  DEFAULT_RIDER_OPS_CONFIG,
  deleteRiderHotspot,
  refreshRiderHotspots,
  reviewOvertimeRequest,
  reviewRiderPenaltyTx,
  saveRiderOpsConfig,
  sweepExpiredRiderAssignments,
  todayDateString,
  upsertCustomHotspot,
  verifyCashDepositTx,
} from '@/services/riderOpsService';
import {
  RiderAssignment,
  RiderCashLedgerEntry,
  RiderHotspot,
  RiderLocation,
  RiderOpsConfig,
  RiderOvertimeRequest,
  RiderPenalty,
  RiderSlot,
} from '@/types';

export const RiderSlotsAndOvertimePanel: React.FC = () => {
  const [slots, setSlots] = useState<RiderSlot[]>([]);
  const [overtime, setOvertime] = useState<RiderOvertimeRequest[]>([]);
  const [date, setDate] = useState(todayDateString());
  const [startTime, setStartTime] = useState('07:00');
  const [endTime, setEndTime] = useState('10:00');
  const [zone, setZone] = useState('Hetauda Central');
  const [maxRiders, setMaxRiders] = useState(5);
  const [incentive, setIncentive] = useState(0);
  const [demand, setDemand] = useState<'LOW' | 'MEDIUM' | 'HIGH'>('HIGH');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const unsub1 = onSnapshot(
      query(collection(db, 'riderSlots'), orderBy('date', 'desc'), limit(20)),
      (snap) => setSlots(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RiderSlot, 'id'>) })))
    );
    const unsub2 = onSnapshot(
      query(collection(db, 'riderOvertimeRequests'), orderBy('createdAt', 'desc'), limit(20)),
      (snap) =>
        setOvertime(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RiderOvertimeRequest, 'id'>) })))
    );
    return () => {
      unsub1();
      unsub2();
    };
  }, []);

  const handleCreateSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const ref = doc(collection(db, 'riderSlots'));
      const slot: RiderSlot = {
        id: ref.id,
        date,
        startTime,
        endTime,
        zone,
        eligibleCategories: ['ALL'],
        maxRiders: Number(maxRiders) || 1,
        bookedCount: 0,
        status: 'open',
        bookingDeadline: `${date}T${startTime}:00.000Z`,
        cancellationWindowMinutes: 60,
        incentiveAmount: Number(incentive) || 0,
        expectedDemand: demand,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await setDoc(ref, slot);
    } finally {
      setSaving(false);
    }
  };

  const handleReviewOt = async (id: string, status: 'approved' | 'rejected') => {
    await reviewOvertimeRequest({
      requestId: id,
      status,
      actorEmail: auth.currentUser?.email || 'admin@gozi.app',
    });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Create & Manage Part-Time Slots */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Calendar className="text-emerald-600" size={18} />
          <h3 className="text-sm font-black text-gray-900">Part-Time Working Slots</h3>
        </div>

        <form onSubmit={handleCreateSlot} className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 bg-gray-50 p-3 rounded-xl border border-gray-100">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="px-2.5 py-2 text-xs font-bold border rounded-lg bg-white"
            required
          />
          <input
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            className="px-2.5 py-2 text-xs font-bold border rounded-lg bg-white"
            required
          />
          <input
            type="time"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            className="px-2.5 py-2 text-xs font-bold border rounded-lg bg-white"
            required
          />
          <select
            value={zone}
            onChange={(e) => setZone(e.target.value)}
            className="px-2.5 py-2 text-xs font-bold border rounded-lg bg-white"
          >
            {DEFAULT_RIDER_OPS_CONFIG.zones.map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>
          <input
            type="number"
            min={1}
            value={maxRiders}
            onChange={(e) => setMaxRiders(Number(e.target.value))}
            placeholder="Max Riders"
            className="px-2.5 py-2 text-xs font-bold border rounded-lg bg-white"
          />
          <select
            value={demand}
            onChange={(e) => setDemand(e.target.value as 'LOW' | 'MEDIUM' | 'HIGH')}
            className="px-2.5 py-2 text-xs font-bold border rounded-lg bg-white"
          >
            <option value="HIGH">High Demand</option>
            <option value="MEDIUM">Medium Demand</option>
            <option value="LOW">Low Demand</option>
          </select>
          <input
            type="number"
            min={0}
            value={incentive}
            onChange={(e) => setIncentive(Number(e.target.value))}
            placeholder="Bonus Rs."
            className="px-2.5 py-2 text-xs font-bold border rounded-lg bg-white"
          />
          <button
            type="submit"
            disabled={saving}
            className="col-span-2 sm:col-span-2 flex items-center justify-center gap-1.5 bg-emerald-600 text-white text-xs font-black rounded-lg py-2 hover:bg-emerald-700"
          >
            <Plus size={14} /> Publish Slot
          </button>
        </form>

        <div className="space-y-2 max-h-80 overflow-y-auto">
          {slots.map((s) => (
            <div key={s.id} className="flex items-center justify-between p-3 rounded-xl border border-gray-100 bg-gray-50/70">
              <div>
                <p className="text-xs font-black text-gray-900">
                  {s.date} • {s.startTime} – {s.endTime}
                </p>
                <p className="text-[11px] text-gray-500 font-semibold">
                  {s.zone} • {s.bookedCount}/{s.maxRiders} booked • {s.status.toUpperCase()}
                </p>
              </div>
              {s.status !== 'cancelled' && (
                <button
                  onClick={() => updateDoc(doc(db, 'riderSlots', s.id), { status: 'cancelled' })}
                  className="text-[11px] font-bold text-red-600 hover:underline"
                >
                  Cancel Slot
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Full-Time Overtime Approvals */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Clock className="text-amber-600" size={18} />
          <h3 className="text-sm font-black text-gray-900">Full-Time Overtime Requests</h3>
        </div>

        <div className="space-y-2.5 max-h-96 overflow-y-auto">
          {overtime.length === 0 && (
            <p className="text-xs text-gray-500">No overtime requests submitted yet.</p>
          )}
          {overtime.map((ot) => (
            <div key={ot.id} className="p-3 rounded-xl border border-gray-100 bg-gray-50/70 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black text-gray-900">
                  {ot.riderName} • {ot.date}
                </p>
                <p className="text-[11px] text-gray-600 font-semibold">
                  {ot.requestedStartTime} – {ot.requestedEndTime}
                  {ot.reason ? ` • "${ot.reason}"` : ''}
                </p>
                <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-gray-200 text-gray-700">
                  {ot.status.toUpperCase()}
                </span>
              </div>
              {ot.status === 'pending' && (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => handleReviewOt(ot.id, 'approved')}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold hover:bg-emerald-700"
                  >
                    Approve
                  </button>
                  <button
                    onClick={() => handleReviewOt(ot.id, 'rejected')}
                    className="px-2.5 py-1.5 rounded-lg bg-red-100 text-red-700 text-[11px] font-bold hover:bg-red-200"
                  >
                    Reject
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const RiderCashAndPenaltiesPanel: React.FC = () => {
  const [cashEntries, setCashEntries] = useState<RiderCashLedgerEntry[]>([]);
  const [penalties, setPenalties] = useState<RiderPenalty[]>([]);
  const [sweeping, setSweeping] = useState(false);
  const [sweepMsg, setSweepMsg] = useState('');

  useEffect(() => {
    const unsub1 = onSnapshot(
      query(collection(db, 'riderCashLedger'), orderBy('createdAt', 'desc'), limit(25)),
      (snap) => setCashEntries(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RiderCashLedgerEntry, 'id'>) })))
    );
    const unsub2 = onSnapshot(
      query(collection(db, 'riderPenalties'), orderBy('createdAt', 'desc'), limit(25)),
      (snap) => setPenalties(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RiderPenalty, 'id'>) })))
    );
    return () => {
      unsub1();
      unsub2();
    };
  }, []);

  const handleSweepTimeouts = async () => {
    setSweeping(true);
    try {
      const count = await sweepExpiredRiderAssignments();
      setSweepMsg(`Checked expired 2-min assignments: ${count} reassigned/penalized.`);
    } finally {
      setSweeping(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Cash Deposit Verification */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Banknote className="text-amber-600" size={18} />
          <h3 className="text-sm font-black text-gray-900">COD Cash Deposits Verification</h3>
        </div>
        <div className="space-y-2.5 max-h-96 overflow-y-auto">
          {cashEntries.filter((c) => c.type === 'DEPOSIT_DECLARED').length === 0 && (
            <p className="text-xs text-gray-500">No cash deposit declarations yet.</p>
          )}
          {cashEntries
            .filter((c) => c.type === 'DEPOSIT_DECLARED')
            .map((c) => (
              <div key={c.id} className="p-3 rounded-xl border border-gray-100 bg-amber-50/40 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-black text-gray-900">
                    {c.riderName} • Rs. {c.amount.toLocaleString('en-NP')}
                  </p>
                  <p className="text-[11px] text-gray-600">
                    {c.method} {c.reference ? `• Ref: ${c.reference}` : ''} • {c.date}
                  </p>
                  <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-white border text-amber-800">
                    {c.status}
                  </span>
                </div>
                {c.status === 'PENDING_VERIFICATION' && (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        verifyCashDepositTx({
                          entryId: c.id,
                          approved: true,
                          actorEmail: auth.currentUser?.email || 'admin',
                        })
                      }
                      className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                      title="Verify & Clear Balance"
                    >
                      <CheckCircle2 size={15} />
                    </button>
                    <button
                      onClick={() =>
                        verifyCashDepositTx({
                          entryId: c.id,
                          approved: false,
                          actorEmail: auth.currentUser?.email || 'admin',
                          rejectionReason: 'Cash not received',
                        })
                      }
                      className="p-1.5 rounded-lg bg-red-100 text-red-700 hover:bg-red-200"
                      title="Reject"
                    >
                      <XCircle size={15} />
                    </button>
                  </div>
                )}
              </div>
            ))}
        </div>
      </div>

      {/* Penalties & Missed Assignment Sweep */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="text-red-600" size={18} />
            <h3 className="text-sm font-black text-gray-900">Penalties & 2-Min Timeout Sweep</h3>
          </div>
          <button
            onClick={handleSweepTimeouts}
            disabled={sweeping}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold hover:bg-slate-800"
          >
            <RefreshCw size={12} className={sweeping ? 'animate-spin' : ''} />
            Sweep Expired
          </button>
        </div>

        {sweepMsg && <p className="text-xs font-bold text-emerald-700 bg-emerald-50 p-2 rounded-lg">{sweepMsg}</p>}

        <div className="space-y-2.5 max-h-96 overflow-y-auto">
          {penalties.length === 0 && <p className="text-xs text-gray-500">No penalties recorded.</p>}
          {penalties.map((p) => (
            <div key={p.id} className="p-3 rounded-xl border border-red-100 bg-red-50/40 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black text-gray-900">
                  {p.riderName} • Rs. {p.amount} ({p.orderNumber || p.reason})
                </p>
                <p className="text-[11px] text-gray-600">{p.description}</p>
                {p.disputeReason && (
                  <p className="text-[11px] text-amber-800 font-bold mt-0.5">
                    Dispute: &quot;{p.disputeReason}&quot;
                  </p>
                )}
                <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-white border text-red-700">
                  {p.status}
                </span>
              </div>
              {(p.status === 'ACTIVE' || p.status === 'DISPUTED') && (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() =>
                      reviewRiderPenaltyTx({
                        penaltyId: p.id,
                        waive: true,
                        actorEmail: auth.currentUser?.email || 'admin',
                        reviewNote: 'Waived by admin',
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                  >
                    Waive
                  </button>
                  {p.status === 'DISPUTED' && (
                    <button
                      onClick={() =>
                        reviewRiderPenaltyTx({
                          penaltyId: p.id,
                          waive: false,
                          actorEmail: auth.currentUser?.email || 'admin',
                          reviewNote: 'Upheld by admin',
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-bold"
                    >
                      Uphold
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const RiderLiveMapAndConfigPanel: React.FC = () => {
  const [locations, setLocations] = useState<RiderLocation[]>([]);
  const [assignments, setAssignments] = useState<RiderAssignment[]>([]);
  const [hotspots, setHotspots] = useState<RiderHotspot[]>([]);
  const [config, setConfig] = useState<RiderOpsConfig>(DEFAULT_RIDER_OPS_CONFIG);
  const [refreshingHotspots, setRefreshingHotspots] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // Custom Hotspot Form
  const [hsZone, setHsZone] = useState('Hetauda Central');
  const [hsLabel, setHsLabel] = useState('');
  const [hsLat, setHsLat] = useState('27.4287');
  const [hsLng, setHsLng] = useState('85.0331');
  const [hsDemand, setHsDemand] = useState<RiderHotspot['demandLevel']>('HIGH');
  const [hsRadius, setHsRadius] = useState(700);
  const [addingHs, setAddingHs] = useState(false);

  const handleAddCustomHotspot = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingHs(true);
    try {
      await upsertCustomHotspot({
        zone: hsZone,
        label: hsLabel || `${hsZone} Hotspot`,
        lat: Number(hsLat),
        lng: Number(hsLng),
        radiusMeters: Number(hsRadius) || 700,
        demandLevel: hsDemand,
      });
      setHsLabel('');
    } finally {
      setAddingHs(false);
    }
  };

  useEffect(() => {
    const unsub1 = onSnapshot(query(collection(db, 'riderLocation'), limit(100)), (snap) =>
      setLocations(snap.docs.map((d) => d.data() as RiderLocation))
    );
    const unsub2 = onSnapshot(
      query(collection(db, 'riderAssignments'), orderBy('createdAt', 'desc'), limit(15)),
      (snap) => setAssignments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RiderAssignment, 'id'>) })))
    );
    const unsub3 = onSnapshot(query(collection(db, 'riderHotspots'), limit(40)), (snap) =>
      setHotspots(snap.docs.map((d) => d.data() as RiderHotspot))
    );
    const unsub4 = onSnapshot(doc(db, 'settings', 'riderConfig'), (snap) => {
      if (snap.exists()) setConfig({ ...DEFAULT_RIDER_OPS_CONFIG, ...(snap.data() as Partial<RiderOpsConfig>) });
    });
    return () => {
      unsub1();
      unsub2();
      unsub3();
      unsub4();
    };
  }, []);

  const handleRefreshHotspots = async () => {
    setRefreshingHotspots(true);
    try {
      await refreshRiderHotspots();
    } finally {
      setRefreshingHotspots(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      await saveRiderOpsConfig(config);
    } finally {
      setSavingConfig(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Live Rider Locations & Active Assignments */}
      <div className="lg:col-span-2 bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MapPin className="text-emerald-600" size={18} />
            <h3 className="text-sm font-black text-gray-900">Live Fleet Locations & Hotspots</h3>
          </div>
          <button
            onClick={handleRefreshHotspots}
            disabled={refreshingHotspots}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-600 text-white text-xs font-bold hover:bg-orange-700"
          >
            <Flame size={13} />
            {refreshingHotspots ? 'Refreshing...' : 'Refresh Hotspots'}
          </button>
        </div>

        {/* Custom Hotspot Creator */}
        <form onSubmit={handleAddCustomHotspot} className="grid grid-cols-2 sm:grid-cols-6 gap-2 bg-orange-50/40 p-3 rounded-xl border border-orange-100">
          <input
            placeholder="Zone Name"
            value={hsZone}
            onChange={(e) => setHsZone(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-bold border rounded-lg bg-white"
            required
          />
          <input
            placeholder="Spot Label"
            value={hsLabel}
            onChange={(e) => setHsLabel(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-bold border rounded-lg bg-white"
          />
          <input
            placeholder="Paste Coords (27.4287, 85.0331)"
            value={`${hsLat}, ${hsLng}`}
            onChange={(e) => {
              const parts = e.target.value.split(',').map((s) => s.trim());
              if (parts.length === 2 && !Number.isNaN(Number(parts[0])) && !Number.isNaN(Number(parts[1]))) {
                setHsLat(parts[0]);
                setHsLng(parts[1]);
              }
            }}
            className="col-span-2 px-2.5 py-1.5 text-xs font-bold border rounded-lg bg-white"
            title="Paste Google Maps coordinates as: Latitude, Longitude"
            required
          />
          <select
            value={hsDemand}
            onChange={(e) => setHsDemand(e.target.value as RiderHotspot['demandLevel'])}
            className="px-2.5 py-1.5 text-xs font-bold border rounded-lg bg-white"
          >
            <option value="SURGE">SURGE</option>
            <option value="HIGH">HIGH</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="LOW">LOW</option>
          </select>
          <button
            type="submit"
            disabled={addingHs}
            className="bg-slate-900 text-white text-xs font-black rounded-lg px-3 py-1.5 hover:bg-slate-800"
          >
            {addingHs ? 'Adding...' : '+ Add Pin'}
          </button>
        </form>

        {/* Hotspots Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
          {hotspots.length === 0 && (
            <p className="text-xs text-gray-500 col-span-full">
              No hotspots yet. Click &quot;Refresh Hotspots&quot; to cluster real orders or add a custom pin above.
            </p>
          )}
          {hotspots.map((h) => (
            <div key={h.id} className="p-3 rounded-xl border border-orange-100 bg-orange-50/50 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-black text-gray-900 truncate">{h.zone}</span>
                <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-orange-600 text-white">
                  {h.demandLevel}
                </span>
              </div>
              <p className="text-[11px] text-gray-600">
                {h.orderCount} orders • {h.isCustom ? 'Custom Pin' : 'Auto Cluster'}
              </p>
              <p className="text-[11px] font-bold text-emerald-700">
                {h.nearestRiderName
                  ? `Nearest: ${h.nearestRiderName} (${h.nearestRiderDistanceKm} km)`
                  : 'No online rider nearby'}
              </p>
              <button
                type="button"
                onClick={() => deleteRiderHotspot(h.id)}
                className="text-[10px] font-bold text-red-600 hover:underline"
              >
                Remove Hotspot
              </button>
            </div>
          ))}
        </div>

        {/* Live Riders Coordinates */}
        <div className="space-y-2">
          <p className="text-xs font-black text-gray-700 uppercase">Active Rider GPS Feeds ({locations.length})</p>
          {locations.length === 0 ? (
            <p className="text-xs text-gray-500">No live GPS updates received yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {locations.map((loc) => (
                <div key={loc.riderId} className="p-3 rounded-xl border border-gray-100 bg-gray-50 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-black text-gray-900">
                      {loc.riderName} ({loc.riderType})
                    </p>
                    <p className="text-[11px] text-gray-500">
                      {loc.zone} • {loc.lat.toFixed(4)}, {loc.lng.toFixed(4)}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800">
                    {loc.status.toUpperCase()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Assignments */}
        <div className="space-y-2">
          <p className="text-xs font-black text-gray-700 uppercase">Recent Rider Assignments</p>
          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {assignments.map((a) => (
              <div key={a.id} className="flex items-center justify-between p-2.5 rounded-xl border border-gray-100 text-xs">
                <span className="font-bold text-gray-900">
                  {a.orderNumber} → {a.riderName}
                </span>
                <span className="font-black text-emerald-700">{a.status}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Global Rider Operations Config */}
      <form onSubmit={handleSaveConfig} className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Settings className="text-slate-700" size={18} />
          <h3 className="text-sm font-black text-gray-900">Fleet Rules & Splits</h3>
        </div>

        <div>
          <label className="text-[11px] font-bold text-gray-600">Default Full-Time Salary (Rs.)</label>
          <input
            type="number"
            value={config.defaultFullTimeSalary}
            onChange={(e) => setConfig({ ...config, defaultFullTimeSalary: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[11px] font-bold text-gray-600">Overtime Rider %</label>
            <input
              type="number"
              value={config.overtimeRiderPct}
              onChange={(e) => setConfig({ ...config, overtimeRiderPct: Number(e.target.value) })}
              className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-gray-600">Part-Time Rider %</label>
            <input
              type="number"
              value={config.partTimeRiderPct}
              onChange={(e) => setConfig({ ...config, partTimeRiderPct: Number(e.target.value) })}
              className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[11px] font-bold text-gray-600">Ack Timeout (sec)</label>
            <input
              type="number"
              value={config.assignmentAckTimeoutSeconds}
              onChange={(e) => setConfig({ ...config, assignmentAckTimeoutSeconds: Number(e.target.value) })}
              className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-gray-600">Missed Penalty (Rs.)</label>
            <input
              type="number"
              value={config.missedAssignmentPenaltyRs}
              onChange={(e) => setConfig({ ...config, missedAssignmentPenaltyRs: Number(e.target.value) })}
              className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={savingConfig}
          className="w-full flex items-center justify-center gap-1.5 bg-emerald-600 text-white text-xs font-black rounded-xl py-2.5 hover:bg-emerald-700"
        >
          <ShieldCheck size={15} />
          {savingConfig ? 'Saving...' : 'Save Fleet Settings'}
        </button>
      </form>
    </div>
  );
};
