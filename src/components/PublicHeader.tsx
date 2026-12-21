'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { SITE_CONFIG } from '@/lib/siteConfig';

const NAV_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/about', label: 'About' },
  { href: '/partner', label: 'Register Shop' },
  { href: '/rider', label: 'Become a Rider' },
  { href: '/delivery-policy', label: 'Delivery' },
];

export const PublicHeader: React.FC = () => {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-[#E5E7E4]">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 h-[72px] flex items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2.5 shrink-0" onClick={() => setOpen(false)}>
          <div className="relative w-9 h-9 rounded-full overflow-hidden ring-1 ring-black/5">
            <Image
              src="/gozi-logo.png"
              alt="Gozi"
              fill
              sizes="36px"
              className="object-cover"
              priority
            />
          </div>
          <div className="flex flex-col leading-none">
            <span className="text-[20px] font-extrabold tracking-[-0.03em] text-[#141816]">
              gozi
            </span>
            <span className="text-[11px] font-medium text-[#545E59] mt-0.5">
              {SITE_CONFIG.currentCity}, Nepal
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
                className={`text-[14px] font-medium transition-colors ${
                  active
                    ? 'text-[#1D7F6B] font-semibold'
                    : 'text-[#545E59] hover:text-[#141816]'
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
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-full bg-[#141816] hover:bg-[#1D7F6B] text-white text-[13px] font-semibold transition-colors"
          >
            Download App
          </a>
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-full border border-[#E5E7E4] text-[#141816]"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
        >
          {open ? <X size={18} /> : <Menu size={18} />}
        </button>
      </div>

      {open && (
        <div className="md:hidden border-t border-[#E5E7E4] bg-white">
          <nav className="max-w-6xl mx-auto px-5 py-4 flex flex-col gap-1" aria-label="Mobile">
            {NAV_LINKS.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className={`px-3 py-2.5 rounded-lg text-[15px] font-medium ${
                    active ? 'bg-[#EDF6F3] text-[#1D7F6B] font-semibold' : 'text-[#141816]'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
            <a
              href={SITE_CONFIG.androidApkUrl}
              onClick={() => setOpen(false)}
              className="mt-3 inline-flex items-center justify-center px-5 py-3 rounded-full bg-[#141816] text-white text-[14px] font-semibold"
            >
              Download Android App
            </a>
          </nav>
        </div>
      )}
    </header>
  );
};
