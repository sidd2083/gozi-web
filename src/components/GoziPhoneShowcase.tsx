'use client';

import React, { useMemo, useState } from 'react';
import Image from 'next/image';
import { ChevronDown, MapPin, Minus, Plus, Search, ShoppingBag, User } from 'lucide-react';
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

const CATEGORIES = catalogData.categories as RealCategory[];
const PRODUCTS = catalogData.products as RealProduct[];

const PHONE_FILTERS = ['All', 'Snacks', 'Grocery', 'Drinks'] as const;

export const GoziPhoneShowcase: React.FC = () => {
  const [filter, setFilter] = useState<(typeof PHONE_FILTERS)[number]>('All');
  const [search, setSearch] = useState('');
  const [selectedCat, setSelectedCat] = useState<string | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});

  const visibleCats = useMemo(() => {
    let base = CATEGORIES.filter((c) => c.imageUrl);
    if (filter === 'Snacks') base = base.filter((c) => c.sectionName.includes('Snacks'));
    else if (filter === 'Grocery') base = base.filter((c) => c.sectionName.includes('Grocery'));
    else if (filter === 'Drinks') base = base.filter((c) => /Drinks|Tea|Juice/i.test(c.name));
    return base.slice(0, 8);
  }, [filter]);

  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return PRODUCTS.filter((p) => {
      if (selectedCat && p.categoryId !== selectedCat) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.categoryName.toLowerCase().includes(q)) return false;
      if (filter === 'Snacks' && !p.sectionName.includes('Snacks')) return false;
      if (filter === 'Grocery' && !p.sectionName.includes('Grocery')) return false;
      if (filter === 'Drinks' && !/drink|tea|coffee|juice/i.test(p.categoryName + p.name)) return false;
      return true;
    }).slice(0, 9);
  }, [filter, search, selectedCat]);

  const cartSummary = useMemo(() => {
    let qty = 0;
    let total = 0;
    for (const [id, count] of Object.entries(cart)) {
      if (count <= 0) continue;
      const p = PRODUCTS.find((item) => item.id === id);
      if (p) {
        qty += count;
        total += p.sellingPrice * count;
      }
    }
    return { qty, total };
  }, [cart]);

  const addItem = (id: string) =>
    setCart((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
  const removeItem = (id: string) =>
    setCart((prev) => ({ ...prev, [id]: Math.max(0, (prev[id] || 0) - 1) }));

  return (
    <div className="relative mx-auto w-[308px] sm:w-[332px] select-none">
      {/* Subtle grounded shadow under phone */}
      <div className="absolute -bottom-5 left-8 right-8 h-8 rounded-full bg-[#0F172A]/15 blur-xl pointer-events-none" />

      {/* Realistic Android Phone Shell */}
      <div className="relative rounded-[42px] bg-[#111817] p-[9px] shadow-[0_30px_70px_-20px_rgba(15,23,42,0.38)] ring-1 ring-black/10">
        {/* Speaker notch / camera dot */}
        <div className="absolute top-[16px] left-1/2 -translate-x-1/2 w-[70px] h-[19px] rounded-full bg-[#111817] z-30 flex items-center justify-end pr-2">
          <span className="w-2.5 h-2.5 rounded-full bg-[#1E293B] ring-1 ring-white/10" />
        </div>

        {/* Screen */}
        <div className="relative rounded-[34px] bg-white overflow-hidden h-[612px] flex flex-col">
          {/* Status bar */}
          <div className="px-6 pt-2.5 pb-1 flex items-center justify-between text-[10px] font-bold text-[#0F172A] bg-[#E5F6F1] z-20">
            <span>9:41</span>
            <span className="flex items-center gap-1 text-[9px] font-extrabold text-[#157A64]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#27A98C]" />
              LIVE
            </span>
          </div>

          {/* Scrollable Consumer App Home Screen replica */}
          <div className="flex-1 overflow-y-auto gozi-no-scrollbar pb-20">
            {/* Exact Gozi Consumer App Mint-to-White Fade Header */}
            <div className="px-3.5 pt-2 pb-2.5 bg-gradient-to-b from-[#E5F6F1] via-[#F2FAF8] to-white">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-baseline leading-none">
                    <span className="text-[20px] font-black tracking-[-0.03em] text-[#F26A1B]">go</span>
                    <span className="text-[20px] font-black tracking-[-0.03em] text-[#27A98C]">zi</span>
                    <span className="text-[16px] font-black tracking-[-0.03em] text-[#0F172A] ml-1">in</span>
                  </div>
                  <p className="text-[19px] font-black tracking-[-0.03em] text-[#0F172A] leading-tight">
                    15 minutes
                  </p>
                </div>

                <div className="w-8 h-8 rounded-full bg-white border border-[#E2E8F0] shadow-sm flex items-center justify-center">
                  <User size={15} className="text-[#0F172A]" strokeWidth={2.2} />
                </div>
              </div>

              {/* Exact Location Dropdown */}
              <div className="mt-1.5">
                <div className="flex items-center gap-1">
                  <MapPin size={10} className="text-[#F26A1B]" strokeWidth={2.6} />
                  <span className="text-[8px] font-extrabold tracking-[0.06em] text-[#64748B]">
                    DELIVERY TO
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-extrabold text-[#0F172A] truncate">
                    School Road, Hetauda-4, Makwanpur
                  </span>
                  <ChevronDown size={11} className="text-[#0F172A] shrink-0" strokeWidth={2.5} />
                </div>
              </div>

              {/* Working Search Input */}
              <div className="mt-2.5 flex items-center gap-2 rounded-xl bg-white border border-[#E2E8F0] px-2.5 py-2 shadow-[0_2px_8px_rgba(15,23,42,0.04)]">
                <Search size={13} className="text-[#64748B] shrink-0" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={`Search "Current", "Lay's", "Tea"...`}
                  className="w-full text-[11px] font-medium bg-transparent outline-none text-[#0F172A] placeholder:text-[#94A3B8]"
                />
              </div>

              {/* Quick Filter Chips */}
              <div className="mt-2 flex items-center gap-1.5 overflow-x-auto gozi-no-scrollbar">
                {PHONE_FILTERS.map((chip) => {
                  const active = filter === chip;
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => {
                        setFilter(chip);
                        setSelectedCat(null);
                      }}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold transition-colors whitespace-nowrap border ${
                        active
                          ? 'bg-[#27A98C] border-[#27A98C] text-white'
                          : 'bg-[#F1F5F9] border-[#E2E8F0] text-[#475569]'
                      }`}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Real 4-Column Category Grid */}
            <div className="px-3.5 mt-2">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-[12px] font-extrabold text-[#0F172A]">
                  {filter === 'All' ? 'Shop by Category' : `${filter} Categories`}
                </h4>
                {selectedCat && (
                  <button
                    type="button"
                    onClick={() => setSelectedCat(null)}
                    className="text-[9px] font-extrabold text-[#27A98C]"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {visibleCats.map((cat) => {
                  const isPicked = selectedCat === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCat((cur) => (cur === cat.id ? null : cat.id))}
                      className="flex flex-col items-center text-center group"
                    >
                      <div
                        className={`relative w-full aspect-square rounded-[10px] overflow-hidden bg-[#EAF5F4] transition-all ${
                          isPicked ? 'ring-2 ring-[#27A98C]' : ''
                        }`}
                      >
                        <Image
                          src={cat.imageUrl}
                          alt={cat.name}
                          fill
                          sizes="72px"
                          className="object-cover group-hover:scale-105 transition-transform"
                        />
                      </div>
                      <span className="mt-1 text-[8.5px] font-bold leading-[1.15] text-[#0F172A] line-clamp-2 min-h-[20px]">
                        {cat.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Real 3-Column Product Cards */}
            <div className="px-3.5 mt-3.5">
              <h4 className="text-[12px] font-extrabold text-[#0F172A] mb-2">
                Daily Essentials &amp; Fresh Picks
              </h4>
              {visibleProducts.length === 0 ? (
                <p className="text-[10px] text-[#64748B] py-4 text-center">
                  No matching products. Try clearing your filter.
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-1.5">
                  {visibleProducts.map((prod) => {
                    const qty = cart[prod.id] || 0;
                    return (
                      <div
                        key={prod.id}
                        className="rounded-xl border border-[#E8EDEB] bg-white p-1.5 flex flex-col justify-between"
                      >
                        <div>
                          <div className="relative w-full aspect-square rounded-lg bg-[#F8FAFC] overflow-hidden">
                            <Image
                              src={prod.imageUrl}
                              alt={prod.name}
                              fill
                              sizes="90px"
                              className="object-contain p-0.5"
                            />
                            {prod.discountPercent > 0 && (
                              <span className="absolute top-0.5 left-0.5 bg-[#F26A1B] text-white text-[7px] font-black px-1 py-0.5 rounded">
                                {prod.discountPercent}%
                              </span>
                            )}
                          </div>
                          <p className="text-[8px] font-semibold text-[#64748B] mt-1 truncate">
                            {prod.unit}
                          </p>
                          <p className="text-[9px] font-bold text-[#0F172A] leading-[1.15] line-clamp-2 min-h-[21px]">
                            {prod.name}
                          </p>
                        </div>

                        <div className="mt-1.5 flex items-center justify-between gap-1">
                          <div className="leading-none">
                            <span className="block text-[9.5px] font-black text-[#0F172A] tabular-nums">
                              Rs.{prod.sellingPrice}
                            </span>
                            {prod.mrp > prod.sellingPrice && (
                              <span className="block text-[7.5px] text-[#94A3B8] line-through tabular-nums">
                                Rs.{prod.mrp}
                              </span>
                            )}
                          </div>

                          {qty === 0 ? (
                            <button
                              type="button"
                              onClick={() => addItem(prod.id)}
                              className="px-1.5 py-0.5 rounded-md border border-[#27A98C] text-[#157A64] bg-[#F0FAF7] text-[8.5px] font-black hover:bg-[#27A98C] hover:text-white transition-colors"
                            >
                              ADD
                            </button>
                          ) : (
                            <div className="flex items-center gap-0.5 bg-[#27A98C] text-white rounded-md px-1 py-0.5">
                              <button type="button" onClick={() => removeItem(prod.id)} aria-label="Remove one">
                                <Minus size={8} strokeWidth={3} />
                              </button>
                              <span className="text-[8.5px] font-black min-w-[10px] text-center tabular-nums">
                                {qty}
                              </span>
                              <button type="button" onClick={() => addItem(prod.id)} aria-label="Add one">
                                <Plus size={8} strokeWidth={3} />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Floating Interactive Cart Bar inside the phone */}
          {cartSummary.qty > 0 && (
            <div className="absolute bottom-3 left-3 right-3 rounded-2xl bg-[#157A64] text-white px-3.5 py-2.5 flex items-center justify-between shadow-lg z-30">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-white/15 flex items-center justify-center">
                  <ShoppingBag size={13} />
                </div>
                <div className="leading-tight">
                  <p className="text-[9.5px] font-bold opacity-90">{cartSummary.qty} item(s)</p>
                  <p className="text-[11px] font-black tabular-nums">Rs. {cartSummary.total}</p>
                </div>
              </div>
              <span className="text-[10px] font-black">15 min delivery &rarr;</span>
            </div>
          )}

          {/* Tiny Home indicator bar */}
          <div className="h-3.5 bg-white flex items-center justify-center">
            <span className="w-24 h-1 rounded-full bg-[#CBD5E1]" />
          </div>
        </div>
      </div>

      {/* Tiny helper hint below phone */}
      <p className="mt-4 text-center text-[12px] font-semibold text-[#64748B]">
        Interactive preview &middot; real Gozi catalog &amp; prices. Tap <strong className="text-[#157A64]">ADD</strong> to try it!
      </p>
    </div>
  );
};
