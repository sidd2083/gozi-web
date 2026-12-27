'use client';

import React, { useEffect, useState } from 'react';
import {
  Bike,
  Camera,
  DollarSign,
  Edit2,
  Eye,
  KeyRound,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { recordRead } from '@/lib/perfMonitor';
import { getNextRiderNumber } from '@/services/counterService';
import {
  changeRiderTypeWithAudit,
  provisionRiderAuthAccount,
  setRiderAccountStatus,
  triggerRiderPasswordReset,
} from '@/services/riderAuthService';
import {
  DEFAULT_RIDER_OPS_CONFIG,
  todayDateString,
  verifyCashDepositTx,
} from '@/services/riderOpsService';
import { uploadImageDirect } from '@/services/uploadService';
import {
  Rider,
  RiderAssignment,
  RiderCashLedgerEntry,
  RiderFinancialLedgerEntry,
  RiderPayoutRecord,
  RiderStatus,
  RiderType,
  RiderVehicleType,
} from '@/types';
import {
  RiderCashAndPenaltiesPanel,
  RiderLiveMapAndConfigPanel,
  RiderSlotsAndOvertimePanel,
} from './RiderOpsPanels';

interface RidersModuleProps {
  ridersProp?: Rider[];
  onOnlineCountChange?: (count: number) => void;
}

type SubTab = 'fleet' | 'slots' | 'cash' | 'map';
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const RidersModule: React.FC<RidersModuleProps> = ({ ridersProp, onOnlineCountChange }) => {
  const [subTab, setSubTab] = useState<SubTab>('fleet');
  const [localRiders, setLocalRiders] = useState<Rider[]>([]);
  const riders = ridersProp ?? localRiders;
  const setRiders = setLocalRiders;
  const [selectedRider, setSelectedRider] = useState<Rider | null>(null);
  const [godViewRider, setGodViewRider] = useState<Rider | null>(null);
  const [statusBanner, setStatusBanner] = useState<string>('');

  // Create / Edit Modal
  const [showRiderModal, setShowRiderModal] = useState(false);
  const [editingRider, setEditingRider] = useState<Rider | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [photoUrlInput, setPhotoUrlInput] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [addressInput, setAddressInput] = useState('Hetauda');
  const [zoneInput, setZoneInput] = useState('Hetauda Central');
  const [vehicleInput, setVehicleInput] = useState('');
  const [vehicleTypeInput, setVehicleTypeInput] = useState<RiderVehicleType>('BIKE');
  const [usernameInput, setUsernameInput] = useState('');
  const [tempPassInput, setTempPassInput] = useState('');
  const [riderTypeInput, setRiderTypeInput] = useState<RiderType>('PART_TIME');
  const [salaryInput, setSalaryInput] = useState(DEFAULT_RIDER_OPS_CONFIG.defaultFullTimeSalary);
  const [shiftStartInput, setShiftStartInput] = useState(DEFAULT_RIDER_OPS_CONFIG.defaultShiftStartTime);
  const [shiftEndInput, setShiftEndInput] = useState(DEFAULT_RIDER_OPS_CONFIG.defaultShiftEndTime);
  const [breakMinutesInput, setBreakMinutesInput] = useState(45);
  const [breakEnabledInput, setBreakEnabledInput] = useState(true);
  const [workingDaysInput, setWorkingDaysInput] = useState<number[]>([0, 1, 2, 3, 4, 5]);
  const [overtimePctInput, setOvertimePctInput] = useState(80);
  const [partTimePctInput, setPartTimePctInput] = useState(90);
  const [modalError, setModalError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Payout Modal
  const [showPayoutModal, setShowPayoutModal] = useState(false);
  const [payoutAmountInput, setPayoutAmountInput] = useState<number>(0);
  const [payoutMethodInput, setPayoutMethodInput] = useState<'Cash' | 'eSewa' | 'Khalti' | 'Bank Transfer'>('Cash');
  const [payoutNoteInput, setPayoutNoteInput] = useState('');

  // God View Adjust Balance & Individual Rider Profile Finance
  const [adjustPayDelta, setAdjustPayDelta] = useState('');
  const [adjustCashDelta, setAdjustCashDelta] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [profileTab, setProfileTab] = useState<'overview' | 'finance' | 'deliveries' | 'remittance'>('overview');
  const [profileDate, setProfileDate] = useState(todayDateString());
  const [profileAssignments, setProfileAssignments] = useState<RiderAssignment[]>([]);
  const [profileFinLedger, setProfileFinLedger] = useState<RiderFinancialLedgerEntry[]>([]);
  const [profileCashLedger, setProfileCashLedger] = useState<RiderCashLedgerEntry[]>([]);
  const [confirmingCashId, setConfirmingCashId] = useState<string | null>(null);

  useEffect(() => {
    if (!godViewRider?.id) {
      setProfileAssignments([]);
      setProfileFinLedger([]);
      setProfileCashLedger([]);
      return;
    }
    const rid = godViewRider.id;
    const u1 = onSnapshot(
      query(collection(db, 'riderAssignments'), where('riderId', '==', rid), orderBy('createdAt', 'desc'), limit(40)),
      (s) => {
        recordRead('riders:profileAssignments', s.size);
        setProfileAssignments(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RiderAssignment, 'id'>) })));
      }
    );
    const u2 = onSnapshot(
      query(collection(db, 'riderFinancialLedger'), where('riderId', '==', rid), orderBy('createdAt', 'desc'), limit(40)),
      (s) => {
        recordRead('riders:profileFinLedger', s.size);
        setProfileFinLedger(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RiderFinancialLedgerEntry, 'id'>) })));
      }
    );
    const u3 = onSnapshot(
      query(collection(db, 'riderCashLedger'), where('riderId', '==', rid), orderBy('createdAt', 'desc'), limit(40)),
      (s) => {
        recordRead('riders:profileCashLedger', s.size);
        setProfileCashLedger(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RiderCashLedgerEntry, 'id'>) })));
      }
    );
    return () => {
      u1();
      u2();
      u3();
    };
  }, [godViewRider?.id]);

  // Reuse parent admin/page.tsx riders stream when passed to eliminate duplicate listener!
  useEffect(() => {
    if (ridersProp) {
      setGodViewRider((prev) => (prev ? ridersProp.find((r) => r.id === prev.id) || null : null));
      onOnlineCountChange?.(ridersProp.filter((r) => r.status === 'online' || r.status === 'busy').length);
      return;
    }
    const unsub = onSnapshot(collection(db, 'riders'), (snap) => {
      recordRead('riders:list', snap.size);
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Rider, 'id'>) }));
      list.sort((a, b) => (a.riderNumber || '').localeCompare(b.riderNumber || ''));
      setRiders(list);
      setGodViewRider((prev) => (prev ? list.find((r) => r.id === prev.id) || null : null));
      onOnlineCountChange?.(list.filter((r) => r.status === 'online' || r.status === 'busy').length);
    });
    return () => unsub();
  }, [ridersProp, onOnlineCountChange]);

  const handleOpenAdd = () => {
    setEditingRider(null);
    setNameInput('');
    setPhoneInput('');
    setPhotoUrlInput('');
    setAddressInput('Hetauda');
    setZoneInput('Hetauda Central');
    setVehicleInput('');
    setVehicleTypeInput('BIKE');
    setUsernameInput('');
    setTempPassInput('');
    setRiderTypeInput('PART_TIME');
    setSalaryInput(DEFAULT_RIDER_OPS_CONFIG.defaultFullTimeSalary);
    setShiftStartInput(DEFAULT_RIDER_OPS_CONFIG.defaultShiftStartTime);
    setShiftEndInput(DEFAULT_RIDER_OPS_CONFIG.defaultShiftEndTime);
    setBreakMinutesInput(45);
    setBreakEnabledInput(true);
    setWorkingDaysInput([0, 1, 2, 3, 4, 5]);
    setOvertimePctInput(80);
    setPartTimePctInput(90);
    setModalError('');
    setShowRiderModal(true);
  };

  const handleOpenEdit = (r: Rider) => {
    setEditingRider(r);
    setNameInput(r.name);
    setPhoneInput(r.phone);
    setPhotoUrlInput(r.photoUrl || '');
    setAddressInput(r.address || 'Hetauda');
    setZoneInput(r.zone || 'Hetauda Central');
    setVehicleInput(r.vehicleNumber || '');
    setVehicleTypeInput(r.vehicleType || 'BIKE');
    setUsernameInput(r.username || r.loginId || '');
    setTempPassInput('');
    setRiderTypeInput(r.riderType || 'PART_TIME');
    setSalaryInput(r.monthlySalary ?? DEFAULT_RIDER_OPS_CONFIG.defaultFullTimeSalary);
    setShiftStartInput(r.shiftStartTime || DEFAULT_RIDER_OPS_CONFIG.defaultShiftStartTime);
    setShiftEndInput(r.shiftEndTime || DEFAULT_RIDER_OPS_CONFIG.defaultShiftEndTime);
    setBreakMinutesInput(r.breakMinutes ?? 45);
    setBreakEnabledInput(r.breakEnabled !== false);
    setWorkingDaysInput(r.workingDays || [0, 1, 2, 3, 4, 5]);
    setOvertimePctInput(r.overtimeRiderPct ?? 80);
    setPartTimePctInput(r.partTimeRiderPct ?? 90);
    setModalError('');
    setShowRiderModal(true);
  };

  const handleUploadFacePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    setModalError('');
    try {
      const url = await uploadImageDirect(file, 'riders');
      setPhotoUrlInput(url);
    } catch (err: any) {
      setModalError(err?.message || 'Face photo upload failed. You can also paste an image URL.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const toggleWorkingDay = (day: number) => {
    setWorkingDaysInput((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b)
    );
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
          photoUrl: photoUrlInput.trim(),
          address: addressInput.trim(),
          zone: zoneInput,
          vehicleNumber: vehicleInput.trim(),
          vehicleType: vehicleTypeInput,
          maxDeliveryDistanceKm: vehicleTypeInput === 'CYCLE' ? 2 : 12,
          riderType: riderTypeInput,
          monthlySalary: Number(salaryInput),
          dailyDeliveryTarget: 12,
          shiftStartTime: shiftStartInput,
          shiftEndTime: shiftEndInput,
          breakMinutes: Number(breakMinutesInput),
          breakEnabled: breakEnabledInput,
          workingDays: workingDaysInput,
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
          photoUrl: photoUrlInput.trim(),
          address: addressInput.trim(),
          zone: zoneInput,
          vehicleNumber: vehicleInput.trim(),
          vehicleType: vehicleTypeInput,
          maxDeliveryDistanceKm: vehicleTypeInput === 'CYCLE' ? 2 : 12,
          riderType: riderTypeInput,
          commissionType: 'percentage',
          commissionRate: Number(partTimePctInput),
          monthlySalary: Number(salaryInput),
          dailyDeliveryTarget: 12,
          shiftStartTime: shiftStartInput,
          shiftEndTime: shiftEndInput,
          breakMinutes: Number(breakMinutesInput),
          breakEnabled: breakEnabledInput,
          workingDays: workingDaysInput,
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
        setStatusBanner(`Created rider ${newRider.name} (${authRes.email}) with Firebase Auth.`);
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

  const handleForceStatus = async (r: Rider, nextStatus: RiderStatus) => {
    await updateDoc(doc(db, 'riders', r.id), {
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    });
    setStatusBanner(`Forced ${r.name} status -> ${nextStatus.toUpperCase()}.`);
  };

  const handleClearStuckOrder = async (r: Rider) => {
    const now = new Date().toISOString();
    await updateDoc(doc(db, 'riders', r.id), {
      status: 'offline',
      currentOrderId: null,
      currentAssignmentId: null,
      updatedAt: now,
    });
    await setDoc(doc(collection(db, 'auditLogs')), {
      action: 'RIDER_STUCK_ORDER_CLEARED',
      riderId: r.id,
      previousOrderId: r.currentOrderId || null,
      actorEmail: auth.currentUser?.email || 'admin@gozi.app',
      createdAt: now,
      serverCreatedAt: serverTimestamp(),
    });
    setStatusBanner(`Cleared stuck order lock for ${r.name}.`);
  };

  const handleApplyBalanceOverride = async (r: Rider) => {
    const payDelta = Number(adjustPayDelta) || 0;
    const cashDelta = Number(adjustCashDelta) || 0;
    if (payDelta === 0 && cashDelta === 0) return;

    const now = new Date().toISOString();
    await updateDoc(doc(db, 'riders', r.id), {
      ...(payDelta !== 0 ? { unpaidBalance: increment(payDelta) } : {}),
      ...(cashDelta !== 0 ? { cashToDeposit: increment(cashDelta) } : {}),
      updatedAt: now,
    });
    await setDoc(doc(collection(db, 'auditLogs')), {
      action: 'RIDER_BALANCE_OVERRIDE',
      riderId: r.id,
      payDelta,
      cashDelta,
      reason: adjustReason.trim() || 'Admin manual adjustment',
      actorEmail: auth.currentUser?.email || 'admin@gozi.app',
      createdAt: now,
      serverCreatedAt: serverTimestamp(),
    });
    setAdjustPayDelta('');
    setAdjustCashDelta('');
    setAdjustReason('');
    setStatusBanner(`Applied wallet/cash adjustment to ${r.name}.`);
  };

  const handleDeleteRider = async (r: Rider) => {
    if (!window.confirm(`Delete rider ${r.name} (${r.riderNumber})? This removes the rider document.`)) return;
    await deleteDoc(doc(db, 'riders', r.id));
    if (r.authUid) {
      await updateDoc(doc(db, 'riderAccounts', r.authUid), {
        isActive: false,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
    setGodViewRider(null);
    setStatusBanner(`Removed rider ${r.name}.`);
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
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  {r.photoUrl ? (
                    <img
                      src={r.photoUrl}
                      alt={r.name}
                      className="w-12 h-12 rounded-full object-cover border-2 border-emerald-100 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 font-black text-sm shrink-0">
                      {r.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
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
                      <Phone size={12} /> {r.phone} • {r.username || r.loginId || 'unlinked'}
                    </p>
                    <p className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                      <MapPin size={12} /> {r.zone || 'Hetauda Central'} • {r.vehicleNumber || 'No plate'}
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => handleForceStatus(r, r.status === 'offline' ? 'online' : 'offline')}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-black shrink-0 ${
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

              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  onClick={() => setGodViewRider(r)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold hover:bg-slate-800"
                >
                  <Eye size={12} /> God View
                </button>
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

      {/* God View Rider Profile & Finance Drawer */}
      {godViewRider && (() => {
        const monthPrefix = profileDate.slice(0, 7);
        const dayDeliveries = profileAssignments.filter(
          (a) => a.status === 'DELIVERED' && (a.deliveredAt || a.updatedAt || '').slice(0, 10) === profileDate
        );
        const monthDeliveries = profileAssignments.filter(
          (a) => a.status === 'DELIVERED' && (a.deliveredAt || a.updatedAt || '').slice(0, 7) === monthPrefix
        );
        const dayFin = profileFinLedger.filter((f) => (f.date || f.createdAt?.slice(0, 10)) === profileDate);
        const dayIncentives = dayFin.reduce((s, f) => s + Number(f.riderAmount || 0), 0);
        const dayCodCollected = profileCashLedger
          .filter((c) => c.type === 'COD_COLLECTED' && (c.date || c.createdAt?.slice(0, 10)) === profileDate)
          .reduce((s, c) => s + Number(c.amount || 0), 0);
        const dayRemitted = profileCashLedger
          .filter(
            (c) =>
              c.type === 'DEPOSIT_DECLARED' &&
              (c.status === 'VERIFIED' || c.status === 'CONFIRMED') &&
              (c.date || c.createdAt?.slice(0, 10)) === profileDate
          )
          .reduce((s, c) => s + Number(c.amount || 0), 0);
        const pendingRemittances = profileCashLedger.filter(
          (c) => c.type === 'DEPOSIT_DECLARED' && c.status === 'PENDING_VERIFICATION'
        );
        const totalCodAll = profileCashLedger
          .filter((c) => c.type === 'COD_COLLECTED')
          .reduce((s, c) => s + Number(c.amount || 0), 0);
        const totalRemittedAll = profileCashLedger
          .filter((c) => c.type === 'DEPOSIT_DECLARED' && (c.status === 'VERIFIED' || c.status === 'CONFIRMED'))
          .reduce((s, c) => s + Number(c.amount || 0), 0);

        return (
        <div className="fixed inset-0 z-50 bg-black/50 flex justify-end">
          <div className="bg-white w-full max-w-xl h-full overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b pb-3">
              <div className="flex items-center gap-2">
                <Shield className="text-emerald-600" size={18} />
                <h3 className="text-base font-black text-gray-900">Rider Profile: {godViewRider.name}</h3>
              </div>
              <button onClick={() => setGodViewRider(null)} className="p-1.5 rounded-lg hover:bg-gray-100">
                <X size={18} />
              </button>
            </div>

            <div className="flex items-center gap-4 bg-gray-50 p-4 rounded-2xl border">
              {godViewRider.photoUrl ? (
                <img src={godViewRider.photoUrl} alt={godViewRider.name} className="w-16 h-16 rounded-full object-cover border" />
              ) : (
                <div className="w-16 h-16 rounded-full bg-emerald-100 flex items-center justify-center font-black text-emerald-800 text-lg">
                  {godViewRider.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="text-xs space-y-0.5 flex-1">
                <p className="font-black text-gray-900 text-sm">
                  {godViewRider.riderNumber} • {godViewRider.riderType} ({godViewRider.vehicleType || 'BIKE'})
                </p>
                <p className="text-gray-600">Login: {godViewRider.username || 'N/A'} • Phone: {godViewRider.phone}</p>
                <p className="text-gray-600">
                  Today: {godViewRider.todayDeliveries || 0}/{godViewRider.dailyDeliveryTarget ?? 12} • Selected Month: {monthDeliveries.length} deliveries
                </p>
                <p className="text-gray-500">Last Login: {godViewRider.lastLoginAt ? new Date(godViewRider.lastLoginAt).toLocaleString() : 'Never'}</p>
              </div>
            </div>

            {/* Profile Sub-Tabs */}
            <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl">
              {(
                [
                  { id: 'overview', label: 'Controls & Adjustments' },
                  { id: 'finance', label: 'Exact-Date Finance' },
                  { id: 'deliveries', label: `Deliveries (${profileAssignments.length})` },
                  { id: 'remittance', label: `Remittances (${pendingRemittances.length})` },
                ] as const
              ).map((pt) => (
                <button
                  key={pt.id}
                  onClick={() => setProfileTab(pt.id)}
                  className={`flex-1 py-2 px-2 rounded-lg text-[11px] font-black transition ${
                    profileTab === pt.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {pt.label}
                </button>
              ))}
            </div>

            {profileTab === 'finance' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between bg-slate-50 p-3 rounded-xl border">
                  <label className="text-xs font-black text-slate-700">Select Exact Date</label>
                  <input
                    type="date"
                    value={profileDate}
                    onChange={(e) => setProfileDate(e.target.value)}
                    className="px-3 py-1.5 text-xs font-bold border rounded-lg bg-white"
                  />
                </div>

                {/* Rider Earnings Section (Strictly separate from Remittances) */}
                <div className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50/40 space-y-2">
                  <p className="text-[11px] font-black text-emerald-900 uppercase">Rider Earnings & Compensation (Separate from COD Cash)</p>
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    {godViewRider.riderType === 'FULL_TIME' && (
                      <div className="bg-white p-2.5 rounded-xl border">
                        <p className="text-[10px] font-bold text-slate-500">Monthly Base Salary</p>
                        <p className="text-sm font-black text-slate-900">Rs. {(godViewRider.monthlySalary ?? 15000).toLocaleString('en-NP')}</p>
                      </div>
                    )}
                    <div className="bg-white p-2.5 rounded-xl border">
                      <p className="text-[10px] font-bold text-slate-500">Deliveries ({profileDate})</p>
                      <p className="text-sm font-black text-slate-900">{dayDeliveries.length}</p>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border">
                      <p className="text-[10px] font-bold text-slate-500">Dynamic Incentives ({profileDate})</p>
                      <p className="text-sm font-black text-emerald-700">Rs. {dayIncentives.toLocaleString('en-NP')}</p>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border">
                      <p className="text-[10px] font-bold text-slate-500">Remaining Earnings Payable</p>
                      <p className="text-sm font-black text-emerald-700">Rs. {(godViewRider.unpaidBalance || 0).toLocaleString('en-NP')}</p>
                    </div>
                  </div>
                </div>

                {/* Customer Cash Remittance Section */}
                <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 space-y-2">
                  <p className="text-[11px] font-black text-amber-900 uppercase">Customer COD Cash & Remittances (Gozi Money)</p>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="bg-white p-2.5 rounded-xl border">
                      <p className="text-[10px] font-bold text-slate-500">Collected ({profileDate})</p>
                      <p className="text-sm font-black text-slate-900">Rs. {dayCodCollected.toLocaleString('en-NP')}</p>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border">
                      <p className="text-[10px] font-bold text-slate-500">Remitted ({profileDate})</p>
                      <p className="text-sm font-black text-emerald-700">Rs. {dayRemitted.toLocaleString('en-NP')}</p>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border">
                      <p className="text-[10px] font-bold text-amber-700">Outstanding Total</p>
                      <p className="text-sm font-black text-amber-700">Rs. {(godViewRider.cashToDeposit || 0).toLocaleString('en-NP')}</p>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    All-time Collected: Rs. {totalCodAll.toLocaleString('en-NP')} • Remitted: Rs. {totalRemittedAll.toLocaleString('en-NP')}
                  </p>
                </div>
              </div>
            )}

            {profileTab === 'deliveries' && (
              <div className="space-y-2">
                {profileAssignments.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-6">No deliveries recorded yet.</p>
                ) : (
                  profileAssignments.slice(0, 25).map((a) => (
                    <div key={a.id} className="p-3 rounded-xl border bg-slate-50 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-black text-slate-900">#{a.orderNumber} • {a.customerName}</p>
                        <p className="text-[11px] text-slate-500">
                          {a.shopNames.join(', ')} • {a.status} • {(a.deliveredAt || a.createdAt || '').slice(0, 10)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-black text-emerald-700">+Rs. {a.riderEstimatedEarning || 0}</p>
                        {a.codAmountToCollect > 0 && (
                          <p className="text-[10px] font-bold text-amber-700">COD: Rs. {a.codAmountToCollect}</p>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {profileTab === 'remittance' && (
              <div className="space-y-3">
                {pendingRemittances.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-black text-amber-800 uppercase">Pending Remittance Requests (Confirm Cash Received)</p>
                    {pendingRemittances.map((c) => (
                      <div key={c.id} className="p-3 rounded-xl border border-amber-300 bg-amber-50 flex items-center justify-between gap-2">
                        <div className="text-xs">
                          <p className="font-black text-slate-900">Rs. {Number(c.amount).toLocaleString('en-NP')} ({c.method || 'CASH'})</p>
                          <p className="text-[11px] text-slate-600">{c.date} • Ref: {c.reference || 'Physical Cash'}</p>
                        </div>
                        <button
                          disabled={confirmingCashId === c.id}
                          onClick={async () => {
                            setConfirmingCashId(c.id);
                            try {
                              await verifyCashDepositTx({
                                entryId: c.id,
                                approved: true,
                                actorEmail: auth.currentUser?.email || 'admin',
                              });
                              setStatusBanner(`Confirmed Rs. ${c.amount} remittance from ${godViewRider.name}.`);
                            } catch (err: any) {
                              setStatusBanner(err?.message || 'Remittance confirmation failed.');
                            } finally {
                              setConfirmingCashId(null);
                            }
                          }}
                          className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-[11px] font-black hover:bg-emerald-700 disabled:opacity-60"
                        >
                          {confirmingCashId === c.id ? 'Confirming...' : 'CONFIRM RECEIVED'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <p className="text-[11px] font-black text-slate-600 uppercase">Recent Remittance & COD History</p>
                {profileCashLedger.slice(0, 20).map((c) => (
                  <div key={c.id} className="p-2.5 rounded-xl border bg-slate-50 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold text-slate-900">{c.type === 'COD_COLLECTED' ? `COD Collected #${c.orderNumber || ''}` : `Remittance (${c.method || 'CASH'})`}</p>
                      <p className="text-[10px] text-slate-500">{c.date} • {c.status}</p>
                    </div>
                    <p className={`font-black ${c.type === 'DEPOSIT_DECLARED' ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {c.type === 'DEPOSIT_DECLARED' ? '-' : '+'}Rs. {Number(c.amount).toLocaleString('en-NP')}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {profileTab === 'overview' && (
              <>
                {/* Force Status & Unstick */}
                <div className="space-y-2">
                  <p className="text-xs font-black text-gray-700 uppercase">Force Fleet Status</p>
                  <div className="grid grid-cols-3 gap-2">
                    {(['online', 'offline', 'on_break'] as const).map((st) => (
                      <button
                        key={st}
                        onClick={() => handleForceStatus(godViewRider, st)}
                        className={`py-2 rounded-xl text-xs font-black border ${
                          godViewRider.status === st
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white text-gray-700 hover:bg-gray-50'
                        }`}
                      >
                        {st.replace('_', ' ').toUpperCase()}
                      </button>
                    ))}
                  </div>
                  {godViewRider.currentOrderId && (
                    <button
                      onClick={() => handleClearStuckOrder(godViewRider)}
                      className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-amber-100 text-amber-900 text-xs font-black hover:bg-amber-200"
                    >
                      <RefreshCw size={13} /> Clear Stuck Order ({godViewRider.currentOrderId})
                    </button>
                  )}
                </div>

                {/* Balance & Cash Override */}
                <div className="space-y-2.5 bg-gray-50 p-4 rounded-2xl border">
                  <p className="text-xs font-black text-gray-700 uppercase">Wallet & COD Cash Override</p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      placeholder="Pay +/- Rs."
                      value={adjustPayDelta}
                      onChange={(e) => setAdjustPayDelta(e.target.value)}
                      className="px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                    />
                    <input
                      type="number"
                      placeholder="Cash Owed +/- Rs."
                      value={adjustCashDelta}
                      onChange={(e) => setAdjustCashDelta(e.target.value)}
                      className="px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                    />
                  </div>
                  <input
                    placeholder="Audit reason (required for log)"
                    value={adjustReason}
                    onChange={(e) => setAdjustReason(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                  />
                  <button
                    onClick={() => handleApplyBalanceOverride(godViewRider)}
                    className="w-full py-2 rounded-xl bg-slate-900 text-white text-xs font-black"
                  >
                    Apply Adjustment
                  </button>
                </div>

                {/* Security & Account Actions */}
                <div className="space-y-2 pt-2 border-t">
                  <button
                    onClick={() => handleResetPassword(godViewRider)}
                    className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-blue-50 text-blue-700 text-xs font-black hover:bg-blue-100"
                  >
                    <KeyRound size={14} /> Send Password Reset & Force Change
                  </button>
                  <button
                    onClick={() => handleDeleteRider(godViewRider)}
                    className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-red-50 text-red-700 text-xs font-black hover:bg-red-100"
                  >
                    <Trash2 size={14} /> Delete Rider Record
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
        );
      })()}

      {/* Add / Edit Rider Modal */}
      {showRiderModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRider}
            className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-3.5 max-h-[92vh] overflow-y-auto"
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

            {/* Face Photo Upload */}
            <div className="flex items-center gap-4 bg-gray-50 p-3 rounded-xl border">
              {photoUrlInput ? (
                <img src={photoUrlInput} alt="Rider face" className="w-14 h-14 rounded-full object-cover border" />
              ) : (
                <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-700">
                  <Camera size={22} />
                </div>
              )}
              <div className="flex-1 space-y-1.5">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-black cursor-pointer hover:bg-emerald-700">
                  <Upload size={12} />
                  {uploadingPhoto ? 'Uploading...' : 'Upload Face Photo'}
                  <input type="file" accept="image/*" onChange={handleUploadFacePhoto} className="hidden" />
                </label>
                <input
                  placeholder="Or paste Face Photo URL"
                  value={photoUrlInput}
                  onChange={(e) => setPhotoUrlInput(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-[11px] border rounded-lg bg-white"
                />
              </div>
            </div>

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
                  <label className="text-[10px] font-black text-emerald-800">Username or Email</label>
                  <input
                    placeholder="ramesh_01 or email"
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

            <div className="grid grid-cols-3 gap-2">
              <select
                value={riderTypeInput}
                onChange={(e) => setRiderTypeInput(e.target.value as RiderType)}
                className="px-3 py-2 text-xs font-bold border rounded-xl bg-white"
              >
                <option value="PART_TIME">Part-Time</option>
                <option value="FULL_TIME">Full-Time</option>
              </select>
              <select
                value={vehicleTypeInput}
                onChange={(e) => setVehicleTypeInput(e.target.value as RiderVehicleType)}
                className="px-3 py-2 text-xs font-bold border rounded-xl bg-white"
              >
                <option value="BIKE">Bike</option>
                <option value="CYCLE">Cycle (Max 2km)</option>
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
              <div className="space-y-2.5 bg-indigo-50/60 p-3 rounded-xl border border-indigo-100">
                <div className="grid grid-cols-2 gap-2.5">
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
                  <div>
                    <label className="text-[10px] font-black text-indigo-800">Break (Mins)</label>
                    <input
                      type="number"
                      value={breakMinutesInput}
                      onChange={(e) => setBreakMinutesInput(Number(e.target.value))}
                      className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-white"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs font-bold text-indigo-900 pt-5">
                    <input
                      type="checkbox"
                      checked={breakEnabledInput}
                      onChange={(e) => setBreakEnabledInput(e.target.checked)}
                    />
                    Break Allowed
                  </label>
                </div>

                <div>
                  <label className="text-[10px] font-black text-indigo-800 block mb-1">Working Days</label>
                  <div className="flex flex-wrap gap-1.5">
                    {DAY_LABELS.map((lbl, idx) => (
                      <button
                        type="button"
                        key={lbl}
                        onClick={() => toggleWorkingDay(idx)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${
                          workingDaysInput.includes(idx)
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white text-gray-600 border'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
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
              disabled={isSaving || uploadingPhoto}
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
