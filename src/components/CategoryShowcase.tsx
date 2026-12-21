'use client';

import React, { useMemo, useState } from 'react';
import Image from 'next/image';
import catalogData from '@/data/realCatalog.json';

interface RealCategory {
  id: string;
  name: string;
  sectionName: string;
  imageUrl: string;
}

interface RealProduct {
  id: string;
  name: string;
  unit: string;
  categoryId: string;
  categoryName: string;
  sectionName: string;
  mrp: number;
  sellingPrice: number;
  discountPercent: number;
  imageUrl: string;
}

const CATEGORIES = (catalogData.categories as RealCategory[]).filter((c) => c.imageUrl);
const PRODUCTS = catalogData.products as RealProduct[];

const SECTION_TABS = [
  'All Categories',
  'Grocery & Kitchen',
  'Snacks & Drinks',
  'Beauty & Personal Care',
  'Household Essentials & Stationery',
  'Electronic & Accessories',
  'Liquors & Smokes',
];

export const CategoryShowcase: React.FC = () => {
  const [activeSection, setActiveSection] = useState('All Categories');
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);

  const filteredCategories = useMemo(() => {
    if (activeSection === 'All Categories') return CATEGORIES;
    return CATEGORIES.filter((c) => c.sectionName === activeSection);
  }, [activeSection]);

  const highlightedProducts = useMemo(() => {
    const base = activeCategoryId
      ? PRODUCTS.filter((p) => p.categoryId === activeCategoryId)
      : activeSection === 'All Categories'
        ? PRODUCTS
        : PRODUCTS.filter((p) => p.sectionName === activeSection);
    return base.slice(0, 8);
  }, [activeSection, activeCategoryId]);

  const activeCategoryName = activeCategoryId
    ? CATEGORIES.find((c) => c.id === activeCategoryId)?.name
    : null;

  return (
    <div className="space-y-8">
      {/* Section filter pills */}
      <div className="flex items-center gap-2 overflow-x-auto gozi-no-scrollbar pb-1">
        {SECTION_TABS.map((sec) => {
          const active = activeSection === sec;
          const count =
            sec === 'All Categories'
              ? CATEGORIES.length
              : CATEGORIES.filter((c) => c.sectionName === sec).length;
          return (
            <button
              key={sec}
              type="button"
              onClick={() => {
                setActiveSection(sec);
                setActiveCategoryId(null);
              }}
              className={`shrink-0 px-4 py-2 rounded-full text-[13px] font-bold transition-all border ${
                active
                  ? 'bg-[#0F172A] border-[#0F172A] text-white shadow-sm'
                  : 'bg-white border-[#E2E8E6] text-[#475569] hover:border-[#27A98C] hover:text-[#0F172A]'
              }`}
            >
              {sec === 'Household Essentials & Stationery' ? 'Home & Stationery' : sec}
              <span className={`ml-1.5 text-[11px] ${active ? 'text-[#7FE3CA]' : 'text-[#94A3B8]'}`}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Real Categories Grid */}
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3 sm:gap-4">
        {filteredCategories.map((cat) => {
          const selected = activeCategoryId === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategoryId((cur) => (cur === cat.id ? null : cat.id))}
              className={`group flex flex-col items-center text-center transition-transform duration-200 hover:-translate-y-1`}
            >
              <div
                className={`relative w-full aspect-square rounded-2xl overflow-hidden bg-[#EAF5F4] transition-all ${
                  selected
                    ? 'ring-2 ring-[#27A98C] ring-offset-2 shadow-md'
                    : 'ring-1 ring-black/5 group-hover:shadow-md'
                }`}
              >
                <Image
                  src={cat.imageUrl}
                  alt={cat.name}
                  fill
                  sizes="(max-width: 640px) 30vw, 130px"
                  className="object-cover group-hover:scale-105 transition-transform duration-300"
                />
              </div>
              <span className="mt-2 text-[12px] font-bold leading-snug text-[#0F172A] line-clamp-2">
                {cat.name}
              </span>
            </button>
          );
        })}
      </div>

      {/* Live Real Products Drawer below */}
      <div className="pt-8 border-t border-[#E2E8E6]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#27A98C]">
              Live from our Hetauda catalog
            </p>
            <h3 className="text-[20px] sm:text-[22px] font-extrabold text-[#0F172A] tracking-[-0.02em]">
              {activeCategoryName
                ? `In ${activeCategoryName}`
                : activeSection === 'All Categories'
                  ? 'Popular items ready to order'
                  : `Inside ${activeSection}`}
            </h3>
          </div>
          {activeCategoryId && (
            <button
              type="button"
              onClick={() => setActiveCategoryId(null)}
              className="text-[13px] font-bold text-[#157A64] hover:underline"
            >
              Show all items
            </button>
          )}
        </div>

        {highlightedProducts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white/70 p-8 text-center text-[14px] text-[#64748B]">
            More items in this category are being stocked by our Hetauda partner shops inside the Gozi app.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
            {highlightedProducts.map((p) => (
              <div
                key={p.id}
                className="group rounded-2xl bg-white border border-[#E2E8E6] p-3 hover:border-[#27A98C] hover:shadow-[0_12px_28px_-14px_rgba(39,169,140,0.35)] transition-all duration-200 flex flex-col justify-between"
              >
                <div>
                  <div className="relative aspect-square rounded-xl bg-[#F8FAFC] overflow-hidden">
                    <Image
                      src={p.imageUrl}
                      alt={p.name}
                      fill
                      sizes="(max-width: 640px) 45vw, 220px"
                      className="object-contain p-2 group-hover:scale-105 transition-transform duration-300"
                    />
                    {p.discountPercent > 0 && (
                      <span className="absolute top-2 left-2 rounded-md bg-[#F26A1B] text-white text-[10px] font-black px-1.5 py-0.5">
                        {p.discountPercent}% OFF
                      </span>
                    )}
                  </div>
                  <p className="mt-2.5 text-[11px] font-semibold text-[#64748B]">{p.unit}</p>
                  <p className="mt-0.5 text-[13.5px] font-bold text-[#0F172A] leading-snug line-clamp-2 min-h-[38px]">
                    {p.name}
                  </p>
                </div>

                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-[16px] font-black text-[#0F172A] tabular-nums">
                    Rs. {p.sellingPrice}
                  </span>
                  {p.mrp > p.sellingPrice && (
                    <span className="text-[12px] text-[#94A3B8] line-through tabular-nums">
                      Rs. {p.mrp}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
