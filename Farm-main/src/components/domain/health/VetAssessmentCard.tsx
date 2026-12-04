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

  const hasAdditionalRequired = (assessment.requiredEvidence?.length ?? 0) > 0;
  const needsEvidenceConfirmation =
    !assessment.isFinalAssessment &&
    (assessment.evidenceQuality === 'insufficient' ||
      hasAdditionalRequired ||
      (assessment.possibleConditions.length > 0 &&
        (!assessment.isVideoReassessment ||
          assessment.assessmentStatus === 'ADDITIONAL EVIDENCE NEEDED' ||
          assessment.assessmentStatus === 'ADDITIONAL PHOTO REQUIRED' ||
          assessment.assessmentStatus === 'ADDITIONAL VIDEO REQUIRED' ||
          assessment.assessmentStatus === 'MORE EVIDENCE NEEDED')));

  const needsVet =
    assessment.vetExaminationRecommended === 'urgent' || assessment.vetExaminationRecommended === 'yes';

  const nextActions = (assessment.recommendedNextActions || []).slice(0, 3);
  const hasExtraDetails = Boolean(
    (assessment.possibleConditions && assessment.possibleConditions.length > 0) ||
      assessment.followUpInstructions ||
      (assessment.videoAnalysisFindings && assessment.videoAnalysisFindings.length > 0),
  );

  return (
    <div
      className="vet-assessment-card"
      style={{ border: `1.5px solid ${riskStyle.border}` }}
    >
      {/* Emergency Alert */}
      {(assessment.riskLevel === 'EMERGENCY' ||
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
            <span className="vet-quality-pill">
              {speciesLabel} · <strong>{assessment.animalName}</strong>
            </span>
            {typeof assessment.aiConfidence === 'number' && (
              <span className="vet-quality-pill">
                <strong>{assessment.aiConfidence}%</strong>
              </span>
            )}
            {needsVet && (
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
            {assessment.explanation ||
              (assessment.riskLevel === 'NORMAL'
                ? 'Malusog at walang nakitang senyales ng sakit.'
                : 'May nakitang senyales na kailangang bantayan.')}
          </p>
        </div>
      </div>

      {/* Insufficient Evidence Notice */}
      {assessment.evidenceQuality === 'insufficient' && (
        <div className="vet-insufficient-banner">
          <AlertTriangle size={18} style={{ flexShrink: 0 }} />
          <span>
            {assessment.insufficientEvidenceMessage || 'Malabo ang kuha. Pakisubukang kunan nang mas maliwanag.'}
          </span>
        </div>
      )}

      {/* Observed Symptoms (only shown if any symptoms were detected) */}
      {assessment.observedSymptoms.length > 0 && (
        <div>
          <h3 className="vet-section-heading" style={{ marginBottom: 6 }}>
            Mga Nakitang Senyales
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

      {/* Possible Conditions (concise summary + guided evidence CTA if needed) */}
      {assessment.possibleConditions.length > 0 && (
        <div style={{ fontSize: 13, color: 'var(--text-secondary, #475569)' }}>
          <strong>Posibleng Kondisyon:</strong>{' '}
          {assessment.possibleConditions.map((c: VetPossibleCondition) => c.condition).join(', ')}
        </div>
      )}

      {onStartVideoConfirmation && needsEvidenceConfirmation && (
        <div className="vet-video-confirm-cta" style={{ padding: '10px 12px' }}>
          <div className="cta-copy">
            <strong>Kailangan ng Dagdag na Kuha</strong>
            <span>Kumuha ng malapitang larawan o maikling video para makumpirma.</span>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={onStartVideoConfirmation}
            leftIcon={<Camera size={15} />}
          >
            Kumuha ng Ebidensya
          </Button>
        </div>
      )}

      {/* Next Actions (concise 1-3 bullets) */}
      {nextActions.length > 0 && (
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

      {/* Disease-Specific Medication & First-Aid Recommendations (ONLY after Final Result) */}
      {carePlan && assessment.isFinalAssessment && (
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

      {carePlan && !assessment.isFinalAssessment && (
        <div className="vet-insufficient-banner" style={{ background: 'rgba(14, 165, 233, 0.08)', borderColor: 'rgba(14, 165, 233, 0.35)', color: 'var(--text, #0f172a)' }}>
          <Info size={18} style={{ flexShrink: 0, color: '#0284c7' }} />
          <div>
            <strong style={{ display: 'block', marginBottom: 2 }}>Kailangan Muna ng Video para sa Final Result</strong>
            <span style={{ fontSize: 12.5 }}>
              Pagkatapos makakuha o mag-upload ng video, awtomatikong magsa-scan ang AI para sa Final Result at ipapakita ang rekomendadong gamot at pangunang lunas.
            </span>
          </div>
        </div>
      )}

      {/* Optional Collapsible Details (hidden by default to keep result clean) */}
      {hasExtraDetails && (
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

      {/* Save & Record Treatment Actions */}
      {assessment.evidenceQuality !== 'insufficient' && (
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
