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
  VetAssessmentStatus,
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
  onStartVideoConfirmation?: () => void;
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
  onStartVideoConfirmation,
  isSaving = false,
  isSaved = false,
}: VetAssessmentCardProps) {
  const [selectedFrameIndex, setSelectedFrameIndex] = useState<number | null>(null);
  const [showActions, setShowActions] = useState(false);
  const [showEvidenceDetails, setShowEvidenceDetails] = useState(false);

  const statusPillStyle = (status?: VetAssessmentStatus) => {
    switch (status) {
      case 'URGENT VETERINARY ATTENTION':
        return { bg: 'rgba(239, 68, 68, 0.16)', color: '#dc2626', border: 'rgba(239, 68, 68, 0.4)' };
      case 'FINDINGS CONSISTENT WITH':
        return { bg: 'rgba(249, 115, 22, 0.14)', color: '#c2410c', border: 'rgba(249, 115, 22, 0.35)' };
      case 'ADDITIONAL PHOTO REQUIRED':
      case 'ADDITIONAL VIDEO REQUIRED':
      case 'MORE EVIDENCE NEEDED':
      case 'ADDITIONAL EVIDENCE NEEDED':
        return { bg: 'rgba(234, 179, 8, 0.14)', color: '#a16207', border: 'rgba(234, 179, 8, 0.35)' };
      case 'NOT SUPPORTED BY CURRENT EVIDENCE':
      case 'NORMAL OBSERVATIONS':
        return { bg: 'rgba(34, 197, 94, 0.12)', color: '#15803d', border: 'rgba(34, 197, 94, 0.3)' };
      case 'POSSIBLE CONDITION':
      default:
        return { bg: 'rgba(59, 130, 246, 0.12)', color: '#1d4ed8', border: 'rgba(59, 130, 246, 0.3)' };
    }
  };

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
  const overallStatusStyle = statusPillStyle(assessment.assessmentStatus);
  const initialPhotoSrc = assessment.initialCapturedPhoto || assessment.imageUrl || null;
  const initialObsList = assessment.initialObservations && assessment.initialObservations.length > 0
    ? assessment.initialObservations
    : assessment.initialMovementObservations || [];
  const hasAdditionalRequired = (assessment.requiredEvidence?.length ?? 0) > 0;
  const needsEvidenceConfirmation =
    !assessment.isFinalAssessment &&
    (hasAdditionalRequired ||
      (assessment.possibleConditions.length > 0 &&
        (!assessment.isVideoReassessment ||
          assessment.assessmentStatus === 'ADDITIONAL EVIDENCE NEEDED' ||
          assessment.assessmentStatus === 'ADDITIONAL PHOTO REQUIRED' ||
          assessment.assessmentStatus === 'ADDITIONAL VIDEO REQUIRED' ||
          assessment.assessmentStatus === 'MORE EVIDENCE NEEDED')));

  const renderSymptomCards = (list: VetObservedSymptom[]) => (
    <div className="vet-symptoms-grid">
      {list.map((sym: VetObservedSymptom) => {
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
  );

  return (
    <div
      className="vet-assessment-card"
      style={{
        border: `1.5px solid ${riskStyle.border}`,
      }}
    >
      {/* ── Immediate Emergency Banner (Never blocked by video recording) ── */}
      {(assessment.riskLevel === 'EMERGENCY' ||
        assessment.assessmentStatus === 'URGENT VETERINARY ATTENTION' ||
        assessment.vetExaminationRecommended === 'urgent') && (
        <div className="vet-emergency-banner" role="alert">
          <ShieldAlert size={22} style={{ flexShrink: 0 }} />
          <div>
            <strong>URGENT VETERINARY CARE RECOMMENDED</strong>
            <p>
              May nakitang malubhang senyales (tulad ng hirap sa paghinga, pagkahilo/panghihina, o hindi makatayo). Tumawag o magpatingin agad sa lisensyadong beterinaryo — huwag nang hintaying matapos ang video recording.
            </p>
          </div>
        </div>
      )}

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
            {assessment.assessmentStatus && (
              <span
                className="vet-status-pill"
                style={{
                  background: overallStatusStyle.bg,
                  color: overallStatusStyle.color,
                  border: `1px solid ${overallStatusStyle.border}`,
                }}
              >
                {assessment.assessmentStatus}
              </span>
            )}
            <span className="vet-method-pill">
              {assessment.isFinalAssessment || assessment.isVideoReassessment || assessment.scanMethod === 'video_scan' ? <Video size={12} /> : <Camera size={12} />}
              {assessment.isFinalAssessment
                ? 'Final Evidence Assessment'
                : assessment.isVideoReassessment
                  ? 'Evidence Reassessment'
                  : assessment.scanMethod === 'video_scan'
                    ? 'Video Scan'
                    : assessment.scanMethod === 'photo_upload'
                      ? 'Photo Evidence'
                      : 'Auto-Captured Photo'}
            </span>
            <span className="vet-quality-pill">
              Quality: <strong>{assessment.evidenceQuality.toUpperCase()}</strong>
            </span>
            {typeof assessment.aiConfidence === 'number' && (
              <span className="vet-quality-pill">
                AI Confidence: <strong>{assessment.aiConfidence}%</strong>
              </span>
            )}
          </div>
          <h2 className="vet-card-title">
            {assessment.isFinalAssessment
              ? 'Final AI Veterinary Assessment'
              : assessment.isVideoReassessment
                ? 'Updated Veterinary Assessment (Evidence-Verified)'
                : 'Initial AI Veterinary Assessment'}
          </h2>
          <p className="vet-card-subtitle">
            Confirmed Species: <strong>{assessment.species === 'sheep'
              ? 'Tupa (Sheep)'
              : assessment.species === 'unsupported'
                ? 'Hindi Suportadong Uri (Unsupported)'
                : assessment.species === 'unknown'
                  ? 'Hindi Matukoy (Unknown)'
                  : 'Kambing (Goat)'}</strong> · <strong>{assessment.animalName}</strong> · {new Date(assessment.scanDate).toLocaleDateString('fil-PH', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            {assessment.videoDurationSec ? ` · ${assessment.videoDurationSec}s Video` : ''}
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

      {/* ── Collapsible Longer Explanation, Captured Evidence & Timeline ── */}
      {(assessment.explanation ||
        initialPhotoSrc ||
        initialObsList.length > 0 ||
        (assessment.evidenceCollected && assessment.evidenceCollected.length > 0) ||
        (assessment.videoAnalysisFindings && assessment.videoAnalysisFindings.length > 0) ||
        (assessment.frameObservations && assessment.frameObservations.length > 1)) && (
        <div className="vet-collapsible-details">
          <button
            type="button"
            className="vet-details-toggle-btn"
            onClick={() => setShowEvidenceDetails((prev) => !prev)}
          >
            <span>
              {showEvidenceDetails ? 'Itago ang Paliwanag at Nakolektang Ebidensya' : 'Tingnan ang Paliwanag at Nakolektang Ebidensya'}
            </span>
            {showEvidenceDetails ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>

          {showEvidenceDetails && (
            <div className="vet-details-body">
              {assessment.explanation && (
                <div className="vet-explanation-box">
                  <strong>Paliwanag ng Pagsusuri:</strong> {assessment.explanation}
                </div>
              )}

              {(initialPhotoSrc ||
                initialObsList.length > 0 ||
                (assessment.evidenceCollected && assessment.evidenceCollected.length > 0) ||
                (assessment.videoAnalysisFindings && assessment.videoAnalysisFindings.length > 0)) && (
                <div className="vet-movement-summary-grid">
                  {initialPhotoSrc && (
                    <div className="vet-mini-section vet-initial-photo-card">
                      <h4>Unang Nakuhang Larawan (Initial Captured Photo)</h4>
                      <img
                        src={initialPhotoSrc}
                        alt="Initial captured animal photo"
                        className="vet-evidence-thumb-main"
                      />
                    </div>
                  )}
                  {initialObsList.length > 0 && (
                    <div className="vet-mini-section">
                      <h4>Mga Paunang Obserbasyon (Initial Observations)</h4>
                      <ul>
                        {initialObsList.map((obs, idx) => (
                          <li key={idx}>{obs}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {assessment.evidenceCollected && assessment.evidenceCollected.length > 0 && (
                    <div className="vet-mini-section">
                      <h4>Nakolektang Dagdag na Larawan at Video Evidence</h4>
                      <div className="vet-collected-media-grid">
                        {assessment.evidenceCollected.map((ev, idx) => (
                          <div key={idx} className="vet-collected-media-item">
                            <div className="vet-collected-media-head">
                              <span className={`vet-media-badge ${ev.captureFormat === 'photo' ? 'photo' : 'video'}`}>
                                {ev.captureFormat === 'photo' ? <Camera size={11} /> : <Video size={11} />}
                                {ev.captureFormat === 'photo' ? 'PHOTO' : 'VIDEO'}
                              </span>
                              <strong>{ev.title}</strong>
                            </div>
                            {ev.previewUrl && ev.captureFormat === 'photo' && (
                              <img src={ev.previewUrl} alt={ev.title} className="vet-collected-thumb" />
                            )}
                            {ev.captureFormat === 'video' && (
                              <span className="vet-collected-meta">
                                {ev.durationSec ? `${ev.durationSec}s` : '15–30s'} · {ev.frameCount || 6} analyzed frames
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {assessment.videoAnalysisFindings && assessment.videoAnalysisFindings.length > 0 && (
                    <div className="vet-mini-section">
                      <h4>Resulta ng AI Video Analysis (Video Findings)</h4>
                      <ul>
                        {assessment.videoAnalysisFindings.map((f, idx) => (
                          <li key={idx}>{f}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {assessment.isVideoReassessment && assessment.initialObservedSymptoms && assessment.initialObservedSymptoms.length > 0 && (
                <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 10 }}>
                  <h3 className="vet-section-heading">
                    <Camera size={15} /> Paunang Nakitang Sintomas (Initial Screening)
                  </h3>
                  {renderSymptomCards(assessment.initialObservedSymptoms)}
                </div>
              )}

              {assessment.frameObservations && assessment.frameObservations.length > 1 && (
                <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 10 }}>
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
            </div>
          )}
        </div>
      )}

      {/* ── Observable Symptoms / Video-Confirmed Findings ── */}
      <div>
        <h3 className="vet-section-heading">
          {assessment.isVideoReassessment ? <Video size={15} /> : <Stethoscope size={15} />}
          {assessment.isVideoReassessment ? ' Mga Nakumpirmang Obserbasyon (Confirmed Findings)' : ' Mga Nakikitang Sintomas (Observable Signs)'}
        </h3>
        {assessment.observedSymptoms.length === 0 ? (
          <div className="vet-clean-state">
            <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
            <span>Walang nakitang abnormal na sintomas sa mga nakalantad na bahagi ng katawan.</span>
          </div>
        ) : (
          renderSymptomCards(assessment.observedSymptoms)
        )}
      </div>

      {/* ── Possible Conditions to Consider with Mandatory Video Confirmation ── */}
      {assessment.possibleConditions.length > 0 && (
        <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 14 }}>
          <div className="vet-diff-header">
            <h3 className="vet-section-heading" style={{ margin: 0 }}>
              Differential Possibilities (Hindi Kumpirmadong Diagnosis)
            </h3>
          </div>
          <div className="vet-conditions-list" style={{ marginTop: 10 }}>
            {assessment.possibleConditions.map((cond: VetPossibleCondition, idx: number) => {
              const condBadge = statusPillStyle(cond.status || assessment.assessmentStatus || 'POSSIBLE CONDITION');
              return (
                <div key={idx} className="vet-condition-card">
                  <div className="vet-condition-top">
                    <strong className="vet-condition-name">{cond.condition}</strong>
                    <span
                      className="vet-confidence-tag"
                      style={{
                        background: condBadge.bg,
                        color: condBadge.color,
                        border: `1px solid ${condBadge.border}`,
                        fontWeight: 800,
                      }}
                    >
                      {cond.status || assessment.assessmentStatus || 'POSSIBLE CONDITION'}
                    </span>
                  </div>
                  {cond.supportingSigns.length > 0 && (
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      <strong>Observed signs:</strong> {cond.supportingSigns.join(', ')}
                    </div>
                  )}
                  {cond.additionalAssessmentRequired && cond.additionalAssessmentRequired.length > 0 && (
                    <div className="vet-additional-req-box">
                      <strong>Additional assessment required:</strong>
                      <ul>
                        {cond.additionalAssessmentRequired.map((req, rIdx) => (
                          <li key={rIdx}>{req}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {cond.missingEvidence.length > 0 && (
                    <div style={{ fontSize: 12, color: '#b45309' }}>
                      <strong>Kailangang Kumpirmahin ng Vet:</strong> {cond.missingEvidence.join(', ')}
                    </div>
                  )}
                  <small style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
                    * Paalala: Provisional visual evaluation lamang ito at hindi kumpirmadong clinical diagnosis.
                  </small>
                </div>
              );
            })}
          </div>

          {onStartVideoConfirmation && needsEvidenceConfirmation && (
            <div className="vet-video-confirm-cta">
              <div className="cta-copy">
                <strong>Kailangan ng Karagdagang Visual Evidence (Photo / 15–30s Video)</strong>
                <span>Sundin ang gabay ng AI sa pagkuha ng larawan ng mata/ilong/balat o video ng paghinga at paglakad para sa final assessment.</span>
              </div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={onStartVideoConfirmation}
                leftIcon={<Camera size={16} />}
              >
                Simulan ang Guided Evidence Capture
              </Button>
            </div>
          )}
        </div>
      )}

      {/* ── Recommended Next Actions, Vet Necessity & Follow-up Monitoring ── */}
      <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          <h3 className="vet-section-heading" style={{ margin: 0 }}>
            Inirerekomendang Susunod na Hakbang (Next Actions)
          </h3>
          <span
            className="vet-exam-necessity-pill"
            style={{
              background: assessment.vetExaminationRecommended === 'urgent' || assessment.vetExaminationRecommended === 'yes'
                ? 'rgba(239, 68, 68, 0.12)' : 'rgba(34, 197, 94, 0.1)',
              color: assessment.vetExaminationRecommended === 'urgent' || assessment.vetExaminationRecommended === 'yes'
                ? '#dc2626' : '#15803d',
            }}
          >
            Vet Exam: {assessment.vetExaminationRecommended === 'urgent' ? 'URGENT REQUIRED'
              : assessment.vetExaminationRecommended === 'yes' ? 'RECOMMENDED'
              : assessment.vetExaminationRecommended === 'no' ? 'NOT NEEDED NOW' : 'MONITORING ONLY'}
          </span>
        </div>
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

      {/* ── Manual Save Button & Collapsible Extra Options ── */}
      {assessment.evidenceQuality !== 'insufficient' && (
        <div className="vet-card-footer-wrap">
          <div className="vet-auto-status-row">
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
                {isSaved ? 'Na-save na sa Health History' : 'I-save sa Health History'}
              </Button>
            )}

            {onCreateTreatment && (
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
            )}
          </div>

          {showActions && onCreateTreatment && (
            <div className="vet-card-actions">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onCreateTreatment}
                leftIcon={<Pill size={15} />}
              >
                Mag-record ng Gamutan
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
