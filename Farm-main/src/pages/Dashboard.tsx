import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Clock,
  HeartPulse,
  Leaf,
  LineChart,
  Scale,
  Sprout,
  Syringe,
  TrendingUp,
} from 'lucide-react';
import { useFarmData } from '../lib/useFarmData';
import { useGateMonitoringSummary } from '../lib/useGateMonitoringSummary';
import { computeSalesAnalytics, inventoryStatus, vaccinationStatusFromDue } from '../lib/analytics';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { GoatIcon } from '../components/layout/GoatIcon';
import { isAnimalActive } from '../lib/animalLifecycle';

function GoatSilhouetteDeco() {
  return (
    <svg className="dash-card-deco-silhouette" viewBox="0 0 120 96" fill="currentColor" aria-hidden="true">
      <path d="M90 22c4-6 10-9 14-8-2 4-5 8-9 11 4 2 8 6 9 11-4 1-9 0-12-3-2 7-4 14-4 22l2 26h-8l-2-22H48l-3 22h-8l3-26c-4-4-7-10-8-18-3 1-6 1-8-1 2-5 6-9 11-11 6-6 15-8 26-7 10 1 18 0 24-5 2-2 4-3 5-5z" />
    </svg>
  );
}

function SheepSilhouetteDeco() {
  return (
    <svg className="dash-card-deco-silhouette" viewBox="0 0 120 96" fill="currentColor" aria-hidden="true">
      <path d="M36 28c4-7 13-11 23-10 8-4 19-3 26 4 8 2 14 9 14 18 0 8-5 15-12 18v23h-8V62H55v19h-8V61c-8-2-14-8-16-16-5-1-9-5-9-10 0-5 5-9 10-9 1 1 2 2 4 2z" />
    </svg>
  );
}

function formatPeso(value: number): string {
  return `₱${Math.round(value).toLocaleString('en-PH')}`;
}

