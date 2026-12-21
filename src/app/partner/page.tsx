import React from 'react';
import Image from 'next/image';
import { PublicHeader } from '@/components/PublicHeader';
import { PublicFooter } from '@/components/PublicFooter';
import { ShopRegistrationForm } from '@/components/RegistrationForms';

export const metadata = {
  title: 'Register Your Shop | Gozi Partner Program',
  description:
    'List your grocery store, kirana, bakery, or restaurant on Gozi and reach more customers across Hetauda, Nepal.',
};

const BENEFITS = [
  {
    title: 'Reach more customers without hiring riders',
    body: 'Keep focusing on your store. When an order comes in, confirm it in the Gozi Partner App and our riders handle the delivery.',
  },
  {
    title: 'Simple two-step order flow',
    body: 'Accept incoming orders with instant alerts, pack the listed items, and verify pickup using a one-time code.',
  },
  {
    title: 'Clear daily sales & settlements',
    body: 'Track completed orders, platform commission, and net payout amounts transparently for every single day.',
  },
];

export default function PartnerPage() {
  return (
    <div className="min-h-screen bg-white text-[#141816] flex flex-col">
      <PublicHeader />

      <main className="flex-1">
        <section className="border-b border-[#E5E7E4] bg-[#F6F6F3]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-5">
              <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#1D7F6B]">
                Partner Shops &amp; Restaurants
              </p>
              <h1 className="text-[36px] sm:text-[50px] font-extrabold tracking-[-0.03em] leading-[1.06]">
                Sell your products across Hetauda with Gozi.
              </h1>
              <p className="text-[17px] leading-[1.66] text-[#545E59]">
                Whether you run a grocery store, bakery, stationery shop, electronics store, or
                restaurant in Hetauda, Gozi helps bring new daily orders straight to your counter.
              </p>
            </div>
            <div className="lg:col-span-6">
              <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-white ring-1 ring-black/5">
                <Image
                  src="/images/partner-shop.jpg"
                  alt="Local partner shop owner"
                  fill
                  sizes="(max-width: 1024px) 100vw, 50vw"
                  className="object-cover"
                  priority
                />
              </div>
            </div>
          </div>
        </section>

        <section className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-14 items-start">
          <div className="lg:col-span-5 space-y-8">
            <div className="space-y-2">
              <h2 className="text-[26px] font-extrabold tracking-[-0.025em]">
                Why shops partner with us
              </h2>
              <p className="text-[15px] text-[#545E59]">
                Onboarding is free to apply. Our team visits your shop, helps verify pricing and stock, and sets up your Partner App login.
              </p>
            </div>

            <div className="divide-y divide-[#E5E7E4] border-y border-[#E5E7E4]">
              {BENEFITS.map((b, i) => (
                <div key={b.title} className="py-5 space-y-1.5">
                  <span className="text-[12px] font-semibold text-[#1D7F6B] tabular-nums">
                    0{i + 1}
                  </span>
                  <h3 className="text-[17px] font-bold text-[#141816]">{b.title}</h3>
                  <p className="text-[14px] leading-relaxed text-[#545E59]">{b.body}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7">
            <ShopRegistrationForm />
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
