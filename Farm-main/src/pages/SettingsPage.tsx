import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useFarmData } from '../lib/useFarmData';
import { supabase } from '../lib/supabase';
import { isAdminRole, getRoleLabel, useAuth } from '../lib/auth';
import { useToast } from '../components/ui/Toast';
import { recordAuthenticationActivity } from '../lib/authActivity';
import { KeyRound, Eye, EyeOff, User, Building2, ShieldCheck, Camera, Sun, Moon, MapPin, Phone, Mail, Save } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input, FormField } from '../components/ui/Input';
import { NotificationPreferencesCard } from '../components/domain/notifications/NotificationPreferencesCard';
import { EmailNotificationHistoryCard } from '../components/domain/notifications/EmailNotificationHistoryCard';
import { getFarmCameraGateSettings, saveFarmCameraGateSettings } from '../lib/gateDetection';

export function SettingsPage() {
  const farmData = useFarmData();
  const { user, profile } = useAuth();
  const { theme, setTheme } = useTheme();
  const toast = useToast();
  const canManageCameraCounting = profile?.role === 'farm_manager' || isAdminRole(profile?.role ?? null);
  const [cameraGateLineY, setCameraGateLineY] = useState(0.55);
  const [savedCameraGateLineY, setSavedCameraGateLineY] = useState(0.55);
  const [cameraGateEntryFlow, setCameraGateEntryFlow] = useState<'top-to-bottom' | 'bottom-to-top'>('top-to-bottom');
  const [savedCameraGateEntryFlow, setSavedCameraGateEntryFlow] = useState<'top-to-bottom' | 'bottom-to-top'>('top-to-bottom');
  const [cameraGateSettingsReady, setCameraGateSettingsReady] = useState(false);
  const [cameraGateSettingsAvailable, setCameraGateSettingsAvailable] = useState(false);
  const [savingCameraGateSettings, setSavingCameraGateSettings] = useState(false);
  const [cameraGateSettingsError, setCameraGateSettingsError] = useState('');
  const [pwForm, setPwForm] = useState({ current: '', newPw: '', confirm: '' });
  const [showPw, setShowPw] = useState(false);
  const [savingPw, setSavingPw] = useState(false);
  const [pwError, setPwError] = useState('');

  // ── Change Password ──────────────────────────────────────────────────────────
  const handleChangePassword = async () => {
    setPwError('');
    if (!pwForm.newPw) { setPwError('Kailangan ang bagong password.'); return; }
    if (pwForm.newPw.length < 8) { setPwError('Dapat may hindi bababa sa 8 karakter ang password.'); return; }
    if (pwForm.newPw !== pwForm.confirm) { setPwError('Hindi magkatugma ang mga password.'); return; }
    setSavingPw(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: pwForm.newPw });
      if (error) throw error;
      try {
        const { data: { session: curSession } } = await supabase.auth.getSession();
        if (curSession?.access_token) {
          void recordAuthenticationActivity(curSession.access_token, 'password_changed');
        }
      } catch { /* non-blocking security notification */ }
      toast('Matagumpay na napalitan ang password.', 'success');
      setPwForm({ current: '', newPw: '', confirm: '' });
    } catch {
      setPwError('Hindi napalitan ang password. Suriin ang iyong koneksyon at subukan muli.');
    } finally {
      setSavingPw(false);
    }
  };

  // Owner & Public Profile contact & privacy state
  const location = useLocation();
  const requestedTab = new URLSearchParams(location.search).get('tab');
  const [settingsTab, setSettingsTab] = useState<'account' | 'farm' | 'notifications' | 'cctv' | 'advanced'>(() => (
    requestedTab === 'notifications' || requestedTab === 'farm' || requestedTab === 'cctv' || requestedTab === 'advanced'
      ? requestedTab
      : 'account'
  ));

  useEffect(() => {
    const tabParam = new URLSearchParams(location.search).get('tab');
    if (tabParam === 'account' || tabParam === 'farm' || tabParam === 'notifications' || tabParam === 'cctv' || tabParam === 'advanced') {
      setSettingsTab(tabParam);
    }
  }, [location.search]);
  const [ownerName, setOwnerName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [farmLocation, setFarmLocation] = useState('');
  const [showContactNumber, setShowContactNumber] = useState(true);
  const [showEmail, setShowEmail] = useState(true);
  const [showFarmLocation, setShowFarmLocation] = useState(true);

  useEffect(() => {
    if (profile?.full_name) {
      setOwnerName(profile.full_name);
    } else if (user?.user_metadata?.full_name) {
      setOwnerName(user.user_metadata.full_name);
    }
    if (user?.user_metadata?.phone) {
      setContactNumber(user.user_metadata.phone);
    }
    if (user?.user_metadata?.location || user?.user_metadata?.farm_location) {
      setFarmLocation(user.user_metadata.location || user.user_metadata.farm_location);
    }
    if (user?.user_metadata?.show_contact_number !== undefined) {
      setShowContactNumber(Boolean(user.user_metadata.show_contact_number));
    }
    if (user?.user_metadata?.show_email !== undefined) {
      setShowEmail(Boolean(user.user_metadata.show_email));
    }
    if (user?.user_metadata?.show_farm_location !== undefined) {
      setShowFarmLocation(Boolean(user.user_metadata.show_farm_location));
    }
  }, [user, profile]);

  const [form, setForm] = useState({
    farm_name: 'AlpasFarm',
    target_weight_kg: 40,
    gestation_days: 150,
    expiry_warning_days: 15,
    vaccine_due_days: 30,
    breeding_min_age_months: 8,
    breeding_min_weight_kg: 25,
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user || !canManageCameraCounting) return;
    let cancelled = false;
    setCameraGateSettingsReady(false);
    setCameraGateSettingsAvailable(false);
    setCameraGateSettingsError('');
    void getFarmCameraGateSettings().then((settings) => {
      if (cancelled) return;
      setCameraGateSettingsAvailable(true);
      setCameraGateLineY(settings.gate_line_y);
      setSavedCameraGateLineY(settings.gate_line_y);
      const flow = settings.entry_flow === 'bottom-to-top' ? 'bottom-to-top' : 'top-to-bottom';
      setCameraGateEntryFlow(flow);
      setSavedCameraGateEntryFlow(flow);
    }).catch((error: unknown) => {
      if (!cancelled) {
        setCameraGateSettingsError(error instanceof Error
          ? error.message
          : 'Hindi makuha ang naka-save na configuration ng counting line.');
      }
    }).finally(() => {
      if (!cancelled) setCameraGateSettingsReady(true);
    });
    return () => { cancelled = true; };
  }, [canManageCameraCounting, user?.id]);

  const handleSaveCameraGateSettings = async () => {
    if (!user || savingCameraGateSettings || !cameraGateSettingsReady) return;
    if (!navigator.onLine) {
      setCameraGateSettingsError('Kailangan ng internet para ma-save ang counting settings.');
      return;
    }
    setSavingCameraGateSettings(true);
    setCameraGateSettingsError('');
    try {
      const saved = await saveFarmCameraGateSettings({
        gate_line_y: cameraGateLineY,
        entry_flow: cameraGateEntryFlow,
      });
      setCameraGateLineY(saved.gate_line_y);
      setSavedCameraGateLineY(saved.gate_line_y);
      const flow = saved.entry_flow === 'bottom-to-top' ? 'bottom-to-top' : 'top-to-bottom';
      setCameraGateEntryFlow(flow);
      setSavedCameraGateEntryFlow(flow);
      toast('Na-save ang CCTV counting settings. Awtomatikong makukuha ng gateway ang bagong pwesto at direksyon.', 'success');
    } catch (error) {
      setCameraGateSettingsError(error instanceof Error
        ? error.message
        : 'Hindi na-save ang CCTV counting settings. Suriin ang koneksyon at subukan muli.');
    } finally {
      setSavingCameraGateSettings(false);
    }
  };

  useEffect(() => {
    if (farmData.settings) {
      setForm({
        farm_name: farmData.settings.farm_name,
        target_weight_kg: Number(farmData.settings.target_weight_kg),
        gestation_days: farmData.settings.gestation_days,
        expiry_warning_days: farmData.settings.expiry_warning_days,
        vaccine_due_days: farmData.settings.vaccine_due_days,
        breeding_min_age_months: farmData.settings.breeding_min_age_months,
        breeding_min_weight_kg: Number(farmData.settings.breeding_min_weight_kg),
      });
    }
  }, [farmData.settings]);

  const handleSave = async () => {
    if (!user) return;
    if (!navigator.onLine) {
      toast('Walang internet connection. Kailangan ng internet para ma-save ang pagbabagong ito.', 'danger');
      return;
    }
    setSaving(true);
    try {
      if (farmData.settings && !farmData.settings.id.startsWith('default-settings-')) {
        let updateQuery = supabase.from('settings').update({ ...form, user_id: user.id }).eq('id', farmData.settings.id);
        if (profile?.role !== 'super_admin') {
          updateQuery = updateQuery.eq('user_id', user.id);
        }
        const { error } = await updateQuery;
        if (error) throw error;
      } else {
        const { error } = await supabase.from('settings').insert({ ...form, user_id: user.id });
        if (error) throw error;
      }
      // Update owner profile & public privacy settings
      const { error: authError } = await supabase.auth.updateUser({
        data: {
          full_name: ownerName,
          phone: contactNumber,
          location: farmLocation,
          farm_location: farmLocation,
          show_contact_number: showContactNumber,
          show_email: showEmail,
          show_farm_location: showFarmLocation,
        },
      });

      const { error: profileError } = profile?.id
        ? await supabase.from('profiles').update({ full_name: ownerName }).eq('id', profile.id)
        : { error: null };

      if (authError || profileError) {
        // Settings were saved, but the public profile details were not.
        // Surface the real problem instead of falsely claiming everything succeeded.
        toast(
          authError?.message || profileError?.message || 'Hindi na-save ang profile. Subukan muli.',
          'danger',
        );
        farmData.refresh();
        return;
      }

      toast('Matagumpay na na-save ang mga setting at profile.', 'success');
      farmData.refresh();
    } catch {
      toast('Hindi na-save ang mga setting. Suriin ang iyong koneksyon at subukan muli.', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const numField = (label: string, key: keyof typeof form, hint?: string) => (
    <FormField label={label} hint={hint}>
      <Input
        type="number"
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
      />
    </FormField>
  );

  const activeAnimals = farmData.animals.filter((a) => !a.archived && a.status !== 'Sold' && a.status !== 'Deceased');
  const displayName = (ownerName || profile?.full_name || user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Magsasaka').trim();
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part: string) => part[0]?.toUpperCase() || '')
    .join('') || 'AF';

  return (
    <div className="settings-page-wrap" style={{ maxWidth: 960, margin: '0 auto', width: '100%' }}>
      <div style={{ marginBottom: 14 }}>
        <h1 style={{ fontSize: 21, fontWeight: 800 }}>Profile ng Magsasaka at Setting</h1>
        <p style={{ color: 'var(--color-text-secondary, #475569)', fontSize: 13, marginTop: 2 }}>
          Isaayos ang iyong personal na profile, detalye ng bukid, at seguridad ng account.
        </p>
      </div>

      {/* ── Farmer Profile Summary Hero Card ── */}
      <Card variant="glass" padding="md" style={{ marginBottom: 14 }}>
        <div className="farmer-profile-hero">
          <div className="farmer-profile-avatar" aria-hidden="true">
            {initials}
          </div>
          <div className="farmer-profile-meta">
            <div className="farmer-profile-name-row">
              <h2 className="farmer-profile-name">{displayName}</h2>
              <span className="farmer-profile-role-badge">
                {getRoleLabel(profile?.role ?? null)}
              </span>
            </div>
            <div className="farmer-profile-sub">
              <span><Building2 size={13} /> {form.farm_name || 'AlpasFarm'}</span>
              {user?.email && <span><Mail size={13} /> {user.email}</span>}
              {contactNumber && <span><Phone size={13} /> {contactNumber}</span>}
              {farmLocation && <span><MapPin size={13} /> {farmLocation}</span>}
            </div>
          </div>
          <div className="farmer-profile-stats">
            <div className="farmer-profile-stat">
              <strong>{activeAnimals.length}</strong>
              <span>Alaga</span>
            </div>
            <div className="farmer-profile-stat">
              <strong>{activeAnimals.filter((a) => a.species === 'Goat').length}</strong>
              <span>Kambing</span>
            </div>
            <div className="farmer-profile-stat">
              <strong>{activeAnimals.filter((a) => a.species === 'Sheep').length}</strong>
              <span>Tupa</span>
            </div>
          </div>
        </div>
      </Card>

      <div className="breeding-main-tabs settings-tabs-strip" role="tablist" aria-label="Mga seksyon ng profile at setting" style={{ marginBottom: 14 }}>
        <button type="button" role="tab" aria-selected={settingsTab === 'account'} className={`breeding-main-tab ${settingsTab === 'account' ? 'active' : ''}`} onClick={() => setSettingsTab('account')}>
          Profile &amp; Account
        </button>
        <button type="button" role="tab" aria-selected={settingsTab === 'farm'} className={`breeding-main-tab ${settingsTab === 'farm' ? 'active' : ''}`} onClick={() => setSettingsTab('farm')}>
          Bukid &amp; QR
        </button>
        <button type="button" role="tab" aria-selected={settingsTab === 'notifications'} className={`breeding-main-tab ${settingsTab === 'notifications' ? 'active' : ''}`} onClick={() => setSettingsTab('notifications')}>
          Mga Paalala
        </button>
        {canManageCameraCounting && (
          <button type="button" role="tab" aria-selected={settingsTab === 'cctv'} className={`breeding-main-tab ${settingsTab === 'cctv' ? 'active' : ''}`} onClick={() => setSettingsTab('cctv')}>
            CCTV Gate
          </button>
        )}
        <button type="button" role="tab" aria-selected={settingsTab === 'advanced'} className={`breeding-main-tab ${settingsTab === 'advanced' ? 'active' : ''}`} onClick={() => setSettingsTab('advanced')}>
          Pag-aanak &amp; Target
        </button>
      </div>

      {/* ── Profile Section ── */}
      {settingsTab === 'account' && (
      <Card variant="glass" padding="md" style={{ marginBottom: 12 }}>
        <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
          <User size={16} color="var(--color-primary, #238B45)" />
          Personal na Impormasyon
        </div>
        <p style={{ color: 'var(--color-text-secondary, #475569)', fontSize: 12, margin: '0 0 14px' }}>
          I-update ang iyong pangalan, numero ng telepono, at pangalan ng bukid.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 14 }}>
          <FormField label="Pangalan ng Magsasaka / May-ari">
            <Input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Juan Dela Cruz" />
          </FormField>
          <FormField label="Pangalan ng Bukid">
            <Input value={form.farm_name} onChange={(e) => setForm({ ...form, farm_name: e.target.value })} placeholder="AlpasFarm" />
          </FormField>
          <FormField label="Numero ng Telepono">
            <Input value={contactNumber} onChange={(e) => setContactNumber(e.target.value)} placeholder="0917 123 4567" />
          </FormField>
          <FormField label="Lokasyon ng Bukid">
            <Input value={farmLocation} onChange={(e) => setFarmLocation(e.target.value)} placeholder="Bongabong, Oriental Mindoro" />
          </FormField>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 18 }}>
          <Button variant="primary" size="sm" onClick={handleSave} loading={saving} leftIcon={<Save size={14} />}>
            I-save ang Profile
          </Button>
        </div>

        {/* Theme Switcher */}
        <div style={{ borderTop: '1px solid var(--border-light, rgba(255,255,255,0.08))', paddingTop: 18, marginBottom: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Tema ng Interface</div>
              <div style={{ color: 'var(--color-text-secondary, #475569)', fontSize: 12, marginTop: 2 }}>
                Pumili sa maliwanag o madilim na hitsura ng buong sistema.
              </div>
            </div>
            <div style={{ display: 'inline-flex', gap: 6, padding: 4, borderRadius: 12, background: 'var(--neu-surface-soft, var(--surface-muted))', border: '1px solid var(--alpafarm-border)' }}>
              <button
                type="button"
                onClick={() => setTheme('light')}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 9, border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 700,
                  background: theme === 'light' ? 'var(--alpafarm-active-nav, linear-gradient(135deg, #2A9648, #156B31))' : 'transparent',
                  color: theme === 'light' ? '#FFFFFF' : 'var(--alpafarm-text-secondary)',
                  boxShadow: theme === 'light' ? 'var(--neu-shadow-green)' : 'none',
                }}
              >
                <Sun size={14} />
                Maliwanag
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 9, border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 700,
                  background: theme === 'dark' ? 'var(--alpafarm-active-nav, linear-gradient(135deg, #20B86A, #158A50))' : 'transparent',
                  color: theme === 'dark' ? '#FFFFFF' : 'var(--alpafarm-text-secondary)',
                  boxShadow: theme === 'dark' ? 'var(--neu-shadow-green)' : 'none',
                }}
              >
                <Moon size={14} />
                Madilim
              </button>
            </div>
          </div>
        </div>

        {/* Change Password */}
        <div style={{ borderTop: '1px solid var(--border-light, rgba(255,255,255,0.08))', paddingTop: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <KeyRound size={15} color="var(--color-text-secondary, #475569)" />
            <span style={{ fontWeight: 700, fontSize: 14 }}>Palitan ang Password</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
            <FormField label="Bagong Password">
              <div style={{ position: 'relative' }}>
                <Input
                  type={showPw ? 'text' : 'password'}
                  placeholder="Hindi bababa sa 8 karakter"
                  value={pwForm.newPw}
                  onChange={(e) => setPwForm({ ...pwForm, newPw: e.target.value })}
                  style={{ paddingRight: 40 }}
                />
                <button
                  type="button"
                  onClick={() => setShowPw(s => !s)}
                  style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-secondary, #475569)' }}
                >
                  {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </FormField>
            <FormField label="Kumpirmahin ang Bagong Password">
              <Input
                type={showPw ? 'text' : 'password'}
                placeholder="I-type muli ang bagong password"
                value={pwForm.confirm}
                onChange={(e) => setPwForm({ ...pwForm, confirm: e.target.value })}
              />
            </FormField>
          </div>
          {pwError && (
            <div style={{ background: 'rgba(239, 68, 68, 0.10)', color: '#EF4444', border: '1px solid rgba(239, 68, 68, 0.25)', padding: '8px 12px', borderRadius: 8, fontSize: 12, marginBottom: 12, marginTop: 8 }}>
              {pwError}
            </div>
          )}
          <Button
            variant="primary"
            size="sm"
            onClick={handleChangePassword}
            loading={savingPw}
            disabled={savingPw || !pwForm.newPw}
            leftIcon={<KeyRound size={13} />}
            style={{ marginTop: 10 }}
          >
            I-save ang Bagong Password
          </Button>
        </div>
      </Card>
      )}

      {/* ── Impormasyon ng Bukid at Pampublikong Profile ── */}
      {settingsTab === 'farm' && (
      <Card variant="glass" padding="lg" style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 15, marginBottom: 4 }}>
          <Building2 size={16} color="var(--color-primary, #238B45)" />
          Impormasyon ng Bukid at Pampublikong Profile
        </div>
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary, #475569)', marginBottom: 16 }}>
          Pamahalaan ang mga detalye ng iyong bukid at piliin kung anong impormasyon sa pakikipag-ugnayan ang makikita sa pampublikong QR profile ng iyong mga alaga.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginBottom: 16 }}>
          <FormField label="Pangalan ng Bukid" hint="Halimbawa: Dela Cruz Goat Farm o AlpasFarm">
            <Input value={form.farm_name} onChange={(e) => setForm({ ...form, farm_name: e.target.value })} />
          </FormField>
          <FormField label="Pangalan ng May-ari" hint="Makikita sa public contact card kung papahintulutan">
            <Input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Juan Dela Cruz" />
          </FormField>
          <FormField label="Numero ng Telepono / Mobile" hint="Gagamitin para sa tawag o mensahe mula sa public QR">
            <Input value={contactNumber} onChange={(e) => setContactNumber(e.target.value)} placeholder="09123456789" />
          </FormField>
          <FormField label="Lokasyon ng Bukid" hint="Halimbawa: Bongabong, Oriental Mindoro">
            <Input value={farmLocation} onChange={(e) => setFarmLocation(e.target.value)} placeholder="Bongabong, Oriental Mindoro" />
          </FormField>
        </div>

        <details className="farmer-settings-more" style={{ marginBottom: 0 }}>
          <summary>Privacy ng animal QR profile</summary>
          <div className="farmer-settings-more-content">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13, marginBottom: 10, color: 'var(--color-text-primary, #1e293b)' }}>
            <ShieldCheck size={15} color="var(--color-primary, #238B45)" />
            Piliin ang impormasyong makikita sa QR profile
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showContactNumber}
                onChange={(e) => setShowContactNumber(e.target.checked)}
                style={{ width: 16, height: 16, accentColor: 'var(--color-primary, #238B45)' }}
              />
              <span>Ipakita ang Numero ng Telepono sa Public Profile</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showEmail}
                onChange={(e) => setShowEmail(e.target.checked)}
                style={{ width: 16, height: 16, accentColor: 'var(--color-primary, #238B45)' }}
              />
              <span>Ipakita ang Email Address sa Public Profile</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showFarmLocation}
                onChange={(e) => setShowFarmLocation(e.target.checked)}
                style={{ width: 16, height: 16, accentColor: 'var(--color-primary, #238B45)' }}
              />
              <span>Ipakita ang Lokasyon ng Bukid sa Public Profile</span>
            </label>
          </div>
          </div>
        </details>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
          <Button variant="primary" onClick={handleSave} loading={saving}>
            I-save ang mga Setting
          </Button>
        </div>
      </Card>
      )}

      {settingsTab === 'cctv' && canManageCameraCounting && (
        <Card variant="glass" padding="lg" style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 15, marginBottom: 4 }}>
            <Camera size={16} color="var(--color-primary, #238B45)" />
            CCTV Counting Settings
          </div>
          <p style={{ color: 'var(--color-text-secondary, #475569)', fontSize: 12, margin: '0 0 16px' }}>
            Dito lang baguhin ang counting line. Awtomatikong kukunin ng camera gateway ang naka-save na pwesto; hindi mabubura o mare-reset ang kasalukuyan at nakaraang bilang.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 18, alignItems: 'start' }}>
            <label style={{ display: 'grid', gap: 8, fontSize: 13, fontWeight: 700 }}>
              <span>Counting Line Position</span>
              <strong style={{ color: 'var(--color-primary, #238B45)', fontSize: 18 }}>
                {cameraGateSettingsReady ? `${Math.round(cameraGateLineY * 100)}% down` : 'Loading…'}
              </strong>
              <input
                aria-label="Counting line position"
                type="range"
                min="25"
                max="75"
                step="1"
                value={Math.round(cameraGateLineY * 100)}
                disabled={!cameraGateSettingsReady || !cameraGateSettingsAvailable || savingCameraGateSettings}
                onChange={(event) => {
                  setCameraGateLineY(Number(event.target.value) / 100);
                  setCameraGateSettingsError('');
                }}
                style={{ width: '100%', accentColor: 'var(--color-primary, #238B45)' }}
              />
              <small style={{ color: 'var(--color-text-secondary, #475569)', fontWeight: 400 }}>
                Pumili ng posisyon mula 25% hanggang 75% pababa sa camera frame.
              </small>
            </label>

            <div style={{ display: 'grid', gap: 8, alignContent: 'start' }}>
              <label htmlFor="cameraGateEntryFlowSelect" style={{ fontSize: 13, fontWeight: 700 }}>Entry Direction (Direksyon ng Pasok)</label>
              <select
                id="cameraGateEntryFlowSelect"
                className="form-select"
                aria-label="Piliin ang direksyon ng pumasok"
                value={cameraGateEntryFlow}
                disabled={!cameraGateSettingsReady || !cameraGateSettingsAvailable || savingCameraGateSettings}
                onChange={(event) => {
                  setCameraGateEntryFlow(event.target.value as 'top-to-bottom' | 'bottom-to-top');
                  setCameraGateSettingsError('');
                }}
                style={{
                  minHeight: 42,
                  padding: '0 36px 0 12px',
                  border: '1px solid var(--input-border, #d6e2d9)',
                  borderRadius: 12,
                  backgroundColor: 'var(--input-bg, #f3f8f4)',
                  color: 'var(--alpafarm-text, #174B2A)',
                  fontSize: 14,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <option value="top-to-bottom">Pababa = Pumasok (Itaas pababa, OUTSIDE → INSIDE)</option>
                <option value="bottom-to-top">Pataas = Pumasok (Ibaba pataas, OUTSIDE → INSIDE)</option>
              </select>
              <small style={{ color: 'var(--color-text-secondary, #475569)' }}>
                {cameraGateEntryFlow === 'top-to-bottom'
                  ? 'Itaas ng screen ang LABAS / OUTSIDE, Ibaba ang KULUNGAN / INSIDE.'
                  : 'Ibaba ng screen ang LABAS / OUTSIDE, Itaas ang KULUNGAN / INSIDE.'}
              </small>
            </div>
          </div>

          {cameraGateSettingsError && (
            <div role="alert" style={{ marginTop: 12, borderRadius: 9, border: '1px solid rgba(180,35,24,.2)', background: 'rgba(180,35,24,.07)', color: '#b42318', padding: '9px 12px', fontSize: 12 }}>
              {cameraGateSettingsError}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 16 }}>
            <span style={{ color: 'var(--color-text-secondary, #475569)', fontSize: 11 }} aria-live="polite">
              {cameraGateSettingsReady && !cameraGateSettingsError && Math.abs(cameraGateLineY - savedCameraGateLineY) < 0.005 && cameraGateEntryFlow === savedCameraGateEntryFlow
                ? 'Naka-save ang configuration'
                : cameraGateSettingsReady && !cameraGateSettingsError ? 'May hindi pa naka-save na pagbabago' : ''}
            </span>
            <Button
              variant="primary"
              onClick={handleSaveCameraGateSettings}
              loading={savingCameraGateSettings}
              disabled={!cameraGateSettingsReady || !cameraGateSettingsAvailable || savingCameraGateSettings || (Math.abs(cameraGateLineY - savedCameraGateLineY) < 0.005 && cameraGateEntryFlow === savedCameraGateEntryFlow)}
            >
              I-save ang Counting Settings
            </Button>
          </div>
        </Card>
      )}

      {/* ── MGA KAGUSTUHAN SA NOTIFICATION (IN-APP, SMS, EMAIL) & EMAIL HISTORY ── */}
      {settingsTab === 'notifications' && (
        <>
          <NotificationPreferencesCard contactPhone={contactNumber} />
          <EmailNotificationHistoryCard />
        </>
      )}

      {settingsTab === 'advanced' && (
        <>
          <Card variant="glass" padding="lg" style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 4 }}>Pag-aanak</div>
            <p style={{ fontSize: 12, color: 'var(--color-text-secondary, #475569)', marginBottom: 14 }}>
              Baguhin lamang kung iba ang karaniwang iskedyul ng inyong bukid.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
              {numField('Tagal ng pagbubuntis (araw)', 'gestation_days', 'Karaniwang 150 araw para sa kambing at tupa.')}
              {numField('Pinakamababang edad sa pag-aanak (buwan)', 'breeding_min_age_months')}
              {numField('Pinakamababang timbang sa pag-aanak (kg)', 'breeding_min_weight_kg')}
            </div>
          </Card>

          <Card variant="glass" padding="lg" style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 4 }}>Mga paalala at target</div>
            <p style={{ fontSize: 12, color: 'var(--color-text-secondary, #475569)', marginBottom: 14 }}>
              Ang mga halagang ito ang ginagamit para sa mga paalala at pagtatantya.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
              {numField('Target na timbang (kg)', 'target_weight_kg', 'Gabay lamang sa pagtatantya ng timbang.')}
              {numField('Paalala bago mapaso (araw)', 'expiry_warning_days')}
              {numField('Paalala sa bakuna bago ang takdang araw', 'vaccine_due_days')}
            </div>
          </Card>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 20 }}>
            <Button variant="primary" onClick={handleSave} loading={saving}>
              I-save ang mga Setting
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
