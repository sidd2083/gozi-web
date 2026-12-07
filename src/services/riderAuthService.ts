import { deleteApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  sendPasswordResetEmail,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, firebaseConfig } from '@/lib/firebase';
import { Rider, RiderAccountMapping, RiderType } from '@/types';

const PROVISIONER_APP_NAME = 'gozi-rider-provisioner';

export function buildRiderAuthEmail(usernameOrEmail: string): string {
  const trimmed = usernameOrEmail.trim().toLowerCase();
  if (trimmed.includes('@')) {
    return trimmed;
  }
  const clean = trimmed.replace(/[^a-z0-9._-]/g, '');
  return `${clean}@rider.gozi.app`;
}

export async function provisionRiderAuthAccount(params: {
  riderId: string;
  username: string;
  tempPassword: string;
  displayName: string;
}): Promise<{ uid: string; email: string; username: string }> {
  const raw = params.username.trim().toLowerCase();
  const isEmail = raw.includes('@');
  const cleanUsername = isEmail ? raw : raw.replace(/[^a-z0-9._-]/g, '');
  if (!cleanUsername || cleanUsername.length < 3) {
    throw new Error('Username or email must be at least 3 characters.');
  }
  if (!params.tempPassword || params.tempPassword.length < 6) {
    throw new Error('Temporary password must be at least 6 characters.');
  }

  // Ensure unique username/email in riderAccounts
  const existingSnap = await getDocs(
    query(collection(db, 'riderAccounts'), where('username', '==', cleanUsername))
  );
  if (!existingSnap.empty) {
    throw new Error(`Username/Email "${cleanUsername}" is already assigned to another rider.`);
  }

  const email = buildRiderAuthEmail(cleanUsername);
  const existingApp = getApps().find((a) => a.name === PROVISIONER_APP_NAME);
  const secondaryApp = existingApp || initializeApp(firebaseConfig, PROVISIONER_APP_NAME);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, params.tempPassword);
    await updateProfile(cred.user, { displayName: params.displayName }).catch(() => {});

    const now = new Date().toISOString();
    const mapping: RiderAccountMapping = {
      uid: cred.user.uid,
      riderId: params.riderId,
      username: cleanUsername,
      email,
      isActive: true,
      mustChangePassword: true,
      createdAt: now,
      updatedAt: now,
    };

    await setDoc(doc(db, 'riderAccounts', cred.user.uid), mapping);
    await signOut(secondaryAuth).catch(() => {});
    return { uid: cred.user.uid, email, username: cleanUsername };
  } finally {
    if (!existingApp) {
      await deleteApp(secondaryApp).catch(() => {});
    }
  }
}

export async function setRiderAccountStatus(params: {
  riderId: string;
  authUid?: string;
  isActive: boolean;
  actorEmail: string;
}): Promise<void> {
  const now = new Date().toISOString();
  await updateDoc(doc(db, 'riders', params.riderId), {
    isActive: params.isActive,
    status: params.isActive ? 'offline' : 'offline',
    updatedAt: now,
  });

  if (params.authUid) {
    await updateDoc(doc(db, 'riderAccounts', params.authUid), {
      isActive: params.isActive,
      updatedAt: now,
    }).catch(() => {});
  }

  await setDoc(doc(collection(db, 'auditLogs')), {
    action: params.isActive ? 'RIDER_ACTIVATED' : 'RIDER_SUSPENDED',
    riderId: params.riderId,
    actorEmail: params.actorEmail,
    createdAt: now,
    serverCreatedAt: serverTimestamp(),
  });
}

export async function triggerRiderPasswordReset(params: {
  riderId: string;
  username: string;
  authUid?: string;
  actorEmail: string;
}): Promise<string> {
  const email = buildRiderAuthEmail(params.username);
  const existingApp = getApps().find((a) => a.name === PROVISIONER_APP_NAME);
  const secondaryApp = existingApp || initializeApp(firebaseConfig, PROVISIONER_APP_NAME);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    await sendPasswordResetEmail(secondaryAuth, email).catch(() => {});
  } finally {
    if (!existingApp) {
      await deleteApp(secondaryApp).catch(() => {});
    }
  }

  const now = new Date().toISOString();
  await updateDoc(doc(db, 'riders', params.riderId), {
    mustChangePassword: true,
    updatedAt: now,
  });
  if (params.authUid) {
    await updateDoc(doc(db, 'riderAccounts', params.authUid), {
      mustChangePassword: true,
      updatedAt: now,
    }).catch(() => {});
  }

  await setDoc(doc(collection(db, 'auditLogs')), {
    action: 'RIDER_PASSWORD_RESET_FLAGGED',
    riderId: params.riderId,
    actorEmail: params.actorEmail,
    createdAt: now,
    serverCreatedAt: serverTimestamp(),
  });

  return email;
}

export async function changeRiderTypeWithAudit(params: {
  riderId: string;
  newType: RiderType;
  monthlySalary?: number;
  overtimeRiderPct?: number;
  partTimeRiderPct?: number;
  actorEmail: string;
  reason?: string;
}): Promise<void> {
  const now = new Date().toISOString();
  await runTransaction(db, async (tx) => {
    const riderRef = doc(db, 'riders', params.riderId);
    const snap = await tx.get(riderRef);
    if (!snap.exists()) throw new Error('Rider not found');
    const prev = snap.data() as Rider;

    tx.update(riderRef, {
      riderType: params.newType,
      ...(typeof params.monthlySalary === 'number' ? { monthlySalary: params.monthlySalary } : {}),
      ...(typeof params.overtimeRiderPct === 'number'
        ? { overtimeRiderPct: params.overtimeRiderPct }
        : {}),
      ...(typeof params.partTimeRiderPct === 'number'
        ? { partTimeRiderPct: params.partTimeRiderPct }
        : {}),
      updatedAt: now,
    });

    const auditRef = doc(collection(db, 'auditLogs'));
    tx.set(auditRef, {
      action: 'RIDER_TYPE_CHANGED',
      riderId: params.riderId,
      previousType: prev.riderType || 'PART_TIME',
      newType: params.newType,
      reason: params.reason || 'Admin update',
      actorEmail: params.actorEmail,
      createdAt: now,
      serverCreatedAt: serverTimestamp(),
    });
  });
}
