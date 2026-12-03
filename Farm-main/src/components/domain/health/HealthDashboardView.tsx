import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Filter,
  HeartPulse,
  Info,
  Search,
  ShieldAlert,
  Stethoscope,
  TrendingUp,
  UserCheck,
  Video,
  Camera,
  ChevronRight,
} from 'lucide-react';
import type { Animal } from '../../../types';
import { Button } from '../../ui/Button';

export interface HealthDashboardViewProps {
  animals: Animal[];
  screenings: any[];
  onSelectAnimalForScan: (animalId: string) => void;
  onOpenVetChat: (animalId: string) => void;
}

export function HealthDashboardView({
  animals,
  screenings,
  onSelectAnimalForScan,
  onOpenVetChat,
}: HealthDashboardViewProps) {
  const navigate = useNavigate();

  // Filters state
  const [speciesFilter, setSpeciesFilter] = useState<'all' | 'goat' | 'sheep'>('all');
  const [riskFilter, setRiskFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Map latest screening per animal by created_at timestamp
  const latestScreeningByAnimal = useMemo(() => {
    const map = new Map<string, any>();
    for (const scan of screenings) {
      if (!scan?.animal_id) continue;
      const existing = map.get(scan.animal_id);
      if (!existing) {
        map.set(scan.animal_id, scan);
      } else {
        const curTs = Date.parse(scan.created_at || '') || 0;
        const prevTs = Date.parse(existing.created_at || '') || 0;
        if (curTs >= prevTs) {
          map.set(scan.animal_id, scan);
        }
      }
    }
    return map;
  }, [screenings]);

  // Statistics
  const stats = useMemo(() => {
    let normal = 0;
    let lowRisk = 0;
    let modRisk = 0;
    let highRisk = 0;
    let emergency = 0;
    let pendingFollowUp = 0;
    let pendingVetReview = 0;

    const now = new Date();
    const todayStr = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().split('T')[0];

    animals.forEach((animal) => {
      const scan = latestScreeningByAnimal.get(animal.id);
      if (!scan) {
        normal += 1;
        return;
      }

      const risk = (scan.risk_level || (scan.visible_status === 'attention' ? 'HIGH RISK' : scan.visible_status === 'watch' ? 'MODERATE RISK' : 'NORMAL')).toUpperCase();
      if (risk === 'EMERGENCY') emergency += 1;
      else if (risk === 'HIGH RISK') highRisk += 1;
      else if (risk === 'MODERATE RISK') modRisk += 1;
      else if (risk === 'LOW RISK') lowRisk += 1;
      else normal += 1;

      const followUpDate = scan.follow_up_date || scan.indicators?.follow_up_date || null;
      if (typeof followUpDate === 'string' && followUpDate && followUpDate <= todayStr) {
        pendingFollowUp += 1;
      }
      if (scan.vet_review_status === 'pending' || risk === 'HIGH RISK' || risk === 'EMERGENCY') {
        pendingVetReview += 1;
      }
    });

    return {
      total: animals.length,
      normal,
      lowRisk,
      modRisk,
      highRisk,
      emergency,
      pendingFollowUp,
      pendingVetReview,
    };
  }, [animals, latestScreeningByAnimal]);

  // Filtered rows
  const filteredAnimals = useMemo(() => {
    return animals.filter((animal) => {
      // Species filter
      if (speciesFilter === 'goat' && animal.species?.toLowerCase() !== 'goat' && !animal.species?.toLowerCase().includes('kambing')) return false;
      if (speciesFilter === 'sheep' && animal.species?.toLowerCase() !== 'sheep' && !animal.species?.toLowerCase().includes('tupa')) return false;

      const scan = latestScreeningByAnimal.get(animal.id);
      const risk = scan ? (scan.risk_level || (scan.visible_status === 'attention' ? 'HIGH RISK' : scan.visible_status === 'watch' ? 'MODERATE RISK' : 'NORMAL')).toUpperCase() : 'NORMAL';

      // Risk filter
      if (riskFilter !== 'all') {
        if (riskFilter === 'attention' && !['HIGH RISK', 'EMERGENCY'].includes(risk)) return false;
        if (riskFilter === 'watch' && !['MODERATE RISK', 'LOW RISK'].includes(risk)) return false;
        if (riskFilter === 'normal' && risk !== 'NORMAL') return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const tag = String(animal.eartag_number || animal.tag_id || '').toLowerCase();
        const name = (animal.name || '').toLowerCase();
        if (!tag.includes(q) && !name.includes(q)) return false;
      }

      return true;
    });
  }, [animals, latestScreeningByAnimal, speciesFilter, riskFilter, searchQuery]);

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      {/* ── Summary Stat Cards ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        <div style={{ padding: 16, borderRadius: 14, background: 'var(--surface, #ffffff)', border: '1px solid var(--border, rgba(0,0,0,0.08))', boxShadow: '0 2px 8px rgba(0,0,0,0.03)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary, #64748b)' }}>Monitored Animals</div>
          <div style={{ fontSize: 26, fontWeight: 850, color: 'var(--text, #1e293b)', marginTop: 4 }}>{stats.total}</div>
          <small style={{ color: 'var(--text-secondary)', fontSize: 11 }}>Aktibong Kambing at Tupa</small>
        </div>

        <div style={{ padding: 16, borderRadius: 14, background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.2)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#166534', display: 'flex', alignItems: 'center', gap: 4 }}>
            <CheckCircle2 size={14} /> Normal (Maayos)
          </div>
          <div style={{ fontSize: 26, fontWeight: 850, color: '#15803d', marginTop: 4 }}>{stats.normal}</div>
          <small style={{ color: '#166534', fontSize: 11 }}>Walang nakitang sintomas</small>
        </div>

        <div style={{ padding: 16, borderRadius: 14, background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.2)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#a16207', display: 'flex', alignItems: 'center', gap: 4 }}>
            <AlertTriangle size={14} /> Moderate / Low Risk
          </div>
          <div style={{ fontSize: 26, fontWeight: 850, color: '#854d0e', marginTop: 4 }}>{stats.lowRisk + stats.modRisk}</div>
          <small style={{ color: '#a16207', fontSize: 11 }}>Kailangang subaybayan</small>
        </div>

        <div style={{ padding: 16, borderRadius: 14, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#b91c1c', display: 'flex', alignItems: 'center', gap: 4 }}>
            <ShieldAlert size={14} /> High Risk / Emergency
          </div>
          <div style={{ fontSize: 26, fontWeight: 850, color: '#dc2626', marginTop: 4 }}>{stats.highRisk + stats.emergency}</div>
          <small style={{ color: '#b91c1c', fontSize: 11 }}>Kailangan ng Beterinaryo</small>
        </div>

        <div style={{ padding: 16, borderRadius: 14, background: 'rgba(124,58,237,0.08)', border: '1px solid rgba(124,58,237,0.2)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#6d28d9', display: 'flex', alignItems: 'center', gap: 4 }}>
            <Clock size={14} /> Pending Follow-up
          </div>
          <div style={{ fontSize: 26, fontWeight: 850, color: '#7c3aed', marginTop: 4 }}>{stats.pendingFollowUp}</div>
          <small style={{ color: '#6d28d9', fontSize: 11 }}>Nakatakdang re-scan</small>
        </div>
      </div>

      {/* ── Filters Toolbar ── */}
      <div
        style={{
          display: 'flex',
          gap: 12,
          flexWrap: 'wrap',
          alignItems: 'center',
          padding: '12px 16px',
          borderRadius: 12,
          background: 'var(--surface, #ffffff)',
          border: '1px solid var(--border, rgba(0,0,0,0.08))',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 200 }}>
          <Search size={16} color="var(--text-secondary)" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Hanapin ayon sa pangalan o ear tag..."
            style={{
              width: '100%',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: 14,
              color: 'var(--text)',
            }}
          />
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>Uri:</span>
          <select
            value={speciesFilter}
            onChange={(e) => setSpeciesFilter(e.target.value as any)}
            style={{
              padding: '6px 10px',
              borderRadius: 8,
              border: '1px solid var(--border, rgba(0,0,0,0.15))',
              background: 'var(--surface)',
              color: 'var(--text)',
              fontSize: 13,
            }}
          >
            <option value="all">Lahat (All Species)</option>
            <option value="goat">Kambing (Goats)</option>
            <option value="sheep">Tupa (Sheep)</option>
          </select>

          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', marginLeft: 8 }}>Risk Level:</span>
          <select
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value)}
            style={{
              padding: '6px 10px',
              borderRadius: 8,
              border: '1px solid var(--border, rgba(0,0,0,0.15))',
              background: 'var(--surface)',
              color: 'var(--text)',
              fontSize: 13,
            }}
          >
            <option value="all">Lahat ng Antas</option>
            <option value="attention">Mataas / Emergency (High Risk)</option>
            <option value="watch">Bantayan (Moderate / Low Risk)</option>
            <option value="normal">Normal (Maayos)</option>
          </select>
        </div>
      </div>

      {/* ── Monitored Animals Table / Card List ── */}
      <div
        style={{
          background: 'var(--surface, #ffffff)',
          border: '1px solid var(--border, rgba(0,0,0,0.08))',
          borderRadius: 14,
          overflow: 'hidden',
          boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
        }}
      >
        <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border, rgba(0,0,0,0.08))', fontWeight: 800, fontSize: 15, color: 'var(--text)' }}>
          Talaan ng Kalusugan ng mga Hayop ({filteredAnimals.length})
        </div>

        {filteredAnimals.length === 0 ? (
          <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
            Walang hayop na tumutugma sa napiling filter.
          </div>
        ) : (
          <div style={{ display: 'grid' }}>
            {filteredAnimals.map((animal) => {
              const scan = latestScreeningByAnimal.get(animal.id);
              const risk = scan ? (scan.risk_level || (scan.visible_status === 'attention' ? 'HIGH RISK' : scan.visible_status === 'watch' ? 'MODERATE RISK' : 'NORMAL')).toUpperCase() : 'NORMAL';
              const isAttention = risk === 'HIGH RISK' || risk === 'EMERGENCY';
              const isWatch = risk === 'MODERATE RISK' || risk === 'LOW RISK';

              return (
                <div
                  key={animal.id}
                  style={{
                    padding: '14px 18px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 12,
                    borderBottom: '1px solid var(--border, rgba(0,0,0,0.06))',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 220 }}>
                    <div
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        background: isAttention ? 'rgba(239,68,68,0.1)' : isWatch ? 'rgba(234,179,8,0.1)' : 'rgba(34,197,94,0.1)',
                        color: isAttention ? '#dc2626' : isWatch ? '#a16207' : '#15803d',
                        display: 'grid',
                        placeItems: 'center',
                        fontWeight: 800,
                        fontSize: 14,
                      }}
                    >
                      {isAttention ? <AlertTriangle size={20} /> : isWatch ? <HeartPulse size={20} /> : <CheckCircle2 size={20} />}
                    </div>

                    <div>
                      <strong style={{ fontSize: 15, color: 'var(--text, #1e293b)' }}>{animal.name}</strong>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {animal.species === 'Sheep' ? 'Tupa' : 'Kambing'} · Tag #{animal.eartag_number || animal.tag_id || '—'}
                      </div>
                    </div>
                  </div>

                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div style={{ fontSize: 13, color: 'var(--text)' }}>
                      {scan?.observed_concern ? (
                        <span><strong>Napansin:</strong> {scan.observed_concern}</span>
                      ) : (
                        <span style={{ color: 'var(--text-secondary)' }}>Walang naitalang abnormal na senyales</span>
                      )}
                    </div>
                    {scan?.created_at && (
                      <small style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
                        Huling scan: {new Date(scan.created_at).toLocaleDateString('fil-PH', { dateStyle: 'medium' })}
                      </small>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span
                      style={{
                        padding: '4px 10px',
                        borderRadius: 20,
                        fontSize: 11,
                        fontWeight: 800,
                        background: isAttention ? 'rgba(239,68,68,0.12)' : isWatch ? 'rgba(234,179,8,0.12)' : 'rgba(34,197,94,0.12)',
                        color: isAttention ? '#b91c1c' : isWatch ? '#a16207' : '#15803d',
                      }}
                    >
                      {risk}
                    </span>

                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onSelectAnimalForScan(animal.id)}
                      leftIcon={<Camera size={14} />}
                    >
                      I-scan
                    </Button>

                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => navigate(`/animals/${animal.id}`)}
                    >
                      Profile
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
