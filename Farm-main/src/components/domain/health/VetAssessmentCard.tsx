import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  PackageCheck,
  Pill,
  Save,
  ShieldAlert,
  Camera,
  HeartPulse,
} from 'lucide-react';
import type {
  InventoryItem,
  VetAssessment,
  VetRiskLevel,
  VetObservedSymptom,
  VetPossibleCondition,
} from '../../../types';
import { buildDiseaseCarePlan } from '../../../lib/healthMedicationAdvisor';
import { Button } from '../../ui/Button';
import './VetAssessmentCard.css';

export interface VetAssessmentCardProps {
  assessment: VetAssessment;
  inventoryItems?: InventoryItem[];
  onSave?: () => Promise<void>;
  onCreateTreatment?: () => void;
  onStartVideoConfirmation?: () => void;
  isSaving?: boolean;
  isSaved?: boolean;
}

export function VetAssessmentCard({
  assessment,
  inventoryItems = [],
  onSave,
  onCreateTreatment,
  onStartVideoConfirmation,
  isSaving = false,
  isSaved = false,
}: VetAssessmentCardProps) {
  const [showFullDetails, setShowFullDetails] = useState(false);
  const carePlan = useMemo(
    () => buildDiseaseCarePlan(assessment, inventoryItems),
    [assessment, inventoryItems],
  );

  const riskBadgeStyle = (risk: VetRiskLevel) => {
    switch (risk) {
      case 'EMERGENCY':
        return { bg: 'rgba(239, 68, 68, 0.15)', border: '#ef4444', text: '#dc2626', icon: <ShieldAlert size={16} /> };
      case 'HIGH RISK':
        return { bg: 'rgba(249, 115, 22, 0.15)', border: '#f97316', text: '#c2410c', icon: <AlertTriangle size={16} /> };
      case 'MODERATE RISK':
        return { bg: 'rgba(234, 179, 8, 0.15)', border: '#eab308', text: '#a16207', icon: <AlertTriangle size={16} /> };
      case 'LOW RISK':
        return { bg: 'rgba(59, 130, 246, 0.12)', border: '#3b82f6', text: '#1d4ed8', icon: <Info size={16} /> };
      case 'NORMAL':
      default:
        return { bg: 'rgba(34, 197, 94, 0.12)', border: '#22c55e', text: '#15803d', icon: <CheckCircle2 size={16} /> };
    }
  };

  const riskStyle = riskBadgeStyle(assessment.riskLevel);
  const speciesLabel =
    assessment.species === 'sheep'
      ? 'Tupa'
      : assessment.species === 'unsupported'
        ? 'Hindi Suportado'
        : assessment.species === 'unknown'
          ? 'Hindi Matukoy'
          : 'Kambing';

  const needsVet =
    assessment.vetExaminationRecommended === 'urgent' || assessment.vetExaminationRecommended === 'yes';

  const nextActions = (assessment.recommendedNextActions || []).slice(0, 3);
  const hasExtraDetails = Boolean(
    (assessment.possibleConditions && assessment.possibleConditions.length > 0) ||
      assessment.followUpInstructions ||
      (assessment.videoAnalysisFindings && assessment.videoAnalysisFindings.length > 0),
  );

  const isInvalidCapture =
    assessment.species === 'unsupported' ||
    assessment.species === 'unknown' ||
    assessment.evidenceQuality === 'insufficient';
  const isFinalResult = Boolean(assessment.isFinalAssessment) && !isInvalidCapture;

  return (
    <div
      className="vet-assessment-card"
      style={{ border: `1.5px solid ${isInvalidCapture ? '#f59e0b' : riskStyle.border}` }}
    >
      {/* Emergency Alert */}
      {!isInvalidCapture && (assessment.riskLevel === 'EMERGENCY' ||
        assessment.assessmentStatus === 'URGENT VETERINARY ATTENTION' ||
        assessment.vetExaminationRecommended === 'urgent') && (
        <div className="vet-emergency-banner" role="alert">
          <ShieldAlert size={20} style={{ flexShrink: 0 }} />
          <div>
            <strong>KAILANGAN NG AGARANG BETERINARYO</strong>
            <p>May malubhang senyales na nakita. Makipag-ugnayan agad sa beterinaryo.</p>
          </div>
        </div>
      )}

      {/* Compact Header: Risk + Species + Confidence */}
      <div className="vet-card-header" style={{ gap: 8 }}>
        <div style={{ width: '100%' }}>
          <div className="vet-card-badges">
            {isInvalidCapture ? (
              <span
                className="vet-risk-pill"
                style={{
                  background: 'rgba(245, 158, 11, 0.16)',
                  color: '#b45309',
                  border: '1px solid #f59e0b',
                }}
              >
                <AlertTriangle size={16} />
                {assessment.species === 'unsupported' ? 'HINDI SUPORTADO' : 'KULANG SA EBIDENSYA'}
              </span>
            ) : (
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
            )}
            <span className="vet-quality-pill">
              {speciesLabel}{!isInvalidCapture ? <> · <strong>{assessment.animalName}</strong></> : null}
            </span>
            {!isInvalidCapture && typeof assessment.aiConfidence === 'number' && (
              <span className="vet-quality-pill">
                <strong>{assessment.aiConfidence}%</strong>
              </span>
            )}
            {!isInvalidCapture && needsVet && (
              <span
                className="vet-exam-necessity-pill"
                style={{
                  background: 'rgba(239, 68, 68, 0.12)',
                  color: '#dc2626',
                }}
              >
                {assessment.vetExaminationRecommended === 'urgent' ? 'Urgent Vet' : 'Ipatingin sa Vet'}
              </span>
            )}
          </div>

          <p
            style={{
              margin: '6px 0 0',
              fontSize: 15,
              fontWeight: 700,
              lineHeight: 1.4,
              color: 'var(--text, #0f172a)',
            }}
          >
            {isInvalidCapture
              ? (assessment.insufficientEvidenceMessage ||
                  assessment.explanation ||
                  'Hindi kambing o tupa ang nakita sa kuha. Mag-upload o kumuha ng malinaw na larawan o video ng Kambing o Tupa.')
              : assessment.explanation ||
                (assessment.riskLevel === 'NORMAL'
                  ? 'Malusog at walang nakitang senyales ng sakit.'
                  : 'May nakitang paunang senyales na kailangang kumpirmahin.')}
          </p>
        </div>
      </div>

      {/* Insufficient Evidence Notice */}
      {assessment.evidenceQuality === 'insufficient' && (
        <div className="vet-insufficient-banner">
          <AlertTriangle size={18} style={{ flexShrink: 0 }} />
          <span>
            {assessment.insufficientEvidenceMessage || 'Malabo ang kuha o hindi Kambing/Tupa. Pakisubukang kunan nang mas maliwanag.'}
          </span>
        </div>
      )}

      {/* Observed Symptoms (shown as initial or confirmed signs) */}
      {assessment.observedSymptoms.length > 0 && (
        <div>
          <h3 className="vet-section-heading" style={{ marginBottom: 6 }}>
            {isFinalResult ? 'Mga Nakitang Senyales' : 'Paunang Nakitang Senyales'}
          </h3>
          <div className="vet-symptoms-grid">
            {assessment.observedSymptoms.map((sym: VetObservedSymptom) => (
              <div key={sym.id} className="vet-symptom-card" style={{ padding: '8px 10px' }}>
                <div className="vet-symptom-top" style={{ marginBottom: 2 }}>
                  <strong className="vet-symptom-name" style={{ fontSize: 13 }}>{sym.tagalog}</strong>
                  <span
                    className="vet-symptom-sev"
                    style={{
                      background:
                        sym.severity === 'severe'
                          ? 'rgba(239,68,68,0.15)'
                          : sym.severity === 'moderate'
                            ? 'rgba(245,158,11,0.15)'
                            : 'rgba(59,130,246,0.1)',
                      color:
                        sym.severity === 'severe'
                          ? '#dc2626'
                          : sym.severity === 'moderate'
                            ? '#d97706'
                            : '#2563eb',
                    }}
                  >
                    {sym.severity}
                  </span>
                </div>
                {sym.evidenceNotes && (
                  <p className="vet-symptom-notes" style={{ margin: 0, fontSize: 12 }}>{sym.evidenceNotes}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Possible Conditions */}
      {assessment.possibleConditions.length > 0 && (
        <div style={{ fontSize: 13, color: 'var(--text-secondary, #475569)' }}>
          <strong>{isFinalResult ? 'Posibleng Kondisyon:' : 'Paunang Hinala:'}</strong>{' '}
          {assessment.possibleConditions.map((c: VetPossibleCondition) => c.condition).join(', ')}
        </div>
      )}

      {/* Pending Required Evidence Gate — NO Final Result or Medications Yet */}
      {!isFinalResult && assessment.species !== 'unsupported' && assessment.evidenceQuality !== 'insufficient' && (
        <div className="vet-video-confirm-cta" style={{ padding: '12px 14px', flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div className="cta-copy">
              <strong>Kailangan Muna ng Required Scan para sa Final Result</strong>
              <span>
                Paunang pagsusuri pa lamang ito. Mag-record o mag-upload muna ng required video o close-up photo sa itaas bago lumabas ang Final Result at rekomendadong gamot.
              </span>
            </div>
            {onStartVideoConfirmation && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={onStartVideoConfirmation}
                leftIcon={<Camera size={15} />}
              >
                Mag-upload / Mag-video
              </Button>
            )}
          </div>
          {Array.isArray(assessment.requiredEvidence) && assessment.requiredEvidence.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, display: 'grid', gap: 4 }}>
              {assessment.requiredEvidence.map((req) => (
                <li key={req.id}>
                  <strong>{req.title}:</strong> {req.aiInstruction}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Next Actions (Only shown after Final Assessment is ready) */}
      {isFinalResult && nextActions.length > 0 && (
        <div style={{ borderTop: '1px solid var(--border, rgba(0,0,0,0.08))', paddingTop: 10 }}>
          <h3 className="vet-section-heading" style={{ marginBottom: 6 }}>
            Ano ang Dapat Gawin
          </h3>
          <ul className="vet-actions-list" style={{ margin: 0 }}>
            {nextActions.map((action: string, idx: number) => (
              <li key={idx}>{action}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Disease-Specific Medication & First-Aid Recommendations (Shown ONLY on Final Result) */}
      {isFinalResult && carePlan && (
        <div className="vet-medication-panel">
          <div className="vet-medication-head">
            <div className="vet-medication-title-row">
              <Pill size={16} />
              <strong>Rekomendadong Gamot at Pangunang Lunas</strong>
            </div>
            <span className="vet-medication-condition">{carePlan.conditionLabel}</span>
          </div>

          <div className="vet-med-list">
            {carePlan.medications.map((med, idx) => (
              <div key={idx} className="vet-med-item">
                <div className="vet-med-top">
                  <strong className="vet-med-name">{med.name}</strong>
                  {med.matchedInventory ? (
                    <span className={`vet-med-stock-pill ${med.matchedInventory.quantity > 0 ? 'in-stock' : 'out-stock'}`}>
                      <PackageCheck size={12} />
                      {med.matchedInventory.quantity > 0
                        ? `May stock: ${med.matchedInventory.quantity} ${med.matchedInventory.unit}`
                        : `Ubos sa Imbentaryo`}
                    </span>
                  ) : (
                    <span className="vet-med-stock-pill unlinked">I-check sa Imbentaryo</span>
                  )}
                </div>
                <p className="vet-med-purpose">{med.purpose}</p>
                <p className="vet-med-usage">Gabay: {med.usageNote}</p>
              </div>
            ))}
          </div>

          <div className="vet-firstaid-box">
            <div className="vet-firstaid-title">
              <HeartPulse size={14} />
              <strong>Pangunang Lunas (First Aid)</strong>
            </div>
            <ul className="vet-firstaid-list">
              {carePlan.firstAidSteps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ul>
          </div>

          <div className="vet-vet-note">{carePlan.vetWarning}</div>
        </div>
      )}

      {/* Optional Collapsible Details */}
      {isFinalResult && hasExtraDetails && (
        <div className="vet-collapsible-details">
          <button
            type="button"
            className="vet-details-toggle-btn"
            onClick={() => setShowFullDetails((prev) => !prev)}
          >
            <span>{showFullDetails ? 'Itago ang Buong Detalye' : 'Tingnan ang Buong Detalye'}</span>
            {showFullDetails ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>

          {showFullDetails && (
            <div className="vet-details-body">
              {assessment.explanation && (
                <div className="vet-explanation-box">
                  <strong>Paliwanag:</strong> {assessment.explanation}
                </div>
              )}
              {assessment.videoAnalysisFindings && assessment.videoAnalysisFindings.length > 0 && (
                <div className="vet-mini-section">
                  <h4>Resulta ng Video</h4>
                  <ul>
                    {assessment.videoAnalysisFindings.map((f, idx) => (
                      <li key={idx}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}
              {assessment.followUpInstructions && (
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary, #475569)' }}>
                  <strong>Follow-up:</strong> {assessment.followUpInstructions}
                  {assessment.followUpDate
                    ? ` (${new Date(assessment.followUpDate).toLocaleDateString('fil-PH', { dateStyle: 'medium' })})`
                    : ''}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Save & Record Treatment Actions (Only on Final Assessment) */}
      {isFinalResult && assessment.evidenceQuality !== 'insufficient' && (
        <div className="vet-card-footer-wrap">
          <div className="vet-auto-status-row" style={{ gap: 8, flexWrap: 'wrap' }}>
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
                {isSaved ? 'Na-save na sa Rekord' : 'I-save sa Rekord'}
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
        </div>
      )}
    </div>
  );
}
