import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  CalendarDays,
  CheckCircle2,
  Dna,
  Heart,
  Leaf,
  Mail,
  MapPin,
  Navigation,
  Palette,
  PawPrint,
  Phone,
  QrCode,
  ShieldCheck,
  Tag,
  User,
} from 'lucide-react';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { LanguageToggle } from '../components/common/LanguageToggle';

const AlpasLocationMap = lazy(() =>
  import('../components/common/AlpasLocationMap').then((m) => ({ default: m.AlpasLocationMap })),
);

interface SharedScanCoords {
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  precision: 'gps' | 'ip' | 'unknown';
  placeName?: string | null;
}

interface PublicAnimalData {
  tag_id: string;
  name: string;
  species: string;
  breed: string | null;
  sex: string;
  date_of_birth: string | null;
  color_markings: string | null;
  photo_url: string | null;
  current_status: string;
  birth_count: number;
  owner_name?: string | null;
  farm_name?: string | null;
  owner_phone?: string | null;
  owner_email?: string | null;
  farm_location?: string | null;
}

function speciesLabel(species: string): string {
  return /sheep|tupa/i.test(species) ? 'Tupa' : 'Kambing';
}

function sexLabel(sex: string): string {
  return /female|inahin|babae/i.test(sex) ? 'Babae / Inahin' : 'Lalaki / Barako';
}

function statusLabel(status: string | null | undefined): string {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'deceased': return 'NAMATAY NA';
    case 'sold': return 'Nabenta';
    case 'transferred': return 'Nailipat';
    case 'archived': return 'Naka-archive';
    default: return 'Aktibo';
  }
}

