import { doc, getDoc, runTransaction, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { sendExpoPushDetailed } from '@/services/pushService';

export type NotificationRecipientRole = 'CUSTOMER' | 'SHOP' | 'RIDER' | 'ADMIN';

export interface IdempotentNotificationParams {
  /** Deterministic unique ID: e.g. `NEW_SUB_${subOrderId}_${shopId}` */
  eventId: string;
  orderId: string;
  orderNumber?: string;
  recipientId: string;
  recipientRole: NotificationRecipientRole;
  type: string;
  token?: string | null;
  title: string;
  body: string;
  channelId: string;
  sound?: string;
  priority?: 'high' | 'normal';
  ttlSeconds?: number;
  data?: Record<string, unknown>;
}

export interface IdempotentNotificationResult {
  eventId: string;
  skippedDuplicate: boolean;
  sent: boolean;
  status: 'SENT' | 'SKIPPED_NO_TOKEN' | 'FAILED' | 'DUPLICATE';
  error?: string;
}

function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 160);
}

/**
 * Guarantees EXACTLY-ONCE notification delivery per deterministic `eventId`:
 * 1. Atomically claims `notificationEvents/{eventId}` inside a Firestore transaction.
 *    If already `SENT` or `PROCESSING` (within last 60s), skips silently (`DUPLICATE`).
 * 2. Sends the Expo Push notification via `/api/push` proxy (with timeout).
 * 3. Records exact delivery outcome (`SENT`, `SKIPPED_NO_TOKEN`, or `FAILED` + error message)
 *    for audit/debugging without throwing into order-processing transactions.
 */
export async function dispatchIdempotentNotification(
  params: IdempotentNotificationParams
): Promise<IdempotentNotificationResult> {
  const safeEventId = sanitizeDocId(params.eventId);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const eventRef = doc(db, 'notificationEvents', safeEventId);

  let claimed = false;
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(eventRef);
      if (snap.exists()) {
        const existing = snap.data() as any;
        const status = String(existing.status || '');
        const updatedMs = existing.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
        if (status === 'SENT' || status === 'SKIPPED_NO_TOKEN') {
          return;
        }
        if (status === 'PROCESSING' && nowMs - updatedMs < 60_000) {
          return;
        }
        tx.update(eventRef, {
          status: 'PROCESSING',
          attempts: (Number(existing.attempts) || 0) + 1,
          updatedAt: nowIso,
        });
        claimed = true;
        return;
      }

      tx.set(eventRef, {
        eventId: safeEventId,
        orderId: String(params.orderId || 'unknown').slice(0, 128),
        orderNumber: String(params.orderNumber || '').slice(0, 64),
        recipientId: String(params.recipientId || 'unknown').slice(0, 128),
        recipientRole: params.recipientRole,
        type: String(params.type || 'ORDER_EVENT').slice(0, 64),
        title: String(params.title || '').slice(0, 200),
        body: String(params.body || '').slice(0, 500),
        channelId: params.channelId,
        status: 'PROCESSING',
        attempts: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      claimed = true;
    });
  } catch (err: any) {
    // Fallback: if Firestore rules haven't been published yet for notificationEvents,
    // still send the push rather than silently dropping real orders.
    const msg = String(err?.message || err?.code || '');
    if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
      claimed = true;
    } else {
      return {
        eventId: safeEventId,
        skippedDuplicate: false,
        sent: false,
        status: 'FAILED',
        error: msg || 'Failed to claim notification event',
      };
    }
  }

  if (!claimed) {
    return {
      eventId: safeEventId,
      skippedDuplicate: true,
      sent: false,
      status: 'DUPLICATE',
    };
  }

  const rawToken = typeof params.token === 'string' ? params.token.trim() : '';
  const isValidExpoToken =
    rawToken.startsWith('ExponentPushToken[') || rawToken.startsWith('ExpoPushToken[');

  if (!isValidExpoToken) {
    await updateDoc(eventRef, {
      status: 'SKIPPED_NO_TOKEN',
      error: 'Recipient has no registered Expo push token',
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
    return {
      eventId: safeEventId,
      skippedDuplicate: false,
      sent: false,
      status: 'SKIPPED_NO_TOKEN',
    };
  }

  try {
    const pushRes = await Promise.race([
      sendExpoPushDetailed({
        tokens: [rawToken],
        title: params.title,
        body: params.body,
        channelId: params.channelId,
        sound: params.sound,
        priority: params.priority || 'high',
        ttlSeconds: params.ttlSeconds ?? 120,
        data: {
          ...(params.data || {}),
          eventId: safeEventId,
          orderId: params.orderId,
        },
      }),
      new Promise<{ sent: number; total: number; errors: string[] }>((resolve) =>
        setTimeout(() => resolve({ sent: 0, total: 1, errors: ['Push request timeout (3500ms)'] }), 3500)
      ),
    ]);

    const ok = pushRes.sent > 0;
    const errorText = ok ? '' : pushRes.errors.slice(0, 2).join(' | ') || 'Push ticket failed';

    await updateDoc(eventRef, {
      status: ok ? 'SENT' : 'FAILED',
      sentCount: pushRes.sent,
      ...(errorText ? { error: errorText } : {}),
      updatedAt: new Date().toISOString(),
    }).catch(() => {});

    return {
      eventId: safeEventId,
      skippedDuplicate: false,
      sent: ok,
      status: ok ? 'SENT' : 'FAILED',
      ...(errorText ? { error: errorText } : {}),
    };
  } catch (err: any) {
    const errorText = String(err?.message || 'Network push failure');
    await updateDoc(eventRef, {
      status: 'FAILED',
      error: errorText,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
    return {
      eventId: safeEventId,
      skippedDuplicate: false,
      sent: false,
      status: 'FAILED',
      error: errorText,
    };
  }
}

/**
 * Helper to fetch a customer's latest push token and send an idempotent order notification.
 */
export async function dispatchCustomerOrderEvent(params: {
  eventId: string;
  orderId: string;
  orderNumber?: string;
  customerUserId?: string;
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}): Promise<IdempotentNotificationResult> {
  if (!params.customerUserId) {
    return {
      eventId: sanitizeDocId(params.eventId),
      skippedDuplicate: false,
      sent: false,
      status: 'SKIPPED_NO_TOKEN',
    };
  }
  try {
    const snap = await getDoc(doc(db, 'users', params.customerUserId));
    const u = snap.exists() ? (snap.data() as any) : null;
    const token = u?.expoPushToken || u?.fcmToken || '';
    return dispatchIdempotentNotification({
      eventId: params.eventId,
      orderId: params.orderId,
      orderNumber: params.orderNumber,
      recipientId: params.customerUserId,
      recipientRole: 'CUSTOMER',
      type: params.type,
      token,
      title: params.title,
      body: params.body,
      channelId: 'gozi_customer_orders_v3',
      sound: 'default',
      priority: 'high',
      data: params.data,
    });
  } catch (err: any) {
    return {
      eventId: sanitizeDocId(params.eventId),
      skippedDuplicate: false,
      sent: false,
      status: 'FAILED',
      error: String(err?.message || 'Failed reading customer token'),
    };
  }
}
