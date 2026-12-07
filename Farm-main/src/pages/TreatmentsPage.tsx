import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { CalendarDays, ClipboardList, Pill, Plus, Search } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ExportMenuButton } from '../components/ui/ExportMenuButton';
import { MedicationTreatmentModal } from '../components/domain/health/MedicationTreatmentModal';
import { useFarmData } from '../lib/useFarmData';
import type { TreatmentPrefillPayload } from '../lib/healthMedicationAdvisor';

type TreatmentRow = {
  id: string;
  date: string;
  animalId: string;
  medicine: string;
  dosage: string;
  frequency: string;
  status: string;
  notes: string;
};

function statusLabel(status: string): string {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'ongoing' || normalized.includes('kasalukuyan')) return 'Kasalukuyan';
  if (normalized === 'scheduled' || normalized.includes('pending')) return 'Nakatakda';
  if (normalized === 'completed' || normalized.includes('tapos')) return 'Tapos na';
  if (normalized === 'discontinued') return 'Itinigil';
  if (normalized.includes('bantayan') || normalized.includes('monitor')) return 'Bantayan';
  return status || 'Naibigay';
}

export function TreatmentsPage() {
  const farmData = useFarmData();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get('q') || '');
  const [mobileVisibleCount, setMobileVisibleCount] = useState(15);
  const [treatmentModalOpen, setTreatmentModalOpen] = useState(false);
  const [preselectedAnimalId, setPreselectedAnimalId] = useState<string | undefined>(() => searchParams.get('animalId') || undefined);
  const [treatmentPrefill, setTreatmentPrefill] = useState<TreatmentPrefillPayload | null>(null);

  useEffect(() => {
    const q = searchParams.get('q');
    if (q !== null) setSearch(q);
  }, [searchParams]);

  useEffect(() => {
    const routeState = (location.state as { prefillTreatment?: TreatmentPrefillPayload } | null) || null;
    if (searchParams.get('action') !== 'add' && !routeState?.prefillTreatment) return;
    const paramAnimalId = searchParams.get('animalId') || routeState?.prefillTreatment?.animalId || undefined;
    if (paramAnimalId) setPreselectedAnimalId(paramAnimalId);
    if (routeState?.prefillTreatment) setTreatmentPrefill(routeState.prefillTreatment);
    setTreatmentModalOpen(true);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('action');
    nextParams.delete('animalId');
    setSearchParams(nextParams, { replace: true, state: null });
  }, [location.state, searchParams, setSearchParams]);

  const rows = useMemo<TreatmentRow[]>(() => {
    const planned = farmData.treatmentRecords.map((record) => ({
      id: `treatment-${record.id}`,
      date: record.start_date,
      animalId: record.animal_id,
      medicine: record.medicine_name,
      dosage: `${record.dosage} ${record.unit}`.trim(),
      frequency: record.frequency,
      status: statusLabel(record.status),
      notes: record.treatment_notes || '',
    }));

    const administered = farmData.inventoryUsage.map((usage) => {
      const itemName = farmData.inventory.find((item) => item.id === usage.inventory_id)?.name;
      const notedMedicine = usage.notes?.match(/Gamot:\s*([^|]+)/i)?.[1]?.trim();
      return {
        id: `usage-${usage.id}`,
        date: usage.usage_date,
        animalId: usage.animal_id || '',
        medicine: itemName || notedMedicine || 'Gamot mula sa imbentaryo',
        dosage: usage.dosage || `${usage.quantity_used} ${usage.unit}`,
        frequency: usage.frequency || '—',
        status: statusLabel(usage.treatment_status || 'Naibigay'),
        notes: usage.notes || usage.reason || '',
      };
    });

    return [...planned, ...administered]
      .filter((row) => {
        if (!search.trim()) return true;
        const animal = farmData.animals.find((item) => item.id === row.animalId);
        const haystack = [row.medicine, row.dosage, row.status, row.notes, animal?.name, animal?.tag_id]
          .filter(Boolean)
          .join(' ')
          .toLocaleLowerCase();
        return haystack.includes(search.trim().toLocaleLowerCase());
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [farmData.animals, farmData.inventory, farmData.inventoryUsage, farmData.treatmentRecords, search]);

  const openModal = () => {
    setPreselectedAnimalId(undefined);
    setTreatmentPrefill(null);
    setTreatmentModalOpen(true);
  };

  return (
    <div className="page-container" style={{ display: 'grid', gap: 12 }}>
      <header className="alerts-header-card" style={{ marginBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ width: 42, height: 42, borderRadius: 12, display: 'grid', placeItems: 'center', color: 'var(--alpafarm-primary, #075B35)', background: 'var(--alpafarm-success-soft, #DCFCE7)', flexShrink: 0 }}>
            <Pill size={21} />
          </span>
          <div>
            <h1 style={{ margin: 0, color: 'var(--alpafarm-text)', fontSize: 20, fontWeight: 800 }}>Treatment Records</h1>
            <p style={{ margin: '2px 0 0', color: 'var(--alpafarm-text-secondary)', fontSize: 12.5 }}>Tingnan at itala ang mga gamutang naibigay sa mga alaga.</p>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <ExportMenuButton
            disabled={rows.length === 0}
            label="I-download"
            getExportData={() => ({
              title: 'Kasaysayan ng Gamutan',
              subtitle: `${rows.length} talaan`,
              fileName: `alpasfarm-treatments-${new Date().toISOString().slice(0, 10)}`,
              headers: ['Petsa', 'Hayop', 'Gamot', 'Dosis', 'Dalas', 'Kalagayan', 'Tala'],
              rows: rows.map((row) => {
                const animal = farmData.animals.find((item) => item.id === row.animalId);
                return [
                  row.date,
                  animal ? `${animal.name} (${animal.tag_id})` : '—',
                  row.medicine,
                  row.dosage,
                  row.frequency,
                  row.status,
                  row.notes || '—',
                ];
              }),
            })}
          />
          <Button variant="primary" onClick={openModal} leftIcon={<Plus size={16} />} style={{ width: 'auto' }}>
            Mag-record ng Gamutan
          </Button>
        </div>
      </header>

      <section
        className="card"
        style={{
          padding: '10px 14px',
          borderRadius: '9999px',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <Search size={17} color="var(--alpafarm-primary)" style={{ flexShrink: 0 }} />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Maghanap ng alaga o gamot..."
          aria-label="Maghanap ng alaga o gamot"
          style={{ flex: 1, minWidth: 0, border: 0, outline: 0, color: 'var(--alpafarm-text)', background: 'transparent', fontSize: 13.5, fontWeight: 500 }}
        />
      </section>

      {farmData.loadError && (
        <div role="alert" className="card" style={{ padding: 16, borderColor: '#ef4444', color: 'var(--text)' }}>
          Hindi makuha ang ilang tala sa gamutan. Subukan muli mamaya.
        </div>
      )}

      <section className="card" style={{ overflow: 'hidden' }}>
        <div style={{ padding: '16px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 9 }}>
          <ClipboardList size={18} color="#238B45" />
          <h2 style={{ margin: 0, fontSize: 16, color: 'var(--text)' }}>Kasaysayan ng Gamutan</h2>
          <span style={{ marginLeft: 'auto', color: 'var(--text-secondary)', fontSize: 13 }}>{rows.length} tala</span>
        </div>

        {farmData.loading ? (
          <div role="status" style={{ padding: 28, color: 'var(--text-secondary)' }}>Kinukuha ang mga naitalang gamutan…</div>
        ) : rows.length === 0 ? (
          <div style={{ padding: 24 }}>
            <EmptyState
              icon={<CalendarDays size={28} />}
              title={search ? 'Walang katugmang tala' : 'Wala pang naitatalang gamutan'}
              description={search ? 'Subukan ang ibang pangalan, eartag, o gamot.' : 'Kapag may gamot na naitala mula sa button sa itaas, lalabas dito ang treatment record.'}
            />
          </div>
        ) : (
          <>
          <div className="table-wrap treatment-table-desktop">
            <table className="data-table">
              <thead>
                <tr><th>Petsa</th><th>Kambing / Tupa</th><th>Gamot</th><th>Dosis</th><th>Dalas</th><th>Status</th><th>Tala</th></tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const animal = farmData.animals.find((item) => item.id === row.animalId);
                  return (
                    <tr key={row.id}>
                      <td>{row.date ? new Date(row.date).toLocaleDateString('fil-PH') : '—'}</td>
                      <td>{animal ? <Link to={`/animals/${animal.id}`} style={{ color: 'var(--color-primary, #238B45)', fontWeight: 700 }}>{animal.name || animal.tag_id} · {animal.tag_id}</Link> : 'Hindi naka-link sa alaga'}</td>
                      <td style={{ fontWeight: 700 }}>{row.medicine}</td>
                      <td>{row.dosage || '—'}</td>
                      <td>{row.frequency || '—'}</td>
                      <td>{row.status}</td>
                      <td style={{ maxWidth: 280, whiteSpace: 'normal' }}>{row.notes || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="treatment-cards-mobile" style={{ gap: 10, padding: '10px 12px' }}>
            {rows.slice(0, mobileVisibleCount).map((row) => {
              const animal = farmData.animals.find((item) => item.id === row.animalId);
              const badgeCls =
                row.status === 'Tapos na' || row.status === 'Naibigay'
                  ? 'badge-healthy'
                  : row.status === 'Kasalukuyan' || row.status === 'Nakatakda'
                  ? 'badge-orange'
                  : 'badge-gray';
              return (
                <article className="treatment-mobile-card" key={row.id} style={{ padding: '12px 14px', display: 'grid', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ display: 'block', fontSize: 14.5, color: 'var(--alpafarm-text)' }}>{row.medicine}</strong>
                      <span style={{ fontSize: 12.5, color: 'var(--alpafarm-text-secondary)', fontWeight: 600 }}>
                        {animal?.name || animal?.tag_id || 'Hindi naka-link sa alaga'}
                      </span>
                    </div>
                    <span className={`badge ${badgeCls}`} style={{ padding: '3px 9px', borderRadius: 9999, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap' }}>
                      {row.status}
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '4px 10px', fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
                    <span><strong>Petsa:</strong> {row.date ? new Date(row.date).toLocaleDateString('fil-PH') : '—'}</span>
                    <span><strong>Dosis:</strong> {row.dosage || '—'}</span>
                    <span style={{ gridColumn: '1 / -1' }}><strong>Dalas:</strong> {row.frequency || '—'}</span>
                    {row.notes && <span style={{ gridColumn: '1 / -1' }}><strong>Tala:</strong> {row.notes}</span>}
                  </div>
                  {animal && (
                    <Link
                      to={`/animals/${animal.id}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '6px 12px',
                        borderRadius: 9999,
                        background: 'var(--alpafarm-success-soft, #DCFCE7)',
                        color: 'var(--alpafarm-primary-strong, #075B35)',
                        fontSize: 12,
                        fontWeight: 700,
                        textDecoration: 'none',
                        width: 'fit-content',
                      }}
                    >
                      Tingnan ang alaga →
                    </Link>
                  )}
                </article>
              );
            })}
            {rows.length > mobileVisibleCount && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setMobileVisibleCount((c) => c + 15)}
                style={{ width: '100%', justifyContent: 'center', marginTop: 4 }}
              >
                Magpakita pa ({rows.length - mobileVisibleCount} natitira)
              </Button>
            )}
          </div>
          </>
        )}
      </section>

      <MedicationTreatmentModal
        open={treatmentModalOpen}
        onClose={() => {
          setTreatmentModalOpen(false);
          setTreatmentPrefill(null);
          setPreselectedAnimalId(undefined);
        }}
        preselectedAnimalId={preselectedAnimalId}
        prefill={treatmentPrefill}
        animals={farmData.animals}
        onSuccess={() => { void farmData.refresh(); }}
      />
    </div>
  );
}
