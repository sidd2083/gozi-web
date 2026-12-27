'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Bike,
  CheckCircle2,
  Loader2,
  Save,
  UtensilsCrossed,
  ShoppingBag,
  AlertCircle,
} from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { invalidateCache } from '@/lib/cacheLayer';
import { recordWrite, trackedQuery } from '@/lib/perfMonitor';
import {
  calculateVerticalDeliveryPricing,
  DEFAULT_DELIVERY_PRICING,
  normalizeDeliveryPricingConfig,
  type DeliveryPricingConfig,
} from '@/lib/pricingEngine';

const SAMPLE_DISTANCES = [0.5, 1, 1.5, 2, 2.5, 3, 4];

export const DeliveryPricingCard: React.FC = () => {
  const [cfg, setCfg] = useState<DeliveryPricingConfig>(DEFAULT_DELIVERY_PRICING);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [previewSubtotal, setPreviewSubtotal] = useState(250);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const snap = await getDoc(doc(db, 'settings', 'deliveryPricing'));
        if (active && snap.exists()) {
          setCfg(normalizeDeliveryPricingConfig(snap.data() as Partial<DeliveryPricingConfig>));
        }
      } catch (e: any) {
        if (active) setError(e?.message || 'Failed to load delivery pricing settings.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const updateField = (key: keyof DeliveryPricingConfig, raw: string) => {
    const num = Number(raw);
    setCfg((prev) => ({
      ...prev,
      [key]: raw === '' ? 0 : Number.isFinite(num) ? Math.max(0, num) : prev[key],
    }));
    setSaved(false);
    setError('');
  };

  const handleSave = async () => {
    if (cfg.maxValidDistanceKm < 1) {
      setError('Max valid GPS distance must be at least 1 km.');
      return;
    }
    if (cfg.fallbackDistanceKm <= 0) {
      setError('Fallback distance must be greater than 0 km.');
      return;
    }
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const normalized = normalizeDeliveryPricingConfig(cfg);
      const payload = {
        ...normalized,
        updatedAt: new Date().toISOString(),
      };
      await setDoc(doc(db, 'settings', 'deliveryPricing'), payload, { merge: true });
      recordWrite('settings:deliveryPricing', 1);
      invalidateCache('deliveryPricing');
      setCfg(payload);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (e: any) {
      setError(e?.message || 'Could not save delivery pricing.');
    } finally {
      setSaving(false);
    }
  };

  const previewRows = useMemo(
    () =>
      SAMPLE_DISTANCES.map((km) => ({
        km,
        food: calculateVerticalDeliveryPricing({
          vertical: 'food',
          itemSubtotal: previewSubtotal,
          distanceKm: km,
          config: cfg,
        }),
        grocery: calculateVerticalDeliveryPricing({
          vertical: 'grocery',
          itemSubtotal: previewSubtotal,
          distanceKm: km,
          config: cfg,
        }),
      })),
    [cfg, previewSubtotal]
  );

  return (
    <div className="bg-white border border-gray-200/80 rounded-3xl p-6 shadow-sm space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bike size={18} className="text-emerald-600" />
          <div>
            <h3 className="text-sm font-black text-gray-900">
              Dynamic Delivery Pricing (Fractional km, Half-Up NPR Rounding)
            </h3>
            <p className="text-[11px] text-gray-500">
              Applies immediately to new orders without an app update. Existing orders keep their saved snapshot.
            </p>
          </div>
        </div>
        {cfg.updatedAt && (
          <span className="text-[10px] font-bold text-gray-400">
            Updated {new Date(cfg.updatedAt).toLocaleString()}
          </span>
        )}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-gray-500 py-4">
          <Loader2 size={14} className="animate-spin" /> Loading pricing rules...
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* FOOD RULES */}
            <div className="rounded-2xl border border-orange-200 bg-orange-50/40 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-black text-orange-900">
                <UtensilsCrossed size={14} className="text-orange-600" />
                <span>Food Delivery Formula</span>
              </div>
              <p className="text-[11px] text-orange-800/80">
                Rs. {cfg.foodFirstKmFee} (1st km) + max(0, km − 1) × Rs. {cfg.foodAdditionalKmFee}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <Field
                  label="1st km Fee (Rs.)"
                  value={cfg.foodFirstKmFee}
                  onChange={(v) => updateField('foodFirstKmFee', v)}
                />
                <Field
                  label="Per Add'l km (Rs.)"
                  value={cfg.foodAdditionalKmFee}
                  onChange={(v) => updateField('foodAdditionalKmFee', v)}
                />
                <Field
                  label="Free Delivery ≥ (Rs.)"
                  value={cfg.foodFreeDeliveryThreshold}
                  onChange={(v) => updateField('foodFreeDeliveryThreshold', v)}
                />
                <Field
                  label="Small Order < (Rs.)"
                  value={cfg.foodSmallOrderThreshold}
                  onChange={(v) => updateField('foodSmallOrderThreshold', v)}
                />
                <Field
                  label="Small Order Fee (Rs.)"
                  value={cfg.foodSmallOrderCharge}
                  onChange={(v) => updateField('foodSmallOrderCharge', v)}
                />
              </div>
            </div>

            {/* GROCERY RULES */}
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-black text-emerald-900">
                <ShoppingBag size={14} className="text-emerald-600" />
                <span>Grocery Delivery Formula</span>
              </div>
              <p className="text-[11px] text-emerald-800/80">
                Rs. {cfg.groceryFirstKmFee} (1st km) + max(0, km − 1) × Rs. {cfg.groceryAdditionalKmFee}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <Field
                  label="1st km Fee (Rs.)"
                  value={cfg.groceryFirstKmFee}
                  onChange={(v) => updateField('groceryFirstKmFee', v)}
                />
                <Field
                  label="Per Add'l km (Rs.)"
                  value={cfg.groceryAdditionalKmFee}
                  onChange={(v) => updateField('groceryAdditionalKmFee', v)}
                />
                <Field
                  label="Free Delivery ≥ (Rs.)"
                  value={cfg.groceryFreeDeliveryThreshold}
                  onChange={(v) => updateField('groceryFreeDeliveryThreshold', v)}
                />
                <Field
                  label="Small Order < (Rs.)"
                  value={cfg.grocerySmallOrderThreshold}
                  onChange={(v) => updateField('grocerySmallOrderThreshold', v)}
                />
                <Field
                  label="Small Order Fee (Rs.)"
                  value={cfg.grocerySmallOrderCharge}
                  onChange={(v) => updateField('grocerySmallOrderCharge', v)}
                />
              </div>
            </div>
          </div>

          {/* Safety GPS Settings */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-gray-50 border border-gray-200/80 rounded-2xl p-4">
            <Field
              label="Max Valid Distance (km)"
              value={cfg.maxValidDistanceKm}
              step="0.5"
              onChange={(v) => updateField('maxValidDistanceKm', v)}
            />
            <Field
              label="GPS Fallback Distance (km)"
              value={cfg.fallbackDistanceKm}
              step="0.1"
              onChange={(v) => updateField('fallbackDistanceKm', v)}
            />
            <div className="col-span-2 sm:col-span-1 flex items-end">
              <div className="w-full">
                <label className="text-[10px] font-bold text-gray-500 uppercase block mb-1">
                  Preview Cart Subtotal (Rs.)
                </label>
                <input
                  type="number"
                  min={0}
                  value={previewSubtotal}
                  onChange={(e) => setPreviewSubtotal(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold"
                />
              </div>
            </div>
          </div>

          {/* Live Preview Matrix */}
          <div className="border border-gray-200 rounded-2xl overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 border-b text-[10px] uppercase text-gray-500">
                <tr>
                  <th className="px-3 py-2">Distance</th>
                  <th className="px-3 py-2">Food Raw → Payable</th>
                  <th className="px-3 py-2">Food Small-Order</th>
                  <th className="px-3 py-2">Grocery Raw → Payable</th>
                  <th className="px-3 py-2">Grocery Small-Order</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {previewRows.map(({ km, food, grocery }) => (
                  <tr key={km}>
                    <td className="px-3 py-2 font-black text-gray-900">{km} km</td>
                    <td className="px-3 py-2 font-semibold text-gray-700">
                      Rs. {food.rawDeliveryFee.toFixed(2)} →{' '}
                      <span className="font-black text-orange-700">
                        {food.isFreeDeliveryByThreshold ? 'FREE' : `Rs. ${food.deliveryFee}`}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-gray-600">
                      {food.smallOrderCharge > 0 ? `+Rs. ${food.smallOrderCharge}` : 'Rs. 0'}
                    </td>
                    <td className="px-3 py-2 font-semibold text-gray-700">
                      Rs. {grocery.rawDeliveryFee.toFixed(2)} →{' '}
                      <span className="font-black text-emerald-700">
                        {grocery.isFreeDeliveryByThreshold ? 'FREE' : `Rs. ${grocery.deliveryFee}`}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-gray-600">
                      {grocery.smallOrderCharge > 0 ? `+Rs. ${grocery.smallOrderCharge}` : 'Rs. 0'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-[11px] text-gray-500">
            Note: Small-order charges are kept strictly separate from delivery fees. Free delivery removes the delivery charge only.
          </p>

          {error && (
            <div className="flex items-center gap-2 text-xs font-bold text-red-700 bg-red-50 border border-red-200 px-3 py-2 rounded-xl">
              <AlertCircle size={14} />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center gap-3">
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-1.5 px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition disabled:opacity-50"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              <span>Save Delivery Pricing</span>
            </button>
            {saved && (
              <span className="text-xs text-emerald-700 font-bold flex items-center gap-1">
                <CheckCircle2 size={14} /> Saved live to Firestore
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
};

const Field: React.FC<{
  label: string;
  value: number;
  step?: string;
  onChange: (val: string) => void;
}> = ({ label, value, step = '1', onChange }) => (
  <div>
    <label className="text-[10px] font-bold text-gray-600 uppercase block mb-1">{label}</label>
    <input
      type="number"
      min={0}
      step={step}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:ring-2 focus:ring-emerald-500 outline-none"
    />
  </div>
);
