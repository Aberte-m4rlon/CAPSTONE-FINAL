import React, { useEffect, useState } from 'react';
import { useNotifications } from '../../../context/NotificationContext';
import { useAuth } from '../../../lib/auth';
import { useToast } from '../../ui/Toast';
import { Card } from '../../ui/Card';
import { Button } from '../../ui/Button';
import {
  Bell,
  Mail,
  Smartphone,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  Info,
} from 'lucide-react';
import type { NotificationPreferences } from '../../../types';

interface ChannelMatrixRow {
  key: string;
  label: string;
  description: string;
  inAppKey: keyof NotificationPreferences;
  smsKey: keyof NotificationPreferences;
  emailKey: keyof NotificationPreferences;
}

const CATEGORY_ROWS: ChannelMatrixRow[] = [
  {
    key: 'health',
    label: 'Kalusugan at AI Health Scanner (Health Alerts)',
    description: 'Abnormal temperature, kritikal na lagay, o posibleng sakit mula sa AI Health Scanner.',
    inAppKey: 'health_in_app',
    smsKey: 'health_sms',
    emailKey: 'health_email',
  },
  {
    key: 'monitoring',
    label: 'Livestock Monitoring at Gate (Camera Counting)',
    description: 'Pagpasok/paglabas sa gate, hindi tugmang bilang, nawawalang alaga, o kakaibang galaw.',
    inAppKey: 'monitoring_in_app',
    smsKey: 'monitoring_sms',
    emailKey: 'monitoring_email',
  },
  {
    key: 'medication',
    label: 'Pagpapainom ng Gamot (Medication)',
    description: 'Mga paalala sa tamang oras at gamot na dapat ibigay sa may sakit na alaga.',
    inAppKey: 'medication_in_app',
    smsKey: 'medication_sms',
    emailKey: 'medication_email',
  },
  {
    key: 'vaccination',
    label: 'Iskedyul ng Bakuna (Vaccination)',
    description: 'Paparating o lampas na sa takdang araw ng bakuna.',
    inAppKey: 'vaccination_in_app',
    smsKey: 'vaccination_sms',
    emailKey: 'vaccination_email',
  },
  {
    key: 'inventory',
    label: 'Imbentaryo, Pagkain at Pagkaubos (Inventory)',
    description: 'Mababang stock ng pakain/gamot, zero stock, o mga suplay na malapit nang mag-expire.',
    inAppKey: 'inventory_in_app',
    smsKey: 'inventory_sms',
    emailKey: 'inventory_email',
  },
  {
    key: 'breeding',
    label: 'Pagbubuntis, Panganganak at Mortalidad (Breeding)',
    description: 'Bagong breeding record, inaasahang panganganak, birth event, o pagkamatay ng hayop.',
    inAppKey: 'breeding_in_app',
    smsKey: 'breeding_sms',
    emailKey: 'breeding_email',
  },
  {
    key: 'sales',
    label: 'Pagbebenta ng Kambing at Tupa (Sales)',
    description: 'Kumpirmasyon kapag matagumpay na naitala ang benta ng kambing o tupa.',
    inAppKey: 'sales_in_app',
    smsKey: 'sales_sms',
    emailKey: 'sales_email',
  },
  {
    key: 'security',
    label: 'Seguridad ng Account (Security & Logins)',
    description: 'Pagrehistro, pag-verify ng account, pagpapalit ng password, bagong login, o unauthorized attempt.',
    inAppKey: 'security_in_app',
    smsKey: 'security_sms',
    emailKey: 'security_email',
  },
  {
    key: 'system',
    label: 'Kalusugan ng Sistema at Camera (System Alerts)',
    description: 'Camera offline, nadiskonektang gateway, unavailable AI scanner, o pagbalik sa online.',
    inAppKey: 'system_in_app',
    smsKey: 'system_sms',
    emailKey: 'system_email',
  },
];

