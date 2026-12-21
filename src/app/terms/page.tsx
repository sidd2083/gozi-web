import React from 'react';
import { PolicyLayout, PolicySection } from '@/components/PolicyLayout';
import { SITE_CONFIG } from '@/lib/siteConfig';

export const metadata = {
  title: 'Terms & Conditions | Gozi',
  description:
    'Terms governing orders, pricing, Cash on Delivery, partner shops, and delivery services on Gozi in Hetauda, Nepal.',
};

export default function TermsPage() {
  return (
    <PolicyLayout
      eyebrow="User Agreement"
      title="Terms & Conditions"
      summary="The basic terms for using the Gozi website and mobile apps to order groceries, daily essentials, and food."
      updatedAt={SITE_CONFIG.policyUpdatedAt}
    >
      <PolicySection number="01" title="Acceptance of terms">
        <p>
          By browsing this website or placing an order through the Gozi app, you agree to these Terms &amp; Conditions. If you do not agree, please discontinue use of the service.
        </p>
      </PolicySection>

      <PolicySection number="02" title="Service scope">
        <p>
          Gozi operates as a quick-commerce and food delivery service currently available in{' '}
          <strong>Hetauda, Makwanpur, Nepal</strong>. We connect customers with local shops and restaurants and coordinate rider pickup and doorstep delivery.
        </p>
      </PolicySection>

      <PolicySection number="03" title="Account accuracy">
        <p>
          When placing an order, you agree to provide accurate contact information, a valid Nepali phone number, and a correct delivery pin. Repeated prank, fake, or refused orders may result in account restriction.
        </p>
      </PolicySection>

      <PolicySection number="04" title="Pricing, availability & fees">
        <ul className="list-disc pl-5 space-y-1.5 text-[#3F4844]">
          <li>All prices are listed in <strong>Nepalese Rupees (NPR / Rs.)</strong> and include applicable taxes unless stated otherwise.</li>
          <li>Product availability can change quickly at partner stores. If an item is unavailable after checkout, we will notify you before dispatch.</li>
          <li>Any delivery charge is clearly displayed on the checkout summary before you confirm your order.</li>
        </ul>
      </PolicySection>

      <PolicySection number="05" title="Payments">
        <p>
          Orders currently support <strong>Cash on Delivery (COD)</strong>. Customers agree to pay the final confirmed invoice amount at handover. Digital payment options may be added inside the app over time.
        </p>
      </PolicySection>

      <PolicySection number="06" title="Age-restricted products">
        <p>
          Restricted products may only be ordered by individuals legally permitted to purchase them under the laws of Nepal. Riders may ask for valid age verification before handing over restricted items.
        </p>
      </PolicySection>

      <PolicySection number="07" title="Governing law & updates">
        <p>
          These terms are governed by the laws of Nepal, under the jurisdiction of the courts of Makwanpur District. We may update these terms as Gozi expands to additional cities; the latest effective date is always displayed at the top of this page.
        </p>
      </PolicySection>
    </PolicyLayout>
  );
}
