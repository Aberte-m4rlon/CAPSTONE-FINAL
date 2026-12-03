import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { useFarmData } from '../lib/useFarmData';
import { supabase } from '../lib/supabase';
import { isAdminRole, getRoleLabel, useAuth } from '../lib/auth';
import { useToast } from '../components/ui/Toast';
import { recordAuthenticationActivity } from '../lib/authActivity';
import { KeyRound, Eye, EyeOff, User, Building2, ShieldCheck, Camera, MapPin, Phone, Mail, Save, Trash2 } from 'lucide-react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input, FormField } from '../components/ui/Input';
import { NotificationPreferencesCard } from '../components/domain/notifications/NotificationPreferencesCard';
import { EmailNotificationHistoryCard } from '../components/domain/notifications/EmailNotificationHistoryCard';
import { getFarmCameraGateSettings, saveFarmCameraGateSettings } from '../lib/gateDetection';
import { removeFarmerAvatar, uploadFarmerAvatar } from '../lib/userAvatar';
import { isAnimalActive } from '../lib/animalLifecycle';

type SettingsTab = 'account' | 'farm' | 'notifications' | 'cctv' | 'advanced';

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string; fullLabel: string; managerOnly?: boolean }> = [
  { id: 'account', label: 'Profile', fullLabel: 'Profile & Account' },
  { id: 'farm', label: 'Bukid', fullLabel: 'Bukid & QR' },
  { id: 'notifications', label: 'Paalala', fullLabel: 'Mga Paalala' },
  { id: 'cctv', label: 'CCTV', fullLabel: 'CCTV Gate', managerOnly: true },
  { id: 'advanced', label: 'Target', fullLabel: 'Pag-aanak & Target' },
];

const isSettingsTab = (value: string | null): value is SettingsTab =>
  SETTINGS_TABS.some((tab) => tab.id === value);

