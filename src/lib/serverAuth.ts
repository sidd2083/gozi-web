// Server-side Firebase ID token verification via Identity Toolkit REST API
// (zero service-account key required inside client-facing Vercel deployments).

const FIREBASE_WEB_API_KEY =
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY || 'AIzaSyDkyo7HCnxjlNUdTWenoNsHWDboecAHgdM';
const FIREBASE_PROJECT_ID =
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'gozi-4d81e';

export const PRIMARY_ADMIN_EMAILS = new Set([
  'raghurl.2072@gmail.com',
  'raghurl.202@gmail.com',
]);

export interface VerifiedCaller {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  isPrimaryAdmin: boolean;
}

/**
 * Verifies a Bearer Firebase ID token and returns the authenticated caller or null.
 */
export async function verifyFirebaseIdToken(
  authHeader: string | null
): Promise<VerifiedCaller | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 4096) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const user = Array.isArray(json?.users) ? json.users[0] : null;
    if (!user?.localId) return null;

    const email = typeof user.email === 'string' ? user.email.toLowerCase().trim() : null;
    const emailVerified = user.emailVerified === true;
    return {
      uid: String(user.localId),
      email,
      emailVerified,
      isPrimaryAdmin: Boolean(email && emailVerified && PRIMARY_ADMIN_EMAILS.has(email)),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Unwraps a Firestore REST API document into plain JS values (supports strings, numbers, bools, arrays, maps).
 */
export function decodeFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map(decodeFirestoreValue)
      : [];
  }
  if ('mapValue' in val) {
    const out: Record<string, any> = {};
    const fields = val.mapValue?.fields || {};
    for (const k of Object.keys(fields)) {
      out[k] = decodeFirestoreValue(fields[k]);
    }
    return out;
  }
  return null;
}

export async function fetchPublicFirestoreDoc(
  collection: string,
  docId: string
): Promise<Record<string, any> | null> {
  const safeCol = encodeURIComponent(collection);
  const safeId = encodeURIComponent(docId);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/(default)/documents/${safeCol}/${safeId}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { signal: controller.signal, next: { revalidate: 60 } } as any);
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json?.fields) return null;
    const out: Record<string, any> = {};
    for (const k of Object.keys(json.fields)) {
      out[k] = decodeFirestoreValue(json.fields[k]);
    }
    return out;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function isAuthorizedAdminCaller(caller: VerifiedCaller): Promise<boolean> {
  if (caller.isPrimaryAdmin) return true;
  if (!caller.email || !caller.emailVerified) return false;
  // Also check allowlist doc if readable with same auth context? Fallback strictly to primary admins unless allowlist verified.
  return false;
}
