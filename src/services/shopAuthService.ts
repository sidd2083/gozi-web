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
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '_')
    .replace(/_+/g, '_');
}

export function loginIdToShopEmail(loginId: string): string {
  const clean = normalizeLoginId(loginId);
  if (clean.includes('@')) return clean;
  return `${clean}@shop.gozi.app`;
}

export function generateTempPassword(length = 10): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

/**
 * Provisions an independent Firebase Auth account for a partner shop
 * using a secondary Firebase App instance so the logged-in Admin
 * session is NEVER interrupted. Plaintext passwords are NEVER stored.
 */
export async function provisionShopAuthAccount(params: {
  shopId: string;
  loginId: string;
  password: string;
  isActive: boolean;
}): Promise<{ uid: string; email: string; loginId: string }> {
  const cleanLoginId = normalizeLoginId(params.loginId);
  if (!cleanLoginId || cleanLoginId.length < 3) {
    throw new Error('Shop Login ID must be at least 3 characters.');
  }
  if (!params.password || params.password.length < 6) {
    throw new Error('Temporary password must be at least 6 characters.');
  }

  const email = loginIdToShopEmail(cleanLoginId);
  const existing = getApps().find((a) => a.name === PROVISIONER_APP_NAME);
  const secApp = existing || initializeApp(firebaseConfig, PROVISIONER_APP_NAME);
  const secAuth = getAuth(secApp);

  try {
    const cred = await createUserWithEmailAndPassword(secAuth, email, params.password);
    const uid = cred.user.uid;
    const now = new Date().toISOString();

    await setDoc(doc(db, 'shopAccounts', uid), {
      uid,
      shopId: params.shopId,
      loginId: cleanLoginId,
      email,
      isActive: params.isActive,
      createdAt: now,
      updatedAt: now,
    });

    await updateDoc(doc(db, 'shops', params.shopId), {
      loginId: cleanLoginId,
      authUid: uid,
      mustChangePassword: true,
      updatedAt: now,
    });

    return { uid, email, loginId: cleanLoginId };
  } finally {
    await signOut(secAuth).catch(() => {});
    await deleteApp(secApp).catch(() => {});
  }
}

/**
 * Toggles shop account active status in both `shops` and `shopAccounts`.
 */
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

/**
 * Triggers a Firebase Auth password reset email if the shop uses a deliverable email,
 * or flags the shop account for credential rotation.
 */
export async function triggerShopPasswordReset(loginId: string): Promise<void> {
  const email = loginIdToShopEmail(loginId);
  if (email.endsWith('@shop.gozi.app')) {
    throw new Error(
      'This shop uses an internal Login ID without a real email inbox. Re-issue a new Login ID + temporary password using "Re-provision Credentials".'
    );
  }
  await sendPasswordResetEmail(auth, email);
}
