import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  Film,
  HeartPulse,
  History,
  Image as ImageIcon,
  Info,
  Layers,
  Pill,
  RefreshCw,
  Save,
  ScanEye,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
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
import type {
  Animal,
  VetAssessment,
  VetRiskLevel,
  VetObservedSymptom,
  VetFrameObservation,
  VetPossibleCondition,
  VetSymptomCategory,
} from '../types';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';
import { VetAssessmentCard } from '../components/domain/health/VetAssessmentCard';
import { LiveAnimalTracker, type TrackedBox } from '../lib/liveObjectTracker';
import './HealthScreeningPage.css';

function animalLabel(animal: Animal): string {
  return `${animal.species === 'Sheep' ? 'Tupa' : 'Kambing'} · ${animal.name} · Tag #${animal.eartag_number ?? animal.tag_id ?? '—'}`;
}

interface FrameQualityResult {
  isAcceptable: boolean;
  brightness: number;
  variance: number;
  reason?: string;
}

/**
 * Rapid client-side frame quality assessment:
 * Checks average luminance (not too dark, not washed out) and contrast variance (sharpness).
 */
function evaluateFrameQuality(ctx: CanvasRenderingContext2D, width: number, height: number): FrameQualityResult {
  const sampleW = Math.min(width, 160);
  const sampleH = Math.min(height, 120);
  const imgData = ctx.getImageData(0, 0, sampleW, sampleH);
  const data = imgData.data;
  let totalLum = 0;
  const count = sampleW * sampleH;
  const lums = new Float32Array(count);

  for (let i = 0, j = 0; i < data.length; i += 4, j += 1) {
    const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    lums[j] = lum;
    totalLum += lum;
  }

  const avgLum = totalLum / count;
  if (avgLum < 30) {
    return {
      isAcceptable: false,
      brightness: avgLum,
      variance: 0,
      reason: 'Masyadong madilim ang kuha. Pakitiyak na maliwanag ang paligid ng hayop.',
    };
  }
  if (avgLum > 240) {
    return {
      isAcceptable: false,
      brightness: avgLum,
      variance: 0,
      reason: 'Masyadong maliwanag o nasisilaw ang camera. I-adjust ang anggulo.',
    };
  }

  let varianceSum = 0;
  for (let j = 0; j < count; j += 1) {
    const diff = lums[j] - avgLum;
    varianceSum += diff * diff;
  }
  const variance = Math.sqrt(varianceSum / count);
  if (variance < 10) {
    return {
      isAcceptable: false,
      brightness: avgLum,
      variance,
      reason: 'Malabo o walang matukoy na hayop. Iharap nang diretso ang kambing o tupa.',
    };
  }

  return { isAcceptable: true, brightness: avgLum, variance };
}

interface TemporalObservation {
  timestamp: number;
  species: 'goat' | 'sheep' | 'unknown';
  riskLevel: VetRiskLevel;
  symptoms: VetObservedSymptom[];
  possibleConditions: VetPossibleCondition[];
  recommendation: string;
  evidenceQuality: 'high' | 'moderate' | 'limited' | 'insufficient';
  imageUrl: string;
}