export function NotificationPreferencesCard({
  contactPhone,
}: {
  contactPhone?: string;
}) {
  const { preferences, emailProviderStatus, updatePreferences, testChannel, refreshEmailHistory } = useNotifications();
  const { user } = useAuth();
  const toast = useToast();

  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [testingSms, setTestingSms] = useState<boolean>(false);
  const [testingEmail, setTestingEmail] = useState<boolean>(false);
  const [notificationEmailInput, setNotificationEmailInput] = useState<string>('');
  const [savingEmailAddress, setSavingEmailAddress] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<{
    type: 'success' | 'error';
    channel: 'sms' | 'email';
    message: string;
  } | null>(null);

  useEffect(() => {
    setNotificationEmailInput(
      preferences.pending_notification_email
      || preferences.notification_email
      || user?.email
      || '',
    );
  }, [preferences.pending_notification_email, preferences.notification_email, user?.email]);

  const handleToggle = async (key: keyof NotificationPreferences, currentValue: boolean) => {
    setSavingKey(key);
    try {
      await updatePreferences({ [key]: !currentValue });
    } finally {
      setSavingKey(null);
    }
  };

  const handleSelectChange = async (key: keyof NotificationPreferences, value: string) => {
    setSavingKey(key);
    try {
      await updatePreferences({ [key]: value } as Partial<NotificationPreferences>);
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveNotificationEmail = async () => {
    const trimmed = notificationEmailInput.trim().toLowerCase();
    if (!trimmed) return;
    setSavingEmailAddress(true);
    try {
      await updatePreferences({ notification_email: trimmed });
    } finally {
      setSavingEmailAddress(false);
    }
  };

  const handleTestSms = async () => {
    setTestingSms(true);
    setTestResult(null);
    try {
      const targetPhone = contactPhone || user?.user_metadata?.phone;
      const res = await testChannel('sms', targetPhone);
      if (res.success) {
        setTestResult({
          type: 'success',
          channel: 'sms',
          message: res.message || 'Matagumpay na naipadala ang test SMS!',
        });
        toast(res.message || 'Matagumpay ang Test SMS!', 'success');
      } else {
        setTestResult({
          type: 'error',
          channel: 'sms',
          message: res.message || res.error || 'Hindi naipadala ang SMS. Suriin ang Twilio o Semaphore setup.',
        });
        toast(res.error || 'Nabigo ang Test SMS', 'danger');
      }
    } catch (err: any) {
      setTestResult({
        type: 'error',
        channel: 'sms',
        message: err.message || 'May naganap na error sa pagsubok.',
      });
      toast('May problema sa koneksyon.', 'danger');
    } finally {
      setTestingSms(false);
    }
  };

  const handleTestEmail = async () => {
    setTestingEmail(true);
    setTestResult(null);
    try {
      const activeRecipient =
        emailProviderStatus?.activeRecipientEmail
        || (preferences.notification_email_verified ? preferences.notification_email : undefined)
        || user?.email;
      const res = await testChannel('email', activeRecipient || undefined);
      void refreshEmailHistory();
      if (res.success) {
        setTestResult({
          type: 'success',
          channel: 'email',
          message: res.message || 'Matagumpay na naipadala ang test Email!',
        });
        toast(res.message || 'Matagumpay ang Test Email!', 'success');
      } else {
        setTestResult({
          type: 'error',
          channel: 'email',
          message: res.message || res.error || 'Hindi naipadala ang Email. Suriin ang Resend / Mail configuration.',
        });
        toast(res.error || 'Nabigo ang Test Email', 'danger');
      }
    } catch (err: any) {
      setTestResult({
        type: 'error',
        channel: 'email',
        message: err.message || 'May naganap na error sa pagsubok.',
      });
      toast('May problema sa koneksyon.', 'danger');
    } finally {
      setTestingEmail(false);
    }
  };

  return (
    <Card variant="glass" padding="lg" style={{ marginBottom: 20 }}>
      {/* Title & Info */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              background: 'rgba(35, 139, 69, 0.12)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Bell size={20} color="#238B45" />
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 16 }}>Mga Kagustuhan sa Paalala (Push Notifications)</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary, #475569)' }}>
              In-App, SMS, at Email Alerts para sa Iyong Bukid
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleTestSms}
            loading={testingSms}
            leftIcon={<Smartphone size={13} />}
            title="Magpadala ng test SMS sa iyong nakarehistrong numero"
          >
            Subukan ang SMS
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleTestEmail}
            loading={testingEmail}
            leftIcon={<Mail size={13} />}
            title="Magpadala ng test Email sa iyong nakarehistrong email"
          >
            Subukan ang Email
          </Button>
        </div>
      </div>

      <p style={{ fontSize: 12, color: 'var(--color-text-secondary, #475569)', marginBottom: 14, lineHeight: 1.5 }}>
        Piliin kung saang paraan mo nais matanggap ang bawat kategorya ng paalala. Ang automated emails ay ipinapadala mula sa <strong>{emailProviderStatus?.fromAddress || 'notifications@alpasfarm.tech'}</strong> kahit wala kang naka-open na browser tab.
      </p>

      {/* Sender Domain & Provider Readiness Banner */}
      {emailProviderStatus && (
        <div
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderRadius: 10,
            border: emailProviderStatus.configured && emailProviderStatus.domainVerified
              ? '1px solid rgba(34, 197, 94, 0.28)'
              : '1px solid rgba(217, 119, 6, 0.3)',
            background: emailProviderStatus.configured && emailProviderStatus.domainVerified
              ? 'rgba(34, 197, 94, 0.08)'
              : 'rgba(245, 158, 11, 0.08)',
            fontSize: 12,
            color: 'var(--text, #1E293B)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <div>
            <strong>Email Service ({emailProviderStatus.provider}):</strong> {emailProviderStatus.domainStatus}
          </div>
          <span style={{ fontWeight: 700, fontSize: 11.5, color: emailProviderStatus.domainVerified ? '#15803D' : '#B45309' }}>
            {emailProviderStatus.domainVerified ? 'Sender Domain Verified' : 'Domain / API Setup Needed'}
          </span>
        </div>
      )}

      {/* Email Notification Master Controls, Recipient, Severity & Frequency */}
      <div
        style={{
          background: 'rgba(255, 255, 255, 0.55)',
          border: '1px solid var(--border-light, rgba(0, 0, 0, 0.08))',
          borderRadius: 12,
          padding: 14,
          marginBottom: 16,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 12,
        }}
      >
        <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, paddingBottom: 8, borderBottom: '1px solid var(--border-light, rgba(0, 0, 0, 0.06))' }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 13.5, color: 'var(--text, #0F172A)' }}>Automated Email Notifications</div>
            <div style={{ fontSize: 11.5, color: 'var(--color-text-secondary, #64748B)' }}>
              Pangkalahatang switch para sa pagpapadala ng mga alerto sa iyong email address.
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>
            <input
              type="checkbox"
              checked={preferences.email_enabled !== false}
              disabled={savingKey === 'email_enabled'}
              onChange={() => handleToggle('email_enabled', preferences.email_enabled !== false)}
              style={{ width: 18, height: 18, accentColor: '#238B45' }}
            />
            <span>{preferences.email_enabled !== false ? 'Email Aktibo' : 'Email Naka-off'}</span>
          </label>
        </div>

        <div>
          <label style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 4, color: 'var(--color-text-secondary, #475569)' }}>
            Notification Email Address
          </label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="email"
              value={notificationEmailInput}
              onChange={(e) => setNotificationEmailInput(e.target.value)}
              placeholder={user?.email || 'farmer@alpasfarm.tech'}
              style={{
                flex: 1,
                minWidth: 0,
                padding: '7px 10px',
                borderRadius: 8,
                border: '1px solid var(--border-light, rgba(0,0,0,0.14))',
                fontSize: 12.5,
                background: 'var(--card-bg, #ffffff)',
                color: 'var(--text, #0F172A)',
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              loading={savingEmailAddress}
              onClick={() => void handleSaveNotificationEmail()}
            >
              I-save
            </Button>
          </div>
          {preferences.pending_notification_email && (
            <div style={{ fontSize: 11, color: '#B45309', marginTop: 4 }}>
              Naghihintay ng kumpirmasyon: {preferences.pending_notification_email}
            </div>
          )}
        </div>

        <div>
          <label style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 4, color: 'var(--color-text-secondary, #475569)' }}>
            Antas ng Severity sa Email (Minimum Severity)
          </label>
          <select
            value={preferences.min_email_severity || 'all'}
            disabled={savingKey === 'min_email_severity'}
            onChange={(e) => void handleSelectChange('min_email_severity', e.target.value)}
            style={{
              width: '100%',
              padding: '7px 10px',
              borderRadius: 8,
              border: '1px solid var(--border-light, rgba(0,0,0,0.14))',
              fontSize: 12.5,
              background: 'var(--card-bg, #ffffff)',
              color: 'var(--text, #0F172A)',
            }}
          >
            <option value="all">Lahat ng Alerto (Info, Normal, Warning, Critical)</option>
            <option value="normal">Normal, Warning, at Critical</option>
            <option value="warning">Warning at Critical Lamang</option>
            <option value="critical">Kritikal na Emergency Lamang</option>
          </select>
        </div>

        <div>
          <label style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 4, color: 'var(--color-text-secondary, #475569)' }}>
            Dalas ng Email (Notification Frequency)
          </label>
          <select
            value={preferences.email_frequency || 'immediate'}
            disabled={savingKey === 'email_frequency'}
            onChange={(e) => void handleSelectChange('email_frequency', e.target.value)}
            style={{
              width: '100%',
              padding: '7px 10px',
              borderRadius: 8,
              border: '1px solid var(--border-light, rgba(0,0,0,0.14))',
              fontSize: 12.5,
              background: 'var(--card-bg, #ffffff)',
              color: 'var(--text, #0F172A)',
            }}
          >
            <option value="immediate">Agaran (Immediate Real-Time)</option>
            <option value="hourly_digest">Oras-oras na Buod (Hourly Digest)</option>
            <option value="daily_digest">Araw-araw na Buod (Daily Digest)</option>
          </select>
        </div>
      </div>

      {/* Test Diagnostic Result Banner */}
      {testResult && (
        <div
          style={{
            marginBottom: 16,
            padding: '12px 14px',
            borderRadius: 8,
            border:
              testResult.type === 'success'
                ? '1px solid rgba(34, 197, 94, 0.3)'
                : '1px solid rgba(239, 68, 68, 0.3)',
            background:
              testResult.type === 'success'
                ? 'rgba(34, 197, 94, 0.08)'
                : 'rgba(239, 68, 68, 0.08)',
            color: testResult.type === 'success' ? '#15803D' : '#B91C1C',
            fontSize: 12.5,
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
          }}
        >
          {testResult.type === 'success' ? (
            <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          ) : (
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          )}
          <div style={{ flex: 1 }}>
            <strong>{testResult.type === 'success' ? 'Tagumpay:' : 'Pansin:'}</strong>{' '}
            {testResult.message}
          </div>
        </div>
      )}

      {/* Explicit Critical Alert Policies */}
      <div
        style={{
          background: 'rgba(255, 255, 255, 0.65)',
          border: '1px solid rgba(0, 0, 0, 0.06)',
          borderRadius: 10,
          padding: '12px 14px',
          marginBottom: 16,
          display: 'grid',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 240 }}>
            <ShieldAlert size={20} color="#E11D48" />
            <div>
              <div style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>
                Kritikal na Alerto sa Kalusugan at Pagsubaybay (Health Critical Policy)
              </div>
              <div style={{ fontSize: 11.5, color: '#64748B' }}>
                Kapag nakabukas, agarang nagpapadala ng SMS at Email para sa emergency health alerts o nawawalang hayop.
              </div>
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>
            <input
              type="checkbox"
              checked={Boolean(preferences.critical_bypass)}
              onChange={() => handleToggle('critical_bypass', Boolean(preferences.critical_bypass))}
              style={{ width: 18, height: 18, accentColor: '#238B45' }}
            />
            <span>Bypass Aktibo</span>
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, paddingTop: 8, borderTop: '1px solid rgba(0, 0, 0, 0.06)' }}>
          <div>
            <label style={{ display: 'block', fontSize: 11.5, fontWeight: 700, color: 'var(--color-text-secondary, #475569)', marginBottom: 4 }}>
              Patakaran sa Kritikal na Seguridad (Security Critical Policy)
            </label>
            <select
              className="form-select"
              value={preferences.security_critical_policy || 'always_notify'}
              disabled={savingKey === 'security_critical_policy'}
              onChange={(e) => void handleSelectChange('security_critical_policy', e.target.value)}
              style={{ width: '100%', padding: '7px 32px 7px 10px', borderRadius: 8, border: '1px solid var(--input-border, rgba(0,0,0,0.14))', backgroundColor: 'var(--input-bg, #ffffff)', color: 'var(--alpafarm-text, #0F172A)', fontSize: 12.5 }}
            >
              <option value="always_notify">Always Notify (Password change, unauthorized attempt)</option>
              <option value="respect_preferences">Respect Category Toggle Only</option>
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 11.5, fontWeight: 700, color: 'var(--color-text-secondary, #475569)', marginBottom: 4 }}>
              Patakaran sa Kritikal na Sistema (System Critical Policy)
            </label>
            <select
              className="form-select"
              value={preferences.system_critical_policy || 'always_notify'}
              disabled={savingKey === 'system_critical_policy'}
              onChange={(e) => void handleSelectChange('system_critical_policy', e.target.value)}
              style={{ width: '100%', padding: '7px 32px 7px 10px', borderRadius: 8, border: '1px solid var(--input-border, rgba(0,0,0,0.14))', backgroundColor: 'var(--input-bg, #ffffff)', color: 'var(--alpafarm-text, #0F172A)', fontSize: 12.5 }}
            >
              <option value="always_notify">Always Notify (Camera offline, API/DB outage)</option>
              <option value="respect_preferences">Respect Category Toggle Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* Preferences Matrix Table */}
      <div
        style={{
          overflowX: 'auto',
          borderRadius: 10,
          border: '1px solid var(--border-light, rgba(0, 0, 0, 0.08))',
          background: 'rgba(255, 255, 255, 0.5)',
        }}
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
          <thead>
            <tr style={{ background: 'rgba(0, 0, 0, 0.03)', borderBottom: '1px solid var(--border-light, rgba(0, 0, 0, 0.08))' }}>
              <th style={{ padding: '12px 14px', fontWeight: 800 }}>Kategorya ng Paalala</th>
              <th style={{ padding: '12px 14px', textAlign: 'center', fontWeight: 800, width: 100 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                  <Bell size={14} color="#238B45" /> In-App
                </div>
              </th>
              <th style={{ padding: '12px 14px', textAlign: 'center', fontWeight: 800, width: 100 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                  <Smartphone size={14} color="#0284C7" /> SMS
                </div>
              </th>
              <th style={{ padding: '12px 14px', textAlign: 'center', fontWeight: 800, width: 100 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                  <Mail size={14} color="#D97706" /> Email
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            {CATEGORY_ROWS.map((row, idx) => {
              const inAppVal = Boolean(preferences[row.inAppKey]);
              const smsVal = Boolean(preferences[row.smsKey]);
              const emailVal = Boolean(preferences[row.emailKey]);

              return (
                <tr
                  key={row.key}
                  style={{
                    borderBottom:
                      idx === CATEGORY_ROWS.length - 1
                        ? 'none'
                        : '1px solid var(--border-light, rgba(0, 0, 0, 0.05))',
                    background: idx % 2 === 0 ? 'transparent' : 'rgba(0, 0, 0, 0.015)',
                  }}
                >
                  <td style={{ padding: '12px 14px' }}>
                    <div style={{ fontWeight: 700, color: 'var(--text, #1E293B)' }}>{row.label}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--color-text-secondary, #64748B)', marginTop: 2 }}>
                      {row.description}
                    </div>
                  </td>

                  {/* In-App Toggle */}
                  <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={inAppVal}
                      disabled={savingKey === row.inAppKey}
                      onChange={() => handleToggle(row.inAppKey, inAppVal)}
                      style={{ width: 17, height: 17, cursor: 'pointer', accentColor: '#238B45' }}
                      title="Toggle In-App notification"
                    />
                  </td>

                  {/* SMS Toggle */}
                  <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={smsVal}
                      disabled={savingKey === row.smsKey}
                      onChange={() => handleToggle(row.smsKey, smsVal)}
                      style={{ width: 17, height: 17, cursor: 'pointer', accentColor: '#0284C7' }}
                      title="Toggle SMS notification"
                    />
                  </td>

                  {/* Email Toggle */}
                  <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={emailVal}
                      disabled={savingKey === row.emailKey}
                      onChange={() => handleToggle(row.emailKey, emailVal)}
                      style={{ width: 17, height: 17, cursor: 'pointer', accentColor: '#D97706' }}
                      title="Toggle Email notification"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#64748B', marginTop: 12 }}>
        <Info size={13} color="#238B45" />
        <span>Kusang nase-save ang bawat pagbabago sa mga checkbox sa itaas.</span>
      </div>
    </Card>
  );
}
