import { useState, useMemo, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

import { useFarmData } from '../lib/useFarmData';
import { isAnimalActive } from '../lib/animalLifecycle';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { useToast } from '../components/ui/Toast';
import { Modal, ModalHeader, ModalBody, ModalFooter, ConfirmDialog } from '../components/ui/Modal';
import { Button } from '../components/ui/Button';
import { FormField, Input, Select } from '../components/ui/Input';
import { ExportMenuButton } from '../components/ui/ExportMenuButton';
import { ComboBox } from '../components/ComboBox';
import { FilterSearch, FilterPill } from '../components/FilterToolbar';
import {
  Plus,
  Pencil,
  Trash2,
  Syringe,
  Clock,
  AlertTriangle,
  Search,
  Calendar,
  User,
  CheckCircle2,
  ShieldCheck,
  Package,
} from 'lucide-react';
import { formatDate, daysUntil, vaccinationStatusFromDue } from '../lib/analytics';
import { createNotification } from '../lib/recommendations';
import { GOAT_SHEEP_VACCINES, COMMON_VETS } from '../lib/farmDefaults';
import { isVaccineCategory } from '../lib/inventoryOperations';
import type { Vaccination } from '../types';

const emptyForm = {
  animal_id: '',
  vaccine_name: '',
  date_given: new Date().toISOString().split('T')[0],
  next_due_date: '',
  veterinarian: '',
  notes: '',
  inventory_item_id: '',
  deduct_quantity: 1,
};

/* ─── Reusable Neumorphic Card Tokens ────────────────────────────────────── */
const liquidGlassCard: React.CSSProperties = {
  position: 'relative',
  background: 'var(--neu-surface, #FFFFFF)',
  border: '1px solid var(--alpafarm-border, rgba(18, 59, 38, 0.08))',
  borderRadius: 24,
  boxShadow: 'var(--neu-shadow-raised, 0 8px 24px rgba(18, 59, 38, 0.08))',
  transition: 'transform 250ms ease, box-shadow 250ms ease, border-color 250ms ease, background 250ms ease',
  overflow: 'hidden',
};

const specularHighlight: React.CSSProperties = {
  display: 'none',
};

export function VaccinationsPage() {
  const farmData = useFarmData();
  const { user, profile } = useAuth();
  const isSuperAdmin = profile?.role === 'super_admin';
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Vaccination | null>(null);
  const [completingTarget, setCompletingTarget] = useState<Vaccination | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Vaccination | null>(null);
  const [fStatus, setFStatus] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileVisibleCount, setMobileVisibleCount] = useState(15);

  const activeAnimals = farmData.animals.filter(isAnimalActive);

  const animalMap = useMemo(() => {
    const map = new Map<string, typeof farmData.animals[0]>();
    farmData.animals.forEach((a) => map.set(a.id, a));
    return map;
  }, [farmData.animals]);

  const animalName = (id: string) => animalMap.get(id)?.name ?? 'Unknown';
  const animalTag = (id: string) => animalMap.get(id)?.tag_id ?? '—';
  const animalSpecies = (id: string) => animalMap.get(id)?.species ?? 'Goat';

  const filtered = useMemo(() => {
    return farmData.vaccinations
      .filter((r) => {
        const status = vaccinationStatusFromDue(r.next_due_date, farmData.settings?.vaccine_due_days ?? 30);
        if (fStatus !== 'All') {
          if (fStatus === 'No Due Date') {
            if (status !== 'None') return false;
          } else if (status !== fStatus) {
            return false;
          }
        }
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const aName = animalName(r.animal_id).toLowerCase();
          const aTag = animalTag(r.animal_id).toLowerCase();
          const vName = r.vaccine_name.toLowerCase();
          const vet = (r.veterinarian ?? '').toLowerCase();
          if (!aName.includes(q) && !aTag.includes(q) && !vName.includes(q) && !vet.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.date_given).getTime() - new Date(a.date_given).getTime());
  }, [farmData.vaccinations, fStatus, searchQuery, farmData.settings, farmData.animals]);

  const vaccineInventory = useMemo(() => {
    return farmData.inventory.filter((i) => isVaccineCategory(i.category));
  }, [farmData.inventory]);

  const selectedVaccineItem = useMemo(() => {
    return vaccineInventory.find((i) => i.id === form.inventory_item_id) || null;
  }, [vaccineInventory, form.inventory_item_id]);

  const localToday = () => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  };

  const addMonthsToDate = (dateStr: string, months: number) => {
    const base = dateStr ? new Date(`${dateStr}T00:00:00`) : new Date();
    base.setMonth(base.getMonth() + months);
    return new Date(base.getTime() - base.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  };

  const openAdd = (preselectedAnimalId?: string) => {
    setEditing(null);
    setCompletingTarget(null);
    const todayStr = localToday();
    const firstVaccine = vaccineInventory.find(
      (i) => Number(i.quantity) > 0 && (!i.expiry_date || i.expiry_date >= todayStr),
    );
    setForm({
      ...emptyForm,
      date_given: todayStr,
      animal_id: activeAnimals.some((animal) => animal.id === preselectedAnimalId)
        ? preselectedAnimalId!
        : activeAnimals[0]?.id ?? '',
      inventory_item_id: firstVaccine?.id ?? '',
      vaccine_name: firstVaccine?.name ?? '',
      deduct_quantity: 1,
    });
    setErrors({});
    setModalOpen(true);
  };

  const openComplete = (r: Vaccination) => {
    setEditing(null);
    setCompletingTarget(r);
    const todayStr = localToday();
    const matched = vaccineInventory.find(
      (i) =>
        i.name.toLowerCase() === r.vaccine_name.toLowerCase() &&
        Number(i.quantity) > 0 &&
        (!i.expiry_date || i.expiry_date >= todayStr),
    );
    setForm({
      animal_id: r.animal_id,
      vaccine_name: r.vaccine_name,
      date_given: todayStr,
      next_due_date: '',
      veterinarian: r.veterinarian ?? '',
      notes: '',
      inventory_item_id: matched?.id ?? '',
      deduct_quantity: 1,
    });
    setErrors({});
    setModalOpen(true);
  };

  useEffect(() => {
    if (farmData.loading) return;
    const params = new URLSearchParams(location.search);
    const q = params.get('q');
    if (q !== null) {
      setSearchQuery(q);
    }
    if (params.get('action') === 'add') {
      openAdd(params.get('animalId') ?? undefined);
      navigate(location.pathname, { replace: true });
    }
  }, [location.search, farmData.loading]);

  const openEdit = (r: Vaccination) => {
    setCompletingTarget(null);
    setEditing(r);
    const matched = vaccineInventory.find((i) => i.name.toLowerCase() === r.vaccine_name.toLowerCase());
    setForm({
      animal_id: r.animal_id,
      vaccine_name: r.vaccine_name,
      date_given: r.date_given,
      next_due_date: r.next_due_date ?? '',
      veterinarian: r.veterinarian ?? '',
      notes: r.notes ?? '',
      inventory_item_id: matched?.id ?? '',
      deduct_quantity: 1,
    });
    setErrors({});
    setModalOpen(true);
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.animal_id) e.animal_id = 'Pumili ng kambing o tupa.';
    if (!editing && !completingTarget && vaccineInventory.length > 0 && !form.inventory_item_id && !form.vaccine_name.trim()) {
      e.inventory_item_id = 'Pumili ng bakuna mula sa imbentaryo o ilagay ang pangalan.';
    } else if (!form.vaccine_name.trim()) {
      e.vaccine_name = 'Kailangan ang pangalan ng bakuna.';
    }
    if (!form.date_given) {
      e.date_given = 'Kailangan ang petsa ng bakuna.';
    } else if (form.date_given > localToday()) {
      e.date_given = 'Hindi maaaring pumili ng petsang panghinaharap.';
    }
    if (form.date_given && form.next_due_date && form.next_due_date < form.date_given) {
      e.next_due_date = 'Hindi maaaring mas maaga sa petsa ng bakuna ang susunod na schedule.';
    }

    const doses = Number(form.deduct_quantity) || 0;
    if (!editing && selectedVaccineItem) {
      if (doses <= 0) {
        e.deduct_quantity = 'Maglagay ng hindi bababa sa 1 dosis.';
      } else {
        const avail = Number(selectedVaccineItem.quantity) || 0;
        if (doses > avail) {
          e.deduct_quantity = `Kulang ang stock. ${avail} ${selectedVaccineItem.unit} na lang ang natitira.`;
        }
        if (selectedVaccineItem.expiry_date && form.date_given && selectedVaccineItem.expiry_date < form.date_given) {
          e.inventory_item_id = `⚠️ Expired na ang bakunang ito noong ${selectedVaccineItem.expiry_date}. Hindi ito maaaring gamitin.`;
        }
      }
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const syncAnimalVaccinationStatus = async (
    animalId: string,
    animalUserId: string,
    overrideRecord?: { id?: string; next_due_date: string | null },
    clearedRecordId?: string,
    deletedRecordId?: string,
  ) => {
    const dueDays = farmData.settings?.vaccine_due_days ?? 30;
    const list = farmData.vaccinations
      .filter((v) => v.animal_id === animalId && (!deletedRecordId || v.id !== deletedRecordId))
      .map((v) => {
        if (clearedRecordId && v.id === clearedRecordId) return { ...v, next_due_date: null };
        if (overrideRecord?.id && v.id === overrideRecord.id) return { ...v, next_due_date: overrideRecord.next_due_date };
        return v;
      });
    if (overrideRecord && !overrideRecord.id) {
      list.push({ next_due_date: overrideRecord.next_due_date } as Vaccination);
    }
    const scheduledStatuses = list.map((v) => vaccinationStatusFromDue(v.next_due_date, dueDays));
    let nextStatus: 'Up to Date' | 'Due Soon' | 'Overdue' | 'Pending' =
      scheduledStatuses.some((s) => s === 'Up to Date') ? 'Up to Date' : 'Pending';
    if (scheduledStatuses.some((s) => s === 'Overdue')) nextStatus = 'Overdue';
    else if (scheduledStatuses.some((s) => s === 'Due Soon')) nextStatus = 'Due Soon';

    await supabase
      .from('animals')
      .update({ vaccination_status: nextStatus })
      .eq('id', animalId)
      .eq('user_id', animalUserId);

    if (nextStatus === 'Up to Date') {
      await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', animalUserId)
        .eq('type', 'Vaccination')
        .like('dedupe_key', `%_${animalId}_%`)
        .eq('is_read', false);
    }
  };

  const handleSave = async () => {
    if (!validate()) return;
    if (!user) {
      toast('Nawalan ng koneksyon sa account. Mag-login muli bago mag-save.', 'error');
      return;
    }

    const animal = farmData.animals.find((a) => a.id === form.animal_id);
    if (!animal || (!isSuperAdmin && animal.user_id !== user.id)) {
      toast('Walang pahintulot sa napiling kambing o tupa.', 'error');
      return;
    }

    setSaving(true);
    const vaccName = selectedVaccineItem ? selectedVaccineItem.name : form.vaccine_name.trim();
    const doses = Number(form.deduct_quantity) || 1;
    const nextDue = form.next_due_date || null;
    const vaccStatus = vaccinationStatusFromDue(nextDue, farmData.settings?.vaccine_due_days ?? 30);

    try {
      if (editing) {
        let updateQ = supabase
          .from('vaccinations')
          .update({
            animal_id: animal.id,
            vaccine_name: vaccName,
            date_given: form.date_given,
            next_due_date: nextDue,
            veterinarian: form.veterinarian.trim() || null,
            notes: form.notes.trim() || null,
          })
          .eq('id', editing.id);
        if (!isSuperAdmin) updateQ = updateQ.eq('user_id', user.id);
        const { error } = await updateQ;
        if (error) throw error;

        await syncAnimalVaccinationStatus(animal.id, animal.user_id, { id: editing.id, next_due_date: nextDue });
        toast('Matagumpay na na-update ang record ng bakuna.', 'success');
      } else {
        const { error: insertErr } = await supabase.from('vaccinations').insert({
          user_id: animal.user_id,
          animal_id: animal.id,
          vaccine_name: vaccName,
          date_given: form.date_given,
          next_due_date: nextDue,
          veterinarian: form.veterinarian.trim() || null,
          notes: form.notes.trim() || null,
        });
        if (insertErr) throw insertErr;

        if (completingTarget) {
          const completionTag = `Nabakunahan na noong ${form.date_given}`;
          const prevNotes = completingTarget.notes?.trim() ? `${completingTarget.notes.trim()} · ${completionTag}` : completionTag;
          await supabase
            .from('vaccinations')
            .update({ next_due_date: null, notes: prevNotes })
            .eq('id', completingTarget.id)
            .eq('user_id', animal.user_id);
        }

        if (selectedVaccineItem) {
          const { data: txRes, error: txErr } = await supabase.rpc('record_inventory_transaction', {
            p_user_id: animal.user_id,
            p_inventory_item_id: selectedVaccineItem.id,
            p_type: 'CONSUMPTION',
            p_quantity: doses,
            p_reason: 'Vaccination',
            p_notes: `${vaccName} (${animal.name})`,
            p_cost_per_unit: selectedVaccineItem.cost ?? null,
            p_reference_type: 'animal',
            p_reference_id: animal.id,
          });
          if (txErr) throw txErr;
          if (!txRes?.success) {
            throw new Error('Hindi nabawas ang stock ng bakuna sa imbentaryo.');
          }

          const newQty = Number(txRes.new_stock ?? Math.max(0, Number(selectedVaccineItem.quantity) - doses));
          const minQty = Number(selectedVaccineItem.minimum_stock) || 0;
          if (newQty <= 0 || newQty <= minQty) {
            const todayStr = localToday();
            void createNotification(
              animal.user_id,
              'Inventory',
              newQty <= 0 ? `Naubos na ang Bakuna: ${selectedVaccineItem.name}` : `Mababang Stock ng Bakuna: ${selectedVaccineItem.name}`,
              `Ginamit para kay ${animal.name}: ${doses} ${selectedVaccineItem.unit}. Natitira: ${newQty} ${selectedVaccineItem.unit}.`,
              newQty <= 0 ? 'Critical' : 'Warning',
              '/inventory',
              `inv_${selectedVaccineItem.id}_${newQty <= 0 ? 'out_of_stock' : 'low_stock'}_${todayStr}`,
            ).catch(() => {});
          }
        }

        await syncAnimalVaccinationStatus(
          animal.id,
          animal.user_id,
          { next_due_date: nextDue },
          completingTarget?.id,
        );

        toast(
          completingTarget
            ? `Naitalang nabakunahan na si ${animal.name}!${selectedVaccineItem ? ` Nabawasan ng ${doses} ${selectedVaccineItem.unit} ang ${selectedVaccineItem.name}.` : ''}`
            : selectedVaccineItem
              ? `Nai-save ang bakuna! Nabawasan ng ${doses} ${selectedVaccineItem.unit} ang ${selectedVaccineItem.name}.`
              : 'Nai-save ang record ng bakuna.',
          'success',
        );
      }

      if (vaccStatus === 'Overdue') {
        await createNotification(
          animal.user_id,
          'Vaccination',
          `${animal.name} — Lampas na sa schedule ng bakuna`,
          `${vaccName} ay dapat noong ${form.next_due_date}`,
          'Critical',
          '/vaccinations',
          `vacc_overdue_${animal.id}_${form.next_due_date}`
        );
      } else if (vaccStatus === 'Due Soon') {
        const days = form.next_due_date ? daysUntil(form.next_due_date) : null;
        await createNotification(
          animal.user_id,
          'Vaccination',
          `${animal.name} — Bakuna sa loob ng ${days} araw`,
          `${vaccName} schedule sa ${form.next_due_date}`,
          'Warning',
          '/vaccinations',
          `vacc_duesoon_${animal.id}_${form.next_due_date}`
        );
      }

      setModalOpen(false);
      setCompletingTarget(null);
      setEditing(null);
      farmData.refresh();
    } catch (error) {
      const rpcError = error && typeof error === 'object'
        ? error as { message?: unknown }
        : null;
      const message = typeof rpcError?.message === 'string' ? rpcError.message.trim() : '';
      toast(
        message
          ? `Hindi na-save ang bakuna: ${message}`
          : 'Hindi na-save ang bakuna. Suriin ang impormasyon at subukan muli.',
        'error',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete || !user) return;
    try {
      let deleteQuery = supabase.from('vaccinations').update({ archived_at: new Date().toISOString(), archived_by: user.id }).eq('id', confirmDelete.id);
      if (!isSuperAdmin) {
        deleteQuery = deleteQuery.eq('user_id', user.id);
      }
      const { error } = await deleteQuery;
      if (error) throw error;
      await syncAnimalVaccinationStatus(
        confirmDelete.animal_id,
        confirmDelete.user_id,
        undefined,
        undefined,
        confirmDelete.id,
      );
      toast('Binura ang record ng bakuna at inilipat sa Archive (Mga Itinagong Tala).', 'success');
      setConfirmDelete(null);
      farmData.refresh();
    } catch {
      toast('Hindi mabura ang record ng bakuna.', 'error');
    }
  };

  const activeAnimalIds = useMemo(() => new Set(activeAnimals.map((a) => a.id)), [activeAnimals]);
  const vaccineDueDays = farmData.settings?.vaccine_due_days ?? 30;
  const activeVaccinations = useMemo(
    () => farmData.vaccinations.filter((v) => activeAnimalIds.has(v.animal_id)),
    [farmData.vaccinations, activeAnimalIds],
  );
  const { upToDate, dueSoon, overdue, noDueDate } = useMemo(() => {
    let ok = 0;
    let soon = 0;
    let late = 0;
    let none = 0;
    for (const r of activeVaccinations) {
      const s = vaccinationStatusFromDue(r.next_due_date, vaccineDueDays);
      if (s === 'Up to Date') ok += 1;
      else if (s === 'Due Soon') soon += 1;
      else if (s === 'Overdue') late += 1;
      else none += 1;
    }
    return { upToDate: ok, dueSoon: soon, overdue: late, noDueDate: none };
  }, [activeVaccinations, vaccineDueDays]);

  const filterTabs = [
    { id: 'All', label: 'Lahat ng Records', count: activeVaccinations.length },
    { id: 'Up to Date', label: 'Up to Date', count: upToDate },
    { id: 'Due Soon', label: 'Due Soon', count: dueSoon },
    { id: 'Overdue', label: 'Lampas sa Schedule (Overdue)', count: overdue },
    { id: 'No Due Date', label: 'Walang Due Date', count: noDueDate },
  ];

  return (
    <div style={{ maxWidth: 1320, margin: '0 auto', width: '100%' }}>
      {/* ── Page Header ────────────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 26,
          flexWrap: 'wrap',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 16,
              background: 'var(--alpafarm-success-soft, #E8F5E9)',
              border: '1px solid rgba(32, 184, 106, 0.28)',
              boxShadow: 'var(--neu-shadow-sm, 0 4px 12px rgba(46, 125, 50, 0.12))',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--alpafarm-primary-strong, #2E7D32)',
            }}
          >
            <Syringe size={24} />
          </div>
          <div>
            <h1
              style={{
                fontSize: '26px',
                fontWeight: 900,
                color: 'var(--text)',
                margin: 0,
                letterSpacing: '-0.6px',
                lineHeight: 1.2,
              }}
            >
              Mga Bakuna
            </h1>
            <p
              style={{
                color: 'var(--text-secondary)',
                fontSize: '13px',
                margin: 0,
                marginTop: 2,
                fontWeight: 500,
              }}
            >
              Iskedyul ng bakuna, booster, at proteksyon ng kambing at tupa · {farmData.vaccinations.length} naitalang bakuna
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <ExportMenuButton
            disabled={filtered.length === 0}
            label="I-download"
            getExportData={() => ({
              title: 'Mga Tala ng Bakuna',
              subtitle: `${filtered.length} talaan`,
              fileName: `alpasfarm-bakuna-${new Date().toISOString().slice(0, 10)}`,
              headers: ['Petsa ng Bakuna', 'Hayop', 'Bakuna', 'Susunod na Petsa', 'Beterinaryo', 'Tala'],
              rows: filtered.map((v) => {
                const animal = farmData.animals.find((a) => a.id === v.animal_id);
                return [
                  formatDate(v.date_given),
                  animal ? `${animal.name} (${animal.tag_id})` : '—',
                  v.vaccine_name,
                  v.next_due_date ? formatDate(v.next_due_date) : '—',
                  v.veterinarian || '—',
                  v.notes || '—',
                ];
              }),
            })}
          />
          {/* ── Add Vaccination — ALPAS FARM Green Pill ─────────── */}
          <button
            onClick={() => openAdd()}
            disabled={activeAnimals.length === 0}
            className="alpas-btn alpas-btn-primary"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              padding: '10px 20px',
              borderRadius: 999,
              fontWeight: 750,
              fontSize: '13px',
              cursor: activeAnimals.length === 0 ? 'not-allowed' : 'pointer',
              opacity: activeAnimals.length === 0 ? 0.5 : 1,
            }}
          >
            <Plus size={16} strokeWidth={2.6} />
            Mag-record ng Bakuna
          </button>
        </div>
      </div>

      {/* ── 3 Floating Liquid Glass Statistic Cards ───────────────── */}
      <div className="mobile-stats-grid-3 dashboard-stats stats-grid kpi-grid section-gap" style={{ marginBottom: 24 }}>
        {/* Card 1: Up to Date */}
        <div
          onClick={() => setFStatus(fStatus === 'Up to Date' ? 'All' : 'Up to Date')}
          className="kpi-card stat-card mobile-stats-card-3"
          style={{
            ...liquidGlassCard,
            padding: '20px 22px',
            cursor: 'pointer',
            background: fStatus === 'Up to Date'
              ? 'var(--alpafarm-success-soft, rgba(35, 139, 69, 0.16))'
              : 'var(--neu-surface, #FFFFFF)',
            borderColor: fStatus === 'Up to Date' ? 'var(--alpafarm-primary, #20B86A)' : 'var(--alpafarm-border)',
            boxShadow: fStatus === 'Up to Date'
              ? 'var(--neu-shadow-green)'
              : 'var(--neu-shadow-raised)',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'translateY(-3px)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'translateY(0)';
          }}
        >
          <div style={specularHighlight} />
          <div className="kpi-top" style={{ position: 'relative', zIndex: 2 }}>
            <div
              className="kpi-icon"
              style={{
                background: 'var(--alpafarm-success-soft, #EAF6ED)',
                border: '1px solid rgba(32, 184, 106, 0.28)',
                color: 'var(--alpafarm-primary-strong, #238B45)',
              }}
            >
              <ShieldCheck size={22} />
            </div>
            <span
              style={{
                fontSize: 8.5,
                fontWeight: 800,
                color: 'var(--alpafarm-primary-strong, #176B35)',
                padding: '2px 5px',
                borderRadius: 999,
                background: 'var(--alpafarm-success-soft, #EAF6ED)',
                border: '1px solid rgba(32, 184, 106, 0.28)',
                letterSpacing: '0.2px',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              AYOS
            </span>
          </div>
          <div className="kpi-value" style={{ position: 'relative', zIndex: 2, marginTop: 4 }}>
            {upToDate}
          </div>
          <div className="kpi-label" style={{ position: 'relative', zIndex: 2 }}>
            Bakuna ayos
          </div>
          <div style={{ fontSize: 11, color: 'var(--alpafarm-primary-strong, #176B35)', marginTop: 3, fontWeight: 600, position: 'relative', zIndex: 2, whiteSpace: 'normal', lineHeight: 1.25 }}>
            Kumpleto
          </div>
        </div>

        {/* Card 2: Due Soon */}
        <div
          onClick={() => setFStatus(fStatus === 'Due Soon' ? 'All' : 'Due Soon')}
          className="kpi-card stat-card mobile-stats-card-3"
          style={{
            ...liquidGlassCard,
            padding: '20px 22px',
            cursor: 'pointer',
            background: fStatus === 'Due Soon'
              ? 'var(--alpafarm-warning-soft, rgba(245, 158, 11, 0.16))'
              : 'var(--neu-surface, #FFFFFF)',
            borderColor: fStatus === 'Due Soon' ? 'var(--alpafarm-warning, #F59E0B)' : 'var(--alpafarm-border)',
            boxShadow: 'var(--neu-shadow-raised)',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'translateY(-3px)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'translateY(0)';
          }}
        >
          <div style={specularHighlight} />
          <div className="kpi-top" style={{ position: 'relative', zIndex: 2 }}>
            <div
              className="kpi-icon"
              style={{
                background: 'var(--alpafarm-warning-soft, rgba(245, 158, 11, 0.16))',
                border: '1px solid rgba(245, 158, 11, 0.32)',
                color: 'var(--alpafarm-warning, #D97706)',
              }}
            >
              <Clock size={22} />
            </div>
            <span
              style={{
                fontSize: 8.5,
                fontWeight: 800,
                color: 'var(--alpafarm-warning, #D97706)',
                padding: '2px 5px',
                borderRadius: 999,
                background: 'var(--alpafarm-warning-soft, rgba(245, 158, 11, 0.16))',
                border: '1px solid rgba(245, 158, 11, 0.30)',
                letterSpacing: '0.2px',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              MALAPIT NA
            </span>
          </div>
          <div className="kpi-value" style={{ position: 'relative', zIndex: 2, marginTop: 4 }}>
            {dueSoon}
          </div>
          <div className="kpi-label" style={{ position: 'relative', zIndex: 2 }}>
            Malapit na
          </div>
          <div style={{ fontSize: 11, color: 'var(--alpafarm-warning, #D97706)', marginTop: 3, fontWeight: 600, position: 'relative', zIndex: 2, whiteSpace: 'normal', lineHeight: 1.25 }}>
            Sa loob ng {farmData.settings?.vaccine_due_days ?? 30} araw
          </div>
        </div>

        {/* Card 3: Overdue */}
        <div
          onClick={() => setFStatus(fStatus === 'Overdue' ? 'All' : 'Overdue')}
          className="kpi-card stat-card mobile-stats-card-3"
          style={{
            ...liquidGlassCard,
            padding: '20px 22px',
            cursor: 'pointer',
            background: fStatus === 'Overdue'
              ? 'var(--alpafarm-danger-soft, rgba(239, 68, 68, 0.16))'
              : 'var(--neu-surface, #FFFFFF)',
            borderColor: fStatus === 'Overdue' ? 'var(--alpafarm-danger, #EF4444)' : 'var(--alpafarm-border)',
            boxShadow: 'var(--neu-shadow-raised)',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'translateY(-3px)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'translateY(0)';
          }}
        >
          <div style={specularHighlight} />
          <div className="kpi-top" style={{ position: 'relative', zIndex: 2 }}>
            <div
              className="kpi-icon"
              style={{
                background: 'var(--alpafarm-danger-soft, rgba(239, 68, 68, 0.16))',
                border: '1px solid rgba(239, 68, 68, 0.32)',
                color: 'var(--alpafarm-danger, #EF4444)',
              }}
            >
              <AlertTriangle size={22} />
            </div>
            <span
              style={{
                fontSize: 8.5,
                fontWeight: 800,
                color: 'var(--alpafarm-danger, #EF4444)',
                padding: '2px 5px',
                borderRadius: 999,
                background: 'var(--alpafarm-danger-soft, rgba(239, 68, 68, 0.16))',
                border: '1px solid rgba(239, 68, 68, 0.30)',
                letterSpacing: '0.2px',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              ALERTO
            </span>
          </div>
          <div className="kpi-value" style={{ position: 'relative', zIndex: 2, marginTop: 4 }}>
            {overdue}
          </div>
          <div className="kpi-label" style={{ position: 'relative', zIndex: 2 }}>
            Lampas na
          </div>
          <div style={{ fontSize: 11, color: 'var(--alpafarm-danger, #EF4444)', marginTop: 3, fontWeight: 600, position: 'relative', zIndex: 2, whiteSpace: 'normal', lineHeight: 1.25 }}>
            Magpa-bakuna
          </div>
        </div>
      </div>

      {/* ── Compact Search + Horizontal Scrollable Filter Pills ────── */}
      <div style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
        <FilterSearch
          placeholder="Maghanap ng animal, ID, breed, o item..."
          value={searchQuery}
          onChange={setSearchQuery}
          minWidth={200}
        />
        <div className="alerts-filter-scroll" style={{ marginBottom: 0 }}>
          {filterTabs.map((tab) => (
            <FilterPill
              key={tab.id}
              active={fStatus === tab.id}
              onClick={() => setFStatus(tab.id)}
              label={tab.label}
              count={tab.count ?? undefined}
            />
          ))}
        </div>
      </div>

      {/* ── Main Liquid Glass Table Card ──────────────────────────── */}
      <div style={{ ...liquidGlassCard, padding: 0 }}>
        <div style={specularHighlight} />

        {filtered.length === 0 ? (
          /* Empty State */
          <div style={{ padding: '28px 16px', textAlign: 'center', position: 'relative', zIndex: 2 }}>
            <div
              style={{
                width: 72,
                height: 72,
                borderRadius: 22,
                background: 'var(--alpafarm-success-soft, #E8F5E9)',
                border: '1px solid rgba(32, 184, 106, 0.28)',
                boxShadow: 'var(--neu-shadow-sm, 0 8px 24px rgba(46, 125, 50, 0.12))',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 18,
                color: '#2E7D32',
              }}
            >
              <Syringe size={34} />
            </div>
            <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--text)', margin: 0, letterSpacing: '-0.3px' }}>
              Wala pang vaccination records.
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', maxWidth: 440, margin: '8px auto 0', lineHeight: 1.5 }}>
              {searchQuery || fStatus !== 'All'
                ? 'Walang record na tumutugma sa iyong paghahanap o filter.'
                : 'Gamitin ang "Mag-record ng Bakuna" sa itaas upang masubaybayan ang schedule, boosters, at proteksyon sa bukid.'}
            </p>
          </div>
        ) : (
          /* Data Table */
          <>
          <div className="table-wrap vaccination-table-desktop" style={{ background: 'transparent', border: 'none', boxShadow: 'none', borderRadius: 0, position: 'relative', zIndex: 2, overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Petsa ng Bakuna</th>
                  <th>Kambing / Tupa</th>
                  <th>Pangalan ng Bakuna</th>
                  <th>Susunod na Bakuna</th>
                  <th>Katayuan</th>
                  <th>Beterinaryo / Kawani</th>
                  <th style={{ textAlign: 'right' }}>Aksyon</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((v) => {
                  const status = vaccinationStatusFromDue(v.next_due_date, farmData.settings?.vaccine_due_days ?? 30);
                  const aName = animalName(v.animal_id);
                  const aTag = animalTag(v.animal_id);
                  const aSpecies = animalSpecies(v.animal_id);
                  const daysLeft = v.next_due_date ? daysUntil(v.next_due_date) : null;

                  return (
                    <tr key={v.id}>
                      {/* Date Given */}
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Calendar size={14} color="var(--text-tertiary)" />
                          <span style={{ fontWeight: 600 }}>{formatDate(v.date_given)}</span>
                        </div>
                      </td>

                      {/* Animal */}
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div
                            style={{
                              width: 34,
                              height: 34,
                              borderRadius: 10,
                              background: 'linear-gradient(135deg, rgba(35, 139, 69, 0.18), rgba(23, 107, 53, 0.08))',
                              border: '1px solid rgba(35, 139, 69, 0.30)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 15,
                              flexShrink: 0,
                            }}
                          >
                            <Syringe size={14} color="#238B45" />
                          </div>
                          <div>
                            <div style={{ fontWeight: 800, color: 'var(--text)', fontSize: '13px' }}>{aName}</div>
                            <div style={{ fontSize: '11px', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
                              {aTag} • {aSpecies === 'Goat' ? 'Kambing' : 'Tupa'}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Vaccine */}
                      <td>
                        <div>
                          <div style={{ fontWeight: 700, color: 'var(--text)' }}>{v.vaccine_name}</div>
                          {v.notes && (
                            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {v.notes}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Next Due Date & Relative Time */}
                      <td>
                        <div>
                          <div style={{ fontWeight: 600, color: v.next_due_date ? 'var(--text)' : 'var(--text-tertiary)' }}>
                            {formatDate(v.next_due_date)}
                          </div>
                          {daysLeft !== null && (
                            <div
                              style={{
                                fontSize: 11,
                                fontWeight: 700,
                                color: daysLeft < 0 ? '#EF4444' : daysLeft <= 14 ? '#F59E0B' : '#238B45',
                              }}
                            >
                              {daysLeft < 0
                                ? `${Math.abs(daysLeft)} araw nang lampas`
                                : daysLeft === 0
                                ? 'Schedule na ngayon'
                                : `${daysLeft} araw ang natitira`}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Status Badge */}
                      <td>
                        <span
                          className={`badge ${
                            status === 'Up to Date'
                              ? 'badge-healthy'
                              : status === 'Due Soon'
                              ? 'badge-orange'
                              : status === 'Overdue'
                              ? 'badge-critical'
                              : 'badge-gray'
                          }`}
                          style={{ whiteSpace: 'nowrap' }}
                        >
                          {status === 'Up to Date' && <CheckCircle2 size={11} />}
                          {status === 'Due Soon' && <Clock size={11} />}
                          {status === 'Overdue' && <AlertTriangle size={11} />}
                          {status === 'Up to Date'
                            ? 'Ayos'
                            : status === 'Due Soon'
                            ? 'Malapit na'
                            : status === 'Overdue'
                            ? 'Lampas na'
                            : 'Walang petsa'}
                        </span>
                      </td>

                      {/* Veterinarian */}
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: v.veterinarian ? 'var(--text)' : 'var(--text-tertiary)', maxWidth: 165 }}>
                          {v.veterinarian && <User size={13} color="var(--text-tertiary)" style={{ flexShrink: 0 }} />}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.veterinarian ?? '—'}</span>
                        </div>
                      </td>

                      {/* Actions */}
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div className="row-actions" style={{ justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'nowrap' }}>
                          {(status === 'Overdue' || status === 'Due Soon') && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => openComplete(v)}
                              title="Itala na nabakunahan na"
                              style={{
                                padding: '6px 10px',
                                borderRadius: 8,
                                fontSize: 11.5,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                whiteSpace: 'nowrap',
                                flexShrink: 0,
                              }}
                            >
                              <CheckCircle2 size={14} strokeWidth={2.2} style={{ flexShrink: 0 }} />
                              <span>Nabakunahan</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => openEdit(v)}
                            title="I-edit ang Record"
                            aria-label="I-edit ang Record"
                            style={{
                              width: 32,
                              height: 32,
                              minWidth: 32,
                              padding: 0,
                              borderRadius: 8,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                              background: 'var(--neu-surface-raised, rgba(148, 163, 184, 0.14))',
                              border: '1px solid var(--neu-border-light, rgba(148, 163, 184, 0.34))',
                              color: 'var(--alpafarm-text, #1E293B)',
                            }}
                          >
                            <Pencil size={15} strokeWidth={2.2} style={{ flexShrink: 0 }} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setConfirmDelete(v)}
                            title="Burahin ang Record"
                            aria-label="Burahin ang Record"
                            style={{
                              width: 32,
                              height: 32,
                              minWidth: 32,
                              padding: 0,
                              borderRadius: 8,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                              background: 'rgba(239, 68, 68, 0.12)',
                              border: '1px solid rgba(239, 68, 68, 0.32)',
                              color: '#DC2626',
                            }}
                          >
                            <Trash2 size={15} strokeWidth={2.2} style={{ flexShrink: 0 }} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="vaccination-cards-mobile">
            {filtered.slice(0, mobileVisibleCount).map((v) => {
              const status = vaccinationStatusFromDue(v.next_due_date, farmData.settings?.vaccine_due_days ?? 30);
              const daysLeft = v.next_due_date ? daysUntil(v.next_due_date) : null;
              return (
                <article className="vaccination-mobile-card" key={v.id}>
                  <div className="vaccination-mobile-heading">
                    <div><strong>{v.vaccine_name}</strong><span>{animalName(v.animal_id)} · {animalTag(v.animal_id)}</span></div>
                    <span className={`vaccination-status is-${status === 'Overdue' ? 'late' : status === 'Due Soon' ? 'soon' : status === 'Up to Date' ? 'good' : 'unknown'}`}>
                      {status === 'Up to Date' ? 'Ayos' : status === 'Due Soon' ? 'Malapit na' : status === 'Overdue' ? 'Lampas na' : 'Walang petsa'}
                    </span>
                  </div>
                  <div className="vaccination-mobile-details">
                    <span>Naibigay: {formatDate(v.date_given)}</span>
                    <span>Susunod: {formatDate(v.next_due_date)}{daysLeft !== null ? daysLeft < 0 ? ` · ${Math.abs(daysLeft)} araw nang lampas` : daysLeft === 0 ? ' · Takda ngayon' : ` · ${daysLeft} araw pa` : ''}</span>
                    {v.veterinarian && <span>Beterinaryo o kawani: {v.veterinarian}</span>}
                    {v.notes && <span>Tala: {v.notes}</span>}
                  </div>
                  <div className="vaccination-mobile-actions">
                    {(status === 'Overdue' || status === 'Due Soon') && (
                      <Button variant="primary" size="sm" onClick={() => openComplete(v)} leftIcon={<CheckCircle2 size={14} />}>Nabakunahan</Button>
                    )}
                    <Button variant="secondary" size="sm" onClick={() => openEdit(v)} leftIcon={<Pencil size={14} />}>I-edit</Button>
                    <Button variant="danger" size="sm" onClick={() => setConfirmDelete(v)} leftIcon={<Trash2 size={14} />}>Burahin</Button>
                  </div>
                </article>
              );
            })}
            {filtered.length > mobileVisibleCount && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setMobileVisibleCount((c) => c + 15)}
                style={{ width: '100%', justifyContent: 'center', marginTop: 4 }}
              >
                Magpakita pa ({filtered.length - mobileVisibleCount} natitira)
              </Button>
            )}
          </div>
          </>
        )}
      </div>

      {/* ── Add / Edit / Complete Modal ────────────────────────────── */}
      <Modal open={modalOpen} onClose={() => { setModalOpen(false); setCompletingTarget(null); }} size="md">
        <ModalHeader
          title={
            completingTarget
              ? 'Itala na Nabakunahan na'
              : editing
                ? 'I-edit ang Record ng Bakuna'
                : 'Mag-record ng Bakuna'
          }
          onClose={() => { setModalOpen(false); setCompletingTarget(null); }}
        />
        <ModalBody>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <FormField label="Pumili ng Kambing o Tupa" required error={errors.animal_id}>
              <Select
                value={form.animal_id}
                onChange={(e) => setForm({ ...form, animal_id: e.target.value })}
                searchPlaceholder="Maghanap ng pangalan, tag ID, o lahi..."
                options={[
                  { value: '', label: 'Pumili ng kambing o tupa...' },
                  ...activeAnimals.map((a) => ({
                    value: a.id,
                    label: `${a.name} (${a.tag_id}) — ${a.species === 'Goat' ? 'Kambing' : 'Tupa'}${a.breed ? ` • ${a.breed}` : ''}`,
                    searchText: `${a.name || ''} ${a.tag_id} ${a.eartag_number ?? ''} ${a.species} ${a.breed || ''}`,
                  })),
                ]}
              />
            </FormField>

            {vaccineInventory.length === 0 && (
              <div
                style={{
                  background: 'var(--alpafarm-warning-soft, #FEF3C7)',
                  border: '1px solid rgba(251, 146, 60, 0.35)',
                  padding: '10px 14px',
                  borderRadius: 10,
                  fontSize: 13,
                  color: 'var(--alpafarm-warning, #92400E)',
                }}
              >
                ⚠️ Wala pang bakuna sa imbentaryo.{' '}
                <button
                  type="button"
                  onClick={() => { setModalOpen(false); navigate('/inventory'); }}
                  style={{ background: 'none', border: 0, padding: 0, textDecoration: 'underline', fontWeight: 700, color: 'inherit', cursor: 'pointer', font: 'inherit' }}
                >
                  Magdagdag ng bakuna
                </button>{' '}
                upang maitala ang pagbabakuna at mabawasan ang stock.
              </div>
            )}

            {vaccineInventory.length > 0 && !editing && (
              <FormField label={completingTarget ? 'Bakuna mula sa imbentaryo (opsyonal)' : 'Pumili ng bakuna mula sa imbentaryo'} error={errors.inventory_item_id}>
                <Select
                  value={form.inventory_item_id}
                  searchPlaceholder="Maghanap ng bakuna sa imbentaryo..."
                  onChange={(e) => {
                    const selectedId = e.target.value;
                    const item = vaccineInventory.find((i) => i.id === selectedId);
                    setForm({
                      ...form,
                      inventory_item_id: selectedId,
                      vaccine_name: item ? item.name : form.vaccine_name,
                    });
                  }}
                  options={[
                    {
                      value: '',
                      label: completingTarget ? 'Hindi babawas sa imbentaryo / Manu-mano' : 'Pumili ng bakuna...',
                    },
                    ...vaccineInventory.map((i) => ({
                      value: i.id,
                      label: `${i.name} — ${i.quantity} ${i.unit}${Number(i.quantity) <= 0 ? ' (Ubos na)' : ''}${
                        i.expiry_date && form.date_given && i.expiry_date < form.date_given ? ' (Lampas na sa bisa)' : ''
                      }`,
                      searchText: `${i.name} ${i.category} ${i.unit}`,
                      disabled: Number(i.quantity) <= 0 || (!!i.expiry_date && !!form.date_given && i.expiry_date < form.date_given),
                    })),
                  ]}
                />
              </FormField>
            )}

            {(editing || completingTarget || vaccineInventory.length === 0 || !form.inventory_item_id) && (
              <FormField label="Pangalan ng Bakuna" required error={errors.vaccine_name}>
                <ComboBox
                  value={form.vaccine_name}
                  onChange={(v) => setForm({ ...form, vaccine_name: v })}
                  options={GOAT_SHEEP_VACCINES}
                  placeholder="Hal. CD-T, PPR, Hemorrhagic Septicemia..."
                />
              </FormField>
            )}

            {selectedVaccineItem && (
              <div
                style={{
                  background:
                    selectedVaccineItem.expiry_date && form.date_given && selectedVaccineItem.expiry_date < form.date_given
                      ? '#FEE2E2'
                      : Number(selectedVaccineItem.quantity) <= 0
                      ? '#FEE2E2'
                      : '#EAF6ED',
                  border: `1px solid ${
                    Number(selectedVaccineItem.quantity) <= 0 || (selectedVaccineItem.expiry_date && form.date_given && selectedVaccineItem.expiry_date < form.date_given)
                      ? '#FCA5A5'
                      : '#C3E6CB'
                  }`,
                  padding: '10px 14px',
                  borderRadius: 10,
                  fontSize: 13,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span>
                  <strong>Natitirang stock:</strong>{' '}
                  <span
                    style={{
                      color:
                        Number(selectedVaccineItem.quantity) <= 0
                          ? '#EF4444'
                          : Number(selectedVaccineItem.quantity) <= Number(selectedVaccineItem.minimum_stock)
                          ? '#D97706'
                          : '#238B45',
                      fontWeight: 800,
                    }}
                  >
                    {selectedVaccineItem.quantity} {selectedVaccineItem.unit}
                  </span>
                </span>
                {selectedVaccineItem.expiry_date && (
                  <span>
                    <strong>May bisa hanggang:</strong>{' '}
                    <span
                      style={{
                        color: form.date_given && selectedVaccineItem.expiry_date < form.date_given ? '#EF4444' : '#50645A',
                        fontWeight: 700,
                      }}
                    >
                      {formatDate(selectedVaccineItem.expiry_date)}
                    </span>
                  </span>
                )}
              </div>
            )}

            {!editing && selectedVaccineItem && (
              <FormField label={`Bilang ng dosis (${selectedVaccineItem.unit || 'dosis'})`} required error={errors.deduct_quantity}>
                <Input
                  type="number"
                  min="1"
                  step="1"
                  value={form.deduct_quantity}
                  onChange={(e) => setForm({ ...form, deduct_quantity: Math.max(1, parseInt(e.target.value) || 1) })}
                  placeholder="1"
                />
              </FormField>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <FormField label="Petsa ng Bakuna" required error={errors.date_given}>
                <Input
                  type="date"
                  value={form.date_given}
                  onChange={(e) => setForm({ ...form, date_given: e.target.value })}
                />
              </FormField>

              <FormField label="Susunod na bakuna (Booster)" error={errors.next_due_date}>
                <Input
                  type="date"
                  value={form.next_due_date}
                  onChange={(e) => setForm({ ...form, next_due_date: e.target.value })}
                />
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                  <button type="button" className="btn btn-secondary btn-sm" style={{ fontSize: 11, padding: '3px 8px' }} onClick={() => setForm({ ...form, next_due_date: addMonthsToDate(form.date_given, 6) })}>+6 buwan</button>
                  <button type="button" className="btn btn-secondary btn-sm" style={{ fontSize: 11, padding: '3px 8px' }} onClick={() => setForm({ ...form, next_due_date: addMonthsToDate(form.date_given, 12) })}>+1 taon</button>
                  {form.next_due_date && (
                    <button type="button" className="btn btn-ghost btn-sm" style={{ fontSize: 11, padding: '3px 8px' }} onClick={() => setForm({ ...form, next_due_date: '' })}>Walang kasunod</button>
                  )}
                </div>
              </FormField>
            </div>

            <details className="farmer-form-more">
              <summary>Iba pang detalye (opsyonal)</summary>
              <div className="farmer-form-more-content">
                <FormField label="Beterinaryo o nagbakuna">
                  <ComboBox
                    value={form.veterinarian}
                    onChange={(v) => setForm({ ...form, veterinarian: v })}
                    options={COMMON_VETS}
                    placeholder="Pumili o mag-type ng pangalan..."
                  />
                </FormField>

                <FormField label="Tala tungkol sa bakuna">
                  <textarea
                    className="form-textarea"
                    placeholder="Hal. 2 ml na itinurok sa leeg. Walang naging reaksyon."
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    style={{ minHeight: 80 }}
                  />
                </FormField>
              </div>
            </details>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => { setModalOpen(false); setCompletingTarget(null); }}>
            Kanselahin
          </Button>
          <Button variant="primary" onClick={handleSave} loading={saving}>
            {completingTarget ? 'Kumpirmahin na Nabakunahan' : editing ? 'I-save ang mga Pagbabago' : 'I-save ang Record'}
          </Button>
        </ModalFooter>
      </Modal>

      {/* ── Confirm Deletion Dialog ────────────────────────────────── */}
      <ConfirmDialog
        open={!!confirmDelete}
        title="Burahin ang record ng bakuna?"
        message="Mapupunta ang record na ito sa Mga Itinagong Tala (Archive) at maaari pang ibalik o burahin nang tuluyan doon."
        confirmLabel="Burahin"
        cancelLabel="Huwag Muna"
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
