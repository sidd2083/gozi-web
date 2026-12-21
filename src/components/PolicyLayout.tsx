import React from 'react';
import { PublicHeader } from '@/components/PublicHeader';
import { PublicFooter } from '@/components/PublicFooter';

export function PolicyLayout({
  eyebrow,
  title,
  summary,
  updatedAt,
  children,
}: {
  eyebrow: string;
  title: string;
  summary: string;
  updatedAt: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-white text-[#141816] flex flex-col">
      <PublicHeader />

      <main className="flex-1">
        <section className="border-b border-[#E5E7E4] bg-[#F6F6F3]">
          <div className="max-w-3xl mx-auto px-5 sm:px-8 py-16 sm:py-20 space-y-4">
            <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#1D7F6B]">
              {eyebrow}
            </p>
            <h1 className="text-[36px] sm:text-[46px] font-extrabold tracking-[-0.03em] leading-[1.08] text-[#141816]">
              {title}
            </h1>
            <p className="text-[17px] leading-relaxed text-[#545E59] max-w-2xl">
              {summary}
            </p>
            <p className="text-[13px] font-medium text-[#6B7470] pt-1">
              Last updated: {updatedAt} &middot; Hetauda, Nepal
            </p>
          </div>
        </section>

        <section className="max-w-3xl mx-auto px-5 sm:px-8 py-14 sm:py-20">
          <div className="space-y-10 text-[15px] sm:text-[16px] leading-[1.72] text-[#2F3733]">
            {children}
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}

export function PolicySection({
  number,
  title,
  children,
}: {
  number: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3 pb-8 border-b border-[#E5E7E4] last:border-b-0 last:pb-0">
      <h2 className="text-[20px] sm:text-[22px] font-bold tracking-[-0.02em] text-[#141816] flex items-baseline gap-3">
        <span className="text-[13px] font-semibold text-[#1D7F6B] tabular-nums">{number}</span>
        <span>{title}</span>
      </h2>
      <div className="space-y-3 pl-0 sm:pl-8">{children}</div>
    </section>
  );
}
