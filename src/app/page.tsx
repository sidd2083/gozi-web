import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight, Download, Store, Bike } from 'lucide-react';
import { PublicHeader } from '@/components/PublicHeader';
import { PublicFooter } from '@/components/PublicFooter';
import { GoziPhoneShowcase } from '@/components/GoziPhoneShowcase';
import { MovingRiderBanner, GoziRiderSvg } from '@/components/GoziRiderIllustration';
import { CategoryShowcase } from '@/components/CategoryShowcase';
import { WhyGoziSection } from '@/components/WhyGoziSection';
import { Reveal, ScrollRouteBar } from '@/components/MotionHelpers';
import { SITE_CONFIG, UPCOMING_CITIES } from '@/lib/siteConfig';
import catalogData from '@/data/realCatalog.json';

const ALL_CATEGORIES = catalogData.categories.filter((c) => c.imageUrl);
const MARQUEE_ROW_A = ALL_CATEGORIES.slice(0, 16);
const MARQUEE_ROW_B = ALL_CATEGORIES.slice(16);

export default function HomePage() {
  return (
    <div className="min-h-screen bg-white text-[#0F172A] flex flex-col">
      <ScrollRouteBar />
      <PublicHeader />

      <main className="flex-1">
        {/* 1. HERO — Real interactive Gozi Consumer App phone + bold Nepali identity */}
        <section className="relative overflow-hidden border-b border-[#E2E8E6] bg-gradient-to-b from-[#EFF9F6] via-[#F9FDFB] to-white">
          <div className="gozi-dot-grid absolute inset-0 opacity-60 pointer-events-none" />

          <div className="relative max-w-6xl mx-auto px-5 sm:px-8 pt-10 pb-16 sm:pt-14 sm:pb-20 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
            {/* Left Copy */}
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 rounded-full bg-white border border-[#D4E6E0] px-3.5 py-1.5 shadow-sm">
                <Image
                  src="/images/nepal-flag.png"
                  alt="Nepal flag"
                  width={13}
                  height={16}
                  className="object-contain"
                />
                <span className="text-[12px] font-extrabold text-[#157A64]">
                  Hetauda ko aafno delivery app
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#F26A1B]" />
                <span className="text-[12px] font-bold text-[#475569]">Live now</span>
              </div>

              <h1 className="text-[44px] sm:text-[58px] lg:text-[66px] font-black tracking-[-0.04em] leading-[1.01] text-[#0F172A]">
                Ghar mai saman,
                <br />
                <span className="text-[#27A98C]">15 min ma.</span>
              </h1>

              <p className="text-[17px] sm:text-[19px] leading-[1.6] text-[#475569] max-w-xl font-medium">
                <strong className="text-[#0F172A] font-extrabold">Gozi</strong> is a quick-commerce
                and food delivery app currently operating in{' '}
                <strong className="text-[#0F172A] font-extrabold">Hetauda, Nepal</strong> — bringing
                groceries, snacks, cold drinks, essentials, and local meals right to your gate. More
                cities coming soon.
              </p>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5 pt-2">
                <a
                  href={SITE_CONFIG.androidApkUrl}
                  className="inline-flex items-center justify-center gap-2.5 px-7 py-4 rounded-full bg-[#0F172A] hover:bg-[#157A64] text-white text-[15px] font-extrabold shadow-[0_14px_30px_-14px_rgba(15,23,42,0.5)] transition-all hover:-translate-y-0.5"
                >
                  <Download size={18} />
                  Download Android App
                </a>
                <Link
                  href="#categories"
                  className="inline-flex items-center justify-center gap-2 px-7 py-4 rounded-full bg-white border border-[#CBD5E1] hover:border-[#27A98C] text-[#0F172A] text-[15px] font-bold transition-all"
                >
                  Explore {catalogData.stats.categoryCount} categories
                  <ArrowRight size={16} />
                </Link>
              </div>

              {/* Clean Live Real Stats */}
              <div className="pt-6 border-t border-[#DCE6E2] grid grid-cols-3 gap-4 max-w-lg">
                <div>
                  <p className="text-[24px] sm:text-[28px] font-black tracking-[-0.03em] text-[#0F172A] tabular-nums">
                    15 min
                  </p>
                  <p className="text-[12px] font-semibold text-[#64748B]">Fast delivery goal</p>
                </div>
                <div>
                  <p className="text-[24px] sm:text-[28px] font-black tracking-[-0.03em] text-[#0F172A] tabular-nums">
                    {catalogData.stats.categoryCount}+
                  </p>
                  <p className="text-[12px] font-semibold text-[#64748B]">Real categories</p>
                </div>
                <div>
                  <p className="text-[24px] sm:text-[28px] font-black tracking-[-0.03em] text-[#0F172A] tabular-nums">
                    COD
                  </p>
                  <p className="text-[12px] font-semibold text-[#64748B]">Pay in Rs. at door</p>
                </div>
              </div>
            </div>

            {/* Right: Live Interactive Replica of Real Consumer App Home Screen */}
            <div className="lg:col-span-5 relative flex justify-center">
              <div className="gozi-float-slow">
                <GoziPhoneShowcase />
              </div>
            </div>
          </div>
        </section>

        {/* 2. MOVING REAL CATEGORY MARQUEE (Pauses on hover) */}
        <section className="py-10 bg-white overflow-hidden gozi-marquee-wrap">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 mb-6 flex items-center justify-between gap-4">
            <p className="text-[12px] font-extrabold uppercase tracking-[0.09em] text-[#157A64]">
              Real photos from our Gozi app
            </p>
            <p className="text-[12px] font-semibold text-[#64748B]">
              Hover to pause &middot; {catalogData.stats.productCount}+ live items
            </p>
          </div>

          <div className="space-y-4">
            {/* Row A scrolling left */}
            <div className="overflow-hidden">
              <div className="gozi-marquee-left gap-3.5 pr-3.5">
                {[...MARQUEE_ROW_A, ...MARQUEE_ROW_A].map((cat, idx) => (
                  <Link
                    key={`a-${cat.id}-${idx}`}
                    href="#categories"
                    className="flex items-center gap-3 rounded-2xl bg-[#F5F9F8] border border-[#E2E8E6] hover:border-[#27A98C] pl-2 pr-4 py-2 transition-colors shrink-0"
                  >
                    <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-white shrink-0">
                      <Image src={cat.imageUrl} alt={cat.name} fill sizes="48px" className="object-cover" />
                    </div>
                    <div className="leading-tight">
                      <p className="text-[13px] font-extrabold text-[#0F172A] whitespace-nowrap">
                        {cat.name}
                      </p>
                      <p className="text-[11px] font-semibold text-[#64748B] whitespace-nowrap">
                        {cat.sectionName}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            </div>

            {/* Row B scrolling right */}
            <div className="overflow-hidden">
              <div className="gozi-marquee-right gap-3.5 pr-3.5">
                {[...MARQUEE_ROW_B, ...MARQUEE_ROW_B].map((cat, idx) => (
                  <Link
                    key={`b-${cat.id}-${idx}`}
                    href="#categories"
                    className="flex items-center gap-3 rounded-2xl bg-white border border-[#E2E8E6] hover:border-[#F26A1B] pl-2 pr-4 py-2 transition-colors shrink-0"
                  >
                    <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-[#F5F9F8] shrink-0">
                      <Image src={cat.imageUrl} alt={cat.name} fill sizes="48px" className="object-cover" />
                    </div>
                    <div className="leading-tight">
                      <p className="text-[13px] font-extrabold text-[#0F172A] whitespace-nowrap">
                        {cat.name}
                      </p>
                      <p className="text-[11px] font-semibold text-[#64748B] whitespace-nowrap">
                        {cat.sectionName}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 3. ANIMATED GOZI SCOOTER RIDER ILLUSTRATION ("gozii in 15 mins") */}
        <MovingRiderBanner />

        {/* 4. REAL CATEGORIES & LIVE PRODUCT EXPLORER */}
        <section id="categories" className="py-20 sm:py-24 bg-white border-b border-[#E2E8E6]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-10">
            <Reveal className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2.5">
                <p className="text-[12px] font-extrabold uppercase tracking-[0.09em] text-[#27A98C]">
                  What we deliver
                </p>
                <h2 className="text-[32px] sm:text-[42px] font-black tracking-[-0.03em] leading-[1.06]">
                  Every category we serve in Hetauda.
                </h2>
                <p className="text-[15.5px] text-[#545E59]">
                  Tap any section or category below to browse real items and prices currently listed inside the Gozi app.
                </p>
              </div>
            </Reveal>

            <Reveal delay={80}>
              <CategoryShowcase />
            </Reveal>
          </div>
        </section>

        {/* 5. WHY CHOOSE GOZI? — Interactive showcase */}
        <section id="why-gozi" className="py-20 sm:py-24 bg-[#F5F9F8] border-b border-[#E2E8E6]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-12">
            <Reveal className="max-w-2xl space-y-2.5">
              <p className="text-[12px] font-extrabold uppercase tracking-[0.09em] text-[#F26A1B]">
                Why choose us
              </p>
              <h2 className="text-[32px] sm:text-[42px] font-black tracking-[-0.03em] leading-[1.06]">
                Built specifically for Hetauda&apos;s pace.
              </h2>
              <p className="text-[15.5px] text-[#545E59]">
                Quick-commerce groceries and local food delivery — designed around real Nepali neighborhoods, honest prices, and reliable riders.
              </p>
            </Reveal>

            <Reveal delay={80}>
              <WhyGoziSection />
            </Reveal>
          </div>
        </section>

        {/* 6. PARTNER SHOP & RIDER — Zero AI photos, real catalog collage + custom rider SVG */}
        <section className="py-20 sm:py-24 bg-white border-b border-[#E2E8E6]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-12">
            <Reveal className="max-w-2xl space-y-2.5">
              <p className="text-[12px] font-extrabold uppercase tracking-[0.09em] text-[#27A98C]">
                Grow with Gozi
              </p>
              <h2 className="text-[32px] sm:text-[42px] font-black tracking-[-0.03em] leading-[1.06]">
                List your shop or ride with us.
              </h2>
            </Reveal>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {/* Partner Shop Card */}
              <Reveal>
                <div className="h-full rounded-3xl border border-[#E2E8E6] bg-[#F5F9F8] p-7 sm:p-9 flex flex-col justify-between gap-8 hover:border-[#27A98C] transition-colors">
                  <div className="space-y-5">
                    <div className="grid grid-cols-4 gap-2">
                      {ALL_CATEGORIES.slice(0, 4).map((c) => (
                        <div key={c.id} className="relative aspect-square rounded-xl overflow-hidden bg-white ring-1 ring-black/5">
                          <Image src={c.imageUrl} alt={c.name} fill sizes="100px" className="object-cover" />
                        </div>
                      ))}
                    </div>
                    <div className="inline-flex items-center gap-2 text-[12px] font-extrabold uppercase tracking-[0.08em] text-[#157A64]">
                      <Store size={15} />
                      For Shops &amp; Restaurants
                    </div>
                    <h3 className="text-[26px] sm:text-[30px] font-black tracking-[-0.025em] leading-[1.1]">
                      Register your shop on Gozi
                    </h3>
                    <p className="text-[15px] leading-[1.65] text-[#475569]">
                      Reach customers across Hetauda without hiring your own delivery team. Confirm
                      orders in our simple Partner App — our riders handle pickup and drop.
                    </p>
                  </div>
                  <Link
                    href="/partner"
                    className="inline-flex items-center justify-center gap-2 w-full sm:w-fit px-6 py-3.5 rounded-full bg-[#0F172A] hover:bg-[#157A64] text-white text-[14px] font-extrabold transition-colors"
                  >
                    Register Shop
                    <ArrowRight size={15} />
                  </Link>
                </div>
              </Reveal>

              {/* Rider Card with our custom vector scooter rider */}
              <Reveal delay={90}>
                <div className="h-full rounded-3xl border border-[#BCE2D6] bg-[#EFF9F6] p-7 sm:p-9 flex flex-col justify-between gap-6 hover:border-[#27A98C] transition-colors overflow-hidden">
                  <div className="space-y-4">
                    <div className="flex justify-center py-1">
                      <GoziRiderSvg className="w-[240px] sm:w-[270px] h-auto" animated={false} />
                    </div>
                    <div className="inline-flex items-center gap-2 text-[12px] font-extrabold uppercase tracking-[0.08em] text-[#F26A1B]">
                      <Bike size={15} />
                      Full-Time &amp; Part-Time
                    </div>
                    <h3 className="text-[26px] sm:text-[30px] font-black tracking-[-0.025em] leading-[1.1]">
                      Become a Gozi rider
                    </h3>
                    <p className="text-[15px] leading-[1.65] text-[#475569]">
                      Earn <strong className="text-[#0F172A]">NPR 15,000/mo</strong> base + extra
                      order incentives full-time, or work flexible part-time slots and earn per
                      completed delivery.
                    </p>
                  </div>
                  <Link
                    href="/rider"
                    className="inline-flex items-center justify-center gap-2 w-full sm:w-fit px-6 py-3.5 rounded-full bg-[#27A98C] hover:bg-[#157A64] text-white text-[14px] font-extrabold transition-colors"
                  >
                    Register as Rider
                    <ArrowRight size={15} />
                  </Link>
                </div>
              </Reveal>
            </div>
          </div>
        </section>

        {/* 7. CITIES & EXPANSION */}
        <section className="py-20 bg-[#F5F9F8] border-b border-[#E2E8E6]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12">
            <Reveal className="lg:col-span-5 space-y-4">
              <p className="text-[12px] font-extrabold uppercase tracking-[0.09em] text-[#27A98C]">
                Where we deliver
              </p>
              <h2 className="text-[32px] sm:text-[38px] font-black tracking-[-0.03em] leading-[1.08]">
                Operating in Hetauda today. Yet to reach many cities.
              </h2>
              <p className="text-[15px] leading-[1.65] text-[#545E59]">
                We are focused on making delivery fast and rock-solid in Hetauda first — then expanding city by city across Nepal.
              </p>
            </Reveal>

            <Reveal delay={80} className="lg:col-span-7 divide-y divide-[#DCE4E1] border-y border-[#DCE4E1]">
              {UPCOMING_CITIES.map((city) => (
                <div key={city.name} className="py-5 flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-[17px] font-extrabold text-[#0F172A]">{city.name}</h3>
                    <p className="text-[14px] text-[#545E59]">{city.note}</p>
                  </div>
                  <span
                    className={`shrink-0 text-[12px] font-extrabold px-3.5 py-1 rounded-full ${
                      city.status === 'Live now'
                        ? 'bg-[#27A98C] text-white'
                        : 'bg-white border border-[#DCE4E1] text-[#475569]'
                    }`}
                  >
                    {city.status}
                  </span>
                </div>
              ))}
            </Reveal>
          </div>
        </section>

        {/* 8. POLICIES STRIP */}
        <section className="py-14 bg-white border-b border-[#E2E8E6]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              { href: '/delivery-policy', title: 'Delivery Policy', desc: 'Zones, 15 min goal, hours & OTP handover.' },
              { href: '/refund-policy', title: 'Return & Refund Policy', desc: 'Cancellations, replacements & COD rules.' },
              { href: '/privacy-policy', title: 'Privacy Policy', desc: 'How we protect your personal data.' },
              { href: '/terms', title: 'Terms & Conditions', desc: 'Orders, pricing & usage guidelines.' },
            ].map((p) => (
              <Link
                key={p.href}
                href={p.href}
                className="group border-t-2 border-[#E2E8E6] hover:border-[#27A98C] pt-4 transition-colors space-y-1"
              >
                <h3 className="text-[15px] font-extrabold text-[#0F172A] group-hover:text-[#157A64] inline-flex items-center gap-1">
                  {p.title}
                  <ArrowRight size={14} className="transition-transform group-hover:translate-x-1" />
                </h3>
                <p className="text-[13px] text-[#64748B] leading-relaxed">{p.desc}</p>
              </Link>
            ))}
          </div>
        </section>

        {/* 9. FINAL CTA */}
        <section className="bg-[#0C1815] text-white">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 flex flex-col lg:flex-row lg:items-end justify-between gap-8">
            <div className="max-w-2xl space-y-4">
              <p className="text-[12px] font-extrabold uppercase tracking-[0.09em] text-[#7FE3CA]">
                Ready to order?
              </p>
              <h2 className="text-[34px] sm:text-[46px] font-black tracking-[-0.03em] leading-[1.06]">
                Get Gozi on your phone. Delivered in 15 mins.
              </h2>
              <p className="text-[16px] text-[#9FB0A9]">
                Groceries, snacks, cold drinks, essentials &amp; local food across Hetauda — pay Cash on Delivery.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 shrink-0">
              <a
                href={SITE_CONFIG.androidApkUrl}
                className="inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-full bg-[#27A98C] hover:bg-[#1D8D74] text-white text-[15px] font-extrabold transition-colors"
              >
                <Download size={17} />
                Download APK
              </a>
              <Link
                href="/about"
                className="inline-flex items-center justify-center px-7 py-3.5 rounded-full border border-white/25 hover:border-white text-white text-[15px] font-bold transition-colors"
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
