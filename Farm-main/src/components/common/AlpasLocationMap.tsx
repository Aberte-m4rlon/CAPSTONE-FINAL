import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Check,
  Compass,
  Copy,
  Crosshair,
  Layers,
  MapPin,
  Navigation,
} from 'lucide-react';
import {
  calculateCompassDirection,
  calculateDistanceMeters,
  formatDistanceLabel,
} from '../../lib/qrLocation';

export interface AlpasLocationMapProps {
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  precision?: 'gps' | 'ip' | 'unknown';
  title?: string | null;
  subtitle?: string | null;
  height?: number | string;
  compact?: boolean;
  showDistanceFinder?: boolean;
}

type MapLayerMode = 'street' | 'satellite';

const STREET_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const STREET_ATTRIBUTION = '&copy; OpenStreetMap contributors';

const SATELLITE_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const SATELLITE_ATTRIBUTION = 'Tiles &copy; Esri';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createPinIcon(isExactGps: boolean): L.DivIcon {
  const coreColor = isExactGps ? '#DC2626' : '#0284C7';
  const pulseColor = isExactGps ? 'rgba(220, 38, 38, 0.32)' : 'rgba(2, 132, 199, 0.30)';
  return L.divIcon({
    className: 'alpas-map-pin-wrapper',
    html: `
      <div style="position:relative;width:36px;height:36px;display:flex;align-items:center;justify-content:center;">
        <span class="alpas-map-pulse" style="position:absolute;inset:0;border-radius:9999px;background:${pulseColor};"></span>
        <span style="position:relative;width:18px;height:18px;border-radius:9999px;background:${coreColor};border:3px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.35);"></span>
      </div>
    `,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    popupAnchor: [0, -16],
  });
}

function createFarmerIcon(): L.DivIcon {
  return L.divIcon({
    className: 'alpas-map-farmer-wrapper',
    html: `
      <div style="position:relative;width:28px;height:28px;display:flex;align-items:center;justify-content:center;">
        <span style="position:absolute;inset:0;border-radius:9999px;background:rgba(37,99,235,0.24);"></span>
        <span style="position:relative;width:14px;height:14px;border-radius:9999px;background:#2563EB;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(37,99,235,0.45);"></span>
      </div>
    `,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -12],
  });
}

