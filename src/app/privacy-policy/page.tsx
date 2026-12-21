import React from 'react';
import { PolicyLayout, PolicySection } from '@/components/PolicyLayout';
import { SITE_CONFIG } from '@/lib/siteConfig';

export const metadata = {
  title: 'Privacy Policy | Gozi',
  description:
    'How Gozi collects, uses, secures, and deletes customer, partner shop, and rider data in Nepal.',
};

export default function PrivacyPolicyPage() {
  return (
    <PolicyLayout
      eyebrow="Privacy & Data"
      title="Privacy Policy"
      summary="We collect only what we need to deliver your orders accurately, keep accounts secure, and support customers and partners."
      updatedAt={SITE_CONFIG.policyUpdatedAt}
    >
      <PolicySection number="01" title="Who this policy applies to">
        <p>
          This Privacy Policy explains how <strong>Gozi</strong> handles personal information across our customer app, partner shop app, delivery rider app, and website currently operating in <strong>Hetauda, Nepal</strong>.
        </p>
      </PolicySection>

      <PolicySection number="02" title="Information we collect">
        <ul className="list-disc pl-5 space-y-2 text-[#3F4844]">
          <li>
            <strong>Account details:</strong> Name, phone number (<code>+977</code>), and basic login credentials needed to identify your account.
          </li>
          <li>
            <strong>Delivery location:</strong> Street address, landmark notes, and map pin coordinates you select so riders can locate your doorstep accurately.
          </li>
          <li>
            <strong>Order records:</strong> Products ordered, quantities, prices in NPR (Rs.), payment method, OTP verification status, and timestamps.
          </li>
          <li>
            <strong>Device &amp; notification data:</strong> Push notification tokens used solely to send real-time order updates and service alerts.
          </li>
          <li>
            <strong>Partner &amp; rider details:</strong> Business details, contact information, and active shift location data (collected only while a rider is online or on an active delivery).
          </li>
        </ul>
      </PolicySection>

      <PolicySection number="03" title="How we use your information">
        <ul className="list-disc pl-5 space-y-1.5 text-[#3F4844]">
          <li>To confirm, prepare, assign, and deliver your grocery and food orders.</li>
          <li>To send order status alerts (approved, packed, picked up, delivered).</li>
          <li>To verify pickup and delivery handovers securely using one-time passcodes.</li>
          <li>To resolve support requests, replacements, refunds, and partner settlements.</li>
          <li>To prevent fraud, duplicate orders, and unauthorized account access.</li>
        </ul>
        <p>
          <strong>We never sell, rent, or trade personal data</strong> to third-party advertisers or data brokers.
        </p>
      </PolicySection>

      <PolicySection number="04" title="Data sharing & access limits">
        <p>
          Information is shared strictly on a need-to-know basis to complete an order: partner shops see only the items assigned to them, and an assigned rider sees your delivery pin and phone number only during an active delivery.
        </p>
      </PolicySection>

      <PolicySection number="05" title="Security & storage">
        <p>
          Application data is hosted on secure cloud infrastructure (<strong>Google Firebase</strong>) with encrypted HTTPS/TLS connections and role-based access rules separating customers, partner shops, riders, and administrators. Passwords are never stored in plain text.
        </p>
      </PolicySection>

      <PolicySection number="06" title="Your choices & account deletion">
        <p>
          You may update your saved addresses at any time inside the Gozi app, or turn off push notifications in your phone settings. To request export or permanent deletion of your account data, contact us below:
        </p>
        <div className="rounded-xl border border-[#E5E7E4] bg-[#F6F6F3] p-5 text-[14px] space-y-1">
          <p className="font-semibold text-[#141816]">Gozi Privacy Contact</p>
          <p>Email: {SITE_CONFIG.privacyEmail} / {SITE_CONFIG.email}</p>
          <p>Address: {SITE_CONFIG.address}</p>
        </div>
      </PolicySection>
    </PolicyLayout>
  );
}
