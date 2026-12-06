import { useMemo, useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useFarmData } from '../lib/useFarmData';
import { useAuth } from '../lib/auth';
import { useNotifications } from '../context/NotificationContext';
import { usePwa } from '../context/PwaContext';
import { generateDailyAlerts, type DailyAlert } from '../lib/recommendations';
import { matchDailyAlertsWithReadState } from '../lib/dailyAlertMatching';
import type { Notification } from '../types';
import { FilterPill } from '../components/FilterToolbar';
import { sendPushNotifications, generateAlertSummary, copyAlertSummaryToClipboard } from '../lib/alertNotifications';
import { NotificationPreferencesCard } from '../components/domain/notifications/NotificationPreferencesCard';
import { EmailNotificationHistoryCard } from '../components/domain/notifications/EmailNotificationHistoryCard';
import { useToast } from '../components/ui/Toast';
import {
  Bell,
  Copy,
  Mail,
  HeartPulse,
  Syringe,
  Heart,
  Scale,
  Package,
  AlertTriangle,
  CheckCircle2,
  CheckCircle,
  ArrowRight,
  MoreHorizontal,
  ShieldCheck,
} from 'lucide-react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '../components/ui/Modal';

interface AlertView {
  id: string;
  type: string;
  title: string;
  description: string;
  priority: string;
  dueLabel: string;
  link: string;
  isRead: boolean;
  matchingNotif?: Notification;
  source: 'farm' | 'system';
  sourceLabel?: string;
}

