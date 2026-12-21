import React from 'react';
import { PolicyLayout, PolicySection } from '@/components/PolicyLayout';
import { SITE_CONFIG } from '@/lib/siteConfig';

export const metadata = {
  title: 'Return & Refund Policy | Gozi',
  description:
    'Clear rules for order cancellations, returns, replacements, and Cash on Delivery adjustments on Gozi in Hetauda, Nepal.',
};

export default function RefundPolicyPage() {
  return (
    <PolicyLayout
      eyebrow="Customer Protection"
      title="Return & Refund Policy"
      summary="Plain-language rules for cancelling an order, returning damaged or wrong items, and getting fast replacements or bill adjustments."
      updatedAt={SITE_CONFIG.policyUpdatedAt}
    >
      <PolicySection number="01" title="Our promise">
        <p>
          Every order delivered through Gozi should arrive fresh, sealed, complete, and priced exactly as shown at checkout. If something is wrong, we resolve it quickly with either a replacement, an instant bill adjustment, or a refund.
        </p>
      </PolicySection>

      <PolicySection number="02" title="Order cancellations">
        <ul className="list-disc pl-5 space-y-2 text-[#3F4844]">
          <li>
            <strong>Before confirmation or packing:</strong> You may cancel your order free of charge while it is awaiting confirmation or before the partner shop begins preparing it.
          </li>
          <li>
            <strong>After preparation or rider pickup:</strong> Because groceries, dairy, frozen goods, and hot food are time-sensitive, orders that are already packed or on the way cannot be cancelled midway.
          </li>
          <li>
            <strong>Cancelled by Gozi:</strong> If an item goes out of stock or no rider is available, we will notify you promptly and cancel the affected order at zero cost.
          </li>
        </ul>
      </PolicySection>

      <PolicySection number="03" title="Eligible returns & replacements">
        <p>
          Please report any issue within <strong>2 hours of delivery</strong> (and ideally before opening perishable or cooked items) if:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#3F4844]">
          <li>An item arrived damaged, leaking, broken, or unsealed.</li>
          <li>An item from your receipt was missing from the bag.</li>
          <li>A wrong product, size, or variety was delivered.</li>
          <li>A packaged or dairy item was expired or visibly spoiled.</li>
        </ul>
        <p>
          A quick photo shared with our support team helps us verify the issue and arrange a fast free replacement or refund.
        </p>
      </PolicySection>

      <PolicySection number="04" title="Items that cannot be returned">
        <p>
          For health and safety reasons, we cannot accept returns for change of mind on:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#3F4844]">
          <li>Freshly prepared restaurant food once delivered in good condition.</li>
          <li>Opened food packages, beverages, personal care, or hygiene items.</li>
          <li>Age-restricted or sealed items whose safety seal has been broken.</li>
        </ul>
      </PolicySection>

      <PolicySection number="05" title="Cash on Delivery adjustments & refunds">
        <p>
          For Cash on Delivery orders, if you inspect an item at the door and find it damaged or incorrect before paying, inform the rider immediately — that item will be deducted from your payable total on the spot.
        </p>
        <p>
          If an issue is reported after payment is completed, approved refunds are issued back in cash, eSewa/Khalti transfer, or order credit within <strong>1–3 business days</strong>.
        </p>
      </PolicySection>

      <PolicySection number="06" title="How to request help">
        <div className="rounded-xl border border-[#E5E7E4] bg-[#F6F6F3] p-5 text-[14px] space-y-1">
          <p className="font-semibold text-[#141816]">Gozi Customer Support — Hetauda</p>
          <p>Phone: {SITE_CONFIG.phonePrimary} / {SITE_CONFIG.phoneSecondary}</p>
          <p>Email: {SITE_CONFIG.email}</p>
          <p>Hours: {SITE_CONFIG.hours}</p>
        </div>
      </PolicySection>
    </PolicyLayout>
  );
}
