'use client';

import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Navigation, ExternalLink, Search, Layers, Link2, Crosshair } from 'lucide-react';
import { toSafeNumber } from '@/lib/numberUtils';

interface ShopMapPickerProps {
  latitude: number;
  longitude: number;
  hasLocation?: boolean;
  label?: string;
  onChange: (lat: number, lng: number, resolvedAddress?: string) => void;
}

const HETAUDA_PRESETS = [
  { label: 'School Road', lat: 27.4287, lng: 85.0331 },
  { label: 'Buddha Chowk', lat: 27.4252, lng: 85.0322 },
  { label: 'Gozi Hub', lat: 27.421278, lng: 85.042722 },
  { label: 'Bus Park', lat: 27.4314, lng: 85.0268 },
  { label: 'Huprachaur', lat: 27.4296, lng: 85.0358 },
  { label: 'TCN Road', lat: 27.4235, lng: 85.0351 },
  { label: 'Sanopokhara', lat: 27.4335, lng: 85.0315 },
  { label: 'Kamaldanda', lat: 27.4198, lng: 85.0375 },
  { label: 'Chaughada', lat: 27.4178, lng: 85.0604 },
  { label: 'Karra', lat: 27.4148, lng: 85.0398 },
  { label: 'Basamadi', lat: 27.4465, lng: 84.9942 },
];

declare global {
  interface Window {
    L?: any;
  }
}

