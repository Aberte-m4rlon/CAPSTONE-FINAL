import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Mail,
  RefreshCw,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Ban,
  RotateCw,
  ExternalLink,
} from 'lucide-react';
import { useNotifications } from '../../../context/NotificationContext';
import { Card } from '../../ui/Card';
import { Button } from '../../ui/Button';
import type { DeliveryStatus, NotificationDelivery } from '../../../types';

const STATUS_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'Lahat' },
  { id: 'sent', label: 'Naipadala (Sent)' },
  { id: 'pending', label: 'Naka-queue (Pending)' },
  { id: 'retrying', label: 'Inuulit (Retrying)' },
  { id: 'failed', label: 'Nabigo (Failed)' },
  { id: 'skipped', label: 'Nilaktawan (Skipped)' },
];

function statusVisual(status: DeliveryStatus) {
  switch (status) {
    case 'sent':
    case 'delivered':
      return { label: status === 'delivered' ? 'Delivered' : 'Sent', bg: 'rgba(22, 163, 74, 0.12)', color: '#15803D', icon: <CheckCircle2 size={13} /> };
    case 'retrying':
      return { label: 'Retrying', bg: 'rgba(217, 119, 6, 0.14)', color: '#B45309', icon: <RotateCw size={13} /> };
    case 'pending':
      return { label: 'Pending', bg: 'rgba(2, 132, 199, 0.12)', color: '#0369A1', icon: <Clock size={13} /> };
    case 'skipped':
      return { label: 'Skipped', bg: 'rgba(100, 116, 139, 0.14)', color: '#475569', icon: <Ban size={13} /> };
    default:
      return { label: 'Failed', bg: 'rgba(220, 38, 38, 0.12)', color: '#B91C1C', icon: <AlertTriangle size={13} /> };
  }
}

export function EmailNotificationHistoryCard() {
  const { emailHistory, emailHistoryLoading, refreshEmailHistory, retryEmailDelivery } = useNotifications();
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [retryingId, setRetryingId] = useState<string | null>(null);

  useEffect(() => {
    void refreshEmailHistory(statusFilter);
  }, [statusFilter, refreshEmailHistory]);

  const handleRetry = async (item: NotificationDelivery) => {
    setRetryingId(item.id);
    try {
      await retryEmailDelivery(item.id);
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <Card variant="glass" padding="lg" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 34, height: 34, borderRadius: 8, background: 'rgba(2, 132, 199, 0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Mail size={18} color="#0284C7" />
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 16 }}>Kasaysayan ng Email Notifications (Email History)</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary, #475569)' }}>
              Pribadong talaan ng mga ipinadalang email sa iyong account lamang
            </div>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          loading={emailHistoryLoading}
          onClick={() => void refreshEmailHistory(statusFilter)}
          leftIcon={<RefreshCw size={13} />}
        >
          I-refresh
        </Button>
      </div>

      {/* Filter Pills */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {STATUS_FILTERS.map((f) => {
          const active = statusFilter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              style={{
                borderRadius: 999,
                padding: '5px 11px',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                border: active ? '1px solid #16A34A' : '1px solid var(--border-light, rgba(0,0,0,0.1))',
                background: active ? 'rgba(22, 163, 74, 0.14)' : 'transparent',
                color: active ? '#15803D' : 'var(--color-text-secondary, #475569)',
              }}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {emailHistoryLoading && emailHistory.length === 0 ? (
        <div style={{ padding: '24px 12px', textAlign: 'center', fontSize: 13, color: 'var(--color-text-secondary, #64748B)' }}>
          Ikinakarga ang email delivery history...
        </div>
      ) : emailHistory.length === 0 ? (
        <div style={{ padding: '24px 12px', textAlign: 'center', fontSize: 13, color: 'var(--color-text-secondary, #64748B)', borderRadius: 10, border: '1px dashed var(--border-light, rgba(0,0,0,0.12))' }}>
          Wala pang naitalang email notification para sa napiling filter.
        </div>
      ) : (
        <div style={{ overflowX: 'auto', borderRadius: 10, border: '1px solid var(--border-light, rgba(0,0,0,0.08))' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 12.5 }}>
            <thead>
              <tr style={{ background: 'rgba(0,0,0,0.03)', borderBottom: '1px solid var(--border-light, rgba(0,0,0,0.08))' }}>
                <th style={{ padding: '10px 12px', fontWeight: 800 }}>Paksa (Subject)</th>
                <th style={{ padding: '10px 12px', fontWeight: 800 }}>Tatanggapan (Recipient)</th>
                <th style={{ padding: '10px 12px', fontWeight: 800 }}>Kategorya</th>
                <th style={{ padding: '10px 12px', fontWeight: 800 }}>Petsa at Oras</th>
                <th style={{ padding: '10px 12px', fontWeight: 800 }}>Status</th>
                <th style={{ padding: '10px 12px', fontWeight: 800 }}>Aksyon</th>
              </tr>
            </thead>
            <tbody>
              {emailHistory.map((item) => {
                const badge = statusVisual(item.status);
                const timestamp = item.sent_at || item.created_at;
                return (
                  <tr key={item.id} style={{ borderBottom: '1px solid var(--border-light, rgba(0,0,0,0.06))' }}>
                    <td style={{ padding: '10px 12px', maxWidth: 260 }}>
                      <div style={{ fontWeight: 700, color: 'var(--text, #0F172A)' }}>{item.subject || 'ALPASFARM Notification'}</div>
                      {item.error_message && (
                        <div style={{ marginTop: 3, fontSize: 11.5, color: item.status === 'skipped' ? '#64748B' : '#B91C1C', lineHeight: 1.4 }}>
                          {item.error_message}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '10px 12px', fontSize: 12, color: 'var(--color-text-secondary, #475569)' }}>
                      {item.recipient || '—'}
                    </td>
                    <td style={{ padding: '10px 12px', fontWeight: 600 }}>
                      {item.category || 'System'}
                    </td>
                    <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', fontSize: 11.5, color: 'var(--color-text-secondary, #64748B)' }}>
                      {timestamp
                        ? new Date(timestamp).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })
                        : '—'}
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '3px 9px',
                          borderRadius: 999,
                          fontSize: 11.5,
                          fontWeight: 700,
                          background: badge.bg,
                          color: badge.color,
                        }}
                      >
                        {badge.icon}
                        {badge.label}
                        {item.attempt_count > 1 ? ` (×${item.attempt_count})` : ''}
                      </span>
                    </td>
                    <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {(item.status === 'failed' || item.status === 'retrying') && (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={retryingId === item.id}
                            onClick={() => void handleRetry(item)}
                          >
                            Subukan Muli
                          </Button>
                        )}
                        {item.link && (
                          <button
                            type="button"
                            onClick={() => navigate(item.link!)}
                            title="Buksan ang detalye"
                            style={{
                              border: 'none',
                              background: 'transparent',
                              cursor: 'pointer',
                              color: '#16A34A',
                              padding: 4,
                              display: 'inline-flex',
                              alignItems: 'center',
                            }}
                          >
                            <ExternalLink size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
