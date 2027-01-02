import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';

const ALLOWED_SHORT_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'g.co',
  'maps.google.com',
  'www.google.com',
  'google.com',
]);

function extractCoords(text: string): { lat: number; lng: number } | null {
  const input = String(text || '').trim();
  if (!input) return null;

  const atMatch = input.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    }
  }

  const pbMatch = input.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/);
  if (pbMatch) {
    const lat = Number(pbMatch[1]);
    const lng = Number(pbMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    }
  }

  const qMatch = input.match(/(?:[?&](?:q|ll|center|destination)=|\/search\/)(-?\d{1,2}\.\d+)\s*(?:,|%2C)\s*(-?\d{1,3}\.\d+)/i);
  if (qMatch) {
    const lat = Number(qMatch[1]);
    const lng = Number(qMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    }
  }

  return null;
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req.headers);
  const rl = checkRateLimit(`maplink:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests. Try again shortly.' },
      { status: 429 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!rawUrl || rawUrl.length > 1000) {
      return NextResponse.json({ ok: false, error: 'Valid Google Maps URL required.' }, { status: 400 });
    }

    // Fast path if coordinates are already present in the pasted URL
    const direct = extractCoords(rawUrl);
    if (direct) {
      return NextResponse.json({ ok: true, ...direct, expandedUrl: rawUrl });
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return NextResponse.json({ ok: false, error: 'Invalid URL format.' }, { status: 400 });
    }

    if (parsedUrl.protocol !== 'https:' || !ALLOWED_SHORT_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
      return NextResponse.json(
        { ok: false, error: 'Only official Google Maps links are supported.' },
        { status: 400 }
      );
    }

    // Follow redirects manually with host allowlist (SSRF protection)
    let currentUrl = parsedUrl.toString();
    for (let i = 0; i < 6; i++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 GoziMapResolver/1.0' },
        });
        const location = res.headers.get('location');
        if (location) {
          const next = new URL(location, currentUrl);
          const nextHost = next.hostname.toLowerCase();
          if (
            next.protocol !== 'https:' ||
            (!ALLOWED_SHORT_HOSTS.has(nextHost) && !nextHost.endsWith('.google.com'))
          ) {
            return NextResponse.json({ ok: false, error: 'Redirect blocked.' }, { status: 400 });
          }
          currentUrl = next.toString();
          const hit = extractCoords(currentUrl);
          if (hit) {
            return NextResponse.json({ ok: true, ...hit, expandedUrl: currentUrl });
          }
          continue;
        }
        const hitFromFinal = extractCoords(currentUrl);
        if (hitFromFinal) {
          return NextResponse.json({ ok: true, ...hitFromFinal, expandedUrl: currentUrl });
        }
        const html = await res.text().catch(() => '');
        const hitFromBody = extractCoords(html);
        if (hitFromBody) {
          return NextResponse.json({ ok: true, ...hitFromBody, expandedUrl: currentUrl });
        }
        break;
      } finally {
        clearTimeout(timer);
      }
    }

    return NextResponse.json(
      { ok: false, error: 'Could not extract exact pin coordinates from that link.' },
      { status: 422 }
    );
  } catch {
    return NextResponse.json({ ok: false, error: 'Failed to resolve map link.' }, { status: 500 });
  }
}
