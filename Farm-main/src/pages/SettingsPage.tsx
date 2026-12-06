import { useEffect, useState, type ChangeEvent } from 'react';
import { useFarmData } from '../lib/useFarmData';
import { supabase } from '../lib/supabase';
import { getRoleLabel, useAuth } from '../lib/auth';
import { useToast } from '../components/ui/Toast';
import { User, Building2, Camera, MapPin, Phone, Mail, Save, Trash2, CheckCircle2, Pencil } from 'lucide-react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input, FormField } from '../components/ui/Input';
import { removeFarmerAvatar, uploadFarmerAvatar } from '../lib/userAvatar';
import { isValidAccountEmail, normalizeEmailInput, updateAccountEmail } from '../lib/userEmail';
import { NotificationPreferencesCard } from '../components/domain/notifications/NotificationPreferencesCard';
import { EmailNotificationHistoryCard } from '../components/domain/notifications/EmailNotificationHistoryCard';

export function SettingsPage() {
  const farmData = useFarmData();
  const { user, profile } = useAuth();
  const toast = useToast();

  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarOverride, setAvatarOverride] = useState<string | null | undefined>(undefined);
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);

  const [emailOverride, setEmailOverride] = useState<string | undefined>(undefined);
  const [editingEmail, setEditingEmail] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);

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
    setSavedSnapshot({
      ownerName: nextOwnerName,
      farmName: nextFarmName,
      contactNumber: nextPhone,
      farmLocation: nextLocation,
    });
  }, [user, profile, farmData.settings?.farm_name]);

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
          ownerName: cleanOwnerName,
          farmName: cleanFarmName,
          contactNumber: cleanPhone,
          farmLocation: cleanLocation,
        });
        toast('Na-save offline ang profile. Awtomatikong isi-sync pagbalik ng internet.', 'success');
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

  const activeAnimals = farmData.animals.filter((a) => !a.archived && a.status !== 'Sold' && a.status !== 'Deceased');
  const activeGoatsCount = activeAnimals.filter((a) => a.species === 'Goat').length;
  const activeSheepCount = activeAnimals.filter((a) => a.species === 'Sheep').length;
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
        <p>I-edit ang iyong pangalan, Email / Gmail, larawan, at impormasyon ng bukid.</p>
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

            <div className="farmer-profile-stats" aria-label="Buod ng mga alagang hayop">
              <div className="farmer-profile-stat">
                <strong>{activeAnimals.length}</strong>
                <span>Alaga</span>
              </div>
              <div className="farmer-profile-stat">
                <strong>{activeGoatsCount}</strong>
                <span>Kambing</span>
              </div>
              <div className="farmer-profile-stat">
                <strong>{activeSheepCount}</strong>
                <span>Tupa</span>
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* ── Profile Name Edit & Information Card ── */}
      <Card variant="glass" padding="lg" className="settings-card farmer-profile-form-card">
        <div className="farmer-profile-card-head">
          <div className="farmer-profile-card-icon" aria-hidden="true">
            <User size={18} />
          </div>
          <div>
            <h3 className="settings-section-title">Impormasyon ng Magsasaka</h3>
            <p className="settings-helper" style={{ marginBottom: 0 }}>
              I-update ang iyong pangalan at detalye ng pakikipag-ugnayan.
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

      <NotificationPreferencesCard contactPhone={contactNumber} />
      <EmailNotificationHistoryCard />
    </div>
  );
}