export function Dashboard() {
  const farmData = useFarmData();
  const gate = useGateMonitoringSummary();
  const navigate = useNavigate();
  const [selectedSalesMonthKey, setSelectedSalesMonthKey] = useState<string | null>(null);

  const activeAnimals = useMemo(
    () => farmData.animals.filter(isAnimalActive),
    [farmData.animals],
  );
  const animalById = useMemo(
    () => new Map(farmData.animals.map((animal) => [animal.id, animal])),
    [farmData.animals],
  );
  const currentMortalityRecords = farmData.mortalityRecords.filter(
    (record) => !record.corrected_at && animalById.has(record.animal_id),
  );
  const deceasedGoats = currentMortalityRecords.filter(
    (record) => (animalById.get(record.animal_id)?.species || '').toLowerCase() === 'goat',
  ).length;
  const deceasedSheep = currentMortalityRecords.filter(
    (record) => (animalById.get(record.animal_id)?.species || '').toLowerCase() === 'sheep',
  ).length;

  const activeAnimalIds = new Set(activeAnimals.map((animal) => animal.id));
  const healthAlertAnimalIds = new Set(
    farmData.healthAlerts
      .filter((alert) => !alert.is_resolved && alert.severity !== 'info' && activeAnimalIds.has(alert.animal_id))
      .map((alert) => alert.animal_id),
  );
  const openGateAlerts = gate.alerts.filter((alert) => alert.status === 'active' && activeAnimalIds.has(alert.animal_id));
  const attentionAnimalIds = new Set([
    ...healthAlertAnimalIds,
    ...openGateAlerts.filter((alert) => alert.alert_type === 'movement_observation').map((alert) => alert.animal_id),
  ]);

  const salesAnalytics = useMemo(() => computeSalesAnalytics(farmData.sales), [farmData.sales]);
  const vaccineDueDays = farmData.settings?.vaccine_due_days ?? 30;
  const vaccStats = useMemo(() => {
    let upToDate = 0;
    let dueSoon = 0;
    let overdue = 0;
    for (const v of farmData.vaccinations) {
      if (!activeAnimalIds.has(v.animal_id)) continue;
      const s = vaccinationStatusFromDue(v.next_due_date, vaccineDueDays);
      if (s === 'Up to Date') upToDate += 1;
      else if (s === 'Due Soon') dueSoon += 1;
      else if (s === 'Overdue') overdue += 1;
    }
    const scheduled = upToDate + dueSoon + overdue;
    const compliancePct = scheduled > 0 ? Math.round((upToDate / scheduled) * 100) : 100;
    return { upToDate, dueSoon, overdue, scheduled, compliancePct };
  }, [farmData.vaccinations, vaccineDueDays, activeAnimalIds]);

  const goatCount = activeAnimals.filter((a) => (a.species || '').toLowerCase() === 'goat').length;
  const sheepCount = activeAnimals.filter((a) => (a.species || '').toLowerCase() === 'sheep').length;
  const goatSharePct = activeAnimals.length > 0 ? (goatCount / activeAnimals.length) * 100 : 0;
  const sheepSharePct = activeAnimals.length > 0 ? (sheepCount / activeAnimals.length) * 100 : 0;
  const healthRatePct = activeAnimals.length > 0
    ? Math.max(0, Math.round(((activeAnimals.length - attentionAnimalIds.size) / activeAnimals.length) * 100))
    : 100;
  const pregnantCount = farmData.breedingRecords.filter(
    (r) => r.status === 'Pregnant' && activeAnimalIds.has(r.animal_id),
  ).length;
  const warningDays = farmData.settings?.expiry_warning_days ?? 15;
  const stockAlertsCount = useMemo(
    () => farmData.inventory.filter((item) => inventoryStatus(item, warningDays).status !== 'OK').length,
    [farmData.inventory, warningDays],
  );
  const gateEntriesToday = gate.dailyMetrics?.total_entry_count ?? 0;

  if (farmData.loading) {
    return (
      <div className="farmer-dashboard-loading">
        <LoadingSpinner size="lg" text="Kinukuha ang tala ng bukid..." />
      </div>
    );
  }

  if (farmData.loadError) {
    return (
      <main className="dash-page">
        <section className="dash-hero-card">
          <div className="dash-hero-content">
            <h1>
              Kalagayan ng Bukid
            </h1>
            <p>Tingnan ang katayuan at mga kailangang asikasuhin para sa iyong mga alaga.</p>
          </div>
        </section>
        <Card padding="md" className="farmer-dashboard-data-error" role="alert">
          <AlertTriangle size={20} />
          <div>
            <strong>Hindi makuha ang tala ng bukid.</strong>
            <span>Subukang muli para makita ang pinakabagong impormasyon.</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => { void farmData.refresh(); }}>
            Subukan muli
          </Button>
        </Card>
      </main>
    );
  }

  const healthyCount = Math.max(0, activeAnimals.length - attentionAnimalIds.size);
  const needsCheck = attentionAnimalIds.size > 0;
  const healthHeadline = needsCheck ? 'Suriin' : 'Maayos';
  const healthDetail = needsCheck
    ? `${attentionAnimalIds.size} kailangang suriin`
    : 'Walang kailangang suriin';

  const herdAnalyticsRows: Array<{
    key: string;
    label: string;
    detail: string;
    badge: string;
    badgeTone: 'ok' | 'warn' | 'danger';
    pct: number;
    secondPct?: number;
    route: string;
    color: string;
  }> = [
    {
      key: 'species',
      label: 'Kambing at Tupa',
      detail: `${goatCount} Kambing · ${sheepCount} Tupa`,
      badge: `${activeAnimals.length} kabuuan`,
      badgeTone: 'ok',
      pct: goatSharePct,
      secondPct: sheepSharePct,
      route: '/animals',
      color: 'var(--alpafarm-primary)',
    },
    {
      key: 'health',
      label: 'Kalusugan ng Alaga',
      detail: `${healthyCount} maayos · ${attentionAnimalIds.size} suriin · ${farmData.cameraHealthScreenings.length} pagsusuri`,
      badge: attentionAnimalIds.size > 0 ? `${attentionAnimalIds.size} suriin` : 'Maayos lahat',
      badgeTone: attentionAnimalIds.size > 0 ? 'warn' : 'ok',
      pct: healthRatePct,
      route: '/health-screening',
      color: healthRatePct < 80 ? '#D97706' : 'var(--alpafarm-primary)',
    },
    {
      key: 'vaccine',
      label: 'Iskedyul ng Bakuna',
      detail: vaccStats.scheduled > 0
        ? `${vaccStats.upToDate} ayos · ${vaccStats.dueSoon} malapit · ${vaccStats.overdue} lampas`
        : 'Walang nakatakdang bakuna',
      badge: vaccStats.overdue > 0
        ? `${vaccStats.overdue} lampas`
        : vaccStats.dueSoon > 0
        ? `${vaccStats.dueSoon} malapit`
        : vaccStats.scheduled > 0
        ? 'Ayos lahat'
        : 'Wala pa',
      badgeTone: vaccStats.overdue > 0 ? 'danger' : vaccStats.dueSoon > 0 ? 'warn' : 'ok',
      pct: vaccStats.compliancePct,
      route: '/vaccinations',
      color: vaccStats.overdue > 0 ? '#DC2626' : vaccStats.dueSoon > 0 ? '#D97706' : 'var(--alpafarm-primary)',
    },
    {
      key: 'stock',
      label: 'Gamit at Camera sa Gate',
      detail: `${farmData.inventory.length} gamit · ${stockAlertsCount} paubos · ${gateEntriesToday} pumasok sa gate`,
      badge: stockAlertsCount > 0 ? `${stockAlertsCount} paubos` : 'Sapat lahat',
      badgeTone: stockAlertsCount > 0 ? 'warn' : 'ok',
      pct: farmData.inventory.length > 0
        ? Math.max(0, Math.round(((farmData.inventory.length - stockAlertsCount) / farmData.inventory.length) * 100))
        : 100,
      route: '/inventory',
      color: stockAlertsCount > 0 ? '#D97706' : 'var(--alpafarm-leaf, #268C45)',
    },
  ];

  return (
    <main className="dash-page">
      {/* ── Hero Banner matching Reference Image ── */}
      <section className="dash-hero-card">
        <div className="dash-hero-content">
          <h1>
            Kalagayan ng Bukid
            <Sprout size={28} className="dash-hero-sprout" aria-hidden="true" />
          </h1>
          <p>Tingnan ang katayuan at mga kailangang asikasuhin para sa iyong mga alaga.</p>
          <button
            type="button"
            className="dash-hero-cta"
            onClick={() => navigate('/animals')}
          >
            <Leaf size={16} strokeWidth={2.4} />
            <span>Kambing at Tupa</span>
            <ChevronRight size={16} strokeWidth={2.6} />
          </button>
        </div>
      </section>

      {/* ── 5 Statistics Cards Grid (2x2 + Full-Width 5th Card) ── */}
      <section className="dash-stats-grid" aria-label="Buod ng Bukid">
        {/* Card 1: Livestock Count */}
        <button
          type="button"
          className="dash-stat-card is-green"
          onClick={() => navigate('/animals')}
        >
          <span className="dash-stat-icon">
            <GoatIcon size={28} color="currentColor" strokeWidth={2} />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{activeAnimals.length}</div>
            <div className="dash-stat-label">Mga alaga sa bukid</div>
            <div className="dash-stat-sub">
              <TrendingUp size={14} strokeWidth={2.4} />
              <span>Kambing at Tupa</span>
            </div>
          </div>
          {/* Decorative Ascending Bars */}
          <svg className="dash-card-deco-bars" viewBox="0 0 88 64" fill="currentColor" aria-hidden="true">
            <rect x="8" y="42" width="12" height="22" rx="6" />
            <rect x="28" y="31" width="12" height="33" rx="6" />
            <rect x="48" y="20" width="12" height="44" rx="6" />
            <rect x="68" y="8" width="12" height="56" rx="6" />
          </svg>
          <span className="dash-card-arrow" aria-hidden="true">
            <ChevronRight size={14} strokeWidth={2.8} />
          </span>
        </button>

        {/* Card 2: Health Status */}
        <button
          type="button"
          className="dash-stat-card is-orange"
          onClick={() => navigate('/health-screening')}
        >
          <span className="dash-stat-icon">
            <AlertTriangle size={27} strokeWidth={2.2} />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{healthHeadline}</div>
            <div className="dash-stat-label">Kalusugan</div>
            <div className={`dash-stat-sub ${needsCheck ? 'is-orange-sub' : ''}`}>
              {needsCheck ? <Clock size={14} strokeWidth={2.3} /> : <CheckCircle2 size={14} strokeWidth={2.3} />}
              <span>{healthDetail}</span>
            </div>
          </div>
          {/* Decorative Medical Cross */}
          <svg className="dash-card-deco-cross" viewBox="0 0 80 80" fill="currentColor" aria-hidden="true">
            <rect x="28" y="8" width="24" height="64" rx="6" />
            <rect x="8" y="28" width="64" height="24" rx="6" />
          </svg>
          <span className="dash-card-arrow" aria-hidden="true">
            <ChevronRight size={14} strokeWidth={2.8} />
          </span>
        </button>

        {/* Card 3: Deceased Goats */}
        <button
          type="button"
          className="dash-stat-card is-pink"
          onClick={() => navigate('/mortality')}
        >
          <span className="dash-stat-icon">
            <HeartPulse size={26} strokeWidth={2.2} />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{deceasedGoats}</div>
            <div className="dash-stat-label">Namatay na Kambing</div>
          </div>
          <GoatSilhouetteDeco />
          <span className="dash-card-arrow" aria-hidden="true">
            <ChevronRight size={14} strokeWidth={2.8} />
          </span>
        </button>

        {/* Card 4: Deceased Sheep */}
        <button
          type="button"
          className="dash-stat-card is-purple"
          onClick={() => navigate('/mortality')}
        >
          <span className="dash-stat-icon">
            <Syringe size={25} strokeWidth={2.2} />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{deceasedSheep}</div>
            <div className="dash-stat-label">Namatay na Tupa</div>
          </div>
          <SheepSilhouetteDeco />
          <span className="dash-card-arrow" aria-hidden="true">
            <ChevronRight size={14} strokeWidth={2.8} />
          </span>
        </button>

        {/* Card 5: Total Deaths (Full-Width) */}
        <button
          type="button"
          className="dash-stat-card is-blue"
          onClick={() => navigate('/mortality')}
        >
          <span className="dash-stat-icon">
            <LineChart size={26} strokeWidth={2.2} />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{currentMortalityRecords.length}</div>
            <div className="dash-stat-label">Kabuuang namatay</div>
          </div>
          {/* Decorative Flowing Wave */}
          <svg className="dash-card-deco-wave" viewBox="0 0 600 90" preserveAspectRatio="none" aria-hidden="true">
            <path
              d="M0 90C115 84 195 44 285 50C375 56 445 14 535 20C568 22 588 18 600 12V90H0Z"
              fill="currentColor"
            />
          </svg>
        </button>
      </section>

      {/* ── Analytics Section (Connected to Live Farm System Modules) ── */}
      <section className="dash-analytics-card" aria-labelledby="dash-analytics-title">
        <div className="sales-analytics-heading">
          <div className="dash-analytics-title-wrap">
            <span className="dash-analytics-icon">
              <BarChart3 size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h2 id="dash-analytics-title">Analytics ng Bukid</h2>
              <p>Live na buod ng benta, kawan, bakuna, at operasyon mula sa buong sistema.</p>
            </div>
          </div>
          <button
            type="button"
            className="dash-vaccine-pill"
            onClick={() => navigate('/reports')}
          >
            <span>Mga Ulat</span>
            <ChevronRight size={13} strokeWidth={2.6} />
          </button>
        </div>

        {/* Connected Analytics Metric Strip */}
        <div className="dash-analytics-kpis">
          <button type="button" className="dash-analytics-kpi is-green" onClick={() => navigate('/sales')}>
            <div className="dash-kpi-head">
              <span className="dash-kpi-icon"><TrendingUp size={15} strokeWidth={2.3} /></span>
              <ChevronRight size={14} className="dash-kpi-arrow" aria-hidden="true" />
            </div>
            <span className="dash-analytics-kpi-label">Kabuuang Benta</span>
            <strong className="dash-analytics-kpi-val">{formatPeso(salesAnalytics.totalRevenue)}</strong>
            <span className="dash-analytics-kpi-sub">{farmData.sales.length} naitalang benta</span>
          </button>
          <button type="button" className="dash-analytics-kpi is-amber" onClick={() => navigate('/vaccinations')}>
            <div className="dash-kpi-head">
              <span className="dash-kpi-icon"><Syringe size={15} strokeWidth={2.3} /></span>
              <ChevronRight size={14} className="dash-kpi-arrow" aria-hidden="true" />
            </div>
            <span className="dash-analytics-kpi-label">Bakuna at Pag-aanak</span>
            <strong className="dash-analytics-kpi-val">
              {vaccStats.overdue > 0 ? `${vaccStats.overdue} lampas` : `${vaccStats.upToDate} ayos`}
            </strong>
            <span className="dash-analytics-kpi-sub">{pregnantCount} buntis · {vaccStats.scheduled} iskedyul</span>
          </button>
        </div>

        {/* Connected Analytics Charts Grid */}
        <div className="sales-analytics-grid">
          {/* Monthly Sales Trend Chart */}
          <div className="sales-analytics-panel dash-analytics-panel">
            <button
              type="button"
              className="sales-analytics-panel-title dash-analytics-panel-btn"
              onClick={() => navigate('/sales')}
            >
              <div>
                <strong>Benta bawat buwan (Huling 6 na buwan)</strong>
                <span>Aktuwal na kita mula sa talaan ng pagbebenta</span>
              </div>
              <TrendingUp size={18} aria-hidden="true" />
            </button>

            {farmData.sales.length === 0 ? (
              <div className="sales-analytics-empty">
                Wala pang naitalang benta para maipakita ang buwanang trend.
              </div>
            ) : (
              <>
              <div className="sales-month-chart" role="img" aria-label="Bar chart ng kabuuang benta sa huling anim na buwan">
                {salesAnalytics.months.map((month) => {
                  const barHeight = salesAnalytics.maxMonthlyRevenue
                    ? Math.max(month.revenue ? 8 : 3, (month.revenue / salesAnalytics.maxMonthlyRevenue) * 100)
                    : 3;
                  const isSelected = selectedSalesMonthKey === month.key;
                  const isPeak = salesAnalytics.maxMonthlyRevenue > 0 && month.revenue === salesAnalytics.maxMonthlyRevenue;
                  return (
                    <div
                      className={`sales-month-column${isSelected ? ' is-selected' : ''}${isPeak ? ' is-peak' : ''}`}
                      key={month.key}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedSalesMonthKey((cur) => (cur === month.key ? null : month.key))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedSalesMonthKey((cur) => (cur === month.key ? null : month.key));
                        }
                      }}
                      title={`${month.label}: ${formatPeso(month.revenue)}, ${month.count} benta`}
                    >
                      <strong className="sales-month-value">{month.revenue ? formatPeso(month.revenue) : '₱0'}</strong>
                      <div className="sales-month-track">
                        <div className={`sales-month-bar${month.revenue === 0 ? ' is-zero' : ''}`} style={{ height: `${barHeight}%` }} />
                      </div>
                      <span>{month.label}</span>
                      <small>{month.count} benta</small>
                    </div>
                  );
                })}
              </div>
              {selectedSalesMonthKey && (() => {
                const picked = salesAnalytics.months.find((m) => m.key === selectedSalesMonthKey);
                if (!picked) return null;
                return (
                  <div className="dash-sales-selected-callout">
                    <span>
                      <strong>{picked.label}</strong>: {formatPeso(picked.revenue)} mula sa <strong>{picked.count}</strong> naibenta
                    </span>
                    <button type="button" className="dash-vaccine-pill" onClick={() => navigate('/sales')}>
                      <span>Buksan ang Benta</span>
                      <ChevronRight size={13} />
                    </button>
                  </div>
                );
              })()}
              </>
            )}
          </div>

          {/* Herd, Health, Vaccination & Inventory Analytics */}
          <div className="sales-analytics-panel dash-analytics-panel">
            <div className="sales-analytics-panel-title">
              <div>
                <strong>Buod ng Kawan at Bukid</strong>
                <span>Pindutin ang bawat kategorya para tingnan ang buong talaan</span>
              </div>
              <Scale size={18} aria-hidden="true" />
            </div>

            <div className="dash-analytics-bars">
              {herdAnalyticsRows.map((row) => (
                <button
                  key={row.key}
                  type="button"
                  className="dash-analytics-row"
                  onClick={() => navigate(row.route)}
                >
                  <div className="sales-species-row-heading">
                    <strong>{row.label}</strong>
                    <span className="sales-species-label-wrap">
                      <span>{row.detail}</span>
                      <span
                        className={`dash-analytics-pct-badge${
                          row.badgeTone === 'danger'
                            ? ' is-danger'
                            : row.badgeTone === 'warn'
                            ? ' is-warn'
                            : ''
                        }`}
                      >
                        {row.badge}
                      </span>
                    </span>
                  </div>
                  <div
                    className="sales-species-track"
                    role="progressbar"
                    aria-label={row.label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(row.pct)}
                  >
                    <div style={{ width: `${Math.min(100, Math.max(0, row.pct))}%`, background: row.color }} />
                    {typeof row.secondPct === 'number' && row.secondPct > 0 && (
                      <div style={{ width: `${Math.min(100, Math.max(0, row.secondPct))}%`, background: '#0284c7' }} />
                    )}
                  </div>
                  {typeof row.secondPct === 'number' && (
                    <div className="dash-analytics-legend">
                      <span><i className="sales-species-dot" style={{ background: row.color }} />{`${goatCount} Kambing`}</span>
                      <span><i className="sales-species-dot" style={{ background: '#0284c7' }} />{`${sheepCount} Tupa`}</span>
                    </div>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
