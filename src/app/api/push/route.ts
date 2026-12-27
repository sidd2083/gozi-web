import { NextRequest, NextResponse } from 'next/server';
import { verifyFirebaseIdToken } from '@/lib/serverAuth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';

const EXPO_PUSH_ENDPOINT = 'https://api.expo.dev/v2/push/send';
const RECENT_EVENT_IDS = new Map<string, number>();
const EVENT_DEDUPE_TTL_MS = 10 * 60 * 1000;
const MAX_BODY_BYTES = 128 * 1024;
const MAX_MESSAGES_PER_REQUEST = 100;

const ALLOWED_CHANNELS = new Set([
  'default',
  'gozi_shop_orders_alarm_v3',
  'gozi_rider_orders_alarm_v3',
  'gozi_shop_orders_alarm_v2',
  'gozi_rider_orders_alarm_v2',
  'gozi_shop_orders_loud',
  'gozi_rider_orders_loud',
  'gozi_customer_orders_v3',
]);

function claimServerEventId(eventId: unknown): boolean {
  if (typeof eventId !== 'string' || !eventId.trim()) return true;
  const now = Date.now();
  if (RECENT_EVENT_IDS.size > 2000) {
    for (const [k, ts] of RECENT_EVENT_IDS.entries()) {
      if (now - ts > EVENT_DEDUPE_TTL_MS) RECENT_EVENT_IDS.delete(k);
    }
  }
  const key = eventId.trim().slice(0, 180);
  const prev = RECENT_EVENT_IDS.get(key);
  if (prev && now - prev < EVENT_DEDUPE_TTL_MS) return false;
  RECENT_EVENT_IDS.set(key, now);
  return true;
}

async function sendChunkToExpo(chunk: any[]) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(EXPO_PUSH_ENDPOINT, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(chunk),
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    return { res, json };
  } finally {
    clearTimeout(timer);
  }
}

function collectTickets(
  chunkLen: number,
  resOk: boolean,
  status: number,
  json: any,
  errors: string[]
): number {
  if (!resOk) {
    const expoErrMsg = Array.isArray(json?.errors)
      ? json.errors.map((e: any) => e?.message || e?.code).filter(Boolean).join('; ')
      : '';
    errors.push(expoErrMsg || `Expo push status ${status}`);
    return 0;
  }
  if (Array.isArray(json?.data)) {
    let okCount = 0;
    for (const t of json.data) {
      if (t?.status === 'ok') okCount += 1;
      else if (t?.status === 'error') {
        errors.push(t?.message || t?.details?.error || 'Push ticket error');
      }
    }
    return okCount;
  }
  if (json?.data && typeof json.data === 'object') {
    if (json.data.status === 'ok') return 1;
    if (json.data.status === 'error') {
      errors.push(json.data.message || json.data.details?.error || 'Push ticket error');
      return 0;
    }
  }
  return chunkLen;
}

export async function POST(req: NextRequest) {
  try {
    // 1. Rate limiting per client IP (prevents push spamming / cost abuse)
    const ip = getClientIp(req.headers);
    const rl = checkRateLimit(`push:${ip}`, 60, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { ok: false, error: 'Too many push requests. Please retry shortly.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
      );
    }

    // 2. Authenticate caller with verified Firebase ID token (Admin, Shop, Rider, or Restaurant)
    const caller = await verifyFirebaseIdToken(req.headers.get('authorization'));
    if (!caller) {
      return NextResponse.json(
        { ok: false, error: 'Authentication required.' },
        { status: 401 }
      );
    }

    // 3. Enforce request body size limit before parsing
    const contentLen = Number(req.headers.get('content-length') || 0);
    if (contentLen > MAX_BODY_BYTES) {
      return NextResponse.json(
        { ok: false, error: 'Payload too large.' },
        { status: 413 }
      );
    }

    const rawText = await req.text();
    if (rawText.length > MAX_BODY_BYTES) {
      return NextResponse.json(
        { ok: false, error: 'Payload too large.' },
        { status: 413 }
      );
    }

    const body = JSON.parse(rawText);
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    if (messages.length === 0) {
      return NextResponse.json({ ok: true, sent: 0, skippedDuplicates: 0, errors: [] });
    }
    if (messages.length > MAX_MESSAGES_PER_REQUEST) {
      return NextResponse.json(
        { ok: false, error: `Maximum ${MAX_MESSAGES_PER_REQUEST} messages per request.` },
        { status: 400 }
      );
    }

    // 4. Validate & sanitize every message field strictly (never forward arbitrary untrusted props)
    const valid = messages
      .filter(
        (m: any) =>
          typeof m?.to === 'string' &&
          m.to.length <= 200 &&
          (m.to.startsWith('ExponentPushToken[') || m.to.startsWith('ExpoPushToken[')) &&
          claimServerEventId(m?.data?.eventId)
      )
      .map((m: any) => {
        const channelId =
          typeof m.channelId === 'string' && ALLOWED_CHANNELS.has(m.channelId)
            ? m.channelId
            : 'default';
        return {
          to: m.to.trim(),
          title: typeof m.title === 'string' ? m.title.slice(0, 140) : 'Gozi',
          body: typeof m.body === 'string' ? m.body.slice(0, 500) : '',
          sound: m.sound === 'order_alarm.wav' ? 'order_alarm.wav' : 'default',
          priority: m.priority === 'normal' ? 'normal' : 'high',
          ttl: Math.min(3600, Math.max(10, Number(m.ttl) || 120)),
          channelId,
          _displayInForeground: true,
          _contentAvailable: true,
          ...(m.data && typeof m.data === 'object' ? { data: m.data } : {}),
        };
      });

    const skippedDuplicates = messages.length - valid.length;
    if (valid.length === 0) {
      return NextResponse.json({ ok: true, sent: 0, skippedDuplicates, errors: [] });
    }

    let sent = 0;
    const errors: string[] = [];

    for (let i = 0; i < valid.length; i += 100) {
      const chunk = valid.slice(i, i + 100);
      const { res, json } = await sendChunkToExpo(chunk);

      const isMixedExperienceIds =
        res.status === 400 &&
        chunk.length > 1 &&
        JSON.stringify(json || {}).includes('PUSH_TOO_MANY_EXPERIENCE_IDS');

      if (isMixedExperienceIds) {
        const singles = await Promise.allSettled(
          chunk.map((msg: any) => sendChunkToExpo([msg]))
        );
        for (const outcome of singles) {
          if (outcome.status === 'fulfilled') {
            sent += collectTickets(
              1,
              outcome.value.res.ok,
              outcome.value.res.status,
              outcome.value.json,
              errors
            );
          } else {
            errors.push('Single push dispatch error');
          }
        }
      } else {
        sent += collectTickets(chunk.length, res.ok, res.status, json, errors);
      }
    }

    return NextResponse.json({ ok: errors.length === 0, sent, skippedDuplicates, errors });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Push send failed.' },
      { status: 500 }
    );
  }
}
