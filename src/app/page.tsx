import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight, Download } from 'lucide-react';
import { PublicHeader } from '@/components/PublicHeader';
import { PublicFooter } from '@/components/PublicFooter';
import { SITE_CONFIG, UPCOMING_CITIES } from '@/lib/siteConfig';

const STEPS = [
  {
    num: '01',
    title: 'Pick what you need in the app',
    desc: 'Browse groceries, snacks, daily essentials, or food from local Hetauda shops, add to cart, and drop your exact delivery pin.',
  },
  {
    num: '02',
    title: 'Shops confirm and pack',
    desc: 'Your order is reviewed and routed to nearby open partner shops who confirm availability and pack your items.',
  },
  {
    num: '03',
    title: 'One rider brings it to your door',
    desc: 'A Gozi rider picks up everything using secure verification and delivers straight to you. Pay easily with Cash on Delivery.',
  },
];

const CATEGORIES = [
  'Groceries & Kitchen',
  'Vegetables & Fruits',
  'Chips, Snacks & Noodles',
  'Dairy, Bread & Eggs',
  'Cold Drinks & Beverages',
  'Chocolates & Ice Cream',
  'Personal Care & Cleaning',
  'Stationery & Accessories',
  'Food & Local Restaurants',
];

export default function HomePage() {
  return (
    <div className="min-h-screen bg-white text-[#141816] flex flex-col">
      <PublicHeader />

      <main className="flex-1">
        {/* HERO — Calm, high-contrast, editorial split */}
        <section className="border-b border-[#E5E7E4]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-12 pb-16 sm:pt-20 sm:pb-24 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
            <div className="lg:col-span-6 space-y-7">
              <div className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#1D7F6B]">
                <span className="w-2 h-2 rounded-full bg-[#E8611A]" />
                <span>Now delivering in {SITE_CONFIG.currentCity}, Nepal</span>
              </div>

              <h1 className="text-[42px] sm:text-[56px] lg:text-[60px] font-extrabold tracking-[-0.035em] leading-[1.04] text-[#141816]">
                Groceries and food, delivered fast to your door.
              </h1>

              <p className="text-[17px] sm:text-[18px] leading-[1.62] text-[#545E59] max-w-xl">
                Gozi is a quick-commerce and food delivery app currently operating in Hetauda —
                connecting you to local shops and restaurants with more cities coming soon.
              </p>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5 pt-1">
                <a
                  href={SITE_CONFIG.androidApkUrl}
                  className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-full bg-[#141816] hover:bg-[#1D7F6B] text-white text-[15px] font-semibold transition-colors"
                >
                  <Download size={17} />
                  Download Android App
                </a>
                <Link
                  href="/partner"
                  className="inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-full border border-[#D3DBD7] hover:border-[#141816] text-[#141816] text-[15px] font-semibold transition-colors"
                >
                  Register your shop
                  <ArrowRight size={16} />
                </Link>
              </div>

              <div className="pt-5 border-t border-[#E5E7E4] flex flex-wrap gap-x-8 gap-y-2 text-[13px] font-medium text-[#545E59] tabular-nums">
                <span>Typical delivery: <strong className="text-[#141816] font-semibold">{SITE_CONFIG.deliveryWindow}</strong></span>
                <span>Hours: <strong className="text-[#141816] font-semibold">6 AM – 1 AM</strong></span>
                <span>Payment: <strong className="text-[#141816] font-semibold">Cash on Delivery</strong></span>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-[#F6F6F3] ring-1 ring-black/5">
                <Image
                  src="/images/hero-groceries.jpg"
                  alt="Fresh groceries packed in a brown paper bag ready for delivery in Hetauda"
                  fill
                  sizes="(max-width: 1024px) 100vw, 50vw"
                  className="object-cover"
                  priority
                />
              </div>
            </div>
          </div>
        </section>

        {/* SERVICES — Quick Commerce + Food Delivery */}
        <section id="services" className="bg-[#F6F6F3] border-b border-[#E5E7E4]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 sm:py-24 space-y-14">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-3">
                <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#1D7F6B]">
                  Our services
                </p>
                <h2 className="text-[32px] sm:text-[42px] font-extrabold tracking-[-0.03em] leading-[1.08]">
                  Two everyday services in one clean app.
                </h2>
              </div>
              <Link
                href="/about"
                className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#141816] hover:text-[#1D7F6B] transition-colors shrink-0"
              >
                Read more about Gozi
                <ArrowRight size={15} />
              </Link>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
              {/* Quick Commerce — crisp editorial index card */}
              <article className="lg:col-span-6 bg-white rounded-2xl border border-[#E5E7E4] p-8 sm:p-10 flex flex-col justify-between gap-8">
                <div className="space-y-4">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#1D7F6B]">
                    01 &middot; Quick Commerce
                  </p>
                  <h3 className="text-[28px] sm:text-[32px] font-extrabold tracking-[-0.03em] leading-[1.1]">
                    Groceries &amp; daily essentials
                  </h3>
                  <p className="text-[15px] leading-[1.68] text-[#545E59]">
                    Everything from morning milk, fresh vegetables, rice, and cooking oil to
                    snacks, cold drinks, and personal care — picked from trusted partner shops in
                    Hetauda and delivered fast.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 pt-6 border-t border-[#E5E7E4] text-[14px] font-medium text-[#2F3733]">
                  {CATEGORIES.filter((c) => c !== 'Food & Local Restaurants').map((cat) => (
                    <span key={cat} className="inline-flex items-center gap-2.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#1D7F6B] shrink-0" />
                      {cat}
                    </span>
                  ))}
                </div>
              </article>

              {/* Food Delivery — editorial photo feature */}
              <article className="lg:col-span-6 bg-white rounded-2xl overflow-hidden border border-[#E5E7E4] flex flex-col">
                <div className="relative aspect-[16/10] w-full bg-[#ECEEEB]">
                  <Image
                    src="/images/service-food.jpg"
                    alt="Steamed momo, chowmein noodles, and chilled drink delivered from Hetauda restaurants"
                    fill
                    sizes="(max-width: 1024px) 100vw, 50vw"
                    className="object-cover"
                  />
                </div>
                <div className="p-8 sm:p-9 space-y-3 flex-1 flex flex-col justify-center">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#E8611A]">
                    02 &middot; Food Delivery
                  </p>
                  <h3 className="text-[26px] font-extrabold tracking-[-0.025em]">
                    Fresh meals from local kitchens
                  </h3>
                  <p className="text-[15px] leading-[1.66] text-[#545E59]">
                    Order momo, noodles, snacks, combos, and meals from participating Hetauda
                    restaurants — tracked clearly from pickup to your doorstep.
                  </p>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section className="border-b border-[#E5E7E4]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 sm:py-24 space-y-12">
            <div className="max-w-xl space-y-3">
              <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#1D7F6B]">
                How it works
              </p>
              <h2 className="text-[32px] sm:text-[40px] font-extrabold tracking-[-0.03em] leading-[1.08]">
                Simple from tap to doorstep.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-10 border-t border-[#E5E7E4] pt-10">
              {STEPS.map((step) => (
                <div key={step.num} className="space-y-3">
                  <span className="text-[13px] font-semibold text-[#1D7F6B] tabular-nums">
                    {step.num}
                  </span>
                  <h3 className="text-[20px] font-bold tracking-[-0.02em] text-[#141816]">
                    {step.title}
                  </h3>
                  <p className="text-[15px] leading-[1.65] text-[#545E59]">{step.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* PARTNER & RIDER — Clean editorial split */}
        <section className="bg-[#F6F6F3] border-b border-[#E5E7E4]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 sm:py-24 space-y-12">
            <div className="max-w-xl space-y-3">
              <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#1D7F6B]">
                Work with Gozi
              </p>
              <h2 className="text-[32px] sm:text-[40px] font-extrabold tracking-[-0.03em] leading-[1.08]">
                Grow your shop or deliver with us.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <div className="bg-white rounded-2xl border border-[#E5E7E4] overflow-hidden flex flex-col">
                <div className="relative aspect-[16/10] w-full bg-[#ECEEEB]">
                  <Image
                    src="/images/partner-shop.jpg"
                    alt="Register your shop on Gozi"
                    fill
                    sizes="(max-width: 768px) 100vw, 50vw"
                    className="object-cover"
                  />
                </div>
                <div className="p-7 sm:p-8 flex-1 flex flex-col justify-between gap-6">
                  <div className="space-y-2">
                    <h3 className="text-[24px] font-bold tracking-[-0.025em]">
                      Register your shop
                    </h3>
                    <p className="text-[15px] leading-[1.65] text-[#545E59]">
                      Bring your grocery store, bakery, or restaurant online in Hetauda. Receive
                      orders inside our Partner App while our riders handle delivery.
                    </p>
                  </div>
                  <Link
                    href="/partner"
                    className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#1D7F6B] hover:text-[#141816] transition-colors w-fit"
                  >
                    Open shop registration
                    <ArrowRight size={15} />
                  </Link>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-[#E5E7E4] overflow-hidden flex flex-col">
                <div className="relative aspect-[16/10] w-full bg-[#ECEEEB]">
                  <Image
                    src="/images/rider-delivery.jpg"
                    alt="Become a Gozi delivery rider"
                    fill
                    sizes="(max-width: 768px) 100vw, 50vw"
                    className="object-cover"
                  />
                </div>
                <div className="p-7 sm:p-8 flex-1 flex flex-col justify-between gap-6">
                  <div className="space-y-2">
                    <h3 className="text-[24px] font-bold tracking-[-0.025em]">
                      Register as a rider
                    </h3>
                    <p className="text-[15px] leading-[1.65] text-[#545E59]">
                      Work full-time with NPR 15,000 monthly base plus extra incentives, or pick
                      flexible part-time shifts and earn on every completed delivery.
                    </p>
                  </div>
                  <Link
                    href="/rider"
                    className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#1D7F6B] hover:text-[#141816] transition-colors w-fit"
                  >
                    Open rider application
                    <ArrowRight size={15} />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* WHERE WE OPERATE */}
        <section className="border-b border-[#E5E7E4]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12">
            <div className="lg:col-span-5 space-y-4">
              <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#1D7F6B]">
                Coverage
              </p>
              <h2 className="text-[32px] sm:text-[38px] font-extrabold tracking-[-0.03em] leading-[1.1]">
                Operating in Hetauda today. More cities ahead.
              </h2>
              <p className="text-[15px] leading-[1.66] text-[#545E59]">
                We are building carefully — focusing on fast, reliable service in Hetauda before
                opening operations across additional cities in Nepal.
              </p>
            </div>

            <div className="lg:col-span-7 divide-y divide-[#E5E7E4] border-y border-[#E5E7E4]">
              {UPCOMING_CITIES.map((city) => (
                <div key={city.name} className="py-5 flex items-center justify-between gap-4">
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

        {/* POLICIES INDEX */}
        <section className="bg-white border-b border-[#E5E7E4]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            {[
              {
                href: '/delivery-policy',
                title: 'Delivery Policy',
                desc: 'Zones, delivery times, fees, and OTP handover.',
              },
              {
                href: '/refund-policy',
                title: 'Return & Refund Policy',
                desc: 'Cancellations, damaged items, and COD adjustments.',
              },
              {
                href: '/privacy-policy',
                title: 'Privacy Policy',
                desc: 'How we protect customer, shop, and rider data.',
              },
              {
                href: '/terms',
                title: 'Terms & Conditions',
                desc: 'Pricing, payments, and service guidelines.',
              },
            ].map((p) => (
              <Link
                key={p.href}
                href={p.href}
                className="group space-y-1.5 border-t border-[#E5E7E4] pt-4 hover:border-[#1D7F6B] transition-colors"
              >
                <h3 className="text-[15px] font-bold text-[#141816] group-hover:text-[#1D7F6B] transition-colors inline-flex items-center gap-1.5">
                  {p.title}
                  <ArrowRight size={14} className="opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all" />
                </h3>
                <p className="text-[13.5px] leading-relaxed text-[#545E59]">{p.desc}</p>
              </Link>
            ))}
          </div>
        </section>

        {/* FINAL CTA — Solid deep forest charcoal, zero rainbow gradient */}
        <section className="bg-[#111A17] text-white">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 sm:py-24 flex flex-col lg:flex-row lg:items-end justify-between gap-10">
            <div className="max-w-2xl space-y-4">
              <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#7FC4B4]">
                Get the app
              </p>
              <h2 className="text-[34px] sm:text-[46px] font-extrabold tracking-[-0.03em] leading-[1.06]">
                Order in minutes. Delivered right to your gate.
              </h2>
              <p className="text-[16px] leading-relaxed text-[#A7B2AD]">
                Download Gozi for Android and start ordering groceries, snacks, essentials, and food across Hetauda.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3.5 shrink-0">
              <a
                href={SITE_CONFIG.androidApkUrl}
                className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-full bg-white hover:bg-[#EDF6F3] text-[#141816] text-[15px] font-semibold transition-colors"
              >
                <Download size={17} />
                Download APK
              </a>
              <Link
                href="/about"
                className="inline-flex items-center justify-center px-7 py-3.5 rounded-full border border-white/25 hover:border-white text-white text-[15px] font-semibold transition-colors"
              >
                About Gozi
              </Link>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