function formatDate(value: string): string {
  const parsed = value.includes('T') ? new Date(value) : new Date(`${value}T00:00:00`);
  if (isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString('fil-PH', {
    year: 'numeric', month: 'long', day: 'numeric',
  });
}

function getOrCreateScanSessionId(token: string): string {
  const storageKey = `alpas_qr_scan_session_${token}`;
  try {
    const existing = window.sessionStorage.getItem(storageKey);
    if (existing) return existing;
    const next = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(storageKey, next);
    return next;
  } catch {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function PublicAnimalPage() {
  const { id: token } = useParams<{ id: string }>();
  const [animal, setAnimal] = useState<PublicAnimalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [scanNotifyState, setScanNotifyState] = useState<'idle' | 'sending' | 'sent_gps' | 'sent_ip' | 'error'>('idle');
  const [sharedLocationText, setSharedLocationText] = useState<string | null>(null);
  const [sharedCoords, setSharedCoords] = useState<SharedScanCoords | null>(null);
  const scanAlertTriggeredRef = useRef<string | null>(null);

  const reportQrScan = useCallback(async (
    qrToken: string,
    coords?: { latitude: number; longitude: number; accuracyMeters?: number },
  ) => {
    const scanSessionId = getOrCreateScanSessionId(qrToken);
    const res = await fetch('/api/animals/qr-scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: qrToken,
        scanSessionId,
        locationSource: coords ? 'gps' : 'ip',
        ...(coords
          ? {
              latitude: coords.latitude,
              longitude: coords.longitude,
              accuracyMeters: coords.accuracyMeters,
            }
          : {}),
      }),
    });
    const data = await res.json().catch(() => ({})) as {
      ok?: boolean;
      locationPrecision?: 'gps' | 'ip' | 'unknown';
      locationLabel?: string;
      latitude?: number | null;
      longitude?: number | null;
      accuracyMeters?: number | null;
      placeName?: string | null;
    };
    if (res.ok && data.ok) {
      setSharedLocationText(data.locationLabel || null);
      const precision = data.locationPrecision || (coords ? 'gps' : 'ip');
      const lat = typeof data.latitude === 'number' ? data.latitude : coords?.latitude ?? null;
      const lng = typeof data.longitude === 'number' ? data.longitude : coords?.longitude ?? null;
      if (lat !== null && lng !== null) {
        setSharedCoords({
          latitude: lat,
          longitude: lng,
          accuracyMeters: typeof data.accuracyMeters === 'number' ? data.accuracyMeters : coords?.accuracyMeters ?? null,
          precision,
          placeName: data.placeName || data.locationLabel || null,
        });
      }
      setScanNotifyState(precision === 'gps' ? 'sent_gps' : 'sent_ip');
    }
  }, []);

  const requestExactGpsAndNotify = useCallback((qrToken: string, fallbackToIp: boolean) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      if (fallbackToIp) {
        void reportQrScan(qrToken).catch(() => {});
      }
      return;
    }

    setScanNotifyState('sending');
    let settled = false;
    const fallbackTimer = fallbackToIp
      ? window.setTimeout(() => {
          if (settled) return;
          settled = true;
          void reportQrScan(qrToken).catch(() => {});
        }, 6500)
      : null;

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (settled) {
          // Even if IP alert fired first, upgrade owner with exact GPS pin
          void reportQrScan(qrToken, {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracyMeters: position.coords.accuracy,
          }).catch(() => {});
          return;
        }
        settled = true;
        if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
        void reportQrScan(qrToken, {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
        }).catch(() => setScanNotifyState('error'));
      },
      () => {
        if (settled) return;
        settled = true;
        if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
        if (fallbackToIp) {
          void reportQrScan(qrToken).catch(() => {});
        } else {
          setScanNotifyState('error');
        }
      },
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 60_000 },
    );
  }, [reportQrScan]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setAnimal(null);
    setError('');
    setScanNotifyState('idle');
    setSharedLocationText(null);
    setSharedCoords(null);

    if (!token || !/^[0-9a-f-]{36}$/i.test(token)) {
      setError('Hindi valid ang QR code.');
      setLoading(false);
      return () => controller.abort();
    }

    fetch(`/api/public-animal?token=${encodeURIComponent(token)}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({})) as { error?: string } & Partial<PublicAnimalData>;
        if (!response.ok) throw new Error(payload.error || 'Hindi mahanap ang Kambing/Tupa.');
        if (!payload.name || !payload.species || !payload.tag_id) {
          throw new Error('Hindi mahanap ang Kambing/Tupa.');
        }
        setAnimal(payload as PublicAnimalData);
        if (scanAlertTriggeredRef.current !== token) {
          scanAlertTriggeredRef.current = token;
          requestExactGpsAndNotify(token, true);
        }
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) {
          setError(requestError instanceof Error ? requestError.message : 'Hindi ma-load ang public profile.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token, requestExactGpsAndNotify]);

  const statusKey = String(animal?.current_status ?? '').trim().toLowerCase();
  const isDeceased = statusKey === 'deceased';
  const isSold = statusKey === 'sold';
  const statusPalette = isDeceased
    ? { bg: 'rgba(255, 235, 238, 0.90)', color: '#E53945', border: 'rgba(229, 57, 69, 0.28)' }
    : isSold
    ? { bg: 'rgba(227, 242, 253, 0.90)', color: '#1976D2', border: 'rgba(33, 150, 243, 0.28)' }
    : { bg: 'rgba(232, 248, 232, 0.92)', color: '#08783F', border: 'rgba(8, 120, 63, 0.24)' };

  return (
    <main
      style={{
        minHeight: '100dvh',
        padding: '20px 14px 36px',
        background: 'transparent',
        color: 'var(--primary-text, #123E2C)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
      }}
    >
      <div style={{ width: '100%', maxWidth: 640, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* ── Floating Glass Brand Header ── */}
        <header
          className="glass-medium"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            padding: '10px 16px',
            borderRadius: 20,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <img
              src="/icons/icon-192.png?v=3"
              alt="ALPAS FARM"
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                objectFit: 'cover',
                border: '1px solid rgba(255, 255, 255, 0.85)',
                boxShadow: '0 4px 12px rgba(0, 60, 35, 0.14)',
                flexShrink: 0,
              }}
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: '0.04em', color: 'var(--alpafarm-text, #004B32)', lineHeight: 1.1 }}>
                ALPAS FARM
              </div>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--alpafarm-text-secondary, #58786B)' }}>
                Digital Livestock Passport
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <LanguageToggle compact />
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '5px 11px',
                borderRadius: 9999,
                background: 'var(--alpafarm-success-soft, rgba(232, 248, 232, 0.88))',
                border: '1px solid rgba(32, 184, 106, 0.25)',
                color: 'var(--alpafarm-primary-strong, #08783F)',
                fontSize: 11.5,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              <QrCode size={13} />
              <span>QR Verified</span>
            </span>
          </div>
        </header>

        {loading ? (
          <section
            aria-live="polite"
            className="glass-medium"
            style={{
              minHeight: 260,
              display: 'grid',
              placeItems: 'center',
              borderRadius: 26,
            }}
          >
            <LoadingSpinner text="Kinukuha ang impormasyon ng alaga..." />
          </section>
        ) : error ? (
          <section
            role="alert"
            className="glass-strong"
            style={{
              padding: '32px 24px',
              textAlign: 'center',
              borderRadius: 26,
            }}
          >
            <div
              style={{
                width: 56,
                height: 56,
                borderRadius: '9999px',
                background: 'rgba(255, 235, 238, 0.90)',
                color: '#E53945',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 12,
              }}
            >
              <AlertCircle size={28} />
            </div>
            <h1 style={{ margin: '0 0 8px', fontSize: 21, fontWeight: 800, color: 'var(--primary-text, #123E2C)' }}>
              Hindi mabuksan ang profile
            </h1>
            <p style={{ margin: 0, color: 'var(--secondary-text, #58786B)', lineHeight: 1.55, fontSize: 14 }}>
              {error}
            </p>
          </section>
        ) : animal ? (
          <article
            className="glass-medium"
            style={{
              overflow: 'hidden',
              borderRadius: 28,
            }}
          >
            {/* ── Top Scenic / Photo Header ── */}
            <div
              style={{
                position: 'relative',
                minHeight: animal.photo_url ? 230 : 148,
                backgroundImage: animal.photo_url
                  ? `linear-gradient(180deg, rgba(0, 40, 24, 0.08) 0%, rgba(18, 62, 44, 0.58) 100%), url(${animal.photo_url})`
                  : `linear-gradient(135deg, rgba(232, 248, 232, 0.52) 0%, rgba(189, 232, 255, 0.35) 100%), url('/hero-pasture.jpg')`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                display: 'flex',
                alignItems: 'flex-end',
                padding: '18px clamp(18px, 4vw, 28px)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', minWidth: 0 }}>
                <div
                  style={{
                    width: 68,
                    height: 68,
                    borderRadius: 20,
                    background: 'linear-gradient(135deg, #08783F 0%, #19B957 100%)',
                    color: '#FFFFFF',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 28,
                    fontWeight: 800,
                    border: '2px solid rgba(255, 255, 255, 0.85)',
                    boxShadow: '0 10px 24px rgba(0, 48, 28, 0.25)',
                    flexShrink: 0,
                  }}
                >
                  {animal.name[0]?.toUpperCase() || 'A'}
                </div>

                <div
                  style={{
                    flex: 1,
                    minWidth: 0,
                    background: 'var(--neu-surface, rgba(255, 255, 255, 0.90))',
                    border: '1px solid var(--alpafarm-border-strong, rgba(255, 255, 255, 0.85))',
                    borderRadius: 18,
                    padding: '10px 14px',
                    boxShadow: 'var(--neu-shadow-raised, 0 8px 20px rgba(0, 60, 35, 0.12))',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <h1
                      style={{
                        margin: 0,
                        fontSize: 'clamp(1.25rem, 4vw, 1.65rem)',
                        fontWeight: 800,
                        color: 'var(--alpafarm-text, #123E2C)',
                        lineHeight: 1.15,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {animal.name}
                    </h1>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '3px 10px',
                        borderRadius: 9999,
                        background: statusPalette.bg,
                        color: statusPalette.color,
                        border: `1px solid ${statusPalette.border}`,
                        fontSize: 12,
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <span style={{ width: 6, height: 6, borderRadius: '50%', background: statusPalette.color }} />
                      {statusLabel(animal.current_status)}
                    </span>
                  </div>
                  <div style={{ marginTop: 4, fontSize: 12.5, fontWeight: 650, color: 'var(--alpafarm-text-secondary, #58786B)', display: 'flex', flexWrap: 'wrap', gap: '4px 8px' }}>
                    <span style={{ color: 'var(--alpafarm-primary-strong, #08783F)', fontWeight: 700 }}>Eartag {animal.tag_id}</span>
                    <span>•</span>
                    <span>{speciesLabel(animal.species)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* ── Body: Neumorphic Detail Cards ── */}
            <div style={{ padding: '20px clamp(16px, 4vw, 26px) 24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--alpafarm-primary-strong, #08783F)', fontSize: 12.5, fontWeight: 700, marginBottom: 14 }}>
                <ShieldCheck size={16} />
                <span>Pampublikong Profile ng Hayop</span>
              </div>

              <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 10, margin: 0 }}>
                <div className="glass-light" style={{ padding: '13px 15px', borderRadius: 18, display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ width: 38, height: 38, borderRadius: '9999px', background: 'var(--alpafarm-success-soft, #E8F8E8)', color: 'var(--alpafarm-primary-strong, #08783F)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <PawPrint size={18} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <dt style={{ color: 'var(--secondary-text, #58786B)', fontSize: 11.5, fontWeight: 600 }}>Uri</dt>
                    <dd style={{ margin: '2px 0 0', fontWeight: 700, fontSize: 14 }}>{speciesLabel(animal.species)}</dd>
                  </div>
                </div>

                <div className="glass-light" style={{ padding: '13px 15px', borderRadius: 18, display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ width: 38, height: 38, borderRadius: '9999px', background: 'var(--alpafarm-info-soft, #E3F2FD)', color: 'var(--alpafarm-blue, #2196F3)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <Dna size={18} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <dt style={{ color: 'var(--secondary-text, #58786B)', fontSize: 11.5, fontWeight: 600 }}>Lahi</dt>
                    <dd style={{ margin: '2px 0 0', fontWeight: 700, fontSize: 14 }}>{animal.breed || 'Walang tala'}</dd>
                  </div>
                </div>

                <div className="glass-light" style={{ padding: '13px 15px', borderRadius: 18, display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ width: 38, height: 38, borderRadius: '9999px', background: 'rgba(167, 139, 250, 0.16)', color: 'var(--alpafarm-purple, #8054E8)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <Tag size={17} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <dt style={{ color: 'var(--secondary-text, #58786B)', fontSize: 11.5, fontWeight: 600 }}>Kasarian</dt>
                    <dd style={{ margin: '2px 0 0', fontWeight: 700, fontSize: 14 }}>{sexLabel(animal.sex)}</dd>
                  </div>
                </div>

                {animal.date_of_birth && (
                  <div className="glass-light" style={{ padding: '13px 15px', borderRadius: 18, display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ width: 38, height: 38, borderRadius: '9999px', background: 'var(--alpafarm-warning-soft, #FFF3E0)', color: 'var(--alpafarm-warning, #F57C00)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <CalendarDays size={17} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <dt style={{ color: 'var(--secondary-text, #58786B)', fontSize: 11.5, fontWeight: 600 }}>Kapanganakan</dt>
                      <dd style={{ margin: '2px 0 0', fontWeight: 700, fontSize: 13.5 }}>{formatDate(animal.date_of_birth)}</dd>
                    </div>
                  </div>
                )}

                {/female|inahin|babae/i.test(animal.sex) && (
                  <div className="glass-light" style={{ padding: '13px 15px', borderRadius: 18, display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ width: 38, height: 38, borderRadius: '9999px', background: 'var(--alpafarm-danger-soft, #FFEBEE)', color: 'var(--alpafarm-danger, #E53945)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <Heart size={17} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <dt style={{ color: 'var(--secondary-text, #58786B)', fontSize: 11.5, fontWeight: 600 }}>Panganganak</dt>
                      <dd style={{ margin: '2px 0 0', fontWeight: 700, fontSize: 14 }}>{animal.birth_count} beses</dd>
                    </div>
                  </div>
                )}
              </dl>

              {animal.color_markings && (
                <div
                  className="glass-light"
                  style={{
                    marginTop: 10,
                    padding: '12px 15px',
                    borderRadius: 16,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    fontSize: 13.5,
                    color: 'var(--primary-text, #123E2C)',
                  }}
                >
                  <Palette size={16} color="#08783F" style={{ flexShrink: 0 }} />
                  <span>
                    <strong style={{ color: 'var(--secondary-text, #58786B)', fontWeight: 600 }}>Kulay / Marka: </strong>
                    {animal.color_markings}
                  </span>
                </div>
              )}

              {(animal.owner_name || animal.farm_name || animal.owner_phone || animal.owner_email || animal.farm_location) && (
                <section
                  aria-label="Impormasyon ng May-ari"
                  style={{
                    marginTop: 18,
                    paddingTop: 16,
                    borderTop: '1px solid var(--alpafarm-border, rgba(18, 62, 44, 0.12))',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--alpafarm-primary-strong, #08783F)', fontSize: 12.5, fontWeight: 700, marginBottom: 12 }}>
                    <User size={15} />
                    <span>May-ari at Impormasyon sa Pakikipag-ugnayan</span>
                  </div>

                  <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10, margin: 0 }}>
                    {(animal.owner_name || animal.farm_name) && (
                      <div className="glass-light" style={{ padding: '13px 15px', borderRadius: 18, display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span style={{ width: 38, height: 38, borderRadius: '9999px', background: 'var(--alpafarm-success-soft, #E8F8E8)', color: 'var(--alpafarm-primary-strong, #08783F)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <Building2 size={17} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <dt style={{ color: 'var(--secondary-text, #58786B)', fontSize: 11.5, fontWeight: 600 }}>May-ari / Bukid</dt>
                          <dd style={{ margin: '2px 0 0', fontWeight: 700, fontSize: 13.5, overflowWrap: 'anywhere' }}>
                            {animal.owner_name || animal.farm_name}
                            {animal.owner_name && animal.farm_name && animal.farm_name !== animal.owner_name ? (
                              <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--secondary-text, #58786B)', marginTop: 1 }}>
                                {animal.farm_name}
                              </span>
                            ) : null}
                          </dd>
                        </div>
                      </div>
                    )}

                    {animal.owner_phone && (
                      <div className="glass-light" style={{ padding: '13px 15px', borderRadius: 18, display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span style={{ width: 38, height: 38, borderRadius: '9999px', background: 'var(--alpafarm-info-soft, #E3F2FD)', color: 'var(--alpafarm-blue, #1976D2)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <Phone size={17} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <dt style={{ color: 'var(--secondary-text, #58786B)', fontSize: 11.5, fontWeight: 600 }}>Telepono / Mobile</dt>
                          <dd style={{ margin: '2px 0 0', fontWeight: 700, fontSize: 14 }}>
                            <a
                              href={`tel:${animal.owner_phone.replace(/[^\d+]/g, '') || animal.owner_phone}`}
                              style={{ color: 'var(--alpafarm-primary-strong, #08783F)', textDecoration: 'none' }}
                            >
                              {animal.owner_phone}
                            </a>
                          </dd>
                        </div>
                      </div>
                    )}

                    {animal.owner_email && (
                      <div className="glass-light" style={{ padding: '13px 15px', borderRadius: 18, display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span style={{ width: 38, height: 38, borderRadius: '9999px', background: 'rgba(167, 139, 250, 0.16)', color: 'var(--alpafarm-purple, #8054E8)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <Mail size={17} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <dt style={{ color: 'var(--secondary-text, #58786B)', fontSize: 11.5, fontWeight: 600 }}>Email</dt>
                          <dd style={{ margin: '2px 0 0', fontWeight: 700, fontSize: 13.5, overflowWrap: 'anywhere' }}>
                            <a
                              href={`mailto:${animal.owner_email}`}
                              style={{ color: 'var(--alpafarm-primary-strong, #08783F)', textDecoration: 'none' }}
                            >
                              {animal.owner_email}
                            </a>
                          </dd>
                        </div>
                      </div>
                    )}

                    {animal.farm_location && (
                      <div className="glass-light" style={{ padding: '13px 15px', borderRadius: 18, display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span style={{ width: 38, height: 38, borderRadius: '9999px', background: 'var(--alpafarm-warning-soft, #FFF3E0)', color: 'var(--alpafarm-warning, #F57C00)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <MapPin size={17} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <dt style={{ color: 'var(--secondary-text, #58786B)', fontSize: 11.5, fontWeight: 600 }}>Lokasyon ng Bukid</dt>
                          <dd style={{ margin: '2px 0 0', fontWeight: 700, fontSize: 13.5, overflowWrap: 'anywhere' }}>
                            {animal.farm_location}
                          </dd>
                        </div>
                      </div>
                    )}
                  </dl>
                </section>
              )}

              {/* ── Owner Scan Notification & Exact GPS Share Card ── */}
              {token && (
                <section
                  aria-label="Abiso sa May-ari"
                  style={{
                    marginTop: 18,
                    padding: '14px 16px',
                    borderRadius: 18,
                    background: scanNotifyState === 'sent_gps'
                      ? 'rgba(232, 248, 232, 0.86)'
                      : 'rgba(240, 249, 255, 0.85)',
                    border: scanNotifyState === 'sent_gps'
                      ? '1px solid rgba(22, 163, 74, 0.28)'
                      : '1px solid rgba(2, 132, 199, 0.24)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                    <span
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: '9999px',
                        background: scanNotifyState === 'sent_gps' ? 'rgba(22, 163, 74, 0.14)' : 'rgba(2, 132, 199, 0.14)',
                        color: scanNotifyState === 'sent_gps' ? '#15803d' : '#0369a1',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      {scanNotifyState === 'sent_gps' ? <CheckCircle2 size={18} /> : <Navigation size={17} />}
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--primary-text, #123E2C)' }}>
                        {scanNotifyState === 'sent_gps'
                          ? 'Naipadala na sa may-ari ang eksaktong lokasyon'
                          : scanNotifyState === 'sent_ip'
                          ? 'Naabisuhan na ang may-ari na na-scan ang QR code'
                          : 'Ipinapadala ang abiso sa may-ari…'}
                      </div>
                      <p style={{ margin: '3px 0 0', fontSize: 12.5, lineHeight: 1.45, color: 'var(--secondary-text, #58786B)' }}>
                        {scanNotifyState === 'sent_gps'
                          ? 'Natanggap na ng may-ari ang alert sa email at notification kasama ang lokasyon ng iyong phone.'
                          : 'Kung nakita mo ang nawawalang hayop na ito, pindutin ang button sa ibaba para maipadala ang eksaktong GPS lokasyon sa may-ari.'}
                      </p>
                      {sharedLocationText && (
                        <div style={{ marginTop: 6, fontSize: 12, fontWeight: 600, color: '#0f172a', wordBreak: 'break-word' }}>
                          {sharedLocationText}
                        </div>
                      )}
                    </div>
                  </div>

                  {sharedCoords && (
                    <Suspense fallback={null}>
                      <AlpasLocationMap
                        latitude={sharedCoords.latitude}
                        longitude={sharedCoords.longitude}
                        accuracyMeters={sharedCoords.accuracyMeters}
                        precision={sharedCoords.precision}
                        title={`${animal.name} (${animal.tag_id})`}
                        subtitle={sharedCoords.placeName || 'Lokasyon kung saan na-scan ang QR code'}
                        height={210}
                        compact
                        showDistanceFinder={false}
                      />
                    </Suspense>
                  )}

                  {scanNotifyState !== 'sent_gps' && (
                    <button
                      type="button"
                      onClick={() => requestExactGpsAndNotify(token, false)}
                      disabled={scanNotifyState === 'sending'}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        padding: '10px 16px',
                        borderRadius: 12,
                        border: 'none',
                        background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
                        color: '#FFFFFF',
                        fontWeight: 700,
                        fontSize: 13,
                        cursor: scanNotifyState === 'sending' ? 'wait' : 'pointer',
                        boxShadow: '0 4px 12px rgba(2, 132, 199, 0.24)',
                        opacity: scanNotifyState === 'sending' ? 0.75 : 1,
                      }}
                    >
                      <MapPin size={15} />
                      <span>
                        {scanNotifyState === 'sending'
                          ? 'Kinukuha ang GPS lokasyon…'
                          : 'Ibahagi ang Eksaktong Lokasyon (GPS)'}
                      </span>
                    </button>
                  )}
                </section>
              )}
            </div>
          </article>
        ) : null}

        {/* ── Frosted Footer ── */}
        <footer
          className="glass-light"
          style={{
            padding: '12px 16px',
            borderRadius: 18,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            fontSize: 12,
            color: 'var(--secondary-text, #58786B)',
          }}
        >
          <span>Ipinapakita lamang ang impormasyong itinakdang pampubliko ng may-ari.</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600, color: '#08783F' }}>
            <Leaf size={13} />
            <span>ALPASFARM</span>
          </span>
        </footer>
      </div>
    </main>
  );
}
