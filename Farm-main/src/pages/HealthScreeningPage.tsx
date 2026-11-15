import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Database,
  Film,
  HeartPulse,
  History,
  Image as ImageIcon,
  LayoutDashboard,
  MessageSquare,
  Play,
  RefreshCw,
  ScanEye,
  Square,
  Stethoscope,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { useFarmData } from '../lib/useFarmData';
import { isAnimalActive } from '../lib/animalLifecycle';
import type { Animal, VetAssessment, VetRiskLevel, VetSymptomCategory } from '../types';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';
import {
  VetAssessmentCard,
  VetChatAssistantPanel,
  HealthDashboardView,
  VetSelfTrainingPanel,
} from '../components/domain/health';
import './HealthScreeningPage.css';

type MainTab = 'scanner' | 'dashboard' | 'assistant' | 'training';
type ScanMode = 'live' | 'photo' | 'video';

function animalLabel(animal: Animal): string {
  return `${animal.species === 'Sheep' ? 'Tupa' : 'Kambing'} · ${animal.name} · Eartag ${animal.eartag_number ?? animal.tag_id ?? '—'}`;
}

function formatScreeningDate(value: string): string {
  return new Date(value).toLocaleString('fil-PH', { dateStyle: 'medium', timeStyle: 'short' });
}

