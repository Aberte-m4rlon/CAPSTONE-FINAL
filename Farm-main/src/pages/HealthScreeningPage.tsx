import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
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
  ListChecks,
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
  GuidedEvidenceRequest,
  MovementEvidenceType,
  MovementScreeningResult,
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
import { LiveAnimalTracker } from '../lib/liveObjectTracker';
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

export type ScannerRuntimeState =
  | 'Initializing camera'
  | 'Waiting for animal'
  | 'Analyzing movement'
  | 'Movement observation completed'
  | 'Additional evidence required'
  | 'Analyzing submitted video'
  | 'Generating final assessment'
  | 'Assessment completed'
  | 'Insufficient evidence'
  | 'Scanner error';

export interface ScanStageItem {
  step: number;
  title: string;
  status: 'pending' | 'running' | 'completed' | 'insufficient_evidence' | 'failed';
  detail: string;
}

const INITIAL_SCAN_STAGES: ScanStageItem[] = [
  { step: 1, title: '1/6 · Camera & Frame Quality', status: 'pending', detail: 'Naghihintay ng malinaw na camera stream…' },
  { step: 2, title: '2/6 · Multi-Frame Motion Sequence', status: 'pending', detail: 'Kumukuha ng sunod-sunod na frames…' },
  { step: 3, title: '3/6 · Animal Detection & Tracking', status: 'pending', detail: 'Tinutukoy kung may kambing o tupa…' },
  { step: 4, title: '4/6 · Walking, Gait & Posture', status: 'pending', detail: 'Sinusuri ang hakbang, lakad, at tindig…' },
  { step: 5, title: '5/6 · Activity & Respiratory Motion', status: 'pending', detail: 'Sinusuri ang aktibidad at galaw ng dibdib…' },
  { step: 6, title: '6/6 · Screening Result & Evidence Plan', status: 'pending', detail: 'Binubuo ang movement observation…' },
];

