'use client';

import React, { useState, useEffect } from 'react';
import {
  FolderTree,
  Plus,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Edit2,
  Trash2,
  Sparkles,
  ArrowRight,
  ChevronRight,
  Upload,
  CheckCircle,
  RefreshCw,
  Search,
  Layers,
  Grid,
  Info,
  X
} from 'lucide-react';
import {
  collection,
  onSnapshot,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  increment
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { StoreSection, Category, Product } from '@/types';
import { uploadImageDirect } from '@/services/uploadService';
import { seedDefaultGoziCatalog } from '@/services/catalogSeeder';
import { bumpCatalogVersionAndPublishBundle, publishCatalogBundleOnly } from '@/services/catalogBundleService';
import { HomeShelvesEditor } from '@/components/admin/HomeShelvesEditor';

interface SectionsModuleProps {
  onSelectCategory?: (category: Category) => void;
  onSelectProduct?: (product: Product) => void;
}

export const SectionsModule: React.FC<SectionsModuleProps> = () => {
  const [sections, setSections] = useState<StoreSection[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  
  // Tab view: 'sections' (Level 1 storefront reorder) | 'all_categories' (Full catalog image manager) | 'home_shelves' (Editable horizontal shelves)
  const [activeTab, setActiveTab] = useState<'sections' | 'all_categories' | 'home_shelves'>('all_categories');

  // Drill-down levels within sections tab: 'sections' | 'section_detail'
  const [currentLevel, setCurrentLevel] = useState<'sections' | 'section_detail'>('sections');
  const [selectedSection, setSelectedSection] = useState<StoreSection | null>(null);

  // Search & Filter for All Categories
  const [catSearchQuery, setCatSearchQuery] = useState('');
  const [catSectionFilter, setCatSectionFilter] = useState('all');

  // Modals
  const [showSectionModal, setShowSectionModal] = useState(false);
  const [editingSection, setEditingSection] = useState<StoreSection | null>(null);
  const [sectionNameInput, setSectionNameInput] = useState('');
  const [sectionShelfType, setSectionShelfType] = useState<'standard' | 'combos' | 'frozen' | 'trending'>('standard');
  const [sectionDescription, setSectionDescription] = useState('');

  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [categoryNameInput, setCategoryNameInput] = useState('');
  const [categorySectionId, setCategorySectionId] = useState('');
  const [categoryImageUrl, setCategoryImageUrl] = useState('');
  const [categorySubCatsInput, setCategorySubCatsInput] = useState('');
  const [subCatDraft, setSubCatDraft] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadingCatId, setUploadingCatId] = useState<string | null>(null);

  const [isSeeding, setIsSeeding] = useState(false);
  const [seedMessage, setSeedMessage] = useState<string | null>(null);

  // 1. Subscribe to Sections
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'sections'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as StoreSection[];
      list.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setSections(list);
    });
    return () => unsub();
  }, []);

  // 2. Subscribe to Categories
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'categories'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as Category[];
      list.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setCategories(list);
    });
    return () => unsub();
  }, []);

  // Reorder Section Up/Down in No-Code Layout Editor (re-indexes cleanly so duplicate orders never block moves)
  const handleMoveSection = async (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= sections.length) return;

    const reordered = [...sections];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    await Promise.all(
      reordered.map((sec, i) =>
        updateDoc(doc(db, 'sections', sec.id), {
          displayOrder: i + 1,
        })
      )
    );

    await updateDoc(doc(db, 'settings', 'appConfig'), {
      sectionOrder: reordered.map((s) => s.id),
      catalogVersion: increment(1),
    });
    void publishCatalogBundleOnly();
  };

  // Toggle Section visibility
  const handleToggleSectionActive = async (sec: StoreSection) => {
    await updateDoc(doc(db, 'sections', sec.id), {
      isActive: !sec.isActive,
    });
    await bumpCatalogVersionAndPublishBundle();
  };

  // Save / Update Section
  const handleSaveSection = async () => {
    if (!sectionNameInput.trim()) return;

    const slug = sectionNameInput.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-');
    const isCurated = sectionShelfType !== 'standard';

    if (editingSection) {
      await updateDoc(doc(db, 'sections', editingSection.id), {
        name: sectionNameInput.trim(),
        slug,
        isCuratedShelf: isCurated,
        shelfType: sectionShelfType,
        description: sectionDescription.trim(),
        updatedAt: new Date().toISOString(),
      });
    } else {
      const newRef = doc(collection(db, 'sections'));
      const newSection: StoreSection = {
        id: newRef.id,
        name: sectionNameInput.trim(),
        slug,
        displayOrder: sections.length + 1,
        isActive: true,
        isCuratedShelf: isCurated,
        shelfType: sectionShelfType,
        description: sectionDescription.trim(),
      };
      await setDoc(newRef, newSection);
    }

    await bumpCatalogVersionAndPublishBundle();

    setShowSectionModal(false);
    setEditingSection(null);
  };

  // Direct Image Upload for Category inside Modal
  const handleCategoryImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploadingImage(true);
      const url = await uploadImageDirect(file, 'categories');
      setCategoryImageUrl(url);
      setUploadingImage(false);
    } catch (err) {
      console.error('Image upload failed:', err);
      setUploadingImage(false);
    }
  };

  // 1-Click Fast Table Row Upload (Direct file picker on each category row)
  const handleQuickCategoryUpload = async (cat: Category, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploadingCatId(cat.id);
      const url = await uploadImageDirect(file, 'categories');
      await updateDoc(doc(db, 'categories', cat.id), {
        imageUrl: url,
        updatedAt: new Date().toISOString(),
      });
      await updateDoc(doc(db, 'settings', 'appConfig'), {
        catalogVersion: increment(1),
      });
      setUploadingCatId(null);
    } catch (err) {
      console.error('Quick image upload failed:', err);
      setUploadingCatId(null);
    }
  };

  // Save / Update Category
  const handleSaveCategory = async () => {
    if (!categoryNameInput.trim() || !categorySectionId) return;

    const parentSec = sections.find((s) => s.id === categorySectionId);
    const slug = categoryNameInput.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-');
    const subCats = categorySubCatsInput
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    if (editingCategory) {
      await updateDoc(doc(db, 'categories', editingCategory.id), {
        name: categoryNameInput.trim(),
        slug,
        sectionId: categorySectionId,
        sectionName: parentSec?.name || '',
        imageUrl: categoryImageUrl.trim(),
        subCategories: subCats,
        updatedAt: new Date().toISOString(),
      });
    } else {
      const newRef = doc(collection(db, 'categories'));
      const newCat: Category = {
        id: newRef.id,
        name: categoryNameInput.trim(),
        slug,
        sectionId: categorySectionId,
        sectionName: parentSec?.name || '',
        imageUrl: categoryImageUrl.trim(),
        subCategories: subCats,
        displayOrder: categories.filter((c) => c.sectionId === categorySectionId).length + 1,
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await setDoc(newRef, newCat);
    }

    await bumpCatalogVersionAndPublishBundle();

    setShowCategoryModal(false);
    setEditingCategory(null);
  };

  // 1-Click Seed Catalog Action
  const handleTriggerSeed = async () => {
    try {
      setIsSeeding(true);
      setSeedMessage(null);
      const res = await seedDefaultGoziCatalog(false);
      setSeedMessage(res.message);
      setIsSeeding(false);
    } catch (err: any) {
      setSeedMessage(`Error: ${err?.message || 'Failed to seed'}`);
      setIsSeeding(false);
    }
  };

  // Filtered categories for All Categories tab
  const filteredCategories = categories.filter((c) => {
    if (catSectionFilter !== 'all' && c.sectionId !== catSectionFilter) return false;
    if (catSearchQuery.trim()) {
      const q = catSearchQuery.toLowerCase().trim();
      const matchName = c.name?.toLowerCase().includes(q);
      const matchSec = c.sectionName?.toLowerCase().includes(q);
      if (!matchName && !matchSec) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Header with Seed and Add Button */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white p-5 rounded-3xl border border-gray-200/80 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-black text-gray-900">Sections & Categories</h2>
            {currentLevel === 'section_detail' && selectedSection && activeTab === 'sections' && (
              <span className="text-xs font-bold text-gray-400 flex items-center gap-1">
                <ChevronRight size={14} />
                <span className="text-emerald-700">{selectedSection.name}</span>
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500 mt-1">
            Storefront hierarchy, Blinkit 4-in-a-row category images, and direct upload manager
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleTriggerSeed}
            disabled={isSeeding}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-bold rounded-xl transition"
          >
            <Sparkles size={14} className="text-amber-500" />
            <span>{isSeeding ? 'Seeding...' : 'Seed Default Catalog'}</span>
          </button>

          <button
            onClick={() => {
              setEditingCategory(null);
              setCategoryNameInput('');
              setCategorySectionId(sections[0]?.id || '');
              setCategoryImageUrl('');
              setCategorySubCatsInput('');
              setShowCategoryModal(true);
            }}
            className="flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition shadow-sm"
          >
            <Plus size={16} />
            <span>Add New Category</span>
          </button>

          <button
            onClick={() => {
              setEditingSection(null);
              setSectionNameInput('');
              setSectionShelfType('standard');
              setSectionDescription('');
              setShowSectionModal(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-gray-900 hover:bg-black text-white text-xs font-bold rounded-xl transition shadow-sm"
          >
            <Plus size={14} />
            <span>New Section</span>
          </button>
        </div>
      </div>

      {seedMessage && (
        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-bold flex items-center justify-between">
          <span>{seedMessage}</span>
          <button onClick={() => setSeedMessage(null)} className="text-emerald-600">✕</button>
        </div>
      )}

      {/* Prominent Image Specifications & Guidelines Banner */}
      <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-blue-50 border border-emerald-200/80 rounded-3xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            <Info size={20} />
          </div>
          <div>
            <h4 className="text-xs font-black text-emerald-950 uppercase tracking-wider">
              Image Size & Aspect Ratio Specifications
            </h4>
            <p className="text-xs text-emerald-900 mt-0.5">
              <strong>Categories:</strong> 512 x 512 px (1:1 Square) • <strong>Products:</strong> 800 x 800 px (1:1 or 4:3) • <strong>Banners:</strong> 1200 x 675 px (16:9)
            </p>
          </div>
        </div>
        <span className="text-[11px] font-bold text-emerald-700 bg-white/80 border border-emerald-200 px-3 py-1 rounded-full shrink-0">
          Auto-compressed to WebP &lt;150KB
        </span>
      </div>

      {/* Top View Switcher Tabs: All Categories vs Storefront Sections */}
      <div className="flex items-center gap-2 border-b border-gray-200 pb-2">
        <button
          onClick={() => {
            setActiveTab('all_categories');
            setCurrentLevel('sections');
          }}
          className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-2 transition ${
            activeTab === 'all_categories'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-gray-600 hover:bg-gray-100'
          }`}
        >
          <Grid size={15} />
          <span>All Categories & Images ({categories.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('sections')}
          className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-2 transition ${
            activeTab === 'sections'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-gray-600 hover:bg-gray-100'
          }`}
        >
          <Layers size={15} />
          <span>Storefront Sections ({sections.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('home_shelves')}
          className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-2 transition ${
            activeTab === 'home_shelves'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-gray-600 hover:bg-gray-100'
          }`}
        >
          <FolderTree size={15} />
          <span>Home Shelves</span>
        </button>
      </div>

      {activeTab === 'home_shelves' && (
        <HomeShelvesEditor categories={categories} />
      )}

      {/* ------------------------------------------------------------- */}
      {/* TAB 1: ALL CATEGORIES & DIRECT IMAGE UPLOADER TABLE           */}
      {/* ------------------------------------------------------------- */}
      {activeTab === 'all_categories' && (
        <div className="space-y-4">
          {/* Search & Filter Bar */}
          <div className="bg-white p-4 rounded-3xl border border-gray-200/80 shadow-sm flex flex-col md:flex-row items-center gap-3">
            <div className="relative flex-1 w-full">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder="Search category by name or parent section..."
                value={catSearchQuery}
                onChange={(e) => setCatSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <select
              value={catSectionFilter}
              onChange={(e) => setCatSectionFilter(e.target.value)}
              className="w-full md:w-64 p-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            >
              <option value="all">All Parent Sections ({categories.length} Categories)</option>
              {sections.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.name} ({categories.filter((c) => c.sectionId === sec.id).length})
                </option>
              ))}
            </select>
          </div>

          {/* Categories Grid Table */}
          <div className="bg-white rounded-3xl border border-gray-200/80 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-200/80">
                  <tr>
                    <th className="py-3 px-4 text-left">Category Image (512x512)</th>
                    <th className="py-3 px-4 text-left">Category Name</th>
                    <th className="py-3 px-4 text-left">Parent Section</th>
                    <th className="py-3 px-4 text-center">Consumer App Display</th>
                    <th className="py-3 px-4 text-center">Fast 1-Click Upload</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredCategories.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-10 text-center text-gray-400 font-medium">
                        No categories found. Click &quot;Add New Category&quot; or &quot;Seed Default Catalog&quot; to populate.
                      </td>
                    </tr>
                  ) : (
                    filteredCategories.map((cat) => {
                      const isUploading = uploadingCatId === cat.id;

                      return (
                        <tr key={cat.id} className="hover:bg-gray-50/70 transition">
                          {/* Image preview */}
                          <td className="py-3 px-4">
                            <div className="w-14 h-14 rounded-2xl overflow-hidden bg-white border border-gray-200 flex items-center justify-center shrink-0 relative shadow-2xs">
                              {cat.imageUrl ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={cat.imageUrl}
                                  alt={cat.name}
                                  className="w-full h-full object-contain p-1"
                                />
                              ) : (
                                <span className="text-[10px] font-bold text-gray-400 text-center px-1">
                                  No Image
                                </span>
                              )}
                              {isUploading && (
                                <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                                  <RefreshCw size={14} className="text-white animate-spin" />
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Category Name + Per-Category Sub-Categories */}
                          <td className="py-3 px-4">
                            <p className="font-black text-gray-900 text-sm">{cat.name}</p>
                            {Array.isArray(cat.subCategories) && cat.subCategories.length > 0 ? (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {cat.subCategories.map((sc) => (
                                  <span
                                    key={sc}
                                    className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700"
                                  >
                                    {sc}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-[10px] text-gray-400">No sub-categories</span>
                            )}
                          </td>

                          {/* Parent Section */}
                          <td className="py-3 px-4">
                            <span className="font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full text-[11px]">
                              {cat.sectionName || 'Unassigned'}
                            </span>
                          </td>

                          {/* Consumer App Display preview */}
                          <td className="py-3 px-4 text-center">
                            {cat.imageUrl ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                                <CheckCircle size={12} />
                                <span>Image Live</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">
                                <span>White Surface (Text)</span>
                              </span>
                            )}
                          </td>

                          {/* Fast 1-Click Upload */}
                          <td className="py-3 px-4 text-center">
                            <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold rounded-xl border border-emerald-200 transition active:scale-95">
                              <Upload size={13} className="text-emerald-700" />
                              <span>{isUploading ? 'Uploading...' : cat.imageUrl ? 'Change Image' : 'Upload Image'}</span>
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => handleQuickCategoryUpload(cat, e)}
                                className="hidden"
                                disabled={isUploading}
                              />
                            </label>
                          </td>

                          {/* Actions */}
                          <td className="py-3 px-4 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => {
                                  setEditingCategory(cat);
                                  setCategoryNameInput(cat.name);
                                  setCategorySectionId(cat.sectionId);
                                  setCategoryImageUrl(cat.imageUrl || '');
                                  setCategorySubCatsInput(cat.subCategories ? cat.subCategories.join(', ') : '');
                                  setShowCategoryModal(true);
                                }}
                                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-900 hover:bg-gray-100 transition"
                                title="Edit Category Details"
                              >
                                <Edit2 size={14} />
                              </button>

                              {cat.imageUrl && (
                                <button
                                  onClick={async () => {
                                    if (confirm(`Remove image from category "${cat.name}"?`)) {
                                      await updateDoc(doc(db, 'categories', cat.id), {
                                        imageUrl: '',
                                        updatedAt: new Date().toISOString(),
                                      });
                                      await bumpCatalogVersionAndPublishBundle();
                                    }
                                  }}
                                  className="p-1.5 rounded-lg text-gray-300 hover:text-amber-600 hover:bg-amber-50 transition"
                                  title="Remove Image (Reset to white box)"
                                >
                                  <X size={14} />
                                </button>
                              )}

                              <button
                                onClick={async () => {
                                  if (confirm(`Delete category "${cat.name}"?`)) {
                                    await deleteDoc(doc(db, 'categories', cat.id));
                                    await bumpCatalogVersionAndPublishBundle();
                                  }
                                }}
                                className="p-1.5 rounded-lg text-gray-300 hover:text-red-600 hover:bg-red-50 transition"
                                title="Delete"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* TAB 2: STOREFRONT SECTIONS LIST & DISPLAY ORDER               */}
      {/* ------------------------------------------------------------- */}
      {activeTab === 'sections' && currentLevel === 'sections' && (
        <div className="space-y-4">
          <div className="bg-white rounded-3xl border border-gray-200/80 overflow-hidden shadow-sm">
            <div className="p-4 bg-gray-50 border-b border-gray-200/80 flex items-center justify-between">
              <span className="text-xs font-bold text-gray-600 uppercase tracking-wider">
                Storefront Display Order ({sections.length} Sections)
              </span>
              <span className="text-[11px] text-gray-500 font-semibold">
                Top of list = Top of customer app
              </span>
            </div>

            <div className="divide-y divide-gray-100">
              {sections.length === 0 ? (
                <div className="p-8 text-center text-gray-400 text-xs">
                  No sections yet. Click &quot;Seed Default Catalog&quot; to initialize with Zepto/Blinkit structure!
                </div>
              ) : (
                sections.map((sec, idx) => {
                  const secCats = categories.filter((c) => c.sectionId === sec.id);

                  return (
                    <div
                      key={sec.id}
                      className="p-4 flex items-center justify-between gap-4 hover:bg-gray-50/70 transition"
                    >
                      {/* Left: Reorder buttons & Name */}
                      <div className="flex items-center gap-3">
                        <div className="flex flex-col gap-1">
                          <button
                            onClick={() => handleMoveSection(idx, 'up')}
                            disabled={idx === 0}
                            className="p-1 rounded hover:bg-gray-200 disabled:opacity-20 text-gray-600"
                            title="Move Up"
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            onClick={() => handleMoveSection(idx, 'down')}
                            disabled={idx === sections.length - 1}
                            className="p-1 rounded hover:bg-gray-200 disabled:opacity-20 text-gray-600"
                            title="Move Down"
                          >
                            <ArrowDown size={14} />
                          </button>
                        </div>

                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-black text-gray-900">{sec.name}</h3>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                              Order #{sec.displayOrder || idx + 1}
                            </span>
                            {sec.isCuratedShelf && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700">
                                3-Col Curated Shelf
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-gray-500 mt-0.5">
                            {secCats.length} Categories linked • Layout: {sec.shelfType || 'standard'}
                          </p>
                        </div>
                      </div>

                      {/* Right: Actions */}
                      <div className="flex items-center gap-3">
                        <button
                          onClick={() => handleToggleSectionActive(sec)}
                          className={`p-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1 transition ${
                            sec.isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-gray-100 text-gray-500 border-gray-200'
                          }`}
                          title={sec.isActive ? 'Hide Section' : 'Show Section'}
                        >
                          {sec.isActive ? <Eye size={14} /> : <EyeOff size={14} />}
                          <span className="hidden sm:inline">{sec.isActive ? 'Live' : 'Hidden'}</span>
                        </button>

                        <button
                          onClick={() => {
                            setEditingSection(sec);
                            setSectionNameInput(sec.name);
                            setSectionShelfType(sec.shelfType || 'standard');
                            setSectionDescription(sec.description || '');
                            setShowSectionModal(true);
                          }}
                          className="p-1.5 rounded-xl text-gray-400 hover:text-gray-900 hover:bg-gray-100"
                        >
                          <Edit2 size={14} />
                        </button>

                        <button
                          onClick={() => {
                            setSelectedSection(sec);
                            setCurrentLevel('section_detail');
                          }}
                          className="flex items-center gap-1 text-xs font-bold text-emerald-700 hover:text-emerald-800 px-3 py-1.5 bg-emerald-50 rounded-xl"
                        >
                          <span>Open Grid</span>
                          <ChevronRight size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* SECTION DETAIL DRILLDOWN                                      */}
      {/* ------------------------------------------------------------- */}
      {activeTab === 'sections' && currentLevel === 'section_detail' && selectedSection && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <button
              onClick={() => setCurrentLevel('sections')}
              className="text-xs font-bold text-gray-600 hover:text-gray-900 flex items-center gap-1 bg-white px-3 py-2 rounded-xl border border-gray-200"
            >
              ← Back to All Sections
            </button>

            <span className="text-xs font-bold text-gray-500">
              Showing categories inside: <strong className="text-gray-900">{selectedSection.name}</strong>
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {categories
              .filter((c) => c.sectionId === selectedSection.id)
              .map((cat) => (
                <div
                  key={cat.id}
                  className="bg-white border border-gray-200/80 rounded-2xl p-3 shadow-sm hover:shadow-md hover:border-emerald-300 transition flex flex-col justify-between group relative"
                >
                  <div className="aspect-square w-full rounded-xl overflow-hidden bg-white border border-gray-100 relative mb-2 flex items-center justify-center">
                    {cat.imageUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={cat.imageUrl}
                        alt={cat.name}
                        className="w-full h-full object-contain p-2 group-hover:scale-105 transition"
                      />
                    ) : (
                      <span className="text-[10px] font-bold text-gray-400">White Box</span>
                    )}
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-gray-900 truncate">{cat.name}</h4>
                    <span className="text-[10px] text-gray-400 font-semibold">Order: #{cat.displayOrder}</span>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t mt-2">
                    <button
                      onClick={() => {
                        setEditingCategory(cat);
                        setCategoryNameInput(cat.name);
                        setCategorySectionId(cat.sectionId);
                        setCategoryImageUrl(cat.imageUrl || '');
                        setCategorySubCatsInput(cat.subCategories ? cat.subCategories.join(', ') : '');
                        setShowCategoryModal(true);
                      }}
                      className="text-emerald-700 hover:text-emerald-900 text-[11px] font-bold"
                    >
                      Edit
                    </button>

                    <button
                      onClick={async () => {
                        if (confirm(`Delete category "${cat.name}"?`)) {
                          await deleteDoc(doc(db, 'categories', cat.id));
                          await bumpCatalogVersionAndPublishBundle();
                        }
                      }}
                      className="text-gray-300 hover:text-red-600"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))}
          </div>

          {categories.filter((c) => c.sectionId === selectedSection.id).length === 0 && (
            <div className="bg-white border border-gray-200 rounded-3xl p-10 text-center space-y-2">
              <p className="text-sm font-bold text-gray-700">No categories in {selectedSection.name}</p>
              <p className="text-xs text-gray-400">Click &quot;Add New Category&quot; above to add categories.</p>
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* SECTION EDIT / ADD MODAL                                      */}
      {/* ------------------------------------------------------------- */}
      {showSectionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-black text-gray-900">
              {editingSection ? 'Edit Section' : 'Create New Section'}
            </h3>

            <div>
              <label className="text-[11px] font-bold text-gray-600 uppercase">Section Name</label>
              <input
                type="text"
                placeholder="e.g. Grocery & Kitchen, Late Night Combos..."
                value={sectionNameInput}
                onChange={(e) => setSectionNameInput(e.target.value)}
                className="w-full mt-1 p-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-gray-600 uppercase">Section Shelf Layout</label>
              <select
                value={sectionShelfType}
                onChange={(e: any) => setSectionShelfType(e.target.value)}
                className="w-full mt-1 p-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              >
                <option value="standard">Standard (Categories Grid Layout)</option>
                <option value="combos">Late Night Combos (3-Column Product Grid)</option>
                <option value="frozen">Frozen Items (3-Column Product Grid)</option>
                <option value="trending">Trending Products (3-Column Product Grid)</option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-bold text-gray-600 uppercase">Description (Optional)</label>
              <input
                type="text"
                placeholder="Short tagline for consumer app banner"
                value={sectionDescription}
                onChange={(e) => setSectionDescription(e.target.value)}
                className="w-full mt-1 p-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t">
              <button
                onClick={() => setShowSectionModal(false)}
                className="px-4 py-2 bg-gray-100 text-gray-700 text-xs font-bold rounded-xl"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveSection}
                disabled={!sectionNameInput.trim()}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl disabled:opacity-50"
              >
                Save Section
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* CATEGORY DIRECT IMAGE UPLOAD MODAL                            */}
      {/* ------------------------------------------------------------- */}
      {showCategoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-black text-gray-900">
              {editingCategory ? 'Edit Category' : 'Add New Category'}
            </h3>

            <div>
              <label className="text-[11px] font-bold text-gray-600 uppercase">Category Name *</label>
              <input
                type="text"
                placeholder="e.g. Atta, Rice & Dal, Chips & Namkeen..."
                value={categoryNameInput}
                onChange={(e) => setCategoryNameInput(e.target.value)}
                className="w-full mt-1 p-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-gray-600 uppercase">Parent Section *</label>
              <select
                value={categorySectionId}
                onChange={(e) => setCategorySectionId(e.target.value)}
                className="w-full mt-1 p-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              >
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Sub-Categories Tag Manager (Specific to ONLY this Category) */}
            <div className="bg-slate-50 border border-gray-200 rounded-2xl p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-gray-700 uppercase">
                  Sub-Categories (Only shown on side rail of THIS category)
                </label>
                {categorySubCatsInput.trim() && (
                  <button
                    type="button"
                    onClick={() => setCategorySubCatsInput('')}
                    className="text-[10px] font-bold text-red-600 hover:underline"
                  >
                    Clear All
                  </button>
                )}
              </div>

              {(() => {
                const tags = categorySubCatsInput
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                return tags.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {tags.map((tag, idx) => (
                      <span
                        key={`${tag}-${idx}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-600 text-white text-[11px] font-bold"
                      >
                        <span>{tag}</span>
                        <button
                          type="button"
                          onClick={() => {
                            const next = tags.filter((_, i) => i !== idx);
                            setCategorySubCatsInput(next.join(', '));
                          }}
                          className="hover:text-emerald-100"
                          title="Remove sub-category"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-gray-400">No sub-categories yet for this category.</p>
                );
              })()}

              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Add sub-category (e.g. Basmati Rice, Toor Daal)..."
                  value={subCatDraft}
                  onChange={(e) => setSubCatDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = subCatDraft.trim();
                      if (!clean) return;
                      const current = categorySubCatsInput.split(',').map((s) => s.trim()).filter(Boolean);
                      if (!current.some((c) => c.toLowerCase() === clean.toLowerCase())) {
                        setCategorySubCatsInput([...current, clean].join(', '));
                      }
                      setSubCatDraft('');
                    }
                  }}
                  className="flex-1 p-2.5 bg-white border border-gray-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = subCatDraft.trim();
                    if (!clean) return;
                    const current = categorySubCatsInput.split(',').map((s) => s.trim()).filter(Boolean);
                    if (!current.some((c) => c.toLowerCase() === clean.toLowerCase())) {
                      setCategorySubCatsInput([...current, clean].join(', '));
                    }
                    setSubCatDraft('');
                  }}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-black text-white text-xs font-bold rounded-xl shrink-0"
                >
                  + Add
                </button>
              </div>
            </div>

            {/* Direct Image Upload */}
            <div>
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-gray-600 uppercase">Category Image</label>
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                  Recommended: 512 x 512 px (1:1)
                </span>
              </div>

              <div className="mt-1 flex items-center gap-3">
                {categoryImageUrl && (
                  <div className="w-16 h-16 rounded-2xl overflow-hidden border border-gray-200 shrink-0 bg-white relative group shadow-2xs">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={categoryImageUrl} alt="preview" className="w-full h-full object-contain p-1" />
                    <button
                      type="button"
                      onClick={() => setCategoryImageUrl('')}
                      className="absolute top-1 right-1 w-4 h-4 bg-red-600 text-white rounded-full flex items-center justify-center text-[10px] opacity-80 hover:opacity-100"
                    >
                      ✕
                    </button>
                  </div>
                )}
                <label className="flex-1 cursor-pointer flex items-center justify-center gap-2 p-3 border-2 border-dashed border-gray-200 hover:border-emerald-400 rounded-xl bg-gray-50 hover:bg-emerald-50/30 transition text-xs font-bold text-gray-600">
                  <Upload size={16} className="text-emerald-600" />
                  <span>{uploadingImage ? 'Compressing & Uploading...' : 'Upload Image from device'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleCategoryImageUpload}
                    className="hidden"
                    disabled={uploadingImage}
                  />
                </label>
              </div>

              <input
                type="text"
                placeholder="Or paste direct image URL (Optional)"
                value={categoryImageUrl}
                onChange={(e) => setCategoryImageUrl(e.target.value)}
                className="w-full mt-2 p-2.5 bg-gray-50 border border-gray-200 rounded-xl text-[11px] focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t">
              <button
                onClick={() => setShowCategoryModal(false)}
                className="px-4 py-2 bg-gray-100 text-gray-700 text-xs font-bold rounded-xl"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveCategory}
                disabled={!categoryNameInput.trim() || uploadingImage}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl disabled:opacity-50"
              >
                Save Category
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