export function HealthScreeningPage() {
  const { user, session } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const { animals, cameraHealthScreenings, refresh } = useFarmData();

  const requestedAnimalId = (location.state as { animalId?: string } | null)?.animalId;

  // ── Selected Animal state ──────────────────────────────────────────────────
  const [selectedAnimalId, setSelectedAnimalId] = useState(requestedAnimalId ?? '');
  const [showAnimalSelectModal, setShowAnimalSelectModal] = useState(false);

  // ── Camera & Media Refs ────────────────────────────────────────────────────
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const cameraRequestRef = useRef(0);
  const liveScanTimerRef = useRef<number | null>(null);
  const isAnalyzingLiveRef = useRef(false);
  const saveBusyRef = useRef(false);

  // ── Camera state ───────────────────────────────────────────────────────────
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [cameraState, setCameraState] = useState<'starting' | 'on' | 'off' | 'error'>('starting');
  const [cameraError, setCameraError] = useState('');
  const [cameraFacing, setCameraFacing] = useState<'environment' | 'user'>('environment');
  const [videoAspectRatio, setVideoAspectRatio] = useState<number | null>(null);
  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  // ── Live Scanning & Temporal Observation state ─────────────────────────────
  const [liveScanActive, setLiveScanActive] = useState(true);
  const [lastObservationTime, setLastObservationTime] = useState<string>('');
  const [liveQualityNote, setLiveQualityNote] = useState<string>('');
  const [consecutiveNormalCount, setConsecutiveNormalCount] = useState(0);
  const [boundingBoxes, setBoundingBoxes] = useState<TrackedBox[]>([]);
  const trackerRef = useRef<LiveAnimalTracker | null>(null);
  const temporalBufferRef = useRef<TemporalObservation[]>([]);

  // ── Optional Media & Collapsible Controls state ────────────────────────────
  const [showManualControls, setShowManualControls] = useState(false);
  const [capturedImage, setCapturedImage] = useState<string>('');
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string>('');
  const [showUploadDrawer, setShowUploadDrawer] = useState(false);
  const [uploadScanMode, setUploadScanMode] = useState<'photo' | 'video'>('photo');
  const [confirmationVideoMode, setConfirmationVideoMode] = useState(false);
  const [recordedVideoUrl, setRecordedVideoUrl] = useState('');
  const [recordedDurationSec, setRecordedDurationSec] = useState(0);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingSecondsRef = useRef(0);
  const submittedVideoSigRef = useRef<string>('');
  const lastAutoSavedSigRef = useRef<string>('');

  // ── Assessment & Saving state ──────────────────────────────────────────────
  const [assessment, setAssessment] = useState<VetAssessment | null>(null);
  const [analyzingManual, setAnalyzingManual] = useState(false);
  const [manualProgress, setManualProgress] = useState(0);
  const [manualStatusText, setManualStatusText] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedRecordId, setSavedRecordId] = useState('');

  const farmAnimals = useMemo(
    () => animals.filter((animal) => animal.user_id === user?.id && isAnimalActive(animal)),
    [animals, user?.id],
  );
  const selectedAnimal = farmAnimals.find((animal) => animal.id === selectedAnimalId) ?? null;

  // Selected animal health history count
  const animalHealthHistoryCount = useMemo(() => {
    if (!selectedAnimalId) return 0;
    return cameraHealthScreenings.filter((s) => s.animal_id === selectedAnimalId).length;
  }, [cameraHealthScreenings, selectedAnimalId]);

  useEffect(() => {
    if (requestedAnimalId && farmAnimals.some((a) => a.id === requestedAnimalId)) {
      setSelectedAnimalId(requestedAnimalId);
      return;
    }
    if (!selectedAnimalId && farmAnimals.length > 0) {
      setSelectedAnimalId(farmAnimals[0].id);
    }
  }, [farmAnimals, requestedAnimalId, selectedAnimalId]);

  // ── Camera Control Helpers ─────────────────────────────────────────────────
  const stopCamera = useCallback(() => {
    cameraRequestRef.current += 1;
    if (liveScanTimerRef.current) {
      window.clearInterval(liveScanTimerRef.current);
      liveScanTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraState('off');
    setIsRecordingVideo(false);
  }, []);

  const startCamera = useCallback(async (deviceId = selectedDeviceId, facing = cameraFacing) => {
    stopCamera();
    const requestId = cameraRequestRef.current;
    setCameraState('starting');
    setCameraError('');

    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('Hindi suportado ang camera sa browser o device na ito.');
      }

      const constraints: MediaStreamConstraints = {
        audio: false,
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          ...(deviceId
            ? { deviceId: { exact: deviceId } }
            : { facingMode: { ideal: facing } }),
        },
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (requestId !== cameraRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      mediaStreamRef.current = stream;
      if (!videoRef.current) throw new Error('Hindi makita ang camera preview element.');
      videoRef.current.srcObject = stream;
      await videoRef.current.play();

      if (requestId !== cameraRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      setCameraState('on');

      // Enumerate available devices for camera switcher
      try {
        const found = await navigator.mediaDevices.enumerateDevices();
        const videoDevs = found.filter((d) => d.kind === 'videoinput');
        setDevices(videoDevs);
        const activeTrack = stream.getVideoTracks()[0];
        const activeDevId = activeTrack?.getSettings()?.deviceId;
        if (activeDevId) setSelectedDeviceId(activeDevId);
      } catch {}
    } catch (error) {
      if (requestId !== cameraRequestRef.current) return;
      stopCamera();
      setCameraState('error');
      const message = error instanceof Error ? error.message : '';
      if (/notallowed|permission/i.test(message)) {
        setCameraError('Kailangan ang pahintulot sa camera para sa live health scanning. Pakipindot ang allow o baguhin sa browser settings.');
      } else if (/notfound|device/i.test(message)) {
        setCameraError('Walang camera na makita sa device na ito.');
      } else {
        setCameraError('Hindi mabuksan ang camera. Pakitingnan ang camera access at subukan muli.');
      }
    }
  }, [cameraFacing, selectedDeviceId, stopCamera]);

  // Automatic camera initialization on mount
  useEffect(() => {
    void startCamera();
    return () => {
      stopCamera();
    };
  }, [startCamera, stopCamera]);

  // ── Frame Capture Helper ───────────────────────────────────────────────────
  const captureFrameFromVideo = useCallback((videoElement: HTMLVideoElement): { dataUrl: string; quality: FrameQualityResult } => {
    const canvas = canvasRef.current || document.createElement('canvas');
    if (videoElement.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !videoElement.videoWidth) {
      throw new Error('Hintaying luminaw ang camera preview bago kumuha.');
    }

    const scale = Math.min(1, 540 / videoElement.videoWidth);
    canvas.width = Math.max(1, Math.round(videoElement.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(videoElement.videoHeight * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Hindi ma-process ang camera image.');

    context.drawImage(videoElement, 0, 0, canvas.width, canvas.height);
    const quality = evaluateFrameQuality(context, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.74);

    return { dataUrl, quality };
  }, []);

  // ── Continuous Live Observation Loop with Temporal Consistency ────────────
  useEffect(() => {
    if (cameraState !== 'on' || !liveScanActive || !session?.access_token) {
      if (liveScanTimerRef.current) {
        window.clearInterval(liveScanTimerRef.current);
        liveScanTimerRef.current = null;
      }
      return;
    }

    const runSingleLiveScan = async () => {
      if (isAnalyzingLiveRef.current || !videoRef.current || isRecordingVideo) return;
      if (document.hidden) return; // Pause when tab is backgrounded

      try {
        const frame1 = captureFrameFromVideo(videoRef.current);

        if (!frame1.quality.isAcceptable) {
          setLiveQualityNote(frame1.quality.reason || 'Pinaayos ang anggulo para sa pagsusuri…');
          return;
        }

        setLiveQualityNote('');
        isAnalyzingLiveRef.current = true;

        // Capture a second frame 450ms later for live multi-frame video observation
        await new Promise((r) => window.setTimeout(r, 450));
        if (!videoRef.current) return;
        const frame2 = captureFrameFromVideo(videoRef.current);
        const dataUrl = frame2.quality.isAcceptable ? frame2.dataUrl : frame1.dataUrl;
        const framesPayload = frame2.quality.isAcceptable
          ? [
              { image: frame1.dataUrl, timestampSec: 0 },
              { image: frame2.dataUrl, timestampSec: 0.45 },
            ]
          : [{ image: frame1.dataUrl, timestampSec: 0 }];

        const res = await fetch('/api/health/screen', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            animalId: selectedAnimalId || undefined,
            frames: framesPayload,
            scanMethod: 'live_camera',
          }),
        });

        if (!res.ok) {
          isAnalyzingLiveRef.current = false;
          return;
        }

        const data = await res.json();
        const obsTime = new Date().toLocaleTimeString('fil-PH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        setLastObservationTime(obsTime);

        const rawQuality = data.evidence_quality;
        const normalizedQuality: 'high' | 'moderate' | 'limited' | 'insufficient' =
          rawQuality === 'high' ? 'high' : rawQuality === 'limited' || rawQuality === 'low' ? 'limited' : rawQuality === 'insufficient' ? 'insufficient' : 'moderate';

        const rawSpecies = data.detected_species || data.species;
        const normSpecies: 'goat' | 'sheep' | 'unknown' =
          rawSpecies === 'sheep' ? 'sheep' : rawSpecies === 'goat' ? 'goat' : 'unknown';

        const newObs: TemporalObservation = {
          timestamp: Date.now(),
          species: normSpecies,
          riskLevel: data.risk_level || 'NORMAL',
          symptoms: data.observed_symptoms || [],
          possibleConditions: data.possible_conditions_detailed || [],
          recommendation: data.recommendation || 'Ipagpatuloy ang regular na pagsubaybay.',
          evidenceQuality: normalizedQuality,
          imageUrl: dataUrl,
        };

        // Append to temporal buffer (keep last 4 observations)
        const updatedBuffer = [...temporalBufferRef.current.slice(-3), newObs];
        temporalBufferRef.current = updatedBuffer;

        // Preserve all credible AI-detected symptoms without silently downgrading to NORMAL
        const candidateSymptoms = newObs.symptoms;
        const confirmedSymptoms: VetObservedSymptom[] = candidateSymptoms.filter((sym) => {
          const occurrences = updatedBuffer.filter((obs) =>
            obs.symptoms.some((s) => s.category === sym.category || s.tagalog === sym.tagalog),
          ).length;
          const conf = typeof sym.confidence === 'number' ? sym.confidence : 0.75;
          return occurrences >= 2 || conf >= 0.45 || newObs.riskLevel !== 'NORMAL';
        });

        // Never downgrade backend-detected risk to NORMAL when abnormalities are present
        let effectiveRisk: VetRiskLevel = newObs.riskLevel;
        if (confirmedSymptoms.length > 0 && effectiveRisk === 'NORMAL') {
          const hasSevere = confirmedSymptoms.some((s) => s.severity === 'severe');
          const hasModerate = confirmedSymptoms.some((s) => s.severity === 'moderate');
          effectiveRisk = hasSevere ? 'HIGH RISK' : hasModerate ? 'MODERATE RISK' : 'LOW RISK';
        }

        if (effectiveRisk === 'NORMAL') {
          setConsecutiveNormalCount((c) => c + 1);
        } else {
          setConsecutiveNormalCount(0);
        }

        // Build consolidated VetAssessment
        const consolidatedAssessment: VetAssessment = {
          animalId: selectedAnimalId || 'unassigned',
          animalName: selectedAnimal ? selectedAnimal.name : 'Pangkalahatang Pagsusuri',
          species: newObs.species,
          scanDate: new Date().toISOString(),
          scanMethod: 'live_camera',
          evidenceQuality: newObs.evidenceQuality,
          riskLevel: effectiveRisk,
          assessmentStatus: data.assessment_status || undefined,
          aiConfidence: typeof data.ai_confidence === 'number' ? data.ai_confidence : undefined,
          explanation: data.explanation || undefined,
          initialObservedSymptoms: data.initial_observed_symptoms || confirmedSymptoms,
          videoConfirmedFindings: data.video_confirmed_findings || undefined,
          observedSymptoms: confirmedSymptoms,
          frameObservations: [
            {
              frameIndex: 0,
              timestampSec: 0,
              timestampLabel: obsTime,
              symptoms: confirmedSymptoms.map((s) => s.tagalog),
              confidence: typeof data.ai_confidence === 'number' ? data.ai_confidence / 100 : 0.85,
              sharpnessScore: 0.88,
            },
          ],
          possibleConditions:
            effectiveRisk === 'NORMAL' && (!newObs.possibleConditions || newObs.possibleConditions.length === 0)
              ? []
              : newObs.possibleConditions,
          recommendedNextActions: data.recommended_next_actions || [newObs.recommendation],
          vetExaminationRecommended: data.vet_examination_recommended || (effectiveRisk === 'EMERGENCY' ? 'urgent' : 'monitoring_only'),
          followUpInstructions: data.follow_up_instructions || 'Muling suriin gamit ang camera bukas.',
          followUpDate: data.follow_up_date || null,
          analysisModel: data.analysis_model || 'ai-veterinary-vision',
          imageUrl: dataUrl,
          insufficientEvidenceMessage:
            data.insufficient_evidence_message || (normalizedQuality === 'insufficient' ? data.concern : null),
        };

        setAssessment(consolidatedAssessment);

        // Lock real-time object tracker onto the detected animal's head
        if (data.animal_visible !== false && normSpecies !== 'unknown' && normalizedQuality !== 'insufficient') {
          if (Array.isArray(data.bounding_boxes) && data.bounding_boxes.length > 0) {
            const initialBox: TrackedBox = { ...data.bounding_boxes[0], riskLevel: effectiveRisk };
            if (!trackerRef.current) trackerRef.current = new LiveAnimalTracker();
            if (videoRef.current) {
              trackerRef.current.initFromVideo(videoRef.current, initialBox);
            }
            setBoundingBoxes([initialBox]);
          } else {
            trackerRef.current?.reset();
            setBoundingBoxes([]);
          }
          setSavedRecordId('');
          setLiveScanActive(false);
        } else {
          trackerRef.current?.reset();
          setBoundingBoxes([]);
        }
      } catch (err) {
        // Silent fail on single live frame to keep stream fluid
      } finally {
        isAnalyzingLiveRef.current = false;
      }
    };

    const initialTimeout = window.setTimeout(() => {
      void runSingleLiveScan();
    }, 1200);
    const interval = window.setInterval(() => {
      void runSingleLiveScan();
    }, 4000);

    liveScanTimerRef.current = interval;
    return () => {
      window.clearTimeout(initialTimeout);
      window.clearInterval(interval);
    };
  }, [cameraState, liveScanActive, selectedAnimal, selectedAnimalId, session?.access_token, captureFrameFromVideo, isRecordingVideo]);

  // ── 30 FPS Fast & Smooth Real-Time Bounding Box Tracking Loop ───────────────
  useEffect(() => {
    if (cameraState !== 'on') return;

    const trackTimer = window.setInterval(() => {
      if (!trackerRef.current?.isActive() || !videoRef.current || document.hidden) return;
      const updated = trackerRef.current.updateFromVideo(videoRef.current);
      if (updated) {
        setBoundingBoxes([updated]);
      } else {
        trackerRef.current.reset();
        setBoundingBoxes([]);
      }
    }, 33);

    return () => {
      window.clearInterval(trackTimer);
    };
  }, [cameraState]);

  // ── Re-acquire New Head Automatically When Previous Animal Leaves Frame ────
  useEffect(() => {
    if (
      cameraState !== 'on' ||
      liveScanActive ||
      isRecordingVideo ||
      confirmationVideoMode ||
      boundingBoxes.length > 0
    ) {
      return;
    }

    let cancelled = false;
    const searchForNewHead = async () => {
      if (cancelled || !videoRef.current || isAnalyzingLiveRef.current || document.hidden) return;
      if (trackerRef.current?.isActive()) return;

      const { dataUrl, quality } = captureFrameFromVideo(videoRef.current);
      if (!quality.isAcceptable) return;

      isAnalyzingLiveRef.current = true;
      try {
        const res = await fetch('/api/health/screen', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
          },
          body: JSON.stringify({
            animalId: selectedAnimalId || undefined,
            image: dataUrl,
            scanMethod: 'live_camera',
            bboxOnly: true,
          }),
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (
          !cancelled &&
          data.animal_visible !== false &&
          Array.isArray(data.bounding_boxes) &&
          data.bounding_boxes.length > 0 &&
          videoRef.current
        ) {
          const newBox: TrackedBox = {
            ...data.bounding_boxes[0],
            riskLevel: data.risk_level || 'NORMAL',
          };
          if (!trackerRef.current) trackerRef.current = new LiveAnimalTracker();
          trackerRef.current.initFromVideo(videoRef.current, newBox);
          setBoundingBoxes([newBox]);
        }
      } catch {
        // Silent fail while searching for next head
      } finally {
        isAnalyzingLiveRef.current = false;
      }
    };

    const quickTimer = window.setTimeout(() => {
      void searchForNewHead();
    }, 450);
    const pollTimer = window.setInterval(() => {
      void searchForNewHead();
    }, 2400);

    return () => {
      cancelled = true;
      window.clearTimeout(quickTimer);
      window.clearInterval(pollTimer);
    };
  }, [
    cameraState,
    liveScanActive,
    isRecordingVideo,
    confirmationVideoMode,
    boundingBoxes.length,
    selectedAnimalId,
    session?.access_token,
    captureFrameFromVideo,
  ]);

  // ── Manual Snapshot Analysis ───────────────────────────────────────────────
  const handleSnapLiveCamera = async () => {
    if (!videoRef.current || cameraState !== 'on') return;
    try {
      const { dataUrl, quality } = captureFrameFromVideo(videoRef.current);
      if (!quality.isAcceptable) {
        toast(quality.reason || 'Ayusin muna ang anggulo o ilaw bago kumuha.', 'warning');
        return;
      }
      setCapturedImage(dataUrl);
      await executeManualAnalysis({ image: dataUrl, scanMethod: 'live_camera' });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi makunan ang larawan.', 'error');
    }
  };

  // ── Video Recording (15–30s Confirmation Clip with Review/Retake) ───────────
  const startRecordingShortVideo = () => {
    if (!mediaStreamRef.current || cameraState !== 'on') return;
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (recordedVideoUrl) {
      URL.revokeObjectURL(recordedVideoUrl);
      setRecordedVideoUrl('');
    }
    recordedChunksRef.current = [];
    recordingSecondsRef.current = 0;
    setRecordedDurationSec(0);
    setConfirmationVideoMode(true);
    setLiveScanActive(false);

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

      recorder.onstop = () => {
        if (recordingTimerRef.current !== null) {
          window.clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        setIsRecordingVideo(false);
        const blob = new Blob(recordedChunksRef.current, { type: mime });
        if (blob.size === 0) {
          toast('Walang video data na naitala. Subukan muli.', 'warning');
          return;
        }
        const videoUrl = URL.createObjectURL(blob);
        setRecordedVideoUrl(videoUrl);
        setUploadedVideoUrl(videoUrl);
        setRecordedDurationSec(Math.max(1, recordingSecondsRef.current));
        toast('Naitala ang video! Panoorin muna at i-submit para sa AI analysis.', 'info');
      };

      recorder.start(500);
      setIsRecordingVideo(true);
      setRecordingSeconds(0);

      let secs = 0;
      recordingTimerRef.current = window.setInterval(() => {
        secs += 1;
        recordingSecondsRef.current = secs;
        setRecordingSeconds(secs);
        if (secs >= 30) {
          if (recordingTimerRef.current !== null) {
            window.clearInterval(recordingTimerRef.current);
            recordingTimerRef.current = null;
          }
          if (recorder.state === 'recording') recorder.stop();
        }
      }, 1000);
    } catch {
      toast('Hindi masuportahan ang video recording sa browser na ito.', 'error');
    }
  };

  const stopRecordingVideo = () => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  // ── Multi-Frame Video Extraction & Analysis ────────────────────────────────
  const extractFramesAndAnalyzeVideo = async (
    videoUrl: string,
    options?: { durationSec?: number; initialAssessment?: VetAssessment | null },
  ) => {
    if (analyzingManual) return;
    setAnalyzingManual(true);
    setManualProgress(15);
    setManualStatusText('Kumukuha ng mga keyframes mula sa video clip…');

    try {
      const tempVideo = document.createElement('video');
      tempVideo.src = videoUrl;
      tempVideo.muted = true;
      tempVideo.playsInline = true;

      await new Promise<void>((resolve, reject) => {
        tempVideo.onloadedmetadata = () => resolve();
        tempVideo.onerror = () => reject(new Error('Hindi mabuksan ang video file.'));
      });

      const rawDur = Number.isFinite(tempVideo.duration) && tempVideo.duration > 0
        ? tempVideo.duration
        : (options?.durationSec ?? 15);
      const duration = Math.min(Math.max(rawDur, 1), 35);

      // Sample 6 evenly distributed timestamps across the video clip
      const sampleCount = 6;
      const timestamps = Array.from({ length: sampleCount }, (_, idx) => {
        if (duration <= 1.2) return Number((0.15 + idx * 0.15).toFixed(2));
        const ratio = (idx + 0.5) / sampleCount;
        return Number(Math.min(Math.max(duration * ratio, 0.2), Math.max(duration - 0.2, 0.2)).toFixed(2));
      });

      const acceptableFrames: Array<{ image: string; timestampSec: number }> = [];
      const fallbackFrames: Array<{ image: string; timestampSec: number }> = [];

      for (let i = 0; i < timestamps.length; i += 1) {
        const ts = timestamps[i];
        setManualStatusText(`Sinusuri ang video frame ${i + 1} ng ${timestamps.length} (${ts.toFixed(1)}s)…`);
        setManualProgress(15 + Math.round(((i + 1) / timestamps.length) * 35));

        await new Promise<void>((resSeek) => {
          tempVideo.currentTime = ts;
          tempVideo.onseeked = () => {
            try {
              const { dataUrl, quality } = captureFrameFromVideo(tempVideo);
              const frameEntry = { image: dataUrl, timestampSec: ts };
              fallbackFrames.push(frameEntry);
              if (quality.isAcceptable) {
                acceptableFrames.push(frameEntry);
              }
            } catch {}
            resSeek();
          };
        });
      }

      const frames = acceptableFrames.length >= 2 ? acceptableFrames : fallbackFrames;
      if (frames.length === 0) {
        throw new Error('Walang malinaw na frame na nakuha sa video clip.');
      }

      const sig = `${Math.round(duration)}-${frames.length}-${frames[0].image.slice(-32)}`;
      if (submittedVideoSigRef.current === sig) {
        toast('Nasuri na ang video na ito. Mag-record ng bagong video kung nais ulitin.', 'warning');
        return;
      }
      submittedVideoSigRef.current = sig;

      await executeManualAnalysis({
        frames,
        scanMethod: 'video_scan',
        videoDurationSec: Math.round(options?.durationSec ?? duration),
        submissionSignature: sig,
        initialAssessment: options?.initialAssessment ?? assessment,
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Nabigo ang video analysis.', 'error');
    } finally {
      setAnalyzingManual(false);
    }
  };

  // ── Execute High-Precision Analysis (Snapshot / Multi-frame) ────────────────
  const executeManualAnalysis = async (payload: {
    image?: string;
    frames?: Array<{ image: string; timestampSec: number }>;
    scanMethod: string;
    videoDurationSec?: number;
    submissionSignature?: string;
    initialAssessment?: VetAssessment | null;
  }) => {
    setAnalyzingManual(true);
    setManualProgress(60);
    setManualStatusText(
      payload.scanMethod === 'video_scan'
        ? 'Pinaghahambing ng AI Veterinary Engine ang initial findings at video frames…'
        : 'Sinusuri ng AI Veterinary Engine ang tindig, mata, at balat…',
    );

    try {
      const res = await fetch('/api/health/screen', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          animalId: selectedAnimalId || undefined,
          image: payload.image,
          frames: payload.frames,
          scanMethod: payload.scanMethod,
          videoDurationSec: payload.videoDurationSec,
          submissionSignature: payload.submissionSignature,
          initialAssessment: payload.initialAssessment
            ? {
                riskLevel: payload.initialAssessment.riskLevel,
                observedSymptoms: payload.initialAssessment.observedSymptoms,
                possibleConditions: payload.initialAssessment.possibleConditions,
              }
            : undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Hindi natapos ang scan.');

      const rawQuality = data.evidence_quality;
      const normalizedQuality: 'high' | 'moderate' | 'limited' | 'insufficient' =
        rawQuality === 'high' ? 'high' : rawQuality === 'limited' || rawQuality === 'low' ? 'limited' : rawQuality === 'insufficient' ? 'insufficient' : 'moderate';

      const rawSpecies = data.detected_species || data.species;
      const normSpecies: 'goat' | 'sheep' | 'unknown' =
        rawSpecies === 'sheep' ? 'sheep' : rawSpecies === 'goat' ? 'goat' : 'unknown';

      const newAssessment: VetAssessment = {
        animalId: selectedAnimalId || 'unassigned',
        animalName: selectedAnimal ? selectedAnimal.name : 'Pangkalahatang Pagsusuri',
        species: normSpecies,
        scanDate: new Date().toISOString(),
        scanMethod: payload.scanMethod as any,
        evidenceQuality: normalizedQuality,
        riskLevel: data.risk_level || 'NORMAL',
        assessmentStatus: data.assessment_status || undefined,
        aiConfidence: typeof data.ai_confidence === 'number' ? data.ai_confidence : undefined,
        explanation: data.explanation || undefined,
        initialObservedSymptoms: data.initial_observed_symptoms || payload.initialAssessment?.observedSymptoms || undefined,
        videoConfirmedFindings: data.video_confirmed_findings || undefined,
        isVideoReassessment: Boolean(data.is_video_reassessment ?? (payload.scanMethod === 'video_scan')),
        videoDurationSec: data.video_duration_sec ?? payload.videoDurationSec,
        observedSymptoms: data.observed_symptoms || [],
        frameObservations: data.frame_observations || [],
        possibleConditions: data.possible_conditions_detailed || [],
        recommendedNextActions: data.recommended_next_actions || [data.recommendation || 'Ipagpatuloy ang pagsubaybay.'],
        vetExaminationRecommended: data.vet_examination_recommended || 'monitoring_only',
        followUpInstructions: data.follow_up_instructions || 'Muling suriin kung magpatuloy ang mga senyales.',
        followUpDate: data.follow_up_date || null,
        analysisModel: data.analysis_model || 'ai-veterinary-vision',
        imageUrl: payload.image || payload.frames?.[0]?.image || null,
        insufficientEvidenceMessage:
          data.insufficient_evidence_message || (normalizedQuality === 'insufficient' ? data.concern : null),
      };

      setAssessment(newAssessment);
      setSavedRecordId('');
      if (payload.scanMethod === 'video_scan') {
        setConfirmationVideoMode(false);
        setRecordedVideoUrl('');
      }
      if (data.animal_visible !== false && normSpecies !== 'unknown' && normalizedQuality !== 'insufficient') {
        setLiveScanActive(false);
      }
      setManualProgress(100);
      setManualStatusText('Kumpleto ang pagsusuri!');
      toast(`Kumpleto ang pagsusuri: ${newAssessment.riskLevel}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Error during analysis', 'error');
    } finally {
      setAnalyzingManual(false);
    }
  };

  // ── Save Assessment to Database ────────────────────────────────────────────
  const handleSaveAssessment = async (
    assessToSave = assessment,
    targetAnimal = selectedAnimal,
    options?: { silent?: boolean },
  ) => {
    if (!assessToSave || !user) return;

    // Prompt animal selection if not yet selected (only on manual trigger)
    if (!targetAnimal) {
      if (!options?.silent) {
        setShowAnimalSelectModal(true);
      }
      return;
    }

    if (saveBusyRef.current) return;
    saveBusyRef.current = true;
    setSaving(true);

    try {
      const legacyStatus =
        assessToSave.riskLevel === 'EMERGENCY' || assessToSave.riskLevel === 'HIGH RISK'
          ? 'attention'
          : assessToSave.riskLevel === 'MODERATE RISK' || assessToSave.riskLevel === 'LOW RISK'
            ? 'watch'
            : 'healthy';

      const concernText =
        assessToSave.observedSymptoms.map((s) => s.tagalog).join(', ') || 'Normal ang nakikitang itsura';
      const affectedAreaText =
        assessToSave.observedSymptoms.map((s) => s.category).join(', ') || null;

      const payload: Record<string, any> = {
        user_id: user.id,
        animal_id: targetAnimal.id,
        prediction: assessToSave.riskLevel === 'NORMAL' ? 'normal_appearance' : 'possible_health_concern',
        model_version: assessToSave.analysisModel,
        risk_level: assessToSave.riskLevel,
        visible_status: legacyStatus,
        observed_concern: concernText,
        affected_area: affectedAreaText,
        recommendation: assessToSave.recommendedNextActions.join(' '),
        goat_detected: assessToSave.species === 'goat',
        detected_species: assessToSave.species,
        scan_type: assessToSave.scanMethod,
        screening_source: assessToSave.scanMethod === 'video_scan' ? 'video_upload' : 'phone_camera',
        indicators: {
          symptoms: assessToSave.observedSymptoms,
          frame_observations: assessToSave.frameObservations,
          possible_conditions: assessToSave.possibleConditions,
          evidence_quality: assessToSave.evidenceQuality,
          vet_examination_recommended: assessToSave.vetExaminationRecommended,
          follow_up_instructions: assessToSave.followUpInstructions,
          follow_up_date: assessToSave.followUpDate,
          assessment_status: assessToSave.assessmentStatus,
          ai_confidence: assessToSave.aiConfidence,
          explanation: assessToSave.explanation,
          initial_observed_symptoms: assessToSave.initialObservedSymptoms,
          video_confirmed_findings: assessToSave.videoConfirmedFindings,
          is_video_reassessment: assessToSave.isVideoReassessment,
          video_duration_sec: assessToSave.videoDurationSec,
        },
      };

      const { data, error } = await supabase
        .from('camera_health_screenings')
        .insert(payload)
        .select('id')
        .single();

      if (!error && data) {
        setSavedRecordId(data.id);
        setShowAnimalSelectModal(false);
        if (!options?.silent) {
          toast(`Naitala ang pagsusuri sa rekord ni ${targetAnimal.name}. Magsisimula ulit ang live scan…`, 'success');
        }

        // Internal background self-learning pipeline ingestion (zero farmer UI)
        void fetch('/api/health/training', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
          },
          body: JSON.stringify({
            action: 'ingest_sample',
            animalId: targetAnimal.id,
            sourceScreeningId: data.id,
            species: assessToSave.species,
            symptomCategory: assessToSave.observedSymptoms[0]?.category || 'normal',
            symptomLabel: assessToSave.observedSymptoms[0]?.tagalog || 'Normal Appearance',
            imageUrl: assessToSave.imageUrl,
          }),
        }).catch(() => {});

        void refresh();

        // Automatically resume live scanning after saving the captured result
        window.setTimeout(() => {
          temporalBufferRef.current = [];
          trackerRef.current?.reset();
          setBoundingBoxes([]);
          setSavedRecordId('');
          setAssessment(null);
          setLiveScanActive(true);
        }, 1200);
      } else {
        throw new Error(error?.message || 'Hindi maitala sa database.');
      }
    } catch (err) {
      if (!options?.silent) {
        toast(err instanceof Error ? err.message : 'Error saving assessment', 'error');
      }
    } finally {
      saveBusyRef.current = false;
      setSaving(false);
    }
  };

  // Switch camera facing mode (front/rear)
  const toggleCameraFacing = () => {
    const nextFacing = cameraFacing === 'environment' ? 'user' : 'environment';
    setCameraFacing(nextFacing);
    void startCamera('', nextFacing);
  };

  return (
    <main className="health-screen-page">
      {/* ── Page Header ── */}
      <header className="health-screen-heading">
        <div>
          <span className="health-screen-eyebrow">
            <Stethoscope size={15} /> ALPASFARM PROFESSIONAL AI VETERINARIAN
          </span>
          <h1>AI Health Scanner</h1>
          <p>
            Awtomatikong live video scanner para sa maagang pagtukoy ng mga nakikitang sakit sa Kambing at Tupa.
          </p>
        </div>

        {/* Live Status Indicator */}
        <div className="health-screen-live-badge">
          <span className={`pulse-dot ${cameraState === 'on' ? 'active' : 'inactive'}`} />
          <span>
            {cameraState === 'on'
              ? liveScanActive
                ? 'LIVE AUTO-SCAN ACTIVE'
                : 'CAPTURE READY (I-SAVE PARA MAG-SCAN MULI)'
              : cameraState === 'starting'
                ? 'BINUBUKSAN ANG CAMERA…'
                : 'OFFLINE'}
          </span>
        </div>
      </header>

      {/* ── Animal Selection Bar ── */}
      <section className="health-screen-animal-bar">
        <div className="animal-bar-left">
          <label htmlFor="top-animal-select" className="animal-bar-label">
            Sinusuring Hayop:
          </label>
          <select
            id="top-animal-select"
            value={selectedAnimalId}
            onChange={(e) => {
              setSelectedAnimalId(e.target.value);
              setSavedRecordId('');
              lastAutoSavedSigRef.current = '';
              temporalBufferRef.current = [];
              trackerRef.current?.reset();
              setBoundingBoxes([]);
              setAssessment(null);
              setLiveScanActive(true);
            }}
            className="animal-bar-select"
          >
            <option value="">Pangkalahatang Pagsusuri (General Scan)</option>
            {farmAnimals.map((a) => (
              <option key={a.id} value={a.id}>
                {animalLabel(a)}
              </option>
            ))}
          </select>
        </div>

        {selectedAnimal && (
          <div className="animal-bar-meta">
            <span className="animal-meta-chip">
              Kasaysayan: <strong>{animalHealthHistoryCount} nakaraang scan</strong>
            </span>
            {showManualControls && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => navigate(`/animals/${selectedAnimal.id}`)}
              >
                Tingnan ang Profile
              </Button>
            )}
          </div>
        )}
      </section>

      {/* ── Main Two-Column Scanning Interface ── */}
      <div className="health-screen-grid">
        {/* Left Column: Live Camera & Collapsible Capture Tools */}
        <div className="health-scanner-stage">
          <div
            className="health-camera-container"
            style={cameraState === 'on' && videoAspectRatio ? { aspectRatio: String(videoAspectRatio) } : undefined}
          >
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth > 0 && v.videoHeight > 0) {
                  setVideoAspectRatio(v.videoWidth / v.videoHeight);
                }
              }}
              className={`health-camera-video ${cameraState === 'on' ? 'visible' : 'hidden'}`}
            />

            {/* Live AI Scanner Viewfinder Reticle (Active while scanning) */}
            {cameraState === 'on' && liveScanActive && !isRecordingVideo && (
              <div className="scanner-reticle-overlay" aria-hidden="true">
                <span className="reticle-corner tl" />
                <span className="reticle-corner tr" />
                <span className="reticle-corner bl" />
                <span className="reticle-corner br" />
                <div className="scanner-laser-line" />
              </div>
            )}

            {/* Real-Time Animal Detection Bounding Boxes */}
            {cameraState === 'on' && boundingBoxes.length > 0 && (
              <div className="live-bbox-overlay" aria-hidden="true">
                {boundingBoxes.map((box, idx) => {
                  const boxColor =
                    box.riskLevel === 'EMERGENCY' || box.riskLevel === 'HIGH RISK'
                      ? '#ef4444'
                      : box.riskLevel === 'MODERATE RISK' || box.riskLevel === 'LOW RISK'
                        ? '#f59e0b'
                        : '#22c55e';
                  return (
                    <div
                      key={idx}
                      className="live-bbox-box"
                      style={{
                        left: `${box.xPct}%`,
                        top: `${box.yPct}%`,
                        width: `${box.wPct}%`,
                        height: `${box.hPct}%`,
                        borderColor: boxColor,
                        boxShadow: `0 0 0 1px rgba(0,0,0,0.35), inset 0 0 18px ${boxColor}22`,
                      }}
                    >
                      <span
                        className="live-bbox-label"
                        style={{ backgroundColor: boxColor }}
                      >
                        {box.label}
                        {box.riskLevel ? ` · ${box.riskLevel}` : ''}
                        {box.confidence ? ` · ${Math.round(box.confidence * 100)}%` : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Subtle Floating Camera Flip Icon on Video */}
            {cameraState === 'on' && (
              <button
                type="button"
                className="camera-flip-floating-btn"
                onClick={toggleCameraFacing}
                title="Iikot ang Camera (Harap/Likod)"
                aria-label="Iikot ang Camera"
              >
                <RefreshCw size={15} />
              </button>
            )}

            {/* Camera Permission / Error / Offline State */}
            {cameraState !== 'on' && (
              <div className="health-camera-overlay">
                <CameraOff size={48} className="overlay-icon" />
                <h3>
                  {cameraState === 'starting'
                    ? 'Awtomatikong Binubuksan ang Camera…'
                    : cameraError || 'Nakasara ang Camera'}
                </h3>
                <p>
                  {cameraState === 'starting'
                    ? 'Pindutin ang "Allow" sa prompt ng browser upang magsimula ang auto-scanner.'
                    : 'Kailangan ang camera upang awtomatikong masuri ang hitsura, tindig, at mga mata ng alagang hayop.'}
                </p>
                {cameraState === 'error' && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void startCamera()}
                    leftIcon={<Camera size={16} />}
                  >
                    Subukan Muli
                  </Button>
                )}
              </div>
            )}

            {/* Video Recording Indicator */}
            {isRecordingVideo && (
              <div className="recording-pill">
                <span className="recording-dot" />
                NAGRE-RECORD NG VIDEO: 00:{String(recordingSeconds).padStart(2, '0')} / 00:30
              </div>
            )}

            {/* Live Observation HUD */}
            {cameraState === 'on' && !isRecordingVideo && (
              <div className="live-camera-hud">
                <div className="hud-status">
                  <span className="hud-indicator" />
                  <span>
                    {liveScanActive
                      ? `Live Auto-Scan: ${lastObservationTime || 'Aktibo…'}`
                      : `Na-capture (${lastObservationTime}) — I-save ang resulta para mag-scan muli`}
                  </span>
                </div>
                {liveQualityNote && liveScanActive && (
                  <div className="hud-quality-warning">
                    <AlertTriangle size={13} /> {liveQualityNote}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── Inline 15–30s Video Confirmation & Review/Retake Panel ── */}
          {confirmationVideoMode && (
            <div className="video-confirm-panel">
              <div className="video-confirm-header">
                <div>
                  <h4>
                    <Video size={16} /> Video Confirmation (15–30 Segundo)
                  </h4>
                  <p>
                    Mag-record ng 15–30 segundong video gamit ang camera upang suriin ng AI ang paghinga, paggalaw, mata, ilong, at bibig.
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (isRecordingVideo) stopRecordingVideo();
                    if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
                    setRecordedVideoUrl('');
                    setRecordedDurationSec(0);
                    setConfirmationVideoMode(false);
                  }}
                  leftIcon={<X size={14} />}
                >
                  Isara
                </Button>
              </div>

              {assessment?.possibleConditions && assessment.possibleConditions.length > 0 && (
                <div className="video-confirm-checklist">
                  <strong>Mga Kailangang Suriin sa Video:</strong>
                  <ul>
                    {Array.from(
                      new Set(
                        assessment.possibleConditions.flatMap((c) =>
                          c.additionalAssessmentRequired && c.additionalAssessmentRequired.length > 0
                            ? c.additionalAssessmentRequired
                            : ['Obserbahan ang paghinga at tindig', 'Kunin nang malinaw ang ilong, mata, at bibig'],
                        ),
                      ),
                    )
                      .slice(0, 6)
                      .map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                  </ul>
                </div>
              )}

              {!recordedVideoUrl ? (
                <div className="video-review-actions">
                  {!isRecordingVideo ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={startRecordingShortVideo}
                      disabled={cameraState !== 'on' || analyzingManual}
                      leftIcon={<Video size={15} />}
                    >
                      Simulan ang Pag-record (15–30s)
                    </Button>
                  ) : (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={stopRecordingVideo}
                      leftIcon={<Square size={15} />}
                    >
                      Itigil ang Pag-record ({recordingSeconds}s / 30s)
                    </Button>
                  )}
                  <span style={{ fontSize: 12, color: 'var(--alpafarm-text-muted, #64748b)' }}>
                    {isRecordingVideo
                      ? recordingSeconds < 15
                        ? `Ituloy hanggang 15–30s para sa pinakamalinaw na ebidensya (${15 - recordingSeconds}s pa)`
                        : 'Sapat na ang haba — maaari nang itigil o ituloy hanggang 30s.'
                      : 'Panatilihing nakatutok ang camera sa hayop.'}
                  </span>
                </div>
              ) : (
                <>
                  <video
                    src={recordedVideoUrl}
                    controls
                    playsInline
                    className="video-review-player"
                  />
                  <div className="video-review-actions">
                    <Button
                      variant="primary"
                      size="sm"
                      loading={analyzingManual}
                      disabled={analyzingManual}
                      onClick={() =>
                        void extractFramesAndAnalyzeVideo(recordedVideoUrl, {
                          durationSec: recordedDurationSec,
                          initialAssessment: assessment,
                        })
                      }
                      leftIcon={<Sparkles size={15} />}
                    >
                      I-submit para sa AI Video Analysis ({recordedDurationSec}s)
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={analyzingManual}
                      onClick={() => {
                        URL.revokeObjectURL(recordedVideoUrl);
                        setRecordedVideoUrl('');
                        setRecordedDurationSec(0);
                      }}
                      leftIcon={<RefreshCw size={15} />}
                    >
                      Ulitin (Retake)
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── Collapsible Manual Controls Bar (Hidden by Default) ── */}
          <div className="scanner-controls-collapsible">
            <div className="scanner-auto-bar">
              <span className="scanner-auto-hint">
                <Sparkles size={14} />
                {liveScanActive
                  ? 'Awtomatiko ang live pag-scan habang nakatutok ang camera'
                  : 'Naka-hold ang live capture — pindutin ang "I-save sa Health History" para mag-scan ulit'}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {!liveScanActive && (
                  <button
                    type="button"
                    className="scanner-toggle-controls-btn"
                    style={{ borderColor: '#238b45', color: '#238b45' }}
                    onClick={() => {
                      temporalBufferRef.current = [];
                      trackerRef.current?.reset();
                      setBoundingBoxes([]);
                      setSavedRecordId('');
                      setAssessment(null);
                      setLiveScanActive(true);
                    }}
                  >
                    <RefreshCw size={13} /> Scan Ulit
                  </button>
                )}
                <button
                  type="button"
                  className="scanner-toggle-controls-btn"
                  onClick={() => {
                    setShowManualControls((prev) => {
                      if (prev) setShowUploadDrawer(false);
                      return !prev;
                    });
                  }}
                >
                  <SlidersHorizontal size={13} />
                  {showManualControls ? (
                    <>Itago ang Manual Controls <ChevronUp size={14} /></>
                  ) : (
                    <>Ipakita ang Manual Controls <ChevronDown size={14} /></>
                  )}
                </button>
              </div>
            </div>

            {showManualControls && (
              <div className="health-camera-toolbar">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleSnapLiveCamera}
                  loading={analyzingManual}
                  disabled={cameraState !== 'on' || analyzingManual}
                  leftIcon={<ScanEye size={16} />}
                >
                  Kunan ng Snapshot
                </Button>

                {!isRecordingVideo ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={startRecordingShortVideo}
                    disabled={cameraState !== 'on' || analyzingManual}
                    leftIcon={<Video size={16} />}
                  >
                    Mag-record ng Video (15–30s)
                  </Button>
                ) : (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={stopRecordingVideo}
                    leftIcon={<Square size={16} />}
                  >
                    Itigil ang Pag-record
                  </Button>
                )}

                {devices.length > 1 ? (
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => {
                      setSelectedDeviceId(e.target.value);
                      void startCamera(e.target.value);
                    }}
                    className="camera-device-select"
                  >
                    {devices.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={toggleCameraFacing}
                    leftIcon={<RefreshCw size={15} />}
                  >
                    Iikot ({cameraFacing === 'environment' ? 'Likod' : 'Harap'})
                  </Button>
                )}

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowUploadDrawer((prev) => !prev)}
                  leftIcon={<Upload size={15} />}
                >
                  {showUploadDrawer ? 'Isara ang Upload' : 'Mag-upload ng File'}
                </Button>
              </div>
            )}
          </div>

          {/* Optional Upload Drawer */}
          {showUploadDrawer && (
            <div className="health-upload-drawer">
              <div className="upload-drawer-tabs">
                <button
                  type="button"
                  className={`drawer-tab-btn ${uploadScanMode === 'photo' ? 'active' : ''}`}
                  onClick={() => setUploadScanMode('photo')}
                >
                  <ImageIcon size={15} /> Mag-upload ng Larawan
                </button>
                <button
                  type="button"
                  className={`drawer-tab-btn ${uploadScanMode === 'video' ? 'active' : ''}`}
                  onClick={() => setUploadScanMode('video')}
                >
                  <Film size={15} /> Mag-upload ng Video Clip
                </button>
              </div>

              {uploadScanMode === 'photo' ? (
                <label className="upload-dropzone">
                  <Upload size={32} />
                  <strong>Pumili ng Larawan ng Kambing o Tupa (JPEG, PNG, WebP)</strong>
                  <span>I-click para magbukas ng file manager</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = (ev) => {
                        const url = ev.target?.result as string;
                        setCapturedImage(url);
                        void executeManualAnalysis({ image: url, scanMethod: 'photo_upload' });
                      };
                      reader.readAsDataURL(file);
                    }}
                    hidden
                  />
                </label>
              ) : (
                <label className="upload-dropzone">
                  <Film size={32} />
                  <strong>Pumili ng Video Clip (MP4, WebM, MOV hanggang 50MB)</strong>
                  <span>Sinusuri ang sunod-sunod na lakad at kilos sa video</span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const url = URL.createObjectURL(file);
                      setUploadedVideoUrl(url);
                      void extractFramesAndAnalyzeVideo(url);
                    }}
                    hidden
                  />
                </label>
              )}
            </div>
          )}

          {/* Manual Analysis Progress */}
          {analyzingManual && (
            <div className="manual-progress-card">
              <div className="progress-labels">
                <span>{manualStatusText || 'Sinusuri ang visual signs…'}</span>
                <span>{manualProgress}%</span>
              </div>
              <div className="progress-bar-track">
                <div className="progress-bar-fill" style={{ width: `${manualProgress}%` }} />
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Live Professional Veterinary Results */}
        <div className="health-scanner-results">
          {assessment ? (
            <VetAssessmentCard
              assessment={assessment}
              isSaving={saving}
              isSaved={Boolean(savedRecordId)}
              onSave={() => handleSaveAssessment(assessment, selectedAnimal)}
              onStartVideoConfirmation={() => {
                setLiveScanActive(false);
                if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
                setRecordedVideoUrl('');
                setRecordedDurationSec(0);
                setConfirmationVideoMode(true);
              }}
              onCreateTreatment={() => {
                if (selectedAnimal) {
                  navigate(`/treatments?action=add&animalId=${encodeURIComponent(selectedAnimal.id)}`);
                }
              }}
            />
          ) : (
            <div className="health-empty-state">
              <div className="empty-state-icon-wrap">
                <ScanEye size={36} />
              </div>
              <h3>Naka-standby ang AI Veterinary Scanner</h3>
              <p>
                Iharap ang kambing o tupa sa camera. Kusang susuriin ng AI ang mga mata, bibig, balat, at tindig ng hayop.
              </p>
              <div className="scanner-instruction-list">
                <div className="instruction-item">
                  <Eye size={16} />
                  <span><strong>Mata:</strong> Muta, pamumula, pamamaga, o pagpikit</span>
                </div>
                <div className="instruction-item">
                  <Stethoscope size={16} />
                  <span><strong>Ilong at Bibig:</strong> Sipon, laway, sugat, o singaw</span>
                </div>
                <div className="instruction-item">
                  <Layers size={16} />
                  <span><strong>Balat at Balahibo:</strong> Sugat, galis, paglalagas, o kuto</span>
                </div>
                <div className="instruction-item">
                  <HeartPulse size={16} />
                  <span><strong>Tindig at Lakad:</strong> Pilay, paghiga, panginginig, o pamamayat</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Animal Selection Modal (Triggered when saving without pre-selected animal) ── */}
      {showAnimalSelectModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-header">
              <h3>Pumili ng Hayop para sa Rekord</h3>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => setShowAnimalSelectModal(false)}
              >
                <X size={18} />
              </button>
            </div>
            <p className="modal-description">
              Sino sa iyong mga alagang kambing o tupa ang sinuri sa scan na ito upang maitala sa kanyang opisyal na health history?
            </p>

            <div className="animal-modal-list">
              {farmAnimals.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className={`animal-modal-item ${selectedAnimalId === a.id ? 'selected' : ''}`}
                  onClick={() => {
                    setSelectedAnimalId(a.id);
                    void handleSaveAssessment(assessment, a);
                  }}
                >
                  <div className="item-title">{a.name}</div>
                  <div className="item-subtitle">{animalLabel(a)}</div>
                </button>
              ))}
            </div>

            <div className="modal-actions">
              <Button
                variant="secondary"
                onClick={() => setShowAnimalSelectModal(false)}
              >
                Kanselahin
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden canvas used for processing and quality assessment */}
      <canvas ref={canvasRef} hidden />
    </main>
  );
}
