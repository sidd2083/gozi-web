'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Store,
  Plus,
  Phone,
  MapPin,
  Clock,
  Search,
  CheckCircle,
  XCircle,
  ArrowRight,
  Layers,
  Package,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useGlobalLoading } from '@/lib/loadingBar';
import { formatRs, toSafeNumber, toSafePositiveInt } from '@/lib/numberUtils';
import { getNextShopNumber } from '@/services/counterService';
import {
  generateTempPassword,
  normalizeLoginId,
  provisionShopAuthAccount,
} from '@/services/shopAuthService';
import { Category, Product, Shop, ShopStockEntry } from '@/types';
import { ShopMapPicker } from './ShopMapPicker';
import { ShopDetailView } from './ShopDetailView';

export const ShopsModule: React.FC = () => {
  const { withLoading } = useGlobalLoading();

  const [shops, setShops] = useState<Shop[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedShop, setSelectedShop] = useState<Shop | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Add / Edit Shop Modal
  const [showShopForm, setShowShopForm] = useState(false);
  const [editingShop, setEditingShop] = useState<Shop | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Form Fields
  const [nameInput, setNameInput] = useState('');
  const [ownerNameInput, setOwnerNameInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('+977 98');
  const [openTimeInput, setOpenTimeInput] = useState('06:00');
  const [closeTimeInput, setCloseTimeInput] = useState('23:00');
  const [isOpenInput, setIsOpenInput] = useState(true);
  const [isAcceptingInput, setIsAcceptingInput] = useState(true);
  const [isActiveInput, setIsActiveInput] = useState(true);
  const [latInput, setLatInput] = useState(27.4287);
  const [lngInput, setLngInput] = useState(85.0331);
  const [addressInput, setAddressInput] = useState('School Road, Hetauda-4');
  const [landmarkInput, setLandmarkInput] = useState('');
  const [operationalZoneInput, setOperationalZoneInput] = useState('Hetauda Core');
  const [prepTimeInput, setPrepTimeInput] = useState('10');
  const [loginIdInput, setLoginIdInput] = useState('');
  const [tempPasswordInput, setTempPasswordInput] = useState('');
  const [provisionedNotice, setProvisionedNotice] = useState<{
    shopName: string;
    loginId: string;
    password: string;
  } | null>(null);
  const [assignedCategoriesInput, setAssignedCategoriesInput] = useState<string[]>([]);
  const [assignedProductIdsInput, setAssignedProductIdsInput] = useState<string[]>([]);
  const [productPickerSearch, setProductPickerSearch] = useState('');
  const [platformFeePercentInput, setPlatformFeePercentInput] = useState<string>('10');
  const [platformFeeFlatInput, setPlatformFeeFlatInput] = useState<string>('0');

  // Inline New Category Creation
  const [inlineCategoryName, setInlineCategoryName] = useState('');
  const [creatingInlineCat, setCreatingInlineCat] = useState(false);

  useEffect(() => {
    const unsubShops = onSnapshot(collection(db, 'shops'), (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Shop, 'id'>),
      })) as Shop[];
      list.sort((a, b) => toSafeNumber(b.grossSales, 0) - toSafeNumber(a.grossSales, 0));
      setShops(list);
    });

    const unsubCats = onSnapshot(collection(db, 'categories'), (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Category, 'id'>),
      })) as Category[];
      list.sort((a, b) => a.name.localeCompare(b.name));
      setCategories(list);
    });

    const unsubProds = onSnapshot(collection(db, 'products'), (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Product, 'id'>),
      })) as Product[];
      list.sort((a, b) => a.name.localeCompare(b.name));
      setProducts(list);
    });

    return () => {
      unsubShops();
      unsubCats();
      unsubProds();
    };
  }, []);

  // Handle browser back button when full-page ShopDetailView is open
  useEffect(() => {
    if (!selectedShop) return;
    window.history.pushState({ goziShopDetail: selectedShop.id }, '');
    const handlePop = () => {
      setSelectedShop(null);
    };
    window.addEventListener('popstate', handlePop);
    return () => {
      window.removeEventListener('popstate', handlePop);
    };
  }, [selectedShop]);

  const handleOpenAdd = () => {
    setEditingShop(null);
    setNameInput('');
    setOwnerNameInput('');
    setPhoneInput('+977 98');
    setOpenTimeInput('06:00');
    setCloseTimeInput('23:00');
    setIsOpenInput(true);
    setIsAcceptingInput(true);
    setIsActiveInput(true);
    setLatInput(27.4287);
    setLngInput(85.0331);
    setAddressInput('School Road, Hetauda-4');
    setLandmarkInput('');
    setOperationalZoneInput('Hetauda Core');
    setPrepTimeInput('10');
    setLoginIdInput(`shop_${Math.floor(100 + Math.random() * 900)}`);
    setTempPasswordInput(generateTempPassword());
    setAssignedCategoriesInput([]);
    setAssignedProductIdsInput([]);
    setProductPickerSearch('');
    setPlatformFeePercentInput('10');
    setPlatformFeeFlatInput('0');
    setShowShopForm(true);
  };

  const handleOpenEdit = (shop: Shop) => {
    setEditingShop(shop);
    setNameInput(shop.name || '');
    setOwnerNameInput(shop.ownerName || '');
    setPhoneInput(shop.phone || '+977 98');
    setOpenTimeInput(shop.openTime || '06:00');
    setCloseTimeInput(shop.closeTime || '23:00');
    setIsOpenInput(shop.isOpen ?? true);
    setIsAcceptingInput(shop.isAcceptingOrders ?? true);
    setIsActiveInput(shop.isActive ?? true);
    setLatInput(toSafeNumber(shop.latitude, 27.4287));
    setLngInput(toSafeNumber(shop.longitude, 85.0331));
    setAddressInput(shop.address || '');
    setLandmarkInput(shop.landmark || '');
    setOperationalZoneInput(shop.operationalZone || 'Hetauda Core');
    setPrepTimeInput(String(toSafePositiveInt(shop.prepTimeMinutes, 10)));
    setLoginIdInput(shop.loginId || '');
    setTempPasswordInput('');
    setAssignedCategoriesInput(shop.assignedCategories || []);
    setAssignedProductIdsInput(shop.assignedProductIds || []);
    setProductPickerSearch('');
    setPlatformFeePercentInput(String(toSafeNumber(shop.platformFeePercent, 10)));
    setPlatformFeeFlatInput(String(toSafeNumber(shop.platformFeeFlat, 0)));
    setShowShopForm(true);
  };

  const handleCreateInlineCategory = async () => {
    const trimmed = inlineCategoryName.trim();
    if (!trimmed) return;
    setCreatingInlineCat(true);
    try {
      await withLoading(async () => {
        const slug = trimmed
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '');
        const catId = `cat-${slug}-${Date.now().toString().slice(-4)}`;
        const now = new Date().toISOString();
        await setDoc(doc(db, 'categories', catId), {
          id: catId,
          name: trimmed,
          slug,
          sectionId: 'sec-grocery',
          sectionName: 'Grocery & Kitchen',
          imageUrl: '',
          subCategories: [],
          displayOrder: categories.length + 1,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        });
        setAssignedCategoriesInput((prev) => [...prev, catId]);
        setInlineCategoryName('');
      });
    } finally {
      setCreatingInlineCat(false);
    }
  };

  const handleSaveShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim() || !ownerNameInput.trim() || !phoneInput.trim()) {
      alert('Shop Name, Owner Name, and Phone Number are required.');
      return;
    }

    setIsSaving(true);
    try {
      await withLoading(async () => {
        const now = new Date().toISOString();
        const feePercent = toSafeNumber(platformFeePercentInput, 10);
        const feeFlat = toSafeNumber(platformFeeFlatInput, 0);

        // Build initial shopStock map for assigned products and assigned category products
        const catSet = new Set(assignedCategoriesInput);
        const prodSet = new Set(assignedProductIdsInput);
        const existingStock: Record<string, ShopStockEntry> = {
          ...(editingShop?.shopStock || {}),
        };

        for (const p of products) {
          if (catSet.has(p.categoryId) || prodSet.has(p.id)) {
            if (!existingStock[p.id]) {
              existingStock[p.id] = {
                inStock: p.inStock !== false,
                stockCount: toSafePositiveInt(p.stockQuantity, 20) || 20,
                priceOverride: null,
                updatedAt: now,
              };
            }
          }
        }

        if (editingShop) {
          await updateDoc(doc(db, 'shops', editingShop.id), {
            name: nameInput.trim(),
            ownerName: ownerNameInput.trim(),
            phone: phoneInput.trim(),
            openTime: openTimeInput,
            closeTime: closeTimeInput,
            isOpen: isOpenInput,
            isAcceptingOrders: isAcceptingInput,
            isActive: isActiveInput,
            latitude: toSafeNumber(latInput, 27.4287),
            longitude: toSafeNumber(lngInput, 85.0331),
            address: addressInput.trim(),
            landmark: landmarkInput.trim(),
            operationalZone: operationalZoneInput.trim() || 'Hetauda Core',
            prepTimeMinutes: toSafePositiveInt(prepTimeInput, 10),
            assignedCategories: assignedCategoriesInput,
            assignedProductIds: assignedProductIdsInput,
            shopStock: existingStock,
            platformFeePercent: feePercent,
            platformFeeFlat: feeFlat,
            updatedAt: now,
          });
          if (!editingShop.authUid && loginIdInput.trim() && tempPasswordInput.trim()) {
            const creds = await provisionShopAuthAccount({
              shopId: editingShop.id,
              loginId: loginIdInput,
              password: tempPasswordInput,
              isActive: isActiveInput,
            });
            setProvisionedNotice({
              shopName: nameInput.trim(),
              loginId: creds.loginId,
              password: tempPasswordInput,
            });
          }
        } else {
          if (!loginIdInput.trim() || tempPasswordInput.length < 6) {
            throw new Error('Shop Login ID and a temporary password (min 6 chars) are required.');
          }
          const shopNumber = await getNextShopNumber();
          const shopId = `shop-${Date.now()}`;
          const newShop: Shop = {
            id: shopId,
            shopNumber,
            name: nameInput.trim(),
            ownerName: ownerNameInput.trim(),
            phone: phoneInput.trim(),
            openTime: openTimeInput,
            closeTime: closeTimeInput,
            isOpen: isOpenInput,
            isAcceptingOrders: isAcceptingInput,
            isActive: isActiveInput,
            latitude: toSafeNumber(latInput, 27.4287),
            longitude: toSafeNumber(lngInput, 85.0331),
            address: addressInput.trim(),
            landmark: landmarkInput.trim(),
            operationalZone: operationalZoneInput.trim() || 'Hetauda Core',
            prepTimeMinutes: toSafePositiveInt(prepTimeInput, 10),
            loginId: normalizeLoginId(loginIdInput),
            assignedCategories: assignedCategoriesInput,
            assignedProductIds: assignedProductIdsInput,
            shopStock: existingStock,
            platformFeePercent: feePercent,
            platformFeeFlat: feeFlat,
            grossSales: 0,
            completedOrders: 0,
            cancelledOrders: 0,
            platformFeesOwed: 0,
            pendingPayout: 0,
            totalPaidOut: 0,
            payoutHistory: [],
            createdAt: now,
            updatedAt: now,
          };
          await setDoc(doc(db, 'shops', shopId), newShop);
          const creds = await provisionShopAuthAccount({
            shopId,
            loginId: loginIdInput,
            password: tempPasswordInput,
            isActive: isActiveInput,
          });
          setProvisionedNotice({
            shopName: newShop.name,
            loginId: creds.loginId,
            password: tempPasswordInput,
          });
        }

        setShowShopForm(false);
      });
    } catch (err: any) {
      alert(err?.message || 'Failed to save shop');
    } finally {
      setIsSaving(false);
    }
  };

  const filteredMasterProducts = useMemo(() => {
    const q = productPickerSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 40);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.categoryName || '').toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [products, productPickerSearch]);

  const filteredShops = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return shops;
    return shops.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        (s.address || '').toLowerCase().includes(q) ||
        (s.shopNumber || '').toLowerCase().includes(q)
    );
  }, [shops, searchQuery]);

  // Full-Page Shop Detail View
  if (selectedShop) {
    return (
      <>
        <ShopDetailView
          shop={selectedShop}
          categories={categories}
          products={products}
          onBack={() => setSelectedShop(null)}
          onEditShop={(s) => handleOpenEdit(s)}
        />
        {showShopForm && renderShopFormModal()}
      </>
    );
  }

  function renderShopFormModal() {
    return (
      <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
        <form
          onSubmit={handleSaveShop}
          className="bg-white rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-5 shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <h3 className="text-lg font-black text-slate-900">
              {editingShop ? `Edit Shop: ${editingShop.name}` : 'Add New Partner Shop'}
            </h3>
            <button
              type="button"
              onClick={() => setShowShopForm(false)}
              className="p-1.5 rounded-lg hover:bg-gray-100 text-slate-500"
            >
              <X size={18} />
            </button>
          </div>

          {/* Basic Info */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Shop Name *
              </label>
              <input
                type="text"
                required
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="e.g. Hetauda Mart"
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Owner Name *
              </label>
              <input
                type="text"
                required
                value={ownerNameInput}
                onChange={(e) => setOwnerNameInput(e.target.value)}
                placeholder="e.g. Ramesh Adhikari"
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Phone Number *
              </label>
              <input
                type="text"
                required
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="+977 98XXXXXXXX"
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              />
            </div>
          </div>

          {/* Hours, Status & Fees */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Open Time
              </label>
              <input
                type="time"
                value={openTimeInput}
                onChange={(e) => setOpenTimeInput(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Close Time
              </label>
              <input
                type="time"
                value={closeTimeInput}
                onChange={(e) => setCloseTimeInput(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Platform Fee (%)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={platformFeePercentInput}
                onChange={(e) => setPlatformFeePercentInput(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Flat Fee / Order (Rs.)
              </label>
              <input
                type="number"
                min={0}
                value={platformFeeFlatInput}
                onChange={(e) => setPlatformFeeFlatInput(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={isOpenInput}
                onChange={(e) => setIsOpenInput(e.target.checked)}
                className="w-4 h-4 accent-[#25A689]"
              />
              Shop is Currently Open
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={isAcceptingInput}
                onChange={(e) => setIsAcceptingInput(e.target.checked)}
                className="w-4 h-4 accent-[#25A689]"
              />
              Accepting New Orders
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={isActiveInput}
                onChange={(e) => setIsActiveInput(e.target.checked)}
                className="w-4 h-4 accent-[#25A689]"
              />
              Shop Account Active
            </label>
          </div>

          {/* Operational Zone, Prep Time & Independent Shop Login Credentials */}
          <div className="p-4 rounded-2xl bg-emerald-50/50 border border-emerald-200 space-y-3">
            <p className="text-xs font-black text-emerald-900">
              Operational Zone &amp; Shop Portal Account (Firebase Auth — Password is never stored in Firestore)
            </p>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Operational Zone
                </label>
                <input
                  type="text"
                  value={operationalZoneInput}
                  onChange={(e) => setOperationalZoneInput(e.target.value)}
                  placeholder="e.g. Hetauda Core"
                  className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Avg Prep Time (min)
                </label>
                <input
                  type="number"
                  min={2}
                  max={60}
                  value={prepTimeInput}
                  onChange={(e) => setPrepTimeInput(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Shop Login ID {editingShop?.authUid ? '(Provisioned)' : '*'}
                </label>
                <input
                  type="text"
                  disabled={!!editingShop?.authUid}
                  required={!editingShop}
                  value={loginIdInput}
                  onChange={(e) => setLoginIdInput(e.target.value)}
                  placeholder="e.g. hetauda_mart"
                  className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm bg-white font-mono disabled:bg-slate-100"
                />
              </div>
              {(!editingShop || !editingShop.authUid) && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Temp Password *
                  </label>
                  <div className="flex gap-1">
                    <input
                      type="text"
                      required={!editingShop}
                      value={tempPasswordInput}
                      onChange={(e) => setTempPasswordInput(e.target.value)}
                      placeholder="Min 6 chars"
                      className="w-full px-2.5 py-2 border border-gray-200 rounded-xl text-sm bg-white font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setTempPasswordInput(generateTempPassword())}
                      className="px-2 py-1 rounded-xl bg-slate-900 text-white text-[10px] font-bold shrink-0"
                    >
                      Gen
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Exact Location & Interactive Map Pin */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Street / Ward Address *
                </label>
                <input
                  type="text"
                  required
                  value={addressInput}
                  onChange={(e) => setAddressInput(e.target.value)}
                  placeholder="School Road, Hetauda-4"
                  className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Landmark (Optional)
                </label>
                <input
                  type="text"
                  value={landmarkInput}
                  onChange={(e) => setLandmarkInput(e.target.value)}
                  placeholder="Opposite Huprachaur Ground"
                  className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Latitude
                </label>
                <input
                  type="number"
                  step="any"
                  value={latInput}
                  onChange={(e) => setLatInput(toSafeNumber(e.target.value, 27.4287))}
                  className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm bg-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Longitude
                </label>
                <input
                  type="number"
                  step="any"
                  value={lngInput}
                  onChange={(e) => setLngInput(toSafeNumber(e.target.value, 85.0331))}
                  className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm bg-white font-mono"
                />
              </div>
            </div>

            <ShopMapPicker
              latitude={latInput}
              longitude={lngInput}
              onChange={(lat, lng) => {
                setLatInput(lat);
                setLngInput(lng);
              }}
            />
          </div>

          {/* Assign Categories + Inline Create */}
          <div className="p-4 rounded-2xl border border-gray-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Layers size={15} className="text-[#25A689]" />
                <span className="text-xs font-black text-slate-900">
                  Assign Categories ({assignedCategoriesInput.length} selected)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={inlineCategoryName}
                  onChange={(e) => setInlineCategoryName(e.target.value)}
                  placeholder="New category name..."
                  className="px-2.5 py-1 text-xs border border-gray-200 rounded-lg"
                />
                <button
                  type="button"
                  disabled={creatingInlineCat || !inlineCategoryName.trim()}
                  onClick={handleCreateInlineCategory}
                  className="px-2.5 py-1 text-xs font-bold rounded-lg bg-slate-900 text-white disabled:opacity-50"
                >
                  {creatingInlineCat ? 'Adding...' : '+ Create'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
              {categories.map((cat) => {
                const selected = assignedCategoriesInput.includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() =>
                      setAssignedCategoriesInput((prev) =>
                        selected ? prev.filter((id) => id !== cat.id) : [...prev, cat.id]
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                      selected
                        ? 'bg-[#25A689] text-white border-[#25A689]'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    {cat.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Assign Individual Master Products */}
          <div className="p-4 rounded-2xl border border-gray-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Package size={15} className="text-[#F26A1B]" />
                <span className="text-xs font-black text-slate-900">
                  Assign Individual Products ({assignedProductIdsInput.length} selected)
                </span>
              </div>
              <input
                type="text"
                value={productPickerSearch}
                onChange={(e) => setProductPickerSearch(e.target.value)}
                placeholder="Search master products..."
                className="px-2.5 py-1 text-xs border border-gray-200 rounded-lg w-52"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
              {filteredMasterProducts.map((p) => {
                const checked = assignedProductIdsInput.includes(p.id);
                return (
                  <label
                    key={p.id}
                    className={`flex items-center justify-between p-2 rounded-lg border text-xs cursor-pointer ${
                      checked
                        ? 'bg-orange-50 border-[#F26A1B]'
                        : 'bg-white border-gray-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setAssignedProductIdsInput((prev) =>
                            checked ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                          )
                        }
                        className="accent-[#F26A1B]"
                      />
                      <span className="font-bold text-slate-800 truncate">{p.name}</span>
                    </div>
                    <span className="text-slate-500 font-semibold shrink-0 ml-2">
                      {formatRs(p.sellingPrice)}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <button
              type="button"
              onClick={() => setShowShopForm(false)}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-[#25A689] text-white disabled:opacity-60"
            >
              {isSaving ? 'Saving...' : editingShop ? 'Update Shop' : 'Create Shop'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {provisionedNotice && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-300 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <p className="font-black text-emerald-900">
              Shop Portal Account Created for {provisionedNotice.shopName}
            </p>
            <p className="text-emerald-800 mt-0.5 font-mono">
              Login ID: <strong>{provisionedNotice.loginId}</strong> | Temporary Password:{' '}
              <strong>{provisionedNotice.password}</strong> (Copy now — passwords are not stored in Firestore)
            </p>
          </div>
          <button
            onClick={() => setProvisionedNotice(null)}
            className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-900">
            Partner Shops & Master Catalog Mapping
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Assign categories or individual products from the Master Catalog to nearby partner shops.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search shops..."
              className="pl-8 pr-3 py-2 border border-gray-200 rounded-xl text-xs bg-white w-52"
            />
          </div>
          <button
            onClick={handleOpenAdd}
            className="px-4 py-2 rounded-xl bg-[#25A689] hover:bg-[#1e8c73] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm"
          >
            <Plus size={16} />
            Add Shop
          </button>
        </div>
      </div>

      {/* Shops Grid */}
      {filteredShops.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-200 p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-[#25A689] flex items-center justify-center mx-auto">
            <Store size={24} />
          </div>
          <h3 className="text-base font-black text-slate-900">No Partner Shops Added Yet</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Add your local Hetauda grocery, stationery, tech, or essentials shops and assign categories or products from your Master Catalog.
          </p>
          <button
            onClick={handleOpenAdd}
            className="px-4 py-2 rounded-xl bg-[#25A689] text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Plus size={15} />
            Add First Shop
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredShops.map((shop) => {
            const catCount = shop.assignedCategories?.length || 0;
            const prodCount = shop.assignedProductIds?.length || 0;
            return (
              <div
                key={shop.id}
                onClick={() => setSelectedShop(shop)}
                className="bg-white rounded-2xl border border-gray-200 p-5 hover:border-[#25A689] hover:shadow-md transition-all cursor-pointer space-y-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 text-[#25A689] flex items-center justify-center shrink-0">
                      <Store size={20} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-black text-slate-900 truncate">
                        {shop.name}
                      </h3>
                      <p className="text-[11px] text-slate-500 font-medium truncate">
                        {shop.ownerName} • {shop.shopNumber || 'SHOP'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full shrink-0 ${
                      shop.isActive && shop.isOpen
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {!shop.isActive ? 'Suspended' : shop.isOpen ? 'Open' : 'Closed'}
                  </span>
                </div>

                <div className="space-y-1.5 text-xs text-slate-600">
                  <div className="flex items-center gap-1.5">
                    <MapPin size={13} className="text-[#F26A1B] shrink-0" />
                    <span className="truncate">{shop.address}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Clock size={13} className="text-slate-400 shrink-0" />
                    <span>
                      {shop.openTime} - {shop.closeTime}
                    </span>
                    <span className="mx-1">•</span>
                    <Phone size={13} className="text-slate-400 shrink-0" />
                    <span>{shop.phone}</span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-gray-100 text-center">
                  <div>
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Gross Sales</p>
                    <p className="text-xs font-black text-slate-900">
                      {formatRs(shop.grossSales)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Pending</p>
                    <p className="text-xs font-black text-amber-700">
                      {formatRs(shop.pendingPayout)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Orders</p>
                    <p className="text-xs font-black text-emerald-700">
                      {toSafePositiveInt(shop.completedOrders, 0)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-gray-100 text-[11px] font-bold text-slate-600">
                  <span>
                    {catCount} Categories • {prodCount} Direct Items
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#25A689]">
                    Open Shop <ArrowRight size={13} />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showShopForm && renderShopFormModal()}
    </div>
  );
};
