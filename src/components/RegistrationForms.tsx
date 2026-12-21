'use client';

import React, { useState } from 'react';
import { Check, Copy, Mail, MessageCircle } from 'lucide-react';
import { buildMailtoUrl, buildWhatsAppUrl } from '@/lib/siteConfig';

interface ApplicationSummary {
  refId: string;
  heading: string;
  subject: string;
  plainText: string;
}

function SuccessPanel({
  summary,
  onReset,
}: {
  summary: ApplicationSummary;
  onReset: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(summary.plainText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#D3E5DF] bg-[#F4F9F7] p-6 sm:p-8 space-y-5">
      <div className="space-y-1.5">
        <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#1D7F6B]">
          Application Ready &middot; Ref {summary.refId}
        </p>
        <h3 className="text-[22px] font-bold tracking-[-0.02em] text-[#141816]">
          {summary.heading}
        </h3>
        <p className="text-[14px] leading-relaxed text-[#545E59]">
          Send your details directly to our Hetauda onboarding team using WhatsApp or email below. Our team responds the same day.
        </p>
      </div>

      <pre className="whitespace-pre-wrap rounded-xl border border-[#E5E7E4] bg-white p-4 text-[13px] leading-relaxed text-[#141816] font-sans">
        {summary.plainText}
      </pre>

      <div className="flex flex-col sm:flex-row gap-3">
        <a
          href={buildWhatsAppUrl(summary.plainText)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-[#1D7F6B] hover:bg-[#166656] text-white text-[14px] font-semibold transition-colors"
        >
          <MessageCircle size={16} />
          Send on WhatsApp
        </a>
        <a
          href={buildMailtoUrl(summary.subject, summary.plainText)}
          className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-[#141816] hover:bg-[#2A322F] text-white text-[14px] font-semibold transition-colors"
        >
          <Mail size={16} />
          Send via Email
        </a>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full border border-[#D3DBD7] bg-white hover:bg-[#F6F6F3] text-[#141816] text-[14px] font-semibold transition-colors"
        >
          {copied ? <Check size={16} className="text-[#1D7F6B]" /> : <Copy size={16} />}
          {copied ? 'Copied' : 'Copy Details'}
        </button>
      </div>

      <button
        type="button"
        onClick={onReset}
        className="text-[13px] font-medium text-[#545E59] hover:text-[#141816] underline underline-offset-4"
      >
        Edit or submit another application
      </button>
    </div>
  );
}

const inputCls =
  'w-full rounded-xl border border-[#D8DEDB] bg-white px-4 py-3 text-[15px] text-[#141816] placeholder:text-[#7A8480] focus:outline-none focus:border-[#1D7F6B] focus:ring-2 focus:ring-[#1D7F6B]/15 transition';
const labelCls = 'block text-[13px] font-semibold text-[#141816] mb-1.5';

export const ShopRegistrationForm: React.FC = () => {
  const [shopName, setShopName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [area, setArea] = useState('');
  const [category, setCategory] = useState('Grocery & Daily Essentials');
  const [hours, setHours] = useState('7:00 AM – 9:00 PM');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<ApplicationSummary | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phone.replace(/\D/g, '');
    if (!shopName.trim() || !ownerName.trim() || !area.trim()) {
      setError('Please fill in shop name, owner name, and location in Hetauda.');
      return;
    }
    if (digits.length < 9) {
      setError('Please enter a valid Nepal phone number.');
      return;
    }
    setError('');
    const refId = `GZS-${Date.now().toString().slice(-6)}`;
    const plainText = [
      `Gozi Partner Shop Registration (${refId})`,
      `Shop Name: ${shopName.trim()}`,
      `Owner Name: ${ownerName.trim()}`,
      `Phone: ${phone.trim()}`,
      `Area / Ward: ${area.trim()}, Hetauda`,
      `Category: ${category}`,
      `Operating Hours: ${hours.trim() || 'Not specified'}`,
      notes.trim() ? `Notes: ${notes.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    setSummary({
      refId,
      heading: `${shopName.trim()} is ready to submit`,
      subject: `Partner Shop Registration — ${shopName.trim()} (${refId})`,
      plainText,
    });
  };

  if (summary) {
    return <SuccessPanel summary={summary} onReset={() => setSummary(null)} />;
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-2xl border border-[#E5E7E4] bg-white p-6 sm:p-8 space-y-5">
      <div className="space-y-1">
        <h3 className="text-[20px] font-bold tracking-[-0.02em] text-[#141816]">
          Shop registration form
        </h3>
        <p className="text-[14px] text-[#545E59]">
          Share a few details about your store or restaurant in Hetauda.
        </p>
      </div>

      {error && (
        <p className="rounded-xl bg-[#FDF2EC] border border-[#F3D1BE] px-4 py-3 text-[13px] font-medium text-[#A63F0A]">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="shop-name" className={labelCls}>Shop or restaurant name</label>
          <input
            id="shop-name"
            type="text"
            value={shopName}
            onChange={(e) => setShopName(e.target.value)}
            placeholder="e.g. Kamal Kirana Store"
            className={inputCls}
            required
          />
        </div>
        <div>
          <label htmlFor="owner-name" className={labelCls}>Owner full name</label>
          <input
            id="owner-name"
            type="text"
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
            placeholder="e.g. Kamal Sharma"
            className={inputCls}
            required
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="shop-phone" className={labelCls}>Phone number</label>
          <input
            id="shop-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="98XXXXXXXX"
            className={inputCls}
            required
          />
        </div>
        <div>
          <label htmlFor="shop-area" className={labelCls}>Area / ward in Hetauda</label>
          <input
            id="shop-area"
            type="text"
            value={area}
            onChange={(e) => setArea(e.target.value)}
            placeholder="e.g. School Road, Ward 4"
            className={inputCls}
            required
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="shop-category" className={labelCls}>Business category</label>
          <select
            id="shop-category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className={inputCls}
          >
            <option>Grocery &amp; Daily Essentials</option>
            <option>Food &amp; Restaurant</option>
            <option>Bakery &amp; Dairy</option>
            <option>Snacks &amp; Beverages</option>
            <option>Personal Care &amp; Home</option>
            <option>Stationery &amp; Electronics</option>
            <option>Other Retail</option>
          </select>
        </div>
        <div>
          <label htmlFor="shop-hours" className={labelCls}>Typical opening hours</label>
          <input
            id="shop-hours"
            type="text"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            placeholder="e.g. 7:00 AM – 9:00 PM"
            className={inputCls}
          />
        </div>
      </div>

      <div>
        <label htmlFor="shop-notes" className={labelCls}>Anything else we should know (optional)</label>
        <textarea
          id="shop-notes"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Approximate number of items, landmarks, or preferred call time"
          className={inputCls}
        />
      </div>

      <button
        type="submit"
        className="w-full py-3.5 rounded-full bg-[#141816] hover:bg-[#1D7F6B] text-white text-[15px] font-semibold transition-colors"
      >
        Continue to submit shop application
      </button>
    </form>
  );
};

export const RiderRegistrationForm: React.FC = () => {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [area, setArea] = useState('');
  const [riderType, setRiderType] = useState<'Full-Time' | 'Part-Time'>('Full-Time');
  const [vehicle, setVehicle] = useState('Scooter / Motorbike');
  const [hasLicense, setHasLicense] = useState('Yes');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<ApplicationSummary | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phone.replace(/\D/g, '');
    if (!fullName.trim() || !area.trim()) {
      setError('Please enter your full name and neighborhood in Hetauda.');
      return;
    }
    if (digits.length < 9) {
      setError('Please enter a valid Nepal phone number.');
      return;
    }
    setError('');
    const refId = `GZR-${Date.now().toString().slice(-6)}`;
    const plainText = [
      `Gozi Delivery Rider Application (${refId})`,
      `Full Name: ${fullName.trim()}`,
      `Phone: ${phone.trim()}`,
      `Area / Ward: ${area.trim()}, Hetauda`,
      `Role Preference: ${riderType}`,
      `Vehicle: ${vehicle}`,
      `Valid License: ${vehicle === 'Bicycle' ? 'Not required' : hasLicense}`,
      notes.trim() ? `Notes: ${notes.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    setSummary({
      refId,
      heading: `Thanks, ${fullName.trim().split(' ')[0]} — ready to send`,
      subject: `Delivery Rider Application — ${fullName.trim()} (${refId})`,
      plainText,
    });
  };

  if (summary) {
    return <SuccessPanel summary={summary} onReset={() => setSummary(null)} />;
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-2xl border border-[#E5E7E4] bg-white p-6 sm:p-8 space-y-5">
      <div className="space-y-1">
        <h3 className="text-[20px] font-bold tracking-[-0.02em] text-[#141816]">
          Rider application form
        </h3>
        <p className="text-[14px] text-[#545E59]">
          Apply to deliver orders in Hetauda as a full-time or part-time rider.
        </p>
      </div>

      {error && (
        <p className="rounded-xl bg-[#FDF2EC] border border-[#F3D1BE] px-4 py-3 text-[13px] font-medium text-[#A63F0A]">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="rider-name" className={labelCls}>Full name</label>
          <input
            id="rider-name"
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="e.g. Suresh Thapa"
            className={inputCls}
            required
          />
        </div>
        <div>
          <label htmlFor="rider-phone" className={labelCls}>Phone number</label>
          <input
            id="rider-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="98XXXXXXXX"
            className={inputCls}
            required
          />
        </div>
      </div>

      <div>
        <label htmlFor="rider-area" className={labelCls}>Current neighborhood in Hetauda</label>
        <input
          id="rider-area"
          type="text"
          value={area}
          onChange={(e) => setArea(e.target.value)}
          placeholder="e.g. Huprachaur, Ward 4"
          className={inputCls}
          required
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label htmlFor="rider-type" className={labelCls}>Work type</label>
          <select
            id="rider-type"
            value={riderType}
            onChange={(e) => setRiderType(e.target.value as 'Full-Time' | 'Part-Time')}
            className={inputCls}
          >
            <option value="Full-Time">Full-Time</option>
            <option value="Part-Time">Part-Time</option>
          </select>
        </div>
        <div>
          <label htmlFor="rider-vehicle" className={labelCls}>Vehicle</label>
          <select
            id="rider-vehicle"
            value={vehicle}
            onChange={(e) => setVehicle(e.target.value)}
            className={inputCls}
          >
            <option>Scooter / Motorbike</option>
            <option>Electric Scooter</option>
            <option>Bicycle</option>
          </select>
        </div>
        <div>
          <label htmlFor="rider-license" className={labelCls}>Valid license?</label>
          <select
            id="rider-license"
            value={hasLicense}
            onChange={(e) => setHasLicense(e.target.value)}
            disabled={vehicle === 'Bicycle'}
            className={`${inputCls} disabled:opacity-60`}
          >
            <option>Yes</option>
            <option>In process</option>
            <option>No</option>
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="rider-notes" className={labelCls}>Preferred shift or notes (optional)</label>
        <textarea
          id="rider-notes"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. Available mornings & evenings, familiar with Hetauda Bazaar and Ward 1–11"
          className={inputCls}
        />
      </div>

      <button
        type="submit"
        className="w-full py-3.5 rounded-full bg-[#1D7F6B] hover:bg-[#166656] text-white text-[15px] font-semibold transition-colors"
      >
        Continue to submit rider application
      </button>
    </form>
  );
};