function parseCoordinatesOrGoogleMapsUrl(raw: string): { lat: number; lng: number } | null {
  const input = raw.trim();
  if (!input) return null;

  // Match @lat,lng (standard Google Maps URLs)
  const atMatch = input.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }

  // Match !3dLAT!4dLNG (Google Maps embed / place URLs)
  const pbMatch = input.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (pbMatch) {
    const lat = Number(pbMatch[1]);
    const lng = Number(pbMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }

  // Match q=lat,lng or ll=lat,lng or plain "lat, lng"
  const pairMatch = input.match(/(?:[?&](?:q|ll|center)=|^|\s)(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  if (pairMatch) {
    const lat = Number(pairMatch[1]);
    const lng = Number(pairMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng };
    }
  }

  return null;
}

export const ShopMapPicker: React.FC<ShopMapPickerProps> = ({
  latitude,
  longitude,
  hasLocation = true,
  label = 'Exact Pin',
  onChange,
}) => {
  const safeLat = toSafeNumber(latitude, 27.4287);
  const safeLng = toSafeNumber(longitude, 85.0331);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const markerInstanceRef = useRef<any>(null);
  const streetLayerRef = useRef<any>(null);
  const satLayerRef = useRef<any>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const [leafletReady, setLeafletReady] = useState(false);
  const [layerMode, setLayerMode] = useState<'street' | 'satellite'>('street');
  const [placeQuery, setPlaceQuery] = useState('');
  const [gmapsPaste, setGmapsPaste] = useState('');
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<
    Array<{ display_name: string; lat: string; lon: string }>
  >([]);
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [resolvingAddress, setResolvingAddress] = useState(false);
  const [resolvingLink, setResolvingLink] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reverseGeocode = async (lat: number, lng: number): Promise<string | undefined> => {
    try {
      setResolvingAddress(true);
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`
      );
      const data = await res.json();
      if (data?.display_name) {
        return String(data.display_name).split(',').slice(0, 3).join(',').trim();
      }
    } catch {
      // Optional best-effort reverse geocode
    } finally {
      setResolvingAddress(false);
    }
    return undefined;
  };

  const handleSearchPlace = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? placeQuery).trim();
    if (!q) return;

    // Also allow searching coordinates directly inside search bar
    const direct = parseCoordinatesOrGoogleMapsUrl(q);
    if (direct) {
      const lat = Number(direct.lat.toFixed(6));
      const lng = Number(direct.lng.toFixed(6));
      const addr = await reverseGeocode(lat, lng);
      onChange(lat, lng, addr);
      setSearchResults([]);
      return;
    }

    setSearchingPlace(true);
    try {
      const queryText =
        q.toLowerCase().includes('hetauda') || q.toLowerCase().includes('nepal')
          ? q
          : `${q}, Hetauda, Nepal`;

      // Query Photon + Nominatim so Hetauda streets, chowks, and shops resolve reliably
      const results: Array<{ display_name: string; lat: string; lon: string }> = [];
      try {
        const photonRes = await fetch(
          `https://photon.komoot.io/api/?q=${encodeURIComponent(queryText)}&lat=27.4287&lon=85.0331&limit=6`
        );
        const pJson = await photonRes.json();
        if (Array.isArray(pJson?.features)) {
          for (const f of pJson.features) {
            const coords = f?.geometry?.coordinates;
            const props = f?.properties || {};
            if (Array.isArray(coords) && coords.length >= 2) {
              const label = [props.name, props.street, props.district, props.city || props.county, props.country]
                .filter(Boolean)
                .join(', ');
              if (label) {
                results.push({ display_name: label, lat: String(coords[1]), lon: String(coords[0]) });
              }
            }
          }
        }
      } catch {
        // Fallback below
      }

      if (results.length === 0) {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=np&q=${encodeURIComponent(
            queryText
          )}`
        );
        const data = await res.json();
        if (Array.isArray(data)) {
          results.push(...data);
        }
      }

      setSearchResults(results);
      if (results.length > 0) {
        const lat = Number(Number(results[0].lat).toFixed(6));
        const lng = Number(Number(results[0].lon).toFixed(6));
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          onChange(lat, lng, results[0].display_name.split(',').slice(0, 3).join(',').trim());
          mapInstanceRef.current?.setView([lat, lng], 18);
        }
      }
    } catch {
      // Ignore network errors
    } finally {
      setSearchingPlace(false);
    }
  };

  const handleApplyPaste = async (overrideRaw?: string) => {
    const raw = (overrideRaw ?? gmapsPaste).trim();
    if (!raw) return;

    const parsed = parseCoordinatesOrGoogleMapsUrl(raw);
    if (parsed) {
      const lat = Number(parsed.lat.toFixed(6));
      const lng = Number(parsed.lng.toFixed(6));
      setPasteNotice(`Pinned exact coordinates: ${lat}, ${lng}`);
      const addr = await reverseGeocode(lat, lng);
      onChange(lat, lng, addr);
      mapInstanceRef.current?.setView([lat, lng], 19);
      return;
    }

    // Resolve short Google Maps links (maps.app.goo.gl / goo.gl/maps) server-side!
    if (/^https?:\/\/.*(goo\.gl|g\.co|google\.com)/i.test(raw)) {
      setResolvingLink(true);
      setPasteNotice('Resolving Google Maps short link...');
      try {
        const res = await fetch('/api/resolve-map-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: raw }),
        });
        const data = await res.json();
        if (data?.ok && Number.isFinite(Number(data.lat)) && Number.isFinite(Number(data.lng))) {
          const lat = Number(Number(data.lat).toFixed(6));
          const lng = Number(Number(data.lng).toFixed(6));
          setPasteNotice(`Pinned from Google Maps: ${lat}, ${lng}`);
          const addr = await reverseGeocode(lat, lng);
          onChange(lat, lng, addr);
          mapInstanceRef.current?.setView([lat, lng], 19);
        } else {
          setPasteNotice(data?.error || 'Could not extract coordinates from that link.');
        }
      } catch {
        setPasteNotice('Could not reach link resolver. Open link in browser and copy full URL or lat, lng.');
      } finally {
        setResolvingLink(false);
      }
      return;
    }

    setPasteNotice('Paste any Google Maps link (even short maps.app.goo.gl links) or "27.4287, 85.0331".');
  };

  // Load Leaflet CSS & JS once and initialize interactive map
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const initLeaflet = () => {
      const L = window.L;
      if (!L || !mapContainerRef.current || mapInstanceRef.current) return;

      const map = L.map(mapContainerRef.current, {
        center: [safeLat, safeLng],
        zoom: 17,
        maxZoom: 20,
      });

      const street = L.tileLayer(
        'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
        { maxZoom: 20, attribution: 'OSM' }
      );
      const osmFallback = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: 'OSM',
      });
      const sat = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 20, attribution: 'Esri Satellite' }
      );

      street.on('tileerror', () => {
        if (!map.hasLayer(osmFallback) && !map.hasLayer(sat)) {
          osmFallback.addTo(map);
        }
      });

      street.addTo(map);
      streetLayerRef.current = street;
      satLayerRef.current = sat;

      const pinIcon = L.divIcon({
        className: '',
        html: `<div style="width:28px;height:28px;border-radius:50% 50% 50% 0;background:#F26A1B;transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;"><div style="width:8px;height:8px;border-radius:50%;background:#fff;transform:rotate(45deg);"></div></div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 28],
      });

      const marker = L.marker([safeLat, safeLng], { draggable: true, icon: pinIcon }).addTo(map);

      marker.on('dragend', async () => {
        const pos = marker.getLatLng();
        if (pos) {
          const lat = Number(pos.lat.toFixed(6));
          const lng = Number(pos.lng.toFixed(6));
          const addr = await reverseGeocode(lat, lng);
          onChangeRef.current(lat, lng, addr);
        }
      });

      map.on('click', async (e: any) => {
        if (e.latlng) {
          const lat = Number(e.latlng.lat.toFixed(6));
          const lng = Number(e.latlng.lng.toFixed(6));
          marker.setLatLng([lat, lng]);
          const addr = await reverseGeocode(lat, lng);
          onChangeRef.current(lat, lng, addr);
        }
      });

      mapInstanceRef.current = map;
      markerInstanceRef.current = marker;
      setLeafletReady(true);

      setTimeout(() => map.invalidateSize(), 120);
      setTimeout(() => map.invalidateSize(), 400);
    };

    let resizeObs: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && mapContainerRef.current) {
      resizeObs = new ResizeObserver(() => {
        mapInstanceRef.current?.invalidateSize();
      });
      resizeObs.observe(mapContainerRef.current);
    }

    if (!document.getElementById('gozi-leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'gozi-leaflet-css';
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }

    if (window.L) {
      initLeaflet();
      return () => {
        mapInstanceRef.current?.remove();
        mapInstanceRef.current = null;
        markerInstanceRef.current = null;
      };
    }

    const existingScript = document.getElementById('gozi-leaflet-js');
    if (existingScript) {
      existingScript.addEventListener('load', initLeaflet);
      return () => {
        existingScript.removeEventListener('load', initLeaflet);
        mapInstanceRef.current?.remove();
        mapInstanceRef.current = null;
        markerInstanceRef.current = null;
      };
    }

    const script = document.createElement('script');
    script.id = 'gozi-leaflet-js';
    script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    script.async = true;
    script.onload = initLeaflet;
    document.head.appendChild(script);

    return () => {
      resizeObs?.disconnect();
      mapInstanceRef.current?.remove();
      mapInstanceRef.current = null;
      markerInstanceRef.current = null;
    };
  }, []);

  const handlePinMapCenter = async () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const center = map.getCenter();
    if (!center) return;
    const lat = Number(center.lat.toFixed(6));
    const lng = Number(center.lng.toFixed(6));
    markerInstanceRef.current?.setLatLng([lat, lng]);
    const addr = await reverseGeocode(lat, lng);
    onChange(lat, lng, addr);
  };

  // Sync marker position when coordinates change from inputs / presets / paste / GPS
  useEffect(() => {
    if (mapInstanceRef.current && markerInstanceRef.current) {
      markerInstanceRef.current.setLatLng([safeLat, safeLng]);
      mapInstanceRef.current.panTo([safeLat, safeLng]);
    }
  }, [safeLat, safeLng]);

  // Switch between Street and Satellite tiles
  useEffect(() => {
    const map = mapInstanceRef.current;
    const street = streetLayerRef.current;
    const sat = satLayerRef.current;
    if (!map || !street || !sat) return;
    if (layerMode === 'satellite') {
      if (map.hasLayer(street)) map.removeLayer(street);
      if (!map.hasLayer(sat)) sat.addTo(map);
    } else {
      if (map.hasLayer(sat)) map.removeLayer(sat);
      if (!map.hasLayer(street)) street.addTo(map);
    }
  }, [layerMode]);

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setGpsStatus('GPS not supported in this browser.');
      return;
    }
    setGpsStatus('Getting your GPS location...');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setGpsStatus(`GPS pinned (±${Math.round(pos.coords.accuracy || 0)}m)`);
        const addr = await reverseGeocode(lat, lng);
        onChange(lat, lng, addr);
        mapInstanceRef.current?.setView([lat, lng], 18);
        setTimeout(() => setGpsStatus(null), 4000);
      },
      (err) => {
        setGpsStatus(err?.message || 'Allow location permission in your browser to use GPS.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <div className="space-y-3">
      {!hasLocation && (
        <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-900">
          Location not saved yet — paste a Google Maps link, search the area, or click on the map below to pin.
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <MapPin size={15} className="text-[#F26A1B]" />
          <span>
            {label}: <span className="font-mono font-bold">{safeLat.toFixed(6)}, {safeLng.toFixed(6)}</span>
            {resolvingAddress ? ' (updating address...)' : ''}
            {gpsStatus ? ` · ${gpsStatus}` : ''}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLayerMode((m) => (m === 'street' ? 'satellite' : 'street'))}
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 bg-slate-100 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-200"
          >
            <Layers size={12} />
            {layerMode === 'street' ? 'Satellite View' : 'Street View'}
          </button>
          <button
            type="button"
            onClick={handleUseCurrentLocation}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#25A689] hover:text-[#1d856d] bg-emerald-50 px-2.5 py-1.5 rounded-lg border border-emerald-200"
          >
            <Navigation size={12} />
            Use My GPS
          </button>
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${safeLat},${safeLng}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 bg-blue-50 px-2.5 py-1.5 rounded-lg border border-blue-200 hover:bg-blue-100"
          >
            <ExternalLink size={12} />
            Verify in Google Maps
          </a>
        </div>
      </div>

      {/* Paste Google Maps Link or Exact Coordinates */}
      <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-1.5">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Link2 size={14} className="absolute left-3 top-2.5 text-amber-700" />
            <input
              type="text"
              value={gmapsPaste}
              onChange={(e) => {
                const next = e.target.value;
                setGmapsPaste(next);
                setPasteNotice(null);
                // Auto-apply immediately when a Google Maps link or lat, lng pair is pasted!
                if (
                  parseCoordinatesOrGoogleMapsUrl(next) ||
                  /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/maps)\/\S+/i.test(next.trim())
                ) {
                  void handleApplyPaste(next);
                }
              }}
              placeholder="Paste ANY Google Maps link (even maps.app.goo.gl) or 27.4287, 85.0331..."
              className="w-full pl-9 pr-3 py-1.5 border border-amber-200 rounded-lg text-xs bg-white"
            />
          </div>
          <button
            type="button"
            disabled={resolvingLink}
            onClick={() => void handleApplyPaste()}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold shrink-0"
          >
            {resolvingLink ? 'Resolving...' : 'Pin Exact'}
          </button>
        </div>
        {pasteNotice && <p className="text-[11px] font-semibold text-amber-900">{pasteNotice}</p>}
      </div>

      {/* Search Place / Landmark */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={placeQuery}
              onChange={(e) => {
                const v = e.target.value;
                setPlaceQuery(v);
                if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
                if (v.trim().length >= 3 && !parseCoordinatesOrGoogleMapsUrl(v)) {
                  searchDebounceRef.current = setTimeout(() => {
                    void handleSearchPlace(v);
                  }, 420);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSearchPlace();
                }
              }}
              placeholder="Type landmark in Hetauda (auto-searches: School Road, Main Road, Bus Park)..."
              className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-xl text-xs bg-white"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleSearchPlace()}
            disabled={searchingPlace}
            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold shrink-0 hover:bg-slate-800 disabled:opacity-50"
          >
            {searchingPlace ? 'Searching...' : 'Find Area'}
          </button>
        </div>

        {searchResults.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl divide-y max-h-36 overflow-y-auto">
            {searchResults.map((res, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  const lat = Number(Number(res.lat).toFixed(6));
                  const lng = Number(Number(res.lon).toFixed(6));
                  onChange(lat, lng, res.display_name.split(',').slice(0, 3).join(',').trim());
                  mapInstanceRef.current?.setView([lat, lng], 18);
                  setSearchResults([]);
                }}
                className="w-full text-left px-3 py-2 text-xs hover:bg-emerald-50 text-slate-700 font-medium"
              >
                {res.display_name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {HETAUDA_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => {
              onChange(preset.lat, preset.lng, preset.label);
              mapInstanceRef.current?.setView([preset.lat, preset.lng], 17);
            }}
            className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white border border-gray-200 hover:border-[#25A689] text-slate-700 transition-colors"
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Interactive Click-and-Drag Map with Center Crosshair Pin Button */}
      <div className="w-full h-80 rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 relative">
        <div ref={mapContainerRef} className="w-full h-full z-0" />
        {leafletReady && (
          <>
            <div className="pointer-events-none absolute inset-0 z-[450] flex items-center justify-center">
              <div className="w-6 h-6 rounded-full border-2 border-[#F26A1B]/80 bg-white/25 flex items-center justify-center shadow">
                <div className="w-1.5 h-1.5 rounded-full bg-[#F26A1B]" />
              </div>
            </div>
            <button
              type="button"
              onClick={handlePinMapCenter}
              className="absolute top-2.5 right-2.5 z-[500] inline-flex items-center gap-1.5 bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold px-3 py-1.5 rounded-xl shadow-lg"
            >
              <Crosshair size={13} />
              <span>Drop Pin at Center</span>
            </button>
            <div className="absolute bottom-2 left-2 z-[500] bg-slate-900/85 text-white text-[11px] font-medium px-2.5 py-1 rounded-lg pointer-events-none inline-flex items-center gap-1.5">
              <Crosshair size={12} className="text-[#F26A1B]" />
              <span>Click map, drag orange pin, or align center target and click Drop Pin at Center</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
