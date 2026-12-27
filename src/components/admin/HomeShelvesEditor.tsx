'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Edit2,
  Eye,
  EyeOff,
  Package,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Category, HomeShelf, Product } from '@/types';
import { bumpCatalogVersionAndPublishBundle } from '@/services/catalogBundleService';

interface HomeShelvesEditorProps {
  categories: Category[];
}

export const HomeShelvesEditor: React.FC<HomeShelvesEditorProps> = ({ categories }) => {
  const [shelves, setShelves] = useState<HomeShelf[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Selected shelf for product management
  const [activeShelfId, setActiveShelfId] = useState<string | null>(null);
  const [prodSearch, setProdSearch] = useState('');
  const [prodCatFilter, setProdCatFilter] = useState('all');

  // Create / edit shelf modal
  const [showShelfModal, setShowShelfModal] = useState(false);
  const [editingShelf, setEditingShelf] = useState<HomeShelf | null>(null);
  const [titleInput, setTitleInput] = useState('');
  const [subtitleInput, setSubtitleInput] = useState('');
  const [linkedCatInput, setLinkedCatInput] = useState('');

  // Single one-shot read of settings/homeShelves + products (0 persistent listeners!)
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [shelfSnap, prodSnap] = await Promise.all([
          getDoc(doc(db, 'settings', 'homeShelves')),
          getDocs(collection(db, 'products')),
        ]);
        if (!active) return;

        const loadedShelves = Array.isArray(shelfSnap.data()?.shelves)
          ? ([...shelfSnap.data()!.shelves] as HomeShelf[]).sort(
              (a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999)
            )
          : [];
        const loadedProds = prodSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
          .filter((p) => !p.isHidden)
          .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

        setShelves(loadedShelves);
        setProducts(loadedProds);
        if (loadedShelves.length > 0) setActiveShelfId(loadedShelves[0].id);
      } catch (err: any) {
        if (active) setStatusMsg(`Error loading shelves: ${err?.message || 'Unknown error'}`);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => map.set(p.id, p));
    return map;
  }, [products]);

  const activeShelf = useMemo(
    () => shelves.find((s) => s.id === activeShelfId) || null,
    [shelves, activeShelfId]
  );

  const activeShelfProducts = useMemo(() => {
    if (!activeShelf) return [];
    return activeShelf.productIds
      .map((id) => productById.get(id))
      .filter((p): p is Product => Boolean(p));
  }, [activeShelf, productById]);

  const activeIdSet = useMemo(
    () => new Set(activeShelf?.productIds || []),
    [activeShelf]
  );

  const pickerProducts = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    return products
      .filter((p) => {
        if (prodCatFilter !== 'all' && p.categoryId !== prodCatFilter) return false;
        if (!q) return true;
        return (
          (p.name || '').toLowerCase().includes(q) ||
          (p.categoryName || '').toLowerCase().includes(q) ||
          (p.subCategory || '').toLowerCase().includes(q) ||
          (p.unit || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 60);
  }, [products, prodSearch, prodCatFilter]);

  const markDirty = (next: HomeShelf[]) => {
    setShelves(next.map((s, idx) => ({ ...s, displayOrder: idx + 1 })));
    setDirty(true);
    setStatusMsg(null);
  };

  const handleOpenCreate = () => {
    setEditingShelf(null);
    setTitleInput('');
    setSubtitleInput('');
    setLinkedCatInput('');
    setShowShelfModal(true);
  };

  const handleOpenEdit = (shelf: HomeShelf) => {
    setEditingShelf(shelf);
    setTitleInput(shelf.title);
    setSubtitleInput(shelf.subtitle || '');
    setLinkedCatInput(shelf.linkedCategoryId || '');
    setShowShelfModal(true);
  };

  const handleSaveShelfMeta = () => {
    const cleanTitle = titleInput.trim();
    if (!cleanTitle) return;
    if (editingShelf) {
      markDirty(
        shelves.map((s) =>
          s.id === editingShelf.id
            ? {
                ...s,
                title: cleanTitle,
                subtitle: subtitleInput.trim(),
                linkedCategoryId: linkedCatInput,
              }
            : s
        )
      );
    } else {
      const id = `shelf_${Date.now()}`;
      const created: HomeShelf = {
        id,
        title: cleanTitle,
        subtitle: subtitleInput.trim(),
        linkedCategoryId: linkedCatInput,
        productIds: [],
        displayOrder: shelves.length + 1,
        isActive: true,
      };
      markDirty([...shelves, created]);
      setActiveShelfId(id);
    }
    setShowShelfModal(false);
  };

  const handleMoveShelf = (index: number, dir: 'up' | 'down') => {
    const target = dir === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= shelves.length) return;
    const copy = [...shelves];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    markDirty(copy);
  };

  const handleToggleShelf = (shelfId: string) => {
    markDirty(shelves.map((s) => (s.id === shelfId ? { ...s, isActive: !s.isActive } : s)));
  };

  const handleDeleteShelf = (shelfId: string) => {
    const remaining = shelves.filter((s) => s.id !== shelfId);
    markDirty(remaining);
    if (activeShelfId === shelfId) {
      setActiveShelfId(remaining[0]?.id || null);
    }
  };

  const handleAddProduct = (productId: string) => {
    if (!activeShelf || activeIdSet.has(productId)) return;
    markDirty(
      shelves.map((s) =>
        s.id === activeShelf.id ? { ...s, productIds: [...s.productIds, productId] } : s
      )
    );
  };

  const handleRemoveProduct = (productId: string) => {
    if (!activeShelf) return;
    markDirty(
      shelves.map((s) =>
        s.id === activeShelf.id
          ? { ...s, productIds: s.productIds.filter((id) => id !== productId) }
          : s
      )
    );
  };

  const handleMoveProduct = (index: number, dir: 'up' | 'down') => {
    if (!activeShelf) return;
    const list = [...activeShelf.productIds];
    const target = dir === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= list.length) return;
    const [item] = list.splice(index, 1);
    list.splice(target, 0, item);
    markDirty(
      shelves.map((s) => (s.id === activeShelf.id ? { ...s, productIds: list } : s))
    );
  };

  const handlePublish = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const normalized = shelves.map((s, idx) => ({
        ...s,
        displayOrder: idx + 1,
        productIds: s.productIds.filter((id) => productById.has(id)),
      }));
      await setDoc(doc(db, 'settings', 'homeShelves'), {
        shelves: normalized,
        updatedAt: new Date().toISOString(),
      });
      await bumpCatalogVersionAndPublishBundle();
      setShelves(normalized);
      setDirty(false);
      setStatusMsg('Saved and published to Consumer App.');
    } catch (err: any) {
      setStatusMsg(`Failed to publish: ${err?.message || 'Unknown error'}`);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center text-sm text-gray-500">
        Loading home sections...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Action Bar */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-gray-900">Grocery Home Shelves</h3>
          <p className="text-xs text-gray-500 mt-0.5">
            Choose which horizontal sections appear below categories and which products belong in each.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleOpenCreate}
            className="flex items-center gap-1.5 px-3.5 py-2 border border-gray-300 bg-white hover:bg-gray-50 text-gray-800 text-xs font-semibold rounded-xl transition"
          >
            <Plus size={14} />
            <span>Add Section</span>
          </button>

          <button
            type="button"
            onClick={handlePublish}
            disabled={saving}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl transition text-white ${
              dirty ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-gray-900 hover:bg-black'
            } disabled:opacity-50`}
          >
            <Check size={14} />
            <span>{saving ? 'Publishing...' : dirty ? 'Save & Publish Changes' : 'Published'}</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`px-4 py-2.5 rounded-xl text-xs font-medium border flex items-center justify-between ${
            statusMsg.startsWith('Error') || statusMsg.startsWith('Failed')
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="ml-3 opacity-70 hover:opacity-100">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Main Split Workspace: Left = Sections list | Right = Product editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Section List */}
        <div className="lg:col-span-4 space-y-2">
          {shelves.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-6 text-center text-xs text-gray-500">
              No home sections yet. Click &ldquo;Add Section&rdquo; to create one.
            </div>
          ) : (
            shelves.map((shelf, idx) => {
              const isSelected = shelf.id === activeShelfId;
              const liveCount = shelf.productIds.filter((id) => productById.has(id)).length;
              return (
                <div
                  key={shelf.id}
                  onClick={() => setActiveShelfId(shelf.id)}
                  className={`cursor-pointer bg-white rounded-2xl border p-3.5 transition ${
                    isSelected
                      ? 'border-emerald-600 ring-1 ring-emerald-600/20'
                      : 'border-gray-200 hover:border-gray-300'
                  } ${!shelf.isActive ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-semibold text-gray-400">#{idx + 1}</span>
                        <h4 className="text-sm font-semibold text-gray-900 truncate">{shelf.title}</h4>
                      </div>
                      {shelf.subtitle ? (
                        <p className="text-[11px] text-gray-500 truncate mt-0.5">{shelf.subtitle}</p>
                      ) : null}
                      <p className="text-[11px] text-gray-500 mt-1">
                        {liveCount} product{liveCount === 1 ? '' : 's'}
                        {!shelf.isActive ? ' • Hidden' : ''}
                      </p>
                    </div>

                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleMoveShelf(idx, 'up')}
                        disabled={idx === 0}
                        title="Move up"
                        className="p-1.5 text-gray-400 hover:text-gray-800 disabled:opacity-30 rounded-lg hover:bg-gray-100"
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveShelf(idx, 'down')}
                        disabled={idx === shelves.length - 1}
                        title="Move down"
                        className="p-1.5 text-gray-400 hover:text-gray-800 disabled:opacity-30 rounded-lg hover:bg-gray-100"
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleShelf(shelf.id)}
                        title={shelf.isActive ? 'Hide section' : 'Show section'}
                        className="p-1.5 text-gray-400 hover:text-gray-800 rounded-lg hover:bg-gray-100"
                      >
                        {shelf.isActive ? <Eye size={13} /> : <EyeOff size={13} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(shelf)}
                        title="Edit title"
                        className="p-1.5 text-gray-400 hover:text-gray-800 rounded-lg hover:bg-gray-100"
                      >
                        <Edit2 size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteShelf(shelf.id)}
                        title="Delete section"
                        className="p-1.5 text-gray-400 hover:text-red-600 rounded-lg hover:bg-red-50"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right: Active Shelf Product Manager */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-gray-200 overflow-hidden">
          {!activeShelf ? (
            <div className="p-10 text-center text-xs text-gray-500">
              Select a section on the left to add, remove, or reorder products.
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {/* Current Products in Shelf */}
              <div className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h4 className="text-sm font-semibold text-gray-900">{activeShelf.title}</h4>
                    <p className="text-[11px] text-gray-500">
                      Products currently shown in this row ({activeShelfProducts.length})
                    </p>
                  </div>
                </div>

                {activeShelfProducts.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-gray-200 p-5 text-center text-xs text-gray-500">
                    No products in this section yet. Search below to add products.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-gray-100 border border-gray-100 rounded-xl">
                    {activeShelfProducts.map((p, idx) => (
                      <div
                        key={p.id}
                        className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50/70"
                      >
                        <span className="text-[11px] text-gray-400 w-5 text-right shrink-0">
                          {idx + 1}
                        </span>
                        <div className="w-10 h-10 rounded-lg border border-gray-100 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                          {p.images?.[0] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={p.images[0]} alt={p.name} className="w-full h-full object-contain" />
                          ) : (
                            <Package size={16} className="text-gray-300" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium text-gray-900 truncate">{p.name}</p>
                          <p className="text-[11px] text-gray-500">
                            {p.unit} • Rs. {p.sellingPrice}
                            {p.inStock === false ? ' • Out of stock' : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMoveProduct(idx, 'up')}
                            disabled={idx === 0}
                            className="p-1.5 text-gray-400 hover:text-gray-800 disabled:opacity-30 rounded-lg hover:bg-gray-100"
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveProduct(idx, 'down')}
                            disabled={idx === activeShelfProducts.length - 1}
                            className="p-1.5 text-gray-400 hover:text-gray-800 disabled:opacity-30 rounded-lg hover:bg-gray-100"
                          >
                            <ArrowDown size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveProduct(p.id)}
                            className="ml-1 px-2.5 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 rounded-lg"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Add Products Picker */}
              <div className="p-4 bg-gray-50/50">
                <div className="flex flex-col sm:flex-row gap-2 mb-3">
                  <div className="relative flex-1">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      value={prodSearch}
                      onChange={(e) => setProdSearch(e.target.value)}
                      placeholder="Search products to add by name, brand, or size..."
                      className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <select
                    value={prodCatFilter}
                    onChange={(e) => setProdCatFilter(e.target.value)}
                    className="px-3 py-2 text-xs bg-white border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="all">All categories</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-gray-100 bg-white border border-gray-200 rounded-xl">
                  {pickerProducts.length === 0 ? (
                    <div className="p-6 text-center text-xs text-gray-500">No matching products found.</div>
                  ) : (
                    pickerProducts.map((p) => {
                      const added = activeIdSet.has(p.id);
                      return (
                        <div
                          key={p.id}
                          className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50/70"
                        >
                          <div className="w-9 h-9 rounded-lg border border-gray-100 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                            {p.images?.[0] ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={p.images[0]} alt={p.name} className="w-full h-full object-contain" />
                            ) : (
                              <Package size={14} className="text-gray-300" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-gray-900 truncate">{p.name}</p>
                            <p className="text-[11px] text-gray-500 truncate">
                              {p.categoryName || 'Uncategorized'} • {p.unit} • Rs. {p.sellingPrice}
                              {p.inStock === false ? ' • Out of stock' : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={added}
                            onClick={() => handleAddProduct(p.id)}
                            className={`px-3 py-1.5 text-[11px] font-semibold rounded-lg shrink-0 transition ${
                              added
                                ? 'bg-gray-100 text-gray-400 cursor-default'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            }`}
                          >
                            {added ? 'Added' : '+ Add'}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Shelf Modal */}
      {showShelfModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-gray-900">
                {editingShelf ? 'Edit Home Section' : 'New Home Section'}
              </h3>
              <button
                type="button"
                onClick={() => setShowShelfModal(false)}
                className="p-1 text-gray-400 hover:text-gray-700"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-semibold text-gray-600 uppercase">Title</label>
                <input
                  type="text"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="e.g. Noodles & Quick Meals"
                  className="w-full mt-1 p-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-gray-600 uppercase">
                  Subtitle (optional)
                </label>
                <input
                  type="text"
                  value={subtitleInput}
                  onChange={(e) => setSubtitleInput(e.target.value)}
                  placeholder="Short helper line under heading"
                  className="w-full mt-1 p-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-gray-600 uppercase">
                  &ldquo;See all&rdquo; destination (optional)
                </label>
                <select
                  value={linkedCatInput}
                  onChange={(e) => setLinkedCatInput(e.target.value)}
                  className="w-full mt-1 p-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="">Open full section products list</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      Category: {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setShowShelfModal(false)}
                className="px-4 py-2 text-xs font-semibold text-gray-700 bg-gray-100 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveShelfMeta}
                disabled={!titleInput.trim()}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl disabled:opacity-50"
              >
                {editingShelf ? 'Update Section' : 'Create Section'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