export function SettingsPage() {
  const farmData = useFarmData();
  const { user, profile, isPasswordRecovery, clearPasswordRecovery } = useAuth();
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
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarOverride, setAvatarOverride] = useState<string | null | undefined>(undefined);
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);

  // ── Farmer Profile Picture ───────────────────────────────────────────────────
  const handleAvatarUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploadingAvatar) return;

    setUploadingAvatar(true);
    try {
      const result = await uploadFarmerAvatar(file);
      if (result.avatarUrl) {
        setAvatarLoadFailed(false);
        setAvatarOverride(result.avatarUrl);
      }
      toast('Na-update ang profile picture.', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Hindi nai-upload ang profile picture.', 'danger');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleAvatarRemove = async () => {
    if (uploadingAvatar) return;
    setUploadingAvatar(true);
    try {
      await removeFarmerAvatar();
      setAvatarOverride(null);
      setAvatarLoadFailed(false);
      toast('Tinanggal ang profile picture.', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Hindi matanggal ang profile picture.', 'danger');
    } finally {
      setUploadingAvatar(false);
    }
  };

  // ── Change Password ──────────────────────────────────────────────────────────
  const handleChangePassword = async () => {
    if (savingPw) return;
    setPwError('');
    if (!pwForm.newPw) { setPwError('Kailangan ang bagong password.'); return; }
    if (pwForm.newPw.length < 8) { setPwError('Dapat may hindi bababa sa 8 karakter ang password.'); return; }
    if (pwForm.newPw !== pwForm.confirm) { setPwError('Hindi magkatugma ang mga password.'); return; }
    setSavingPw(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: pwForm.newPw });
      if (error) throw error;
      if (isPasswordRecovery) {
        clearPasswordRecovery();
      }
      try {
        const { data: { session: curSession } } = await supabase.auth.getSession();
        if (curSession?.access_token) {
          void recordAuthenticationActivity(curSession.access_token, 'password_changed');
        }
      } catch { /* non-blocking security notification */ }
      toast('Matagumpay na napalitan ang password.', 'success');
      setPwForm({ current: '', newPw: '', confirm: '' });
    } catch (err) {
      setPwError(err instanceof Error && err.message
        ? err.message
        : 'Hindi napalitan ang password. Suriin ang iyong koneksyon at subukan muli.');
    } finally {
      setSavingPw(false);
    }
  };

  // Owner & Public Profile contact & privacy state
  const location = useLocation();
  const requestedTab = new URLSearchParams(location.search).get('tab');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(() => {
    if (isSettingsTab(requestedTab) && (requestedTab !== 'cctv' || canManageCameraCounting)) {
      return requestedTab;
    }
    return 'account';
  });

  useEffect(() => {
    if (isPasswordRecovery) {
      setSettingsTab('account');
      return;
    }
    const tabParam = new URLSearchParams(location.search).get('tab');
    if (isSettingsTab(tabParam)) {
      setSettingsTab(tabParam === 'cctv' && !canManageCameraCounting ? 'account' : tabParam);
    }
  }, [location.search, canManageCameraCounting, isPasswordRecovery]);

  useEffect(() => {
    if (settingsTab === 'cctv' && !canManageCameraCounting) {
      setSettingsTab('account');
    }
  }, [settingsTab, canManageCameraCounting]);

  const [ownerName, setOwnerName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [farmLocation, setFarmLocation] = useState('');
  const [showContactNumber, setShowContactNumber] = useState(true);
  const [showEmail, setShowEmail] = useState(true);
  const [showFarmLocation, setShowFarmLocation] = useState(true);
  const hydratedProfileKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const profileKey = `${user?.id ?? ''}:${profile?.id ?? ''}`;
    if (!user?.id || hydratedProfileKeyRef.current === profileKey) return;
    hydratedProfileKeyRef.current = profileKey;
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
  const hydratedSettingsKeyRef = useRef<string | null>(null);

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
    if (!farmData.settings) return;
    const settingsKey = `${farmData.settings.id}:${farmData.settings.updated_at ?? ''}`;
    if (hydratedSettingsKeyRef.current === settingsKey) return;
    hydratedSettingsKeyRef.current = settingsKey;
    setForm({
      farm_name: farmData.settings.farm_name,
      target_weight_kg: Number(farmData.settings.target_weight_kg),
      gestation_days: farmData.settings.gestation_days,
      expiry_warning_days: farmData.settings.expiry_warning_days,
      vaccine_due_days: farmData.settings.vaccine_due_days,
      breeding_min_age_months: farmData.settings.breeding_min_age_months,
      breeding_min_weight_kg: Number(farmData.settings.breeding_min_weight_kg),
    });
  }, [farmData.settings]);

  const handleSave = async () => {
    if (!user || saving) return;
    const numericFields: Array<[keyof typeof form, string]> = [
      ['target_weight_kg', 'Target na timbang (kg)'],
      ['gestation_days', 'Tagal ng pagbubuntis (araw)'],
      ['expiry_warning_days', 'Paalala bago mapaso (araw)'],
      ['vaccine_due_days', 'Paalala sa bakuna (araw)'],
      ['breeding_min_age_months', 'Pinakamababang edad sa pag-aanak (buwan)'],
      ['breeding_min_weight_kg', 'Pinakamababang timbang sa pag-aanak (kg)'],
    ];
    for (const [key, label] of numericFields) {
      const val = Number(form[key]);
      if (!Number.isFinite(val) || val <= 0) {
        toast(`Ang "${label}" ay dapat positibong numero (higit sa 0).`, 'danger');
        return;
      }
    }
    const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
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
      if (isOfflineNow) {
        await farmData.refresh();
        toast('Na-save offline ang farm settings. Awtomatikong isi-sync pagbalik ng internet.', 'success');
        return;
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
        min={1}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
      />
    </FormField>
  );

  const activeAnimals = farmData.animals.filter(isAnimalActive);
  const visibleSettingsTabs = SETTINGS_TABS.filter((tab) => !tab.managerOnly || canManageCameraCounting);
  const displayName = (ownerName || profile?.full_name || user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Magsasaka').trim();
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part: string) => part[0]?.toUpperCase() || '')
    .join('') || 'AF';
  const sessionAvatarUrl = typeof user?.user_metadata?.avatar_url === 'string'
    ? user.user_metadata.avatar_url as string
    : typeof user?.user_metadata?.picture === 'string'
      ? user.user_metadata.picture as string
      : '';
  const avatarUrl = avatarOverride !== undefined ? (avatarOverride || '') : sessionAvatarUrl;

  useEffect(() => {
    setAvatarLoadFailed(false);
  }, [avatarUrl]);

  return (
    <div className="settings-page-wrap" style={{ maxWidth: 960, margin: '0 auto', width: '100%' }}>
      <div className="settings-page-heading" style={{ marginBottom: 14 }}>
        <h1 style={{ fontSize: 21, fontWeight: 800 }}>Profile ng Magsasaka at Setting</h1>
        <p style={{ color: 'var(--color-text-secondary, #475569)', fontSize: 13, marginTop: 2 }}>
          Isaayos ang iyong personal na profile, detalye ng bukid, at seguridad ng account.
        </p>
      </div>

      {/* ── Farmer Profile Summary Hero Card ── */}
      <Card variant="glass" padding="md" className="settings-card settings-hero-card" style={{ marginBottom: 14 }}>
        <div className="farmer-profile-hero">
          <label
            className={`farmer-profile-avatar farmer-profile-avatar-editable${uploadingAvatar ? ' is-uploading' : ''}`}
            title={uploadingAvatar ? 'Nina-upload ang profile picture…' : 'Pindutin para palitan ang profile picture'}
          >
            {avatarUrl && !avatarLoadFailed ? (
              <img
                src={avatarUrl}
                alt={`Profile picture ni ${displayName}`}
                referrerPolicy="no-referrer"
                onError={() => setAvatarLoadFailed(true)}
              />
            ) : (
              <span aria-hidden="true">{initials}</span>
            )}
            <span className="farmer-profile-avatar-camera" aria-hidden="true"><Camera size={14} /></span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleAvatarUpload}
              disabled={uploadingAvatar}
              aria-label="Mag-upload ng profile picture"
            />
          </label>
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
            <div className="farmer-profile-avatar-actions">
              <small>{uploadingAvatar ? 'Nina-upload ang larawan…' : 'Pindutin ang larawan para palitan.'}</small>
              {avatarUrl && (
                <button
                  type="button"
                  className="farmer-profile-remove-photo"
                  onClick={handleAvatarRemove}
                  disabled={uploadingAvatar}
                >
                  <Trash2 size={13} /> Tanggalin
                </button>
              )}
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

      <div className="breeding-main-tabs settings-tabs-strip" role="tablist" aria-label="Mga seksyon ng profile at setting">
        {visibleSettingsTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={settingsTab === tab.id}
            aria-label={tab.fullLabel}
            title={tab.fullLabel}
            className={`breeding-main-tab ${settingsTab === tab.id ? 'active' : ''}`}
            onClick={() => setSettingsTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Mobile: one select replaces the horizontally scrolling tab strip. */}
      <div className="settings-tabs-mobile">
        <label className="settings-tabs-label" htmlFor="settings-tab-select">
          Seksyon
        </label>
        <select
          id="settings-tab-select"
          className="settings-tabs-select"
          aria-label="Piliin ang seksyon ng setting"
          value={settingsTab}
          onChange={(event) => setSettingsTab(event.target.value as SettingsTab)}
        >
          {visibleSettingsTabs.map((tab) => (
            <option key={tab.id} value={tab.id}>
              {tab.fullLabel}
            </option>
          ))}
        </select>
      </div>

      {/* ── Profile Section ── */}
      {settingsTab === 'account' && (
      <Card variant="glass" padding="md" className="settings-card" style={{ marginBottom: 12 }}>
        <div className="settings-section-title">
          <User size={16} color="var(--alpafarm-primary)" />
          Personal na Impormasyon
        </div>
        <p className="settings-helper">
          I-update ang iyong pangalan, numero ng telepono, at pangalan ng bukid.
        </p>

        <div className="settings-form-grid" style={{ marginBottom: 14 }}>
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

        <div className="settings-actions">
          <Button variant="primary" size="sm" onClick={handleSave} loading={saving} leftIcon={<Save size={14} />}>
            I-save ang Profile
          </Button>
        </div>

        {/* Change Password is tucked away until needed to keep the page uncluttered. */}
        <details className="settings-fold" open={isPasswordRecovery || undefined}>
          <summary>
            <KeyRound size={15} />
            <span>Palitan ang Password</span>
            <small>{isPasswordRecovery ? '(kailangan i-update)' : '(opsyonal)'}</small>
          </summary>
          <div className="settings-fold-body">
            <div className="settings-form-grid">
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
                    aria-label={showPw ? 'Itago ang password' : 'Ipakita ang password'}
                    className="settings-password-toggle"
                    onClick={() => setShowPw(s => !s)}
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
            {pwError && <div className="settings-error">{pwError}</div>}
            <div className="settings-actions">
              <Button
                variant="primary"
                size="sm"
                onClick={handleChangePassword}
                loading={savingPw}
                disabled={savingPw || !pwForm.newPw}
                leftIcon={<KeyRound size={13} />}
              >
                I-save ang Bagong Password
              </Button>
            </div>
          </div>
        </details>
      </Card>
      )}

      {/* ── Impormasyon ng Bukid at Pampublikong Profile ── */}
      {settingsTab === 'farm' && (
      <Card variant="glass" padding="lg" className="settings-card" style={{ marginBottom: 20 }}>
        <div className="settings-section-title">
          <Building2 size={16} color="var(--alpafarm-primary)" />
          Impormasyon ng Bukid at Pampublikong Profile
        </div>
        <p className="settings-helper" style={{ marginBottom: 16 }}>
          Pamahalaan ang mga detalye ng iyong bukid at piliin kung anong impormasyon sa pakikipag-ugnayan ang makikita sa pampublikong QR profile ng iyong mga alaga.
        </p>

        <div className="settings-form-grid" style={{ marginBottom: 16 }}>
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

        <details className="settings-fold farmer-settings-more" style={{ marginBottom: 0 }}>
          <summary>
            <ShieldCheck size={15} />
            <span>Privacy ng animal QR profile</span>
          </summary>
          <div className="farmer-settings-more-content settings-fold-body">
          <div className="settings-section-title" style={{ fontSize: 13, marginBottom: 10 }}>
            <ShieldCheck size={15} color="var(--alpafarm-primary)" />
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
        <div className="settings-actions" style={{ marginTop: 16 }}>
          <Button variant="primary" onClick={handleSave} loading={saving}>
            I-save ang mga Setting
          </Button>
        </div>
      </Card>
      )}

      {settingsTab === 'cctv' && canManageCameraCounting && (
        <Card variant="glass" padding="lg" className="settings-card" style={{ marginBottom: 20 }}>
          <div className="settings-section-title">
            <Camera size={16} color="var(--alpafarm-primary)" />
            CCTV Counting Settings
          </div>
          <p className="settings-helper" style={{ marginBottom: 16 }}>
            Dito lang baguhin ang counting line. Awtomatikong kukunin ng camera gateway ang naka-save na pwesto; hindi mabubura o mare-reset ang kasalukuyan at nakaraang bilang.
          </p>

          <div className="settings-form-grid" style={{ gap: 18, alignItems: 'start' }}>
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
                className="settings-select"
                aria-label="Piliin ang direksyon ng pumasok"
                value={cameraGateEntryFlow}
                disabled={!cameraGateSettingsReady || !cameraGateSettingsAvailable || savingCameraGateSettings}
                onChange={(event) => {
                  setCameraGateEntryFlow(event.target.value as 'top-to-bottom' | 'bottom-to-top');
                  setCameraGateSettingsError('');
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
            <div role="alert" className="settings-error" style={{ marginTop: 12 }}>
              {cameraGateSettingsError}
            </div>
          )}

          <div className="settings-actions settings-actions-with-status" style={{ marginTop: 16 }}>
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
          <Card variant="glass" padding="lg" className="settings-card" style={{ marginBottom: 16 }}>
            <div className="settings-section-title">Pag-aanak</div>
            <p className="settings-helper">
              Baguhin lamang kung iba ang karaniwang iskedyul ng inyong bukid.
            </p>
            <div className="settings-form-grid">
              {numField('Tagal ng pagbubuntis (araw)', 'gestation_days', 'Karaniwang 150 araw para sa kambing at tupa.')}
              {numField('Pinakamababang edad sa pag-aanak (buwan)', 'breeding_min_age_months')}
              {numField('Pinakamababang timbang sa pag-aanak (kg)', 'breeding_min_weight_kg')}
            </div>
          </Card>

          <Card variant="glass" padding="lg" className="settings-card" style={{ marginBottom: 16 }}>
            <div className="settings-section-title">Mga paalala at target</div>
            <p className="settings-helper">
              Ang mga halagang ito ang ginagamit para sa mga paalala at pagtatantya.
            </p>
            <div className="settings-form-grid">
              {numField('Target na timbang (kg)', 'target_weight_kg', 'Gabay lamang sa pagtatantya ng timbang.')}
              {numField('Paalala bago mapaso (araw)', 'expiry_warning_days')}
              {numField('Paalala sa bakuna bago ang takdang araw', 'vaccine_due_days')}
            </div>
          </Card>

          <div className="settings-actions" style={{ marginBottom: 20 }}>
            <Button variant="primary" onClick={handleSave} loading={saving}>
              I-save ang mga Setting
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
