import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  HeartPulse,
  Info,
  Layers,
  Pill,
  Save,
  ShieldAlert,
  Stethoscope,
  Video,
  Camera,
  ChevronDown,
  ChevronUp,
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
import './VetAssessmentCard.css';

export interface VetAssessmentCardProps {
  assessment: VetAssessment;
  onSave?: () => Promise<void>;
  onCreateTreatment?: () => void;
  isSaving?: boolean;
  isSaved?: boolean;
}

const CATEGORY_META: Record<VetSymptomCategory, { label: string; icon: React.ReactNode; color: string }> = {
  eye: { label: 'Mata (Eye)', icon: <Eye size={14} />, color: '#0284c7' },
  nose_mouth: { label: 'Ilong at Bibig (Nose & Mouth)', icon: <Stethoscope size={14} />, color: '#0d9488' },
  skin_coat: { label: 'Balat at Balahibo (Skin & Coat)', icon: <Layers size={14} />, color: '#d97706' },
  body_posture: { label: 'Tindig at Kilos (Posture & Movement)', icon: <HeartPulse size={14} />, color: '#7c3aed' },
  behavioral: { label: 'Pag-uugali (Behavioral)', icon: <Clock size={14} />, color: '#4b5563' },
};

export function VetAssessmentCard({
  assessment,
  onSave,
  onCreateTreatment,
  isSaving = false,
  isSaved = false,
}: VetAssessmentCardProps) {
  const [selectedFrameIndex, setSelectedFrameIndex] = useState<number | null>(null);
  const [showActions, setShowActions] = useState(false);

  const riskBadgeStyle = (risk: VetRiskLevel) => {
    switch (risk) {
      case 'EMERGENCY':
        return { bg: 'rgba(239, 68, 68, 0.15)', border: '#ef4444', text: '#dc2626', icon: <ShieldAlert size={18} /> };
      case 'HIGH RISK':
        return { bg: 'rgba(249, 115, 22, 0.15)', border: '#f97316', text: '#c2410c', icon: <AlertTriangle size={18} /> };
      case 'MODERATE RISK':
        return { bg: 'rgba(234, 179, 8, 0.15)', border: '#eab308', text: '#a16207', icon: <AlertTriangle size={18} /> };
      case 'LOW RISK':
        return { bg: 'rgba(59, 130, 246, 0.12)', border: '#3b82f6', text: '#1d4ed8', icon: <Info size={18} /> };
      case 'NORMAL':
      default:
        return { bg: 'rgba(34, 197, 94, 0.12)', border: '#22c55e', text: '#15803d', icon: <CheckCircle2 size={18} /> };
    }
  };

  const riskStyle = riskBadgeStyle(assessment.riskLevel);

  return (
    <div
      className="vet-assessment-card"
      style={{
        border: `1.5px solid ${riskStyle.border}`,
      }}
    >
      {/* ── Header ── */}
      <div className="vet-card-header">
        <div>
          <div className="vet-card-badges">
            <span
              className="vet-risk-pill"
              style={{
                background: riskStyle.bg,
                color: riskStyle.text,
                border: `1px solid ${riskStyle.border}`,
              }}
            >
              {riskStyle.icon}
              {assessment.riskLevel}
            </span>
            <span className="vet-method-pill">
              {assessment.scanMethod === 'video_scan' ? <Video size={12} /> : <Camera size={12} />}
              {assessment.scanMethod === 'video_scan' ? 'Video Scan' : assessment.scanMethod === 'photo_upload' ? 'Photo' : 'Live Camera'}
            </span>
            <span className="vet-quality-pill">
              Quality: <strong>{assessment.evidenceQuality.toUpperCase()}</strong>
            </span>
          </div>
          <h2 className="vet-card-title">
            AI Veterinary Health Assessment
          </h2>
          <p className="vet-card-subtitle">
            {assessment.species === 'sheep' ? 'Tupa' : assessment.species === 'unknown' ? 'Hindi Matukoy (Unknown)' : 'Kambing'} · <strong>{assessment.animalName}</strong> · {new Date(assessment.scanDate).toLocaleDateString('fil-PH', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </p>
        </div>
      </div>

      {/* ── Insufficient Visual Evidence Alert if any ── */}
      {assessment.evidenceQuality === 'insufficient' && (
        <div className="vet-insufficient-banner">
          <AlertTriangle size={18} style={{ flexShrink: 0 }} />
          <span>
            {assessment.insufficientEvidenceMessage || 'Hindi sapat ang linaw ng kuha. Pakitiyak na maliwanag at malinaw ang camera view.'}
          </span>
        </div>
      )}

      {/* ── Observable Symptoms by Category ── */}
      <div>
        <h3 className="vet-section-heading">
          <Stethoscope size={15} /> Mga Nakikitang Sintomas (Observable Signs)
        </h3>
        {assessment.observedSymptoms.length === 0 ? (
          <div className="vet-clean-state">
            <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
            <span>Walang nakitang abnormal na sintomas sa mga nakalantad na bahagi ng katawan.</span>
          </div>
        ) : (
          <div className="vet-symptoms-grid">
            {assessment.observedSymptoms.map((sym: VetObservedSymptom) => {
              const meta = CATEGORY_META[sym.category] || CATEGORY_META.body_posture;
              return (
                <div key={sym.id} className="vet-symptom-card">
                  <div className="vet-symptom-top">
                    <span className="vet-symptom-cat" style={{ color: meta.color }}>
                      {meta.icon}
                      {meta.label}
                    </span>
                    <span
                      className="vet-symptom-sev"
                      style={{
                        background: sym.severity === 'severe' ? 'rgba(239,68,68,0.15)' : sym.severity === 'moderate' ? 'rgba(245,158,11,0.15)' : 'rgba(59,130,246,0.1)',
                        color: sym.severity === 'severe' ? '#dc2626' : sym.severity === 'moderate' ? '#d97706' : '#2563eb',
                      }}
                    >
                      {sym.severity}
                    </span>
                  </div>
                  <strong className="vet-symptom-name">{sym.tagalog}</strong>
                  {sym.evidenceNotes && (
                    <p className="vet-symptom-notes">{sym.evidenceNotes}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Multi-frame Video Observation Timeline (if present) ── */}
      {assessment.frameObservations && assessment.frameObservations.length > 1 && (
        <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 14 }}>
          <h3 className="vet-section-heading">
            <Video size={15} /> Video Observation Timeline ({assessment.frameObservations.length} frames)
          </h3>
          <div className="vet-timeline-scroll">
            {assessment.frameObservations.map((frame: VetFrameObservation, idx: number) => (
              <button
                key={idx}
                type="button"
                onClick={() => setSelectedFrameIndex(idx)}
                className="vet-timeline-btn"
                style={{
                  border: selectedFrameIndex === idx ? '2px solid #238b45' : '1px solid var(--border, rgba(0,0,0,0.1))',
                  background: selectedFrameIndex === idx ? 'rgba(35,139,69,0.08)' : 'var(--surface-raised, rgba(0,0,0,0.02))',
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
        <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 14 }}>
          <h3 className="vet-section-heading">
            Posibleng Kondisyong Isaalang-alang (Differential Possibilities)
          </h3>
          <div className="vet-conditions-list">
            {assessment.possibleConditions.map((cond: VetPossibleCondition, idx: number) => (
              <div key={idx} className="vet-condition-card">
                <div className="vet-condition-top">
                  <strong className="vet-condition-name">{cond.condition}</strong>
                  <span className="vet-confidence-tag">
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
                    <strong>Kailangang Kumpirmahin:</strong> {cond.missingEvidence.join(', ')}
                  </div>
                )}
                <small style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
                  * Paalala: Visual evaluation lamang ito; kumonsulta sa lisensyadong beterinaryo para sa kumpirmasyon.
                </small>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Recommended Next Actions & Follow-up Monitoring ── */}
      <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 14 }}>
        <h3 className="vet-section-heading">
          Inirerekomendang Susunod na Hakbang (Next Actions)
        </h3>
        <ul className="vet-actions-list">
          {assessment.recommendedNextActions.map((action: string, idx: number) => (
            <li key={idx}>{action}</li>
          ))}
        </ul>

        <div className="vet-followup-box">
          <div className="vet-followup-title">
            <Clock size={14} /> Gabay sa Pagsubaybay (Follow-up Monitoring):
          </div>
          <p className="vet-followup-text">{assessment.followUpInstructions}</p>
          {assessment.followUpDate && (
            <p className="vet-followup-date">
              Nakatakdang muling pagsusuri: <strong>{new Date(assessment.followUpDate).toLocaleDateString('fil-PH', { dateStyle: 'medium' })}</strong>
            </p>
          )}
        </div>
      </div>

      {/* ── Auto-Status & Collapsible Action Buttons ── */}
      <div className="vet-card-footer-wrap">
        <div className="vet-auto-status-row">
          <span className={`vet-autosave-badge ${isSaved ? 'saved' : isSaving ? 'saving' : 'pending'}`}>
            <CheckCircle2 size={14} />
            {isSaved
              ? 'Auto-Saved sa Health History'
              : isSaving
                ? 'Awtomatikong sine-save sa rekord…'
                : 'Handa nang i-save sa rekord'}
          </span>

          <button
            type="button"
            className="vet-toggle-actions-btn"
            onClick={() => setShowActions((prev) => !prev)}
          >
            {showActions ? (
              <>Itago ang Opsyon <ChevronUp size={14} /></>
            ) : (
              <>Higit pang Opsyon <ChevronDown size={14} /></>
            )}
          </button>
        </div>

        {showActions && (
          <div className="vet-card-actions">
            {onSave && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={onSave}
                loading={isSaving}
                disabled={isSaving || isSaved}
                leftIcon={isSaved ? <CheckCircle2 size={15} /> : <Save size={15} />}
              >
                {isSaved ? 'Na-save na sa History' : 'I-save sa Health History'}
              </Button>
            )}

            {onCreateTreatment && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onCreateTreatment}
                leftIcon={<Pill size={15} />}
              >
                Mag-record ng Gamutan
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
