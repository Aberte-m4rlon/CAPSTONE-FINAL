import { useEffect, useState, type ChangeEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useFarmData } from '../lib/useFarmData';
import { supabase } from '../lib/supabase';
import { getRoleLabel, useAuth } from '../lib/auth';
import { useToast } from '../components/ui/Toast';
import {
  User,
  Building2,
  Camera,
  MapPin,
  Phone,
  Mail,
  Save,
  Trash2,
  CheckCircle2,
  Pencil,
  KeyRound,
  Eye,
  EyeOff,
} from 'lucide-react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input, FormField } from '../components/ui/Input';
import { removeFarmerAvatar, uploadFarmerAvatar } from '../lib/userAvatar';
import { isValidAccountEmail, normalizeEmailInput, updateAccountEmail } from '../lib/userEmail';

export function SettingsPage() {
  const farmData = useFarmData();
  const { user, profile, clearPasswordRecovery } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarOverride, setAvatarOverride] = useState<string | null | undefined>(undefined);
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);

  const [emailOverride, setEmailOverride] = useState<string | undefined>(undefined);
  const [editingEmail, setEditingEmail] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);

  const [pwForm, setPwForm] = useState({ newPw: '', confirm: '' });
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [savingPw, setSavingPw] = useState(false);

  const [showContactNumber, setShowContactNumber] = useState(true);
  const [showEmailPublic, setShowEmailPublic] = useState(true);
  const [showFarmLocationPublic, setShowFarmLocationPublic] = useState(true);
  const [savingQrPrivacy, setSavingQrPrivacy] = useState(false);

  const [ownerName, setOwnerName] = useState('');
  const [farmName, setFarmName] = useState('AlpasFarm');
  const [contactNumber, setContactNumber] = useState('');
  const [farmLocation, setFarmLocation] = useState('');

  const [savedSnapshot, setSavedSnapshot] = useState({
    ownerName: '',
    farmName: 'AlpasFarm',
    contactNumber: '',
    farmLocation: '',
  });
  const [saving, setSaving] = useState(false);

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

  useEffect(() => {
    const nextOwnerName = (profile?.full_name || user?.user_metadata?.full_name || '').trim();
    const nextPhone = typeof user?.user_metadata?.phone === 'string' ? user.user_metadata.phone : '';
    const nextLocation =
      (typeof user?.user_metadata?.location === 'string' && user.user_metadata.location)
      || (typeof user?.user_metadata?.farm_location === 'string' && user.user_metadata.farm_location)
      || '';
    const nextFarmName = farmData.settings?.farm_name?.trim() || 'AlpasFarm';

    setOwnerName(nextOwnerName);
    setContactNumber(nextPhone);
    setFarmLocation(nextLocation);
    setFarmName(nextFarmName);
    setShowContactNumber(user?.user_metadata?.show_contact_number !== false);
    setShowEmailPublic(user?.user_metadata?.show_email !== false);
    setShowFarmLocationPublic(user?.user_metadata?.show_farm_location !== false);
    setSavedSnapshot({
      ownerName: nextOwnerName,
      farmName: nextFarmName,
      contactNumber: nextPhone,
      farmLocation: nextLocation,
    });
  }, [user, profile, farmData.settings?.farm_name]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('tab') === 'notifications') {
      navigate('/daily-alerts', { replace: true });
    }
  }, [location.search, navigate]);

  const saveQrPrivacySetting = async (
    key: 'show_contact_number' | 'show_email' | 'show_farm_location',
    value: boolean,
  ) => {
    if (!user || savingQrPrivacy) return;
    setSavingQrPrivacy(true);
    try {
      const { error } = await supabase.auth.updateUser({
        data: { [key]: value },
      });
      if (error) throw error;
      toast('Na-save ang QR public privacy setting.', 'success');
    } catch {
      toast('Hindi na-save ang QR privacy setting. Suriin ang koneksyon.', 'danger');
      if (key === 'show_contact_number') setShowContactNumber(!value);
      if (key === 'show_email') setShowEmailPublic(!value);
      if (key === 'show_farm_location') setShowFarmLocationPublic(!value);
    } finally {
      setSavingQrPrivacy(false);
    }
  };

  const handleSave = async () => {
    if (!user || saving) return;
    const cleanOwnerName = ownerName.trim();
    const cleanFarmName = farmName.trim() || 'AlpasFarm';
    const cleanPhone = contactNumber.trim();
    const cleanLocation = farmLocation.trim();

    if (!cleanOwnerName) {
      toast('Pakilagay ang pangalan ng magsasaka o may-ari.', 'danger');
      return;
    }

    const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    setSaving(true);
    try {
      if (farmData.settings && !farmData.settings.id.startsWith('default-settings-')) {
        let updateQuery = supabase
          .from('settings')
          .update({ farm_name: cleanFarmName, user_id: user.id })
          .eq('id', farmData.settings.id);
        if (profile?.role !== 'super_admin') {
          updateQuery = updateQuery.eq('user_id', user.id);
        }
        const { error } = await updateQuery;
        if (error) throw error;
      } else {
        const { error } = await supabase.from('settings').insert({
          farm_name: cleanFarmName,
          target_weight_kg: farmData.settings?.target_weight_kg ?? 40,
          gestation_days: farmData.settings?.gestation_days ?? 150,
          expiry_warning_days: farmData.settings?.expiry_warning_days ?? 15,
          vaccine_due_days: farmData.settings?.vaccine_due_days ?? 30,
          breeding_min_age_months: farmData.settings?.breeding_min_age_months ?? 8,
          breeding_min_weight_kg: farmData.settings?.breeding_min_weight_kg ?? 25,
          user_id: user.id,
        });
        if (error) throw error;
      }

      if (isOfflineNow) {
        await farmData.refresh();
        setSavedSnapshot({
          ownerName: savedSnapshot.ownerName,
          farmName: cleanFarmName,
          contactNumber: savedSnapshot.contactNumber,
          farmLocation: savedSnapshot.farmLocation,
        });
        toast('Na-save offline ang pangalan ng bukid. Mag-online para ma-update ang personal na detalye.', 'warning');
        return;
      }

      const { error: authError } = await supabase.auth.updateUser({
        data: {
          full_name: cleanOwnerName,
          phone: cleanPhone,
          location: cleanLocation,
          farm_location: cleanLocation,
        },
      });

      const { error: profileError } = profile?.id
        ? await supabase.from('profiles').update({ full_name: cleanOwnerName }).eq('id', profile.id)
        : { error: null };

      if (authError || profileError) {
        toast(
          authError?.message || profileError?.message || 'Hindi na-save ang profile. Subukan muli.',
          'danger',
        );
        farmData.refresh();
        return;
      }

      setOwnerName(cleanOwnerName);
      setFarmName(cleanFarmName);
      setContactNumber(cleanPhone);
      setFarmLocation(cleanLocation);
      setSavedSnapshot({
        ownerName: cleanOwnerName,
        farmName: cleanFarmName,
        contactNumber: cleanPhone,
        farmLocation: cleanLocation,
      });
      toast('Matagumpay na na-save ang iyong profile.', 'success');
      farmData.refresh();
    } catch {
      toast('Hindi na-save ang profile. Suriin ang iyong koneksyon at subukan muli.', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const currentEmail = emailOverride ?? user?.email ?? '';

  useEffect(() => {
    if (user?.email && emailOverride && normalizeEmailInput(user.email) === normalizeEmailInput(emailOverride)) {
      setEmailOverride(undefined);
    }
  }, [user?.email, emailOverride]);

  const handleOpenEmailEdit = () => {
    setEmailInput(currentEmail);
    setEditingEmail(true);
  };

  const handleUpdateEmail = async () => {
    if (savingEmail) return;
    const clean = normalizeEmailInput(emailInput);
    if (!isValidAccountEmail(clean)) {
      toast('Pakilagay ang wastong Email o Gmail address.', 'danger');
      return;
    }
    if (clean === normalizeEmailInput(currentEmail)) {
      setEditingEmail(false);
      toast('Ito na ang kasalukuyang Email / Gmail ng iyong account.', 'info');
      return;
    }
    setSavingEmail(true);
    try {
      const result = await updateAccountEmail(clean);
      setEmailOverride(result.email);
      setEditingEmail(false);
      toast(`Matagumpay na na-update ang iyong Email / Gmail sa ${result.email}.`, 'success');
      farmData.refresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Hindi na-update ang Email / Gmail.', 'danger');
    } finally {
      setSavingEmail(false);
    }
  };

  const handlePasswordUpdate = async () => {
    if (savingPw) return;
    if (!pwForm.newPw || pwForm.newPw.length < 8) {
      toast('Ang bagong password ay dapat may 8 o higit pang karakter.', 'warning');
      return;
    }
    if (pwForm.newPw !== pwForm.confirm) {
      toast('Hindi magkatugma ang password at kumpirmasyon.', 'warning');
      return;
    }
    setSavingPw(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: pwForm.newPw });
      if (error) throw error;
      clearPasswordRecovery();
      setPwForm({ newPw: '', confirm: '' });
      toast('Matagumpay na napalitan ang iyong password.', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Hindi napalitan ang password.', 'danger');
    } finally {
      setSavingPw(false);
    }
  };

  const displayName = (ownerName || profile?.full_name || user?.user_metadata?.full_name || currentEmail.split('@')[0] || 'Magsasaka').trim();
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part: string) => part[0]?.toUpperCase() || '')
    .join('') || 'AF';
  const rawAvatarUrl = user?.user_metadata?.avatar_url;
  const sessionAvatarUrl = typeof rawAvatarUrl === 'string'
    ? rawAvatarUrl
    : (typeof user?.user_metadata?.picture === 'string' ? user.user_metadata.picture : '');
  const avatarUrl = avatarOverride !== undefined ? (avatarOverride || '') : sessionAvatarUrl;

  const hasChanges =
    ownerName.trim() !== savedSnapshot.ownerName
    || farmName.trim() !== savedSnapshot.farmName
    || contactNumber.trim() !== savedSnapshot.contactNumber
    || farmLocation.trim() !== savedSnapshot.farmLocation;

  useEffect(() => {
    setAvatarLoadFailed(false);
  }, [avatarUrl]);

  return (
    <div className="settings-page-wrap farmer-profile-page">
      <header className="settings-page-heading farmer-profile-page-head">
        <h1>Aking Profile</h1>
        <p>I-update ang iyong personal na impormasyon, Email / Gmail, at password.</p>
      </header>

      {/* ── Farmer Profile Hero Card ── */}
      <Card variant="glass" padding="none" className="settings-card settings-hero-card">
        <div className="farmer-profile-banner" aria-hidden="true" />
        <div className="farmer-profile-hero-body">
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
                <span><Building2 size={13} /> {farmName || 'AlpasFarm'}</span>
                {currentEmail && <span><Mail size={13} /> {currentEmail}</span>}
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
          </div>
        </div>
      </Card>

      {/* ── Personal Information & Email Card ── */}
      <Card variant="glass" padding="lg" className="settings-card farmer-profile-form-card">
        <div className="farmer-profile-card-head">
          <div className="farmer-profile-card-icon" aria-hidden="true">
            <User size={18} />
          </div>
          <div>
            <h3 className="settings-section-title">Personal na Impormasyon</h3>
            <p className="settings-helper" style={{ marginBottom: 0 }}>
              I-update ang iyong pangalan, detalye ng pakikipag-ugnayan, at Email / Gmail.
            </p>
          </div>
        </div>

        <div className="settings-form-grid farmer-profile-grid">
          <FormField label="Pangalan ng Magsasaka / May-ari">
            <Input
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder="Juan Dela Cruz"
              autoComplete="name"
            />
          </FormField>

          <FormField label="Pangalan ng Bukid">
            <Input
              value={farmName}
              onChange={(e) => setFarmName(e.target.value)}
              placeholder="AlpasFarm"
            />
          </FormField>

          <FormField label="Numero ng Telepono">
            <Input
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value)}
              placeholder="0917 123 4567"
              autoComplete="tel"
            />
          </FormField>

          <FormField label="Lokasyon ng Bukid">
            <Input
              value={farmLocation}
              onChange={(e) => setFarmLocation(e.target.value)}
              placeholder="Bongabong, Oriental Mindoro"
            />
          </FormField>
        </div>

        <div className="farmer-profile-email-panel">
          <div className="farmer-profile-email-row">
            <div className="farmer-profile-email-info">
              <Mail size={15} />
              <div>
                <small>Nakarehistrong Email / Gmail</small>
                <strong>{currentEmail || 'Walang nakarehistrong email'}</strong>
              </div>
            </div>
            <div className="farmer-profile-email-actions">
              <span className="farmer-profile-verified-chip">
                <CheckCircle2 size={13} /> Verified Account
              </span>
              {!editingEmail && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleOpenEmailEdit}
                  leftIcon={<Pencil size={13} />}
                >
                  Palitan ang Email
                </Button>
              )}
            </div>
          </div>

          {editingEmail && (
            <div className="farmer-profile-email-editor">
              <FormField label="Bagong Email / Gmail Address">
                <Input
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="bagong.pangalan@gmail.com"
                  autoComplete="email"
                  aria-label="Bagong Email o Gmail Address"
                  disabled={savingEmail}
                />
              </FormField>
              <p className="farmer-profile-email-hint">
                Gagamitin ang bagong Email / Gmail sa pag-login, password reset, at mga paalala ng iyong bukid.
              </p>
              <div className="farmer-profile-email-editor-actions">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setEditingEmail(false)}
                  disabled={savingEmail}
                >
                  Kanselahin
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => void handleUpdateEmail()}
                  loading={savingEmail}
                  disabled={savingEmail || !isValidAccountEmail(emailInput) || normalizeEmailInput(emailInput) === normalizeEmailInput(currentEmail)}
                  leftIcon={<Save size={14} />}
                >
                  I-update ang Gmail
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="settings-actions settings-actions-with-status farmer-profile-actions">
          <span className="farmer-profile-save-hint" aria-live="polite">
            {hasChanges ? 'May hindi pa naka-save na pagbabago' : 'Naka-save ang iyong impormasyon'}
          </span>
          <Button
            variant="primary"
            size="md"
            onClick={handleSave}
            loading={saving}
            disabled={saving || !hasChanges}
            leftIcon={<Save size={15} />}
          >
            I-save ang Profile
          </Button>
        </div>
      </Card>

      {/* ── Password Update Card ── */}
      <Card variant="glass" padding="lg" className="settings-card farmer-profile-form-card">
        <div className="farmer-profile-card-head">
          <div className="farmer-profile-card-icon" aria-hidden="true">
            <KeyRound size={18} />
          </div>
          <div>
            <h3 className="settings-section-title">Palitan ang Password</h3>
            <p className="settings-helper" style={{ marginBottom: 0 }}>
              Magtakda ng bagong password na may hindi bababa sa 8 karakter.
            </p>
          </div>
        </div>

        <div className="settings-form-grid farmer-profile-grid">
          <FormField label="Bagong Password">
            <div style={{ position: 'relative' }}>
              <Input
                type={showNewPw ? 'text' : 'password'}
                value={pwForm.newPw}
                onChange={(e) => setPwForm((prev) => ({ ...prev, newPw: e.target.value }))}
                placeholder="Hindi bababa sa 8 karakter"
                autoComplete="new-password"
                aria-label="Bagong Password"
                disabled={savingPw}
                style={{ paddingRight: 40 }}
              />
              <button
                type="button"
                onClick={() => setShowNewPw((v) => !v)}
                aria-label={showNewPw ? 'Itago ang bagong password' : 'Ipakita ang bagong password'}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--color-text-muted, #64748B)',
                  display: 'flex',
                  alignItems: 'center',
                  padding: 4,
                }}
              >
                {showNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </FormField>

          <FormField label="Kumpirmahin ang Password">
            <div style={{ position: 'relative' }}>
              <Input
                type={showConfirmPw ? 'text' : 'password'}
                value={pwForm.confirm}
                onChange={(e) => setPwForm((prev) => ({ ...prev, confirm: e.target.value }))}
                placeholder="I-type muli ang bagong password"
                autoComplete="new-password"
                aria-label="Kumpirmahin ang Password"
                disabled={savingPw}
                style={{ paddingRight: 40 }}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPw((v) => !v)}
                aria-label={showConfirmPw ? 'Itago ang kumpirmasyon ng password' : 'Ipakita ang kumpirmasyon ng password'}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--color-text-muted, #64748B)',
                  display: 'flex',
                  alignItems: 'center',
                  padding: 4,
                }}
              >
                {showConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </FormField>
        </div>

        <div className="settings-actions settings-actions-with-status farmer-profile-actions">
          <span className="farmer-profile-save-hint" aria-live="polite">
            {pwForm.newPw && pwForm.newPw.length < 8
              ? 'Kailangan ng hindi bababa sa 8 karakter'
              : pwForm.confirm && pwForm.newPw !== pwForm.confirm
                ? 'Hindi magkatugma ang password'
                : 'Gamitin ang malakas na password para sa seguridad'}
          </span>
          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={() => void handlePasswordUpdate()}
            loading={savingPw}
            disabled={savingPw || pwForm.newPw.length < 8 || pwForm.newPw !== pwForm.confirm}
            leftIcon={<KeyRound size={15} />}
          >
            I-update ang Password
          </Button>
        </div>
      </Card>

      <Card style={{ padding: 20 }}>
        <div style={{ marginBottom: 12 }}>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: 'var(--alpafarm-text, #0F172A)' }}>
            Privacy ng Pampublikong QR Passport
          </h2>
          <p style={{ fontSize: 12.5, color: 'var(--alpafarm-text-secondary, #64748B)', margin: '4px 0 0' }}>
            Piliin kung aling impormasyon ng may-ari ang makikita kapag na-scan ang QR code ng hayop.
          </p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {[
            {
              key: 'show_contact_number' as const,
              label: 'Ipakita ang Numero ng Telepono',
              value: showContactNumber,
              setter: setShowContactNumber,
            },
            {
              key: 'show_email' as const,
              label: 'Ipakita ang Email Address',
              value: showEmailPublic,
              setter: setShowEmailPublic,
            },
            {
              key: 'show_farm_location' as const,
              label: 'Ipakita ang Lokasyon ng Bukid',
              value: showFarmLocationPublic,
              setter: setShowFarmLocationPublic,
            },
          ].map((item) => (
            <label
              key={item.key}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid var(--border-light, #E2E8F0)',
                cursor: savingQrPrivacy ? 'wait' : 'pointer',
                fontSize: 13.5,
                fontWeight: 600,
              }}
            >
              <span>{item.label}</span>
              <input
                type="checkbox"
                checked={item.value}
                disabled={savingQrPrivacy}
                onChange={(e) => {
                  const nextVal = e.target.checked;
                  item.setter(nextVal);
                  void saveQrPrivacySetting(item.key, nextVal);
                }}
              />
            </label>
          ))}
        </div>
      </Card>
    </div>
  );
}

