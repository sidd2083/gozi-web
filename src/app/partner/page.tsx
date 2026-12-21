import React from 'react';
import Image from 'next/image';
import { PublicHeader } from '@/components/PublicHeader';
import { PublicFooter } from '@/components/PublicFooter';
import { ShopRegistrationForm } from '@/components/RegistrationForms';
import catalogData from '@/data/realCatalog.json';

export const metadata = {
  title: 'Register Your Shop | Gozi Partner Program',
  description:
    'List your grocery store, kirana, bakery, or restaurant on Gozi and reach more customers across Hetauda, Nepal.',
};

const BENEFITS = [
  {
    title: 'Reach more customers without hiring riders',
    body: 'Focus on your shop. When an order comes in, confirm it in the Gozi Partner App and our riders handle the delivery.',
  },
  {
    title: 'Simple two-step order flow',
    body: 'Accept incoming orders with instant alerts, pack the listed items, and verify rider pickup with a one-time code.',
  },
  {
    title: 'Clear daily sales & settlements',
    body: 'Track completed orders, commission, and net payout amounts transparently for every single day.',
  },
];

export default function PartnerPage() {
  const realCats = catalogData.categories.filter((c) => c.imageUrl).slice(0, 8);

  return (
    <div className="min-h-screen bg-white text-[#0F172A] flex flex-col">
      <PublicHeader />

      <main className="flex-1">
        <section className="border-b border-[#E2E8E6] bg-gradient-to-b from-[#EFF9F6] to-white">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-22 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-5">
              <p className="text-[12px] font-extrabold uppercase tracking-[0.09em] text-[#27A98C]">
                Partner Shops &amp; Restaurants
              </p>
              <h1 className="text-[36px] sm:text-[50px] font-black tracking-[-0.035em] leading-[1.05]">
                Bring your Hetauda shop online with Gozi.
              </h1>
              <p className="text-[17px] leading-[1.66] text-[#475569]">
                Whether you run a kirana, grocery store, bakery, stationery shop, electronics store, or
                restaurant, Gozi connects your products to local customers across Hetauda.
              </p>
            </div>
            <div className="lg:col-span-6 rounded-3xl bg-white border border-[#E2E8E6] p-5 shadow-sm">
              <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#64748B] mb-3">
                Categories already live on Gozi
              </p>
              <div className="grid grid-cols-4 gap-2.5">
                {realCats.map((cat) => (
                  <div key={cat.id} className="text-center space-y-1">
                    <div className="relative aspect-square rounded-xl overflow-hidden bg-[#F5F9F8]">
                      <Image src={cat.imageUrl} alt={cat.name} fill sizes="100px" className="object-cover" />
                    </div>
                    <p className="text-[10px] font-bold text-[#334155] line-clamp-1">{cat.name}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-14 items-start">
          <div className="lg:col-span-5 space-y-8">
            <div className="space-y-2">
              <h2 className="text-[26px] font-black tracking-[-0.025em]">Why shops partner with us</h2>
              <p className="text-[15px] text-[#545E59]">
                Onboarding is free to apply. Our team visits your shop, helps verify pricing and stock, and sets up your Partner App login.
              </p>
            </div>

            <div className="divide-y divide-[#E2E8E6] border-y border-[#E2E8E6]">
              {BENEFITS.map((b, i) => (
                <div key={b.title} className="py-5 space-y-1.5">
                  <span className="text-[12px] font-black text-[#F26A1B] tabular-nums">0{i + 1}</span>
                  <h3 className="text-[17px] font-extrabold text-[#0F172A]">{b.title}</h3>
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