export function AlpasLocationMap({
  latitude,
  longitude,
  accuracyMeters = null,
  precision = 'gps',
  title,
  subtitle,
  height = 420,
  compact = false,
  showDistanceFinder = !compact,
}: AlpasLocationMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const pinGroupRef = useRef<L.LayerGroup | null>(null);
  const farmerGroupRef = useRef<L.LayerGroup | null>(null);

  const [layerMode, setLayerMode] = useState<MapLayerMode>('street');
  const [copied, setCopied] = useState(false);
  const [locatingMe, setLocatingMe] = useState(false);
  const [myPosition, setMyPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [locateError, setLocateError] = useState<string | null>(null);

  const isExactGps = precision === 'gps';
  const defaultZoom = isExactGps ? 16 : 13;

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [latitude, longitude],
      zoom: defaultZoom,
      zoomControl: !compact,
      scrollWheelZoom: !compact,
      attributionControl: true,
    });

    const tileLayer = L.tileLayer(STREET_TILE_URL, {
      maxZoom: 19,
      attribution: STREET_ATTRIBUTION,
    }).addTo(map);

    const pinGroup = L.layerGroup().addTo(map);
    const farmerGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    tileLayerRef.current = tileLayer;
    pinGroupRef.current = pinGroup;
    farmerGroupRef.current = farmerGroup;

    // Ensure tiles size correctly after CSS layout settles
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      pinGroupRef.current = null;
      farmerGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch Street vs Satellite tile layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const nextUrl = layerMode === 'satellite' ? SATELLITE_TILE_URL : STREET_TILE_URL;
    const nextAttribution = layerMode === 'satellite' ? SATELLITE_ATTRIBUTION : STREET_ATTRIBUTION;
    tileLayerRef.current = L.tileLayer(nextUrl, {
      maxZoom: 19,
      attribution: nextAttribution,
    }).addTo(map);
  }, [layerMode]);

  // Update scanned pin marker + accuracy radius circle whenever coordinates change
  useEffect(() => {
    const map = mapRef.current;
    const pinGroup = pinGroupRef.current;
    if (!map || !pinGroup) return;

    pinGroup.clearLayers();

    const radius =
      typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) && accuracyMeters > 0
        ? Math.min(Math.max(accuracyMeters, 15), 2500)
        : isExactGps
          ? 35
          : 1200;

    L.circle([latitude, longitude], {
      radius,
      color: isExactGps ? '#DC2626' : '#0284C7',
      weight: 1.5,
      fillColor: isExactGps ? '#EF4444' : '#0EA5E9',
      fillOpacity: 0.14,
    }).addTo(pinGroup);

    const marker = L.marker([latitude, longitude], {
      icon: createPinIcon(isExactGps),
    }).addTo(pinGroup);

    const popupTitle = escapeHtml(title || 'Lokasyon ng QR Scan');
    const popupSub = subtitle ? `<div style="font-size:12px;color:#475569;margin-top:3px;">${escapeHtml(subtitle)}</div>` : '';
    const coordLine = `<div style="font-size:11px;color:#64748B;margin-top:4px;font-family:monospace;">${latitude.toFixed(5)}, ${longitude.toFixed(5)}</div>`;
    marker.bindPopup(`<div style="min-width:160px;"><strong style="font-size:13px;color:#0F172A;">${popupTitle}</strong>${popupSub}${coordLine}</div>`);

    if (!compact) {
      marker.openPopup();
    }

    map.setView([latitude, longitude], defaultZoom, { animate: true });
    window.setTimeout(() => map.invalidateSize(), 120);
  }, [latitude, longitude, accuracyMeters, isExactGps, title, subtitle, compact, defaultZoom]);

  // Plot farmer's current location + tracking line to scanned pin
  useEffect(() => {
    const map = mapRef.current;
    const farmerGroup = farmerGroupRef.current;
    if (!map || !farmerGroup) return;

    farmerGroup.clearLayers();
    if (!myPosition) return;

    L.marker([myPosition.lat, myPosition.lng], {
      icon: createFarmerIcon(),
    })
      .bindPopup('<strong style="font-size:12.5px;color:#1E3A8A;">Ang Iyong Lokasyon</strong>')
      .addTo(farmerGroup);

    L.polyline(
      [
        [myPosition.lat, myPosition.lng],
        [latitude, longitude],
      ],
      {
        color: '#16A34A',
        weight: 3,
        dashArray: '8, 8',
        opacity: 0.9,
      },
    ).addTo(farmerGroup);

    const bounds = L.latLngBounds(
      [myPosition.lat, myPosition.lng],
      [latitude, longitude],
    );
    map.fitBounds(bounds.pad(0.25), { maxZoom: 17, animate: true });
  }, [myPosition, latitude, longitude]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    map.setView([latitude, longitude], defaultZoom, { animate: true });
  };

  const handleLocateMe = () => {
    setLocateError(null);
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocateError('Hindi suportado ang GPS sa browser na ito.');
      return;
    }
    setLocatingMe(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setMyPosition({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocatingMe(false);
      },
      () => {
        setLocateError('Hindi makuha ang iyong GPS lokasyon. Payagan ang location access.');
        setLocatingMe(false);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30_000 },
    );
  };

  const handleCopyCoords = async () => {
    const coordStr = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
    try {
      await navigator.clipboard.writeText(coordStr);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard fallback
    }
  };

  const distanceMeters = myPosition
    ? calculateDistanceMeters(myPosition.lat, myPosition.lng, latitude, longitude)
    : null;
  const compassDir = myPosition
    ? calculateCompassDirection(myPosition.lat, myPosition.lng, latitude, longitude)
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <style>{`
        @keyframes alpasMapPulse {
          0% { transform: scale(0.75); opacity: 0.85; }
          70% { transform: scale(1.45); opacity: 0.15; }
          100% { transform: scale(1.65); opacity: 0; }
        }
        .alpas-map-pulse {
          animation: alpasMapPulse 1.8s ease-out infinite;
        }
        .alpas-built-in-map .leaflet-control-attribution {
          font-size: 10px;
          background: rgba(255, 255, 255, 0.82);
          backdrop-filter: blur(4px);
        }
        .alpas-map-precision-badge {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 4px 10px;
          border-radius: 999px;
          font-size: 11.5px;
          font-weight: 700;
        }
        .alpas-map-precision-badge.is-gps {
          background: rgba(220, 38, 38, 0.12);
          color: #B91C1C;
          border: 1px solid rgba(220, 38, 38, 0.25);
        }
        [data-theme="dark"] .alpas-map-precision-badge.is-gps {
          background: rgba(239, 68, 68, 0.20);
          color: #FCA5A5;
          border-color: rgba(248, 113, 113, 0.38);
        }
        .alpas-map-precision-badge.is-ip {
          background: rgba(2, 132, 199, 0.12);
          color: #0369A1;
          border: 1px solid rgba(2, 132, 199, 0.25);
        }
        [data-theme="dark"] .alpas-map-precision-badge.is-ip {
          background: rgba(56, 189, 248, 0.18);
          color: #7DD3FC;
          border-color: rgba(56, 189, 248, 0.35);
        }
        .alpas-map-distance-banner {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 8px;
          padding: 10px 14px;
          border-radius: 12px;
          background: rgba(22, 163, 74, 0.10);
          border: 1px solid rgba(22, 163, 74, 0.28);
          color: #14532D;
          font-size: 13px;
          font-weight: 700;
        }
        .alpas-map-distance-dir {
          font-size: 12px;
          font-weight: 600;
          color: #166534;
        }
        [data-theme="dark"] .alpas-map-distance-banner {
          background: rgba(34, 197, 94, 0.16);
          border-color: rgba(74, 222, 128, 0.35);
          color: #DCFCE7;
        }
        [data-theme="dark"] .alpas-map-distance-dir {
          color: #86EFAC;
        }
        .alpas-map-error-banner {
          padding: 8px 12px;
          border-radius: 10px;
          background: rgba(239, 68, 68, 0.08);
          border: 1px solid rgba(239, 68, 68, 0.24);
          color: #B91C1C;
          font-size: 12px;
          font-weight: 600;
        }
        [data-theme="dark"] .alpas-map-error-banner {
          background: rgba(239, 68, 68, 0.18);
          border-color: rgba(248, 113, 113, 0.36);
          color: #FCA5A5;
        }
      `}</style>

      {/* Built-in Map Controls Toolbar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className={`alpas-map-precision-badge ${isExactGps ? 'is-gps' : 'is-ip'}`}>
            <MapPin size={13} />
            <span>
              {isExactGps
                ? `Eksaktong GPS${accuracyMeters ? ` (±${Math.round(accuracyMeters)}m)` : ''}`
                : 'Tinatayang Lokasyon (IP)'}
            </span>
          </span>
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {/* Street / Satellite Switcher */}
          <div
            role="group"
            aria-label="Uri ng Mapa"
            style={{
              display: 'inline-flex',
              borderRadius: 10,
              overflow: 'hidden',
              border: '1px solid var(--alpafarm-border-strong, rgba(15, 23, 42, 0.14))',
              background: 'var(--neu-surface, #ffffff)',
            }}
          >
            <button
              type="button"
              onClick={() => setLayerMode('street')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '5px 10px',
                border: 'none',
                background: layerMode === 'street' ? '#15803D' : 'transparent',
                color: layerMode === 'street' ? '#FFFFFF' : 'var(--alpafarm-text, #1E293B)',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Layers size={13} />
              <span>Mapa</span>
            </button>
            <button
              type="button"
              onClick={() => setLayerMode('satellite')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '5px 10px',
                border: 'none',
                background: layerMode === 'satellite' ? '#15803D' : 'transparent',
                color: layerMode === 'satellite' ? '#FFFFFF' : 'var(--alpafarm-text, #1E293B)',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <span>Satellite</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleRecenter}
            title="I-sentro sa Pin"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '5px 10px',
              borderRadius: 10,
              border: '1px solid var(--alpafarm-border-strong, rgba(15, 23, 42, 0.14))',
              background: 'var(--neu-surface, #ffffff)',
              color: 'var(--alpafarm-text, #1E293B)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <Crosshair size={13} />
            {!compact && <span>I-sentro</span>}
          </button>

          {showDistanceFinder && (
            <button
              type="button"
              onClick={handleLocateMe}
              disabled={locatingMe}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '5px 11px',
                borderRadius: 10,
                border: 'none',
                background: 'linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%)',
                color: '#FFFFFF',
                fontSize: 12,
                fontWeight: 700,
                cursor: locatingMe ? 'wait' : 'pointer',
                opacity: locatingMe ? 0.75 : 1,
              }}
            >
              <Navigation size={13} />
              <span>{locatingMe ? 'Kinukuha…' : 'Lokasyon Ko'}</span>
            </button>
          )}

          {!compact && (
            <button
              type="button"
              onClick={() => void handleCopyCoords()}
              title="Kopyahin ang Coordinates"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '5px 10px',
                borderRadius: 10,
                border: '1px solid var(--alpafarm-border-strong, rgba(15, 23, 42, 0.14))',
                background: 'var(--neu-surface, #ffffff)',
                color: 'var(--alpafarm-text, #1E293B)',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {copied ? <Check size={13} color="#16A34A" /> : <Copy size={13} />}
              <span>{copied ? 'Nakopya' : 'Coordinates'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Distance & Compass Banner when farmer clicks "Lokasyon Ko" */}
      {distanceMeters !== null && compassDir && (
        <div className="alpas-map-distance-banner">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Compass size={16} />
            <span>Layo mula sa iyo: {formatDistanceLabel(distanceMeters)}</span>
          </span>
          <span className="alpas-map-distance-dir">
            Direksyon: {compassDir}
          </span>
        </div>
      )}

      {locateError && (
        <div className="alpas-map-error-banner">
          {locateError}
        </div>
      )}

      {/* Interactive Leaflet Map Canvas */}
      <div
        className="alpas-built-in-map"
        style={{
          position: 'relative',
          width: '100%',
          height: typeof height === 'number' ? `${height}px` : height,
          borderRadius: 16,
          overflow: 'hidden',
          border: '1px solid var(--alpafarm-border-strong, rgba(15, 23, 42, 0.12))',
          boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
          zIndex: 1,
        }}
      >
        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      </div>
    </div>
  );
}
