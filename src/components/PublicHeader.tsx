'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { SITE_CONFIG } from '@/lib/siteConfig';

const NAV_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/#categories', label: 'Categories' },
  { href: '/about', label: 'About' },
  { href: '/partner', label: 'Register Shop' },
  { href: '/rider', label: 'Become a Rider' },
];

export const PublicHeader: React.FC = () => {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 bg-white/92 backdrop-blur-md border-b border-[#E2E8E6]">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 h-[72px] flex items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2.5 shrink-0" onClick={() => setOpen(false)}>
          <div className="relative w-10 h-10 rounded-full overflow-hidden ring-2 ring-[#27A98C]/20">
            <Image
              src="/gozi-logo.png"
              alt="Gozi"
              fill
              sizes="40px"
              className="object-cover"
              priority
            />
          </div>
          <div className="flex flex-col leading-none">
            <span className="text-[22px] font-black tracking-[-0.04em]">
              <span className="text-[#F26A1B]">g</span>
              <span className="text-[#27A98C]">ozii</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#475569] mt-0.5">
              <Image src="/images/nepal-flag.png" alt="Nepal" width={10} height={12} className="object-contain" />
              {SITE_CONFIG.currentCity}
            </span>
          </div>
        </Link>

        <nav className="hidden md:flex items-center gap-7" aria-label="Primary">
          {NAV_LINKS.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`text-[14px] transition-colors ${
                  active
                    ? 'text-[#157A64] font-bold'
                    : 'text-[#475569] font-semibold hover:text-[#0F172A]'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="hidden md:flex items-center gap-3">
          <a
            href={SITE_CONFIG.androidApkUrl}
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-full bg-[#27A98C] hover:bg-[#157A64] text-white text-[13px] font-extrabold shadow-[0_8px_20px_-8px_rgba(39,169,140,0.65)] transition-all hover:-translate-y-0.5"
          >
            Download App
          </a>
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-full border border-[#E2E8E6] text-[#0F172A]"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
        >
          {open ? <X size={18} /> : <Menu size={18} />}
        </button>
      </div>

      {open && (
        <div className="md:hidden border-t border-[#E2E8E6] bg-white">
          <nav className="max-w-6xl mx-auto px-5 py-4 flex flex-col gap-1" aria-label="Mobile">
            {NAV_LINKS.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className={`px-3 py-2.5 rounded-xl text-[15px] font-semibold ${
                    active ? 'bg-[#EDF6F3] text-[#157A64] font-bold' : 'text-[#0F172A]'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
            <a
              href={SITE_CONFIG.androidApkUrl}
              onClick={() => setOpen(false)}
              className="mt-3 inline-flex items-center justify-center px-5 py-3 rounded-full bg-[#27A98C] text-white text-[14px] font-extrabold"
            >
              Download Android App
            </a>
          </nav>
        </div>
      )}
    </header>
  );
};
