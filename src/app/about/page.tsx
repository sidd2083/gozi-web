import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight } from 'lucide-react';
import { PublicHeader } from '@/components/PublicHeader';
import { PublicFooter } from '@/components/PublicFooter';
import { GoziRiderSvg } from '@/components/GoziRiderIllustration';
import { SITE_CONFIG, UPCOMING_CITIES } from '@/lib/siteConfig';
import catalogData from '@/data/realCatalog.json';

export const metadata = {
  title: 'About Gozi | Quick Commerce & Food Delivery in Hetauda',
  description:
    'Gozi is a quick-commerce and food delivery app currently operating in Hetauda, Nepal, built to expand across more cities.',
};

const PRINCIPLES = [
  {
    index: '01',
    title: 'Built with Hetauda’s own shops',
    body: 'Instead of replacing neighborhood businesses, we connect trusted stores and kitchens in Hetauda to customers through one fast, simple app.',
  },
  {
    index: '02',
    title: 'One rider, verified handover',
    body: 'Even when an order spans multiple shops, a single assigned rider collects each package using pickup OTP verification and delivers everything together.',
  },
  {
    index: '03',
    title: 'Clear Rs. pricing & fair support',
    body: 'Prices and delivery charges are shown clearly in Nepalese Rupees before checkout, backed by Cash on Delivery and straightforward return rules.',
  },
];

export default function AboutPage() {
  const sampleCats = catalogData.categories.filter((c) => c.imageUrl).slice(0, 6);

  return (
    <div className="min-h-screen bg-white text-[#0F172A] flex flex-col">
      <PublicHeader />

      <main className="flex-1">
        <section className="border-b border-[#E2E8E6] bg-gradient-to-b from-[#EFF9F6] to-white">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <div className="inline-flex items-center gap-2 rounded-full bg-white border border-[#D4E6E0] px-3.5 py-1 text-[12px] font-extrabold text-[#157A64]">
                <Image src="/images/nepal-flag.png" alt="Nepal" width={12} height={14} className="object-contain" />
                About Gozi &middot; Hetauda
              </div>
              <h1 className="text-[38px] sm:text-[52px] font-black tracking-[-0.035em] leading-[1.05]">
                Hetauda ko aafno quick-commerce &amp; food delivery app.
              </h1>
              <p className="text-[17px] leading-[1.68] text-[#475569]">
                Gozi is a quick-commerce and food delivery app currently operating in{' '}
                <strong className="text-[#0F172A]">Hetauda, Nepal</strong>. We help customers order
                groceries, snacks, daily essentials, and fresh meals without leaving home or visiting multiple shops.
              </p>
              <p className="text-[16px] leading-[1.68] text-[#475569]">
                We are starting in Hetauda to make speed, quality, and partner support genuinely dependable — before expanding into many more cities across Nepal.
              </p>
            </div>

            <div className="lg:col-span-6 rounded-3xl bg-white border border-[#E2E8E6] p-6 sm:p-8 space-y-6 shadow-sm">
              <div className="flex justify-center">
                <GoziRiderSvg className="w-[260px] sm:w-[300px] h-auto" animated={false} />
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 pt-4 border-t border-[#E2E8E6]">
                {sampleCats.map((cat) => (
                  <div key={cat.id} className="relative aspect-square rounded-xl overflow-hidden bg-[#F5F9F8]">
                    <Image src={cat.imageUrl} alt={cat.name} fill sizes="80px" className="object-cover" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="bg-[#F5F9F8] border-b border-[#E2E8E6]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 space-y-12">
            <div className="max-w-2xl space-y-3">
              <p className="text-[12px] font-extrabold uppercase tracking-[0.09em] text-[#27A98C]">
                How we work
              </p>
              <h2 className="text-[30px] sm:text-[38px] font-black tracking-[-0.03em] leading-[1.1]">
                Built around real local shops and riders.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-6 border-t border-[#DCE4E1]">
              {PRINCIPLES.map((item) => (
                <div key={item.index} className="space-y-2.5">
                  <span className="text-[13px] font-black text-[#F26A1B] tabular-nums">{item.index}</span>
                  <h3 className="text-[20px] font-extrabold tracking-[-0.02em]">{item.title}</h3>
                  <p className="text-[15px] leading-[1.65] text-[#475569]">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="border-b border-[#E2E8E6]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 grid grid-cols-1 lg:grid-cols-12 gap-12">
            <div className="lg:col-span-5 space-y-4">
              <p className="text-[12px] font-extrabold uppercase tracking-[0.09em] text-[#27A98C]">
                Cities
              </p>
              <h2 className="text-[30px] sm:text-[36px] font-black tracking-[-0.03em] leading-[1.1]">
                Live in Hetauda. Yet to expand across Nepal.
              </h2>
              <p className="text-[15px] leading-[1.65] text-[#475569]">
                Right now all deliveries operate inside Hetauda, with additional cities planned next.
              </p>
            </div>

            <div className="lg:col-span-7 divide-y divide-[#E2E8E6] border-y border-[#E2E8E6]">
              {UPCOMING_CITIES.map((city) => (
                <div key={city.name} className="py-5 flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-[17px] font-extrabold">{city.name}</h3>
                    <p className="text-[14px] text-[#545E59]">{city.note}</p>
                  </div>
                  <span
                    className={`shrink-0 text-[12px] font-extrabold px-3.5 py-1 rounded-full ${
                      city.status === 'Live now'
                        ? 'bg-[#27A98C] text-white'
                        : 'bg-[#F1F5F9] text-[#475569]'
                    }`}
                  >
                    {city.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-white">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 grid grid-cols-1 md:grid-cols-12 gap-10 items-start">
            <div className="md:col-span-6 space-y-4">
              <h2 className="text-[28px] font-black tracking-[-0.025em]">Hetauda Office &amp; Contact</h2>
              <div className="space-y-2 text-[15px] text-[#475569]">
                <p><strong className="text-[#0F172A]">Address:</strong> {SITE_CONFIG.address}</p>
                <p><strong className="text-[#0F172A]">Hours:</strong> {SITE_CONFIG.hours}</p>
                <p><strong className="text-[#0F172A]">Phone:</strong> {SITE_CONFIG.phonePrimary} / {SITE_CONFIG.phoneSecondary}</p>
                <p><strong className="text-[#0F172A]">Email:</strong> {SITE_CONFIG.email}</p>
              </div>
            </div>

            <div className="md:col-span-6 flex flex-col sm:flex-row gap-3.5 md:justify-end">
              <Link
                href="/partner"
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-[#0F172A] hover:bg-[#157A64] text-white text-[14px] font-extrabold transition-colors"
              >
                Register Shop
                <ArrowRight size={15} />
              </Link>
              <Link
                href="/rider"
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-[#27A98C] hover:bg-[#157A64] text-white text-[14px] font-extrabold transition-colors"
              >
                Become a Rider
              </Link>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
