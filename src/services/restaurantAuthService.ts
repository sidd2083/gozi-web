import { initializeApp, getApps, deleteApp } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { db, firebaseConfig } from '@/lib/firebase';
import { normalizeLoginId, generateTempPassword } from '@/services/shopAuthService';

const REST_PROVISIONER_APP = 'gozi-restaurant-provisioner';

export { normalizeLoginId, generateTempPassword };

export function loginIdToRestaurantEmail(loginId: string): string {
  const clean = normalizeLoginId(loginId);
  if (clean.includes('@')) return clean;
  return `${clean}@restaurant.gozi.app`;
}

function mapAuthErr(err: any): Error {
  const code = err?.code || '';
  if (code === 'auth/operation-not-allowed') {
    return new Error(
      'Email/Password Sign-In is disabled in Firebase Console -> Authentication -> Sign-in method.'
    );
  }
  if (code === 'auth/email-already-in-use') {
    return new Error(
      'This Restaurant Login ID is already registered. Choose a unique ID (e.g. rest_everest_biryani).'
    );
  }
  if (code === 'auth/weak-password') {
    return new Error('Password must be at least 6 characters.');
  }
  if (code === 'auth/invalid-email') {
    return new Error('Invalid Login ID format. Use letters, numbers, underscores, or hyphens.');
  }
  return new Error(err?.message || 'Failed to create restaurant Firebase Auth account.');
}

/**
 * Creates a Firebase Auth login for a Restaurant Partner on a secondary Firebase app
 * instance so the Admin dashboard session is NEVER signed out.
 */
export async function createRestaurantAuthUserOnly(
  loginId: string,
  password: string
): Promise<{ uid: string; email: string; loginId: string }> {
  const cleanLoginId = normalizeLoginId(loginId);
  if (!cleanLoginId || cleanLoginId.length < 3) {
    throw new Error('Restaurant Login ID must be at least 3 characters.');
  }
  if (!password || password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const email = loginIdToRestaurantEmail(cleanLoginId);
  const existing = getApps().find((a) => a.name === REST_PROVISIONER_APP);
  const secApp = existing || initializeApp(firebaseConfig, REST_PROVISIONER_APP);
  const secAuth = getAuth(secApp);

  try {
    const cred = await createUserWithEmailAndPassword(secAuth, email, password);
    return { uid: cred.user.uid, email, loginId: cleanLoginId };
  } catch (err: any) {
    throw mapAuthErr(err);
  } finally {
    await signOut(secAuth).catch(() => {});
    await deleteApp(secApp).catch(() => {});
  }
}

/**
 * Links the Auth UID to `restaurantAccounts/{uid}` (strictly isolated from Admin & Shop!)
 * and stores `loginId` / `authUid` metadata on `restaurants/{restaurantId}`.
 * NEVER stores plaintext passwords in Firestore.
 */
export async function linkRestaurantAccountRecords(params: {
  uid: string;
  restaurantId: string;
  loginId: string;
  email: string;
  isActive: boolean;
}): Promise<void> {
  const now = new Date().toISOString();
  await setDoc(doc(db, 'restaurantAccounts', params.uid), {
    uid: params.uid,
    restaurantId: params.restaurantId,
    loginId: params.loginId,
    email: params.email,
    isActive: params.isActive,
    mustChangePassword: false,
    createdAt: now,
    updatedAt: now,
  });
  await updateDoc(doc(db, 'restaurants', params.restaurantId), {
    loginId: params.loginId,
    loginEmail: params.email,
    authUid: params.uid,
    updatedAt: now,
  });
}
