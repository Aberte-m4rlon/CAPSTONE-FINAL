import { useState, useMemo, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

import { useFarmData } from '../lib/useFarmData';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useToast } from '../components/ui/Toast';
import { Modal, ModalHeader, ModalBody, ModalFooter, ConfirmDialog } from '../components/ui/Modal';
import { Button } from '../components/ui/Button';
import { Input, Select, FormField } from '../components/ui/Input';
import { Card, CardContent } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ExportMenuButton } from '../components/ui/ExportMenuButton';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { ComboBox } from '../components/ComboBox';
import { FilterToolbar, FilterSearch, FilterSelect } from '../components/FilterToolbar';
import { Icons } from '../lib/icons';
import { Plus, Pencil, Eye, Trash2, RotateCcw, QrCode, Download, Printer, SlidersHorizontal, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, MoreVertical } from 'lucide-react';
import { GoatIcon } from '../components/layout/GoatIcon';
import { ageLabel } from '../lib/analytics';
import { compressImageFile } from '../lib/myai';
import { uploadAnimalProfilePhoto, enrollAnimalForRecognition } from '../lib/animalPhoto';
import { getBreedsForSpecies } from '../lib/farmDefaults';
import {
  generateNextAnimalId,
  fetchNextUniqueAnimalId,
  insertAnimalWithUniqueRetry,
  createAnimalWithInitialWeight,
  normalizeEartagNumber,
  generateNextEartagNumber,
  fetchNextUniqueEartagNumber,
} from '../lib/animalId';
import QRCode from 'qrcode';
import type { Animal, Species, Sex } from '../types';
import {
  buildAnimalQrPayload,
  buildLabeledAnimalQrDataUrl,
  formatAnimalEartagLabel,
  getAnimalEartagText,
} from '../lib/animalQr';
import { isAnimalActive, isAnimalDeceased } from '../lib/animalLifecycle';

const parseEartagNumberFromAnimal = (animal: Pick<Animal, 'eartag_number' | 'tag_id'> | null | undefined): number | null => {
  if (!animal) return null;
  return normalizeEartagNumber(animal.eartag_number);
};

const emptyForm = {
  tag_id: '',
  eartag_number: '',
  name: '',
  species: 'Goat' as Species,
  breed: '',
  sex: 'Female' as Sex,
  date_of_birth: '',
  weight_kg: '',
  notes: '',
};

const APP_URL = typeof window !== 'undefined' ? window.location.origin : 'https://alpasfarm.tech';

