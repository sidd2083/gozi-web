/**
 * Safe numeric helpers to guarantee zero NaN across UI and Firestore logic.
 */

export function toSafeNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/,/g, '');
    if (!cleaned) return fallback;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

export function toSafePositiveInt(value: unknown, fallback = 0): number {
  const num = Math.floor(toSafeNumber(value, fallback));
  return num >= 0 ? num : fallback;
}

export function formatRs(value: unknown): string {
  const safe = Math.round(toSafeNumber(value, 0));
  return `Rs. ${safe.toLocaleString('en-IN')}`;
}

/**
 * Haversine distance in kilometers between two coordinates.
 */
export function calculateDistanceKm(
  lat1: unknown,
  lon1: unknown,
  lat2: unknown,
  lon2: unknown
): number {
  const la1 = toSafeNumber(lat1, NaN);
  const lo1 = toSafeNumber(lon1, NaN);
  const la2 = toSafeNumber(lat2, NaN);
  const lo2 = toSafeNumber(lon2, NaN);

  if (
    !Number.isFinite(la1) ||
    !Number.isFinite(lo1) ||
    !Number.isFinite(la2) ||
    !Number.isFinite(lo2)
  ) {
    return 9999;
  }

  const R = 6371;
  const dLat = ((la2 - la1) * Math.PI) / 180;
  const dLon = ((lo2 - lo1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((la1 * Math.PI) / 180) *
      Math.cos((la2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
