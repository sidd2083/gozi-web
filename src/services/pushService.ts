export interface ExpoPushPayload {
  tokens: Array<string | null | undefined>;
  title: string;
  body: string;
  channelId?: string;
  priority?: 'high' | 'normal';
  data?: Record<string, unknown>;
}

/**
 * Sends Expo Push Notifications via the server-side `/api/push` proxy
 * so browser CORS never blocks Admin/Dispatch notifications.
 */
export async function sendExpoPush(payload: ExpoPushPayload): Promise<number> {
  const uniqueTokens = Array.from(
    new Set(
      payload.tokens.filter(
        (t): t is string =>
          typeof t === 'string' &&
          (t.startsWith('ExponentPushToken[') || t.startsWith('ExpoPushToken['))
      )
    )
  );
  if (uniqueTokens.length === 0) return 0;

  const messages = uniqueTokens.map((to) => ({
    to,
    sound: 'default',
    title: payload.title,
    body: payload.body,
    priority: payload.priority || 'high',
    ...(payload.channelId ? { channelId: payload.channelId } : {}),
    ...(payload.data ? { data: payload.data } : {}),
  }));

  try {
    if (typeof window !== 'undefined') {
      const res = await fetch('/api/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages }),
      });
      const json = await res.json().catch(() => ({}));
      return Number(json?.sent || 0);
    }

    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    });
    return res.ok ? uniqueTokens.length : 0;
  } catch {
    return 0;
  }
}
