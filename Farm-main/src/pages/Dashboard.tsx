import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart2,
  Check,
  CheckCircle2,
  ChevronRight,
  Syringe,
} from 'lucide-react';
import { useFarmData } from '../lib/useFarmData';
import { useGateMonitoringSummary } from '../lib/useGateMonitoringSummary';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { GoatIcon } from '../components/layout/GoatIcon';
import { isAnimalActive } from '../lib/animalLifecycle';

function SheepHeadIcon({ size = 24, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 9.5c-1.8-.3-3.2-1.4-3.5-3 .9-.6 2.1-.6 3.2-.2C7.4 4.9 9.5 4 12 4s4.6.9 5.3 2.3c1.1-.4 2.3-.4 3.2.2-.3 1.6-1.7 2.7-3.5 3" />
      <path d="M7.5 10.5c-.4 2.5.4 5.2 2 6.8.7.7 1.6 1.2 2.5 1.2s1.8-.5 2.5-1.2c1.6-1.6 2.4-4.3 2-6.8" />
      <circle cx="9.8" cy="12" r="0.6" fill={color} />
      <circle cx="14.2" cy="12" r="0.6" fill={color} />
      <path d="M10.8 15.2l1.2.8 1.2-.8" />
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
  const currentMortalityRecords = farmData.mortalityRecords.filter((record) => !record.corrected_at);
  const deceasedGoats = currentMortalityRecords.filter(
    (record) => farmData.animals?.find((animal) => animal.id === record.animal_id)?.species === 'Goat',
  ).length;
  const deceasedSheep = currentMortalityRecords.filter(
    (record) => farmData.animals?.find((animal) => animal.id === record.animal_id)?.species === 'Sheep',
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

  const dueSoonCount = activeAnimals.filter(
    (animal) => animal.vaccination_status === 'Due Soon' || animal.vaccination_status === 'Overdue',
  ).length;
  const noVaccineCount = activeAnimals.filter(
    (animal) => !animal.vaccination_status || animal.vaccination_status === 'None',
  ).length;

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
            <h1>Kalagayan ng Bukid</h1>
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

  const healthHeadline = attentionAnimalIds.size === 0 ? 'Maayos' : 'Suriin';
  const healthDetail =
    attentionAnimalIds.size === 0
      ? 'Walang kailangang ingatan'
      : `${attentionAnimalIds.size} kailangang suriin`;

  return (
    <main className="dash-page">
      {/* ── Hero Glass Panel ── */}
      <section className="dash-hero-card">
        <div className="dash-hero-content">
          <h1>Kalagayan ng Bukid</h1>
          <p>Tingnan ang katayuan at mga kailangang asikasuhin para sa iyong mga alaga.</p>
          <button
            type="button"
            className="dash-hero-cta"
            onClick={() => navigate('/animals')}
          >
            <span>Kambing at Tupa</span>
            <ChevronRight size={16} strokeWidth={2.5} />
          </button>
        </div>
      </section>

      {/* ── 2-Column Statistics Grid ── */}
      <section className="dash-stats-grid" aria-label="Buod ng Bukid">
        {/* Card 1: Total Livestock */}
        <button
          type="button"
          className="dash-stat-card is-green"
          onClick={() => navigate('/animals')}
        >
          <span className="dash-stat-icon">
            <GoatIcon size={26} color="currentColor" strokeWidth={2} />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{activeAnimals.length}</div>
            <div className="dash-stat-label">Mga alaga sa bukid</div>
            <div className="dash-stat-sub">
              <BarChart2 size={13} />
              <span>Kambing at Tupa</span>
            </div>
          </div>
        </button>

        {/* Card 2: Health Status */}
        <button
          type="button"
          className="dash-stat-card is-green"
          onClick={() => navigate('/health-screening')}
        >
          <span
            className={`dash-health-check ${attentionAnimalIds.size > 0 ? 'is-warn' : ''}`}
            aria-hidden="true"
          >
            {attentionAnimalIds.size === 0 ? <Check size={14} strokeWidth={3} /> : <AlertTriangle size={13} />}
          </span>
          <span className="dash-stat-icon">
            <AlertTriangle size={24} strokeWidth={2.1} />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{healthHeadline}</div>
            <div className="dash-stat-label">Kalusugan</div>
            <div className="dash-stat-sub">
              <CheckCircle2 size={14} color={attentionAnimalIds.size === 0 ? '#16813F' : '#D97706'} />
              <span>{healthDetail}</span>
            </div>
          </div>
        </button>

        {/* Card 3: Deceased Goats */}
        <button
          type="button"
          className="dash-stat-card is-pink"
          onClick={() => navigate('/mortality')}
        >
          <span className="dash-stat-icon">
            <GoatIcon size={25} color="currentColor" strokeWidth={2} />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{deceasedGoats}</div>
            <div className="dash-stat-label">Namatay na Kambing</div>
          </div>
        </button>

        {/* Card 4: Deceased Sheep */}
        <button
          type="button"
          className="dash-stat-card is-pink"
          onClick={() => navigate('/mortality')}
        >
          <span className="dash-stat-icon">
            <SheepHeadIcon size={25} color="currentColor" />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{deceasedSheep}</div>
            <div className="dash-stat-label">Namatay na Tupa</div>
          </div>
        </button>

        {/* Card 5: Total Mortality (Full-Width) */}
        <button
          type="button"
          className="dash-stat-card is-lavender"
          onClick={() => navigate('/mortality')}
        >
          <span className="dash-stat-icon">
            <Activity size={24} strokeWidth={2.2} />
          </span>
          <div className="dash-stat-body">
            <div className="dash-stat-value">{currentMortalityRecords.length}</div>
            <div className="dash-stat-label">Kabuuang namatay</div>
          </div>
          <ChevronRight size={20} style={{ color: 'var(--alpafarm-text-secondary)', flexShrink: 0 }} />
        </button>
      </section>

      {/* ── Vaccination Glass Panel ── */}
      <section className="dash-vaccine-card" aria-label="Katayuan ng Bakuna">
        <div className="dash-vaccine-header">
          <Syringe size={20} color="#16813F" strokeWidth={2.2} />
          <span>Katayuan ng Bakuna</span>
        </div>

        <div className="dash-vaccine-row">
          <span className="dash-vaccine-label">
            <span className="dash-vaccine-dot is-orange" />
            <span>
              Malapit nang bakunahan{dueSoonCount > 0 ? ` (${dueSoonCount})` : ''}
            </span>
          </span>
          <button
            type="button"
            className="dash-vaccine-pill"
            onClick={() => navigate('/vaccinations')}
          >
            <span>Kailangang tingnan</span>
            <ChevronRight size={14} strokeWidth={2.5} />
          </button>
        </div>

        <div className="dash-vaccine-row">
          <span className="dash-vaccine-label">
            <span className="dash-vaccine-dot is-green" />
            <span>
              Walang tala ng bakuna{noVaccineCount > 0 ? ` (${noVaccineCount})` : ''}
            </span>
          </span>
          <button
            type="button"
            className="dash-vaccine-pill"
            onClick={() => navigate('/vaccinations')}
          >
            <span>Kailangang tingnan</span>
            <ChevronRight size={14} strokeWidth={2.5} />
          </button>
        </div>
      </section>
    </main>
  );
}
