import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { SITE_CONFIG } from '@/lib/siteConfig';

export const PublicFooter: React.FC = () => {
  return (
    <footer className="bg-[#0C1815] text-[#C8D5D0]">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-16 pb-12">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-10 pb-12 border-b border-white/10">
          <div className="md:col-span-4 space-y-4">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <div className="relative w-10 h-10 rounded-full overflow-hidden ring-1 ring-white/15">
                <Image src="/gozi-logo.png" alt="Gozi" fill sizes="40px" className="object-cover" />
              </div>
              <span className="text-[24px] font-black tracking-[-0.04em]">
                <span className="text-[#F26A1B]">g</span>
                <span className="text-white">ozii</span>
              </span>
            </Link>
            <p className="text-[14px] leading-relaxed text-[#94A8A0] max-w-xs">
              Hetauda&apos;s quick-commerce &amp; food delivery app. Ghar mai saman, 15 min ma — expanding to more cities across Nepal.
            </p>
            <p className="inline-flex items-center gap-2 text-[12px] font-bold text-[#7FE3CA]">
              <Image src="/images/nepal-flag.png" alt="Nepal" width={12} height={14} className="object-contain" />
              Made for Hetauda, Nepal &middot; Cash on Delivery
            </p>
          </div>

          <div className="md:col-span-2 space-y-3">
            <h4 className="text-[12px] font-bold uppercase tracking-[0.08em] text-white">
              Explore
            </h4>
            <ul className="space-y-2.5 text-[14px]">
              <li><Link href="/" className="hover:text-white transition-colors">Home</Link></li>
              <li><Link href="/#categories" className="hover:text-white transition-colors">Categories</Link></li>
              <li><Link href="/about" className="hover:text-white transition-colors">About Us</Link></li>
              <li><Link href="/partner" className="hover:text-white transition-colors">Register Shop</Link></li>
              <li><Link href="/rider" className="hover:text-white transition-colors">Become a Rider</Link></li>
            </ul>
          </div>

          <div className="md:col-span-3 space-y-3">
            <h4 className="text-[12px] font-bold uppercase tracking-[0.08em] text-white">
              Policies
            </h4>
            <ul className="space-y-2.5 text-[14px]">
              <li><Link href="/delivery-policy" className="hover:text-white transition-colors">Delivery Policy</Link></li>
              <li><Link href="/refund-policy" className="hover:text-white transition-colors">Return &amp; Refund Policy</Link></li>
              <li><Link href="/privacy-policy" className="hover:text-white transition-colors">Privacy Policy</Link></li>
              <li><Link href="/terms" className="hover:text-white transition-colors">Terms &amp; Conditions</Link></li>
            </ul>
          </div>

          <div className="md:col-span-3 space-y-3">
            <h4 className="text-[12px] font-bold uppercase tracking-[0.08em] text-white">
              Hetauda Hub
            </h4>
            <div className="space-y-2 text-[14px] text-[#94A8A0]">
              <p>{SITE_CONFIG.address}</p>
              <p>
                <a href={`tel:${SITE_CONFIG.phonePrimary.replace(/\s+/g, '')}`} className="hover:text-white transition-colors">
                  {SITE_CONFIG.phonePrimary}
                </a>
                {' / '}
                {SITE_CONFIG.phoneSecondary}
              </p>
              <p>
                <a href={`mailto:${SITE_CONFIG.email}`} className="hover:text-white transition-colors">
                  {SITE_CONFIG.email}
                </a>
              </p>
              <p className="text-[13px] text-[#7A8F87]">{SITE_CONFIG.hours}</p>
            </div>
          </div>
        </div>

        <div className="pt-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-[13px] text-[#7A8F87]">
          <p>&copy; {new Date().getFullYear()} Gozi. Operating in Hetauda, Nepal.</p>
          <Link href="/admin" className="hover:text-white transition-colors">
            Team Portal
          </Link>
        </div>
      </div>
    </footer>
  );
};