export function HealthScreeningPage() {
  const { user, session, role } = useAuth();
  const navigate = useNavigate();
  const { animals, cameraHealthScreenings, refresh } = useFarmData();
  const location = useLocation();
  const toast = useToast();

  const requestedAnimalId = (location.state as { animalId?: string } | null)?.animalId;
  const initialTab = (location.state as { tab?: MainTab } | null)?.tab || 'scanner';

  // Navigation Tabs state
  const [activeTab, setActiveTab] = useState<MainTab>(initialTab);
  const [scanMode, setScanMode] = useState<ScanMode>('live');

  // Selected Animal state
  const selectedAnimalIdRef = useRef(requestedAnimalId ?? '');
  const [selectedAnimalId, setSelectedAnimalId] = useState(requestedAnimalId ?? '');

  // Camera & Video Capture Refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const cameraRequestRef = useRef(0);
  const screeningBusyRef = useRef(false);
  const saveBusyRef = useRef(false);

  // Camera state
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [cameraState, setCameraState] = useState<'off' | 'starting' | 'on' | 'error'>('off');
  const [cameraError, setCameraError] = useState('');
  const [cameraAspectRatio, setCameraAspectRatio] = useState(4 / 3);
  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  // Uploaded / Captured media state
  const [capturedImage, setCapturedImage] = useState<string>('');
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string>('');
  const [extractedFrames, setExtractedFrames] = useState<Array<{ image: string; timestampSec: number }>>([]);

  // Assessment results state
  const [assessment, setAssessment] = useState<VetAssessment | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState(0);
  const [analysisStatusText, setAnalysisStatusText] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedRecordId, setSavedRecordId] = useState('');
  const [consentForTraining, setConsentForTraining] = useState(true);

  // Chat Assistant query handoff
  const [assistantPrompt, setAssistantPrompt] = useState<string>('');

  const farmAnimals = useMemo(
    () => animals.filter((animal) => animal.user_id === user?.id && isAnimalActive(animal)),
    [animals, user?.id],
  );
  const selectedAnimal = farmAnimals.find((animal) => animal.id === selectedAnimalId) ?? null;
  const cameraSupported = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  useEffect(() => {
    if (requestedAnimalId && farmAnimals.some((animal) => animal.id === requestedAnimalId)) {
      selectedAnimalIdRef.current = requestedAnimalId;
      setSelectedAnimalId(requestedAnimalId);
      return;
    }
    if (!selectedAnimalId && farmAnimals.length === 1) setSelectedAnimalId(farmAnimals[0].id);
  }, [farmAnimals, requestedAnimalId, selectedAnimalId]);

  useEffect(() => {
    selectedAnimalIdRef.current = selectedAnimalId;
  }, [selectedAnimalId]);

  // ── Camera management ────────────────────────────────────────────────────────
  const stopCamera = useCallback(() => {
    cameraRequestRef.current += 1;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try { mediaRecorderRef.current.stop(); } catch {}
    }
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraState('off');
    setCameraError('');
    setIsRecordingVideo(false);
  }, []);

  const startCamera = useCallback(async (deviceId = selectedDeviceId) => {
    stopCamera();
    const requestId = cameraRequestRef.current;
    setCameraState('starting');
    setCameraError('');
    setCapturedImage('');
    setAssessment(null);
    setSavedRecordId('');
    try {
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
        },
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (requestId !== cameraRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const aspectRatio = stream.getVideoTracks()[0]?.getSettings().aspectRatio;
      if (aspectRatio && Number.isFinite(aspectRatio)) setCameraAspectRatio(aspectRatio);
      mediaStreamRef.current = stream;
      if (!videoRef.current) throw new Error('Hindi makita ang camera preview.');
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      if (requestId !== cameraRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      setCameraState('on');
      const found = await navigator.mediaDevices.enumerateDevices();
      const cameras = found.filter((device) => device.kind === 'videoinput');
      setDevices(cameras);
      const activeDeviceId = stream.getVideoTracks()[0]?.getSettings().deviceId;
      if (activeDeviceId) setSelectedDeviceId(activeDeviceId);
    } catch (error) {
      if (requestId !== cameraRequestRef.current) return;
      stopCamera();
      setCameraState('error');
      const message = error instanceof Error ? error.message : '';
      setCameraError(/notallowed|permission/i.test(message)
        ? 'Payagan ang camera sa browser settings at subukan muli.'
        : /notfound|device/i.test(message)
          ? 'Walang camera na makita sa device na ito.'
          : 'Hindi mabuksan ang camera. Suriin ang camera access at subukan muli.');
    }
  }, [selectedDeviceId, stopCamera]);

  useEffect(() => () => {
    cameraRequestRef.current += 1;
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  // ── Frame capture helper ─────────────────────────────────────────────────────
  const captureFrameFromVideo = useCallback((videoElement: HTMLVideoElement): string => {
    const canvas = canvasRef.current || document.createElement('canvas');
    if (videoElement.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !videoElement.videoWidth) {
      throw new Error('Hintaying luminaw ang camera preview bago kumuha ng larawan.');
    }
    const scale = Math.min(1, 960 / videoElement.videoWidth);
    canvas.width = Math.max(1, Math.round(videoElement.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(videoElement.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Hindi ma-process ang imahe.');
    context.drawImage(videoElement, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.80);
  }, []);

  // ── Video Recording via Camera ──────────────────────────────────────────────
  const startRecordingShortVideo = () => {
    if (!mediaStreamRef.current || cameraState !== 'on') return;
    recordedChunksRef.current = [];
    try {
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : 'video/mp4';

      const recorder = new MediaRecorder(mediaStreamRef.current, { mimeType: mime });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        setIsRecordingVideo(false);
        const blob = new Blob(recordedChunksRef.current, { type: mime });
        const videoUrl = URL.createObjectURL(blob);
        setUploadedVideoUrl(videoUrl);
        setScanMode('video');
        toast('Nakuha ang maikling video clip! Hinahanap ang mga keyframes para masuri…', 'info');
        await extractFramesFromVideoUrl(videoUrl);
      };

      recorder.start(500);
      setIsRecordingVideo(true);
      setRecordingSeconds(0);

      // Auto stop after 5 seconds to prevent huge files
      let secs = 0;
      const timer = setInterval(() => {
        secs += 1;
        setRecordingSeconds(secs);
        if (secs >= 5) {
          clearInterval(timer);
          if (recorder.state === 'recording') recorder.stop();
        }
      }, 1000);
    } catch (err) {
      toast('Hindi masuportahan ang video recording sa browser na ito.', 'error');
    }
  };

  const stopRecordingVideo = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  // ── Video Keyframe Extraction across video duration ─────────────────────────
  const extractFramesFromVideoUrl = async (videoUrl: string): Promise<Array<{ image: string; timestampSec: number }>> => {
    setAnalyzing(true);
    setAnalysisProgress(15);
    setAnalysisStatusText('Kinukuha ang mga keyframes sa video…');

    return new Promise((resolve, reject) => {
      const tempVideo = document.createElement('video');
      tempVideo.src = videoUrl;
      tempVideo.muted = true;
      tempVideo.playsInline = true;

      tempVideo.onloadedmetadata = async () => {
        const duration = Math.min(tempVideo.duration || 5, 15); // Max 15s to keep responsive
        const frameInterval = Math.max(0.6, duration / 6); // Extract ~5-6 keyframes
        const timestamps: number[] = [];
        for (let t = 0.2; t < duration; t += frameInterval) {
          timestamps.push(Math.round(t * 10) / 10);
        }

        const frames: Array<{ image: string; timestampSec: number }> = [];

        for (let i = 0; i < timestamps.length; i += 1) {
          const ts = timestamps[i];
          setAnalysisStatusText(`Sinusuri ang video frame ${i + 1} ng ${timestamps.length} (${ts}s)…`);
          setAnalysisProgress(15 + Math.round(((i + 1) / timestamps.length) * 25));

          await new Promise<void>((resSeek) => {
            tempVideo.currentTime = ts;
            tempVideo.onseeked = () => {
              try {
                const dataUrl = captureFrameFromVideo(tempVideo);
                frames.push({ image: dataUrl, timestampSec: ts });
              } catch (e) {
                console.warn('[vet-video] Frame capture skipped:', e);
              }
              resSeek();
            };
          });
        }

        setExtractedFrames(frames);
        setAnalysisProgress(45);
        resolve(frames);
      };

      tempVideo.onerror = () => {
        setAnalyzing(false);
        reject(new Error('Hindi mabasa o mapatugtog ang video file.'));
      };
    });
  };

  // ── Analysis API Request ─────────────────────────────────────────────────────
  const requestScreening = async (
    payload: { image?: string; frames?: Array<{ image: string; timestampSec: number }>; scanMethod: string },
    animal: Animal,
  ): Promise<VetAssessment> => {
    if (!session?.access_token) throw new Error('Mag-sign in muli para magamit ang AI Veterinary Assistant.');

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 65_000);

    let response: Response;
    try {
      response = await fetch('/api/health/screen', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          animalId: animal.id,
          image: payload.image,
          frames: payload.frames,
          scanMethod: payload.scanMethod,
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Matagal ang tugon ng AI scanner. Pakisubukan muli.');
      throw new Error('Hindi available ang AI service sa ngayon. Pakisubukan muli.');
    } finally {
      window.clearTimeout(timeout);
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || 'Hindi natapos ang scan.');
    }

    return {
      animalId: animal.id,
      animalName: animal.name,
      species: animal.species?.toLowerCase().includes('sheep') ? 'sheep' : 'goat',
      scanDate: new Date().toISOString(),
      scanMethod: payload.scanMethod as any,
      evidenceQuality: data.evidence_quality || 'moderate',
      riskLevel: data.risk_level || 'NORMAL',
      observedSymptoms: data.observed_symptoms || [],
      frameObservations: data.frame_observations || [],
      possibleConditions: data.possible_conditions_detailed || [],
      recommendedNextActions: data.recommended_next_actions || [data.recommendation || 'Ipagpatuloy ang pagsubaybay.'],
      vetExaminationRecommended: data.vet_examination_recommended || 'monitoring_only',
      followUpInstructions: data.follow_up_instructions || 'Muling suriin kung magpatuloy ang mga sintomas.',
      followUpDate: data.follow_up_date || null,
      analysisModel: data.analysis_model || 'ai-veterinary-vision',
      imageUrl: payload.image || payload.frames?.[0]?.image || null,
      insufficientEvidenceMessage: data.error,
    };
  };

  // ── Trigger Analysis (Photo / Live / Video) ──────────────────────────────────
  const executeAnalysis = async (
    mediaPayload: { image?: string; frames?: Array<{ image: string; timestampSec: number }>; scanMethod: string },
  ) => {
    if (!selectedAnimal) {
      toast('Pumili muna ng Kambing o Tupa.', 'warning');
      return;
    }
    if (screeningBusyRef.current) return;

    screeningBusyRef.current = true;
    setAnalyzing(true);
    setAssessment(null);
    setSavedRecordId('');
    setAnalysisProgress(50);
    setAnalysisStatusText('Sinusuri ng AI Veterinary Engine ang nakikitang mga senyales…');

    try {
      const result = await requestScreening(mediaPayload, selectedAnimal);
      setAssessment(result);
      setAnalysisProgress(100);
      setAnalysisStatusText('Pagsusuri kumpleto!');
      toast(`Kumpleto ang pagsusuri para kay ${selectedAnimal.name}: ${result.riskLevel}`, 'success');

      // Auto-save result to animal's health record
      await handleSaveAssessment(result, selectedAnimal);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Hindi natapos ang scan.';
      toast(msg, 'error');
      setAnalysisStatusText(msg);
    } finally {
      screeningBusyRef.current = false;
      setAnalyzing(false);
    }
  };

  // ── Save Assessment to Database ──────────────────────────────────────────────
  const handleSaveAssessment = async (assessToSave = assessment, animal = selectedAnimal) => {
    if (!assessToSave || !animal || !user) return;
    if (saveBusyRef.current) return;

    saveBusyRef.current = true;
    setSaving(true);

    try {
      const legacyStatus = assessToSave.riskLevel === 'EMERGENCY' || assessToSave.riskLevel === 'HIGH RISK' ? 'attention'
        : assessToSave.riskLevel === 'MODERATE RISK' || assessToSave.riskLevel === 'LOW RISK' ? 'watch'
        : 'healthy';

      const concernText = assessToSave.observedSymptoms.map((s) => s.tagalog).join(', ') || 'Normal ang nakikitang itsura';
      const affectedAreaText = assessToSave.observedSymptoms.map((s) => s.category).join(', ') || null;

      const payload = {
        user_id: user.id,
        animal_id: animal.id,
        prediction: assessToSave.riskLevel === 'NORMAL' ? 'normal_appearance' : 'possible_health_concern',
        model_version: assessToSave.analysisModel,
        risk_level: assessToSave.riskLevel,
        visible_status: legacyStatus,
        observed_concern: concernText,
        affected_area: affectedAreaText,
        recommendation: assessToSave.recommendedNextActions.join(' '),
        goat_detected: assessToSave.species === 'goat',
        detected_species: assessToSave.species,
        scan_method: assessToSave.scanMethod,
        evidence_quality: assessToSave.evidenceQuality,
        vet_examination_recommended: assessToSave.vetExaminationRecommended,
        symptoms: assessToSave.observedSymptoms,
        frame_observations: assessToSave.frameObservations,
        possible_conditions: assessToSave.possibleConditions,
        follow_up_instructions: assessToSave.followUpInstructions,
        follow_up_date: assessToSave.followUpDate,
        screening_source: assessToSave.scanMethod === 'video_scan' ? 'video_upload' : 'phone_camera',
      };

      const { data, error } = await supabase
        .from('camera_health_screenings')
        .insert(payload)
        .select('id')
        .single();

      if (!error && data) {
        setSavedRecordId(data.id);
        toast('Naitala ang pagsusuri sa kasaysayan ng kalusugan ng hayop.', 'success');

        // If user gave consent, ingest sample into training pool
        if (consentForTraining) {
          void fetch('/api/health/training', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session?.access_token || ''}`,
            },
            body: JSON.stringify({
              action: 'ingest_sample',
              animalId: animal.id,
              sourceScreeningId: data.id,
              species: assessToSave.species,
              symptomCategory: assessToSave.observedSymptoms[0]?.category || 'normal',
              symptomLabel: assessToSave.observedSymptoms[0]?.tagalog || 'Normal Appearance',
              imageUrl: assessToSave.imageUrl,
            }),
          }).catch(() => {});
        }

        void refresh();
      }
    } catch (err) {
      console.error('[health-save] Failed to save record:', err);
    } finally {
      saveBusyRef.current = false;
      setSaving(false);
    }
  };

  // ── Photo Upload Handler ─────────────────────────────────────────────────────
  const handlePhotoUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast('Larawan lamang (JPEG, PNG, WebP) ang maaaring i-upload.', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target?.result as string;
      setCapturedImage(dataUrl);
      setAssessment(null);
      void executeAnalysis({ image: dataUrl, scanMethod: 'photo_upload' });
    };
    reader.readAsDataURL(file);
  };

  // ── Video Upload Handler ─────────────────────────────────────────────────────
  const handleVideoUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('video/')) {
      toast('Video file (MP4, WebM, MOV) lamang ang maaaring i-upload.', 'error');
      return;
    }

    if (file.size > 50 * 1024 * 1024) {
      toast('Masyadong malaki ang video (maximum 50MB). Mag-upload ng mas maikling clip.', 'error');
      return;
    }

    const url = URL.createObjectURL(file);
    setUploadedVideoUrl(url);
    setAssessment(null);

    try {
      const frames = await extractFramesFromVideoUrl(url);
      if (frames.length === 0) {
        toast('Walang malinaw na frames na nakuha sa video. Pakisubukan muli.', 'error');
        return;
      }
      void executeAnalysis({ frames, scanMethod: 'video_scan' });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Error extracting frames', 'error');
    }
  };

  // ── Snap Live Camera ─────────────────────────────────────────────────────────
  const handleSnapLiveCamera = () => {
    if (!videoRef.current || cameraState !== 'on') return;
    try {
      const image = captureFrameFromVideo(videoRef.current);
      setCapturedImage(image);
      void executeAnalysis({ image, scanMethod: 'live_camera' });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi makunan ang larawan.', 'error');
    }
  };

  return (
    <main className="health-screen-page">
      {/* ── Main Heading ── */}
      <header className="health-screen-heading">
        <div>
          <span className="health-screen-eyebrow">
            <Stethoscope size={15} /> ALPASFARM PROFESSIONAL AI VETERINARIAN
          </span>
          <h1>Suriin ang Hayop</h1>
          <p>
            Matalinong pagsusuri sa kalusugan ng Kambing at Tupa gamit ang live camera, larawan, o video.
          </p>
        </div>

        {/* ── Navigation Tabs ── */}
        <div style={{ display: 'flex', gap: 6, background: 'rgba(0,0,0,0.04)', padding: 4, borderRadius: 12 }}>
          <button
            type="button"
            onClick={() => setActiveTab('scanner')}
            style={{
              padding: '8px 14px',
              borderRadius: 8,
              border: 'none',
              background: activeTab === 'scanner' ? 'var(--surface, #ffffff)' : 'transparent',
              color: activeTab === 'scanner' ? '#238b45' : 'var(--text-secondary, #64748b)',
              fontWeight: 750,
              fontSize: 13,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              boxShadow: activeTab === 'scanner' ? '0 2px 6px rgba(0,0,0,0.06)' : 'none',
            }}
          >
            <ScanEye size={16} /> AI Health Scanner
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            style={{
              padding: '8px 14px',
              borderRadius: 8,
              border: 'none',
              background: activeTab === 'dashboard' ? 'var(--surface, #ffffff)' : 'transparent',
              color: activeTab === 'dashboard' ? '#238b45' : 'var(--text-secondary, #64748b)',
              fontWeight: 750,
              fontSize: 13,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              boxShadow: activeTab === 'dashboard' ? '0 2px 6px rgba(0,0,0,0.06)' : 'none',
            }}
          >
            <LayoutDashboard size={16} /> Health Dashboard
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('assistant')}
            style={{
              padding: '8px 14px',
              borderRadius: 8,
              border: 'none',
              background: activeTab === 'assistant' ? 'var(--surface, #ffffff)' : 'transparent',
              color: activeTab === 'assistant' ? '#238b45' : 'var(--text-secondary, #64748b)',
              fontWeight: 750,
              fontSize: 13,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              boxShadow: activeTab === 'assistant' ? '0 2px 6px rgba(0,0,0,0.06)' : 'none',
            }}
          >
            <MessageSquare size={16} /> AI Vet Chat
          </button>

          {(role === 'super_admin' || role === 'system_admin') && (
            <button
              type="button"
              onClick={() => setActiveTab('training')}
              style={{
                padding: '8px 14px',
                borderRadius: 8,
                border: 'none',
                background: activeTab === 'training' ? 'var(--surface, #ffffff)' : 'transparent',
                color: activeTab === 'training' ? '#238b45' : 'var(--text-secondary, #64748b)',
                fontWeight: 750,
                fontSize: 13,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                boxShadow: activeTab === 'training' ? '0 2px 6px rgba(0,0,0,0.06)' : 'none',
              }}
            >
              <Database size={16} /> Self-Training
            </button>
          )}
        </div>
      </header>

      {/* ── TAB 1: AI HEALTH SCANNER ── */}
      {activeTab === 'scanner' && (
        <div style={{ display: 'grid', gap: 20 }}>
          {/* ── Animal Selection & Mode Pills ── */}
          <div
            style={{
              padding: 18,
              borderRadius: 14,
              background: 'var(--surface, #ffffff)',
              border: '1px solid var(--border, rgba(0,0,0,0.08))',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 14,
            }}
          >
            <div style={{ flex: 1, minWidth: 260 }}>
              <label htmlFor="animal-select" style={{ display: 'block', fontSize: 12, fontWeight: 750, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Pumili ng Kambing o Tupa na Susuriin:
              </label>
              <select
                id="animal-select"
                value={selectedAnimalId}
                onChange={(e) => {
                  setSelectedAnimalId(e.target.value);
                  setAssessment(null);
                  setCapturedImage('');
                }}
                style={{
                  width: '100%',
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: '1px solid var(--border, rgba(0,0,0,0.15))',
                  background: 'var(--surface)',
                  color: 'var(--text)',
                  fontSize: 14,
                  fontWeight: 600,
                }}
              >
                <option value="">Pumili ng hayop...</option>
                {farmAnimals.map((a) => (
                  <option key={a.id} value={a.id}>{animalLabel(a)}</option>
                ))}
              </select>
            </div>

            {/* Scan Mode Toggle */}
            <div style={{ display: 'flex', gap: 6, background: 'rgba(0,0,0,0.04)', padding: 4, borderRadius: 10 }}>
              <button
                type="button"
                onClick={() => {
                  setScanMode('live');
                  if (cameraState === 'off') void startCamera();
                }}
                style={{
                  padding: '7px 12px',
                  borderRadius: 8,
                  border: 'none',
                  background: scanMode === 'live' ? '#238b45' : 'transparent',
                  color: scanMode === 'live' ? '#fff' : 'var(--text)',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <Camera size={15} /> Live Camera
              </button>

              <button
                type="button"
                onClick={() => {
                  setScanMode('photo');
                  stopCamera();
                }}
                style={{
                  padding: '7px 12px',
                  borderRadius: 8,
                  border: 'none',
                  background: scanMode === 'photo' ? '#238b45' : 'transparent',
                  color: scanMode === 'photo' ? '#fff' : 'var(--text)',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <ImageIcon size={15} /> Photo Scan
              </button>

              <button
                type="button"
                onClick={() => {
                  setScanMode('video');
                  stopCamera();
                }}
                style={{
                  padding: '7px 12px',
                  borderRadius: 8,
                  border: 'none',
                  background: scanMode === 'video' ? '#238b45' : 'transparent',
                  color: scanMode === 'video' ? '#fff' : 'var(--text)',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <Video size={15} /> Video Health Scan
              </button>
            </div>
          </div>

          {/* ── Main Scan View Workspace ── */}
          <div style={{ display: 'grid', gridTemplateColumns: assessment ? 'minmax(0, 1.1fr) minmax(320px, 1.2fr)' : '1fr', gap: 20 }}>
            {/* Camera / Upload Stage */}
            <div
              style={{
                background: 'var(--surface, #ffffff)',
                border: '1px solid var(--border, rgba(0,0,0,0.08))',
                borderRadius: 16,
                padding: 18,
                display: 'grid',
                gap: 14,
              }}
            >
              {/* Mode A: Live Camera */}
              {scanMode === 'live' && (
                <div>
                  <div
                    style={{
                      position: 'relative',
                      borderRadius: 14,
                      overflow: 'hidden',
                      background: '#0f172a',
                      aspectRatio: cameraAspectRatio,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <video
                      ref={videoRef}
                      autoPlay
                      muted
                      playsInline
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        display: cameraState === 'on' ? 'block' : 'none',
                      }}
                    />

                    {cameraState !== 'on' && (
                      <div style={{ textAlign: 'center', color: '#94a3b8', padding: 24 }}>
                        <CameraOff size={42} style={{ margin: '0 auto 10px', opacity: 0.6 }} />
                        <div style={{ fontSize: 16, fontWeight: 700, color: '#f1f5f9' }}>
                          {cameraState === 'starting' ? 'Binubuksan ang camera…' : cameraError || 'Nakasara ang Camera'}
                        </div>
                        <p style={{ fontSize: 13, margin: '6px 0 14px' }}>
                          Iharap ang Kambing o Tupa sa camera para sa visual inspection.
                        </p>
                        <Button
                          variant="primary"
                          onClick={() => void startCamera()}
                          disabled={!selectedAnimal}
                          leftIcon={<Camera size={16} />}
                        >
                          Buksan ang Camera
                        </Button>
                      </div>
                    )}

                    {isRecordingVideo && (
                      <div
                        style={{
                          position: 'absolute',
                          top: 14,
                          left: 14,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '6px 12px',
                          borderRadius: 20,
                          background: 'rgba(239,68,68,0.85)',
                          color: '#fff',
                          fontSize: 12,
                          fontWeight: 800,
                        }}
                      >
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#fff' }} />
                        RECORDING: 00:0{recordingSeconds} (max 5s)
                      </div>
                    )}
                  </div>

                  {/* Camera Controls */}
                  {cameraState === 'on' && (
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
                      <Button
                        variant="primary"
                        onClick={handleSnapLiveCamera}
                        loading={analyzing}
                        disabled={analyzing || !selectedAnimal}
                        leftIcon={<ScanEye size={17} />}
                      >
                        Kunan at Suriin ang Larawan
                      </Button>

                      {!isRecordingVideo ? (
                        <Button
                          variant="secondary"
                          onClick={startRecordingShortVideo}
                          disabled={analyzing || !selectedAnimal}
                          leftIcon={<Video size={17} />}
                        >
                          Kumuha ng Maikling Video
                        </Button>
                      ) : (
                        <Button
                          variant="danger"
                          onClick={stopRecordingVideo}
                          leftIcon={<Square size={17} />}
                        >
                          Itigil ang Pag-record
                        </Button>
                      )}

                      {devices.length > 1 && (
                        <select
                          value={selectedDeviceId}
                          onChange={(e) => {
                            setSelectedDeviceId(e.target.value);
                            void startCamera(e.target.value);
                          }}
                          style={{
                            padding: '6px 10px',
                            borderRadius: 8,
                            fontSize: 12,
                            border: '1px solid var(--border)',
                          }}
                        >
                          {devices.map((d, i) => (
                            <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Mode B: Photo Scan (Upload / Preview) */}
              {scanMode === 'photo' && (
                <div style={{ display: 'grid', gap: 14 }}>
                  {!capturedImage ? (
                    <label
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '48px 20px',
                        border: '2px dashed var(--border, rgba(0,0,0,0.15))',
                        borderRadius: 14,
                        background: 'rgba(0,0,0,0.02)',
                        cursor: selectedAnimal ? 'pointer' : 'not-allowed',
                      }}
                    >
                      <Upload size={38} color="#238b45" style={{ marginBottom: 12 }} />
                      <strong style={{ fontSize: 16, color: 'var(--text)' }}>
                        Mag-upload ng Larawan ng Kambing o Tupa
                      </strong>
                      <span style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 4 }}>
                        I-click o i-drag and drop ang JPEG, PNG, o WebP (hanggang 2.5MB)
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={!selectedAnimal}
                        onChange={handlePhotoUpload}
                        hidden
                      />
                    </label>
                  ) : (
                    <div>
                      <div style={{ borderRadius: 12, overflow: 'hidden', maxHeight: 380, background: '#000' }}>
                        <img src={capturedImage} alt="Uploaded preview" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                      </div>
                      <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                        <Button
                          variant="secondary"
                          onClick={() => setCapturedImage('')}
                          leftIcon={<RefreshCw size={15} />}
                        >
                          Palitan ang Larawan
                        </Button>
                        <Button
                          variant="primary"
                          loading={analyzing}
                          disabled={analyzing}
                          onClick={() => void executeAnalysis({ image: capturedImage, scanMethod: 'photo_upload' })}
                          leftIcon={<ScanEye size={16} />}
                        >
                          Muling Suriin
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Mode C: Video Health Scan */}
              {scanMode === 'video' && (
                <div style={{ display: 'grid', gap: 14 }}>
                  {!uploadedVideoUrl ? (
                    <label
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '48px 20px',
                        border: '2px dashed #238b45',
                        borderRadius: 14,
                        background: 'rgba(35,139,69,0.04)',
                        cursor: selectedAnimal ? 'pointer' : 'not-allowed',
                      }}
                    >
                      <Film size={38} color="#238b45" style={{ marginBottom: 12 }} />
                      <strong style={{ fontSize: 16, color: 'var(--text)' }}>
                        Mag-upload ng Video Clip para sa Multi-Frame Scan
                      </strong>
                      <span style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 4, textAlign: 'center' }}>
                        Sinusuri ng video scanner ang lakad, tindig, at paulit-ulit na sintomas sa sunod-sunod na frames.
                      </span>
                      <input
                        type="file"
                        accept="video/mp4,video/webm,video/quicktime"
                        disabled={!selectedAnimal}
                        onChange={(e) => void handleVideoUpload(e)}
                        hidden
                      />
                    </label>
                  ) : (
                    <div>
                      <video
                        src={uploadedVideoUrl}
                        controls
                        playsInline
                        style={{ width: '100%', maxHeight: 320, borderRadius: 12, background: '#000' }}
                      />
                      <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setUploadedVideoUrl('');
                            setExtractedFrames([]);
                          }}
                        >
                          Mag-upload ng Ibang Video
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Real-time Progress Bar */}
              {analyzing && (
                <div style={{ marginTop: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: '#238b45', marginBottom: 4 }}>
                    <span>{analysisStatusText || 'Sinusuri ang hayop…'}</span>
                    <span>{analysisProgress}%</span>
                  </div>
                  <div style={{ height: 6, borderRadius: 3, background: 'rgba(0,0,0,0.08)', overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${analysisProgress}%`,
                        background: '#238b45',
                        transition: 'width 0.3s ease',
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Self-Training Consent Toggle */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  id="consent-training"
                  checked={consentForTraining}
                  onChange={(e) => setConsentForTraining(e.target.checked)}
                />
                <label htmlFor="consent-training">
                  Pahintulutan ang ALPASFARM na gamitin ang scan sample na ito para sa supervised model review at pag-aaral ng AI.
                </label>
              </div>
            </div>

            {/* Assessment Report Card */}
            {assessment && (
              <VetAssessmentCard
                assessment={assessment}
                isSaving={saving}
                isSaved={Boolean(savedRecordId)}
                onSave={() => handleSaveAssessment(assessment, selectedAnimal)}
                onCreateTreatment={() => {
                  if (selectedAnimal) {
                    navigate(`/treatments?action=add&animalId=${encodeURIComponent(selectedAnimal.id)}`);
                  }
                }}
                onAskAI={(prompt) => {
                  setAssistantPrompt(prompt || '');
                  setActiveTab('assistant');
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* ── TAB 2: HEALTH DASHBOARD ── */}
      {activeTab === 'dashboard' && (
        <HealthDashboardView
          animals={farmAnimals}
          screenings={cameraHealthScreenings}
          onSelectAnimalForScan={(id) => {
            setSelectedAnimalId(id);
            setActiveTab('scanner');
          }}
          onOpenVetChat={(id) => {
            setSelectedAnimalId(id);
            setActiveTab('assistant');
          }}
        />
      )}

      {/* ── TAB 3: AI VET CHAT ASSISTANT ── */}
      {activeTab === 'assistant' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 320px) 1fr', gap: 20 }}>
          {/* Animal Selector Sidebar */}
          <div style={{ background: 'var(--surface)', padding: 18, borderRadius: 16, border: '1px solid var(--border)' }}>
            <h3 style={{ fontSize: 14, fontWeight: 800, margin: '0 0 12px' }}>Pumili ng Hayop</h3>
            <div style={{ display: 'grid', gap: 8, maxHeight: '600px', overflowY: 'auto' }}>
              <button
                type="button"
                onClick={() => setSelectedAnimalId('')}
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: !selectedAnimalId ? '2px solid #238b45' : '1px solid var(--border)',
                  background: !selectedAnimalId ? 'rgba(35,139,69,0.08)' : 'transparent',
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontSize: 13,
                  fontWeight: 700,
                  color: 'var(--text)',
                }}
              >
                Pangkalahatang Bukid (All Animals)
              </button>

              {farmAnimals.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelectedAnimalId(a.id)}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: selectedAnimalId === a.id ? '2px solid #238b45' : '1px solid var(--border)',
                    background: selectedAnimalId === a.id ? 'rgba(35,139,69,0.08)' : 'transparent',
                    textAlign: 'left',
                    cursor: 'pointer',
                    fontSize: 13,
                    color: 'var(--text)',
                  }}
                >
                  <strong style={{ display: 'block' }}>{a.name}</strong>
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    {a.species === 'Sheep' ? 'Tupa' : 'Kambing'} · Tag #{a.eartag_number || a.tag_id || '—'}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Chat Assistant Panel */}
          <VetChatAssistantPanel
            selectedAnimal={selectedAnimal}
            initialPrompt={assistantPrompt}
            onClearInitialPrompt={() => setAssistantPrompt('')}
          />
        </div>
      )}

      {/* ── TAB 4: CONTROLLED SELF-TRAINING ── */}
      {activeTab === 'training' && (
        <VetSelfTrainingPanel />
      )}

      <canvas ref={canvasRef} hidden />
    </main>
  );
}
