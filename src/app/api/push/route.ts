import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const valid = messages.filter(
      (m: any) =>
        typeof m?.to === 'string' &&
        (m.to.startsWith('ExponentPushToken[') || m.to.startsWith('ExpoPushToken['))
    );

    if (valid.length === 0) {
      return NextResponse.json({ ok: true, sent: 0 });
    }

    let sent = 0;
    const errors: string[] = [];

    for (let i = 0; i < valid.length; i += 100) {
      const chunk = valid.slice(i, i + 100);
      const res = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(chunk),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        errors.push(`Expo push status ${res.status}`);
      } else if (Array.isArray(json?.data)) {
        const okCount = json.data.filter((t: any) => t?.status === 'ok').length;
        sent += okCount;
        json.data.forEach((t: any) => {
          if (t?.status === 'error') {
            errors.push(t?.message || t?.details?.error || 'Push ticket error');
          }
        });
      } else {
        sent += chunk.length;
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