const MANUAL_GUIDED_EVIDENCE_CATALOG: GuidedEvidenceRequest[] = [
  {
    id: 'ev-eye',
    evidenceType: 'eye',
    title: 'A. Eye Examination (Pagsusuri sa Mata)',
    targetBodyPart: 'Mga Mata (Both Eyes & Surrounding Area)',
    instructions: [
      'I-focus nang malapit ang parehong mata ng hayop.',
      'Ipakita kung may muta (discharge), pamumula, pamamaga, o pagkalabo.',
    ],
    recommendedDurationSec: 15,
    priority: 'high',
    reasonFromMovement: 'Suriin nang malapitan ang mata at paligid nito.',
  },
  {
    id: 'ev-nose',
    evidenceType: 'nose',
    title: 'B. Nose Examination (Pagsusuri sa Ilong)',
    targetBodyPart: 'Mga Butas ng Ilong at Nguso',
    instructions: [
      'Ipakita nang malinaw ang dalawang butas ng ilong.',
      'Tingnan kung may sipon (nasal discharge) o tuyong muta sa paligid ng nguso.',
    ],
    recommendedDurationSec: 15,
    priority: 'high',
    reasonFromMovement: 'Suriin kung may sipon o iritasyon sa ilong.',
  },
  {
    id: 'ev-mouth',
    evidenceType: 'mouth',
    title: 'C. Mouth Examination (Pagsusuri sa Bibig)',
    targetBodyPart: 'Bibig at Nguso (Mouth & Lips)',
    instructions: [
      'Kunin ang bibig at paligid ng nguso nang malinaw.',
      'Tingnan kung may singaw, sugat (lesions), pamamaga, o labis na paglalaway.',
    ],
    recommendedDurationSec: 15,
    priority: 'high',
    reasonFromMovement: 'Suriin ang bibig at nguso para sa sugat o laway.',
  },
  {
    id: 'ev-breathing',
    evidenceType: 'breathing',
    title: 'D. Breathing Assessment (Pagsusuri sa Paghinga)',
    targetBodyPart: 'Dibdib at Tiyan (Chest & Abdominal Flank)',
    instructions: [
      'I-record ang pagtaas-baba ng dibdib at tiyan mula sa gilid nang 15–30 segundo.',
      'Obserbahan kung mabilis, mabigat, o nakabuka ang bibig habang humihinga.',
    ],
    recommendedDurationSec: 20,
    priority: 'high',
    reasonFromMovement: 'Suriin ang bilis at lalim ng paghinga sa dibdib at tiyan.',
  },
  {
    id: 'ev-walking',
    evidenceType: 'walking',
    title: 'E. Leg and Walking Assessment (Paglakad at mga Binti)',
    targetBodyPart: 'Apat na Binti at Paglakad (Legs & Gait)',
    instructions: [
      'I-record ang paglakad ng hayop mula sa gilid nang 15–30 segundo.',
      'Obserbahan kung may pilay, hindi pantay na hakbang, o hirap sa pagtayo.',
    ],
    recommendedDurationSec: 20,
    priority: 'high',
    reasonFromMovement: 'Suriin ang apat na binti at hakbang habang naglalakad.',
  },
  {
    id: 'ev-skin_body',
    evidenceType: 'skin_body',
    title: 'F. Skin and Body Assessment (Balat at Katawan)',
    targetBodyPart: 'Apektadong Bahagi ng Balat/Katawan',
    instructions: [
      'Ilapit ang camera sa apektadong bahagi ng balat, paa, o katawan.',
      'Ipakita kung may sugat, galis (lesions), paglalagas ng balahibo, o bukol.',
    ],
    recommendedDurationSec: 15,
    priority: 'medium',
    reasonFromMovement: 'Suriin ang balat at balahibo sa apektadong bahagi.',
  },
];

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

  // ── Movement-First Live Screening & Internal Tracking state ────────────────
  const [liveScanActive, setLiveScanActive] = useState(true);
  const [lastObservationTime, setLastObservationTime] = useState<string>('');
  const [liveQualityNote, setLiveQualityNote] = useState<string>('');
  const [movementPhaseStatus, setMovementPhaseStatus] = useState<string>('Sinisimulan ang pag-obserba sa kilos…');
  const [scannerRuntimeState, setScannerRuntimeState] = useState<ScannerRuntimeState>('Initializing camera');
  const [scanStages, setScanStages] = useState<ScanStageItem[]>(INITIAL_SCAN_STAGES);
  const [scannerErrorText, setScannerErrorText] = useState<string>('');
  const [showDevDiagnostics, setShowDevDiagnostics] = useState(false);
  const [devDiagnostics, setDevDiagnostics] = useState<{
    lastStageReached: number;
    framesCaptured: number;
    framesSent: number;
    apiLatencyMs: number | null;
    modelUsed: string;
    mlDetectionSource: string;
    visionProviderNote: string;
    lastError: string | null;
    updatedAt: string;
  }>({
    lastStageReached: 0,
    framesCaptured: 0,
    framesSent: 0,
    apiLatencyMs: null,
    modelUsed: 'standby',
    mlDetectionSource: 'standby',
    visionProviderNote: 'standby',
    lastError: null,
    updatedAt: '—',
  });
  const [movementScreening, setMovementScreening] = useState<MovementScreeningResult | null>(null);
  const lastSampleFrameRef = useRef<string>('');
  const trackerRef = useRef<LiveAnimalTracker | null>(null);
  const temporalBufferRef = useRef<TemporalObservation[]>([]);

  // ── Guided Video Evidence Collection & Optional Media state ────────────────
  const [showManualControls, setShowManualControls] = useState(false);
  const [capturedImage, setCapturedImage] = useState<string>('');
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string>('');
  const [showUploadDrawer, setShowUploadDrawer] = useState(false);
  const [uploadScanMode, setUploadScanMode] = useState<'photo' | 'video'>('photo');
  const [confirmationVideoMode, setConfirmationVideoMode] = useState(false);
  const [activeEvidenceId, setActiveEvidenceId] = useState<string>('');
  const [capturedEvidenceMap, setCapturedEvidenceMap] = useState<
    Record<
      string,
      {
        evidenceType: MovementEvidenceType;
        title: string;
        videoUrl: string;
        durationSec: number;
        frames: Array<{ image: string; timestampSec: number }>;
      }
    >
  >({});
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
  const selectedAnimalRef = useRef<Animal | null>(selectedAnimal);
  const selectedAnimalIdRef = useRef<string>(selectedAnimalId);
  const toastRef = useRef(toast);
  useEffect(() => {
    selectedAnimalRef.current = selectedAnimal;
    selectedAnimalIdRef.current = selectedAnimalId;
    toastRef.current = toast;
  }, [selectedAnimal, selectedAnimalId, toast]);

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

  // ── Helper to update a specific stage in the 6-stage pipeline ──────────────
  const updateStageState = useCallback(
    (
      stepNumber: number,
      status: ScanStageItem['status'],
      detail: string,
      resetAfter = false,
    ) => {
      setScanStages((prev) =>
        prev.map((st) => {
          if (st.step === stepNumber) return { ...st, status, detail };
          if (resetAfter && st.step > stepNumber) {
            return { ...INITIAL_SCAN_STAGES[st.step - 1] };
          }
          return st;
        }),
      );
    },
    [],
  );

  // ── Complete a Normal Movement Screening into a Savable VetAssessment ──────
  const finalizeNormalMovementAssessment = useCallback(
    (ms: MovementScreeningResult) => {
      const sp = ms.species === 'sheep' ? 'sheep' : ms.species === 'goat' ? 'goat' : 'unknown';
      const curAnimal = selectedAnimalRef.current;
      const curAnimalId = selectedAnimalIdRef.current;
      const normalAssess: VetAssessment = {
        animalId: curAnimalId || 'unassigned',
        animalName: curAnimal ? curAnimal.name : 'Pangkalahatang Pagsusuri',
        species: sp,
        scanDate: new Date().toISOString(),
        scanMethod: 'live_camera',
        evidenceQuality: ms.noiseFilterSummary.qualityScore >= 70 ? 'high' : 'moderate',
        riskLevel: 'NORMAL',
        assessmentStatus: 'NORMAL OBSERVATIONS',
        aiConfidence: Math.max(80, Math.min(96, ms.noiseFilterSummary.qualityScore)),
        explanation: ms.reasoning || ms.initialAssessment,
        initialMovementObservations: ms.observations,
        videoAnalysisFindings: [
          `Walking & Movement: ${ms.domains.walkingAndMovement}`,
          `Body Posture: ${ms.domains.bodyPosture}`,
          `Activity & Behavior: ${ms.domains.activityAndBehavior}`,
          `Respiratory Behavior: ${ms.domains.respiratoryBehavior}`,
        ],
        observedSymptoms: [],
        possibleConditions: [],
        frameObservations: [],
        recommendedNextActions: [
          'Ipagpatuloy ang regular na pagpapakain, malinis na tubig, at pagmamasid sa kawan.',
          'Gamitin muli ang Movement Scanner kung may mapansing pagbabago sa lakad, gana, o paghinga.',
        ],
        vetExaminationRecommended: 'no',
        followUpInstructions: 'Muling suriin sa susunod na regular na health check.',
        followUpDate: new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0],
        analysisModel: ms.analysisModel || 'alpasfarm-opencv-flow',
        imageUrl: lastSampleFrameRef.current || null,
      };
      setAssessment(normalAssess);
      setSavedRecordId('');
      setLiveScanActive(false);
      setScannerRuntimeState('Assessment completed');
      setMovementPhaseStatus('6/6 · Kumpleto ang Normal Movement Assessment');
    },
    [],
  );

  // ── Movement-First 6-Stage Pipeline Loop (No Visible Bounding Boxes) ───────
  useEffect(() => {
    if (cameraState === 'starting') {
      setScannerRuntimeState('Initializing camera');
      return;
    }
    if (cameraState !== 'on' || !liveScanActive || !session?.access_token) {
      if (liveScanTimerRef.current) {
        window.clearInterval(liveScanTimerRef.current);
        liveScanTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const runMovementWindowScan = async () => {
      if (
        cancelled ||
        isAnalyzingLiveRef.current ||
        !videoRef.current ||
        isRecordingVideo ||
        confirmationVideoMode ||
        document.hidden
      ) {
        return;
      }

      isAnalyzingLiveRef.current = true;
      setScannerErrorText('');

      try {
        // ── STAGE 1/6: Camera & Frame Readiness Verification ─────────────────
        setScannerRuntimeState('Analyzing movement');
        setMovementPhaseStatus('1/6 · Sinusuri ang linaw ng camera at liwanag…');
        updateStageState(1, 'running', 'Sinusuri ang resolution, brightness, at sharpness ng live video…', true);

        if (!trackerRef.current) trackerRef.current = new LiveAnimalTracker();
        const initialSnap = captureFrameFromVideo(videoRef.current);
        if (!initialSnap.quality.isAcceptable) {
          const reason = initialSnap.quality.reason || 'Madilim o malabo ang kuha ng camera.';
          setLiveQualityNote(reason);
          setScannerRuntimeState('Insufficient evidence');
          setMovementPhaseStatus(`1/6 · Insufficient visibility: ${reason}`);
          updateStageState(1, 'insufficient_evidence', reason);
          setDevDiagnostics((d) => ({
            ...d,
            lastStageReached: 1,
            lastError: reason,
            updatedAt: new Date().toLocaleTimeString('fil-PH'),
          }));
          return;
        }

        setLiveQualityNote('');
        lastSampleFrameRef.current = initialSnap.dataUrl;
        updateStageState(
          1,
          'completed',
          `Malinaw ang video stream (brightness ${Math.round(initialSnap.quality.brightness)}, sharpness ${Math.round(initialSnap.quality.variance)})`,
        );

        // ── STAGE 2/6: Multi-Frame Motion Sequence Acquisition ───────────────
        setMovementPhaseStatus('2/6 · Kumukuha ng sunod-sunod na video frames para sa motion analysis…');
        updateStageState(2, 'running', 'Kumukuha ng 5 sequential frames (1/5)…');

        const collectedFrames: Array<{ image: string; timestampSec: number }> = [
          { image: initialSnap.dataUrl, timestampSec: 0 },
        ];
        let excessiveShakeCount = 0;

        for (let fIdx = 1; fIdx < 5; fIdx += 1) {
          await new Promise((r) => window.setTimeout(r, 380));
          if (cancelled || !videoRef.current || isRecordingVideo || confirmationVideoMode) return;

          const envNoise = trackerRef.current.sampleMotionEnvironment(videoRef.current);
          if (envNoise.cameraShakeLikely) excessiveShakeCount += 1;

          const snap = captureFrameFromVideo(videoRef.current);
          if (snap.quality.isAcceptable) {
            collectedFrames.push({
              image: snap.dataUrl,
              timestampSec: Number((fIdx * 0.38).toFixed(2)),
            });
            lastSampleFrameRef.current = snap.dataUrl;
          }
          updateStageState(
            2,
            'running',
            `Nakuha ang ${collectedFrames.length}/5 malinaw na frames (${(fIdx * 0.38).toFixed(1)}s)…`,
          );
        }

        if (cancelled) return;

        if (collectedFrames.length < 2) {
          const msg = 'Hindi sapat ang malinaw na frames sa sequence. Panatilihing nakaharap sa hayop.';
          setLiveQualityNote(msg);
          setScannerRuntimeState('Insufficient evidence');
          setMovementPhaseStatus('2/6 · Kulang ang malinaw na video frames');
          updateStageState(2, 'insufficient_evidence', msg);
          return;
        }

        if (excessiveShakeCount >= 4) {
          const msg = 'Masyadong magalaw ang camera; panatilihing steady upang maihiwalay ang galaw ng hayop.';
          setLiveQualityNote(msg);
          setScannerRuntimeState('Insufficient evidence');
          setMovementPhaseStatus('2/6 · Camera motion filtered — i-steady ang camera');
          updateStageState(2, 'insufficient_evidence', msg);
          return;
        }

        const spanSec = collectedFrames[collectedFrames.length - 1].timestampSec;
        updateStageState(
          2,
          'completed',
          `${collectedFrames.length} sequential frames nakuha sa loob ng ${spanSec.toFixed(1)}s`,
        );

        // ── STAGE 3/6: Subject Detection, Tracking & Backend Inference ───────
        setMovementPhaseStatus('3/6 · Tinutukoy ang hayop at sinusuri ang galaw sa AI backend…');
        updateStageState(3, 'running', 'Ipinapadala ang frame sequence sa OpenCV + Vision AI analyzer…');

        const t0 = performance.now();
        let res: Response | null = null;
        let fetchErr: string | null = null;

        for (let attempt = 0; attempt < 2; attempt += 1) {
          const ctrl = new AbortController();
          const timer = window.setTimeout(() => ctrl.abort(), 20_000);
          try {
            res = await fetch('/api/health/movement-screen', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.access_token}`,
              },
              signal: ctrl.signal,
              body: JSON.stringify({
                animalId: selectedAnimalIdRef.current || undefined,
                frames: collectedFrames,
                stage: 'movement_screening',
                scanMethod: 'live_camera',
              }),
            });
            window.clearTimeout(timer);
            if (res.ok) break;
            const errJson = await res.json().catch(() => ({}));
            fetchErr = errJson.error || `HTTP ${res.status}`;
          } catch (e) {
            window.clearTimeout(timer);
            fetchErr = e instanceof Error ? e.message : 'Network timeout';
          }
        }

        const latencyMs = Math.round(performance.now() - t0);
        if (cancelled) return;

        if (!res || !res.ok) {
          const errMsg = fetchErr || 'Hindi makakonekta sa Movement Analysis API.';
          setScannerRuntimeState('Scanner error');
          setScannerErrorText(errMsg);
          setMovementPhaseStatus(`3/6 · Scanner error: ${errMsg}`);
          updateStageState(3, 'failed', errMsg);
          setDevDiagnostics({
            lastStageReached: 3,
            framesCaptured: collectedFrames.length,
            framesSent: collectedFrames.length,
            apiLatencyMs: latencyMs,
            modelUsed: 'error',
            mlDetectionSource: 'error',
            visionProviderNote: errMsg,
            lastError: errMsg,
            updatedAt: new Date().toLocaleTimeString('fil-PH'),
          });
          return;
        }

        const data = await res.json();
        const ms = data.movement_screening as MovementScreeningResult | undefined;
        const diag = data.diagnostics || {};
        if (!ms) {
          updateStageState(3, 'failed', 'Walang movement_screening payload mula sa server.');
          setScannerRuntimeState('Scanner error');
          return;
        }

        const obsTime = new Date().toLocaleTimeString('fil-PH', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setLastObservationTime(obsTime);
        setMovementScreening(ms);

        setDevDiagnostics({
          lastStageReached: 6,
          framesCaptured: collectedFrames.length,
          framesSent: diag.framesReceived ?? collectedFrames.length,
          apiLatencyMs: latencyMs,
          modelUsed: ms.analysisModel || 'alpasfarm-opencv-flow',
          mlDetectionSource: diag.mlDetectionSource || 'yolo',
          visionProviderNote: diag.visionProviderNote || 'ok',
          lastError: null,
          updatedAt: obsTime,
        });

        // Evaluate Stage 3 outcome (Animal Detection & Species)
        if (ms.species === 'unsupported') {
          updateStageState(3, 'insufficient_evidence', 'Hindi kambing o tupa ang nakita sa camera (Unsupported species).');
          updateStageState(4, 'insufficient_evidence', 'Nangangailangan ng kambing o tupa.');
          updateStageState(5, 'insufficient_evidence', 'Nangangailangan ng kambing o tupa.');
          updateStageState(6, 'insufficient_evidence', 'Itutok ang camera sa kambing o tupa.');
          setScannerRuntimeState('Waiting for animal');
          setMovementPhaseStatus('Waiting for animal — Kambing at Tupa lamang ang sinusuportahan.');
          return;
        }

        if (ms.species === 'unknown' || ms.status === 'insufficient_evidence') {
          const noAnimalDetail = ms.observations?.[0] || 'Walang malinaw na kambing o tupa sa frame.';
          updateStageState(3, 'insufficient_evidence', noAnimalDetail);
          updateStageState(4, 'insufficient_evidence', ms.domains.walkingAndMovement);
          updateStageState(5, 'insufficient_evidence', ms.domains.activityAndBehavior);
          updateStageState(6, 'insufficient_evidence', 'Insufficient evidence — naghihintay ng malinaw na view ng hayop.');
          setScannerRuntimeState('Waiting for animal');
          setMovementPhaseStatus('Waiting for animal — Itutok nang malinaw ang camera sa kambing o tupa…');
          return;
        }

        const speciesLabel = ms.species === 'sheep' ? 'Tupa (Sheep)' : 'Kambing (Goat)';
        updateStageState(
          3,
          'completed',
          `Natukoy: ${speciesLabel} · ${ms.animalCount} hayop · Tracking: ${ms.noiseFilterSummary.occlusionHandled ? 'occlusion-recovered' : 'stable'}`,
        );

        // ── STAGE 4/6: Walking, Gait & Posture Analysis ──────────────────────
        setMovementPhaseStatus('4/6 · Sinusuri ang lakad, hakbang, at tindig…');
        updateStageState(
          4,
          'completed',
          `${ms.domains.walkingAndMovement} | ${ms.domains.bodyPosture}`,
        );

        // ── STAGE 5/6: Activity & Respiratory Screening ──────────────────────
        setMovementPhaseStatus('5/6 · Sinusuri ang aktibidad at paghinga…');
        updateStageState(
          5,
          'completed',
          `${ms.domains.activityAndBehavior} | ${ms.domains.respiratoryBehavior}`,
        );

        // ── STAGE 6/6: Screening Decision & Guided Evidence Plan ─────────────
        if (ms.status === 'urgent_emergency') {
          updateStageState(6, 'completed', 'URGENT: Nakakita ng matinding senyales na nangangailangan ng agarang beterinaryo!');
          const curAnimal = selectedAnimalRef.current;
          const curAnimalId = selectedAnimalIdRef.current;
          const urgentAssess: VetAssessment = {
            animalId: curAnimalId || 'unassigned',
            animalName: curAnimal ? curAnimal.name : 'Pangkalahatang Pagsusuri',
            species: ms.species === 'sheep' ? 'sheep' : 'goat',
            scanDate: new Date().toISOString(),
            scanMethod: 'live_camera',
            evidenceQuality: 'moderate',
            riskLevel: 'EMERGENCY',
            assessmentStatus: 'URGENT VETERINARY ATTENTION',
            aiConfidence: 85,
            explanation: ms.reasoning || ms.initialAssessment,
            initialMovementObservations: ms.observations,
            observedSymptoms: ms.observations.map((obs, idx) => ({
              id: `mv-urg-${idx}`,
              category: 'body_posture',
              name: 'Urgent Movement / Respiratory Sign',
              tagalog: obs,
              severity: 'severe',
              confidence: 0.88,
              evidenceNotes: ms.initialAssessment,
            })),
            possibleConditions: [
              {
                condition: 'Urgent Distress / Weakness Observation',
                category: 'Immediate Care',
                status: 'URGENT VETERINARY ATTENTION',
                supportingSigns: ms.observations,
                missingEvidence: ['Agarang klinikal na eksaminasyon ng lisensyadong beterinaryo'],
                confidenceLevel: 'likely',
              },
            ],
            frameObservations: [],
            recommendedNextActions: [
              'Tumawag o dalhin agad sa lisensyadong beterinaryo — huwag nang hintaying matapos ang pagkuha ng dagdag na video.',
              'Huwag pilitin ang hayop na tumayo o maglakad kung lubhang nanghihina o hirap huminga.',
            ],
            vetExaminationRecommended: 'urgent',
            followUpInstructions: 'Agarang pagpapatingin sa beterinaryo ngayon.',
            followUpDate: new Date().toISOString().split('T')[0],
            analysisModel: ms.analysisModel || 'alpasfarm-movement-ai',
            imageUrl: collectedFrames[collectedFrames.length - 1]?.image || null,
          };
          setAssessment(urgentAssess);
          setSavedRecordId('');
          setLiveScanActive(false);
          setScannerRuntimeState('Assessment completed');
          setMovementPhaseStatus('6/6 · URGENT WARNING: Kailangan ng agarang atensyong beterinaryo.');
          toastRef.current('BABALA: May agarang senyales na nakita! Kumonsulta agad sa beterinaryo.', 'error');
          return;
        }

        if (ms.status === 'requires_additional_assessment') {
          updateStageState(
            6,
            'completed',
            `Nakakita ng kahina-hinalang kilos — humihingi ng ${ms.requiredEvidence.length || 1} guided video evidence.`,
          );
          setSavedRecordId('');
          setAssessment(null);
          setCapturedEvidenceMap({});
          setActiveEvidenceId(ms.requiredEvidence?.[0]?.id || 'ev-walking');
          setConfirmationVideoMode(true);
          setLiveScanActive(false);
          setScannerRuntimeState('Additional evidence required');
          setMovementPhaseStatus('6/6 · Additional evidence required — i-record ang hinihinging video sa ibaba.');
          toastRef.current('May nakitang kapansin-pansing kilos. Kumpletuhin ang gabay na video assessment.', 'warning');
          return;
        }

        // Normal movement observation completed (all 6 stages finished!)
        updateStageState(
          6,
          'completed',
          `Movement observation completed (${obsTime}) — Normal ang lakad, tindig, at aktibidad.`,
        );
        setScannerRuntimeState('Movement observation completed');
        setMovementPhaseStatus(`6/6 · Movement observation completed (${obsTime}) — Normal ang kilos`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unexpected scanner error';
        setScannerRuntimeState('Scanner error');
        setScannerErrorText(msg);
        setDevDiagnostics((d) => ({
          ...d,
          lastError: msg,
          updatedAt: new Date().toLocaleTimeString('fil-PH'),
        }));
      } finally {
        isAnalyzingLiveRef.current = false;
      }
    };

    const initialTimeout = window.setTimeout(() => {
      void runMovementWindowScan();
    }, 500);
    const interval = window.setInterval(() => {
      void runMovementWindowScan();
    }, 4800);

    liveScanTimerRef.current = interval;
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimeout);
      window.clearInterval(interval);
    };
  }, [
    cameraState,
    liveScanActive,
    session?.access_token,
    captureFrameFromVideo,
    isRecordingVideo,
    confirmationVideoMode,
    updateStageState,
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

  // ── Shared Multi-Frame Keyframe Extraction Helper (Non-Blocking) ───────────
  const extractFramesFromVideoUrl = async (
    videoUrl: string,
    fallbackDurationSec = 15,
    sampleCount = 6,
  ): Promise<{ frames: Array<{ image: string; timestampSec: number }>; duration: number }> => {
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
      : fallbackDurationSec;
    const duration = Math.min(Math.max(rawDur, 1), 35);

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
            if (quality.isAcceptable) acceptableFrames.push(frameEntry);
          } catch {}
          resSeek();
        };
      });
    }

    const frames = acceptableFrames.length >= 2 ? acceptableFrames : fallbackFrames;
    if (frames.length === 0) {
      throw new Error('Walang malinaw na frame na nakuha sa video clip.');
    }
    return { frames, duration: Math.round(duration) };
  };

  // ── Attach Reviewed Recording to a Specific AI-Requested Evidence Item ─────
  const attachRecordedVideoToEvidence = async (ev: GuidedEvidenceRequest) => {
    if (!recordedVideoUrl || analyzingManual) return;
    setAnalyzingManual(true);
    setManualProgress(10);
    setManualStatusText(`Inihahanda ang mga keyframes para sa ${ev.title}…`);
    try {
      const { frames, duration } = await extractFramesFromVideoUrl(recordedVideoUrl, recordedDurationSec || 15, 5);
      setCapturedEvidenceMap((prev) => ({
        ...prev,
        [ev.id]: {
          evidenceType: ev.evidenceType,
          title: ev.title,
          videoUrl: recordedVideoUrl,
          durationSec: recordedDurationSec || duration,
          frames,
        },
      }));
      setRecordedVideoUrl('');
      setRecordedDurationSec(0);
      toast(`Nailakip ang video para sa ${ev.title}!`, 'success');

      // Advance active selection cleanly to next uncaptured evidence item if any
      const nextPending = movementScreening?.requiredEvidence.find(
        (item) => item.id !== ev.id && !capturedEvidenceMap[item.id],
      );
      if (nextPending) setActiveEvidenceId(nextPending.id);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi ma-process ang na-record na video.', 'error');
    } finally {
      setAnalyzingManual(false);
    }
  };

  // ── Submit All Collected Guided Evidence Videos for Final AI Assessment ────
  const submitCollectedEvidenceVideos = async () => {
    const entries = Object.values(capturedEvidenceMap);
    if (entries.length === 0 || analyzingManual) {
      toast('Mag-record muna ng kahit isang hinihinging video evidence bago i-submit.', 'warning');
      return;
    }

    const combinedFrames: Array<{ image: string; timestampSec: number }> = [];
    let totalDuration = 0;
    const evidenceCollected = entries.map((item) => {
      totalDuration += item.durationSec;
      for (const f of item.frames) {
        if (combinedFrames.length < 10) {
          combinedFrames.push({
            image: f.image,
            timestampSec: Number((f.timestampSec + totalDuration - item.durationSec).toFixed(2)),
          });
        }
      }
      return {
        evidenceType: item.evidenceType,
        title: item.title,
        durationSec: item.durationSec,
        frameCount: item.frames.length,
      };
    });

    const sig = `guided-${entries.map((e) => `${e.evidenceType}:${e.durationSec}`).join('|')}-${combinedFrames[0]?.image.slice(-24) || ''}`;
    if (submittedVideoSigRef.current === sig) {
      toast('Nasuri na ang nakolektang video set na ito.', 'warning');
      return;
    }
    submittedVideoSigRef.current = sig;

    await executeManualAnalysis({
      frames: combinedFrames,
      scanMethod: 'video_scan',
      stage: 'video_assessment',
      videoDurationSec: totalDuration,
      submissionSignature: sig,
      initialAssessment: assessment,
      evidenceCollected,
    });
  };

  // ── Multi-Frame Single Video Extraction & Analysis ──────────────────────────
  const extractFramesAndAnalyzeVideo = async (
    videoUrl: string,
    options?: { durationSec?: number; initialAssessment?: VetAssessment | null },
  ) => {
    if (analyzingManual) return;
    setAnalyzingManual(true);
    setManualProgress(15);
    setManualStatusText('Kumukuha ng mga keyframes mula sa video clip…');

    try {
      const { frames, duration } = await extractFramesFromVideoUrl(videoUrl, options?.durationSec ?? 15, 6);

      const sig = `${Math.round(duration)}-${frames.length}-${frames[0].image.slice(-32)}`;
      if (submittedVideoSigRef.current === sig) {
        toast('Nasuri na ang video na ito. Mag-record ng bagong video kung nais ulitin.', 'warning');
        return;
      }
      submittedVideoSigRef.current = sig;

      const activeEv = movementScreening?.requiredEvidence.find((e) => e.id === activeEvidenceId);
      await executeManualAnalysis({
        frames,
        scanMethod: 'video_scan',
        stage: 'video_assessment',
        videoDurationSec: Math.round(options?.durationSec ?? duration),
        submissionSignature: sig,
        initialAssessment: options?.initialAssessment ?? assessment,
        evidenceCollected: activeEv
          ? [{
              evidenceType: activeEv.evidenceType,
              title: activeEv.title,
              durationSec: Math.round(options?.durationSec ?? duration),
              frameCount: frames.length,
            }]
          : [{
              evidenceType: 'walking',
              title: 'Guided Video Evidence',
              durationSec: Math.round(options?.durationSec ?? duration),
              frameCount: frames.length,
            }],
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Nabigo ang video analysis.', 'error');
    } finally {
      setAnalyzingManual(false);
    }
  };

  // ── Execute High-Precision Secondary Analysis ───────────────────────────────
  const executeManualAnalysis = async (payload: {
    image?: string;
    frames?: Array<{ image: string; timestampSec: number }>;
    scanMethod: string;
    stage?: 'video_assessment';
    videoDurationSec?: number;
    submissionSignature?: string;
    initialAssessment?: VetAssessment | null;
    evidenceCollected?: Array<{
      evidenceType: MovementEvidenceType;
      title: string;
      durationSec: number;
      frameCount: number;
    }>;
  }) => {
    setAnalyzingManual(true);
    setScannerErrorText('');
    setScannerRuntimeState(payload.scanMethod === 'video_scan' ? 'Analyzing submitted video' : 'Generating final assessment');
    setManualProgress(55);
    setManualStatusText(
      payload.scanMethod === 'video_scan'
        ? 'Sinusuri ang nakolektang video frames at inihahambing sa movement screening…'
        : 'Binubuo ng AI Veterinary Engine ang final assessment…',
    );

    const t0 = performance.now();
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
          stage: payload.stage || (payload.scanMethod === 'video_scan' ? 'video_assessment' : undefined),
          videoDurationSec: payload.videoDurationSec,
          submissionSignature: payload.submissionSignature,
          movementScreening: movementScreening
            ? {
                observations: movementScreening.observations,
                initialAssessment: movementScreening.initialAssessment,
                reasoning: movementScreening.reasoning,
                domains: movementScreening.domains,
                requiredEvidence: movementScreening.requiredEvidence,
              }
            : null,
          evidenceCollected: payload.evidenceCollected,
          initialAssessment: payload.initialAssessment
            ? {
                riskLevel: payload.initialAssessment.riskLevel,
                observedSymptoms: payload.initialAssessment.observedSymptoms,
                possibleConditions: payload.initialAssessment.possibleConditions,
              }
            : undefined,
        }),
      });

      setScannerRuntimeState('Generating final assessment');
      setManualProgress(85);
      const data = await res.json();
      const latencyMs = Math.round(performance.now() - t0);
      if (!res.ok) throw new Error(data.error || 'Hindi natapos ang scan.');

      const rawQuality = data.evidence_quality;
      const normalizedQuality: 'high' | 'moderate' | 'limited' | 'insufficient' =
        rawQuality === 'high' ? 'high' : rawQuality === 'limited' || rawQuality === 'low' ? 'limited' : rawQuality === 'insufficient' ? 'insufficient' : 'moderate';

      const rawSpecies = data.detected_species || data.species;
      const normSpecies: 'goat' | 'sheep' | 'unsupported' | 'unknown' =
        rawSpecies === 'sheep' ? 'sheep' : rawSpecies === 'goat' ? 'goat' : rawSpecies === 'unsupported' ? 'unsupported' : 'unknown';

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
        initialMovementObservations:
          data.initial_movement_observations || movementScreening?.observations || undefined,
        evidenceCollected: data.evidence_collected || payload.evidenceCollected || undefined,
        videoAnalysisFindings: data.video_analysis_findings || undefined,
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
      setDevDiagnostics((d) => ({
        ...d,
        framesSent: payload.frames?.length || 1,
        apiLatencyMs: latencyMs,
        modelUsed: newAssessment.analysisModel,
        lastError: null,
        updatedAt: new Date().toLocaleTimeString('fil-PH'),
      }));

      if (normalizedQuality === 'insufficient') {
        setScannerRuntimeState('Insufficient evidence');
      } else {
        setScannerRuntimeState('Assessment completed');
      }

      if (payload.scanMethod === 'video_scan' && normalizedQuality !== 'insufficient') {
        setConfirmationVideoMode(false);
        setRecordedVideoUrl('');
      }
      if (data.animal_visible !== false && normSpecies !== 'unknown' && normalizedQuality !== 'insufficient') {
        setLiveScanActive(false);
      }
      setManualProgress(100);
      setManualStatusText('Kumpleto ang pagsusuri!');
      toast(`Kumpleto ang pagsusuri: ${newAssessment.assessmentStatus || newAssessment.riskLevel}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error during analysis';
      setScannerRuntimeState('Scanner error');
      setScannerErrorText(msg);
      setDevDiagnostics((d) => ({
        ...d,
        lastError: msg,
        updatedAt: new Date().toLocaleTimeString('fil-PH'),
      }));
      toast(msg, 'error');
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
          initial_movement_observations: assessToSave.initialMovementObservations,
          evidence_collected: assessToSave.evidenceCollected,
          video_analysis_findings: assessToSave.videoAnalysisFindings,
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

        // Automatically resume movement scanning after saving the captured result
        window.setTimeout(() => {
          temporalBufferRef.current = [];
          trackerRef.current?.reset();
          setMovementScreening(null);
          setCapturedEvidenceMap({});
          setActiveEvidenceId('');
          setConfirmationVideoMode(false);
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
            Movement-first live video scanner na nag-oobserba sa galaw, lakad, tindig, at paghinga ng Kambing at Tupa bago kumuha ng gabay na video evidence.
          </p>
        </div>

        {/* Live Status Indicator */}
        <div className="health-screen-live-badge">
          <span className={`pulse-dot ${cameraState === 'on' ? 'active' : 'inactive'}`} />
          <span>
            {cameraState === 'on'
              ? liveScanActive
                ? 'MOVEMENT SCANNING ACTIVE'
                : confirmationVideoMode
                  ? 'GUIDED VIDEO EVIDENCE COLLECTION'
                  : 'ASSESSMENT READY'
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
              setMovementScreening(null);
              setCapturedEvidenceMap({});
              setActiveEvidenceId('');
              setConfirmationVideoMode(false);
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
                      ? movementPhaseStatus
                      : confirmationVideoMode
                        ? 'Handa para sa guided video evidence capture (15–30s)'
                        : `Na-capture (${lastObservationTime || 'kumpleto'})`}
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

          {/* ── Inline AI-Guided Video Evidence Capture & Review/Retake Panel ── */}
          {confirmationVideoMode && (
            <div className="video-confirm-panel">
              {(() => {
                const reqList: GuidedEvidenceRequest[] =
                  movementScreening?.requiredEvidence && movementScreening.requiredEvidence.length > 0
                    ? movementScreening.requiredEvidence
                    : MANUAL_GUIDED_EVIDENCE_CATALOG;
                const activeEv = reqList.find((r) => r.id === activeEvidenceId) || reqList[0];
                const capturedCount = Object.keys(capturedEvidenceMap).length;
                const isAlreadyAttached = Boolean(capturedEvidenceMap[activeEv.id]);

                return (
                  <>
                    <div className="video-confirm-header">
                      <div>
                        <h4>
                          <Video size={16} /> AI-Guided Evidence Recording (15–30s)
                        </h4>
                        <p>
                          Piliin ang hinihinging ebidensya sa ibaba, sundin ang tagubilin sa camera, at i-record ang 15–30 segundong video.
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
                        Itago
                      </Button>
                    </div>

                    {/* Guided Evidence Selector Pills */}
                    <div className="guided-evidence-tabs">
                      {reqList.map((ev) => {
                        const done = Boolean(capturedEvidenceMap[ev.id]);
                        const isActive = activeEv.id === ev.id;
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            className={`guided-ev-tab ${isActive ? 'active' : ''} ${done ? 'done' : ''}`}
                            onClick={() => {
                              if (!isRecordingVideo) setActiveEvidenceId(ev.id);
                            }}
                          >
                            {done ? <CheckCircle2 size={13} /> : <Video size={13} />}
                            <span>{ev.title}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="video-confirm-checklist">
                      <strong>
                        Kailangan Kunin: {activeEv.targetBodyPart}
                      </strong>
                      {activeEv.reasonFromMovement && (
                        <p className="checklist-reason">{activeEv.reasonFromMovement}</p>
                      )}
                      <ul>
                        {activeEv.instructions.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>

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
                            {isAlreadyAttached ? 'I-record Ulit Ito (15–30s)' : `I-record ang ${activeEv.title.split('(')[0].trim()} (15–30s)`}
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
                              ? `Ituloy hanggang 15–30s (${15 - recordingSeconds}s pa)`
                              : 'Sapat na ang haba — maaari nang itigil o ituloy hanggang 30s.'
                            : 'I-focus nang malinaw sa bahaging hinihingi ng AI.'}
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
                          {reqList.length > 1 || movementScreening ? (
                            <Button
                              variant="primary"
                              size="sm"
                              loading={analyzingManual}
                              disabled={analyzingManual}
                              onClick={() => void attachRecordedVideoToEvidence(activeEv)}
                              leftIcon={<CheckCircle2 size={15} />}
                            >
                              Ilakip para sa "{activeEv.targetBodyPart}" ({recordedDurationSec}s)
                            </Button>
                          ) : (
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
                          )}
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

                    {/* Finalize Secondary AI Video Analysis CTA once >= 1 guided video is attached */}
                    {capturedCount > 0 && !recordedVideoUrl && (
                      <div className="guided-submit-bar">
                        <span>
                          <strong>{capturedCount}</strong> / {reqList.length} nakolektang evidence video
                        </span>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={analyzingManual}
                          disabled={analyzingManual}
                          onClick={() => void submitCollectedEvidenceVideos()}
                          leftIcon={<Sparkles size={15} />}
                        >
                          Suriin ang Nakolektang Video Evidence (Final Assessment)
                        </Button>
                      </div>
                    )}
                  </>
                );
              })()}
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
                      setMovementScreening(null);
                      setCapturedEvidenceMap({});
                      setActiveEvidenceId('');
                      setConfirmationVideoMode(false);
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

        {/* Right Column: Live 6-Stage Movement Pipeline, Observations & Final Assessment */}
        <div className="health-scanner-results">
          {/* ── Real-Time 6-Stage Scanning Pipeline & Runtime State Card ── */}
          <section className="scanner-stages-card">
            <div className="scanner-stages-header">
              <div>
                <span className="movement-eyebrow">
                  <Activity size={14} /> LIVE SCANNING PIPELINE (6 STAGES)
                </span>
                <div className="runtime-state-line">
                  Status: <strong>{scannerRuntimeState}</strong>
                </div>
              </div>
              <button
                type="button"
                className="scanner-toggle-controls-btn"
                onClick={() => setShowDevDiagnostics((p) => !p)}
              >
                {showDevDiagnostics ? 'Itago ang Diagnostics' : 'Diagnostics'}
              </button>
            </div>

            {scannerErrorText && (
              <div className="scanner-error-alert" role="alert">
                <AlertTriangle size={16} />
                <span>{scannerErrorText}</span>
              </div>
            )}

            <div className="stages-checklist">
              {scanStages.map((st) => (
                <div key={st.step} className={`stage-row ${st.status}`}>
                  <span className={`stage-dot ${st.status}`}>
                    {st.status === 'completed'
                      ? '✓'
                      : st.status === 'running'
                        ? '●'
                        : st.status === 'insufficient_evidence'
                          ? '!'
                          : st.status === 'failed'
                            ? '✕'
                            : st.step}
                  </span>
                  <div className="stage-copy">
                    <strong>{st.title}</strong>
                    <span>{st.detail}</span>
                  </div>
                </div>
              ))}
            </div>

            {showDevDiagnostics && (
              <div className="dev-diagnostics-box">
                <div><strong>Last Stage Reached:</strong> {devDiagnostics.lastStageReached}/6 ({devDiagnostics.updatedAt})</div>
                <div><strong>Frames Captured / Sent:</strong> {devDiagnostics.framesCaptured} / {devDiagnostics.framesSent}</div>
                <div><strong>API Latency:</strong> {devDiagnostics.apiLatencyMs !== null ? `${devDiagnostics.apiLatencyMs} ms` : '—'}</div>
                <div><strong>Model / ML Source:</strong> {devDiagnostics.modelUsed} ({devDiagnostics.mlDetectionSource})</div>
                <div><strong>Vision Provider Note:</strong> {devDiagnostics.visionProviderNote}</div>
                {devDiagnostics.lastError && (
                  <div style={{ color: '#dc2626' }}><strong>Last Error:</strong> {devDiagnostics.lastError}</div>
                )}
              </div>
            )}
          </section>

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
          ) : movementScreening ? (
            <section className="movement-screening-card">
              <div className="movement-card-header">
                <span className="movement-eyebrow">
                  <Activity size={14} /> MOVEMENT SCREENING OBSERVATIONS
                </span>
                <span
                  className={`movement-status-pill ${
                    movementScreening.status === 'requires_additional_assessment'
                      ? 'warn'
                      : movementScreening.status === 'urgent_emergency'
                        ? 'urgent'
                        : movementScreening.status === 'normal_monitoring'
                          ? 'ok'
                          : 'muted'
                  }`}
                >
                  {movementScreening.status === 'requires_additional_assessment'
                    ? 'Requires additional visual assessment'
                    : movementScreening.status === 'urgent_emergency'
                      ? 'URGENT VETERINARY ATTENTION'
                      : movementScreening.species === 'unsupported'
                        ? 'Unsupported Animal'
                        : movementScreening.status === 'insufficient_evidence'
                          ? 'Insufficient Visibility / Waiting for Animal'
                          : 'Normal Movement Observed'}
                </span>
              </div>

              <div className="movement-meta-row">
                <span>
                  Species:{' '}
                  <strong>
                    {movementScreening.species === 'sheep'
                      ? 'Tupa (Sheep)'
                      : movementScreening.species === 'goat'
                        ? 'Kambing (Goat)'
                        : movementScreening.species === 'unsupported'
                          ? 'Hindi Suportadong Uri'
                          : 'Walang Natukoy (No Animal Detected)'}
                  </strong>
                </span>
                {movementScreening.animalCount > 0 && (
                  <span>Bilang sa frame: <strong>{movementScreening.animalCount} hayop</strong></span>
                )}
                <span>Frames: <strong>{movementScreening.metrics.framesAnalyzed} ({movementScreening.metrics.spanSeconds}s)</strong></span>
              </div>

              <div className="movement-block">
                <strong>Observation:</strong>
                <ul>
                  {movementScreening.observations.map((obs, idx) => (
                    <li key={idx}>{obs}</li>
                  ))}
                </ul>
              </div>

              <div className="movement-block">
                <strong>Initial Assessment (Not a Confirmed Diagnosis):</strong>
                <p>{movementScreening.initialAssessment}</p>
                {movementScreening.reasoning && (
                  <p className="movement-reasoning">{movementScreening.reasoning}</p>
                )}
              </div>

              <div className="movement-domains-grid">
                <div className="domain-tile">
                  <span className="domain-label">Walking &amp; Movement</span>
                  <p>{movementScreening.domains.walkingAndMovement}</p>
                </div>
                <div className="domain-tile">
                  <span className="domain-label">Body Posture</span>
                  <p>{movementScreening.domains.bodyPosture}</p>
                </div>
                <div className="domain-tile">
                  <span className="domain-label">Activity &amp; Behavior</span>
                  <p>{movementScreening.domains.activityAndBehavior}</p>
                </div>
                <div className="domain-tile">
                  <span className="domain-label">Respiratory Behavior</span>
                  <p>{movementScreening.domains.respiratoryBehavior}</p>
                </div>
              </div>

              {/* Action bar when normal movement is observed on a goat/sheep */}
              {movementScreening.status === 'normal_monitoring' &&
                (movementScreening.species === 'goat' || movementScreening.species === 'sheep') && (
                  <div className="normal-complete-cta">
                    <div className="normal-cta-copy">
                      <strong>Normal ang Kilos at Tindig (6/6 Completed)</strong>
                      <span>Maaari mo nang tapusin at i-save ang normal assessment o kumuha ng guided symptom video sa ibaba.</span>
                    </div>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => finalizeNormalMovementAssessment(movementScreening)}
                      leftIcon={<CheckCircle2 size={15} />}
                    >
                      Tapusin bilang Normal Assessment
                    </Button>
                  </div>
                )}

              {/* AI-Guided Evidence Collection Checklist (Automatic on suspicious movement, or manual quick-launch) */}
              <div className="movement-evidence-guide">
                <div className="evidence-guide-title">
                  <ListChecks size={15} />{' '}
                  {movementScreening.requiredEvidence.length > 0
                    ? `AI-Guided Visual Evidence Required (${movementScreening.requiredEvidence.length})`
                    : 'Guided Symptom Video Capture (Pumili ng Bahagi kung May Napansing Kakaiba)'}
                </div>
                <div className="evidence-guide-list">
                  {(movementScreening.requiredEvidence.length > 0
                    ? movementScreening.requiredEvidence
                    : MANUAL_GUIDED_EVIDENCE_CATALOG
                  ).map((ev) => {
                    const captured = capturedEvidenceMap[ev.id];
                    return (
                      <div key={ev.id} className={`evidence-guide-item ${captured ? 'done' : ''}`}>
                        <div className="ev-item-head">
                          <strong>{ev.title}</strong>
                          <span className="ev-badge">
                            {captured ? `Naitala (${captured.durationSec}s)` : `${ev.recommendedDurationSec}s Video`}
                          </span>
                        </div>
                        <p className="ev-target">{ev.reasonFromMovement}</p>
                        <Button
                          type="button"
                          variant={captured ? 'secondary' : 'primary'}
                          size="sm"
                          onClick={() => {
                            setLiveScanActive(false);
                            setActiveEvidenceId(ev.id);
                            setConfirmationVideoMode(true);
                          }}
                          leftIcon={captured ? <RefreshCw size={14} /> : <Video size={14} />}
                        >
                          {captured ? 'Ulitin ang Capture' : 'I-record Ito Ngayon'}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="noise-filter-footer">
                Noise &amp; Tracking Guard: Camera motion{' '}
                <strong>{movementScreening.noiseFilterSummary.cameraMotionDetected ? 'filtered' : 'steady'}</strong> ·
                Lighting/shadows <strong>{movementScreening.noiseFilterSummary.lightingChangeFiltered ? 'filtered' : 'normalized'}</strong> ·
                Tracking continuity <strong>{movementScreening.noiseFilterSummary.occlusionHandled ? 'occlusion-recovered' : 'stable'}</strong>
              </div>
            </section>
          ) : (
            <div className="health-empty-state">
              <div className="empty-state-icon-wrap">
                <Activity size={36} />
              </div>
              <h3>Movement-First AI Veterinary Scanner</h3>
              <p>
                Kusang inoobserbahan muna ng AI ang paglakad, tindig, aktibidad, at paghinga ng kambing o tupa sa 6 na stages. Maaari ka ring pumili ng Guided Video Capture sa ibaba anumang oras.
              </p>
              <div className="guided-evidence-tabs" style={{ justifyContent: 'center', marginTop: 4 }}>
                {MANUAL_GUIDED_EVIDENCE_CATALOG.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    className="guided-ev-tab"
                    onClick={() => {
                      setLiveScanActive(false);
                      setActiveEvidenceId(ev.id);
                      setConfirmationVideoMode(true);
                    }}
                  >
                    <Video size={13} />
                    <span>{ev.title.split('(')[0].trim()}</span>
                  </button>
                ))}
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
