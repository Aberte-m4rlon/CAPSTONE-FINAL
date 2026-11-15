import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  HeartPulse,
  Info,
  Layers,
  MessageSquare,
  Pill,
  Save,
  ShieldAlert,
  Stethoscope,
  Video,
  Camera,
  ChevronRight,
  Sparkles,
} from 'lucide-react';
import type {
  VetAssessment,
  VetRiskLevel,
  VetSymptomCategory,
  VetObservedSymptom,
  VetFrameObservation,
  VetPossibleCondition,
} from '../../../types';
import { Button } from '../../ui/Button';

export interface VetAssessmentCardProps {
  assessment: VetAssessment;
  onSave?: () => Promise<void>;
  onAskAI?: (prompt?: string) => void;
  onCreateTreatment?: () => void;
  isSaving?: boolean;
  isSaved?: boolean;
}

const CATEGORY_META: Record<VetSymptomCategory, { label: string; icon: React.ReactNode; color: string }> = {
  eye: { label: 'Mata (Eye)', icon: <Eye size={15} />, color: '#0284c7' },
  nose_mouth: { label: 'Ilong at Bibig (Nose & Mouth)', icon: <Stethoscope size={15} />, color: '#0d9488' },
  skin_coat: { label: 'Balat at Balahibo (Skin & Coat)', icon: <Layers size={15} />, color: '#d97706' },
  body_posture: { label: 'Tindig at Kilos (Posture & Movement)', icon: <HeartPulse size={15} />, color: '#7c3aed' },
  behavioral: { label: 'Pag-uugali (Behavioral)', icon: <Clock size={15} />, color: '#4b5563' },
};

