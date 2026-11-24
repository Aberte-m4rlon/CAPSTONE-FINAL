import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  HeartPulse,
  Leaf,
  LineChart,
  Sprout,
  Syringe,
  TrendingUp,
} from 'lucide-react';
import { useFarmData } from '../lib/useFarmData';
import { useGateMonitoringSummary } from '../lib/useGateMonitoringSummary';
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

export function Dashboard() {
  const farmData = useFarmData();
  const gate = useGateMonitoringSummary();
  const navigate = useNavigate();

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
              Kalagayan <span>ng Bukid</span>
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

  const needsCheck = attentionAnimalIds.size > 0;
  const healthHeadline = needsCheck ? 'Suriin' : 'Maayos';
  const healthDetail = needsCheck
    ? `${attentionAnimalIds.size} kailangang suriin`
    : 'Walang kailangang suriin';

  return (
    <main className="dash-page">
      {/* ── Hero Banner matching Reference Image ── */}
      <section className="dash-hero-card">
        <div className="dash-hero-content">
          <h1>
            Kalagayan <span>ng Bukid</span>
            <Sprout size={26} className="dash-hero-sprout" aria-hidden="true" />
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
          <svg className="dash-card-deco-bars" viewBox="0 0 96 64" fill="currentColor" aria-hidden="true">
            <rect x="6" y="42" width="10" height="22" rx="4" />
            <rect x="24" y="34" width="10" height="30" rx="4" />
            <rect x="42" y="25" width="10" height="39" rx="4" />
            <rect x="60" y="16" width="10" height="48" rx="4" />
            <rect x="78" y="6" width="10" height="58" rx="4" />
          </svg>
          <span className="dash-card-arrow" aria-hidden="true">
            <ChevronRight size={14} strokeWidth={2.8} />
          </span>
        </button>

        {/* Card 2: Health Status */}
        <button
          type="button"
          className={`dash-stat-card ${needsCheck ? 'is-pink' : 'is-green'}`}
          onClick={() => navigate('/health-screening')}
        >
          <span className="dash-stat-icon">
            <AlertTriangle size={26} strokeWidth={2.2} />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{healthHeadline}</div>
            <div className="dash-stat-label">Kalusugan</div>
            <div className="dash-stat-sub">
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
          className={`dash-stat-card ${deceasedGoats > 0 ? 'is-pink' : 'is-green'}`}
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
          className={`dash-stat-card ${deceasedSheep > 0 ? 'is-pink' : 'is-green'}`}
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
          className={`dash-stat-card ${currentMortalityRecords.length > 0 ? 'is-pink' : 'is-green'}`}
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
              d="M0 68C95 36 165 82 260 54C355 26 430 14 520 42C560 54 585 40 600 28V90H0V68Z"
              fill="currentColor"
            />
          </svg>
          <span className="dash-card-arrow" aria-hidden="true">
            <ChevronRight size={14} strokeWidth={2.8} />
          </span>
        </button>
      </section>
    </main>
  );
}
