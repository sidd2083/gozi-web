import React from 'react';
import Link from 'next/link';
import { PolicyLayout, PolicySection } from '@/components/PolicyLayout';
import { SITE_CONFIG } from '@/lib/siteConfig';

export const metadata = {
  title: 'Delivery Policy | Gozi',
  description:
    'Delivery areas, estimated delivery times, fees, OTP handover verification, and operating hours for Gozi orders in Hetauda, Nepal.',
};

export default function DeliveryPolicyPage() {
  return (
    <PolicyLayout
      eyebrow="Shipping & Delivery"
      title="Delivery Policy"
      summary="How orders are picked up from partner shops and restaurants and delivered to your doorstep across Hetauda."
      updatedAt={SITE_CONFIG.policyUpdatedAt}
    >
      <PolicySection number="01" title="Where we deliver">
        <p>
          Gozi is a quick-commerce and food delivery app currently operating in{' '}
          <strong>Hetauda, Makwanpur, Nepal</strong>. We serve neighborhoods and main wards within approximately{' '}
          <strong>{SITE_CONFIG.serviceRadiusKm} km</strong> of our active partner network.
        </p>
        <p>
          If your selected delivery pin falls outside our active service zone, the Gozi app will let you know before checkout. Additional cities in Nepal will be added gradually.
        </p>
      </PolicySection>

      <PolicySection number="02" title="Operating hours">
        <p>
          Standard delivery hours are <strong>{SITE_CONFIG.hours}</strong>, seven days a week. Individual partner shops and restaurants may have their own opening hours, and only open outlets are shown as available inside the app.
        </p>
        <p>
          During severe weather, local road closures, or public holidays, hours may be temporarily paused to keep riders and customers safe.
        </p>
      </PolicySection>

      <PolicySection number="03" title="Estimated delivery time">
        <p>
          Most grocery, snack, and daily essential orders arrive within{' '}
          <strong>{SITE_CONFIG.deliveryWindow}</strong> after confirmation. Fresh food orders depend on restaurant preparation time, which can add a few extra minutes.
        </p>
        <p>
          Every order follows a verified handover process:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#3F4844]">
          <li>Your order is reviewed and routed to the closest available partner shop or restaurant.</li>
          <li>Each partner confirms availability and packs your items securely.</li>
          <li>One Gozi rider collects your order (including multi-shop orders) and heads straight to your pin.</li>
          <li>You receive live status notifications in the Gozi app until handover at your door.</li>
        </ul>
      </PolicySection>

      <PolicySection number="04" title="Delivery fees">
        <p>
          Any applicable delivery fee is calculated clearly before you confirm your order in the Gozi app. All amounts are displayed in <strong>Nepalese Rupees (NPR / Rs.)</strong>. During promotional or launch periods, eligible orders may qualify for free delivery as shown at checkout.
        </p>
      </PolicySection>

      <PolicySection number="05" title="Accurate address & handover OTP">
        <p>
          To avoid delays, please place your map pin accurately at your gate or entrance and keep your registered phone reachable while an order is active.
        </p>
        <p>
          For security, certain deliveries require sharing your <strong>delivery OTP</strong> shown in the app with the rider at handover. Please verify your bag and items before completing Cash on Delivery payment.
        </p>
      </PolicySection>

      <PolicySection number="06" title="Failed or delayed deliveries">
        <p>
          If a rider is unable to reach you by phone or at the pinned address after multiple attempts, the order may be paused or cancelled. For damaged, missing, or incorrect items, please see our{' '}
          <Link href="/refund-policy" className="text-[#1D7F6B] font-semibold underline underline-offset-4">
            Return &amp; Refund Policy
          </Link>
          .
        </p>
      </PolicySection>
    </PolicyLayout>
  );
}
