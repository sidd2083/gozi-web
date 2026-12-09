'use client';

import React, { useEffect, useState } from 'react';
import { Bike, CheckCircle2, Download, Loader2, Save } from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { DEFAULT_RIDER_OPS_CONFIG, exportSystemBackupSnapshot, saveRiderOpsConfig } from '@/services/riderOpsService';
import { RiderOpsConfig } from '@/types';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const RiderMasterSettingsCard: React.FC = () => {
  const [config, setConfig] = useState<RiderOpsConfig>(DEFAULT_RIDER_OPS_CONFIG);
  const [zonesText, setZonesText] = useState(DEFAULT_RIDER_OPS_CONFIG.zones.join(', '));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  const handleExportBackup = async () => {
    setBackingUp(true);
    try {
      const snap = await exportSystemBackupSnapshot(auth.currentUser?.email || 'admin@gozi.app');
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gozi-backup-${snap.createdAt.slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setBackingUp(false);
    }
  };

  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'settings', 'riderConfig'), (snap) => {
      if (snap.exists()) {
        const merged = { ...DEFAULT_RIDER_OPS_CONFIG, ...(snap.data() as Partial<RiderOpsConfig>) };
        setConfig(merged);
        setZonesText((merged.zones || DEFAULT_RIDER_OPS_CONFIG.zones).join(', '));
      }
    });
    return () => unsub();
  }, []);

  const toggleDay = (day: number) => {
    const days = config.defaultWorkingDays || [];
    const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b);
    setConfig({ ...config, defaultWorkingDays: next });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    try {
      const parsedZones = zonesText
        .split(',')
        .map((z) => z.trim())
        .filter(Boolean);
      await saveRiderOpsConfig({
        ...config,
        zones: parsedZones.length > 0 ? parsedZones : DEFAULT_RIDER_OPS_CONFIG.zones,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="bg-white rounded-3xl border border-gray-200 p-6 space-y-5 shadow-xs">
      <div className="flex items-center justify-between border-b border-gray-100 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <Bike size={20} />
          </div>
          <div>
            <h3 className="text-sm font-black text-gray-900">
              Rider Fleet, Shifts, Splits & Penalties (Master Settings)
            </h3>
            <p className="text-xs text-gray-500">
              Controls Full-Time salaries, shifts, overtime splits, Part-Time fee shares, timeouts, penalties, and operating zones.
            </p>
          </div>
        </div>
        {saved && (
          <span className="flex items-center gap-1 text-xs font-black text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-full">
            <CheckCircle2 size={14} /> Saved
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className="text-[11px] font-bold text-gray-600">Default Full-Time Salary (Rs.)</label>
          <input
            type="number"
            value={config.defaultFullTimeSalary}
            onChange={(e) => setConfig({ ...config, defaultFullTimeSalary: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
          />
        </div>
        <div>
          <label className="text-[11px] font-bold text-gray-600">Default Shift Start</label>
          <input
            type="time"
            value={config.defaultShiftStartTime}
            onChange={(e) => setConfig({ ...config, defaultShiftStartTime: e.target.value })}
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
          />
        </div>
        <div>
          <label className="text-[11px] font-bold text-gray-600">Default Shift End</label>
          <input
            type="time"
            value={config.defaultShiftEndTime}
            onChange={(e) => setConfig({ ...config, defaultShiftEndTime: e.target.value })}
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
          />
        </div>
        <div>
          <label className="text-[11px] font-bold text-gray-600">Default Break (Mins)</label>
          <input
            type="number"
            value={config.defaultBreakMinutes}
            onChange={(e) => setConfig({ ...config, defaultBreakMinutes: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
          />
        </div>

        <div>
          <label className="text-[11px] font-bold text-gray-600">Order Base Pay (Rs.)</label>
          <input
            type="number"
            min={0}
            value={config.payoutBaseRs}
            onChange={(e) => setConfig({ ...config, payoutBaseRs: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
          />
        </div>
        <div>
          <label className="text-[11px] font-bold text-gray-600">Extra Rs./km (after 1 km)</label>
          <input
            type="number"
            min={0}
            value={config.payoutPerKmAfter1KmRs}
            onChange={(e) => setConfig({ ...config, payoutPerKmAfter1KmRs: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
          />
        </div>
        <div>
          <label className="text-[11px] font-bold text-gray-600">Full-Time Normal (Min / Max Rs.)</label>
          <div className="grid grid-cols-2 gap-1.5 mt-1">
            <input
              type="number"
              value={config.payoutFullTimeMinRs}
              onChange={(e) => setConfig({ ...config, payoutFullTimeMinRs: Number(e.target.value) })}
              className="px-2.5 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            />
            <input
              type="number"
              value={config.payoutFullTimeMaxRs}
              onChange={(e) => setConfig({ ...config, payoutFullTimeMaxRs: Number(e.target.value) })}
              className="px-2.5 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            />
          </div>
        </div>
        <div>
          <label className="text-[11px] font-bold text-gray-600">Part-Time / OT (Min / Max Rs.)</label>
          <div className="grid grid-cols-2 gap-1.5 mt-1">
            <input
              type="number"
              value={config.payoutPartTimeMinRs}
              onChange={(e) => setConfig({ ...config, payoutPartTimeMinRs: Number(e.target.value) })}
              className="px-2.5 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            />
            <input
              type="number"
              value={config.payoutPartTimeMaxRs}
              onChange={(e) => setConfig({ ...config, payoutPartTimeMaxRs: Number(e.target.value), payoutOvertimeMaxRs: Number(e.target.value) })}
              className="px-2.5 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            />
          </div>
        </div>
        <div>
          <label className="text-[11px] font-bold text-gray-600">Night Shift Window (9 PM - 12 AM)</label>
          <div className="grid grid-cols-2 gap-1.5 mt-1">
            <input
              type="time"
              value={config.nightShiftStartTime}
              onChange={(e) => setConfig({ ...config, nightShiftStartTime: e.target.value })}
              className="px-2 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            />
            <input
              type="time"
              value={config.nightShiftEndTime}
              onChange={(e) => setConfig({ ...config, nightShiftEndTime: e.target.value })}
              className="px-2 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            />
          </div>
        </div>
        <div>
          <label className="text-[11px] font-bold text-gray-600">Night Shift Pay (Min / Max Rs.)</label>
          <div className="grid grid-cols-2 gap-1.5 mt-1">
            <input
              type="number"
              value={config.payoutNightMinRs}
              onChange={(e) => setConfig({ ...config, payoutNightMinRs: Number(e.target.value) })}
              className="px-2.5 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            />
            <input
              type="number"
              value={config.payoutNightMaxRs}
              onChange={(e) => setConfig({ ...config, payoutNightMaxRs: Number(e.target.value) })}
              className="px-2.5 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            />
          </div>
        </div>
        <div>
          <label className="text-[11px] font-bold text-gray-600">Ack Timeout (Seconds)</label>
          <input
            type="number"
            min={30}
            value={config.assignmentAckTimeoutSeconds}
            onChange={(e) => setConfig({ ...config, assignmentAckTimeoutSeconds: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
          />
        </div>
        <div>
          <label className="text-[11px] font-bold text-gray-600">Missed Order Penalty (Rs.)</label>
          <input
            type="number"
            min={0}
            value={config.missedAssignmentPenaltyRs}
            onChange={(e) => setConfig({ ...config, missedAssignmentPenaltyRs: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div>
          <label className="text-[11px] font-bold text-gray-600 block mb-1.5">Default Working Days</label>
          <div className="flex flex-wrap gap-1.5">
            {DAY_LABELS.map((lbl, idx) => (
              <button
                type="button"
                key={lbl}
                onClick={() => toggleDay(idx)}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition ${
                  (config.defaultWorkingDays || []).includes(idx)
                    ? 'bg-emerald-600 text-white'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-[11px] font-bold text-gray-600">Slot Cancellation Window (Minutes before start)</label>
          <input
            type="number"
            min={0}
            value={config.slotCancellationWindowMinutes}
            onChange={(e) => setConfig({ ...config, slotCancellationWindowMinutes: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
          />
        </div>
      </div>

      <div>
        <label className="text-[11px] font-bold text-gray-600">Operating Zones (comma-separated)</label>
        <input
          value={zonesText}
          onChange={(e) => setZonesText(e.target.value)}
          className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
          placeholder="Hetauda Central, Main Road, Chaughada, Hatiya"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={handleExportBackup}
          disabled={backingUp}
          className="flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-black rounded-xl transition disabled:opacity-50"
        >
          {backingUp ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
          <span>{backingUp ? 'Exporting Backup...' : 'Export System JSON Backup'}</span>
        </button>

        <button
          type="submit"
          disabled={saving}
          className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black rounded-xl transition disabled:opacity-50"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          <span>Save Rider Master Settings</span>
        </button>
      </div>
    </form>
  );
};