function formatAlertDate(value?: string | null): string {
  if (!value) return 'kamakailan';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'kamakailan';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DailyAlertsPage() {
  const farmData = useFarmData();
  const {
    notifications,
    loading: notificationsLoading,
    handleNotificationClick,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    syncAlerts,
  } = useNotifications();

  const { user } = useAuth();
  const { pushSupported, pushPermission, pushSubscribed, enableBackgroundPush } = usePwa();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const [enablingPush, setEnablingPush] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [emailSettingsOpen, setEmailSettingsOpen] = useState(
    () => new URLSearchParams(location.search).get('tab') === 'notifications',
  );
  const [sending, setSending] = useState(false);
  const [priorityFilter, setPriorityFilter] = useState('All');
  const [visibleLimit, setVisibleLimit] = useState(100);
  const actionsMenuRef = useRef<HTMLDetailsElement>(null);
  const contactPhone = typeof user?.user_metadata?.phone === 'string' ? user.user_metadata.phone : '';

  const closeActionsMenu = () => {
    if (actionsMenuRef.current) actionsMenuRef.current.open = false;
  };

  const {
    animals,
    weightRecords,
    vaccinations,
    inventory,
    breedingRecords,
    settings,
  } = farmData;

  const rawAlerts = useMemo(
    () =>
      generateDailyAlerts(
        animals,
        weightRecords,
        vaccinations,
        inventory,
        breedingRecords,
        settings ?? undefined
      ),
    [animals, weightRecords, vaccinations, inventory, breedingRecords, settings]
  );

  // Sync alerts with global notifications once farm data is loaded
  useEffect(() => {
    if (!farmData.loading && !notificationsLoading && rawAlerts.length > 0) {
      void syncAlerts(rawAlerts);
    }
  }, [farmData.loading, notificationsLoading, rawAlerts, syncAlerts]);

  // Map alerts to sync with read status from notifications
  const alertsWithReadState = useMemo(() => {
    return matchDailyAlertsWithReadState(rawAlerts, notifications);
  }, [rawAlerts, notifications]);

  // Farm alerts + real System/Security notifications, without duplicating synced alerts.
  const combinedAlerts = useMemo<AlertView[]>(() => {
    const farmAlerts: AlertView[] = alertsWithReadState.map((alert) => ({
      ...alert,
      source: 'farm',
    }));

    const matchedKeys = new Set(
      alertsWithReadState
        .filter((alert) => alert.matchingNotif)
        .map((alert) => `${alert.type.toLowerCase()}\u0000${alert.title}`)
    );

    const systemAlerts: AlertView[] = notifications
      .filter(
        (notification) =>
          !matchedKeys.has(
            `${(notification.type || '').toLowerCase()}\u0000${notification.title}`
          )
      )
      .map((notification) => {
        const rawPriority = String(
          notification.priority || notification.severity || ''
        ).toLowerCase();
        const priority =
          rawPriority === 'critical'
            ? 'Critical'
            : ['warning', 'high', 'urgent'].includes(rawPriority)
              ? 'Warning'
              : ['info', 'success'].includes(rawPriority)
                ? 'Info'
                : 'Normal';
        const type = notification.type || 'System';
        const isSecurity = type.toLowerCase() === 'security';

        return {
          id: `notification-${notification.id}`,
          type,
          title: notification.title,
          description: notification.description || notification.message || '',
          priority,
          dueLabel: `Naitala: ${formatAlertDate(notification.created_at)}`,
          link: notification.action_url || notification.link || '',
          isRead: Boolean(notification.read || notification.is_read),
          matchingNotif: notification,
          source: 'system',
          sourceLabel: isSecurity ? 'ACCOUNT' : 'SYSTEM',
        };
      });

    return [...farmAlerts, ...systemAlerts];
  }, [alertsWithReadState, notifications]);

  const filteredAlerts = useMemo(() => {
    if (priorityFilter === 'All') return combinedAlerts;
    if (priorityFilter === 'Unread') return combinedAlerts.filter((a) => !a.isRead);
    if (priorityFilter === 'System') return combinedAlerts.filter((a) => a.source === 'system');
    if (priorityFilter === 'Urgent') {
      return combinedAlerts.filter(
        (a) => a.priority === 'Critical' || a.priority === 'Warning'
      );
    }
    if (priorityFilter === 'Info') {
      return combinedAlerts.filter(
        (a) => a.priority === 'Info' || a.priority === 'Normal'
      );
    }
    return combinedAlerts.filter((a) => a.priority === priorityFilter);
  }, [combinedAlerts, priorityFilter]);

  useEffect(() => {
    setVisibleLimit(100);
  }, [priorityFilter]);

  const visibleAlerts = useMemo(
    () => filteredAlerts.slice(0, visibleLimit),
    [filteredAlerts, visibleLimit]
  );

  const alertSummary = useMemo(
    () => generateAlertSummary(rawAlerts, settings?.farm_name ?? 'AlpasFarm'),
    [rawAlerts, settings?.farm_name]
  );

  const unreadAlertCount = useMemo(() => {
    return combinedAlerts.filter((a) => !a.isRead).length;
  }, [combinedAlerts]);

  const urgentCount = useMemo(() => {
    return combinedAlerts.filter(
      (a) => a.priority === 'Critical' || a.priority === 'Warning'
    ).length;
  }, [combinedAlerts]);

  const systemAlertCount = useMemo(() => {
    return combinedAlerts.filter((a) => a.source === 'system').length;
  }, [combinedAlerts]);

  const findMatchingNotificationIds = (alert: AlertView) => {
    const typeKey = alert.type.toLowerCase();
    const matched = notifications
      .filter((n) => (n.type || '').toLowerCase() === typeKey && n.title === alert.title)
      .map((n) => n.id);
    if (alert.matchingNotif && !matched.includes(alert.matchingNotif.id)) {
      matched.push(alert.matchingNotif.id);
    }
    return matched;
  };

  const handleSendPushNotifications = async () => {
    setSending(true);
    try {
      await sendPushNotifications(rawAlerts);
      toast('Naipadala na ang mga alerto sa notipikasyon.', 'success');
    } catch {
      toast('Hindi naipadala ang mga paalala. Suriin ang koneksyon at subukan muli.', 'danger');
    } finally {
      setSending(false);
    }
  };

  const handleCopySummary = async () => {
    try {
      await copyAlertSummaryToClipboard(rawAlerts, farmData.settings?.farm_name ?? 'AlpasFarm');
      toast('Nakopya na ang tala sa clipboard.', 'success');
    } catch {
      toast('Hindi makopya ang tala.', 'danger');
    }
  };

  const handleMarkAllRead = async () => {
    await syncAlerts(rawAlerts);
    await markAllAsRead();
  };

  const handleAlertClick = (alert: AlertView) => {
    if (alert.matchingNotif) {
      handleNotificationClick(alert.matchingNotif, navigate);
    } else if (alert.link) {
      navigate(alert.link);
    }
  };

  if (farmData.loading || notificationsLoading) {
    return <LoadingSpinner text="Kinakarga ang mga paalala..." fullScreen />;
  }

  const badgeVariant = (priority: string) => {
    const pr = priority.toLowerCase();
    if (pr === 'critical') return 'danger';
    if (pr === 'warning' || pr === 'high') return 'warning';
    return 'success';
  };

  const typeIcon = (t: string) => {
    const type = (t || '').toLowerCase();
    switch (type) {
      case 'health':
        return <HeartPulse size={18} color="#EF4444" />;
      case 'expiry':
        return <AlertTriangle size={18} color="#EF4444" />;
      case 'vaccination':
      case 'vaccine':
        return <Syringe size={18} color="#238B45" />;
      case 'breeding':
        return <Heart size={18} color="#238B45" />;
      case 'weight':
        return <Scale size={18} color="#238B45" />;
      case 'inventory':
        return <Package size={18} color="#238B45" />;
      case 'security':
        return <ShieldCheck size={18} color="#2563EB" />;
      default:
        return <Bell size={18} color="#238B45" />;
    }
  };

  const priorityLabel = (priority: string) => {
    const pr = priority.toLowerCase();
    if (pr === 'critical') return 'Kailangan ng Aksyon';
    if (pr === 'warning' || pr === 'high') return 'Mahalaga';
    if (pr === 'info') return 'Paalala';
    return 'Normal';
  };

  const priorityPills = [
    { id: 'All', label: 'Lahat' },
    { id: 'Unread', label: 'Hindi pa Nababasa' },
    { id: 'Urgent', label: 'Kailangan ng Aksyon' },
    { id: 'Warning', label: 'Mahalaga' },
    { id: 'Info', label: 'Paalala' },
    { id: 'System', label: 'System' },
  ];

  const getFilterCount = (id: string) => {
    if (id === 'All') return combinedAlerts.length;
    if (id === 'Unread') return unreadAlertCount;
    if (id === 'Urgent') return urgentCount;
    if (id === 'System') return systemAlertCount;
    if (id === 'Info') {
      return combinedAlerts.filter(
        (a) => a.priority === 'Info' || a.priority === 'Normal'
      ).length;
    }
    return combinedAlerts.filter((a) => a.priority === id).length;
  };

  return (
    <div>
      <section className="alerts-header-card">
        <div>
          <h1 style={{ fontSize: 21, fontWeight: 800, margin: 0 }}>Mga Paalala</h1>
          <p style={{ color: 'var(--alpafarm-text-secondary)', fontSize: 12.5, margin: '3px 0 0' }}>
            Mahalagang listahan ng mga gawain, panganib sa kalusugan, at paalala para sa araw na ito.
          </p>
        </div>
        {combinedAlerts.length > 0 && (
          <div className="alerts-actions-grid">
            {rawAlerts.length > 0 && (
              <Button
                variant="primary"
                size="sm"
                onClick={handleSendPushNotifications}
                loading={sending}
                leftIcon={<Bell size={14} />}
              >
                Ipadala ang Paalala
              </Button>
            )}

            <details ref={actionsMenuRef} className="alerts-more-menu">
              <summary className="alerts-more-trigger" title="Iba pang aksyon" aria-label="Iba pang aksyon">
                <MoreHorizontal size={16} />
                <span>Higit pa</span>
              </summary>
              <div className="alerts-more-panel">
                <button
                  type="button"
                  className="alerts-more-item"
                  disabled={unreadAlertCount === 0}
                  onClick={() => {
                    closeActionsMenu();
                    void handleMarkAllRead();
                  }}
                >
                  <CheckCircle2 size={14} />
                  <span>Nabasa Lahat</span>
                </button>
                <button
                  type="button"
                  className="alerts-more-item"
                  disabled={rawAlerts.length === 0}
                  onClick={() => {
                    closeActionsMenu();
                    setSummaryOpen(true);
                  }}
                >
                  <Mail size={14} />
                  <span>Kalagayan</span>
                </button>
                <button
                  type="button"
                  className="alerts-more-item"
                  disabled={rawAlerts.length === 0}
                  onClick={() => {
                    closeActionsMenu();
                    void handleCopySummary();
                  }}
                >
                  <Copy size={14} />
                  <span>Kopyahin</span>
                </button>
                <button
                  type="button"
                  className="alerts-more-item"
                  onClick={() => {
                    closeActionsMenu();
                    setEmailSettingsOpen(true);
                  }}
                >
                  <Mail size={14} />
                  <span>Email Settings</span>
                </button>
              </div>
            </details>
          </div>
        )}
      </section>

      {pushSupported && !pushSubscribed && pushPermission !== 'denied' && (
        <div
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderRadius: 12,
            border: '1px solid rgba(35, 139, 69, 0.25)',
            background: 'rgba(35, 139, 69, 0.06)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 220, flex: '1 1 240px' }}>
            <span
              style={{
                width: 30,
                height: 30,
                borderRadius: 9,
                background: 'rgba(35, 139, 69, 0.14)',
                color: '#238B45',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Bell size={16} />
            </span>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>I-on ang Background Push (Kahit sarado ang app)</div>
              <div style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
                Makatanggap ng agarang notification sa iyong phone o computer kahit naka-close ang AlpasFarm.
              </div>
            </div>
          </div>
          <Button
            variant="primary"
            size="sm"
            loading={enablingPush}
            leftIcon={<Bell size={13} />}
            onClick={async () => {
              setEnablingPush(true);
              try {
                const res = await enableBackgroundPush();
                if (res.ok) {
                  toast('Aktibo na ang Background Push Notifications!', 'success');
                } else if (res.reason === 'denied') {
                  toast('Naka-block ang notifications sa browser settings.', 'warning');
                } else {
                  toast(res.error || 'Hindi na-activate ang Background Push.', 'danger');
                }
              } finally {
                setEnablingPush(false);
              }
            }}
          >
            I-on ang Background Push
          </Button>
        </div>
      )}

      {/* 3-Column Compact Summary Cards: All | Unread | Urgent */}
      <div className="animals-kpi-3">
        <button
          type="button"
          onClick={() => setPriorityFilter('All')}
          className={`animals-kpi-card ${priorityFilter === 'All' ? 'is-selected' : ''}`}
        >
          <span className="animals-kpi-icon">
            <Bell size={20} />
          </span>
          <div>
            <div className="animals-kpi-label">LAHAT</div>
            <div className="animals-kpi-value">{combinedAlerts.length}</div>
            <div className="animals-kpi-desc">Kabuuang paalala</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setPriorityFilter('Unread')}
          className={`animals-kpi-card ${priorityFilter === 'Unread' ? 'is-selected' : ''}`}
        >
          <span className="animals-kpi-icon">
            <Mail size={20} />
          </span>
          <div>
            <div className="animals-kpi-label">DI PA NABASA</div>
            <div className="animals-kpi-value">{unreadAlertCount}</div>
            <div className="animals-kpi-desc">Di pa nababasa</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setPriorityFilter(priorityFilter === 'Urgent' ? 'All' : 'Urgent')}
          className={`animals-kpi-card ${priorityFilter === 'Urgent' ? 'is-selected' : ''}`}
        >
          <span className="animals-kpi-icon" style={{ background: 'var(--alpafarm-danger-soft, #FEE2E2)', color: 'var(--alpafarm-danger, #DC2626)' }}>
            <AlertTriangle size={20} />
          </span>
          <div>
            <div className="animals-kpi-label" style={{ color: 'var(--alpafarm-danger, #DC2626)' }}>AKSYON</div>
            <div className="animals-kpi-value" style={{ color: 'var(--alpafarm-danger, #DC2626)' }}>{urgentCount}</div>
            <div className="animals-kpi-desc">Kailangang aksyonan</div>
          </div>
        </button>
      </div>

      {/* Desktop: compact pills. Mobile: one clean select instead of a cramped pill row. */}
      <div className="alerts-filter-scroll" role="tablist" aria-label="Salain ang mga paalala">
        {priorityPills.map((pill) => (
          <FilterPill
            key={pill.id}
            active={priorityFilter === pill.id}
            onClick={() => setPriorityFilter(pill.id)}
            label={pill.label}
            count={getFilterCount(pill.id)}
          />
        ))}
      </div>

      <div className="alerts-filter-mobile">
        <label className="alerts-filter-label" htmlFor="alerts-priority-filter">
          Salain
        </label>
        <select
          id="alerts-priority-filter"
          className="alerts-filter-select"
          aria-label="Salain ang mga paalala"
          value={priorityFilter}
          onChange={(event) => setPriorityFilter(event.target.value)}
        >
          {priorityPills.map((pill) => (
            <option key={pill.id} value={pill.id}>
              {pill.label} ({getFilterCount(pill.id)})
            </option>
          ))}
        </select>
      </div>

      {/* Alerts Card List */}
      <Card variant="glass" padding="none">
        {filteredAlerts.length === 0 ? (
          <EmptyState
            icon={<CheckCircle size={32} />}
            title={
              priorityFilter === 'All'
                ? 'Walang bagong paalala sa bukid.'
                : 'Walang paalala sa kategoryang ito.'
            }
            description={
              priorityFilter === 'All'
                ? 'Maayos at ligtas ang kalagayan ng bukid sa kasalukuyan.'
                : 'Subukan ang ibang filter para makita ang ibang paalala.'
            }
          />
        ) : (
          <div style={{ padding: '6px 16px', maxHeight: '58vh', overflowY: 'auto' }}>
            {visibleAlerts.map((alert, idx) => {
              const isUnread = !alert.isRead;

              return (
                <div
                  key={alert.id || idx}
                  onClick={() => handleAlertClick(alert)}
                  className={`alert-row-item ${isUnread ? 'alert-card-unread' : 'alert-card-read'}`}
                  style={{
                    display: 'flex',
                    gap: 14,
                    alignItems: 'flex-start',
                    padding: '16px 14px',
                    margin: '8px 0',
                    borderRadius: '12px',
                    border: isUnread
                      ? '1px solid rgba(67, 160, 71, 0.35)'
                      : '1px solid var(--border-light, rgba(0,0,0,0.06))',
                    background: isUnread
                      ? 'var(--notif-unread-bg, rgba(67, 160, 71, 0.06))'
                      : 'var(--card-bg, rgba(255, 255, 255, 0.6))',
                    cursor: alert.link ? 'pointer' : 'default',
                    transition: 'all 0.2s ease',
                  }}
                >
                  {/* Left Icon */}
                  <div
                    style={{
                      marginTop: 2,
                      width: 36,
                      height: 36,
                      borderRadius: '10px',
                      background: isUnread ? 'var(--alpafarm-success-soft, rgba(67, 160, 71, 0.12))' : 'var(--neu-surface-soft, rgba(0, 0, 0, 0.04))',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {typeIcon(alert.type)}
                  </div>

                  {/* Content */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontWeight: isUnread ? 800 : 600,
                          fontSize: 14.5,
                          color: 'var(--text, #0f172a)',
                          letterSpacing: '-0.01em',
                        }}
                      >
                        {alert.title}
                      </span>
                      {alert.source === 'system' && (
                        <span className="alert-source-badge">
                          {alert.sourceLabel || 'SYSTEM'}
                        </span>
                      )}
                      <Badge variant={badgeVariant(alert.priority)} size="sm">
                        {priorityLabel(alert.priority)}
                      </Badge>
                      {isUnread && (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '2px 8px',
                            borderRadius: '999px',
                            background: '#22C55E',
                            color: '#FFFFFF',
                            fontSize: '10px',
                            fontWeight: 800,
                            letterSpacing: '0.04em',
                            textTransform: 'uppercase',
                          }}
                        >
                          ● BAGO
                        </span>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        color: isUnread ? 'var(--text, #1e293b)' : 'var(--color-text-secondary, #64748b)',
                        lineHeight: 1.45,
                      }}
                    >
                      {alert.description}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 10,
                        fontSize: 11.5,
                        color: 'var(--color-text-secondary, #94a3b8)',
                        marginTop: 8,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <span>Takdang Petsa: {alert.dueLabel}</span>
                        {alert.link && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 3, color: 'var(--color-primary, #43A047)', fontWeight: 600 }}>
                            Aksyonan ang paalala <ArrowRight size={12} />
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {isUnread && alert.matchingNotif && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const ids = findMatchingNotificationIds(alert);
                              void Promise.all(ids.map((id) => markAsRead(id)));
                              toast('Minarkahan bilang nabasa.', 'success');
                            }}
                            style={{
                              padding: '4px 9px',
                              borderRadius: 8,
                              border: '1px solid rgba(35, 139, 69, 0.35)',
                              background: 'rgba(35, 139, 69, 0.1)',
                              color: '#15803d',
                              fontSize: 11,
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            Nabasa na
                          </button>
                        )}
                        {alert.matchingNotif && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const ids = findMatchingNotificationIds(alert);
                              void Promise.all(ids.map((id) => deleteNotification(id)));
                              toast('Binura ang paalala.', 'info');
                            }}
                            style={{
                              padding: '4px 9px',
                              borderRadius: 8,
                              border: '1px solid rgba(239, 68, 68, 0.3)',
                              background: 'rgba(239, 68, 68, 0.08)',
                              color: '#dc2626',
                              fontSize: 11,
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            Burahin
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {visibleAlerts.length < filteredAlerts.length && (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '4px 16px 16px' }}>
            <Button
              variant="secondary"
              onClick={() => setVisibleLimit((limit) => Math.min(limit + 100, filteredAlerts.length))}
            >
              Ipakita pa ({filteredAlerts.length - visibleAlerts.length} paalala)
            </Button>
          </div>
        )}
      </Card>

      {/* SMS/Email Summary Modal */}
      {summaryOpen && (
        <Modal open={summaryOpen} onClose={() => setSummaryOpen(false)} size="lg">
          <ModalHeader
            title="Mga Paalala"
            subtitle="Kopyahin ang mga paalalang ito para maipadala sa SMS, email, o Messenger"
            icon={<Mail size={18} />}
          />
          <ModalBody>
            <pre
              style={{
                background: 'var(--color-surface-elevated, rgba(0, 0, 0, 0.2))',
                padding: 14,
                borderRadius: 8,
                fontSize: 12,
                lineHeight: '1.6',
                whiteSpace: 'pre-wrap',
                wordWrap: 'break-word',
                maxHeight: 350,
                overflowY: 'auto',
                border: '1px solid var(--border-light, rgba(255,255,255,0.1))',
                color: 'var(--color-text-primary, #0f172a)',
              }}
            >
              {alertSummary}
            </pre>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setSummaryOpen(false)}>
              Isara
            </Button>
            <Button variant="primary" onClick={handleCopySummary} leftIcon={<Copy size={15} />}>
              Kopyahin sa Clipboard
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Automated Email & Notification Settings Modal */}
      {emailSettingsOpen && (
        <Modal open={emailSettingsOpen} onClose={() => setEmailSettingsOpen(false)} size="lg">
          <ModalHeader
            title="Email & Notification Settings"
            subtitle="Pamahalaan ang mga email alert preferences at delivery history"
            icon={<Mail size={18} />}
          />
          <ModalBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <NotificationPreferencesCard contactPhone={contactPhone} />
              <EmailNotificationHistoryCard />
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setEmailSettingsOpen(false)}>
              Isara
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}
