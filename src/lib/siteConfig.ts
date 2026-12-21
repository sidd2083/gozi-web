export const SITE_CONFIG = {
  brandName: 'Gozi',
  tagline: 'Groceries, essentials, and food delivered fast.',
  currentCity: 'Hetauda',
  currentRegion: 'Hetauda, Makwanpur, Bagmati Province, Nepal',
  address: 'School Road, Ward 4, Hetauda, Makwanpur, Nepal',
  phonePrimary: '+977 9812345678',
  phoneSecondary: '+977 057-520000',
  whatsappNumber: '9779812345678',
  email: 'support@gozi.app',
  privacyEmail: 'privacy@gozi.app',
  hours: 'Daily, 6:00 AM – 1:00 AM',
  deliveryWindow: '15–25 minutes',
  serviceRadiusKm: 10,
  androidApkUrl:
    'https://expo.dev/artifacts/eas/6E1c8BX6Kd89hDty9FBuFmVQHXtEN-ZcLmvCV8ODwk0.apk',
  policyUpdatedAt: 'December 21, 2026',
} as const;

export const UPCOMING_CITIES = [
  { name: 'Hetauda', status: 'Live now', note: 'Active across main wards & nearby areas' },
  { name: 'Chitwan', status: 'Planned', note: 'Bharatpur & Narayangadh corridor' },
  { name: 'Birgunj', status: 'Planned', note: 'Expanding next in Madhesh Province' },
  { name: 'Butwal', status: 'Planned', note: 'On our roadmap across Nepal' },
] as const;

export function buildWhatsAppUrl(message: string): string {
  return `https://wa.me/${SITE_CONFIG.whatsappNumber}?text=${encodeURIComponent(message)}`;
}

export function buildMailtoUrl(subject: string, body: string): string {
  return `mailto:${SITE_CONFIG.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
