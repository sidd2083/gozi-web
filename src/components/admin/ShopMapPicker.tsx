'use client';

import React, { useEffect, useMemo } from 'react';
import { MapPin, Navigation } from 'lucide-react';
import { toSafeNumber } from '@/lib/numberUtils';

interface ShopMapPickerProps {
  latitude: number;
  longitude: number;
  onChange: (lat: number, lng: number) => void;
}

const HETAUDA_PRESETS = [
  { label: 'School Road, Hetauda-4', lat: 27.4287, lng: 85.0331 },
  { label: 'Main Road / Buddha Chowk', lat: 27.4252, lng: 85.0322 },
  { label: 'Gozi Central Hub', lat: 27.421278, lng: 85.042722 },
  { label: 'Bus Park / Chisapani', lat: 27.4314, lng: 85.0268 },
];

export const ShopMapPicker: React.FC<ShopMapPickerProps> = ({
  latitude,
  longitude,
  onChange,
}) => {
  const safeLat = toSafeNumber(latitude, 27.4287);
  const safeLng = toSafeNumber(longitude, 85.0331);

  useEffect(() => {
    const handleMsg = (event: MessageEvent) => {
      if (event.data && event.data.type === 'GOZI_MAP_PIN') {
        const nextLat = toSafeNumber(event.data.lat, safeLat);
        const nextLng = toSafeNumber(event.data.lng, safeLng);
        onChange(Number(nextLat.toFixed(6)), Number(nextLng.toFixed(6)));
      }
    };
    window.addEventListener('message', handleMsg);
    return () => window.removeEventListener('message', handleMsg);
  }, [onChange, safeLat, safeLng]);

  const mapHtml = useMemo(() => {
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; font-family: sans-serif; }
    .hint {
      position: absolute; bottom: 8px; left: 8px; z-index: 999;
      background: rgba(15, 23, 42, 0.85); color: #fff;
      padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 600;
      pointer-events: none;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <div class="hint">Click anywhere on the map or drag pin to set shop location</div>
  <script>
    var lat = ${safeLat};
    var lng = ${safeLng};
    var map = L.map('map').setView([lat, lng], 15);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(map);
    var marker = L.marker([lat, lng], { draggable: true }).addTo(map);
    function emit(p) {
      window.parent.postMessage({ type: 'GOZI_MAP_PIN', lat: p.lat, lng: p.lng }, '*');
    }
    marker.on('dragend', function(e) { emit(e.target.getLatLng()); });
    map.on('click', function(e) {
      marker.setLatLng(e.latlng);
      emit(e.latlng);
    });
  </script>
</body>
</html>`;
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
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
          <MapPin size={14} className="text-[#25A689]" />
          <span>Interactive Shop Pin ({safeLat.toFixed(5)}, {safeLng.toFixed(5)})</span>
        </div>
        <button
          type="button"
          onClick={handleUseCurrentLocation}
          className="inline-flex items-center gap-1 text-xs font-bold text-[#25A689] hover:text-[#1d856d] bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200"
        >
          <Navigation size={12} />
          Use My GPS
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {HETAUDA_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => onChange(preset.lat, preset.lng)}
            className="text-[11px] font-semibold px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="w-full h-56 rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
        <iframe
          title="Shop Location Pin Selector"
          srcDoc={mapHtml}
          className="w-full h-full border-0"
          sandbox="allow-scripts"
        />
      </div>
    </div>
  );
};
