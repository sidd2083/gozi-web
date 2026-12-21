'use client';

import React, { useState } from 'react';
import {
  Clock,
  ShieldCheck,
  Store,
  Wallet,
  Bike,
  MapPin,
} from 'lucide-react';

const REASONS = [
  {
    id: 'speed',
    icon: Clock,
    tag: '15 Min Delivery',
    title: 'Ghar mai saman, 15 min ma.',
    desc: 'No traffic hassle, no walking back with heavy bags. Order groceries, snacks, cold drinks, or meals and get them right to your gate across Hetauda.',
    stat: '15–25 min',
    statLabel: 'Average doorstep arrival',
  },
  {
    id: 'shops',
    icon: Store,
    tag: 'Local Shops',
    title: 'Hetauda ko aafno partner network.',
    desc: 'We work directly with trusted kirana stores, snack shops, and local kitchens you already know — helping Hetauda businesses grow online.',
    stat: '33+',
    statLabel: 'Real categories inside the app',
  },
  {
    id: 'multi',
    icon: Bike,
    tag: 'Single Rider',
    title: 'Multiple shops, one delivery.',
    desc: 'Need chips from one shop and essentials from another? One assigned Gozi rider picks up everything together using secure OTP checks.',
    stat: '1 rider',
    statLabel: 'Coordinated pickup & drop',
  },
  {
    id: 'cod',
    icon: Wallet,
    tag: 'Simple Payment',
    title: 'Cash on Delivery, clear Rs. pricing.',
    desc: 'Every price and fee is shown clearly in Nepalese Rupees before you confirm. Pay cash only when your order arrives safe at your door.',
    stat: 'NPR Rs.',
    statLabel: 'Zero hidden surprises',
  },
  {
    id: 'otp',
    icon: ShieldCheck,
    tag: 'Verified Safety',
    title: 'OTP-verified pickup & handover.',
    desc: 'Shop pickups are verified with a secure one-time code so the right items reach you — and you can inspect perishables right at arrival.',
    stat: '100%',
    statLabel: 'Tracked order status',
  },
  {
    id: 'pin',
    icon: MapPin,
    tag: 'Pinpoint Drops',
    title: 'Exact Hetauda doorstep pinning.',
    desc: 'Drop your pin on School Road, Huprachaur, Chowk, or any nearby ward — our riders navigate straight to your gate without confusing calls.',
    stat: '6 AM–1 AM',
    statLabel: 'Open daily in Hetauda',
  },
];

export const WhyGoziSection: React.FC = () => {
  const [activeId, setActiveId] = useState(REASONS[0].id);
  const current = REASONS.find((r) => r.id === activeId) || REASONS[0];
  const ActiveIcon = current.icon;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
      {/* Left: Interactive Selector List */}
      <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        {REASONS.map((r) => {
          const Icon = r.icon;
          const active = r.id === activeId;
          return (
            <button
              key={r.id}
              type="button"
              onClick={() => setActiveId(r.id)}
              onMouseEnter={() => setActiveId(r.id)}
              className={`text-left rounded-2xl p-5 border transition-all duration-200 ${
                active
                  ? 'bg-[#0F172A] border-[#0F172A] text-white shadow-[0_18px_36px_-18px_rgba(15,23,42,0.45)] -translate-y-0.5'
                  : 'bg-white border-[#E2E8E6] text-[#0F172A] hover:border-[#27A98C]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    active ? 'bg-[#27A98C] text-white' : 'bg-[#EDF6F3] text-[#157A64]'
                  }`}
                >
                  <Icon size={19} strokeWidth={2.2} />
                </div>
                <span
                  className={`text-[11px] font-extrabold uppercase tracking-[0.06em] ${
                    active ? 'text-[#7FE3CA]' : 'text-[#64748B]'
                  }`}
                >
                  {r.tag}
                </span>
              </div>
              <h3 className="mt-4 text-[16px] font-extrabold tracking-[-0.015em] leading-snug">
                {r.title}
              </h3>
              <p
                className={`mt-1.5 text-[13px] leading-relaxed line-clamp-2 ${
                  active ? 'text-[#CBD5E1]' : 'text-[#545E59]'
                }`}
              >
                {r.desc}
              </p>
            </button>
          );
        })}
      </div>

      {/* Right: Highlighted Live Detail Panel */}
      <div className="lg:col-span-5 rounded-3xl bg-[#27A98C] text-white p-8 sm:p-10 flex flex-col justify-between gap-8 relative overflow-hidden">
        {/* Clean geometric accent circle */}
        <div className="absolute -right-16 -top-16 w-52 h-52 rounded-full bg-white/10 pointer-events-none" />
        <div className="absolute -left-10 -bottom-16 w-40 h-40 rounded-full bg-[#F26A1B]/25 pointer-events-none" />

        <div className="relative z-10 space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-white text-[#157A64] flex items-center justify-center shadow-md">
            <ActiveIcon size={28} strokeWidth={2.3} />
          </div>
          <p className="text-[12px] font-black uppercase tracking-[0.1em] text-[#D7F7EE]">
            Why Choose Gozi &middot; {current.tag}
          </p>
          <h3 className="text-[28px] sm:text-[34px] font-black tracking-[-0.03em] leading-[1.08]">
            {current.title}
          </h3>
          <p className="text-[15.5px] leading-[1.68] text-white/90">
            {current.desc}
          </p>
        </div>

        <div className="relative z-10 pt-6 border-t border-white/25 flex items-end justify-between">
          <div>
            <p className="text-[36px] sm:text-[42px] font-black tracking-[-0.03em] leading-none tabular-nums">
              {current.stat}
            </p>
            <p className="mt-1.5 text-[13px] font-semibold text-white/85">
              {current.statLabel}
            </p>
          </div>
          <span className="px-3 py-1 rounded-full bg-white/15 text-[11px] font-extrabold">
            Hetauda, Nepal
          </span>
        </div>
      </div>
    </div>
  );
};
