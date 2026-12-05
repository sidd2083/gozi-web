'use client';

import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Navigation, ExternalLink, Search } from 'lucide-react';
import { toSafeNumber } from '@/lib/numberUtils';

interface ShopMapPickerProps {
  latitude: number;
  longitude: number;
  onChange: (lat: number, lng: number, resolvedAddress?: string) => void;
}

const GOOGLE_MAPS_API_KEY =
  process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
  'AIzaSyDkyo7HCnxjlNUdTWenoNsHWDboecAHgdM';

const HETAUDA_PRESETS = [
  { label: 'School Road, Hetauda-4', lat: 27.4287, lng: 85.0331 },
  { label: 'Buddha Chowk / Main Road', lat: 27.4252, lng: 85.0322 },
  { label: 'Gozi Central Hub', lat: 27.421278, lng: 85.042722 },
  { label: 'Bus Park / Chisapani', lat: 27.4314, lng: 85.0268 },
  { label: 'Huprachaur', lat: 27.4296, lng: 85.0358 },
];

declare global {
  interface Window {
    google?: any;
    gm_authFailure?: () => void;
  }
}

export const ShopMapPicker: React.FC<ShopMapPickerProps> = ({
  latitude,
  longitude,
  onChange,
}) => {
  const safeLat = toSafeNumber(latitude, 27.4287);
  const safeLng = toSafeNumber(longitude, 85.0331);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const markerInstanceRef = useRef<any>(null);

  const [jsMapFailed, setJsMapFailed] = useState(false);
  const [jsMapReady, setJsMapReady] = useState(false);

  // Load Google Maps JS API once
  useEffect(() => {
    if (typeof window === 'undefined') return;

    window.gm_authFailure = () => {
      setJsMapFailed(true);
    };

    const initGoogleMap = () => {
      if (!mapContainerRef.current || !window.google?.maps) return;
      try {
        const center = { lat: safeLat, lng: safeLng };
        const map = new window.google.maps.Map(mapContainerRef.current, {
          center,
          zoom: 16,
          mapTypeControl: true,
          streetViewControl: false,
          fullscreenControl: true,
        });

        const marker = new window.google.maps.Marker({
          position: center,
          map,
          draggable: true,
          title: 'Shop Pin Location',
        });

        marker.addListener('dragend', () => {
          const pos = marker.getPosition();
          if (pos) {
            onChange(Number(pos.lat().toFixed(6)), Number(pos.lng().toFixed(6)));
          }
        });

        map.addListener('click', (e: any) => {
          if (e.latLng) {
            marker.setPosition(e.latLng);
            onChange(
              Number(e.latLng.lat().toFixed(6)),
              Number(e.latLng.lng().toFixed(6))
            );
          }
        });

        if (searchInputRef.current && window.google.maps.places) {
          const autocomplete = new window.google.maps.places.Autocomplete(
            searchInputRef.current,
            { componentRestrictions: { country: 'np' } }
          );
          autocomplete.addListener('place_changed', () => {
            const place = autocomplete.getPlace();
            if (place?.geometry?.location) {
              const loc = place.geometry.location;
              map.setCenter(loc);
              map.setZoom(17);
              marker.setPosition(loc);
              onChange(
                Number(loc.lat().toFixed(6)),
                Number(loc.lng().toFixed(6)),
                place.formatted_address || place.name
              );
            }
          });
        }

        mapInstanceRef.current = map;
        markerInstanceRef.current = marker;
        setJsMapReady(true);
      } catch {
        setJsMapFailed(true);
      }
    };

    if (window.google?.maps) {
      initGoogleMap();
      return;
    }

    const existingScript = document.getElementById('gozi-google-maps-script');
    if (existingScript) {
      existingScript.addEventListener('load', initGoogleMap);
      existingScript.addEventListener('error', () => setJsMapFailed(true));
      return;
    }

    const script = document.createElement('script');
    script.id = 'gozi-google-maps-script';
    script.src = `https://maps.googleapis.com/maps/api/js?key=${GOOGLE_MAPS_API_KEY}&libraries=places`;
    script.async = true;
    script.defer = true;
    script.onload = initGoogleMap;
    script.onerror = () => setJsMapFailed(true);
    document.head.appendChild(script);
  }, []);

  // Sync marker position when coordinates change externally (presets / GPS / inputs)
  useEffect(() => {
    if (mapInstanceRef.current && markerInstanceRef.current && window.google?.maps) {
      const pos = new window.google.maps.LatLng(safeLat, safeLng);
      markerInstanceRef.current.setPosition(pos);
      mapInstanceRef.current.panTo(pos);
    }
  }, [safeLat, safeLng]);

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onChange(
          Number(pos.coords.latitude.toFixed(6)),
          Number(pos.coords.longitude.toFixed(6))
        );
      },
      () => {},
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <MapPin size={15} className="text-[#F26A1B]" />
          <span>
            Google Maps Pin: {safeLat.toFixed(5)}, {safeLng.toFixed(5)}
          </span>
        </div>
        <div className="flex items-center gap-2">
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
            Open Google Maps
          </a>
        </div>
      </div>

      {!jsMapFailed && (
        <div className="relative">
          <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Search place or landmark on Google Maps (Hetauda, Nepal)..."
            className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-xl text-xs bg-white"
          />
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {HETAUDA_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => onChange(preset.lat, preset.lng, preset.label)}
            className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white border border-gray-200 hover:border-[#25A689] text-slate-700 transition-colors"
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="w-full h-64 rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 relative">
        {!jsMapFailed ? (
          <div ref={mapContainerRef} className="w-full h-full" />
        ) : (
          <iframe
            title="Google Maps Shop Location"
            src={`https://maps.google.com/maps?q=${safeLat},${safeLng}&z=16&output=embed`}
            className="w-full h-full border-0"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
          />
        )}
        {!jsMapFailed && jsMapReady && (
          <div className="absolute bottom-2 left-2 bg-slate-900/80 text-white text-[11px] font-medium px-2.5 py-1 rounded-lg pointer-events-none">
            Click anywhere on Google Maps or drag the pin
          </div>
        )}
      </div>
    </div>
  );
};