export function AnimalsPage() {
  const farmData = useFarmData();
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const isSuperAdmin = profile?.role === 'super_admin';

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Animal | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [modalPhoto, setModalPhoto] = useState<string | null>(null);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Animal | null>(null);
  const [qrAnimal, setQrAnimal] = useState<Animal | null>(null);
  const eartagManuallyEditedRef = useRef(false);

  // Filters & Pagination
  const [fSpecies, setFSpecies] = useState('All');
  const [fStatus, setFStatus] = useState<'Active' | 'Sold' | 'Deceased' | 'All'>('Active');
  const [fSex, setFSex] = useState<'All' | 'Female' | 'Male'>('All');
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const soldAnimalIds = useMemo(() => {
    return new Set((farmData.sales || []).map((s) => s.animal_id));
  }, [farmData.sales]);

  const filtered = useMemo(() => {
    const eligible = farmData.animals
      .filter((a) => {
        const isSold = soldAnimalIds.has(a.id) || a.status === 'Sold' || a.is_sold;
        if (fStatus === 'Active') {
          return isAnimalActive({ ...a, is_sold: Boolean(isSold) });
        }
        if (fStatus === 'Sold') {
          return isSold;
        }
        if (fStatus === 'Deceased') {
          return isAnimalDeceased(a) && !isSold;
        }
        return true; // 'All'
      })
      .filter((a) => fSpecies === 'All' || a.species === fSpecies)
      .filter((a) => fSex === 'All' || a.sex === fSex);
    const normalizedSearch = search.trim().toLowerCase();
    const exactNumberMatches = /^[0-9]+$/.test(normalizedSearch)
      ? eligible.filter((animal) => String(animal.eartag_number ?? '') === String(Number(normalizedSearch)))
      : [];
    const matches = exactNumberMatches.length > 0
      ? exactNumberMatches
      : eligible.filter((a) =>
          !normalizedSearch ||
          a.name.toLowerCase().includes(normalizedSearch) ||
          String(a.eartag_number ?? '').toLowerCase().includes(normalizedSearch) ||
          a.tag_id.toLowerCase().includes(normalizedSearch) ||
          (a.breed ?? '').toLowerCase().includes(normalizedSearch)
        );
    return matches.sort((a, b) => Number(String(b.eartag_number ?? '') === String(Number(normalizedSearch))) - Number(String(a.eartag_number ?? '') === String(Number(normalizedSearch))));
  }, [farmData.animals, soldAnimalIds, fStatus, fSpecies, fSex, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const pagedAnimals = filtered.slice(startIdx, startIdx + pageSize);

  const animalsNeedingAttention = new Set(
    farmData.healthAlerts
      .filter((alert) => !alert.is_resolved && alert.severity !== 'info')
      .map((alert) => alert.animal_id),
  );
  const animalsNeedingMedicine = new Set(
    farmData.treatmentRecords
      .filter((record) => record.status === 'Scheduled' || record.status === 'Ongoing')
      .map((record) => record.animal_id),
  );

  const animalStats = useMemo(() => {
    const active = farmData.animals.filter((a) => isAnimalActive({ ...a, is_sold: Boolean(soldAnimalIds.has(a.id) || a.is_sold) }));
    const goats = active.filter((a) => a.species === 'Goat').length;
    const sheep = active.filter((a) => a.species === 'Sheep').length;
    return {
      total: active.length,
      goats,
      sheep,
    };
  }, [farmData.animals, soldAnimalIds]);

  const openAdd = (prefSpecies?: Species | unknown) => {
    const targetSpecies: Species = (typeof prefSpecies === 'string' && (prefSpecies === 'Goat' || prefSpecies === 'Sheep'))
      ? prefSpecies
      : 'Goat';
    const nextId = generateNextAnimalId(targetSpecies, farmData.animals);
    const nextEartagNumber = generateNextEartagNumber(farmData.animals, user?.id);
    eartagManuallyEditedRef.current = false;
    setEditing(null);
    setModalPhoto(null);
    setProcessingPhoto(false);
    setForm({
      ...emptyForm,
      species: targetSpecies,
      tag_id: nextId,
      eartag_number: String(nextEartagNumber),
    });
    setErrors({});
    setModalOpen(true);

    // Verify against database for newest sequential index and lowest unused eartag number
    fetchNextUniqueAnimalId(targetSpecies, user?.id).then((freshId) => {
      setForm((prev) => (prev.species === targetSpecies ? { ...prev, tag_id: freshId } : prev));
    }).catch(() => {});
    fetchNextUniqueEartagNumber(user?.id, farmData.animals).then((freshEartag) => {
      if (!eartagManuallyEditedRef.current) {
        setForm((prev) => ({ ...prev, eartag_number: String(freshEartag) }));
      }
    }).catch(() => {});
  };

  const location = useLocation();
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const q = params.get('q');
    if (q !== null) {
      setSearch(q);
      setPage(1);
    }
    if (params.get('action') === 'add') {
      const qSpecies = params.get('species');
      const targetSpecies: Species = (qSpecies && qSpecies.toLowerCase() === 'sheep') ? 'Sheep' : 'Goat';
      openAdd(targetSpecies);
      navigate(location.pathname, { replace: true });
    }
  }, [location.search]);


  const handleSpeciesChange = (newSpecies: Species) => {
    if (!editing) {
      const nextId = generateNextAnimalId(newSpecies, farmData.animals);
      const nextEartagNumber = generateNextEartagNumber(farmData.animals, user?.id);
      setForm((prev) => ({
        ...prev,
        species: newSpecies,
        tag_id: nextId,
        ...(!eartagManuallyEditedRef.current ? { eartag_number: String(nextEartagNumber) } : {}),
      }));
      fetchNextUniqueAnimalId(newSpecies, user?.id).then((freshId) => {
        setForm((prev) => (prev.species === newSpecies ? { ...prev, tag_id: freshId } : prev));
      }).catch(() => {});
      if (!eartagManuallyEditedRef.current) {
        fetchNextUniqueEartagNumber(user?.id, farmData.animals).then((freshEartag) => {
          if (!eartagManuallyEditedRef.current) {
            setForm((prev) => ({ ...prev, eartag_number: String(freshEartag) }));
          }
        }).catch(() => {});
      }
    } else {
      setForm((prev) => ({ ...prev, species: newSpecies }));
    }
  };

  const openEdit = (a: Animal) => {
    eartagManuallyEditedRef.current = true;
    setEditing(a);
    setModalPhoto(null);
    setProcessingPhoto(false);
    setForm({
      tag_id: a.tag_id,
      eartag_number: parseEartagNumberFromAnimal(a) !== null ? String(parseEartagNumberFromAnimal(a)) : '',
      name: a.name,
      species: a.species,
      breed: a.breed ?? '',
      sex: a.sex,
      date_of_birth: a.date_of_birth ?? '',
      weight_kg: a.weight_kg ? String(a.weight_kg) : '',
      notes: a.notes ?? '',
    });
    setErrors({});
    setModalOpen(true);
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.tag_id.trim()) e.tag_id = 'Hindi mabuo ang tag ng hayop. Subukang muli.';
    const normalizedEartagNumber = normalizeEartagNumber(form.eartag_number);
    if (normalizedEartagNumber === null) {
      e.eartag_number = 'Kailangan ang numero ng eartag. Hal. 1, 9, 10, 25.';
    } else {
      const duplicate = farmData.animals.some((animal) => {
        if (animal.id === editing?.id || animal.user_id !== (editing?.user_id ?? user?.id)) {
          return false;
        }
        const animalEartagNumber = parseEartagNumberFromAnimal(animal);
        return !animal.archived && animalEartagNumber !== null && animalEartagNumber === normalizedEartagNumber;
      });
      if (duplicate) {
        e.eartag_number = 'Mayroon nang hayop sa iyong bukid na may parehong numero ng eartag.';
      }
    }
    if (!form.name.trim()) e.name = form.species === 'Sheep' ? 'Kailangan ang pangalan ng tupa.' : 'Kailangan ang pangalan ng kambing.';
    if (!form.species) e.species = 'Kailangan piliin ang species.';
    if (!form.sex) e.sex = 'Kailangan piliin ang kasarian.';
    const todayIso = new Date().toISOString().split('T')[0];
    if (!form.date_of_birth) {
      e.date_of_birth = 'Kailangan ilagay ang petsa ng kapanganakan (birthday) ng hayop.';
    } else if (form.date_of_birth > todayIso) {
      e.date_of_birth = 'Hindi maaaring nasa hinaharap ang petsa ng kapanganakan.';
    }
    const trimmedWeight = form.weight_kg !== '' && form.weight_kg !== null && form.weight_kg !== undefined ? String(form.weight_kg).trim() : '';
    if (trimmedWeight !== '') {
      const w = Number(trimmedWeight);
      if (isNaN(w) || w < 0) {
        e.weight_kg = 'Dapat wastong numero ang timbang (hal. 35.5).';
      }
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async () => {
    if (!validate() || !user) return;
    setSaving(true);

    const parsedWeight =
      form.weight_kg !== '' && form.weight_kg !== null && form.weight_kg !== undefined && Number(form.weight_kg) > 0
        ? Number(form.weight_kg)
        : null;
    const eartagNumber = normalizeEartagNumber(form.eartag_number);

    const payload = {
      tag_id: form.tag_id.trim(),
      eartag_number: eartagNumber,
      name: form.name.trim(),
      species: form.species,
      breed: form.breed.trim() || null,
      sex: form.sex,
      date_of_birth: form.date_of_birth || null,
      weight_kg: parsedWeight,
      notes: form.notes.trim() || null,
    };

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token || '';
      let savedAnimalId: string | null = editing?.id ?? null;

      if (editing) {
        let uploadedPhotoUrl: string | undefined;
        if (modalPhoto && accessToken) {
          const uploaded = await uploadAnimalProfilePhoto(editing.id, accessToken, modalPhoto);
          uploadedPhotoUrl = uploaded.publicUrl;
        }
        let query = supabase.from('animals').update({
          ...payload,
          ...(uploadedPhotoUrl ? { photo_url: uploadedPhotoUrl } : {}),
        }).eq('id', editing.id);
        if (!isSuperAdmin) {
          query = query.eq('user_id', user.id);
        }
        const { error } = await query;
        if (error) throw error;
        toast('Matagumpay na na-save ang record.', 'success');
      } else {
        const initialWeight = parsedWeight;
        const result = await createAnimalWithInitialWeight(
          {
            ...payload,
            user_id: user.id,
          },
          initialWeight,
          {
            autoAssignEartag: !eartagManuallyEditedRef.current,
            onAutoIncrement: (newId) => {
              setForm((prev) => ({ ...prev, tag_id: newId }));
            },
            onAutoIncrementEartag: (newEartag) => {
              setForm((prev) => ({ ...prev, eartag_number: String(newEartag) }));
            },
          }
        );

        if (result.error) throw result.error;
        savedAnimalId = result.animal?.id ?? null;

        if (savedAnimalId && modalPhoto && accessToken) {
          try {
            const uploaded = await uploadAnimalProfilePhoto(savedAnimalId, accessToken, modalPhoto);
            await supabase.from('animals').update({ photo_url: uploaded.publicUrl }).eq('id', savedAnimalId);
          } catch (photoErr) {
            console.warn('[AnimalsPage] Animal created, photo upload deferred:', photoErr);
            toast('Naidagdag ang alaga, ngunit hindi na-upload ang larawan. Subukang i-upload sa profile.', 'warning');
          }
        }

        const animalTerm = form.species === 'Sheep' ? 'tupa' : 'kambing';
        const resolvedTagLabel = result.finalEartagNumber ? `${result.finalTagId}, Eartag #${result.finalEartagNumber}` : result.finalTagId;
        if (result.initialWeightRecorded) {
          if (result.hadConflict) {
            toast(`Naidagdag ang ${animalTerm} (${resolvedTagLabel}) at na-record ang unang timbang.`, 'success');
          } else {
            toast(`Naidagdag na ang ${animalTerm} (Eartag #${result.finalEartagNumber ?? eartagNumber}) at na-record ang unang timbang.`, 'success');
          }
        } else {
          if (result.hadConflict) {
            toast(`Naidagdag na ang ${animalTerm} (${resolvedTagLabel}).`, 'success');
          } else {
            toast(`Naidagdag na ang ${animalTerm} (Eartag #${result.finalEartagNumber ?? eartagNumber}).`, 'success');
          }
        }
      }

      if (savedAnimalId && modalPhoto && accessToken) {
        void enrollAnimalForRecognition(savedAnimalId, accessToken, {
          imageDataUrl: modalPhoto,
          source: 'profile_photo',
        });
      }

      setModalOpen(false);
      setModalPhoto(null);
      farmData.refresh();
    } catch (error) {
      const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
      if (/eartag_number|idx_animals_user_eartag_number_unique_active/i.test(message)) {
        setErrors((current) => ({ ...current, eartag_number: 'May aktibong hayop na sa bukid mo na gumagamit ng numerong ito.' }));
        toast('Hindi na-save: ginagamit na ng ibang aktibong hayop ang eartag number na ito.', 'danger');
      } else {
        toast('Hindi na-save ang alaga. Pakisuri ang impormasyon at subukan muli.', 'danger');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async (a: Animal) => {
    if (!user) return;
    if (!a.archived) {
      setConfirmDelete(a);
      return;
    }
    try {
      const archived = !a.archived;
      let query = supabase.from('animals').update({
        archived,
        archived_at: archived ? new Date().toISOString() : null,
        archived_by: archived ? user.id : null,
        archive_reason: null,
      }).eq('id', a.id);
      if (!isSuperAdmin) {
        query = query.eq('user_id', user.id);
      }
      const { error } = await query;
      if (error) throw error;
      toast(a.archived ? 'Naibalik ang alaga sa aktibo.' : 'Nai-archive ang alaga.', 'success');
      farmData.refresh();
    } catch {
      toast('Hindi mai-update ang impormasyon. Pakisubukan muli.', 'danger');
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete || !user) return;
    try {
      let query = supabase.from('animals').update({
        archived: true,
        archived_at: new Date().toISOString(),
        archived_by: user.id,
      }).eq('id', confirmDelete.id);
      if (!isSuperAdmin) {
        query = query.eq('user_id', user.id);
      }
      const { error } = await query;
      if (error) throw error;
      toast('In-archive ang alaga. Maaari itong ibalik mula sa Archived Records.', 'success');
      setConfirmDelete(null);
      farmData.refresh();
    } catch {
      toast('Hindi mai-archive ang alaga. Pakisubukan muli.', 'danger');
    }
  };

  const generateQR = async (a: Animal) => {
    setQrAnimal(a);
  };

  const downloadQR = async () => {
    if (!qrAnimal) return;
    try {
      const dataUrl = await buildLabeledAnimalQrDataUrl(qrAnimal);
      const eartagNum = getAnimalEartagText(qrAnimal);
      const eartagSlug = eartagNum !== '—' ? `eartag-${eartagNum}-` : '';
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `qr-${eartagSlug}${qrAnimal.tag_id}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast('Na-download ang QR code kasama ang eartag number.', 'success');
    } catch {
      toast('Hindi magawa ang QR code. Pakisubukan muli.', 'danger');
    }
  };

  const printQR = () => {
    if (!qrAnimal) return;
    const url = buildAnimalQrPayload(qrAnimal);
    const eartagLabel = formatAnimalEartagLabel(qrAnimal);
    const escapeHtml = (value: string) =>
      value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch));
    const win = window.open('', '_blank');
    if (!win) return;
    QRCode.toDataURL(url, { width: 300, margin: 2 }).then((dataUrl) => {
      win.document.write(`<!DOCTYPE html><html><head>
        <title>QR Code - ${escapeHtml(eartagLabel)} · ${escapeHtml(qrAnimal.name)}</title>
        <style>
          body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; background: #fff; }
          .qr-card { width: 320px; border: 2px solid #238B45; border-radius: 18px; padding: 24px 20px; text-align: center; }
          .brand { font-size: 18px; font-weight: 900; color: #238B45; letter-spacing: 0.5px; margin-bottom: 10px; }
          .eartag-pill { display: inline-block; background: #238B45; color: #fff; font-size: 15px; font-weight: 900; padding: 5px 14px; border-radius: 999px; margin: 10px 4px 6px; }
          .tag-pill { display: inline-block; background: #111827; color: #fff; font-size: 13px; font-weight: 800; padding: 5px 12px; border-radius: 999px; margin: 10px 4px 6px; }
          h2 { margin: 6px 0 4px; font-size: 20px; color: #111827; }
          p { margin: 8px 0 0; font-size: 11px; color: #6B7280; line-height: 1.4; }
          @media print { body { padding: 0; } .qr-card { border-color: #000; } }
        </style>
      </head><body>
        <div class="qr-card">
          <div class="brand">AlpasFarm</div>
          <img src="${dataUrl}" style="width:220px;height:220px;display:block;margin:0 auto;" />
          <div>
            <span class="eartag-pill">${escapeHtml(eartagLabel)}</span>
            <span class="tag-pill">${escapeHtml(qrAnimal.tag_id)}</span>
          </div>
          <h2>${escapeHtml(qrAnimal.name)}</h2>
          <p>I-scan gamit ang Google Lens o camera app para buksan ang public profile ng hayop nang walang login.</p>
        </div>
      </body></html>`);
      win.document.close();
      setTimeout(() => {
        win.print();
      }, 250);
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, paddingBottom: 24 }}>
      {/* Scenic Hero Banner */}
      <section className="animals-hero-banner">
        <div className="animals-hero-copy">
          <h1>Kambing at Tupa</h1>
          <p>
            {filtered.length} {filtered.length === 1 ? 'kambing o tupa' : 'kambing at tupa'} {fStatus === 'Sold' ? 'na naibenta' : fStatus === 'Deceased' ? 'na namatay' : fStatus === 'All' ? 'kabuuang rekord' : 'sa bukid'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <ExportMenuButton
            disabled={filtered.length === 0}
            label="I-download"
            getExportData={() => ({
              title: 'Listahan ng Kambing at Tupa',
              subtitle: `${filtered.length} alaga`,
              fileName: `alpasfarm-hayop-${new Date().toISOString().slice(0, 10)}`,
              headers: ['Animal ID', 'Eartag', 'Pangalan', 'Uri', 'Lahi', 'Kasarian', 'Timbang (kg)', 'Katayuan'],
              rows: filtered.map((a) => [
                a.tag_id,
                a.eartag_number ?? '—',
                a.name,
                a.species === 'Sheep' ? 'Tupa' : 'Kambing',
                a.breed || '—',
                a.sex === 'Male' ? 'Lalaki' : 'Babae',
                a.weight_kg ?? '—',
                a.status,
              ]),
            })}
          />
          <Button variant="primary" onClick={openAdd} leftIcon={<Plus size={16} />}>
            Magdagdag ng Kambing o Tupa
          </Button>
        </div>
      </section>

      {/* 3-Column Summary Cards: KABUUAN | KAMBING | TUPA */}
      <div className="animals-kpi-3">
        <button
          type="button"
          onClick={() => { setFSpecies('All'); setPage(1); }}
          className={`animals-kpi-card ${fSpecies === 'All' ? 'is-selected' : ''}`}
        >
          <span className="animals-kpi-icon">
            <GoatIcon size={24} color="currentColor" strokeWidth={2.1} />
          </span>
          <div>
            <div className="animals-kpi-label">KABUUAN</div>
            <div className="animals-kpi-value">{animalStats.total}</div>
            <div className="animals-kpi-desc">Kabuuang kambing at tupa</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => { setFSpecies(fSpecies === 'Goat' ? 'All' : 'Goat'); setPage(1); }}
          className={`animals-kpi-card ${fSpecies === 'Goat' ? 'is-selected' : ''}`}
        >
          <span className="animals-kpi-icon">
            <GoatIcon size={24} color="currentColor" strokeWidth={2.1} />
          </span>
          <div>
            <div className="animals-kpi-label">KAMBING</div>
            <div className="animals-kpi-value">{animalStats.goats}</div>
            <div className="animals-kpi-desc">Mga Kambing</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => { setFSpecies(fSpecies === 'Sheep' ? 'All' : 'Sheep'); setPage(1); }}
          className={`animals-kpi-card ${fSpecies === 'Sheep' ? 'is-selected' : ''}`}
        >
          <span className="animals-kpi-icon">
            <GoatIcon size={24} color="currentColor" strokeWidth={2.1} />
          </span>
          <div>
            <div className="animals-kpi-label">TUPA</div>
            <div className="animals-kpi-value">{animalStats.sheep}</div>
            <div className="animals-kpi-desc">Mga Tupa</div>
          </div>
        </button>
      </div>

      {/* Filter Toolbar */}
      <FilterToolbar>
        <FilterSearch value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Maghanap ng pangalan, eartag, o lahi..." />
        <FilterSelect
          value={fSpecies}
          onChange={(v) => { setFSpecies(v); setPage(1); }}
          options={[
            { value: 'All', label: 'Lahat ng Uri' },
            { value: 'Goat', label: 'Kambing' },
            { value: 'Sheep', label: 'Tupa' },
          ]}
          ariaLabel="Uri ng hayop"
        />
        <FilterSelect
          value={fStatus}
          onChange={(val) => { setFStatus(val as 'Active' | 'Sold' | 'Deceased' | 'All'); setPage(1); }}
          options={[
            { value: 'Active', label: 'Nasa bukid' },
            { value: 'Sold', label: 'Nabenta' },
            { value: 'Deceased', label: 'Namatay' },
            { value: 'All', label: 'Lahat' },
          ]}
          ariaLabel="Kalagayan ng hayop"
        />
        <Button
          variant={moreFiltersOpen ? 'primary' : 'outline'}
          size="sm"
          onClick={() => setMoreFiltersOpen((o) => !o)}
          leftIcon={<SlidersHorizontal size={14} />}
        >
          Mas maraming filter
        </Button>
      </FilterToolbar>

      {moreFiltersOpen && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12, padding: '8px 12px', borderRadius: 12, background: 'var(--alpafarm-surface)', border: '1px solid var(--alpafarm-border)' }}>
          {(['All', 'Female', 'Male'] as const).map((sexVal) => (
            <button
              key={sexVal}
              type="button"
              className={`animals-page-btn ${fSex === sexVal ? 'is-active' : ''}`}
              onClick={() => { setFSex(sexVal); setPage(1); }}
              style={{ padding: '0 12px' }}
            >
              {sexVal === 'All' ? 'Lahat ng Kasarian' : sexVal === 'Female' ? 'Babae / Inahin' : 'Lalaki / Barako'}
            </button>
          ))}
        </div>
      )}

      {/* Table Card */}
      <Card variant="default" padding="none">
        <CardContent>
          {farmData.loading && farmData.animals.length === 0 ? (
            <div style={{ padding: 36 }}>
              <LoadingSpinner text="Kinakarga ang mga alaga..." />
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: 32 }}>
              <EmptyState
                icon={<Icons.PawPrint size={36} />}
                title={fStatus === 'Sold' ? 'Walang naitalang nabentang kambing o tupa' : fStatus === 'Deceased' ? 'Walang naitalang namatay na hayop' : 'Walang kambing o tupa na nakatala.'}
                description={fStatus === 'Sold' ? 'Dito lalabas ang mga kambing at tupa na naibenta na.' : fStatus === 'Deceased' ? 'Dito lalabas ang mga namatay na hayop.' : 'Pindutin ang "Magdagdag ng Kambing o Tupa" sa itaas upang simulan ang pagsubaybay sa bukid.'}
              />
            </div>
          ) : (
            <>
            <div className="table-wrap animal-list-desktop">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Alaga</th>
                    <th>Uri at detalye</th>
                    <th>Edad / timbang</th>
                    <th>Paalala</th>
                    <th style={{ textAlign: 'right' }}>Aksyon</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedAnimals.map((a) => (
                    <tr
                      key={a.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => navigate(`/animals/${a.id}`)}
                    >
                      <td
                        style={{
                          fontWeight: 700,
                          color: 'var(--alpafarm-text)',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          {a.photo_url ? (
                            <img
                              src={a.photo_url}
                              alt={a.name || 'Alaga'}
                              style={{ width: 38, height: 38, borderRadius: 10, objectFit: 'cover', border: '1px solid var(--alpafarm-border)', flexShrink: 0 }}
                            />
                          ) : (
                            <span style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--alpafarm-success-soft, #DCFCE7)', color: 'var(--alpafarm-primary-strong, #075B35)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                              <GoatIcon size={20} color="currentColor" />
                            </span>
                          )}
                          <span>{a.name || 'Walang pangalan'}</span>
                          {(soldAnimalIds.has(a.id) || a.status === 'Sold' || a.is_sold) && (
                            <span className="badge-green" style={{ padding: '2px 8px', borderRadius: 9999, fontSize: 11, fontWeight: 700 }}>
                              Nabenta
                            </span>
                          )}
                          {isAnimalDeceased(a) && !(soldAnimalIds.has(a.id) || a.status === 'Sold' || a.is_sold) && (
                            <span className="badge-red" style={{ padding: '2px 8px', borderRadius: 9999, fontSize: 11, fontWeight: 700 }}>
                              NAMATAY NA
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ color: 'var(--alpafarm-text-secondary)' }}>
                        <span style={{ display: 'inline-block', padding: '1px 8px', borderRadius: 9999, background: 'var(--alpafarm-success-soft, #DCFCE7)', color: 'var(--alpafarm-primary-strong, #075B35)', fontSize: 11.5, fontWeight: 700 }}>
                          {a.species === 'Goat' ? 'Kambing' : 'Tupa'}
                        </span>
                        <div style={{ fontSize: 12, marginTop: 3 }}>{[a.breed, a.sex === 'Female' ? 'Babae' : 'Lalaki'].filter(Boolean).join(' · ')}</div>
                        <span style={{ display: 'inline-block', marginTop: 3, padding: '1px 8px', borderRadius: 9999, background: 'var(--alpafarm-success-soft, #ECFDF5)', color: 'var(--alpafarm-primary-strong, #075B35)', border: '1px solid var(--alpafarm-border-strong, #C5E0CC)', fontSize: 11.5, fontWeight: 750 }}>
                          Eartag {a.eartag_number ?? '—'}
                        </span>
                      </td>
                      <td style={{ color: 'var(--alpafarm-text-secondary)' }}>
                        <div>{a.date_of_birth ? ageLabel(a.date_of_birth) : 'Edad hindi nakatala'}</div>
                        <div style={{ fontSize: 12, marginTop: 2 }}>{a.weight_kg ? `${a.weight_kg} kg` : 'Walang timbang'}</div>
                      </td>
                      <td>
                        {animalsNeedingAttention.has(a.id) || animalsNeedingMedicine.has(a.id) ? (
                          <span className="animal-attention-badge">{animalsNeedingAttention.has(a.id) ? 'Suriin' : 'May iskedyul'}</span>
                        ) : (
                          <span style={{ display: 'inline-block', padding: '2px 10px', borderRadius: 9999, background: 'var(--alpafarm-success-soft, #DCFCE7)', color: 'var(--alpafarm-primary-strong, #075B35)', fontSize: 11.5, fontWeight: 650 }}>Wala</span>
                        )}
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Tingnan ang detalye"
                            onClick={() => navigate(`/animals/${a.id}`)}
                          >
                            <Eye size={16} />
                          </Button>
                          <details className="animal-actions-menu">
                            <summary aria-label="Iba pang aksyon" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <MoreVertical size={15} />
                            </summary>
                            <div className="animal-actions-menu-items">
                              {!(soldAnimalIds.has(a.id) || a.status === 'Sold' || a.is_sold || isAnimalDeceased(a)) && (
                                <button onClick={() => openEdit(a)}><Pencil size={15} /> I-edit</button>
                              )}
                              <button onClick={() => generateQR(a)}><QrCode size={15} /> QR code</button>
                              {!(soldAnimalIds.has(a.id) || a.status === 'Sold' || a.is_sold) && (
                                <button onClick={() => handleArchive(a)}>{a.archived ? <RotateCcw size={15} /> : <Trash2 size={15} />} {a.archived ? 'Ibalik' : 'Burahin'}</button>
                              )}
                            </div>
                          </details>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="animal-cards-mobile" aria-label="Listahan ng kambing at tupa">
              {pagedAnimals.map((a) => {
                const isSold = soldAnimalIds.has(a.id) || a.status === 'Sold' || a.is_sold;
                const isDeceased = isAnimalDeceased(a) && !isSold;
                return (
                  <article className="animal-mobile-card" key={a.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }} onClick={() => navigate(`/animals/${a.id}`)}>
                      {a.photo_url ? (
                        <img src={a.photo_url} alt={a.name || 'Alaga'} style={{ width: 46, height: 46, borderRadius: 12, objectFit: 'cover', border: '1px solid var(--alpafarm-border)', flexShrink: 0 }} />
                      ) : (
                        <span style={{ width: 46, height: 46, borderRadius: 12, background: 'var(--alpafarm-success-soft, #DCFCE7)', color: 'var(--alpafarm-primary-strong, #075B35)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <GoatIcon size={24} color="currentColor" />
                        </span>
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 750, fontSize: 14, color: 'var(--alpafarm-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {a.name || 'Walang pangalan'}
                          {isSold && <span className="badge-green" style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 9999, fontSize: 10 }}>Nabenta</span>}
                          {isDeceased && <span className="badge-red" style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 9999, fontSize: 10 }}>NAMATAY NA</span>}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary)', marginTop: 1 }}>
                          {[a.species === 'Goat' ? 'Kambing' : 'Tupa', a.breed, a.sex === 'Female' ? 'Babae' : 'Lalaki'].filter(Boolean).join(' · ')}
                        </div>
                        <span style={{ display: 'inline-block', marginTop: 3, padding: '1px 8px', borderRadius: 9999, background: 'var(--alpafarm-success-soft, #DCFCE7)', color: 'var(--alpafarm-primary-strong, #075B35)', fontSize: 11, fontWeight: 700 }}>
                          Eartag {a.eartag_number ?? '—'}
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                      <Button variant="ghost" size="sm" onClick={() => navigate(`/animals/${a.id}`)} aria-label="Tingnan ang detalye">
                        <Eye size={17} color="var(--alpafarm-primary-strong, #075B35)" />
                      </Button>
                      <details className="animal-actions-menu">
                        <summary aria-label="Iba pang aksyon"><MoreVertical size={16} /></summary>
                        <div className="animal-actions-menu-items">
                          {!isSold && !isDeceased && <button onClick={() => openEdit(a)}><Pencil size={15} /> I-edit</button>}
                          <button onClick={() => generateQR(a)}><QrCode size={15} /> QR code</button>
                          {!isSold && <button onClick={() => handleArchive(a)}>{a.archived ? <RotateCcw size={15} /> : <Trash2 size={15} />} {a.archived ? 'Ibalik' : 'Burahin'}</button>}
                        </div>
                      </details>
                    </div>
                  </article>
                );
              })}
            </div>
            <div className="animals-pagination">
              <span>
                Ipinapakita {filtered.length === 0 ? 0 : startIdx + 1}–{Math.min(startIdx + pageSize, filtered.length)} ng {filtered.length} rekord
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span>Bawat pahina:</span>
                  <select
                    className="form-select"
                    value={pageSize}
                    onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                    style={{
                      width: 'auto',
                      minWidth: 74,
                      padding: '4px 30px 4px 10px',
                      borderRadius: 10,
                      border: '1px solid var(--input-border)',
                      backgroundColor: 'var(--input-bg)',
                      color: 'var(--alpafarm-text)',
                    }}
                  >
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </label>
                <div className="animals-page-btns">
                  <button type="button" className="animals-page-btn" disabled={safePage <= 1} onClick={() => setPage(1)} aria-label="Unang pahina">
                    <ChevronsLeft size={14} />
                  </button>
                  <button type="button" className="animals-page-btn" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label="Nakaraang pahina">
                    <ChevronLeft size={14} />
                  </button>
                  <button type="button" className="animals-page-btn is-active" aria-current="page">
                    {safePage}
                  </button>
                  <button type="button" className="animals-page-btn" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} aria-label="Susunod na pahina">
                    <ChevronRight size={14} />
                  </button>
                  <button type="button" className="animals-page-btn" disabled={safePage >= totalPages} onClick={() => setPage(totalPages)} aria-label="Huling pahina">
                    <ChevronsRight size={14} />
                  </button>
                </div>
              </div>
            </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Add / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        size="md"
        role="dialog"
      >
        <ModalHeader
          title={editing ? (form.species === 'Sheep' ? 'I-edit ang Tupa' : 'I-edit ang Kambing') : 'Magdagdag ng Kambing o Tupa'}
          onClose={() => setModalOpen(false)}
        />
        <ModalBody>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <FormField
              label="Larawan ng Hayop (Opsyonal)"
              helperText="JPG, PNG, o WebP hanggang 10 MB. Gagamitin ito para awtomatikong makilala ng AI Health Scanner."
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                {(modalPhoto || editing?.photo_url) ? (
                  <img
                    src={modalPhoto || editing?.photo_url || ''}
                    alt="Preview ng larawan ng hayop"
                    style={{ width: 64, height: 64, borderRadius: 14, objectFit: 'cover', border: '1px solid var(--border-light)' }}
                  />
                ) : (
                  <span style={{ width: 64, height: 64, borderRadius: 14, background: 'var(--alpafarm-success-soft, #E7F7E9)', color: 'var(--alpafarm-primary-strong, #1B7A3B)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                    <GoatIcon size={30} color="currentColor" />
                  </span>
                )}
                <div style={{ flex: 1, minWidth: 180, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={saving || processingPhoto}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
                        toast('Pumili ng JPG, PNG, o WebP na larawan.', 'error');
                        return;
                      }
                      if (file.size > 10 * 1024 * 1024) {
                        toast('Hanggang 10 MB lamang ang maaaring larawan.', 'error');
                        return;
                      }
                      try {
                        setProcessingPhoto(true);
                        const compressed = await compressImageFile(file, 1200, 0.85);
                        setModalPhoto(compressed);
                      } catch (err) {
                        toast(err instanceof Error ? err.message : 'Hindi mabuksan ang larawan.', 'error');
                      } finally {
                        setProcessingPhoto(false);
                      }
                    }}
                    style={{ width: '100%', fontSize: 13 }}
                  />
                  {modalPhoto && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setModalPhoto(null)}
                      style={{ alignSelf: 'flex-start', padding: '2px 8px', fontSize: 12 }}
                    >
                      Alisin ang napiling larawan
                    </button>
                  )}
                </div>
              </div>
            </FormField>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <FormField label="Numero ng Eartag (Auto)" required error={errors.eartag_number} helperText="Awtomatikong pinipili ang bakanteng numero na wala pa sa hayop.">
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <Input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={form.eartag_number}
                    onChange={(e) => {
                      eartagManuallyEditedRef.current = true;
                      setForm({ ...form, eartag_number: e.target.value });
                    }}
                    placeholder="Hal. 1"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      eartagManuallyEditedRef.current = false;
                      const nextLocal = generateNextEartagNumber(
                        editing ? farmData.animals.filter((row) => row.id !== editing.id) : farmData.animals,
                        user?.id,
                      );
                      setForm((prev) => ({ ...prev, eartag_number: String(nextLocal) }));
                      setErrors((prev) => {
                        const { eartag_number: _, ...rest } = prev;
                        return rest;
                      });
                      void fetchNextUniqueEartagNumber(
                        user?.id,
                        editing ? farmData.animals.filter((row) => row.id !== editing.id) : farmData.animals,
                      ).then((freshNum) => {
                        if (!eartagManuallyEditedRef.current) {
                          setForm((prev) => ({ ...prev, eartag_number: String(freshNum) }));
                        }
                      });
                    }}
                    style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                  >
                    Auto
                  </Button>
                </div>
              </FormField>
              <FormField label="Pangalan" required error={errors.name}>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="hal. Bella, Thor, Luna"
                />
              </FormField>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
              <FormField label="Uri (Kambing o Tupa)" required>
                <Select
                  value={form.species}
                  onChange={(e) => handleSpeciesChange(e.target.value as Species)}
                  options={[
                    { value: 'Goat', label: 'Goat / Kambing' },
                    { value: 'Sheep', label: 'Sheep / Tupa' },
                  ]}
                />
              </FormField>
              <FormField label="Kasarian (Sex)" required>
                <Select
                  value={form.sex}
                  onChange={(e) => setForm({ ...form, sex: e.target.value as Sex })}
                  options={[
                    { value: 'Female', label: 'Female / Babae' },
                    { value: 'Male', label: 'Male / Lalaki' },
                  ]}
                />
              </FormField>
            </div>

            <FormField label="Petsa ng kapanganakan (Birthday)" required error={errors.date_of_birth}>
              <Input
                type="date"
                required
                max={new Date().toISOString().split('T')[0]}
                value={form.date_of_birth}
                onChange={(e) => setForm({ ...form, date_of_birth: e.target.value })}
              />
            </FormField>

            <details className="farmer-form-more">
              <summary>Iba pang detalye (opsyonal)</summary>
              <div className="farmer-form-more-content">
                <FormField label="Lahi (Breed · Opsyonal)" helperText="Maaaring laktawan kung hindi pa alam ang lahi.">
                  <ComboBox
                    value={form.breed}
                    onChange={(v) => setForm({ ...form, breed: v })}
                    options={getBreedsForSpecies(form.species)}
                    placeholder="Opsyonal — pumili o mag-type ng lahi..."
                  />
                </FormField>
                <FormField label="Timbang (kg)" helperText="Maaaring laktawan kung hindi pa natitimbang." error={errors.weight_kg}>
                  <Input type="number" step="0.1" min="0" value={form.weight_kg} onChange={(e) => setForm({ ...form, weight_kg: e.target.value })} placeholder="Hal. 35.5" />
                </FormField>
                <FormField label="Tala">
                  <textarea className="form-textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Iba pang impormasyong nais itala..." style={{ minHeight: 80 }} />
                </FormField>
              </div>
            </details>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setModalOpen(false)}>
            Kanselahin
          </Button>
          <Button variant="primary" onClick={handleSave} loading={saving}>
            {editing ? 'I-save ang Pagbabago' : form.species === 'Sheep' ? 'I-save ang Tupa' : 'I-save ang Kambing'}
          </Button>
        </ModalFooter>
      </Modal>

      {/* QR Modal */}
      <Modal open={!!qrAnimal} onClose={() => setQrAnimal(null)} size="sm">
        <ModalHeader title={`QR Code — ${qrAnimal?.name ?? ''}`} onClose={() => setQrAnimal(null)} />
        <ModalBody>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: 8 }}>
            <QRCodeCanvas value={qrAnimal ? buildAnimalQrPayload(qrAnimal) : ''} size={240} />
            <div style={{ textAlign: 'center' }}>
              {qrAnimal && (
                <div style={{ marginBottom: 6 }}>
                  <span
                    style={{
                      display: 'inline-block',
                      background: '#238B45',
                      color: '#ffffff',
                      fontSize: '12px',
                      fontWeight: 800,
                      padding: '3px 12px',
                      borderRadius: '999px',
                      letterSpacing: '0.4px',
                    }}
                  >
                    {formatAnimalEartagLabel(qrAnimal)}
                  </span>
                </div>
              )}
              <div style={{ fontWeight: 800, fontSize: '17px', color: 'var(--color-text-primary, #0F172A)' }}>
                {qrAnimal?.name}
              </div>
              <div style={{ color: 'var(--color-primary, #238B45)', fontSize: '13px', fontWeight: 600, marginBottom: 4 }}>
                {qrAnimal?.tag_id}
              </div>
              <p style={{ color: 'var(--color-text-muted, #64748B)', fontSize: '12px', marginTop: 6, margin: 0 }}>
                I-scan gamit ang Google Lens o camera app para makita ang public profile nang walang login.
              </p>
            </div>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setQrAnimal(null)}>
            Isara
          </Button>
          <Button variant="secondary" onClick={downloadQR} leftIcon={<Download size={15} />}>
            I-download
          </Button>
          <Button variant="primary" onClick={printQR} leftIcon={<Printer size={15} />}>
            I-print
          </Button>
        </ModalFooter>
      </Modal>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={!!confirmDelete}
        title="Burahin ang alaga?"
        message={`Mapupunta si ${confirmDelete?.name} (${confirmDelete?.tag_id}) sa Mga Itinagong Tala (Archive) at maaari pang ibalik o burahin nang tuluyan doon.`}
        confirmLabel="Burahin"
        cancelLabel="Huwag Muna"
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}

function QRCodeCanvas({ value, size }: { value: string; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current && value) {
      QRCode.toCanvas(ref.current, value, { width: size, margin: 2 });
    }
  }, [value, size]);
  return <canvas ref={ref} style={{ borderRadius: 'var(--radius-md, 14px)' }} />;
}
