import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight } from 'lucide-react';
import { PublicHeader } from '@/components/PublicHeader';
import { PublicFooter } from '@/components/PublicFooter';
import { SITE_CONFIG, UPCOMING_CITIES } from '@/lib/siteConfig';

export const metadata = {
  title: 'About Gozi | Quick Commerce & Food Delivery in Hetauda',
  description:
    'Gozi is a quick-commerce and food delivery app currently operating in Hetauda, Nepal, built to expand across more cities.',
};

const PRINCIPLES = [
  {
    index: '01',
    title: 'Built with existing local shops',
    body: 'Instead of replacing neighborhood businesses, we connect trusted stores and restaurants in Hetauda to customers through one simple app.',
  },
  {
    index: '02',
    title: 'One rider, verified handover',
    body: 'Even when an order spans multiple shops, a single assigned rider collects each package using pickup verification and delivers everything together.',
  },
  {
    index: '03',
    title: 'Honest pricing & fast support',
    body: 'Prices and delivery charges are shown clearly in Nepalese Rupees before checkout, backed by straightforward Cash on Delivery and return rules.',
  },
];

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-white text-[#141816] flex flex-col">
      <PublicHeader />

      <main className="flex-1">
        {/* Intro */}
        <section className="border-b border-[#E5E7E4]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#1D7F6B]">
                About Gozi
              </p>
              <h1 className="text-[38px] sm:text-[52px] font-extrabold tracking-[-0.03em] leading-[1.06] text-[#141816]">
                Everyday shopping and food, made simpler in Hetauda.
              </h1>
              <p className="text-[17px] leading-[1.68] text-[#545E59]">
                Gozi is a quick-commerce and food delivery app currently operating in{' '}
                <strong className="text-[#141816] font-semibold">Hetauda, Nepal</strong>. We help
                customers order groceries, snacks, daily essentials, and fresh meals from local
                shops and restaurants without visiting multiple places.
              </p>
              <p className="text-[16px] leading-[1.68] text-[#545E59]">
                Starting in Hetauda allows us to get delivery times, product quality, and partner
                support right first — before expanding into more cities across Nepal.
              </p>
            </div>

            <div className="lg:col-span-6">
              <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-[#F6F6F3] ring-1 ring-black/5">
                <Image
                  src="/images/partner-shop.jpg"
                  alt="Partner shop owner in Hetauda"
                  fill
                  sizes="(max-width: 1024px) 100vw, 50vw"
                  className="object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Principles */}
        <section className="bg-[#F6F6F3] border-b border-[#E5E7E4]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 space-y-12">
            <div className="max-w-2xl space-y-3">
              <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#1D7F6B]">
                How we operate
              </p>
              <h2 className="text-[30px] sm:text-[38px] font-extrabold tracking-[-0.03em] leading-[1.12]">
                Reliable delivery starts with strong local operations.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-4 border-t border-[#D8DEDB]">
              {PRINCIPLES.map((item) => (
                <div key={item.index} className="space-y-3 pt-4">
                  <span className="text-[13px] font-semibold text-[#1D7F6B] tabular-nums">
                    {item.index}
                  </span>
                  <h3 className="text-[20px] font-bold tracking-[-0.02em] text-[#141816]">
                    {item.title}
                  </h3>
                  <p className="text-[15px] leading-[1.65] text-[#545E59]">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Expansion */}
        <section className="border-b border-[#E5E7E4]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 grid grid-cols-1 lg:grid-cols-12 gap-12">
            <div className="lg:col-span-5 space-y-4">
              <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#1D7F6B]">
                Cities
              </p>
              <h2 className="text-[30px] sm:text-[36px] font-extrabold tracking-[-0.03em] leading-[1.12]">
                Live in Hetauda. Growing city by city.
              </h2>
              <p className="text-[15px] leading-[1.65] text-[#545E59]">
                Right now all deliveries operate inside Hetauda. We plan to roll out to additional
                cities across Nepal once each new city has verified partner shops and riders ready.
              </p>
            </div>

            <div className="lg:col-span-7 divide-y divide-[#E5E7E4] border-y border-[#E5E7E4]">
              {UPCOMING_CITIES.map((city) => (
                <div
                  key={city.name}
                  className="py-5 flex items-center justify-between gap-4"
                >
                  <div>
                    <h3 className="text-[17px] font-bold text-[#141816]">{city.name}</h3>
                    <p className="text-[14px] text-[#545E59]">{city.note}</p>
                  </div>
                  <span
                    className={`shrink-0 text-[12px] font-semibold px-3 py-1 rounded-full ${
                      city.status === 'Live now'
                        ? 'bg-[#EDF6F3] text-[#1D7F6B]'
                        : 'bg-[#F3F4F3] text-[#545E59]'
                    }`}
                  >
                    {city.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Contact & Actions */}
        <section className="bg-white">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 grid grid-cols-1 md:grid-cols-12 gap-10 items-start">
            <div className="md:col-span-6 space-y-4">
              <h2 className="text-[28px] font-extrabold tracking-[-0.025em]">
                Hetauda Office &amp; Contact
              </h2>
              <div className="space-y-2 text-[15px] text-[#545E59]">
                <p><strong className="text-[#141816]">Address:</strong> {SITE_CONFIG.address}</p>
                <p><strong className="text-[#141816]">Hours:</strong> {SITE_CONFIG.hours}</p>
                <p><strong className="text-[#141816]">Phone:</strong> {SITE_CONFIG.phonePrimary} / {SITE_CONFIG.phoneSecondary}</p>
                <p><strong className="text-[#141816]">Email:</strong> {SITE_CONFIG.email}</p>
              </div>
            </div>

            <div className="md:col-span-6 flex flex-col sm:flex-row gap-4 md:justify-end">
              <Link
                href="/partner"
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-[#141816] hover:bg-[#1D7F6B] text-white text-[14px] font-semibold transition-colors"
              >
                Register your shop
                <ArrowRight size={15} />
              </Link>
              <Link
                href="/rider"
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full border border-[#D3DBD7] hover:border-[#141816] text-[#141816] text-[14px] font-semibold transition-colors"
              >
                Become a rider
              </Link>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
