import { auth } from '@/lib/firebase';

export interface ExpoPushPayload {
  tokens: Array<string | null | undefined>;
  title: string;
  body: string;
  channelId?: string;
  sound?: string;
  priority?: 'high' | 'normal';
  ttlSeconds?: number;
  data?: Record<string, unknown>;
}

/**
 * Sends Expo Push Notifications via the server-side `/api/push` proxy
 * so browser CORS never blocks Admin/Dispatch notifications.
 */
export async function sendExpoPushDetailed(
  payload: ExpoPushPayload
): Promise<{ sent: number; total: number; errors: string[] }> {
  const uniqueTokens = Array.from(
    new Set(
      payload.tokens.filter(
        (t): t is string =>
          typeof t === 'string' &&
          (t.startsWith('ExponentPushToken[') || t.startsWith('ExpoPushToken['))
      )
    )
  );
  if (uniqueTokens.length === 0) return { sent: 0, total: 0, errors: [] };

  const isLoudAlarm =
    payload.channelId === 'gozi_shop_orders_alarm_v3' ||
    payload.channelId === 'gozi_rider_orders_alarm_v3' ||
    payload.channelId === 'gozi_shop_orders_alarm_v2' ||
    payload.channelId === 'gozi_rider_orders_alarm_v2' ||
    payload.channelId === 'gozi_shop_orders_loud' ||
    payload.channelId === 'gozi_rider_orders_loud';

  const messages = uniqueTokens.map((to) => ({
    to,
    sound: payload.sound || (isLoudAlarm ? 'order_alarm.wav' : 'default'),
    title: payload.title,
    body: payload.body,
    priority: payload.priority || 'high',
    ttl: payload.ttlSeconds ?? 120,
    _displayInForeground: true,
    _contentAvailable: true,
    ...(payload.channelId ? { channelId: payload.channelId } : {}),
    ...(payload.data ? { data: payload.data } : {}),
  }));

  try {
    if (typeof window !== 'undefined') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        const res = await fetch('/api/push', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({ messages }),
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        return {
          sent: Number(json?.sent || 0),
          total: uniqueTokens.length,
          errors: Array.isArray(json?.errors)
            ? json.errors
            : json?.error
              ? [String(json.error)]
              : [],
        };
      } finally {
        clearTimeout(timer);
      }
    }

    const res = await fetch('https://api.expo.dev/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    });
    const json = await res.json().catch(() => ({}));
    return {
      sent: res.ok ? uniqueTokens.length : 0,
      total: uniqueTokens.length,
      errors: !res.ok ? [`HTTP ${res.status}`] : Array.isArray(json?.errors) ? json.errors : [],
    };
  } catch (e: any) {
    return { sent: 0, total: uniqueTokens.length, errors: [e?.message || 'Network push failure'] };
  }
}

export async function sendExpoPush(payload: ExpoPushPayload): Promise<number> {
  const res = await sendExpoPushDetailed(payload);
  return res.sent;
}
