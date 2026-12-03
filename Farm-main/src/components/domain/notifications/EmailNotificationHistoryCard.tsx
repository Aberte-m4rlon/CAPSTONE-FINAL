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
      return { label: status === 'delivered' ? 'Delivered' : 'Sent', bg: 'rgba(22, 163, 74, 0.14)', color: 'var(--alpafarm-primary-strong, #15803D)', icon: <CheckCircle2 size={13} /> };
    case 'retrying':
      return { label: 'Retrying', bg: 'rgba(217, 119, 6, 0.16)', color: 'var(--alpafarm-warning, #D97706)', icon: <RotateCw size={13} /> };
    case 'pending':
      return { label: 'Pending', bg: 'rgba(2, 132, 199, 0.14)', color: 'var(--alpafarm-info, #0284C7)', icon: <Clock size={13} /> };
    case 'skipped':
      return { label: 'Skipped', bg: 'rgba(100, 116, 139, 0.14)', color: 'var(--alpafarm-text-secondary)', icon: <Ban size={13} /> };
    default:
      return { label: 'Failed', bg: 'rgba(220, 38, 38, 0.14)', color: 'var(--alpafarm-danger)', icon: <AlertTriangle size={13} /> };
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
    <Card variant="glass" padding="lg" className="settings-card" style={{ marginBottom: 20 }}>
      <div className="settings-panel-head" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="settings-icon-badge settings-icon-badge-blue">
            <Mail size={18} color="var(--alpafarm-info)" />
          </div>
          <div>
            <div className="settings-section-title" style={{ fontSize: 16 }}>Kasaysayan ng Email Notifications</div>
            <div className="settings-helper">Pribadong talaan ng mga ipinadalang email sa iyong account lamang</div>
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

      {/* One compact filter control replaces the long row of status pills. */}
      <label className="settings-filter" style={{ marginBottom: 14 }}>
        <span>Filter</span>
        <select
          className="settings-select"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
        >
          {STATUS_FILTERS.map((filter) => (
            <option key={filter.id} value={filter.id}>{filter.label}</option>
          ))}
        </select>
      </label>

      {emailHistoryLoading && emailHistory.length === 0 ? (
        <div className="settings-empty" style={{ padding: '24px 12px', textAlign: 'center', fontSize: 13 }}>
          Ikinakarga ang email delivery history...
        </div>
      ) : emailHistory.length === 0 ? (
        <div className="settings-empty" style={{ padding: '24px 12px', textAlign: 'center', fontSize: 13 }}>
          Wala pang naitalang email notification para sa napiling filter.
        </div>
      ) : (
        <div className="settings-table-wrap">
          <table className="settings-table">
            <thead>
              <tr>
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
                  <tr key={item.id}>
                    <td style={{ padding: '10px 12px', maxWidth: 260 }}>
                      <div style={{ fontWeight: 700, color: 'var(--alpafarm-text)' }}>{item.subject || 'ALPASFARM Notification'}</div>
                      {item.error_message && (
                        <div className="settings-helper" style={{ marginTop: 3, fontSize: 11.5, lineHeight: 1.4 }}>
                          {item.error_message}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '10px 12px', fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
                      {item.recipient || '—'}
                    </td>
                    <td style={{ padding: '10px 12px', fontWeight: 600 }}>
                      {item.category || 'System'}
                    </td>
                    <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', fontSize: 11.5, color: 'var(--alpafarm-text-secondary)' }}>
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
                              color: 'var(--alpafarm-primary)',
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
