'use client';

import React from 'react';

/**
 * Custom crisp SVG vector illustration of a Gozi delivery rider
 * wearing the brand teal shirt (#27A98C), riding a modern scooter with
 * a matching delivery bag clearly reading "gozii in 15 mins".
 */
export const GoziRiderSvg: React.FC<{ className?: string; animated?: boolean }> = ({
  className = 'w-[280px] h-auto',
  animated = true,
}) => {
  return (
    <svg
      viewBox="0 0 360 220"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${className} ${animated ? 'gozi-scooter-bob' : ''}`}
      role="img"
      aria-label="Gozi delivery rider on a scooter carrying a teal bag reading gozii in 15 mins"
    >
      {/* Subtle ground shadow */}
      <ellipse cx="185" cy="199" rx="124" ry="8" fill="#0F172A" fillOpacity="0.09" />

      {/* Crisp speed lines behind bag */}
      <g stroke="#27A98C" strokeWidth="3.5" strokeLinecap="round" opacity="0.45">
        <line x1="16" y1="78" x2="54" y2="78" />
        <line x1="6" y1="98" x2="48" y2="98" />
        <line x1="22" y1="118" x2="52" y2="118" />
      </g>

      {/* === Delivery Box / Bag ("gozii in 15 mins") === */}
      <g transform="translate(58, 52)">
        {/* Shadow strap bracket */}
        <rect x="18" y="88" width="66" height="10" rx="4" fill="#1E293B" />
        {/* Main Teal Bag Body */}
        <rect x="0" y="0" width="106" height="92" rx="16" fill="#27A98C" />
        {/* Deep teal side shading */}
        <path d="M0 72C0 83.046 8.954 92 20 92H86C97.046 92 106 83.046 106 72V66H0V72Z" fill="#1B8F75" />
        {/* Top flap accent */}
        <path d="M0 16C0 7.163 7.163 0 16 0H90C98.837 0 106 7.163 106 16V20H0V16Z" fill="#1B8F75" />
        {/* Gozi orange stripe */}
        <rect x="0" y="18" width="106" height="6" fill="#F26A1B" />
        {/* Subtle handle on top */}
        <path d="M38 0V-5C38 -7.761 40.239 -10 43 -10H63C65.761 -10 68 -7.761 68 -5V0" stroke="#157A64" strokeWidth="4" strokeLinecap="round" />

        {/* Exact brand lettering on bag: gozii / in 15 mins */}
        <text
          x="53"
          y="53"
          textAnchor="middle"
          fontFamily="Plus Jakarta Sans, system-ui, -apple-system, sans-serif"
          fontSize="26"
          fontWeight="900"
          letterSpacing="-1"
        >
          <tspan fill="#F26A1B">g</tspan>
          <tspan fill="#FFFFFF">ozii</tspan>
        </text>
        <text
          x="53"
          y="73"
          textAnchor="middle"
          fill="#FFFFFF"
          fontFamily="Plus Jakarta Sans, system-ui, -apple-system, sans-serif"
          fontSize="12.5"
          fontWeight="800"
          letterSpacing="0.2"
          opacity="0.96"
        >
          in 15 mins
        </text>
      </g>

      {/* === Scooter Body === */}
      <g>
        {/* Rear Mudguard / Exhaust */}
        <path d="M98 158H146L156 144H90C82 144 76 150 76 158H98Z" fill="#0F172A" />
        <rect x="92" y="160" width="54" height="11" rx="5.5" fill="#334155" />

        {/* Wheels */}
        <g transform="translate(122, 170)">
          <circle r="28" fill="#0F172A" />
          <circle r="19" fill="#1E293B" />
          <circle r="12" fill="#E2E8F0" />
          <circle r="4.5" fill="#27A98C" />
          <line x1="-11" y1="0" x2="11" y2="0" stroke="#94A3B8" strokeWidth="2.5" />
          <line x1="0" y1="-11" x2="0" y2="11" stroke="#94A3B8" strokeWidth="2.5" />
        </g>

        <g transform="translate(268, 170)">
          <circle r="28" fill="#0F172A" />
          <circle r="19" fill="#1E293B" />
          <circle r="12" fill="#E2E8F0" />
          <circle r="4.5" fill="#27A98C" />
          <line x1="-11" y1="0" x2="11" y2="0" stroke="#94A3B8" strokeWidth="2.5" />
          <line x1="0" y1="-11" x2="0" y2="11" stroke="#94A3B8" strokeWidth="2.5" />
        </g>

        {/* Rear Scooter Deck & Seat */}
        <path
          d="M112 134C112 126 118 120 126 120H188C194 120 198 125 198 131V158H102C102 145 106 138 112 134Z"
          fill="#FFFFFF"
          stroke="#0F172A"
          strokeWidth="3"
        />
        {/* Teal scooter stripe */}
        <path d="M116 142H186" stroke="#27A98C" strokeWidth="6" strokeLinecap="round" />
        {/* Seat cushion */}
        <path d="M138 114H198C204 114 208 118 208 123V124H132V120C132 116.5 134.5 114 138 114Z" fill="#0F172A" />

        {/* Floorboard */}
        <path d="M188 158H248L260 126H244L236 150H188V158Z" fill="#1E293B" />

        {/* Front Apron / Shield */}
        <path
          d="M236 150C244 126 248 100 250 86C252 78 260 76 266 80C278 88 286 112 288 144L280 156H244L236 150Z"
          fill="#FFFFFF"
          stroke="#0F172A"
          strokeWidth="3"
        />
        {/* Orange front fender accent */}
        <path d="M247 148C254 134 274 134 292 146C296 149 294 156 287 156H247V148Z" fill="#27A98C" stroke="#0F172A" strokeWidth="2.5" />
        {/* Headlight glow */}
        <circle cx="277" cy="96" r="8" fill="#FEF3C7" stroke="#0F172A" strokeWidth="2.5" />
        <path d="M286 92L318 82V110L286 100Z" fill="#FDE68A" opacity="0.35" />

        {/* Handlebar & mirror */}
        <path d="M238 82L258 84" stroke="#0F172A" strokeWidth="6" strokeLinecap="round" />
        <path d="M250 80L256 60" stroke="#0F172A" strokeWidth="3.5" strokeLinecap="round" />
        <ellipse cx="258" cy="57" rx="8" ry="5" fill="#0F172A" />
      </g>

      {/* === Rider (Primary Teal Shirt #27A98C) === */}
      <g>
        {/* Back leg / pant */}
        <path
          d="M178 122L206 130L214 162"
          stroke="#0F172A"
          strokeWidth="16"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Sneaker */}
        <path d="M206 164H228C232 164 234 167 234 170H204V164Z" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2.5" />

        {/* Torso — Gozi Primary Teal Shirt */}
        <path
          d="M168 72C168 62 176 56 186 56H202C212 56 218 64 220 74L216 122H170L168 72Z"
          fill="#27A98C"
          stroke="#0F172A"
          strokeWidth="2.5"
        />
        {/* Orange collar / chest accent */}
        <path d="M180 56H206L194 74L180 56Z" fill="#F26A1B" />
        <rect x="172" y="102" width="43" height="6" fill="#157A64" />

        {/* Right arm reaching handlebar */}
        <path
          d="M202 72L224 88L244 86"
          stroke="#27A98C"
          strokeWidth="13"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M202 72L224 88L244 86"
          stroke="#0F172A"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.2"
        />
        {/* Hand */}
        <circle cx="244" cy="86" r="6" fill="#E6B18C" stroke="#0F172A" strokeWidth="2" />

        {/* Bag shoulder strap */}
        <path d="M172 68L182 118" stroke="#0F172A" strokeWidth="4" strokeLinecap="round" />

        {/* Neck & Face */}
        <rect x="188" y="45" width="12" height="14" rx="4" fill="#E6B18C" />
        <circle cx="198" cy="36" r="16" fill="#E6B18C" stroke="#0F172A" strokeWidth="2.5" />
        {/* Happy eye & smile */}
        <circle cx="205" cy="35" r="2" fill="#0F172A" />
        <path d="M201 42C204 44.5 208 44 210 41.5" stroke="#0F172A" strokeWidth="2" strokeLinecap="round" />

        {/* Teal & White Helmet */}
        <path
          d="M178 36C178 21 189 12 202 12C213 12 221 19 221 29L202 29L188 46C182 46 178 42 178 36Z"
          fill="#27A98C"
          stroke="#0F172A"
          strokeWidth="2.5"
        />
        {/* Orange helmet stripe */}
        <path d="M188 18C196 14 206 14 214 20" stroke="#F26A1B" strokeWidth="4" strokeLinecap="round" />
        {/* Visor */}
        <path d="M206 25H222C225 25 226 30 222 33L210 35L206 25Z" fill="#0F172A" opacity="0.82" />
      </g>
    </svg>
  );
};

export const MovingRiderBanner: React.FC = () => {
  return (
    <section className="relative bg-[#F5F9F8] border-y border-[#E2E8E6] overflow-hidden">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-14 pb-6 flex flex-col md:flex-row md:items-end justify-between gap-4 relative z-10">
        <div className="space-y-2 max-w-xl">
          <span className="inline-flex items-center gap-2 rounded-full bg-white border border-[#D4E6E0] px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#157A64]">
            <span className="relative flex h-2 w-2">
              <span className="gozi-pulse-ring absolute inline-flex h-full w-full rounded-full bg-[#27A98C]" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-[#27A98C]" />
            </span>
            Hetauda Delivery Route
          </span>
          <h2 className="text-[28px] sm:text-[36px] font-black tracking-[-0.03em] text-[#0F172A] leading-[1.08]">
            One rider picks up. Straight to your gate in{' '}
            <span className="text-[#F26A1B]">15 mins.</span>
          </h2>
        </div>

        {/* Hetauda Stop Milestones */}
        <div className="flex flex-wrap items-center gap-2 text-[12px] font-bold text-[#334155]">
          {['School Road', 'Huprachaur', 'Main Chowk', 'Your Gate'].map((stop, idx, arr) => (
            <React.Fragment key={stop}>
              <span className="px-2.5 py-1 rounded-full bg-white border border-[#E2E8E6]">
                {stop}
              </span>
              {idx < arr.length - 1 && <span className="text-[#27A98C] font-black">&rarr;</span>}
            </React.Fragment>
          ))}
        </div>
      </div>

      {/* Moving Scooter Road Track */}
      <div className="relative h-[200px] sm:h-[225px] w-full overflow-hidden">
        {/* Moving road dashes */}
        <div className="absolute bottom-7 left-0 right-0 h-[3px] gozi-road-dashes" />
        <div className="absolute bottom-0 left-0 right-0 h-7 bg-[#EBF2F0] border-t border-[#D6E4DF]" />

        {/* Gliding Gozi Rider Illustration */}
        <div className="gozi-rider-lane absolute bottom-4 left-0">
          <GoziRiderSvg className="w-[245px] sm:w-[295px] h-auto" />
        </div>
      </div>
    </section>
  );
};
