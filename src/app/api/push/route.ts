import { NextRequest, NextResponse } from 'next/server';

const EXPO_PUSH_ENDPOINT = 'https://api.expo.dev/v2/push/send';
const RECENT_EVENT_IDS = new Map<string, number>();
const EVENT_DEDUPE_TTL_MS = 10 * 60 * 1000;

function claimServerEventId(eventId: unknown): boolean {
  if (typeof eventId !== 'string' || !eventId.trim()) return true;
  const now = Date.now();
  // Prune occasionally to keep memory bounded
  if (RECENT_EVENT_IDS.size > 2000) {
    for (const [k, ts] of RECENT_EVENT_IDS.entries()) {
      if (now - ts > EVENT_DEDUPE_TTL_MS) RECENT_EVENT_IDS.delete(k);
    }
  }
  const key = eventId.trim();
  const prev = RECENT_EVENT_IDS.get(key);
  if (prev && now - prev < EVENT_DEDUPE_TTL_MS) {
    return false;
  }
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
    const body = await req.json();
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const valid = messages.filter(
      (m: any) =>
        typeof m?.to === 'string' &&
        (m.to.startsWith('ExponentPushToken[') || m.to.startsWith('ExpoPushToken[')) &&
        claimServerEventId(m?.data?.eventId)
    );

    const skippedDuplicates = messages.length - valid.length;
    if (valid.length === 0) {
      return NextResponse.json({ ok: true, sent: 0, skippedDuplicates, errors: [] });
    }

    let sent = 0;
    const errors: string[] = [];

    for (let i = 0; i < valid.length; i += 100) {
      const chunk = valid.slice(i, i + 100);
      const { res, json } = await sendChunkToExpo(chunk);

      // Expo rejects batches containing tokens from multiple Expo projects
      // (e.g. Gozi Rider + Gozi Shop + Gozi Consumer together) with HTTP 400
      // PUSH_TOO_MANY_EXPERIENCE_IDS. Split into parallel single-message calls.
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
            errors.push(outcome.reason?.message || 'Single push dispatch error');
          }
        }
      } else {
        sent += collectTickets(chunk.length, res.ok, res.status, json, errors);
      }
    }

    return NextResponse.json({ ok: errors.length === 0, sent, errors });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || 'Push send failed' },
      { status: 500 }
    );
  }
}
