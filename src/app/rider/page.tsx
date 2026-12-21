import React from 'react';
import Image from 'next/image';
import { PublicHeader } from '@/components/PublicHeader';
import { PublicFooter } from '@/components/PublicFooter';
import { RiderRegistrationForm } from '@/components/RegistrationForms';

export const metadata = {
  title: 'Become a Delivery Rider | Gozi Hetauda',
  description:
    'Join Gozi as a full-time or part-time delivery rider in Hetauda, Nepal. Clear earnings, simple app, and steady local deliveries.',
};

const ROLES = [
  {
    type: 'Full-Time Rider',
    pay: 'NPR 15,000 / month base + extra order incentives',
    detail:
      'Fixed monthly salary with a daily delivery goal of 12 completed orders. Extra orders completed beyond your daily target earn additional per-order incentives.',
  },
  {
    type: 'Part-Time Rider',
    pay: 'Per-order payout (NPR 20–50+, higher at night)',
    detail:
      'Choose flexible open slots around college or other work. Earn directly for every completed delivery, with higher payouts during late evening hours.',
  },
];

export default function RiderPage() {
  return (
    <div className="min-h-screen bg-white text-[#141816] flex flex-col">
      <PublicHeader />

      <main className="flex-1">
        <section className="border-b border-[#E5E7E4] bg-[#F6F6F3]">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-5">
              <p className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#1D7F6B]">
                Ride With Gozi
              </p>
              <h1 className="text-[36px] sm:text-[50px] font-extrabold tracking-[-0.03em] leading-[1.06]">
                Deliver in Hetauda. Earn reliably every day.
              </h1>
              <p className="text-[17px] leading-[1.66] text-[#545E59]">
                Join our Hetauda delivery team full-time or part-time. Use a clean, easy-to-follow
                rider app with clear pickup stops, maps, OTP verification, and transparent earnings.
              </p>
            </div>
            <div className="lg:col-span-6">
              <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-white ring-1 ring-black/5">
                <Image
                  src="/images/rider-delivery.jpg"
                  alt="Gozi delivery rider on a scooter in Hetauda"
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
            <div className="space-y-4">
              <h2 className="text-[26px] font-extrabold tracking-[-0.025em]">
                Two ways to work
              </h2>
              <div className="space-y-4">
                {ROLES.map((role) => (
                  <div
                    key={role.type}
                    className="rounded-2xl border border-[#E5E7E4] bg-[#F6F6F3] p-5 space-y-1.5"
                  >
                    <p className="text-[16px] font-bold text-[#141816]">{role.type}</p>
                    <p className="text-[13px] font-semibold text-[#1D7F6B]">{role.pay}</p>
                    <p className="text-[14px] leading-relaxed text-[#545E59]">{role.detail}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3 pt-2">
              <h3 className="text-[16px] font-bold text-[#141816]">What you need</h3>
              <ul className="space-y-2 text-[14px] text-[#545E59]">
                <li className="border-b border-[#E5E7E4] pb-2">Android smartphone with internet &amp; GPS</li>
                <li className="border-b border-[#E5E7E4] pb-2">Valid citizenship ID &amp; driving license (for motorbike/scooter)</li>
                <li className="pb-1">Familiarity with Hetauda roads and polite customer communication</li>
              </ul>
            </div>
          </div>

          <div className="lg:col-span-7">
            <RiderRegistrationForm />
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
