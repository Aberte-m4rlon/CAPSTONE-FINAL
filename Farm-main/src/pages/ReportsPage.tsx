import { useState, useMemo, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import {
  BarChart2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  FileBarChart,
  FileText,
  HeartPulse,
  Package,
  Printer,
  Search,
  ShoppingCart,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useFarmData } from '../lib/useFarmData';
import { useGateMonitoringHistory } from '../lib/useGateMonitoringHistory';
import { useCameraCountingHistory } from '../lib/useCameraCountingHistory';
import { isAnimalActive } from '../lib/animalLifecycle';
import { inventoryStatus } from '../lib/analytics';
import { GoatIcon } from '../components/layout/GoatIcon';
import { EmptyState } from '../components/ui/EmptyState';
import { ExportMenuButton } from '../components/ui/ExportMenuButton';

type PrimaryCategory = 'overview' | 'health' | 'sales' | 'inventory';
type SubReportType =
  | 'overview'
  | 'health'
  | 'sales'
  | 'inventory'
  | 'animal'
  | 'treatment'
  | 'vaccination'
  | 'breeding'
  | 'ledger'
  | 'gate'
  | 'counting'
  | 'mortality';

const SUB_REPORT_LABELS: Record<SubReportType, string> = {
  overview: 'Pangkalahatang Ulat',
  health: 'Health Report',
  sales: 'Benta Report',
  inventory: 'Inventory Report',
  animal: 'Kambing at Tupa',
  treatment: 'Gamot at Treatment',
  vaccination: 'Pagbabakuna',
  breeding: 'Pagpapalahi (Breeding)',
  ledger: 'Inventory Ledger',
  gate: 'Camera Monitoring',
  counting: 'CCTV Counting Sessions',
  mortality: 'Namatay na Hayop',
};

const PAGE_SIZE = 12;

function formatShortDate(raw: string): string {
  if (!raw) return '—';
  const parsed = new Date(raw.length === 10 ? `${raw}T00:00:00` : raw);
  if (!Number.isFinite(parsed.getTime())) return raw;
  return parsed.toLocaleDateString('fil-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatPeso(amount: number): string {
  return `₱${Math.round(amount).toLocaleString('en-PH')}`;
}

export function ReportsPage() {
  const farmData = useFarmData();
  const gateHistory = useGateMonitoringHistory();
  const cameraCountingHistory = useCameraCountingHistory();

  const location = useLocation();
  const [reportType, setReportType] = useState<SubReportType>('overview');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [search, setSearch] = useState(() => new URLSearchParams(location.search).get('q') || '');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const q = new URLSearchParams(location.search).get('q');
    if (q !== null) {
      setSearch(q);
      setPage(1);
    }
  }, [location.search]);

  const activeAnimals = useMemo(() => farmData.animals.filter(isAnimalActive), [farmData.animals]);
  const activeAnimalIds = useMemo(() => new Set(activeAnimals.map((a) => a.id)), [activeAnimals]);
  const mortalityRecords = useMemo(
    () => farmData.mortalityRecords.filter((record) => !record.corrected_at),
    [farmData.mortalityRecords],
  );

  const inDateRange = (date?: string | null) => {
    const clean = (date || '').slice(0, 10);
    if (!clean) return !dateFrom && !dateTo;
    if (dateFrom && clean < dateFrom) return false;
    if (dateTo && clean > dateTo) return false;
    return true;
  };

  // Summary metrics computed strictly from real database records
  const healthPct = useMemo(() => {
    if (activeAnimals.length === 0) return 100;
    const alertAnimalIds = new Set(
      farmData.healthAlerts
        .filter((a) => !a.is_resolved && a.severity !== 'info' && activeAnimalIds.has(a.animal_id))
        .map((a) => a.animal_id),
    );
    return Math.max(0, Math.round(((activeAnimals.length - alertAnimalIds.size) / activeAnimals.length) * 100));
  }, [activeAnimals.length, activeAnimalIds, farmData.healthAlerts]);

  const totalSalesAmount = useMemo(
    () =>
      (farmData.sales || [])
        .filter((s) => inDateRange(s.sale_date))
        .reduce((sum, s) => sum + Number(s.selling_price || 0), 0),
    [farmData.sales, dateFrom, dateTo],
  );

  const totalExpensesAmount = useMemo(() => {
    const invMap = new Map(farmData.inventory.map((i) => [i.id, i]));
    const stockInTxs = farmData.inventoryTransactions.filter(
      (tx) => tx.type === 'STOCK_IN' && inDateRange(tx.created_at),
    );
    if (stockInTxs.length > 0 || Boolean(dateFrom || dateTo)) {
      return stockInTxs.reduce((sum, tx) => {
        const item = invMap.get(tx.inventory_item_id);
        return sum + Number(tx.quantity || 0) * Number(item?.cost || 0);
      }, 0);
    }
    return farmData.inventory.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.cost || 0), 0);
  }, [farmData.inventory, farmData.inventoryTransactions, dateFrom, dateTo]);

  const animalName = (id?: string | null) => {
    if (!id) return 'Hindi nakatala';
    return farmData.animals.find((a) => a.id === id)?.name || 'Walang Pangalan';
  };

  // Unified Pangkalahatang Ulat rows: Petsa | Uri | Detalye | Halaga
  const overviewRows = useMemo(() => {
    const invMap = new Map(farmData.inventory.map((i) => [i.id, i]));
    const rows: Array<{ sortDate: string; Petsa: string; Uri: string; Detalye: string; Halaga: string }> = [];

    (farmData.sales || [])
      .filter((s) => inDateRange(s.sale_date))
      .forEach((s) => {
        const animal = farmData.animals.find((a) => a.id === s.animal_id);
        const species = animal?.species === 'Sheep' ? 'tupa' : 'kambing';
        rows.push({
          sortDate: s.sale_date || '',
          Petsa: formatShortDate(s.sale_date),
          Uri: 'Benta',
          Detalye: `${animal?.name || '1'} ${species}${s.buyer_name ? ` · ${s.buyer_name}` : ''}`,
          Halaga: formatPeso(Number(s.selling_price || 0)),
        });
      });

    farmData.inventoryTransactions
      .filter((tx) => tx.type === 'STOCK_IN' && inDateRange(tx.created_at))
      .forEach((tx) => {
        const item = invMap.get(tx.inventory_item_id);
        const amount = Number(tx.quantity || 0) * Number(item?.cost || 0);
        rows.push({
          sortDate: (tx.created_at || '').slice(0, 10),
          Petsa: formatShortDate((tx.created_at || '').slice(0, 10)),
          Uri: 'Gastos',
          Detalye: `${item?.name || 'Gamit'} (${tx.quantity} ${tx.unit || item?.unit || ''})`.trim(),
          Halaga: amount > 0 ? formatPeso(amount) : '—',
        });
      });

    farmData.treatmentRecords
      .filter((r) => inDateRange(r.start_date))
      .forEach((r) => {
        rows.push({
          sortDate: r.start_date || '',
          Petsa: formatShortDate(r.start_date),
          Uri: 'Kalusugan',
          Detalye: `${animalName(r.animal_id)} · ${r.medicine_name}`,
          Halaga: '—',
        });
      });

    farmData.vaccinations
      .filter((v) => inDateRange(v.date_given))
      .forEach((v) => {
        rows.push({
          sortDate: v.date_given || '',
          Petsa: formatShortDate(v.date_given),
          Uri: 'Kalusugan',
          Detalye: `${animalName(v.animal_id)} · Bakuna: ${v.vaccine_name}`,
          Halaga: '—',
        });
      });

    farmData.healthAlerts
      .filter((a) => inDateRange(a.created_at))
      .forEach((a) => {
        rows.push({
          sortDate: (a.created_at || '').slice(0, 10),
          Petsa: formatShortDate((a.created_at || '').slice(0, 10)),
          Uri: 'Kalusugan',
          Detalye: `${animalName(a.animal_id)} · ${a.message || a.alert_type}`,
          Halaga: '—',
        });
      });

    const q = search.trim().toLowerCase();
    return rows
      .filter((r) => !q || `${r.Petsa} ${r.Uri} ${r.Detalye} ${r.Halaga}`.toLowerCase().includes(q))
      .sort((a, b) => b.sortDate.localeCompare(a.sortDate))
      .map(({ Petsa, Uri, Detalye, Halaga }) => ({ Petsa, Uri, Detalye, Halaga }));
  }, [farmData, dateFrom, dateTo, search]);

  const healthRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows: Array<{ sortDate: string; Petsa: string; Uri: string; Detalye: string; Halaga: string }> = [];

    farmData.treatmentRecords
      .filter((r) => inDateRange(r.start_date))
      .forEach((r) => {
        rows.push({
          sortDate: r.start_date || '',
          Petsa: formatShortDate(r.start_date),
          Uri: 'Gamutan',
          Detalye: `${animalName(r.animal_id)} · ${r.medicine_name} (${r.dosage} ${r.unit})`,
          Halaga: r.status || '—',
        });
      });

    farmData.vaccinations
      .filter((v) => inDateRange(v.date_given))
      .forEach((v) => {
        rows.push({
          sortDate: v.date_given || '',
          Petsa: formatShortDate(v.date_given),
          Uri: 'Bakuna',
          Detalye: `${animalName(v.animal_id)} · ${v.vaccine_name}`,
          Halaga: v.next_due_date ? `Susunod: ${formatShortDate(v.next_due_date)}` : '—',
        });
      });

    mortalityRecords
      .filter((m) => inDateRange(m.date_of_death))
      .forEach((m) => {
        rows.push({
          sortDate: m.date_of_death || '',
          Petsa: formatShortDate(m.date_of_death),
          Uri: 'Namatay',
          Detalye: `${animalName(m.animal_id)} · ${m.cause_of_death.replace(/_/g, ' ')}`,
          Halaga: 'NAMATAY NA',
        });
      });

    return rows
      .filter((r) => !q || `${r.Petsa} ${r.Uri} ${r.Detalye} ${r.Halaga}`.toLowerCase().includes(q))
      .sort((a, b) => b.sortDate.localeCompare(a.sortDate))
      .map(({ Petsa, Uri, Detalye, Halaga }) => ({ Petsa, Uri, Detalye, Halaga }));
  }, [farmData.treatmentRecords, farmData.vaccinations, mortalityRecords, dateFrom, dateTo, search]);

  const reportData = useMemo<Array<Record<string, unknown>>>(() => {
    const q = search.trim().toLowerCase();
    switch (reportType) {
      case 'overview':
        return overviewRows;
      case 'health':
        return healthRows;
      case 'sales':
        return (farmData.sales || [])
          .filter((s) => inDateRange(s.sale_date))
          .filter((s) => !q || `${animalName(s.animal_id)} ${s.buyer_name ?? ''} ${s.notes ?? ''}`.toLowerCase().includes(q))
          .map((s) => {
            const an = farmData.animals.find((a) => a.id === s.animal_id);
            return {
              Petsa: formatShortDate(s.sale_date),
              Uri: s.payment_status || 'Benta',
              Detalye: `${an?.name || 'Walang Pangalan'} (${s.sold_weight} kg)${s.buyer_name ? ` · ${s.buyer_name}` : ''}`,
              Halaga: formatPeso(Number(s.selling_price || 0)),
            };
          });
      case 'inventory':
        return farmData.inventory
          .filter((r) => !q || `${r.name} ${r.category ?? ''}`.toLowerCase().includes(q))
          .map((r) => ({
            Petsa: r.expiry_date ? formatShortDate(r.expiry_date) : 'Walang Expiry',
            Uri: r.category || 'Imbentaryo',
            Detalye: `${r.name} · ${r.quantity} ${r.unit} (${inventoryStatus(r, farmData.settings?.expiry_warning_days ?? 15).label})`,
            Halaga: r.cost ? formatPeso(Number(r.cost) * Number(r.quantity || 0)) : '—',
          }));
      case 'animal':
        return activeAnimals
          .filter((a) => !q || `${a.name ?? ''} ${a.tag_id} ${a.eartag_number ?? ''}`.toLowerCase().includes(q))
          .map((a) => ({
            Petsa: a.date_of_birth ? formatShortDate(a.date_of_birth) : '—',
            Uri: a.species === 'Sheep' ? 'Tupa' : 'Kambing',
            Detalye: `${a.name || 'Walang Pangalan'} (${a.tag_id}) · ${a.breed || '—'} · ${a.sex === 'Male' ? 'Lalaki' : 'Babae'}`,
            Halaga: a.weight_kg ? `${a.weight_kg} kg` : '—',
          }));
      case 'treatment':
        return farmData.treatmentRecords
          .filter((r) => inDateRange(r.start_date))
          .filter((r) => !q || `${animalName(r.animal_id)} ${r.medicine_name}`.toLowerCase().includes(q))
          .map((r) => ({
            Petsa: formatShortDate(r.start_date),
            Uri: r.status || 'Gamutan',
            Detalye: `${animalName(r.animal_id)} · ${r.medicine_name} (${r.dosage} ${r.unit})`,
            Halaga: r.frequency || '—',
          }));
      case 'vaccination':
        return farmData.vaccinations
          .filter((r) => inDateRange(r.date_given))
          .filter((r) => !q || `${animalName(r.animal_id)} ${r.vaccine_name}`.toLowerCase().includes(q))
          .map((r) => ({
            Petsa: formatShortDate(r.date_given),
            Uri: 'Bakuna',
            Detalye: `${animalName(r.animal_id)} · ${r.vaccine_name}`,
            Halaga: r.next_due_date ? formatShortDate(r.next_due_date) : '—',
          }));
      case 'breeding':
        return farmData.breedingRecords
          .filter((r) => inDateRange(r.mating_date))
          .filter((r) => !q || animalName(r.animal_id).toLowerCase().includes(q))
          .map((r) => ({
            Petsa: formatShortDate(r.mating_date),
            Uri: r.status || 'Pagpapalahi',
            Detalye: `${animalName(r.animal_id)} · Inaasahan: ${formatShortDate(r.expected_kidding_date || '')}`,
            Halaga: r.notes || '—',
          }));
      case 'ledger':
        return farmData.inventoryTransactions
          .filter((tx) => !tx.created_at || inDateRange(tx.created_at))
          .filter((tx) => {
            if (!q) return true;
            const item = farmData.inventory.find((i) => i.id === tx.inventory_item_id);
            return `${tx.type} ${item?.name ?? ''} ${tx.reason ?? ''} ${tx.notes ?? ''}`.toLowerCase().includes(q);
          })
          .map((tx) => {
            const item = farmData.inventory.find((i) => i.id === tx.inventory_item_id);
            return {
              Petsa: tx.created_at ? formatShortDate(tx.created_at.slice(0, 10)) : '—',
              Uri: tx.type,
              Detalye: `${item?.name ?? 'Kagamitan'} (${tx.quantity} ${tx.unit || item?.unit || ''})`,
              Halaga: item?.cost ? formatPeso(Number(item.cost) * Number(tx.quantity || 0)) : '—',
            };
          });
      case 'gate':
        return gateHistory.events
          .filter((e) => inDateRange(e.created_at))
          .filter((e) => !q || `${animalName(e.animal_id)} ${e.eartag_number ?? ''} ${e.direction}`.toLowerCase().includes(q))
          .map((e) => ({
            Petsa: formatShortDate(e.created_at.slice(0, 10)),
            Uri: e.direction === 'entry' ? 'Pagpasok' : 'Paglabas',
            Detalye: `${animalName(e.animal_id)}${e.eartag_number ? ` · Eartag ${e.eartag_number}` : ''} · Main Gate`,
            Halaga: e.eartag_verified ? 'Na-verify' : 'Pending',
          }));
      case 'counting':
        return cameraCountingHistory.sessions
          .filter((s) => inDateRange(s.started_at))
          .filter((s) => !q || `${s.status} ${s.total_entered} ${s.total_required}`.toLowerCase().includes(q))
          .map((s) => ({
            Petsa: formatShortDate(s.started_at.slice(0, 10)),
            Uri: s.status,
            Detalye: `Pumasok: ${s.total_entered} / ${s.total_required} (Kulang: ${s.total_missing})`,
            Halaga: `${s.entry_event_count} events`,
          }));
      case 'mortality':
        return mortalityRecords
          .filter((m) => inDateRange(m.date_of_death))
          .filter((m) => !q || `${animalName(m.animal_id)} ${m.cause_of_death} ${m.symptoms_before_death ?? ''} ${m.cause_details ?? ''}`.toLowerCase().includes(q))
          .map((m) => ({
            Petsa: formatShortDate(m.date_of_death),
            Uri: m.cause_of_death.replace(/_/g, ' '),
            Detalye: `${animalName(m.animal_id)} · ${m.symptoms_before_death || m.cause_details || '—'}`,
            Halaga: 'NAMATAY NA',
          }));
      default:
        return [];
    }
  }, [
    reportType,
    overviewRows,
    healthRows,
    farmData,
    activeAnimals,
    mortalityRecords,
    gateHistory.events,
    cameraCountingHistory.sessions,
    dateFrom,
    dateTo,
    search,
  ]);

  const totalPages = Math.max(1, Math.ceil(reportData.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedData = reportData.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const headers = reportData.length > 0 ? Object.keys(reportData[0]) : ['Petsa', 'Uri', 'Detalye', 'Halaga'];
  const reportLabel = SUB_REPORT_LABELS[reportType];
  const dateRangeLabel = dateFrom || dateTo
    ? `${dateFrom || '...'} hanggang ${dateTo || '...'}`
    : 'Lahat ng petsa';
  const generatedAtLabel = new Date().toLocaleString('fil-PH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const farmName = farmData.settings?.farm_name || 'AlpasFarm';

  const handleSelectCategory = (cat: PrimaryCategory) => {
    setReportType(cat);
    setPage(1);
  };

  const getReportExportData = () => ({
    title: reportLabel,
    subtitle: `${farmName} · ${dateRangeLabel}`,
    fileName: `${reportLabel}${dateFrom || dateTo ? `-${dateFrom || 'mula'}-${dateTo || 'hanggang'}` : ''}`,
    headers,
    rows: reportData,
  });

  const activePrimary: PrimaryCategory | null =
    reportType === 'overview' || reportType === 'health' || reportType === 'sales' || reportType === 'inventory'
      ? reportType
      : null;

  return (
    <div className="reports-page">
      {/* ── Page Header Card ── */}
      <section className="reports-hero-card">
        <div className="reports-hero-title">
          <BarChart2 size={24} color="#16813F" strokeWidth={2.4} />
          <div>
            <h1>Mga Ulat</h1>
            <p>Tingnan ang mga ulat at estadistika ng iyong bukid.</p>
          </div>
        </div>

        <button
          type="button"
          className="reports-date-btn"
          onClick={() => setDatePickerOpen((o) => !o)}
          aria-expanded={datePickerOpen}
        >
          <Calendar size={15} color="#16813F" />
          <span>
            {dateFrom || dateTo
              ? `${dateFrom || '...'} – ${dateTo || '...'}`
              : 'Piliin ang Petsa'}
          </span>
        </button>

        {datePickerOpen && (
          <div className="reports-date-popover">
            <label style={{ fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              Mula:
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
                style={{ padding: '5px 9px', borderRadius: 10, border: '1px solid var(--input-border)' }}
              />
            </label>
            <label style={{ fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              Hanggang:
              <input
                type="date"
                value={dateTo}
                onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
                style={{ padding: '5px 9px', borderRadius: 10, border: '1px solid var(--input-border)' }}
              />
            </label>
            {(dateFrom || dateTo) && (
              <button
                type="button"
                className="reports-date-btn"
                onClick={() => { setDateFrom(''); setDateTo(''); setPage(1); }}
              >
                I-clear
              </button>
            )}
          </div>
        )}
      </section>

      {/* ── 4 Summary Cards ── */}
      <section className="reports-summary-grid" aria-label="Buod ng mga Ulat">
        <button
          type="button"
          className="reports-stat-card is-green"
          onClick={() => handleSelectCategory('overview')}
        >
          <span className="reports-stat-icon">
            <GoatIcon size={22} color="currentColor" strokeWidth={2.1} />
          </span>
          <div className="reports-stat-val">{activeAnimals.length}</div>
          <div className="reports-stat-lbl">Kabuuang Hayop</div>
          <div className="reports-stat-sub">
            {activeAnimals.filter((a) => a.species !== 'Sheep').length} kambing · {activeAnimals.filter((a) => a.species === 'Sheep').length} tupa
          </div>
        </button>

        <button
          type="button"
          className="reports-stat-card is-blue"
          onClick={() => handleSelectCategory('health')}
        >
          <span className="reports-stat-icon">
            <HeartPulse size={22} strokeWidth={2.2} />
          </span>
          <div className="reports-stat-val">
            {healthPct >= 95 ? 'Maayos' : healthPct >= 75 ? 'Bantayan' : 'Aksyonan'}
          </div>
          <div className="reports-stat-lbl">Kalusugan</div>
          <div className="reports-stat-sub">
            {farmData.healthAlerts.filter((a) => !a.is_resolved && a.severity !== 'info' && activeAnimalIds.has(a.animal_id)).length} aktibong alerto
          </div>
        </button>

        <button
          type="button"
          className="reports-stat-card is-amber"
          onClick={() => handleSelectCategory('sales')}
        >
          <span className="reports-stat-icon">
            <ShoppingCart size={21} strokeWidth={2.2} />
          </span>
          <div className="reports-stat-val">{formatPeso(totalSalesAmount)}</div>
          <div className="reports-stat-lbl">Kabuuang Benta</div>
          <div className="reports-stat-sub">
            {(farmData.sales || []).filter((s) => inDateRange(s.sale_date)).length} naitalang benta
          </div>
        </button>

        <button
          type="button"
          className="reports-stat-card is-purple"
          onClick={() => handleSelectCategory('inventory')}
        >
          <span className="reports-stat-icon">
            <Wallet size={21} strokeWidth={2.2} />
          </span>
          <div className="reports-stat-val">{formatPeso(totalExpensesAmount)}</div>
          <div className="reports-stat-lbl">Gastos</div>
          <div className="reports-stat-sub">
            {farmData.inventory.length} gamit sa imbentaryo
          </div>
        </button>
      </section>

      {/* ── Report Categories (Mga Uri ng Ulat) ── */}
      <section className="reports-panel-card" aria-label="Mga Uri ng Ulat">
        <div className="reports-panel-head">
          <div className="reports-panel-title">
            <FileText size={18} color="#16813F" />
            <span>Mga Uri ng Ulat</span>
          </div>
          <select
            className="form-select reports-panel-select"
            aria-label="Iba pang uri ng ulat"
            value={reportType}
            onChange={(e) => { setReportType(e.target.value as SubReportType); setPage(1); }}
          >
            {Object.entries(SUB_REPORT_LABELS).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
        </div>

        <div className="reports-cat-row">
          <button
            type="button"
            className={`reports-cat-pill ${activePrimary === 'overview' ? 'is-active' : ''}`}
            onClick={() => handleSelectCategory('overview')}
            title="Pangkalahatang Ulat"
          >
            <BarChart2 size={16} />
            <span>Pangkalahatang Ulat</span>
          </button>
          <button
            type="button"
            className={`reports-cat-pill ${activePrimary === 'health' ? 'is-active' : ''}`}
            onClick={() => handleSelectCategory('health')}
            title="Health Report"
          >
            <HeartPulse size={16} />
            <span>Health Report</span>
          </button>
          <button
            type="button"
            className={`reports-cat-pill ${activePrimary === 'sales' ? 'is-active' : ''}`}
            onClick={() => handleSelectCategory('sales')}
            title="Benta Report"
          >
            <ShoppingCart size={16} />
            <span>Benta Report</span>
          </button>
          <button
            type="button"
            className={`reports-cat-pill ${activePrimary === 'inventory' ? 'is-active' : ''}`}
            onClick={() => handleSelectCategory('inventory')}
            title="Inventory Report"
          >
            <Package size={16} />
            <span>Inventory Report</span>
          </button>
        </div>

        {/* Mobile: one dropdown replaces the four wrapped category pills. */}
        <div className="reports-cat-mobile">
          <label className="reports-cat-label" htmlFor="reports-category-mobile">
            Uri ng Ulat
          </label>
          <select
            id="reports-category-mobile"
            className="reports-cat-select"
            aria-label="Piliin ang uri ng ulat"
            value={activePrimary ?? 'overview'}
            onChange={(event) => handleSelectCategory(event.target.value as PrimaryCategory)}
          >
            <option value="overview">Pangkalahatang Ulat</option>
            <option value="health">Health Report</option>
            <option value="sales">Benta Report</option>
            <option value="inventory">Inventory Report</option>
          </select>
        </div>
      </section>

      {/* ── Main Report Table (Pangunahing Ulat) ── */}
      <section className="reports-panel-card" aria-label="Pangunahing Ulat">
        <div className="reports-panel-head">
          <div className="reports-panel-title">
            <TrendingUp size={18} color="#16813F" />
            <span>
              {activePrimary === 'overview' || !activePrimary
                ? 'Pangunahing Ulat'
                : SUB_REPORT_LABELS[reportType]}
            </span>
          </div>

          <div className="reports-actions-row">
            <div className="reports-search-wrap">
              <Search size={14} className="reports-search-icon" />
              <input
                type="search"
                className="reports-search-input"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Salain..."
                aria-label="Salain ang ulat"
              />
            </div>

            <ExportMenuButton
              getExportData={getReportExportData}
              disabled={reportData.length === 0}
              label="I-download PDF"
              buttonClassName="reports-date-btn"
              title="I-download ang ulat bilang PDF (.pdf)"
            />

            <button
              type="button"
              className="reports-date-btn"
              onClick={() => window.print()}
              disabled={reportData.length === 0}
              aria-label="I-print ang ulat"
              title="I-print ang ulat"
            >
              <Printer size={14} color="#16813F" />
              <span>I-print</span>
            </button>
          </div>
        </div>

        {reportData.length === 0 ? (
          <EmptyState
            icon={<FileBarChart size={30} />}
            title="Walang datos para sa ulat na ito"
            description="Subukang baguhin ang petsa o filter para makita ang mga talaan."
          />
        ) : (
          <>
            <div className="reports-table-wrap report-table-desktop">
              <table className="reports-table">
                <thead>
                  <tr>
                    {headers.map((h) => (
                      <th key={h} style={h === 'Halaga' ? { textAlign: 'right' } : undefined}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pagedData.map((row, idx) => (
                    <tr key={idx}>
                      {headers.map((h) => (
                        <td
                          key={h}
                          style={
                            h === 'Halaga'
                              ? { textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }
                              : h === 'Petsa'
                              ? { whiteSpace: 'nowrap' }
                              : undefined
                          }
                        >
                          {row[h] === null || row[h] === undefined || row[h] === '' ? '—' : String(row[h])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="report-cards-mobile" aria-label="Listahan ng ulat sa mobile">
              {pagedData.map((row, idx) => {
                const titleHeader = headers.find((h) => h === 'Detalye' || h === 'Hayop' || h === 'Pangalan' || h === 'Gamot o Gamit' || h === 'Layunin') ?? headers[1] ?? headers[0];
                const highlightHeader = headers.find((h) => h === 'Halaga' || h === 'Katayuan' || h === 'Status');
                const cardTitle = row[titleHeader] ? String(row[titleHeader]) : `Talaan #${idx + 1}`;
                const highlightVal = highlightHeader && row[highlightHeader] ? String(row[highlightHeader]) : null;
                const detailHeaders = headers.filter((h) => h !== titleHeader && h !== highlightHeader);
                return (
                  <article key={idx} className="report-mobile-card">
                    <div className="reports-mobile-card-head">
                      <h3>{cardTitle}</h3>
                      {highlightVal && (
                        <span className="reports-highlight">
                          {highlightVal}
                        </span>
                      )}
                    </div>
                    {detailHeaders.length > 0 && (
                      <dl>
                        {detailHeaders.map((h) => (
                          <div key={h}>
                            <dt>{h}</dt>
                            <dd>{row[h] === null || row[h] === undefined || row[h] === '' ? '—' : String(row[h])}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </article>
                );
              })}
            </div>

            {totalPages > 1 && (
              <div className="reports-pagination">
                <span>
                  Pahina {safePage} ng {totalPages} ({reportData.length} talaan)
                </span>
                <div className="reports-pagination-actions">
                  <button
                    type="button"
                    className="reports-date-btn"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    className="reports-date-btn"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* Print-only sheet: clean report header + every row, never the app chrome. */}
      {reportData.length > 0 && (
        <section className="reports-print-sheet" aria-hidden="true">
          <div className="reports-print-brand">
            <strong>ALPAS FARM</strong>
            <span>Smart Livestock Management System</span>
          </div>

          <div className="reports-print-heading">
            <div>
              <h1>{reportLabel}</h1>
              <p>{farmName}</p>
            </div>
            <div className="reports-print-meta">
              <span>Petsa: {dateRangeLabel}</span>
              <span>Na-generate: {generatedAtLabel}</span>
              <span>Kabuuang talaan: {reportData.length}</span>
              {search && <span>Hanap: {search}</span>}
            </div>
          </div>

          <table className="reports-print-table">
            <thead>
              <tr>
                {headers.map((h) => (
                  <th key={h} style={h === 'Halaga' ? { textAlign: 'right' } : undefined}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {reportData.map((row, idx) => (
                <tr key={idx}>
                  {headers.map((h) => (
                    <td
                      key={h}
                      style={h === 'Halaga' ? { textAlign: 'right', fontWeight: 700 } : undefined}
                    >
                      {row[h] === null || row[h] === undefined || row[h] === '' ? '—' : String(row[h])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          <div className="reports-print-footer">
            <span>Mga Ulat · {farmName}</span>
            <span>AlpasFarm · Smart Livestock Management System</span>
          </div>
        </section>
      )}
    </div>
  );
}
