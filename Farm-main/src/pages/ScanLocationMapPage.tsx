import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Clock,
  MapPin,
  PawPrint,
  QrCode,
  Smartphone,
} from 'lucide-react';
import { useNotifications } from '../context/NotificationContext';
import { useFarmData } from '../lib/useFarmData';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { AlpasLocationMap } from '../components/common/AlpasLocationMap';
import {
  buildQrLocationPath,
  extractQrScanPinFromNotification,
  parseQrLocationSearch,
  type QrScanPinData,
} from '../lib/qrLocation';

function formatScanTimestamp(raw?: string | null): string {
  if (!raw) return 'Kamakailan';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return 'Kamakailan';
  return date.toLocaleString('fil-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ScanLocationMapPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { notifications } = useNotifications();
  const { animals } = useFarmData();

  const urlPin = useMemo(
    () => parseQrLocationSearch(location.search),
    [location.search],
  );

  const recentScanPins = useMemo<Array<QrScanPinData & { notificationId: string; title: string }>>(() => {
    const list: Array<QrScanPinData & { notificationId: string; title: string }> = [];
    const seen = new Set<string>();
    for (const notif of notifications) {
      const pin = extractQrScanPinFromNotification(notif);
      if (!pin) continue;
      const dedupeKey = `${pin.latitude.toFixed(4)}:${pin.longitude.toFixed(4)}:${pin.animalId || ''}:${pin.scannedAt || notif.id}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      list.push({
        ...pin,
        notificationId: notif.id,
        title: notif.title || 'QR Code Scan',
      });
    }
    return list;
  }, [notifications]);

  const activePin: QrScanPinData | null = urlPin || recentScanPins[0] || null;

  const matchedAnimal = useMemo(() => {
    if (!activePin) return null;
    if (activePin.animalId) {
      const byId = animals.find((a) => a.id === activePin.animalId);
      if (byId) return byId;
    }
    if (activePin.animalTag) {
      const tagLower = activePin.animalTag.trim().toLowerCase();
      return animals.find((a) => String(a.tag_id || '').trim().toLowerCase() === tagLower) || null;
    }
    return null;
  }, [activePin, animals]);

  const displayAnimalName = activePin?.animalName || matchedAnimal?.name || 'Hayop';
  const displayAnimalTag = activePin?.animalTag || matchedAnimal?.tag_id || '';
  const targetAnimalId = activePin?.animalId || matchedAnimal?.id || null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Top Header */}
      <section className="alerts-header-card">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => navigate('/daily-alerts')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '5px 10px',
                borderRadius: 10,
                border: '1px solid var(--alpafarm-border-strong, rgba(15, 23, 42, 0.14))',
                background: 'var(--neu-surface, #ffffff)',
                color: 'var(--alpafarm-text, #1E293B)',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <ArrowLeft size={14} />
              <span>Mga Paalala</span>
            </button>
            <h1 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>
              Mapa ng Lokasyon ng QR Scan
            </h1>
          </div>
          <p style={{ color: 'var(--alpafarm-text-secondary)', fontSize: 12.5, margin: 0 }}>
            Sariling interactive map ng ALPASFARM para matukoy kung saan na-scan ang QR code ng iyong alaga.
          </p>
        </div>

        {targetAnimalId && (
          <button
            type="button"
            onClick={() => navigate(`/animals/${targetAnimalId}`)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '9px 14px',
              borderRadius: 12,
              border: 'none',
              background: 'linear-gradient(135deg, #15803D 0%, #16A34A 100%)',
              color: '#FFFFFF',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              boxShadow: '0 4px 12px rgba(22, 163, 74, 0.24)',
              whiteSpace: 'nowrap',
            }}
          >
            <PawPrint size={15} />
            <span>Profile ng Hayop</span>
          </button>
        )}
      </section>

      {!activePin ? (
        <Card variant="glass" padding="lg">
          <EmptyState
            icon={<QrCode size={34} />}
            title="Wala pang naitalang lokasyon ng QR scan"
            description="Kapag may nag-scan ng QR code ng iyong hayop, awtomatikong lalabas dito sa sariling mapa ng ALPASFARM ang eksaktong lokasyon ng phone."
          />
        </Card>
      ) : (
        <>
          {/* Main Built-In Map Card */}
          <Card variant="glass" padding="md">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Scanned Animal & Location Metadata Header */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10,
                  paddingBottom: 12,
                  borderBottom: '1px solid var(--border-light, rgba(15, 23, 42, 0.08))',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                  <span
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: 12,
                      background: activePin.precision === 'gps'
                        ? 'rgba(220, 38, 38, 0.12)'
                        : 'rgba(2, 132, 199, 0.12)',
                      color: activePin.precision === 'gps' ? '#DC2626' : '#0284C7',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <MapPin size={21} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 16, fontWeight: 800, color: 'var(--alpafarm-text, #0F172A)' }}>
                        {displayAnimalName}
                        {displayAnimalTag ? ` (${displayAnimalTag})` : ''}
                      </span>
                      <Badge variant={activePin.precision === 'gps' ? 'danger' : 'info'} size="sm">
                        {activePin.precision === 'gps' ? 'Eksaktong GPS' : 'Tinatayang IP'}
                      </Badge>
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--alpafarm-text-secondary, #475569)', marginTop: 3 }}>
                      {activePin.placeName || `${activePin.latitude.toFixed(5)}, ${activePin.longitude.toFixed(5)}`}
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    flexWrap: 'wrap',
                    fontSize: 12,
                    color: 'var(--alpafarm-text-secondary, #64748B)',
                  }}
                >
                  {activePin.deviceLabel && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Smartphone size={14} />
                      <span>{activePin.deviceLabel}</span>
                    </span>
                  )}
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Clock size={14} />
                    <span>{formatScanTimestamp(activePin.scannedAt)}</span>
                  </span>
                </div>
              </div>

              {/* Interactive Built-In Leaflet Map */}
              <AlpasLocationMap
                latitude={activePin.latitude}
                longitude={activePin.longitude}
                accuracyMeters={activePin.accuracyMeters}
                precision={activePin.precision}
                title={`${displayAnimalName}${displayAnimalTag ? ` (${displayAnimalTag})` : ''}`}
                subtitle={activePin.placeName || 'Lokasyon kung saan na-scan ang QR code'}
                height={430}
                showDistanceFinder
              />

              {/* Coordinates Strip */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'var(--neu-surface-soft, rgba(15, 23, 42, 0.03))',
                    border: '1px solid var(--border-light, rgba(15, 23, 42, 0.06))',
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--alpafarm-text-secondary, #64748B)' }}>
                    Coordinates (Lat, Lng)
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 2, fontFamily: 'monospace' }}>
                    {activePin.latitude.toFixed(6)}, {activePin.longitude.toFixed(6)}
                  </div>
                </div>

                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'var(--neu-surface-soft, rgba(15, 23, 42, 0.03))',
                    border: '1px solid var(--border-light, rgba(15, 23, 42, 0.06))',
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--alpafarm-text-secondary, #64748B)' }}>
                    Katumpakan ng Lokasyon
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 2 }}>
                    {activePin.precision === 'gps'
                      ? activePin.accuracyMeters
                        ? `GPS (±${Math.round(activePin.accuracyMeters)} metro)`
                        : 'Eksaktong GPS'
                      : 'Tinatayang lokasyon mula sa network'}
                  </div>
                </div>

                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'var(--neu-surface-soft, rgba(15, 23, 42, 0.03))',
                    border: '1px solid var(--border-light, rgba(15, 23, 42, 0.06))',
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--alpafarm-text-secondary, #64748B)' }}>
                    Lugar / Address
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 2 }}>
                    {activePin.placeName || 'Walang naitalang address'}
                  </div>
                </div>
              </div>
            </div>
          </Card>

          {/* Recent QR Scan Pins History */}
          {recentScanPins.length > 0 && (
            <Card variant="glass" padding="md">
              <div style={{ marginBottom: 10 }}>
                <h2 style={{ fontSize: 15, fontWeight: 800, margin: 0 }}>
                  Mga Kamakailang QR Scan
                </h2>
                <p style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary, #64748B)', margin: '2px 0 0' }}>
                  Pindutin ang alinmang tala para ilipat ang pin sa mapa.
                </p>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {recentScanPins.slice(0, 10).map((item) => {
                  const isActive =
                    Math.abs(item.latitude - activePin.latitude) < 0.00001 &&
                    Math.abs(item.longitude - activePin.longitude) < 0.00001 &&
                    (item.scannedAt || '') === (activePin.scannedAt || '');
                  return (
                    <button
                      key={item.notificationId}
                      type="button"
                      onClick={() => navigate(buildQrLocationPath(item))}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        width: '100%',
                        textAlign: 'left',
                        padding: '10px 12px',
                        borderRadius: 12,
                        border: isActive
                          ? '1.5px solid #15803D'
                          : '1px solid var(--border-light, rgba(15, 23, 42, 0.08))',
                        background: isActive
                          ? 'rgba(22, 163, 74, 0.08)'
                          : 'var(--card-bg, rgba(255, 255, 255, 0.65))',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--alpafarm-text, #0F172A)' }}>
                          {item.animalName || item.title}
                          {item.animalTag ? ` (${item.animalTag})` : ''}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary, #64748B)', marginTop: 2 }}>
                          {item.placeName || `${item.latitude.toFixed(5)}, ${item.longitude.toFixed(5)}`}
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
                        <Badge variant={item.precision === 'gps' ? 'danger' : 'info'} size="sm">
                          {item.precision === 'gps' ? 'GPS' : 'IP'}
                        </Badge>
                        <span style={{ fontSize: 11, color: 'var(--alpafarm-text-secondary, #94A3B8)' }}>
                          {formatScanTimestamp(item.scannedAt)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
