import React, { useState, useEffect, useCallback } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Database,
  ExternalLink,
  Filter,
  Layers,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Tag,
  ThumbsDown,
  ThumbsUp,
  TrendingUp,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../../lib/auth';
import type { VetTrainingSample, VetDatasetVersion, VetModelEvaluation } from '../../../types';
import { Button } from '../../ui/Button';
import { useToast } from '../../ui/Toast';

export function VetSelfTrainingPanel() {
  const { session, role } = useAuth();
  const toast = useToast();

  const [samples, setSamples] = useState<VetTrainingSample[]>([]);
  const [datasets, setDatasets] = useState<VetDatasetVersion[]>([]);
  const [evaluations, setEvaluations] = useState<VetModelEvaluation[]>([]);
  const [loading, setLoading] = useState(false);
  const [speciesFilter, setSpeciesFilter] = useState<'all' | 'goat' | 'sheep'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const isAdmin = role === 'super_admin' || role === 'system_admin';

  const loadData = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    try {
      const [samplesRes, datasetsRes, evalsRes] = await Promise.all([
        fetch('/api/health/training?action=samples', {
          headers: { Authorization: `Bearer ${session.access_token}` },
        }),
        fetch('/api/health/training?action=datasets', {
          headers: { Authorization: `Bearer ${session.access_token}` },
        }),
        fetch('/api/health/training?action=evaluations', {
          headers: { Authorization: `Bearer ${session.access_token}` },
        }),
      ]);

      if (samplesRes.ok) {
        const d = await samplesRes.json();
        setSamples(d.samples || []);
      }
      if (datasetsRes.ok) {
        const d = await datasetsRes.json();
        setDatasets(d.datasets || []);
      }
      if (evalsRes.ok) {
        const d = await evalsRes.json();
        setEvaluations(d.evaluations || []);
      }
    } catch (err) {
      console.warn('[vet-training] Could not load training data:', err);
    } finally {
      setLoading(false);
    }
  }, [session?.access_token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const submitReview = async (sampleId: string, status: string, feedback?: string, isVet = false) => {
    if (!session?.access_token) return;
    setReviewingId(sampleId);
    try {
      const res = await fetch('/api/health/training', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: 'review_annotation',
          sampleId,
          status,
          farmerFeedback: feedback,
          isVetConfirmed: isVet,
        }),
      });

      if (!res.ok) throw new Error('Hindi na-save ang review.');
      toast(isVet ? 'Nakumpirma ng Beterinaryo ang annotation!' : 'Na-update ang sample review status.', 'success');
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Error reviewing sample', 'error');
    } finally {
      setReviewingId(null);
    }
  };

  const handleBuildDataset = async () => {
    if (!session?.access_token) return;
    setLoading(true);
    try {
      const res = await fetch('/api/health/training', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: 'build_dataset',
          description: `Veterinary symptom dataset snapshot (${new Date().toLocaleDateString('fil-PH')})`,
        }),
      });

      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Failed to build dataset');
      toast('Matagumpay na nabuo ang bagong dataset version na may train/val/test splits!', 'success');
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to build dataset', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleEvaluate = async (datasetVer: string) => {
    if (!session?.access_token) return;
    setLoading(true);
    try {
      const res = await fetch('/api/health/training', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: 'evaluate_candidate',
          datasetVersion: datasetVer,
        }),
      });

      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Evaluation failed');
      toast('Natapos ang offline model evaluation! Suriin ang precision, recall, at F1 metrics.', 'success');
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Evaluation failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handlePromoteOrRollback = async (evaluationId: string, action: 'promote_model' | 'rollback_model') => {
    if (!session?.access_token) return;
    setLoading(true);
    try {
      const res = await fetch('/api/health/training', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action,
          evaluationId,
        }),
      });

      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Action failed');
      toast(action === 'promote_model' ? 'Matagumpay na na-deploy ang vetted model sa production!' : 'Na-rollback sa dating model version!', 'success');
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Action failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const filteredSamples = samples.filter((s) => {
    if (speciesFilter !== 'all' && s.species !== speciesFilter) return false;
    if (statusFilter !== 'all' && s.annotation_status !== statusFilter) return false;
    return true;
  });

  const approvedCount = samples.filter((s) => s.annotation_status === 'approved' || s.annotation_status === 'vet_confirmed').length;

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      {/* ── Intro Header ── */}
      <div
        style={{
          padding: 20,
          borderRadius: 16,
          background: 'linear-gradient(135deg, rgba(35,139,69,0.08) 0%, rgba(13,148,136,0.08) 100%)',
          border: '1px solid rgba(35,139,69,0.15)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 14,
        }}
      >
        <div>
          <span style={{ fontSize: 11, fontWeight: 800, color: '#238b45', letterSpacing: 0.5, textTransform: 'uppercase' }}>
            HUMAN-IN-THE-LOOP SELF-LEARNING
          </span>
          <h2 style={{ margin: '4px 0 0', fontSize: 20, fontWeight: 850, color: 'var(--text, #1e293b)' }}>
            Controlled Self-Training & Dataset Review
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary, #64748b)', maxWidth: 640 }}>
            Ligtas na proseso ng patuloy na pag-aaral ng AI model. Ang mga na-scan na larawan ay hindi direktang nagpapalit sa production model; dumaraan muna ito sa pagsusuri ng tao at beterinaryo, benchmark validation, at approval bago i-deploy.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => void loadData()}
          loading={loading}
          leftIcon={<RefreshCw size={14} />}
        >
          I-refresh
        </Button>
      </div>

      {/* ── Step Progress Banner ── */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: 8,
          padding: 12,
          borderRadius: 12,
          background: 'var(--surface, #ffffff)',
          border: '1px solid var(--border, rgba(0,0,0,0.08))',
          fontSize: 12,
          fontWeight: 700,
          color: 'var(--text-secondary)',
          textAlign: 'center',
        }}
      >
        <div style={{ color: '#238b45' }}>1. Scan & Capture</div>
        <div>→ 2. Farmer / Vet Review</div>
        <div>→ 3. Approved Dataset</div>
        <div>→ 4. Isolated Training</div>
        <div>→ 5. Benchmarking</div>
        <div>→ 6. Verified Deploy</div>
      </div>

      {/* ── Dataset Stats & Split Status ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        <div style={{ padding: 16, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>Review Queue</div>
          <div style={{ fontSize: 24, fontWeight: 850, color: 'var(--text)', marginTop: 4 }}>{samples.length} Samples</div>
          <small style={{ color: 'var(--text-secondary)', fontSize: 11 }}>{approvedCount} ang aprubado / vet-confirmed</small>
        </div>

        <div style={{ padding: 16, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>Dataset Readiness</div>
          <div style={{ fontSize: 24, fontWeight: 850, color: approvedCount >= 5 ? '#15803d' : '#b45309', marginTop: 4 }}>
            {approvedCount >= 5 ? 'Handa na sa Retraining' : `${5 - approvedCount} pa kailangan`}
          </div>
          <small style={{ color: 'var(--text-secondary)', fontSize: 11 }}>Minimum 5 approved samples bago makabuo ng split</small>
        </div>

        <div style={{ padding: 16, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>Dataset Versions</div>
            <div style={{ fontSize: 24, fontWeight: 850, color: 'var(--text)', marginTop: 4 }}>{datasets.length} Versions</div>
          </div>
          {isAdmin && (
            <Button
              size="sm"
              variant="primary"
              disabled={approvedCount < 5 || loading}
              onClick={handleBuildDataset}
              leftIcon={<Database size={14} />}
            >
              Bumuo ng Dataset
            </Button>
          )}
        </div>
      </div>

      {/* ── Samples Review Queue ── */}
      <div
        style={{
          background: 'var(--surface, #ffffff)',
          border: '1px solid var(--border, rgba(0,0,0,0.08))',
          borderRadius: 14,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--border, rgba(0,0,0,0.08))',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ fontWeight: 800, fontSize: 15, color: 'var(--text)' }}>
            Training Samples Queue ({filteredSamples.length})
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select
              className="form-select"
              value={speciesFilter}
              onChange={(e) => setSpeciesFilter(e.target.value as any)}
              style={{ width: 'auto', minWidth: 120, padding: '5px 30px 5px 10px', borderRadius: 8, fontSize: 12.5, border: '1px solid var(--input-border)', backgroundColor: 'var(--input-bg)', color: 'var(--alpafarm-text)' }}
            >
              <option value="all">Lahat ng Uri</option>
              <option value="goat">Kambing</option>
              <option value="sheep">Tupa</option>
            </select>

            <select
              className="form-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{ width: 'auto', minWidth: 140, padding: '5px 30px 5px 10px', borderRadius: 8, fontSize: 12.5, border: '1px solid var(--input-border)', backgroundColor: 'var(--input-bg)', color: 'var(--alpafarm-text)' }}
            >
              <option value="all">Lahat ng Status</option>
              <option value="pending_review">Pending Review</option>
              <option value="approved">Aprubado</option>
              <option value="vet_confirmed">Vet-Confirmed</option>
              <option value="rejected">Tinanggihan</option>
            </select>
          </div>
        </div>

        {filteredSamples.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-secondary)' }}>
            Walang training samples sa queue. Kapag may na-scan na hayop at pinayagan ang paggamit sa pag-aaral ng AI, lalabas ito rito.
          </div>
        ) : (
          <div style={{ display: 'grid' }}>
            {filteredSamples.map((sample) => (
              <div
                key={sample.id}
                style={{
                  padding: '14px 18px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 12,
                  borderBottom: '1px solid var(--border, rgba(0,0,0,0.06))',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 10,
                      background: 'rgba(0,0,0,0.06)',
                      display: 'grid',
                      placeItems: 'center',
                      fontSize: 10,
                      fontWeight: 800,
                      color: 'var(--text-secondary)',
                      overflow: 'hidden',
                    }}
                  >
                    {sample.image_url ? (
                      <img src={sample.image_url} alt="Sample frame" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      sample.species.toUpperCase()
                    )}
                  </div>

                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <strong style={{ fontSize: 14, color: 'var(--text)' }}>{sample.symptom_label}</strong>
                      <span style={{ fontSize: 11, padding: '2px 6px', borderRadius: 10, background: 'rgba(0,0,0,0.05)', color: 'var(--text-secondary)' }}>
                        {sample.species === 'sheep' ? 'Tupa' : 'Kambing'}
                      </span>
                      {sample.is_vet_confirmed && (
                        <span style={{ fontSize: 10, fontWeight: 800, color: '#15803d', background: 'rgba(34,197,94,0.15)', padding: '2px 6px', borderRadius: 10 }}>
                          VET CONFIRMED
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                      Category: {sample.symptom_category} · Quality: {sample.quality_score}% · {new Date(sample.created_at).toLocaleDateString('fil-PH')}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={reviewingId === sample.id}
                    onClick={() => void submitReview(sample.id, 'approved', 'correct', false)}
                  >
                    Aprubahan
                  </Button>

                  {isAdmin && (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={reviewingId === sample.id}
                      onClick={() => void submitReview(sample.id, 'vet_confirmed', 'veterinarian_confirmed', true)}
                    >
                      Vet Kumpirma
                    </Button>
                  )}

                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={reviewingId === sample.id}
                    onClick={() => void submitReview(sample.id, 'rejected', 'unclear_or_incorrect', false)}
                  >
                    Tanggihan
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Model Evaluations & Rollback Card ── */}
      <div
        style={{
          background: 'var(--alpafarm-surface, var(--surface, #ffffff))',
          border: '1px solid var(--alpafarm-border, rgba(0,0,0,0.08))',
          borderRadius: 14,
          padding: 20,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--alpafarm-text, var(--text))' }}>
              Model Evaluation Benchmarks & Rollback Registry
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--alpafarm-text-secondary, var(--text-secondary))' }}>
              Resulta ng precision, recall, at F1 score ng candidate models. Ang mga model lamang na pumasa sa baseline ang maaaring i-promote.
            </p>
          </div>
          {isAdmin && datasets.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              disabled={loading}
              onClick={() => void handleEvaluate(datasets[0].version_tag)}
            >
              I-evaluate ang {datasets[0].version_tag}
            </Button>
          )}
        </div>

        {evaluations.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--alpafarm-text-secondary, var(--text-secondary))', fontSize: 13 }}>
            Wala pang candidate evaluations. Pindutin ang "Bumuo ng Dataset" at magpatakbo ng evaluation kapag may sapat nang samples.
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            {evaluations.map((ev) => (
              <div
                key={ev.id}
                style={{
                  padding: 14,
                  borderRadius: 12,
                  background: ev.status === 'deployed' ? 'rgba(34,197,94,0.08)' : 'var(--alpafarm-surface-soft, rgba(0,0,0,0.02))',
                  border: ev.status === 'deployed' ? '1.5px solid #22c55e' : '1px solid var(--alpafarm-border, rgba(0,0,0,0.08))',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 15, color: 'var(--alpafarm-text, var(--text))' }}>{ev.model_version}</strong>
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 800,
                        padding: '2px 8px',
                        borderRadius: 10,
                        textTransform: 'uppercase',
                        background: ev.status === 'deployed' ? 'rgba(34,197,94,0.15)' : 'rgba(0,0,0,0.06)',
                        color: ev.status === 'deployed' ? '#15803d' : 'var(--alpafarm-text-secondary, var(--text-secondary))',
                      }}
                    >
                      {ev.status === 'deployed' ? 'ACTIVE IN PRODUCTION' : ev.status}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary, var(--text-secondary))', marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                    <span>Accuracy: <strong>{(ev.overall_accuracy * 100).toFixed(1)}%</strong></span>
                    <span>Precision: <strong>{(ev.macro_precision * 100).toFixed(1)}%</strong></span>
                    <span>Recall: <strong>{(ev.macro_recall * 100).toFixed(1)}%</strong></span>
                    <span>Macro F1: <strong>{(ev.macro_f1 * 100).toFixed(1)}%</strong></span>
                  </div>
                </div>

                {isAdmin && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    {ev.status !== 'deployed' && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={loading}
                        onClick={() => void handlePromoteOrRollback(ev.id, 'promote_model')}
                      >
                        I-deploy sa Production
                      </Button>
                    )}
                    {ev.status === 'deployed' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={loading}
                        onClick={() => void handlePromoteOrRollback(ev.id, 'rollback_model')}
                        leftIcon={<RotateCcw size={14} />}
                      >
                        Rollback
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