export function VetAssessmentCard({
  assessment,
  onSave,
  onAskAI,
  onCreateTreatment,
  isSaving = false,
  isSaved = false,
}: VetAssessmentCardProps) {
  const [selectedFrameIndex, setSelectedFrameIndex] = useState<number | null>(null);

  const riskBadgeStyle = (risk: VetRiskLevel) => {
    switch (risk) {
      case 'EMERGENCY':
        return { bg: 'rgba(239, 68, 68, 0.15)', border: '#ef4444', text: '#dc2626', icon: <ShieldAlert size={20} /> };
      case 'HIGH RISK':
        return { bg: 'rgba(249, 115, 22, 0.15)', border: '#f97316', text: '#c2410c', icon: <AlertTriangle size={20} /> };
      case 'MODERATE RISK':
        return { bg: 'rgba(234, 179, 8, 0.15)', border: '#eab308', text: '#a16207', icon: <AlertTriangle size={20} /> };
      case 'LOW RISK':
        return { bg: 'rgba(59, 130, 246, 0.12)', border: '#3b82f6', text: '#1d4ed8', icon: <Info size={20} /> };
      case 'NORMAL':
      default:
        return { bg: 'rgba(34, 197, 94, 0.12)', border: '#22c55e', text: '#15803d', icon: <CheckCircle2 size={20} /> };
    }
  };

  const riskStyle = riskBadgeStyle(assessment.riskLevel);

  return (
    <div
      className="vet-assessment-card"
      style={{
        background: 'var(--surface, #ffffff)',
        border: `1.5px solid ${riskStyle.border}`,
        borderRadius: 16,
        padding: 24,
        boxShadow: '0 8px 30px rgba(0,0,0,0.06)',
        display: 'grid',
        gap: 20,
      }}
    >
      {/* ── Header ── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 10px',
                borderRadius: 20,
                fontSize: 12,
                fontWeight: 800,
                letterSpacing: 0.5,
                background: riskStyle.bg,
                color: riskStyle.text,
                border: `1px solid ${riskStyle.border}`,
              }}
            >
              {riskStyle.icon}
              {assessment.riskLevel}
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '4px 8px',
                borderRadius: 20,
                fontSize: 12,
                fontWeight: 600,
                background: 'rgba(0,0,0,0.05)',
                color: 'var(--text-secondary, #64748b)',
              }}
            >
              {assessment.scanMethod === 'video_scan' ? <Video size={13} /> : <Camera size={13} />}
              {assessment.scanMethod === 'video_scan' ? 'Video Scan' : assessment.scanMethod === 'photo_upload' ? 'Photo Upload' : 'Live Camera'}
            </span>
            <span
              style={{
                fontSize: 12,
                color: 'var(--text-secondary, #64748b)',
                padding: '4px 8px',
                borderRadius: 20,
                background: 'rgba(0,0,0,0.04)',
              }}
            >
              Evidence Quality: <strong>{assessment.evidenceQuality.toUpperCase()}</strong>
            </span>
          </div>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: 'var(--text, #1e293b)' }}>
            AI Veterinary Health Assessment
          </h2>
          <p style={{ margin: '3px 0 0', fontSize: 13, color: 'var(--text-secondary, #64748b)' }}>
            {assessment.species === 'sheep' ? 'Tupa' : assessment.species === 'unknown' ? 'Hindi Matukoy (Unknown Species)' : 'Kambing'} · <strong>{assessment.animalName}</strong> · Petsa: {new Date(assessment.scanDate).toLocaleString('fil-PH')}
          </p>
        </div>
      </div>

      {/* ── Insufficient Visual Evidence Alert if any ── */}
      {assessment.evidenceQuality === 'insufficient' && (
        <div
          style={{
            padding: 14,
            borderRadius: 12,
            background: 'rgba(239, 68, 68, 0.08)',
            border: '1px solid #f87171',
            color: '#b91c1c',
            fontSize: 14,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <AlertTriangle size={20} />
          <span>
            {assessment.insufficientEvidenceMessage || 'Insufficient visual evidence. Please capture another scan with better lighting and a clearer view.'}
          </span>
        </div>
      )}

      {/* ── Observable Symptoms by Category ── */}
      <div>
        <h3 style={{ fontSize: 14, fontWeight: 750, color: 'var(--text, #1e293b)', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Stethoscope size={16} /> Mga Nakikitang Sintomas (Observable Signs)
        </h3>
        {assessment.observedSymptoms.length === 0 ? (
          <div style={{ padding: '12px 16px', borderRadius: 10, background: 'rgba(34,197,94,0.08)', color: '#166534', fontSize: 13 }}>
            Walang nakitang abnormal na sintomas sa mga nakalantad na bahagi ng katawan.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
            {assessment.observedSymptoms.map((sym: VetObservedSymptom) => {
              const meta = CATEGORY_META[sym.category] || CATEGORY_META.body_posture;
              return (
                <div
                  key={sym.id}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: 'var(--surface-raised, rgba(0,0,0,0.02))',
                    border: '1px solid var(--border, rgba(0,0,0,0.08))',
                    display: 'grid',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 700, color: meta.color }}>
                      {meta.icon}
                      {meta.label}
                    </span>
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: 12,
                        textTransform: 'uppercase',
                        background: sym.severity === 'severe' ? 'rgba(239,68,68,0.15)' : sym.severity === 'moderate' ? 'rgba(245,158,11,0.15)' : 'rgba(59,130,246,0.1)',
                        color: sym.severity === 'severe' ? '#dc2626' : sym.severity === 'moderate' ? '#d97706' : '#2563eb',
                      }}
                    >
                      {sym.severity}
                    </span>
                  </div>
                  <strong style={{ fontSize: 14, color: 'var(--text, #1e293b)' }}>{sym.tagalog}</strong>
                  {sym.evidenceNotes && (
                    <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary, #64748b)' }}>{sym.evidenceNotes}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Multi-frame Video Observation Timeline (if present) ── */}
      {assessment.frameObservations && assessment.frameObservations.length > 0 && (
        <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 16 }}>
          <h3 style={{ fontSize: 14, fontWeight: 750, color: 'var(--text, #1e293b)', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Video size={16} /> Video Observation Timeline ({assessment.frameObservations.length} frames)
          </h3>
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 6 }}>
            {assessment.frameObservations.map((frame: VetFrameObservation, idx: number) => (
              <button
                key={idx}
                type="button"
                onClick={() => setSelectedFrameIndex(idx)}
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  border: selectedFrameIndex === idx ? '2px solid #238b45' : '1px solid var(--border, rgba(0,0,0,0.1))',
                  background: selectedFrameIndex === idx ? 'rgba(35,139,69,0.08)' : 'var(--surface-raised, rgba(0,0,0,0.02))',
                  cursor: 'pointer',
                  textAlign: 'left',
                  minWidth: 100,
                  flexShrink: 0,
                }}
              >
                <div style={{ fontSize: 11, fontWeight: 800, color: '#238b45' }}>{frame.timestampLabel}</div>
                <div style={{ fontSize: 11, color: 'var(--text, #1e293b)', marginTop: 2 }}>Frame {idx + 1}</div>
                <div style={{ fontSize: 10, color: 'var(--text-secondary, #64748b)' }}>
                  {frame.symptoms.length > 0 ? `${frame.symptoms.length} sign(s)` : 'Clear'}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Possible Conditions to Consider with Evidence Breakdown ── */}
      {assessment.possibleConditions.length > 0 && (
        <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 16 }}>
          <h3 style={{ fontSize: 14, fontWeight: 750, color: 'var(--text, #1e293b)', marginBottom: 10 }}>
            Posibleng Kondisyong Isaalang-alang (Differential Possibilities)
          </h3>
          <div style={{ display: 'grid', gap: 10 }}>
            {assessment.possibleConditions.map((cond: VetPossibleCondition, idx: number) => (
              <div
                key={idx}
                style={{
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--surface-raised, rgba(0,0,0,0.02))',
                  border: '1px solid var(--border, rgba(0,0,0,0.08))',
                  display: 'grid',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 14, color: 'var(--text, #1e293b)' }}>{cond.condition}</strong>
                  <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 10, background: 'rgba(0,0,0,0.05)', color: 'var(--text-secondary)' }}>
                    {cond.confidenceLevel.toUpperCase()}
                  </span>
                </div>
                {cond.supportingSigns.length > 0 && (
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    <strong>Sinusuportahang Senyales:</strong> {cond.supportingSigns.join(', ')}
                  </div>
                )}
                {cond.missingEvidence.length > 0 && (
                  <div style={{ fontSize: 12, color: '#b45309' }}>
                    <strong>Kailangang Kumpirmahin (Missing Evidence):</strong> {cond.missingEvidence.join(', ')}
                  </div>
                )}
                <small style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
                  * Paalala: Ito ay pansamantalang visual evaluation lamang; hindi klinikal na diagnosis.
                </small>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Recommended Next Actions & Follow-up Monitoring ── */}
      <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 16 }}>
        <h3 style={{ fontSize: 14, fontWeight: 750, color: 'var(--text, #1e293b)', marginBottom: 8 }}>
          Inirerekomendang Susunod na Hakbang (Next Actions)
        </h3>
        <ul style={{ margin: '0 0 12px 18px', padding: 0, fontSize: 13, color: 'var(--text, #1e293b)', display: 'grid', gap: 4 }}>
          {assessment.recommendedNextActions.map((action: string, idx: number) => (
            <li key={idx}>{action}</li>
          ))}
        </ul>

        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(35,139,69,0.06)', border: '1px solid rgba(35,139,69,0.15)', fontSize: 13 }}>
          <strong style={{ color: '#238b45', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
            <Clock size={15} /> Gabay sa Pagsubaybay (Follow-up Monitoring):
          </strong>
          <p style={{ margin: 0, color: 'var(--text, #1e293b)' }}>{assessment.followUpInstructions}</p>
          {assessment.followUpDate && (
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
              Nakatakdang muling pagsusuri: <strong>{new Date(assessment.followUpDate).toLocaleDateString('fil-PH', { dateStyle: 'medium' })}</strong>
            </p>
          )}
        </div>
      </div>

      {/* ── Action Buttons ── */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 16 }}>
        {onSave && (
          <Button
            type="button"
            variant="primary"
            onClick={onSave}
            loading={isSaving}
            disabled={isSaving || isSaved}
            leftIcon={isSaved ? <CheckCircle2 size={16} /> : <Save size={16} />}
          >
            {isSaved ? 'Na-save na sa History' : 'I-save sa Health History'}
          </Button>
        )}

        {onCreateTreatment && assessment.riskLevel !== 'NORMAL' && (
          <Button
            type="button"
            variant="secondary"
            onClick={onCreateTreatment}
            leftIcon={<Pill size={16} />}
          >
            Mag-record ng Gamutan
          </Button>
        )}

        {onAskAI && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => onAskAI(`Ano ang dapat kong gawin para sa resulta na ${assessment.riskLevel} kay ${assessment.animalName}?`)}
            leftIcon={<Sparkles size={16} />}
          >
            Tanungin ang AI Vet
          </Button>
        )}
      </div>
    </div>
  );
}
