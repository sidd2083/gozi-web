'use client';

import React, { useEffect, useState } from 'react';
import {
  Bike,
  CheckCircle,
  DollarSign,
  Edit2,
  KeyRound,
  Lock,
  MapPin,
  Phone,
  Plus,
  ShieldAlert,
  UserCheck,
  UserX,
} from 'lucide-react';
import {
  collection,
  doc,
  increment,
  onSnapshot,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { getNextRiderNumber } from '@/services/counterService';
import {
  changeRiderTypeWithAudit,
  provisionRiderAuthAccount,
  setRiderAccountStatus,
  triggerRiderPasswordReset,
} from '@/services/riderAuthService';
import { DEFAULT_RIDER_OPS_CONFIG } from '@/services/riderOpsService';
import { Rider, RiderPayoutRecord, RiderStatus, RiderType } from '@/types';
import {
  RiderCashAndPenaltiesPanel,
  RiderLiveMapAndConfigPanel,
  RiderSlotsAndOvertimePanel,
} from './RiderOpsPanels';

interface RidersModuleProps {
  onOnlineCountChange?: (count: number) => void;
}

type SubTab = 'fleet' | 'slots' | 'cash' | 'map';

export const RidersModule: React.FC<RidersModuleProps> = ({ onOnlineCountChange }) => {
  const [subTab, setSubTab] = useState<SubTab>('fleet');
  const [riders, setRiders] = useState<Rider[]>([]);
  const [selectedRider, setSelectedRider] = useState<Rider | null>(null);
  const [statusBanner, setStatusBanner] = useState<string>('');

  // Create / Edit Modal
  const [showRiderModal, setShowRiderModal] = useState(false);
  const [editingRider, setEditingRider] = useState<Rider | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [addressInput, setAddressInput] = useState('Hetauda');
  const [zoneInput, setZoneInput] = useState('Hetauda Central');
  const [vehicleInput, setVehicleInput] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [tempPassInput, setTempPassInput] = useState('');
  const [riderTypeInput, setRiderTypeInput] = useState<RiderType>('PART_TIME');
  const [salaryInput, setSalaryInput] = useState(22000);
  const [shiftStartInput, setShiftStartInput] = useState('09:00');
  const [shiftEndInput, setShiftEndInput] = useState('18:00');
  const [overtimePctInput, setOvertimePctInput] = useState(80);
  const [partTimePctInput, setPartTimePctInput] = useState(90);
  const [modalError, setModalError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Payout Modal
  const [showPayoutModal, setShowPayoutModal] = useState(false);
  const [payoutAmountInput, setPayoutAmountInput] = useState<number>(0);
  const [payoutMethodInput, setPayoutMethodInput] = useState<'Cash' | 'eSewa' | 'Khalti' | 'Bank Transfer'>('Cash');
  const [payoutNoteInput, setPayoutNoteInput] = useState('');

  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'riders'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Rider, 'id'>) }));
      list.sort((a, b) => (a.riderNumber || '').localeCompare(b.riderNumber || ''));
      setRiders(list);
      onOnlineCountChange?.(list.filter((r) => r.status === 'online' || r.status === 'busy').length);
    });
    return () => unsub();
  }, [onOnlineCountChange]);

  const handleOpenAdd = () => {
    setEditingRider(null);
    setNameInput('');
    setPhoneInput('');
    setAddressInput('Hetauda');
    setZoneInput('Hetauda Central');
    setVehicleInput('');
    setUsernameInput('');
    setTempPassInput('');
    setRiderTypeInput('PART_TIME');
    setSalaryInput(22000);
    setShiftStartInput('09:00');
    setShiftEndInput('18:00');
    setOvertimePctInput(80);
    setPartTimePctInput(90);
    setModalError('');
    setShowRiderModal(true);
  };

  const handleOpenEdit = (r: Rider) => {
    setEditingRider(r);
    setNameInput(r.name);
    setPhoneInput(r.phone);
    setAddressInput(r.address || 'Hetauda');
    setZoneInput(r.zone || 'Hetauda Central');
    setVehicleInput(r.vehicleNumber || '');
    setUsernameInput(r.username || r.loginId || '');
    setTempPassInput('');
    setRiderTypeInput(r.riderType || 'PART_TIME');
    setSalaryInput(r.monthlySalary ?? 22000);
    setShiftStartInput(r.shiftStartTime || '09:00');
    setShiftEndInput(r.shiftEndTime || '18:00');
    setOvertimePctInput(r.overtimeRiderPct ?? 80);
    setPartTimePctInput(r.partTimeRiderPct ?? 90);
    setModalError('');
    setShowRiderModal(true);
  };

  const handleSaveRider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim() || !phoneInput.trim()) {
      setModalError('Name and phone are required.');
      return;
    }

    setIsSaving(true);
    setModalError('');
    try {
      const now = new Date().toISOString();
      const actorEmail = auth.currentUser?.email || 'admin@gozi.app';

      if (editingRider) {
        if ((editingRider.riderType || 'PART_TIME') !== riderTypeInput) {
          await changeRiderTypeWithAudit({
            riderId: editingRider.id,
            newType: riderTypeInput,
            monthlySalary: Number(salaryInput),
            overtimeRiderPct: Number(overtimePctInput),
            partTimeRiderPct: Number(partTimePctInput),
            actorEmail,
          });
        }
        await updateDoc(doc(db, 'riders', editingRider.id), {
          name: nameInput.trim(),
          phone: phoneInput.trim(),
          address: addressInput.trim(),
          zone: zoneInput,
          vehicleNumber: vehicleInput.trim(),
          riderType: riderTypeInput,
          monthlySalary: Number(salaryInput),
          shiftStartTime: shiftStartInput,
          shiftEndTime: shiftEndInput,
          overtimeRiderPct: Number(overtimePctInput),
          partTimeRiderPct: Number(partTimePctInput),
          updatedAt: now,
        });
        setStatusBanner(`Updated rider ${nameInput.trim()}.`);
      } else {
        const nextNum = await getNextRiderNumber();
        const newRef = doc(collection(db, 'riders'));
        const cleanUser = usernameInput.trim() || `gozi_${nextNum.toLowerCase()}`;
        const authRes = await provisionRiderAuthAccount({
          riderId: newRef.id,
          username: cleanUser,
          tempPassword: tempPassInput,
          displayName: nameInput.trim(),
        });

        const newRider: Rider = {
          id: newRef.id,
          riderNumber: nextNum,
          authUid: authRes.uid,
          username: authRes.username,
          mustChangePassword: true,
          name: nameInput.trim(),
          phone: phoneInput.trim(),
          address: addressInput.trim(),
          zone: zoneInput,
          vehicleNumber: vehicleInput.trim(),
          riderType: riderTypeInput,
          commissionType: 'percentage',
          commissionRate: Number(partTimePctInput),
          monthlySalary: Number(salaryInput),
          shiftStartTime: shiftStartInput,
          shiftEndTime: shiftEndInput,
          breakMinutes: 45,
          breakEnabled: true,
          workingDays: [0, 1, 2, 3, 4, 5],
          overtimeRiderPct: Number(overtimePctInput),
          partTimeRiderPct: Number(partTimePctInput),
          status: 'offline',
          isActive: true,
          currentOrderId: null,
          currentAssignmentId: null,
          todayDeliveries: 0,
          todayEarnings: 0,
          totalDeliveries: 0,
          unpaidBalance: 0,
          totalEarnings: 0,
          cashToDeposit: 0,
          missedAssignmentsCount: 0,
          penaltiesTotal: 0,
          payoutHistory: [],
          createdAt: now,
          updatedAt: now,
        };
        await setDoc(newRef, newRider);
        setStatusBanner(`Created rider ${newRider.name} (@${authRes.username}) with Firebase Auth.`);
      }

      setShowRiderModal(false);
    } catch (err: any) {
      setModalError(err?.message || 'Failed to save rider.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (r: Rider) => {
    await setRiderAccountStatus({
      riderId: r.id,
      authUid: r.authUid,
      isActive: !r.isActive,
      actorEmail: auth.currentUser?.email || 'admin@gozi.app',
    });
    setStatusBanner(`${r.name} is now ${!r.isActive ? 'ACTIVE' : 'SUSPENDED'}.`);
  };

  const handleResetPassword = async (r: Rider) => {
    const uname = r.username || r.loginId;
    if (!uname) return;
    const email = await triggerRiderPasswordReset({
      riderId: r.id,
      username: uname,
      authUid: r.authUid,
      actorEmail: auth.currentUser?.email || 'admin@gozi.app',
    });
    setStatusBanner(`Password reset flagged & reset email triggered for ${email}.`);
  };

  const handleToggleOnline = async (r: Rider) => {
    const nextStatus: RiderStatus = r.status === 'offline' ? 'online' : 'offline';
    await updateDoc(doc(db, 'riders', r.id), {
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleRecordPayout = async () => {
    if (!selectedRider || payoutAmountInput <= 0) return;
    setIsSaving(true);
    try {
      const now = new Date().toISOString();
      const rec: RiderPayoutRecord = {
        id: `PAY-${Date.now()}`,
        amount: Number(payoutAmountInput),
        paymentMethod: payoutMethodInput,
        note: payoutNoteInput.trim(),
        recordedBy: auth.currentUser?.email || 'admin@gozi.app',
        createdAt: now,
      };
      await updateDoc(doc(db, 'riders', selectedRider.id), {
        unpaidBalance: increment(-Number(payoutAmountInput)),
        lastPayoutDate: now,
        payoutHistory: [rec, ...(selectedRider.payoutHistory || [])],
        updatedAt: now,
      });
      setShowPayoutModal(false);
      setPayoutNoteInput('');
      setStatusBanner(`Recorded payout of Rs. ${payoutAmountInput} to ${selectedRider.name}.`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-gray-200">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'fleet', label: 'Fleet & Accounts' },
              { id: 'slots', label: 'Slots & Overtime' },
              { id: 'cash', label: 'Cash Deposits & Penalties' },
              { id: 'map', label: 'Live Map, Hotspots & Rules' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-black transition ${
                subTab === t.id
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          onClick={handleOpenAdd}
          className="flex items-center gap-1.5 bg-emerald-600 text-white px-4 py-2 rounded-xl text-xs font-black hover:bg-emerald-700"
        >
          <Plus size={15} /> Add Rider Account
        </button>
      </div>

      {statusBanner && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-bold flex justify-between items-center">
          <span>{statusBanner}</span>
          <button onClick={() => setStatusBanner('')} className="text-emerald-700 underline">Dismiss</button>
        </div>
      )}

      {subTab === 'slots' && <RiderSlotsAndOvertimePanel />}
      {subTab === 'cash' && <RiderCashAndPenaltiesPanel />}
      {subTab === 'map' && <RiderLiveMapAndConfigPanel />}

      {subTab === 'fleet' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {riders.map((r) => (
            <div key={r.id} className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {r.riderNumber}
                    </span>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                        r.riderType === 'FULL_TIME'
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-teal-100 text-teal-800'
                      }`}
                    >
                      {r.riderType === 'FULL_TIME' ? 'FULL-TIME' : 'PART-TIME'}
                    </span>
                    {!r.isActive && (
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-red-100 text-red-700">
                        SUSPENDED
                      </span>
                    )}
                  </div>
                  <h4 className="text-base font-black text-gray-900 mt-1">{r.name}</h4>
                  <p className="text-xs text-gray-500 flex items-center gap-1">
                    <Phone size={12} /> {r.phone} • @{r.username || r.loginId || 'unlinked'}
                  </p>
                  <p className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                    <MapPin size={12} /> {r.zone || 'Hetauda Central'} • {r.vehicleNumber || 'No plate'}
                  </p>
                </div>

                <button
                  onClick={() => handleToggleOnline(r)}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-black ${
                    r.status === 'online'
                      ? 'bg-emerald-100 text-emerald-800'
                      : r.status === 'busy'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {r.status.toUpperCase()}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 bg-gray-50 p-3 rounded-xl text-center">
                <div>
                  <p className="text-[10px] font-bold text-gray-500">Deliveries</p>
                  <p className="text-sm font-black text-gray-900">{r.totalDeliveries || 0}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold text-gray-500">Pay Due</p>
                  <p className="text-sm font-black text-emerald-700">
                    Rs. {(r.unpaidBalance || 0).toLocaleString('en-NP')}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold text-amber-700">Cash Owed</p>
                  <p className="text-sm font-black text-amber-700">
                    Rs. {(r.cashToDeposit || 0).toLocaleString('en-NP')}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={() => handleOpenEdit(r)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-700 text-[11px] font-bold hover:bg-gray-200"
                >
                  <Edit2 size={12} /> Edit
                </button>
                <button
                  onClick={() => {
                    setSelectedRider(r);
                    setPayoutAmountInput(Math.max(0, r.unpaidBalance || 0));
                    setShowPayoutModal(true);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-[11px] font-bold hover:bg-emerald-100"
                >
                  <DollarSign size={12} /> Payout
                </button>
                <button
                  onClick={() => handleResetPassword(r)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-[11px] font-bold hover:bg-blue-100"
                >
                  <KeyRound size={12} /> Reset Pass
                </button>
                <button
                  onClick={() => handleToggleActive(r)}
                  className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold ${
                    r.isActive
                      ? 'bg-red-50 text-red-700 hover:bg-red-100'
                      : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  }`}
                >
                  {r.isActive ? <UserX size={12} /> : <UserCheck size={12} />}
                  {r.isActive ? 'Suspend' : 'Activate'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit Rider Modal */}
      {showRiderModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRider}
            className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-3.5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-gray-900 flex items-center gap-2">
                <Bike size={18} className="text-emerald-600" />
                {editingRider ? `Edit ${editingRider.name}` : 'Create Rider Account (Firebase Auth)'}
              </h3>
              <button type="button" onClick={() => setShowRiderModal(false)} className="text-gray-400 font-bold">
                Close
              </button>
            </div>

            {modalError && (
              <p className="text-xs font-bold text-red-700 bg-red-50 p-2.5 rounded-xl border border-red-200">
                {modalError}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <input
                placeholder="Full Name"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                className="px-3 py-2 text-xs font-bold border rounded-xl"
                required
              />
              <input
                placeholder="Phone (+977...)"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                className="px-3 py-2 text-xs font-bold border rounded-xl"
                required
              />
            </div>

            {!editingRider && (
              <div className="grid grid-cols-2 gap-3 bg-emerald-50/70 p-3 rounded-xl border border-emerald-100">
                <div>
                  <label className="text-[10px] font-black text-emerald-800">Unique Username</label>
                  <input
                    placeholder="e.g. ramesh_01"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                    required
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-emerald-800">Temporary Password</label>
                  <input
                    type="password"
                    placeholder="Min 6 chars"
                    value={tempPassInput}
                    onChange={(e) => setTempPassInput(e.target.value)}
                    className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                    required
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <select
                value={riderTypeInput}
                onChange={(e) => setRiderTypeInput(e.target.value as RiderType)}
                className="px-3 py-2 text-xs font-bold border rounded-xl bg-white"
              >
                <option value="PART_TIME">Part-Time (Slot + 90% Fee)</option>
                <option value="FULL_TIME">Full-Time (Shift + Fixed Salary)</option>
              </select>
              <select
                value={zoneInput}
                onChange={(e) => setZoneInput(e.target.value)}
                className="px-3 py-2 text-xs font-bold border rounded-xl bg-white"
              >
                {DEFAULT_RIDER_OPS_CONFIG.zones.map((z) => (
                  <option key={z} value={z}>{z}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <input
                placeholder="Vehicle Number"
                value={vehicleInput}
                onChange={(e) => setVehicleInput(e.target.value)}
                className="px-3 py-2 text-xs font-bold border rounded-xl"
              />
              <input
                placeholder="Address"
                value={addressInput}
                onChange={(e) => setAddressInput(e.target.value)}
                className="px-3 py-2 text-xs font-bold border rounded-xl"
              />
            </div>

            {riderTypeInput === 'FULL_TIME' ? (
              <div className="grid grid-cols-2 gap-3 bg-indigo-50/60 p-3 rounded-xl border border-indigo-100">
                <div>
                  <label className="text-[10px] font-black text-indigo-800">Monthly Salary (Rs.)</label>
                  <input
                    type="number"
                    value={salaryInput}
                    onChange={(e) => setSalaryInput(Number(e.target.value))}
                    className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-indigo-800">Overtime Share (%)</label>
                  <input
                    type="number"
                    value={overtimePctInput}
                    onChange={(e) => setOvertimePctInput(Number(e.target.value))}
                    className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-indigo-800">Shift Start</label>
                  <input
                    type="time"
                    value={shiftStartInput}
                    onChange={(e) => setShiftStartInput(e.target.value)}
                    className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-indigo-800">Shift End</label>
                  <input
                    type="time"
                    value={shiftEndInput}
                    onChange={(e) => setShiftEndInput(e.target.value)}
                    className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                  />
                </div>
              </div>
            ) : (
              <div className="bg-teal-50/60 p-3 rounded-xl border border-teal-100">
                <label className="text-[10px] font-black text-teal-800">Part-Time Rider Share (%)</label>
                <input
                  type="number"
                  value={partTimePctInput}
                  onChange={(e) => setPartTimePctInput(Number(e.target.value))}
                  className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={isSaving}
              className="w-full bg-emerald-600 text-white py-2.5 rounded-xl text-xs font-black hover:bg-emerald-700"
            >
              {isSaving ? 'Saving...' : editingRider ? 'Update Rider' : 'Create Secure Rider Account'}
            </button>
          </form>
        </div>
      )}

      {/* Payout Modal */}
      {showPayoutModal && selectedRider && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-3">
            <h3 className="text-sm font-black text-gray-900">Record Payout: {selectedRider.name}</h3>
            <input
              type="number"
              value={payoutAmountInput}
              onChange={(e) => setPayoutAmountInput(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-bold border rounded-xl"
              placeholder="Amount Rs."
            />
            <select
              value={payoutMethodInput}
              onChange={(e) => setPayoutMethodInput(e.target.value as any)}
              className="w-full px-3 py-2 text-xs font-bold border rounded-xl"
            >
              <option value="Cash">Cash</option>
              <option value="eSewa">eSewa</option>
              <option value="Khalti">Khalti</option>
              <option value="Bank Transfer">Bank Transfer</option>
            </select>
            <input
              value={payoutNoteInput}
              onChange={(e) => setPayoutNoteInput(e.target.value)}
              className="w-full px-3 py-2 text-xs font-bold border rounded-xl"
              placeholder="Note (optional)"
            />
            <div className="flex gap-2">
              <button
                onClick={() => setShowPayoutModal(false)}
                className="flex-1 py-2 rounded-xl bg-gray-100 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                onClick={handleRecordPayout}
                disabled={isSaving}
                className="flex-1 py-2 rounded-xl bg-emerald-600 text-white text-xs font-black"
              >
                Confirm Payout
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
