import { initializeApp, getApps, deleteApp } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
} from 'firebase/auth';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, firebaseConfig } from '@/lib/firebase';

const PROVISIONER_APP_NAME = 'gozi-shop-provisioner';

export function normalizeLoginId(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.includes('@')) {
    return trimmed.replace(/[^a-z0-9._\-@]/g, '_');
  }
  return trimmed.replace(/[^a-z0-9._-]/g, '_').replace(/_+/g, '_');
}

export function loginIdToShopEmail(loginId: string): string {
  const clean = normalizeLoginId(loginId);
  if (clean.includes('@')) return clean;
  return `${clean}@shop.gozi.app`;
}

export function generateTempPassword(length = 10): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

function mapFirebaseAuthError(err: any): Error {
  const code = err?.code || '';
  if (code === 'auth/operation-not-allowed') {
    return new Error(
      'Email/Password Sign-In is disabled in Firebase Auth. Enable it in Firebase Console -> Authentication -> Sign-in method -> Email/Password.'
    );
  }
  if (code === 'auth/email-already-in-use') {
    return new Error(
      'This Shop Login ID is already taken. Please choose a different Login ID.'
    );
  }
  if (code === 'auth/weak-password') {
    return new Error('Password is too weak. Use at least 6 characters.');
  }
  if (code === 'auth/invalid-email') {
    return new Error('Invalid Login ID format. Use letters, numbers, underscores, or hyphens.');
  }
  return new Error(err?.message || 'Failed to create shop Firebase Auth account.');
}

/**
 * Step 1: Creates the Firebase Auth user on a secondary app instance
 * so the Admin session is NEVER interrupted.
 */
export async function createShopAuthUserOnly(
  loginId: string,
  password: string
): Promise<{ uid: string; email: string; loginId: string }> {
  const cleanLoginId = normalizeLoginId(loginId);
  if (!cleanLoginId || cleanLoginId.length < 3) {
    throw new Error('Shop Login ID must be at least 3 characters.');
  }
  if (!password || password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const email = loginIdToShopEmail(cleanLoginId);
  const existing = getApps().find((a) => a.name === PROVISIONER_APP_NAME);
  const secApp = existing || initializeApp(firebaseConfig, PROVISIONER_APP_NAME);
  const secAuth = getAuth(secApp);

  try {
    const cred = await createUserWithEmailAndPassword(secAuth, email, password);
    return { uid: cred.user.uid, email, loginId: cleanLoginId };
  } catch (err: any) {
    throw mapFirebaseAuthError(err);
  } finally {
    await signOut(secAuth).catch(() => {});
    await deleteApp(secApp).catch(() => {});
  }
}

/**
 * Links an existing or newly created Auth UID to `shopAccounts` and `shops`.
 */
export async function linkShopAccountRecords(params: {
  uid: string;
  shopId: string;
  loginId: string;
  email: string;
  isActive: boolean;
}): Promise<void> {
  const now = new Date().toISOString();
  await setDoc(doc(db, 'shopAccounts', params.uid), {
    uid: params.uid,
    shopId: params.shopId,
    loginId: params.loginId,
    email: params.email,
    isActive: params.isActive,
    createdAt: now,
    updatedAt: now,
  });

  await updateDoc(doc(db, 'shops', params.shopId), {
    loginId: params.loginId,
    authUid: params.uid,
    mustChangePassword: true,
    updatedAt: now,
  });
}

export async function provisionShopAuthAccount(params: {
  shopId: string;
  loginId: string;
  password: string;
  isActive: boolean;
}): Promise<{ uid: string; email: string; loginId: string }> {
  const created = await createShopAuthUserOnly(params.loginId, params.password);
  await linkShopAccountRecords({
    ...created,
    shopId: params.shopId,
    isActive: params.isActive,
  });
  return created;
}

export async function setShopAccountActiveStatus(
  shopId: string,
  authUid: string | undefined,
  isActive: boolean
): Promise<void> {
  const now = new Date().toISOString();
  await updateDoc(doc(db, 'shops', shopId), {
    isActive,
    updatedAt: now,
  });
  if (authUid) {
    await updateDoc(doc(db, 'shopAccounts', authUid), {
      isActive,
      updatedAt: now,
    });
  }
}

export async function triggerShopPasswordReset(loginId: string): Promise<void> {
  const email = loginIdToShopEmail(loginId);
  if (email.endsWith('@shop.gozi.app')) {
    throw new Error(
      'This shop uses an internal Login ID without a real email inbox. Issue a fresh Login ID & password instead.'
    );
  }
  await sendPasswordResetEmail(auth, email);
}
