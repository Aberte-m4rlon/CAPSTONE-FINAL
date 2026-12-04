import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Film,
  History,
  Image as ImageIcon,
  RefreshCw,
  ScanEye,
  Search,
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
import { notificationService } from '../lib/notificationService';
import {
  enrollAnimalForRecognition,
  identifyAnimalFromImage,
  type AnimalIdentifyCandidate,
} from '../lib/animalPhoto';
import type {
  Animal,
  GuidedEvidenceRequest,
  MovementEvidenceType,
  VetAssessment,
  VetRiskLevel,
} from '../types';
import { Button } from '../components/ui/Button';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { VetAssessmentCard } from '../components/domain/health/VetAssessmentCard';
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

export type ScannerRuntimeState =
  | 'Initializing camera'
  | 'Waiting for animal'
  | 'Confirming species'
  | 'Capturing initial photo'
  | 'Analyzing initial photo'
  | 'Additional evidence required'
  | 'Analyzing collected evidence'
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
  { step: 1, title: '1/5 · Live Camera & Frame Quality', status: 'pending', detail: 'Sinusuri ang kalinawan at liwanag ng camera stream…' },
  { step: 2, title: '2/5 · Species Confirmation (Kambing / Tupa)', status: 'pending', detail: 'Kinukumpirma kung Kambing o Tupa ang nasa harap ng camera…' },
  { step: 3, title: '3/5 · Automatic Initial Photo Capture', status: 'pending', detail: 'Kukuha ng malinaw na unang larawan kapag nakumpirma ang hayop…' },
  { step: 4, title: '4/5 · Initial Photo Symptom Assessment', status: 'pending', detail: 'Susuriin ang mata, ilong, bibig, balat, at anumang visible sign…' },
  { step: 5, title: '5/5 · AI-Guided Evidence & Final Assessment', status: 'pending', detail: 'Mangongolekta ng photo o video evidence kung kinakailangan…' },
];

const MANUAL_GUIDED_EVIDENCE_CATALOG: GuidedEvidenceRequest[] = [
  {
    id: 'ev-eye',
    evidenceType: 'eye',
    captureFormat: 'photo',
    title: 'A. Mata (Close-Up Eye Photo)',
    initialFinding: 'Pagsusuri kung may muta, pamumula, o pamamaga sa mata.',
    aiInstruction: 'Please capture a clear close-up photo of both eyes.',
    targetBodyPart: 'Mga Mata (Both Eyes & Surrounding Area)',
    instructions: [
      'Please capture a clear close-up photo of both eyes.',
      'Ilapit ang camera sa parehong mata sa maliwanag na ilaw.',
      'Ipakita kung may muta (discharge), pamumula, pamamaga, o pagkalabo.',
    ],
    priority: 'high',
    reasonFromMovement: 'Suriin nang malapitan ang mata at paligid nito gamit ang malinaw na larawan.',
  },
  {
    id: 'ev-nose',
    evidenceType: 'nose',
    captureFormat: 'photo',
    title: 'B. Ilong at Nguso (Close-Up Nose Photo)',
    initialFinding: 'Pagsusuri kung may sipon o sugat sa ilong at nguso.',
    aiInstruction: 'Please capture a clear close-up photo of the nostrils and muzzle.',
    targetBodyPart: 'Mga Butas ng Ilong at Nguso',
    instructions: [
      'Please capture a clear close-up photo of the nostrils and muzzle.',
      'I-focus nang malinaw ang dalawang butas ng ilong at nguso.',
      'Tingnan kung may sipon (nasal discharge) o pamamaga.',
    ],
    priority: 'high',
    reasonFromMovement: 'Suriin kung may sipon, sugat, o pamamaga sa ilong gamit ang close-up photo.',
  },
  {
    id: 'ev-mouth',
    evidenceType: 'mouth',
    captureFormat: 'photo',
    title: 'C. Bibig at Labi (Close-Up Mouth Photo)',
    initialFinding: 'Pagsusuri kung may sugat sa bibig, singaw, o labis na laway.',
    aiInstruction: 'Please capture a clear close-up photo of the mouth and lips.',
    targetBodyPart: 'Bibig at Nguso (Mouth & Lips)',
    instructions: [
      'Please capture a clear close-up photo of the mouth and lips.',
      'Kunin ang bibig at labi nang malinaw sa maliwanag na ilaw.',
      'Tingnan kung may singaw, sugat (lesions), pamamaga, o labis na paglalaway.',
    ],
    priority: 'high',
    reasonFromMovement: 'Suriin ang bibig at labi para sa sugat o pamamaga.',
  },
  {
    id: 'ev-skin_body',
    evidenceType: 'skin_body',
    captureFormat: 'photo',
    title: 'D. Balat at Katawan (Close-Up Skin Photo)',
    initialFinding: 'Pagsusuri kung may sugat, galis, bukol, o paglalagas ng balahibo.',
    aiInstruction: 'Please capture a clear close-up photo of the affected skin, coat, wound, or swelling.',
    targetBodyPart: 'Apektadong Bahagi ng Balat/Katawan',
    instructions: [
      'Please capture a clear close-up photo of the affected skin, coat, wound, or swelling.',
      'Ilapit ang camera sa apektadong bahagi ng balat, sugat, o bukol.',
      'Ipakita kung may galis, scabs, garapata, o paglalagas ng balahibo.',
    ],
    priority: 'medium',
    reasonFromMovement: 'Suriin ang apektadong balat, sugat, o balahibo gamit ang close-up photo.',
  },
  {
    id: 'ev-breathing',
    evidenceType: 'breathing',
    captureFormat: 'video',
    title: 'E. Paghinga (15–30s Breathing Video)',
    initialFinding: 'Pagsusuri kung may kakaibang pagtaas-baba ng dibdib o hirap sa paghinga.',
    aiInstruction: "Please record the animal's chest and abdominal movement for 15–30 seconds.",
    targetBodyPart: 'Dibdib at Tiyan (Chest & Abdominal Flank)',
    instructions: [
      "Please record the animal's chest and abdominal movement for 15–30 seconds.",
      'I-record ang pagtaas-baba ng dibdib at tiyan mula sa gilid nang 15–30 segundo.',
      'Obserbahan kung mabilis, mabigat, o nakabuka ang bibig habang humihinga.',
    ],
    recommendedDurationSec: 20,
    priority: 'high',
    reasonFromMovement: 'Suriin ang pattern ng paghinga sa loob ng 15–30 segundong video.',
  },
  {
    id: 'ev-walking',
    evidenceType: 'walking',
    captureFormat: 'video',
    title: 'F. Paglakad at Binti (15–30s Walking Video)',
    initialFinding: 'Pagsusuri kung may pilay, hindi pantay na hakbang, o hirap sa pagtayo.',
    aiInstruction: 'Please record the animal walking and standing for 15–30 seconds.',
    targetBodyPart: 'Apat na Binti at Paglakad (Legs & Gait)',
    instructions: [
      'Please record the animal walking and standing for 15–30 seconds.',
      'I-record ang paglakad ng hayop mula sa gilid nang 15–30 segundo.',
      'Obserbahan kung may pilay, hindi pantay na hakbang, o hirap sa pagtayo.',
    ],
    recommendedDurationSec: 20,
    priority: 'high',
    reasonFromMovement: 'Suriin ang apat na binti at lakad gamit ang 15–30 segundong video.',
  },
  {
    id: 'ev-behavior',
    evidenceType: 'behavior',
    captureFormat: 'video',
    title: 'G. Kilos at Tindig (15–30s Behavior Video)',
    initialFinding: 'Pagsusuri kung may panghihina, hirap tumayo, o paulit-ulit na kakaibang kilos.',
    aiInstruction: "Please record the animal's posture and behavior for 15–30 seconds.",
    targetBodyPart: 'Buong Katawan at Pag-uugali',
    instructions: [
      "Please record the animal's posture and behavior for 15–30 seconds.",
      'I-record ang kilos at tindig nang 15–30 segundo upang makita kung may abnormalidad sa paggalaw.',
    ],
    recommendedDurationSec: 20,
    priority: 'medium',
    reasonFromMovement: 'Obserbahan ang kilos at pagbabago ng tindig sa video.',
  },
];

interface CollectedEvidenceItem {
  id: string;
  evidenceType: MovementEvidenceType;
  captureFormat: 'photo' | 'video';
  title: string;
  imageUrl?: string;
  videoUrl?: string;
  durationSec?: number;
  frames?: Array<{ image: string; timestampSec: number }>;
}

async function compressImageFileToDataUrl(file: File, maxWidth = 1280, quality = 0.86): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Hindi mabasa ang napiling larawan.'));
    reader.readAsDataURL(file);
  });

  if (!file.type.startsWith('image/')) return rawUrl;

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(rawUrl);
    img.src = rawUrl;
  });
}

export function HealthScreeningPage() {
  const { user, session, role } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const { animals, inventory, cameraHealthScreenings, healthRecords, refresh } = useFarmData();

  const requestedAnimalId = (location.state as { animalId?: string } | null)?.animalId;

  // ── Selected / Auto-Identified Animal state ───────────────────────────────
  const [selectedAnimalId, setSelectedAnimalId] = useState(requestedAnimalId ?? '');
  const [showAnimalSelectModal, setShowAnimalSelectModal] = useState(false);
  const [pendingAnimalAction, setPendingAnimalAction] = useState<'save' | 'treatment' | null>(null);
  const [identityMatch, setIdentityMatch] = useState<{
    status: 'idle' | 'identifying' | 'identified' | 'unrecognized';
    animalId: string;
    confidence: number;
    method: string;
    reason: string;
    candidates: AnimalIdentifyCandidate[];
  }>({
    status: 'idle',
    animalId: requestedAnimalId ?? '',
    confidence: 0,
    method: '',
    reason: '',
    candidates: [],
  });
  const identifyAbortRef = useRef<AbortController | null>(null);
  const identifySeqRef = useRef(0);

  // ── Camera & Media Refs ────────────────────────────────────────────────────
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const guidedPreviewVideoRef = useRef<HTMLVideoElement | null>(null);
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

  // ── Species Confirmation & Auto Photo Capture state ───────────────────────
  const [liveScanActive, setLiveScanActive] = useState(true);
  const [lastObservationTime, setLastObservationTime] = useState<string>('');
  const [liveQualityNote, setLiveQualityNote] = useState<string>('');
  const [movementPhaseStatus, setMovementPhaseStatus] = useState<string>('Sinisimulan ang camera para sa pagkilala sa hayop…');
  const [scannerRuntimeState, setScannerRuntimeState] = useState<ScannerRuntimeState>('Initializing camera');
  const [scanStages, setScanStages] = useState<ScanStageItem[]>(INITIAL_SCAN_STAGES);
  const [scannerErrorText, setScannerErrorText] = useState<string>('');
  const [confirmedSpecies, setConfirmedSpecies] = useState<'goat' | 'sheep' | null>(null);
  const [confirmedConfidence, setConfirmedConfidence] = useState<number>(0);
  const [confidenceThreshold, setConfidenceThreshold] = useState<number>(0.55);
  const [initialCapturedPhoto, setInitialCapturedPhoto] = useState<string>('');
  const hasAutoCapturedRef = useRef(false);

  // ── Guided Photo & Video Evidence Collection state ─────────────────────────
  const [showManualControls, setShowManualControls] = useState(false);
  const [showUploadDrawer, setShowUploadDrawer] = useState(false);
  const [showResultsModal, setShowResultsModal] = useState(false);
  const [uploadScanMode, setUploadScanMode] = useState<'photo' | 'video'>('photo');
  const [confirmationVideoMode, setConfirmationVideoMode] = useState(false);
  const [activeEvidenceId, setActiveEvidenceId] = useState<string>('');
  const [capturedEvidenceMap, setCapturedEvidenceMap] = useState<Record<string, CollectedEvidenceItem>>({});
  const [pendingPhotoUrl, setPendingPhotoUrl] = useState<string>('');
  const [recordedVideoUrl, setRecordedVideoUrl] = useState('');
  const [recordedDurationSec, setRecordedDurationSec] = useState(0);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingSecondsRef = useRef(0);
  const submittedVideoSigRef = useRef<string>('');
  const initialCapturedPhotoRef = useRef<string>('');

  // ── Assessment & Saving state ──────────────────────────────────────────────
  const [assessment, setAssessment] = useState<VetAssessment | null>(null);
  const [analyzingManual, setAnalyzingManual] = useState(false);
  const analyzingManualRef = useRef(false);
  const [manualProgress, setManualProgress] = useState(0);
  const [manualStatusText, setManualStatusText] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedRecordId, setSavedRecordId] = useState('');

  const farmAnimals = useMemo(
    () => animals.filter((animal) => animal.user_id === user?.id && isAnimalActive(animal)),
    [animals, user?.id],
  );
  const selectedAnimal =
    farmAnimals.find((animal) => animal.id === selectedAnimalId) ??
    (selectedAnimalId ? animals.find((animal) => animal.id === selectedAnimalId && isAnimalActive(animal)) ?? null : null);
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

  const [activeTab, setActiveTab] = useState<'scanner' | 'history'>('scanner');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'selected'>('all');
  const [historySearch, setHistorySearch] = useState('');

  const combinedHealthHistory = useMemo(() => {
    const animalMap = new Map(animals.map((a) => [a.id, a]));
    const items: Array<{
      id: string;
      kind: 'ai_scan' | 'health_record';
      animalId: string;
      animalName: string;
      animalTag: string;
      species: string;
      risk: string;
      summary: string;
      dateStr: string;
      sortMs: number;
    }> = [];

    for (const s of cameraHealthScreenings) {
      const a = animalMap.get(s.animal_id);
      const rawDate = s.created_at || s.scan_date || '';
      items.push({
        id: `scan-${s.id}`,
        kind: 'ai_scan',
        animalId: s.animal_id || '',
        animalName: a?.name || s.animal_name || 'Alaga',
        animalTag: String(a?.eartag_number ?? a?.tag_id ?? '—'),
        species: a?.species === 'Sheep' || String(s.detected_species).toLowerCase() === 'sheep' ? 'Tupa' : 'Kambing',
        risk: String(s.risk_level || 'NORMAL').toUpperCase(),
        summary: s.observed_concern || s.recommendation || 'AI Health Scan',
        dateStr: rawDate ? new Date(rawDate).toLocaleString('fil-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—',
        sortMs: rawDate ? new Date(rawDate).getTime() : 0,
      });
    }

    for (const r of healthRecords) {
      const a = animalMap.get(r.animal_id);
      const rawDate = r.record_date || r.created_at || '';
      items.push({
        id: `rec-${r.id}`,
        kind: 'health_record',
        animalId: r.animal_id || '',
        animalName: a?.name || 'Alaga',
        animalTag: String(a?.eartag_number ?? a?.tag_id ?? '—'),
        species: a?.species === 'Sheep' ? 'Tupa' : 'Kambing',
        risk: 'RECORDED',
        summary: [r.reasons, r.notes].filter(Boolean).join(' · ') || 'Health Checkup',
        dateStr: rawDate ? new Date(rawDate).toLocaleDateString('fil-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '—',
        sortMs: rawDate ? new Date(rawDate).getTime() : 0,
      });
    }

    const q = historySearch.trim().toLowerCase();
    return items
      .filter((item) => {
        if (historyFilter === 'selected' && selectedAnimalId && item.animalId !== selectedAnimalId) return false;
        if (q) {
          const hay = `${item.animalName} ${item.animalTag} ${item.species} ${item.risk} ${item.summary}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.sortMs - a.sortMs);
  }, [animals, cameraHealthScreenings, healthRecords, historyFilter, historySearch, selectedAnimalId]);

  useEffect(() => {
    if (requestedAnimalId && farmAnimals.some((a) => a.id === requestedAnimalId)) {
      setSelectedAnimalId(requestedAnimalId);
    }
  }, [farmAnimals, requestedAnimalId]);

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

      if (guidedPreviewVideoRef.current) {
        guidedPreviewVideoRef.current.srcObject = stream;
        void guidedPreviewVideoRef.current.play().catch(() => {});
      }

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

  useEffect(() => {
    initialCapturedPhotoRef.current = initialCapturedPhoto;
  }, [initialCapturedPhoto]);

  useEffect(() => {
    analyzingManualRef.current = analyzingManual;
  }, [analyzingManual]);

  const attachGuidedPreviewVideo = useCallback((el: HTMLVideoElement | null) => {
    guidedPreviewVideoRef.current = el;
    const stream = mediaStreamRef.current;
    if (el && stream) {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      void el.play().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!showResultsModal || !confirmationVideoMode || cameraState !== 'on' || pendingPhotoUrl || recordedVideoUrl) {
      return;
    }
    const el = guidedPreviewVideoRef.current;
    const stream = mediaStreamRef.current;
    if (el && stream) {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      void el.play().catch(() => {});
    }
  }, [showResultsModal, confirmationVideoMode, cameraState, cameraFacing, pendingPhotoUrl, recordedVideoUrl, activeEvidenceId]);

  // ── Frame Capture Helper ───────────────────────────────────────────────────
  const captureFrameFromVideo = useCallback(
    (
      videoElement: HTMLVideoElement,
      options?: { maxWidth?: number; quality?: number },
    ): { dataUrl: string; quality: FrameQualityResult } => {
      const canvas = canvasRef.current || document.createElement('canvas');
      if (videoElement.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !videoElement.videoWidth) {
        throw new Error('Hintaying luminaw ang camera preview bago kumuha.');
      }

      const maxW = options?.maxWidth ?? 540;
      const jpegQ = options?.quality ?? 0.76;
      const scale = Math.min(1, maxW / videoElement.videoWidth);
      canvas.width = Math.max(1, Math.round(videoElement.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(videoElement.videoHeight * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Hindi ma-process ang camera image.');

      context.drawImage(videoElement, 0, 0, canvas.width, canvas.height);
      const quality = evaluateFrameQuality(context, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', jpegQ);

      return { dataUrl, quality };
    },
    [],
  );

  // ── Helper to update a specific stage in the 5-stage pipeline ──────────────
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

  const resetScannerSession = useCallback(() => {
    hasAutoCapturedRef.current = false;
    submittedVideoSigRef.current = '';
    identifyAbortRef.current?.abort();
    identifySeqRef.current += 1;
    setConfirmedSpecies(null);
    setConfirmedConfidence(0);
    setInitialCapturedPhoto('');
    initialCapturedPhotoRef.current = '';
    setCapturedEvidenceMap({});
    setPendingPhotoUrl('');
    setRecordedVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    setRecordedDurationSec(0);
    setActiveEvidenceId('');
    setConfirmationVideoMode(false);
    setShowResultsModal(false);
    setPendingAnimalAction(null);
    setSavedRecordId('');
    setAssessment(null);
    setScannerErrorText('');
    setLiveQualityNote('');
    setScanStages(INITIAL_SCAN_STAGES);
    setScannerRuntimeState('Waiting for animal');
    setMovementPhaseStatus('Naghihintay ng malinaw na kuha ng Kambing o Tupa…');
    setLiveScanActive(true);
    const keepId = requestedAnimalId && farmAnimals.some((a) => a.id === requestedAnimalId) ? requestedAnimalId : '';
    setSelectedAnimalId(keepId);
    selectedAnimalIdRef.current = keepId;
    setIdentityMatch({
      status: 'idle',
      animalId: keepId,
      confidence: 0,
      method: '',
      reason: '',
      candidates: [],
    });
  }, [farmAnimals, requestedAnimalId]);

  const identifyCapturedFrame = useCallback(
    async (imageDataUrl: string, speciesHint?: 'goat' | 'sheep' | null) => {
      if (!imageDataUrl || !session?.access_token) return;
      identifyAbortRef.current?.abort();
      const ctrl = new AbortController();
      identifyAbortRef.current = ctrl;
      const seq = ++identifySeqRef.current;

      setIdentityMatch((prev) => ({
        ...prev,
        status: 'identifying',
        reason: 'Sinusuri kung aling alaga sa bukid ang nasa camera…',
      }));

      try {
        const res = await identifyAnimalFromImage(
          session.access_token,
          imageDataUrl,
          speciesHint ?? null,
          ctrl.signal,
        );
        if (seq !== identifySeqRef.current || ctrl.signal.aborted) return;

        if (res.identified && res.animal?.id) {
          const matchedId = res.animal.id;
          const matchedProfile = animals.find((a) => a.id === matchedId) ?? null;
          setSelectedAnimalId(matchedId);
          selectedAnimalIdRef.current = matchedId;
          if (matchedProfile) {
            selectedAnimalRef.current = matchedProfile;
          }
          setIdentityMatch({
            status: 'identified',
            animalId: matchedId,
            confidence: res.confidence,
            method: res.method,
            reason: res.reason || '',
            candidates: res.candidates || [],
          });
          setAssessment((prev) => {
            if (!prev) return prev;
            if (prev.animalId && prev.animalId !== 'unassigned') return prev;
            return {
              ...prev,
              animalId: matchedId,
              animalName: matchedProfile?.name || res.animal?.name || prev.animalName,
            };
          });
          const labelName = matchedProfile?.name || res.animal.name;
          const labelTag = matchedProfile?.eartag_number ?? matchedProfile?.tag_id ?? res.animal.eartag_number ?? res.animal.tag_id;
          toastRef.current(
            `Nakilala ng AI: ${labelName}${labelTag ? ` (#${labelTag})` : ''} (${Math.round((res.confidence || 0) * 100)}%)`,
            'success',
          );
        } else {
          setIdentityMatch({
            status: 'unrecognized',
            animalId: '',
            confidence: res.confidence || 0,
            method: res.method || 'unmatched',
            reason: res.reason || 'Hindi pa tugma sa kahit anong naka-enroll na profile photo sa bukid.',
            candidates: res.candidates || [],
          });
        }
      } catch (err) {
        if (ctrl.signal.aborted || seq !== identifySeqRef.current) return;
        setIdentityMatch({
          status: 'unrecognized',
          animalId: '',
          confidence: 0,
          method: 'error',
          reason: err instanceof Error ? err.message : 'Hindi masuri ang pagkakakilanlan sa frame.',
          candidates: [],
        });
      }
    },
    [animals, session?.access_token],
  );

  const resolveMatchingAnimalId = useCallback((confirmedSp: 'goat' | 'sheep'): string | undefined => {
    const cur = selectedAnimalRef.current;
    if (!cur) return undefined;
    const spLower = String(cur.species || '').toLowerCase();
    const matches = confirmedSp === 'sheep' ? spLower.includes('sheep') : spLower.includes('goat');
    return matches ? cur.id : undefined;
  }, []);

  // ── Lightweight Multi-Frame Species Confirmation + Single Auto Photo Capture
  useEffect(() => {
    if (cameraState === 'starting') {
      setScannerRuntimeState('Initializing camera');
      return;
    }
    if (cameraState !== 'on' || !liveScanActive || hasAutoCapturedRef.current || !session?.access_token) {
      if (liveScanTimerRef.current) {
        window.clearInterval(liveScanTimerRef.current);
        liveScanTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const runSpeciesConfirmationTick = async () => {
      if (
        cancelled ||
        hasAutoCapturedRef.current ||
        isAnalyzingLiveRef.current ||
        analyzingManualRef.current ||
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
        // STAGE 1/5: Frame Quality Check
        setScannerRuntimeState('Confirming species');
        setMovementPhaseStatus('1/5 · Sinusuri ang linaw ng camera at liwanag…');
        updateStageState(1, 'running', 'Sinusuri ang kalinawan, liwanag, at focus ng live preview…', true);

        const snap1 = captureFrameFromVideo(videoRef.current, { maxWidth: 480, quality: 0.72 });
        if (!snap1.quality.isAcceptable) {
          const reason = snap1.quality.reason || 'Madilim o malabo ang kuha ng camera.';
          setLiveQualityNote(reason);
          setScannerRuntimeState('Insufficient evidence');
          setMovementPhaseStatus(`1/5 · ${reason}`);
          updateStageState(1, 'insufficient_evidence', reason);
          return;
        }

        await new Promise((r) => window.setTimeout(r, 120));
        if (cancelled || hasAutoCapturedRef.current || !videoRef.current) return;

        const snap2 = captureFrameFromVideo(videoRef.current, { maxWidth: 480, quality: 0.72 });
        const clearSamples = [
          { image: snap1.dataUrl, timestampSec: 0 },
          ...(snap2.quality.isAcceptable ? [{ image: snap2.dataUrl, timestampSec: 0.32 }] : []),
        ];
        if (!snap2.quality.isAcceptable && snap1.quality.variance < 14) {
          const reason = snap2.quality.reason || 'Gumagalaw o malabo ang camera — maghintay ng malinaw na frame.';
          setLiveQualityNote(reason);
          setScannerRuntimeState('Insufficient evidence');
          updateStageState(1, 'insufficient_evidence', reason);
          return;
        }

        setLiveQualityNote('');
        updateStageState(
          1,
          'completed',
          `Malinaw ang kuha (${clearSamples.length} consistent sample frames, sharpness ${Math.round(snap1.quality.variance)})`,
        );

        // STAGE 2/5: Lightweight Species Confirmation
        setMovementPhaseStatus('2/5 · Kinukumpirma kung Kambing o Tupa ang hayop…');
        updateStageState(2, 'running', `Sinusuri ang ${clearSamples.length} sample frames (threshold ${Math.round(confidenceThreshold * 100)}%)…`);

        const activeProfile = selectedAnimalRef.current;
        const liveExpectedSpecies: 'goat' | 'sheep' | undefined = activeProfile
          ? (String(activeProfile.species || '').toLowerCase().includes('sheep') ? 'sheep' : 'goat')
          : undefined;

        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 14_000);
        let res: Response;
        try {
          res = await fetch('/api/health/screen', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
            },
            signal: ctrl.signal,
            body: JSON.stringify({
              stage: 'species_confirmation',
              animalId: activeProfile?.id || undefined,
              expectedSpecies: liveExpectedSpecies,
              frames: clearSamples,
              confidenceThreshold,
              scanMethod: 'live_camera',
            }),
          });
        } finally {
          window.clearTimeout(timer);
        }

        if (cancelled || hasAutoCapturedRef.current) return;

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          const errMsg = errJson.error || `HTTP ${res.status}`;
          setScannerRuntimeState('Scanner error');
          setScannerErrorText(errMsg);
          updateStageState(2, 'failed', errMsg);
          return;
        }

        const data = await res.json();
        const sp = String(data.species || 'unknown');
        const conf = typeof data.confidence === 'number' ? data.confidence : 0;

        if (data.speciesMismatch || (liveExpectedSpecies && (sp === 'goat' || sp === 'sheep') && sp !== liveExpectedSpecies)) {
          const expLabel = liveExpectedSpecies === 'sheep' ? 'Tupa' : 'Kambing';
          const detLabel = sp === 'sheep' ? 'Tupa' : 'Kambing';
          const mismatchMsg = data.message || `Hindi tugma: ${expLabel} ang napiling alaga${activeProfile?.name ? ` (${activeProfile.name})` : ''}, ngunit ${detLabel} ang nakikita sa camera.`;
          setConfirmedSpecies(null);
          updateStageState(2, 'insufficient_evidence', mismatchMsg, true);
          setScannerRuntimeState('Waiting for animal');
          setMovementPhaseStatus(mismatchMsg);
          return;
        }

        if (sp === 'unsupported') {
          setConfirmedSpecies(null);
          updateStageState(
            2,
            'insufficient_evidence',
            data.message || 'Hindi kambing o tupa ang nakikita sa camera. Kambing at Tupa lamang ang sinusuportahan.',
            true,
          );
          setScannerRuntimeState('Waiting for animal');
          setMovementPhaseStatus('Waiting for animal — Kambing at Tupa lamang ang sinusuportahan.');
          return;
        }

        if (!data.confirmed || (sp !== 'goat' && sp !== 'sheep')) {
          setConfirmedSpecies(null);
          updateStageState(
            2,
            'insufficient_evidence',
            data.message || 'Naghihintay ng consistent na pagkakakilanlan ng Kambing o Tupa…',
            true,
          );
          setScannerRuntimeState('Waiting for animal');
          setMovementPhaseStatus('Naghihintay ng malinaw na Kambing o Tupa…');
          return;
        }

        const confirmedSp = sp as 'goat' | 'sheep';
        const speciesTagalog = confirmedSp === 'sheep' ? 'TUPA' : 'KAMBING';
        updateStageState(
          2,
          'completed',
          `ANIMAL CONFIRMED: ${speciesTagalog} (${Math.round(conf * 100)}% confidence · ${data.consistentFrames || clearSamples.length}/${data.totalFrames || clearSamples.length} frames)`,
        );

        // STAGE 3/5: Automatic Initial Photo Capture (Single Capture Only)
        setScannerRuntimeState('Capturing initial photo');
        setMovementPhaseStatus(`3/5 · ANIMAL CONFIRMED: ${speciesTagalog} — Kumukuha ng unang larawan…`);
        updateStageState(3, 'running', 'Sinusuri ang sharpness at brightness ng final photo capture…');

        if (!videoRef.current || cancelled || hasAutoCapturedRef.current) return;
        const finalPhotoSnap = captureFrameFromVideo(videoRef.current, { maxWidth: 720, quality: 0.78 });
        if (!finalPhotoSnap.quality.isAcceptable) {
          const blurMsg = finalPhotoSnap.quality.reason || 'Malabo ang larawan sa sandaling kinunan — maghihintay ng mas malinaw na frame.';
          setLiveQualityNote(blurMsg);
          updateStageState(3, 'insufficient_evidence', blurMsg);
          setScannerRuntimeState('Insufficient evidence');
          return;
        }

        // Lock immediately to guarantee zero duplicate automatic photo captures
        hasAutoCapturedRef.current = true;
        setLiveScanActive(false);
        setConfirmedSpecies(confirmedSp);
        setConfirmedConfidence(conf);
        setInitialCapturedPhoto(finalPhotoSnap.dataUrl);
        initialCapturedPhotoRef.current = finalPhotoSnap.dataUrl;
        setLastObservationTime(
          new Date().toLocaleTimeString('fil-PH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        );
        updateStageState(3, 'completed', `ANIMAL CONFIRMED: ${speciesTagalog} — Initial photo captured successfully.`);
        toastRef.current(`ANIMAL CONFIRMED: ${speciesTagalog} — Initial photo captured successfully.`, 'success');

        // Auto-identify the animal in parallel with initial symptom assessment
        if (!selectedAnimalIdRef.current) {
          void identifyCapturedFrame(finalPhotoSnap.dataUrl, confirmedSp);
        }

        // Immediately trigger Stage 4: Initial Photo-Based Symptom Assessment
        void executeManualAnalysis({
          image: finalPhotoSnap.dataUrl,
          scanMethod: 'live_camera',
          stage: 'initial_photo_assessment',
          matchingAnimalId: resolveMatchingAnimalId(confirmedSp),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unexpected scanner error';
        setScannerRuntimeState('Scanner error');
        setScannerErrorText(msg);
      } finally {
        isAnalyzingLiveRef.current = false;
      }
    };

    const initialTimeout = window.setTimeout(() => {
      void runSpeciesConfirmationTick();
    }, 200);
    const interval = window.setInterval(() => {
      void runSpeciesConfirmationTick();
    }, 1000);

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
    confidenceThreshold,
    captureFrameFromVideo,
    isRecordingVideo,
    confirmationVideoMode,
    updateStageState,
    resolveMatchingAnimalId,
    identifyCapturedFrame,
  ]);

  // ── Manual Snapshot Capture & Assessment ───────────────────────────────────
  const handleSnapLiveCamera = async () => {
    if (!videoRef.current || cameraState !== 'on') return;
    try {
      const { dataUrl, quality } = captureFrameFromVideo(videoRef.current, { maxWidth: 960, quality: 0.86 });
      if (!quality.isAcceptable) {
        toast(quality.reason || 'Malabo o madilim ang kuha. Ayusin ang anggulo o ilaw bago kumuha.', 'warning');
        return;
      }
      hasAutoCapturedRef.current = true;
      setLiveScanActive(false);
      setInitialCapturedPhoto(dataUrl);
      initialCapturedPhotoRef.current = dataUrl;
      updateStageState(3, 'completed', 'Manual initial photo captured successfully.');
      void identifyCapturedFrame(dataUrl, confirmedSpecies);
      await executeManualAnalysis({
        image: dataUrl,
        scanMethod: 'live_camera',
        stage: 'initial_photo_assessment',
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi makunan ang larawan.', 'error');
    }
  };

  // ── Guided PHOTO Evidence Capture (Live Camera or Retake) ──────────────────
  const handleCaptureGuidedPhoto = () => {
    const activeVideo =
      guidedPreviewVideoRef.current &&
      guidedPreviewVideoRef.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      guidedPreviewVideoRef.current.videoWidth > 0
        ? guidedPreviewVideoRef.current
        : videoRef.current;
    if (!activeVideo || cameraState !== 'on') return;
    try {
      const { dataUrl, quality } = captureFrameFromVideo(activeVideo, { maxWidth: 960, quality: 0.88 });
      if (!quality.isAcceptable) {
        toast(quality.reason || 'Malabo o madilim ang close-up photo. Subukan muli nang maliwanag.', 'warning');
        return;
      }
      setPendingPhotoUrl(dataUrl);
      toast('Malinaw ang larawan! Suriin ito at pindutin ang "Ilakip ang Photo".', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi makunan ang close-up photo.', 'error');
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
        const durSec = Math.max(1, recordingSecondsRef.current);
        const videoUrl = URL.createObjectURL(blob);
        setRecordedVideoUrl('');
        setRecordedDurationSec(0);
        submittedVideoSigRef.current = '';
        toast('Naitala ang video! Awtomatikong sinusuri ng AI para sa Final Result…', 'info');
        void extractFramesAndAnalyzeVideo(videoUrl, {
          durationSec: durSec,
          initialAssessment: assessment,
        });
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

  const advanceToNextRequiredEvidence = (completedId: string, updatedMap: Record<string, CollectedEvidenceItem>) => {
    const reqList = assessment?.requiredEvidence && assessment.requiredEvidence.length > 0
      ? assessment.requiredEvidence
      : MANUAL_GUIDED_EVIDENCE_CATALOG;
    const nextPending = reqList.find((item) => item.id !== completedId && !updatedMap[item.id]);
    if (nextPending) setActiveEvidenceId(nextPending.id);
  };

  // ── Attach Captured PHOTO Evidence to Specific AI-Requested Item ──────────
  const attachGuidedPhotoEvidence = (ev: GuidedEvidenceRequest, photoUrl = pendingPhotoUrl) => {
    if (!photoUrl || analyzingManual) return;
    const entry: CollectedEvidenceItem = {
      id: ev.id,
      evidenceType: ev.evidenceType,
      captureFormat: 'photo',
      title: ev.title,
      imageUrl: photoUrl,
    };
    const nextMap = { ...capturedEvidenceMap, [ev.id]: entry };
    setCapturedEvidenceMap(nextMap);
    setPendingPhotoUrl('');
    toast(`Nailakip ang close-up PHOTO para sa ${ev.title}!`, 'success');
    advanceToNextRequiredEvidence(ev.id, nextMap);
  };

  // ── Attach Reviewed VIDEO Recording to Specific AI-Requested Item ──────────
  const attachRecordedVideoToEvidence = async (ev: GuidedEvidenceRequest) => {
    if (!recordedVideoUrl || analyzingManual) return;
    setAnalyzingManual(true);
    setManualProgress(10);
    setManualStatusText(`Kinukuha ang sampled keyframes para sa ${ev.title}…`);
    try {
      const { frames, duration } = await extractFramesFromVideoUrl(recordedVideoUrl, recordedDurationSec || 15, 6);
      const entry: CollectedEvidenceItem = {
        id: ev.id,
        evidenceType: ev.evidenceType,
        captureFormat: 'video',
        title: ev.title,
        videoUrl: recordedVideoUrl,
        durationSec: recordedDurationSec || duration,
        frames,
      };
      const nextMap = { ...capturedEvidenceMap, [ev.id]: entry };
      setCapturedEvidenceMap(nextMap);
      setRecordedVideoUrl('');
      setRecordedDurationSec(0);
      toast(`Nailakip ang VIDEO para sa ${ev.title}!`, 'success');
      advanceToNextRequiredEvidence(ev.id, nextMap);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi ma-process ang na-record na video.', 'error');
    } finally {
      setAnalyzingManual(false);
    }
  };

  const handleUploadGuidedVideo = async (file: File, ev: GuidedEvidenceRequest) => {
    if (analyzingManual) return;
    if (recordedVideoUrl) {
      URL.revokeObjectURL(recordedVideoUrl);
    }
    const videoUrl = URL.createObjectURL(file);
    setAnalyzingManual(true);
    setManualProgress(15);
    setManualStatusText(`Kinukuha ang keyframes mula sa na-upload na video para sa ${ev.title}…`);
    try {
      const { frames, duration } = await extractFramesFromVideoUrl(videoUrl, 15, 6);
      const roundedDuration = Math.max(1, Math.round(duration));
      const entry: CollectedEvidenceItem = {
        id: ev.id,
        evidenceType: ev.evidenceType,
        captureFormat: 'video',
        title: ev.title,
        videoUrl,
        durationSec: roundedDuration,
        frames,
      };
      const nextMap = { ...capturedEvidenceMap, [ev.id]: entry };
      setCapturedEvidenceMap(nextMap);
      setRecordedVideoUrl('');
      setRecordedDurationSec(0);
      toast(`Nailakip ang video (${roundedDuration}s) para sa ${ev.title}!`, 'success');
      advanceToNextRequiredEvidence(ev.id, nextMap);
    } catch (err) {
      URL.revokeObjectURL(videoUrl);
      toast(err instanceof Error ? err.message : 'Hindi mabasa ang napiling video file.', 'error');
    } finally {
      setAnalyzingManual(false);
    }
  };

  // ── Submit All Collected Guided Evidence (Photos + Videos) for Final AI Assessment
  const submitCollectedEvidence = async () => {
    const entries = Object.values(capturedEvidenceMap);
    if (entries.length === 0 || analyzingManual) {
      toast('Maglakip muna ng kahit isang hinihinging larawan o video evidence bago i-submit.', 'warning');
      return;
    }

    const additionalPhotos: Array<{ id: string; evidenceType: MovementEvidenceType; title: string; image: string }> = [];
    const combinedFrames: Array<{ image: string; timestampSec: number }> = [];
    let totalDuration = 0;

    const evidenceCollected = entries.map((item) => {
      if (item.captureFormat === 'photo' && item.imageUrl) {
        additionalPhotos.push({
          id: item.id,
          evidenceType: item.evidenceType,
          title: item.title,
          image: item.imageUrl,
        });
        return {
          evidenceType: item.evidenceType,
          captureFormat: 'photo' as const,
          title: item.title,
          previewUrl: item.imageUrl,
          frameCount: 1,
        };
      }
      const dur = item.durationSec || 15;
      totalDuration += dur;
      const frames = item.frames || [];
      for (const f of frames) {
        if (combinedFrames.length < 10) {
          combinedFrames.push({
            image: f.image,
            timestampSec: Number((f.timestampSec + totalDuration - dur).toFixed(2)),
          });
        }
      }
      return {
        evidenceType: item.evidenceType,
        captureFormat: 'video' as const,
        title: item.title,
        durationSec: dur,
        frameCount: frames.length,
      };
    });

    const sig = `final-${entries.map((e) => `${e.evidenceType}:${e.captureFormat}:${e.durationSec || 0}`).join('|')}-${additionalPhotos[0]?.image.slice(-20) || combinedFrames[0]?.image.slice(-20) || ''}`;
    if (submittedVideoSigRef.current === sig) {
      toast('Nasuri na ang nakolektang evidence set na ito.', 'warning');
      return;
    }
    submittedVideoSigRef.current = sig;

    const hasVideo = combinedFrames.length > 0;
    await executeManualAnalysis({
      initialPhoto: initialCapturedPhotoRef.current || undefined,
      additionalPhotos,
      frames: hasVideo ? combinedFrames : undefined,
      scanMethod: hasVideo ? 'video_scan' : 'live_camera',
      stage: 'final_evidence_assessment',
      videoDurationSec: hasVideo ? totalDuration : undefined,
      submissionSignature: sig,
      initialAssessment: assessment,
      evidenceCollected: evidenceCollected.map(({ previewUrl: _omit, ...rest }) => rest),
      richEvidenceCollected: evidenceCollected,
    });
  };

  // ── Multi-Frame Single Video Extraction & Analysis (Optional Upload Drawer) ──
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

      const refFrame = frames[Math.floor(frames.length / 2)]?.image || frames[0]?.image;
      if (refFrame && !initialCapturedPhotoRef.current) {
        setInitialCapturedPhoto(refFrame);
        initialCapturedPhotoRef.current = refFrame;
      }
      if (refFrame && !selectedAnimalIdRef.current) {
        void identifyCapturedFrame(refFrame, confirmedSpecies);
      }

      const reqList = assessment?.requiredEvidence && assessment.requiredEvidence.length > 0
        ? assessment.requiredEvidence
        : MANUAL_GUIDED_EVIDENCE_CATALOG;
      const activeEv = reqList.find((e) => e.id === activeEvidenceId);
      const dur = Math.round(options?.durationSec ?? duration);
      const evSummary = activeEv
        ? [{
            evidenceType: activeEv.evidenceType,
            captureFormat: 'video' as const,
            title: activeEv.title,
            durationSec: dur,
            frameCount: frames.length,
          }]
        : [{
            evidenceType: 'walking' as const,
            captureFormat: 'video' as const,
            title: 'Guided Video Evidence',
            durationSec: dur,
            frameCount: frames.length,
          }];

      await executeManualAnalysis({
        initialPhoto: initialCapturedPhotoRef.current || undefined,
        frames,
        scanMethod: 'video_scan',
        stage: 'final_evidence_assessment',
        videoDurationSec: dur,
        submissionSignature: sig,
        initialAssessment: options?.initialAssessment ?? assessment,
        evidenceCollected: evSummary,
        richEvidenceCollected: evSummary,
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Nabigo ang video analysis.', 'error');
    } finally {
      if (videoUrl.startsWith('blob:')) {
        URL.revokeObjectURL(videoUrl);
      }
      setAnalyzingManual(false);
    }
  };

  // ── Unified Initial Photo / Guided Evidence / Final Assessment Executor ─────
  const executeManualAnalysis = async (payload: {
    image?: string;
    initialPhoto?: string;
    additionalPhotos?: Array<{ id: string; evidenceType: MovementEvidenceType; title: string; image: string }>;
    frames?: Array<{ image: string; timestampSec: number }>;
    scanMethod: string;
    stage?: 'initial_photo_assessment' | 'final_evidence_assessment' | 'video_assessment';
    matchingAnimalId?: string;
    videoDurationSec?: number;
    submissionSignature?: string;
    initialAssessment?: VetAssessment | null;
    evidenceCollected?: Array<{
      evidenceType: MovementEvidenceType;
      captureFormat?: 'photo' | 'video';
      title: string;
      durationSec?: number;
      frameCount?: number;
    }>;
    richEvidenceCollected?: Array<{
      evidenceType: MovementEvidenceType;
      captureFormat?: 'photo' | 'video';
      title: string;
      previewUrl?: string;
      durationSec?: number;
      frameCount?: number;
    }>;
  }) => {
    const isInitialPhoto = payload.stage === 'initial_photo_assessment' || !payload.stage;
    const isFinalStage = payload.stage === 'final_evidence_assessment' || payload.stage === 'video_assessment';

    setAnalyzingManual(true);
    setScannerErrorText('');
    setScannerRuntimeState(
      isInitialPhoto ? 'Analyzing initial photo' : 'Analyzing collected evidence',
    );
    if (isInitialPhoto) {
      setMovementPhaseStatus('4/5 · Sinusuri ng AI ang mata, ilong, bibig, at balat sa unang larawan…');
      updateStageState(4, 'running', 'Sinusuri ang unang larawan para sa visible signs…');
    } else {
      setMovementPhaseStatus('5/5 · Sinusuri ang lahat ng nakolektang larawan at video evidence…');
      updateStageState(5, 'running', 'Inihahambing ang unang larawan at nakolektang evidence para sa final assessment…');
    }
    setManualProgress(55);
    setManualStatusText(
      isInitialPhoto
        ? 'Sinusuri ang unang larawan para sa mga nakikitang sintomas…'
        : 'Sinusuri ang lahat ng ebidensya para sa Final Veterinary Assessment…',
    );

    const t0 = performance.now();
    try {
      const effectiveAnimalId =
        payload.matchingAnimalId !== undefined
          ? payload.matchingAnimalId
          : confirmedSpecies
            ? resolveMatchingAnimalId(confirmedSpecies)
            : selectedAnimalIdRef.current || undefined;

      const activeProfile = selectedAnimalRef.current;
      const selectedExpectedSpecies: 'goat' | 'sheep' | undefined = activeProfile
        ? (String(activeProfile.species || '').toLowerCase().includes('sheep') ? 'sheep' : 'goat')
        : undefined;

      const ctrl = new AbortController();
      const timeoutId = window.setTimeout(() => ctrl.abort(), 45_000);
      let res: Response;
      try {
        res = await fetch('/api/health/screen', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
          },
          signal: ctrl.signal,
          body: JSON.stringify({
            animalId: effectiveAnimalId,
            expectedSpecies: selectedExpectedSpecies,
            image: payload.image,
            initialPhoto: payload.initialPhoto,
            additionalPhotos: payload.additionalPhotos,
            frames: payload.frames,
            scanMethod: payload.scanMethod,
            stage: payload.stage || 'initial_photo_assessment',
            videoDurationSec: payload.videoDurationSec,
            submissionSignature: payload.submissionSignature,
            evidenceCollected: payload.evidenceCollected,
            initialAssessment: payload.initialAssessment
              ? {
                  riskLevel: payload.initialAssessment.riskLevel,
                  concern: payload.initialAssessment.explanation,
                  initialObservations: payload.initialAssessment.initialObservations,
                  observedSymptoms: payload.initialAssessment.observedSymptoms,
                  possibleConditions: payload.initialAssessment.possibleConditions,
                }
              : undefined,
          }),
        });
      } finally {
        window.clearTimeout(timeoutId);
      }

      setScannerRuntimeState('Generating final assessment');
      setManualProgress(85);
      const rawText = await res.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(res.ok ? 'Hindi valid ang sagot ng AI server.' : `Server error (HTTP ${res.status}). Subukan muli.`);
      }
      void t0;
      if (!res.ok) throw new Error(data.error || 'Hindi natapos ang scan.');

      const rawQuality = data.evidence_quality;
      const normalizedQuality: 'high' | 'moderate' | 'limited' | 'insufficient' =
        rawQuality === 'high' ? 'high' : rawQuality === 'limited' || rawQuality === 'low' ? 'limited' : rawQuality === 'insufficient' ? 'insufficient' : 'moderate';

      const rawSpecies = data.detected_species || data.species || confirmedSpecies;
      const normSpecies: 'goat' | 'sheep' | 'unsupported' | 'unknown' =
        rawSpecies === 'sheep' ? 'sheep' : rawSpecies === 'goat' ? 'goat' : rawSpecies === 'unsupported' ? 'unsupported' : 'unknown';

      if (
        data.species_mismatch ||
        (selectedExpectedSpecies && (normSpecies === 'goat' || normSpecies === 'sheep') && normSpecies !== selectedExpectedSpecies)
      ) {
        const expLabel = selectedExpectedSpecies === 'sheep' ? 'Tupa' : 'Kambing';
        const detLabel = normSpecies === 'sheep' ? 'Tupa' : 'Kambing';
        const mismatchMsg =
          data.concern ||
          `Hindi tugma ang hayop! ${expLabel} ang napiling alaga${activeProfile?.name ? ` (${activeProfile.name})` : ''}, ngunit ${detLabel} ang nakita. Paki-scan lamang ang tamang ${expLabel}.`;
        setAssessment(null);
        setSavedRecordId('');
        setConfirmationVideoMode(false);
        setScannerRuntimeState('Insufficient evidence');
        setScannerErrorText(mismatchMsg);
        setMovementPhaseStatus(mismatchMsg);
        updateStageState(isInitialPhoto ? 4 : 5, 'insufficient_evidence', mismatchMsg);
        toast(mismatchMsg, 'error');
        return;
      }

      const reqEv: GuidedEvidenceRequest[] = Array.isArray(data.required_evidence) ? data.required_evidence : [];
      const currentMatchedAnimal =
        selectedAnimalRef.current ??
        (selectedAnimalIdRef.current ? animals.find((a) => a.id === selectedAnimalIdRef.current) ?? null : null);
      const matchingProfile =
        currentMatchedAnimal &&
        (normSpecies === 'unknown' ||
          normSpecies === 'unsupported' ||
          (normSpecies === 'sheep' && String(currentMatchedAnimal.species).toLowerCase().includes('sheep')) ||
          (normSpecies === 'goat' && String(currentMatchedAnimal.species).toLowerCase().includes('goat')))
          ? currentMatchedAnimal
          : null;

      const isEmergency = data.risk_level === 'EMERGENCY' || data.assessment_status === 'URGENT VETERINARY ATTENTION';
      const hasDetectedConcern =
        (data.risk_level && data.risk_level !== 'NORMAL') ||
        (Array.isArray(data.observed_symptoms) && data.observed_symptoms.length > 0) ||
        (Array.isArray(data.possible_conditions_detailed) && data.possible_conditions_detailed.length > 0);
      // Initial photo with suspected sickness/symptoms stays non-final until video is scanned for Final Result
      const resolvedFinal =
        isFinalStage ||
        Boolean(data.is_final_assessment && (!isInitialPhoto || !hasDetectedConcern)) ||
        (isInitialPhoto && !hasDetectedConcern && reqEv.length === 0 && normalizedQuality !== 'insufficient') ||
        isEmergency;

      const newAssessment: VetAssessment = {
        animalId: matchingProfile?.id || 'unassigned',
        animalName: matchingProfile ? matchingProfile.name : 'Pangkalahatang Pagsusuri (Piliin ang Profile)',
        species: normSpecies,
        scanDate: new Date().toISOString(),
        scanMethod: payload.scanMethod as any,
        evidenceQuality: normalizedQuality,
        riskLevel: data.risk_level || 'NORMAL',
        assessmentStatus: data.assessment_status || undefined,
        aiConfidence: typeof data.ai_confidence === 'number' ? data.ai_confidence : undefined,
        explanation: data.explanation || undefined,
        initialCapturedPhoto: initialCapturedPhotoRef.current || payload.initialPhoto || payload.image || null,
        initialObservations: Array.isArray(data.initial_observations) ? data.initial_observations : undefined,
        requiredEvidence: isFinalStage || isEmergency ? [] : reqEv,
        isFinalAssessment: resolvedFinal,
        evidenceCollected: payload.richEvidenceCollected || data.evidence_collected || payload.evidenceCollected || undefined,
        videoAnalysisFindings: data.video_analysis_findings || undefined,
        initialObservedSymptoms: data.initial_observed_symptoms || payload.initialAssessment?.observedSymptoms || undefined,
        videoConfirmedFindings: data.video_confirmed_findings || undefined,
        isVideoReassessment: Boolean(data.is_video_reassessment ?? isFinalStage),
        videoDurationSec: data.video_duration_sec ?? payload.videoDurationSec,
        observedSymptoms: data.observed_symptoms || [],
        frameObservations: data.frame_observations || [],
        possibleConditions: data.possible_conditions_detailed || [],
        recommendedNextActions: data.recommended_next_actions || [data.recommendation || 'Ipagpatuloy ang pagsubaybay.'],
        vetExaminationRecommended: data.vet_examination_recommended || 'monitoring_only',
        followUpInstructions: data.follow_up_instructions || 'Muling suriin kung magpatuloy ang mga senyales.',
        followUpDate: data.follow_up_date || null,
        analysisModel: data.analysis_model || 'ai-veterinary-vision',
        imageUrl: payload.image || payload.initialPhoto || payload.frames?.[0]?.image || null,
        insufficientEvidenceMessage:
          data.insufficient_evidence_message || (normalizedQuality === 'insufficient' ? data.concern : null),
      };

      setAssessment(newAssessment);
      setSavedRecordId('');
      setShowResultsModal(true);

      if (normalizedQuality === 'insufficient' || data.animal_visible === false || normSpecies === 'unsupported') {
        updateStageState(4, 'insufficient_evidence', data.concern || 'Hindi sapat ang linaw ng larawan o hindi kambing/tupa.');
        setScannerRuntimeState('Insufficient evidence');
        setMovementPhaseStatus('Malabo o hindi malinaw ang kuha — gamitin ang "Retake Initial Photo".');
      } else if (isEmergency) {
        updateStageState(4, 'completed', 'URGENT WARNING: Nakakita ng seryosong senyales!');
        updateStageState(5, 'completed', 'Agarang babala naipakita — tumawag agad sa beterinaryo.');
        setConfirmationVideoMode(false);
        setScannerRuntimeState('Assessment completed');
        setMovementPhaseStatus('URGENT: Agarang atensyong beterinaryo ang inirerekomenda!');
        toast('BABALA: May agarang senyales na nakita! Kumonsulta agad sa beterinaryo.', 'error');
      } else if (!isFinalStage && (reqEv.length > 0 || !resolvedFinal)) {
        const videoEvFallback = reqEv.length > 0
          ? reqEv
          : MANUAL_GUIDED_EVIDENCE_CATALOG.filter((e) => e.captureFormat === 'video');
        updateStageState(4, 'completed', 'Natapos ang initial photo screening — kailangan ng video para sa Final Result.');
        updateStageState(5, 'running', 'Kumuha o mag-upload ng maikling video para sa auto AI scan at Final Result…');
        setCapturedEvidenceMap({});
        setPendingPhotoUrl('');
        setRecordedVideoUrl('');
        setActiveEvidenceId(videoEvFallback[0]?.id || 'breathing_video');
        setConfirmationVideoMode(true);
        setScannerRuntimeState('Additional evidence required');
        setMovementPhaseStatus('May nakitang senyales sa larawan — kumuha o mag-upload ng video para sa Final Result at rekomendasyon ng gamot.');
      } else {
        updateStageState(4, 'completed', 'Kumpleto ang initial photo analysis.');
        updateStageState(5, 'completed', isFinalStage ? 'Kumpleto ang Final AI Veterinary Assessment.' : 'Normal ang obserbasyon — walang dagdag na ebidensya.');
        setConfirmationVideoMode(false);
        setPendingPhotoUrl('');
        setRecordedVideoUrl('');
        setScannerRuntimeState('Assessment completed');
        setMovementPhaseStatus('Kumpleto ang AI Veterinary Assessment!');
      }

      setLiveScanActive(false);
      setManualProgress(100);
      setManualStatusText('Kumpleto ang pagsusuri!');
      if (!isEmergency) {
        toast(`Kumpleto ang pagsusuri: ${newAssessment.assessmentStatus || newAssessment.riskLevel}`, 'success');
      }

      // Automatically save completed assessments when an animal profile is matched
      if (resolvedFinal && matchingProfile && user) {
        void handleSaveAssessment(newAssessment, matchingProfile, { silent: true });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error during analysis';
      setScannerRuntimeState('Scanner error');
      setScannerErrorText(msg);
      updateStageState(isInitialPhoto ? 4 : 5, 'failed', msg);
      toast(msg, 'error');
    } finally {
      setAnalyzingManual(false);
    }
  };

  // ── Save Assessment to Database (Enforces Owner & Species Match) ───────────
  const handleSaveAssessment = async (
    assessToSave = assessment,
    targetAnimal = selectedAnimal,
    options?: { silent?: boolean },
  ) => {
    if (!assessToSave || !user) return;

    // Enforce user ownership (or admin/legacy unassigned record) + matching Kambing/Tupa profile before saving
    const isAdmin = String(role || '').includes('admin');
    const isOwner = Boolean(targetAnimal && (isAdmin || !targetAnimal.user_id || targetAnimal.user_id === user.id));
    const speciesMatchesProfile = (() => {
      if (!targetAnimal) return false;
      if (assessToSave.species !== 'goat' && assessToSave.species !== 'sheep') return true;
      const pSp = String(targetAnimal.species || '').toLowerCase();
      return assessToSave.species === 'sheep' ? pSp.includes('sheep') : pSp.includes('goat');
    })();

    if (!targetAnimal || !isOwner || !speciesMatchesProfile) {
      if (!options?.silent) {
        if (targetAnimal && !speciesMatchesProfile) {
          const expectedLabel = assessToSave.species === 'sheep' ? 'Tupa (Sheep)' : 'Kambing (Goat)';
          toast(`Hindi tugma ang napiling hayop (${targetAnimal.name}) sa nakumpirmang ${expectedLabel}. Pumili ng tamang profile.`, 'warning');
        }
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
          initial_observations: assessToSave.initialObservations,
          evidence_collected: assessToSave.evidenceCollected?.map(({ previewUrl: _omit, ...rest }) => rest),
          video_analysis_findings: assessToSave.videoAnalysisFindings,
          initial_observed_symptoms: assessToSave.initialObservedSymptoms,
          video_confirmed_findings: assessToSave.videoConfirmedFindings,
          is_video_reassessment: assessToSave.isVideoReassessment,
          is_final_assessment: assessToSave.isFinalAssessment,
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
          toast(`Naitala ang pagsusuri sa rekord ni ${targetAnimal.name}.`, 'success');
        }

        if (
          assessToSave.riskLevel === 'MODERATE RISK'
          || assessToSave.riskLevel === 'HIGH RISK'
          || assessToSave.riskLevel === 'EMERGENCY'
        ) {
          const spLabel = assessToSave.species === 'sheep' ? 'Tupa' : 'Kambing';
          const isEmerg = assessToSave.riskLevel === 'EMERGENCY';
          void notificationService.dispatchNotification({
            userId: user.id,
            type: 'Health',
            title: `AI Health Scanner (${assessToSave.riskLevel}): ${targetAnimal.name} (${targetAnimal.tag_id})`,
            message: `${concernText}. ${assessToSave.recommendedNextActions.join(' ')}`,
            priority: isEmerg ? 'Critical' : 'Warning',
            severity: isEmerg ? 'critical' : 'warning',
            link: `/animals/${targetAnimal.id}`,
            animalId: targetAnimal.id,
            animalTag: targetAnimal.tag_id,
            animalName: targetAnimal.name,
            species: spLabel,
            condition: concernText,
            recommendedAction: assessToSave.recommendedNextActions.join(' '),
            relatedType: 'health',
            relatedId: data.id,
            eventKey: `ai_health_screen_${data.id}`,
          }).catch(() => {});
        }

        // Internal background training ingestion (kept private out of public QR profiles)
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
            imageUrl: assessToSave.initialCapturedPhoto || assessToSave.imageUrl,
          }),
        }).catch(() => {});

        const enrollImg = assessToSave.initialCapturedPhoto || assessToSave.imageUrl;
        if (enrollImg && session?.access_token) {
          void enrollAnimalForRecognition(targetAnimal.id, session.access_token, {
            imageDataUrl: enrollImg,
            source: 'confirmed_scan',
          }).catch(() => {});
        }

        void refresh();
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

  // Single concise status string for the minimal camera-first UI
  const compactStatusText = useMemo(() => {
    if (cameraState === 'starting') return 'Initializing camera...';
    if (cameraState === 'error' || cameraState === 'off') {
      return cameraError || 'Camera offline.';
    }
    if (scannerRuntimeState === 'Scanner error') {
      return scannerErrorText || 'Scanner error. Retrying...';
    }
    if (scannerRuntimeState === 'Insufficient evidence') {
      return liveQualityNote || 'Unclear frame. Hold steady in good light.';
    }
    if (scannerRuntimeState === 'Capturing initial photo') {
      return `${confirmedSpecies === 'sheep' ? 'Tupa' : 'Kambing'} detected. Capturing initial photo...`;
    }
    if (scannerRuntimeState === 'Analyzing initial photo') {
      return 'Analyzing health indicators...';
    }
    if (scannerRuntimeState === 'Additional evidence required') {
      const reqs = assessment?.requiredEvidence || [];
      const hasPhoto = reqs.some((r) => r.captureFormat === 'photo');
      const hasVideo = reqs.some((r) => r.captureFormat === 'video');
      if (hasPhoto && hasVideo) return 'Additional photo & video required.';
      if (hasVideo) return 'Additional video required.';
      return 'Additional photo required.';
    }
    if (
      scannerRuntimeState === 'Analyzing collected evidence' ||
      scannerRuntimeState === 'Generating final assessment' ||
      analyzingManual
    ) {
      return 'Generating final assessment...';
    }
    if (scannerRuntimeState === 'Assessment completed') {
      return 'Assessment completed.';
    }
    if (scannerRuntimeState === 'Confirming species') {
      return 'Confirming species...';
    }
    if (movementPhaseStatus.includes('Hindi kambing')) {
      return 'Unsupported animal detected.';
    }
    if (confirmedSpecies && initialCapturedPhoto) {
      return `${confirmedSpecies === 'sheep' ? 'Tupa' : 'Kambing'} detected.`;
    }
    return 'Searching for Kambing or Tupa...';
  }, [
    cameraState,
    cameraError,
    scannerRuntimeState,
    scannerErrorText,
    liveQualityNote,
    confirmedSpecies,
    assessment,
    analyzingManual,
    movementPhaseStatus,
    initialCapturedPhoto,
  ]);

  const hasResultsPanel = Boolean(initialCapturedPhoto || assessment || confirmationVideoMode);

  return (
    <main className="health-screen-page">
      {/* ── Compact Page Heading ── */}
      <header className="health-screen-heading">
        <div>
          <h1>Suriin ang Hayop</h1>
          <p>Kunan ng larawan o video ang kambing o tupa para makita kung malusog ito.</p>
        </div>

        {/* Auto-Identified Animal Pill (Zero Manual Dropdown) */}
        <div className="health-screen-animal-bar" aria-live="polite">
          {identityMatch.status === 'identifying' ? (
            <div className="animal-auto-id-card is-identifying">
              <span className="compact-spinner" />
              <div className="animal-auto-id-meta">
                <span className="animal-auto-id-title">Kinikilala ang hayop sa frame…</span>
                <span className="animal-auto-id-sub">Inihahambing sa mga profile photo ng alaga</span>
              </div>
            </div>
          ) : selectedAnimal ? (
            <div className="animal-auto-id-card is-matched">
              {selectedAnimal.photo_url ? (
                <img
                  src={selectedAnimal.photo_url}
                  alt={selectedAnimal.name}
                  className="animal-auto-id-avatar"
                />
              ) : (
                <span className="animal-auto-id-avatar-fallback" aria-hidden="true">
                  {selectedAnimal.species === 'Sheep' ? 'T' : 'K'}
                </span>
              )}
              <div className="animal-auto-id-meta">
                <span className="animal-auto-id-title">
                  {selectedAnimal.name}
                  <span className="animal-auto-id-tag">
                    #{selectedAnimal.eartag_number ?? selectedAnimal.tag_id ?? '—'}
                  </span>
                </span>
                <span className="animal-auto-id-sub">
                  {selectedAnimal.species === 'Sheep' ? 'Tupa' : 'Kambing'}
                  {identityMatch.status === 'identified' && identityMatch.confidence > 0
                    ? ` · Auto-ID ${Math.round(identityMatch.confidence * 100)}%`
                    : ' · Profile nakatakda'}
                  {animalHealthHistoryCount > 0 ? ` · ${animalHealthHistoryCount} scan` : ''}
                </span>
              </div>
              <button
                type="button"
                className="animal-auto-id-change-btn"
                onClick={() => setShowAnimalSelectModal(true)}
                title="Palitan o ituro kung ibang hayop ito"
              >
                Palitan
              </button>
            </div>
          ) : identityMatch.status === 'unrecognized' ? (
            <div className="animal-auto-id-card is-unrecognized">
              <span className="animal-auto-id-avatar-fallback is-warn" aria-hidden="true">
                ?
              </span>
              <div className="animal-auto-id-meta">
                <span className="animal-auto-id-title">Hindi pa nakilala ang alaga</span>
                <span className="animal-auto-id-sub">
                  Mag-upload ng profile photo o ituro ang hayop para matuto ang AI
                </span>
              </div>
              <button
                type="button"
                className="animal-auto-id-change-btn"
                onClick={() => setShowAnimalSelectModal(true)}
              >
                Ituro
              </button>
            </div>
          ) : (
            <div className="animal-auto-id-card is-idle">
              <Sparkles size={15} className="animal-auto-id-sparkle" />
              <div className="animal-auto-id-meta">
                <span className="animal-auto-id-title">Auto-Identify sa Camera</span>
                <span className="animal-auto-id-sub">
                  Awtomatikong kikilalanin kung sino sa {farmAnimals.length} alaga ang nasa frame
                </span>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* ── Clean Tab Bar: AI Scanner | All Health Records & History ── */}
      <div
        className="health-screen-tabs-wrap"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: 5,
          borderRadius: 18,
          background: 'var(--neu-surface-soft, var(--alpafarm-surface-soft))',
          boxShadow: 'var(--neu-shadow-inset)',
          border: '1px solid var(--neu-border-light, var(--alpafarm-border))',
          width: 'fit-content',
          maxWidth: '100%',
          marginBottom: 12,
        }}
      >
        <button
          type="button"
          onClick={() => setActiveTab('scanner')}
          className={activeTab === 'scanner' ? 'alpas-btn alpas-btn-primary' : 'alpas-btn alpas-btn-secondary'}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 7,
            padding: '8px 14px',
            fontSize: 13,
            fontWeight: 700,
            borderRadius: 13,
            whiteSpace: 'nowrap',
          }}
        >
          <ScanEye size={15} />
          <span>Suriin</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={activeTab === 'history' ? 'alpas-btn alpas-btn-primary' : 'alpas-btn alpas-btn-secondary'}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 7,
            padding: '8px 14px',
            fontSize: 13,
            fontWeight: 700,
            borderRadius: 10,
            whiteSpace: 'nowrap',
          }}
        >
          <History size={15} />
          <span>Mga Rekord ({combinedHealthHistory.length})</span>
        </button>
      </div>

      {activeTab === 'scanner' ? (
      <>
      {/* ── Camera-First Responsive Layout ── */}
      <div className="health-screen-grid camera-only">
        {/* Primary Camera Stage */}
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

            {/* Subtle Floating Camera Flip Icon */}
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
                <CameraOff size={40} className="overlay-icon" />
                <h3>
                  {cameraState === 'starting'
                    ? 'Binubuksan ang camera…'
                    : cameraError || 'Hindi Nakabukas ang Camera'}
                </h3>
                <p>
                  {cameraState === 'starting'
                    ? 'Pindutin ang "Allow" upang magsimula.'
                    : 'Puwede mong buksan muli ang camera o mag-upload sa ibaba.'}
                </p>
                {cameraState === 'error' && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void startCamera()}
                    leftIcon={<Camera size={15} />}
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
                REC 00:{String(recordingSeconds).padStart(2, '0')} / 00:30
              </div>
            )}

            {/* Single Compact Scanning Status Overlay */}
            {cameraState === 'on' && !isRecordingVideo && (
              <div className="live-camera-hud">
                <div
                  className={`hud-status ${
                    scannerRuntimeState === 'Scanner error'
                      ? 'is-error'
                      : scannerRuntimeState === 'Insufficient evidence' || scannerRuntimeState === 'Additional evidence required'
                        ? 'is-warn'
                        : ''
                  }`}
                >
                  <span className="hud-indicator" />
                  <span>{compactStatusText}</span>
                </div>
              </div>
            )}
          </div>

          {/* Compact Controls Bar (Collapsed by Default) */}
          <div className="scanner-controls-collapsible">
            <div className="scanner-auto-bar">
              {cameraState === 'on' ? (
                <div className="scanner-status-inline">
                  {analyzingManual && <span className="compact-spinner" />}
                  <span>{compactStatusText}</span>
                </div>
              ) : (
                <div className="scanner-status-inline">
                  <span>{cameraState === 'starting' ? 'Binubuksan ang camera…' : 'Mag-upload o mag-scan'}</span>
                </div>
              )}
              <div className="scanner-bar-actions">
                {hasResultsPanel && (
                  <button
                    type="button"
                    className="scanner-toggle-controls-btn primary-tint"
                    onClick={() => setShowResultsModal(true)}
                  >
                    <Stethoscope size={13} /> Resulta
                  </button>
                )}
                <button
                  type="button"
                  className="scanner-toggle-controls-btn"
                  onClick={() => setShowUploadDrawer(true)}
                >
                  <Upload size={13} /> Upload
                </button>
                {(hasResultsPanel || (cameraState === 'on' && !liveScanActive)) && (
                  <button
                    type="button"
                    className="scanner-toggle-controls-btn"
                    onClick={resetScannerSession}
                  >
                    <RefreshCw size={13} /> Scan Ulit
                  </button>
                )}
                <button
                  type="button"
                  className={`scanner-toggle-controls-btn icon-only ${showManualControls ? 'primary-tint' : ''}`}
                  onClick={() => setShowManualControls((prev) => !prev)}
                  title="Mga Opsyon"
                  aria-label="Mga Opsyon"
                >
                  <SlidersHorizontal size={14} />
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
                  leftIcon={<ScanEye size={15} />}
                >
                  Snapshot
                </Button>

                {!isRecordingVideo ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={startRecordingShortVideo}
                    disabled={cameraState !== 'on' || analyzingManual}
                    leftIcon={<Video size={15} />}
                  >
                    Video (15–30s)
                  </Button>
                ) : (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={stopRecordingVideo}
                    leftIcon={<Square size={15} />}
                  >
                    Stop
                  </Button>
                )}

                <label className="threshold-slider-label" title="Confidence threshold para sa species confirmation">
                  <span>{Math.round(confidenceThreshold * 100)}%</span>
                  <input
                    type="range"
                    min={0.4}
                    max={0.85}
                    step={0.05}
                    value={confidenceThreshold}
                    onChange={(e) => setConfidenceThreshold(Number(e.target.value))}
                  />
                </label>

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
                    leftIcon={<RefreshCw size={14} />}
                  >
                    Flip
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Upload Photo / Video Modal */}
          <Modal
            open={showUploadDrawer}
            onClose={() => setShowUploadDrawer(false)}
            size="md"
          >
            <ModalHeader
              title="Mag-upload ng Larawan o Video"
              subtitle="Awtomatikong magsa-scan ang AI pagkatapos pumili ng file."
              onClose={() => setShowUploadDrawer(false)}
            />
            <ModalBody>
              <div className="health-upload-drawer" style={{ marginTop: 0, border: 'none', padding: 0, background: 'transparent', boxShadow: 'none' }}>
                <div className="upload-drawer-tabs">
                  <button
                    type="button"
                    className={`drawer-tab-btn ${uploadScanMode === 'photo' ? 'active' : ''}`}
                    onClick={() => setUploadScanMode('photo')}
                  >
                    <ImageIcon size={14} /> Photo (Initial)
                  </button>
                  <button
                    type="button"
                    className={`drawer-tab-btn ${uploadScanMode === 'video' ? 'active' : ''}`}
                    onClick={() => setUploadScanMode('video')}
                  >
                    <Film size={14} /> Video (Final Result)
                  </button>
                </div>

                {uploadScanMode === 'photo' ? (
                  <label className="upload-dropzone">
                    <Upload size={24} />
                    <strong>Pumili ng Larawan (JPEG, PNG, WebP)</strong>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setShowUploadDrawer(false);
                        void compressImageFileToDataUrl(file).then((url) => {
                          hasAutoCapturedRef.current = true;
                          setLiveScanActive(false);
                          setInitialCapturedPhoto(url);
                          initialCapturedPhotoRef.current = url;
                          void identifyCapturedFrame(url, confirmedSpecies);
                          void executeManualAnalysis({
                            image: url,
                            scanMethod: 'photo_upload',
                            stage: 'initial_photo_assessment',
                          });
                        }).catch((err) => {
                          toast(err instanceof Error ? err.message : 'Hindi mabasa ang larawan.', 'error');
                        });
                      }}
                      hidden
                    />
                  </label>
                ) : (
                  <label className="upload-dropzone">
                    <Film size={24} />
                    <strong>Pumili ng Video Clip (MP4, WebM, MOV)</strong>
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setShowUploadDrawer(false);
                        submittedVideoSigRef.current = '';
                        const url = URL.createObjectURL(file);
                        void extractFramesAndAnalyzeVideo(url);
                      }}
                      hidden
                    />
                  </label>
                )}
              </div>
            </ModalBody>
          </Modal>

          {/* Compact Progress Bar */}
          {analyzingManual && (
            <div className="manual-progress-card">
              <div className="progress-labels">
                <span>{manualStatusText || 'Sinusuri…'}</span>
                <span>{manualProgress}%</span>
              </div>
              <div className="progress-bar-track">
                <div className="progress-bar-fill" style={{ width: `${manualProgress}%` }} />
              </div>
            </div>
          )}
        </div>

        {/* Scan Result & Guided Video Confirmation Modal (Zero-Scroll Main Screen) */}
        <Modal
          open={showResultsModal && hasResultsPanel}
          onClose={() => setShowResultsModal(false)}
          size="lg"
        >
          <ModalHeader
            title={assessment?.isFinalAssessment ? 'Final AI Health Result' : 'Initial Screening at Video Confirmation'}
            subtitle={selectedAnimal ? `${selectedAnimal.name} · ${selectedAnimal.species === 'Sheep' ? 'Tupa' : 'Kambing'}` : 'Pangkalahatang Pagsusuri'}
            onClose={() => setShowResultsModal(false)}
          />
          <ModalBody>
          <div className="health-scanner-results">
            {/* Compact Confirmed Species & Initial Auto-Captured Photo Strip */}
            {initialCapturedPhoto && (
              <div className="initial-photo-confirmed-card">
                <img
                  src={initialCapturedPhoto}
                  alt="Captured initial animal photo"
                  className="initial-photo-thumb"
                />
                <div className="initial-photo-info">
                  <span className="confirmed-species-badge">
                    <CheckCircle2 size={13} />{' '}
                    {confirmedSpecies
                      ? `${confirmedSpecies === 'sheep' ? 'TUPA' : 'KAMBING'} CONFIRMED${confirmedConfidence ? ` · ${Math.round(confirmedConfidence * 100)}%` : ''}`
                      : 'INITIAL PHOTO'}
                  </span>
                  <span className="initial-photo-sub">
                    {selectedAnimal
                      ? `${selectedAnimal.name}${lastObservationTime ? ` · ${lastObservationTime}` : ''}`
                      : `Wala pang naka-tag na hayop${lastObservationTime ? ` (${lastObservationTime})` : ''}`}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setPendingAnimalAction(null);
                    setShowAnimalSelectModal(true);
                  }}
                  disabled={analyzingManual}
                >
                  {selectedAnimal ? 'Palitan' : 'Ituro ang Hayop'}
                </Button>
              </div>
            )}

            {/* Compact AI-Guided PHOTO / VIDEO Evidence Capture Panel */}
            {confirmationVideoMode && (
              <div className="video-confirm-panel">
                {(() => {
                  const reqList: GuidedEvidenceRequest[] =
                    assessment?.requiredEvidence && assessment.requiredEvidence.length > 0
                      ? assessment.requiredEvidence
                      : MANUAL_GUIDED_EVIDENCE_CATALOG;
                  const activeEv = reqList.find((r) => r.id === activeEvidenceId) || reqList[0];
                  const capturedCount = Object.keys(capturedEvidenceMap).length;
                  const isAlreadyAttached = Boolean(capturedEvidenceMap[activeEv.id]);
                  const isPhotoEvidence = activeEv.captureFormat === 'photo';

                  return (
                    <>
                      <div className="video-confirm-header">
                        <h4>
                          {isPhotoEvidence ? <Camera size={15} /> : <Video size={15} />}{' '}
                          Evidence Collection ({capturedCount}/{reqList.length})
                        </h4>
                        <button
                          type="button"
                          className="scanner-toggle-controls-btn"
                          onClick={() => {
                            if (isRecordingVideo) stopRecordingVideo();
                            if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
                            setRecordedVideoUrl('');
                            setRecordedDurationSec(0);
                            setPendingPhotoUrl('');
                            setConfirmationVideoMode(false);
                          }}
                        >
                          <X size={13} /> Itago
                        </button>
                      </div>

                      {/* Compact Pending vs Completed Evidence Pills */}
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
                                if (!isRecordingVideo) {
                                  setPendingPhotoUrl('');
                                  if (recordedVideoUrl) {
                                    URL.revokeObjectURL(recordedVideoUrl);
                                    setRecordedVideoUrl('');
                                    setRecordedDurationSec(0);
                                  }
                                  setActiveEvidenceId(ev.id);
                                }
                              }}
                            >
                              {done ? (
                                <CheckCircle2 size={12} />
                              ) : ev.captureFormat === 'photo' ? (
                                <Camera size={12} />
                              ) : (
                                <Video size={12} />
                              )}
                              <span>{ev.title.split('(')[0].trim()}</span>
                              <em className={`format-chip ${ev.captureFormat}`}>
                                {ev.captureFormat === 'photo' ? 'PHOTO' : 'VIDEO'}
                              </em>
                            </button>
                          );
                        })}
                      </div>

                      {/* Compact Instruction Strip */}
                      <div className="video-confirm-checklist">
                        <div className="evidence-finding-header">
                          <span className={`evidence-type-pill ${activeEv.captureFormat}`}>
                            {activeEv.captureFormat === 'photo' ? 'PHOTO REQUIRED' : 'VIDEO REQUIRED (15–30s)'}
                          </span>
                          <span className={`evidence-status-pill ${isAlreadyAttached ? 'done' : 'req'}`}>
                            {isAlreadyAttached ? 'COMPLETED' : 'PENDING'}
                          </span>
                        </div>
                        <p className="ai-instruction-line">{activeEv.aiInstruction}</p>
                        <span className="checklist-reason">{activeEv.initialFinding}</span>
                      </div>

                      {/* Live Camera Feed inside Guided Panel */}
                      {!pendingPhotoUrl && !recordedVideoUrl && (cameraState === 'on' || cameraState === 'starting') && (
                        <div className="guided-live-preview-wrap">
                          <video
                            ref={attachGuidedPreviewVideo}
                            muted
                            autoPlay
                            playsInline
                            className={`guided-live-preview ${cameraFacing === 'user' ? 'mirrored' : ''}`}
                          />
                          <div className="guided-live-overlay-top">
                            {isRecordingVideo ? (
                              <span className="guided-rec-pill">
                                REC {recordingSeconds}s / 30s
                              </span>
                            ) : (
                              <span className="guided-live-badge">
                                {cameraState === 'starting' ? 'Binubuksan ang camera…' : 'LIVE CAMERA'}
                              </span>
                            )}
                            {!isRecordingVideo && cameraState === 'on' && (
                              <button
                                type="button"
                                className="guided-flip-btn"
                                onClick={() => {
                                  const nextFacing = cameraFacing === 'environment' ? 'user' : 'environment';
                                  setCameraFacing(nextFacing);
                                  setSelectedDeviceId('');
                                  void startCamera('', nextFacing);
                                }}
                              >
                                <RefreshCw size={12} /> Ikot
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Dynamic Capture Controls: PHOTO vs VIDEO */}
                      {isPhotoEvidence ? (
                        !pendingPhotoUrl ? (
                          <div className="video-review-actions">
                            {cameraState === 'on' ? (
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                onClick={handleCaptureGuidedPhoto}
                                disabled={analyzingManual}
                                leftIcon={<Camera size={14} />}
                              >
                                {isAlreadyAttached ? 'Kumuha Ulit' : 'Capture Photo'}
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                onClick={() => void startCamera()}
                                disabled={cameraState === 'starting' || analyzingManual}
                                leftIcon={<Camera size={14} />}
                              >
                                {cameraState === 'starting' ? 'Binubuksan…' : 'Buksan ang Camera'}
                              </Button>
                            )}
                            <label className="upload-inline-photo-btn">
                              <Upload size={13} /> Upload Photo
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  if (!file) return;
                                  void compressImageFileToDataUrl(file).then((url) => {
                                    if (url) setPendingPhotoUrl(url);
                                  }).catch((err) => {
                                    toast(err instanceof Error ? err.message : 'Hindi mabasa ang larawan.', 'error');
                                  });
                                }}
                                hidden
                              />
                            </label>
                          </div>
                        ) : (
                          <>
                            <img
                              src={pendingPhotoUrl}
                              alt={`Preview for ${activeEv.title}`}
                              className="video-review-player"
                            />
                            <div className="video-review-actions">
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                disabled={analyzingManual}
                                onClick={() => attachGuidedPhotoEvidence(activeEv)}
                                leftIcon={<CheckCircle2 size={14} />}
                              >
                                Ilakip ang Photo
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={analyzingManual}
                                onClick={() => setPendingPhotoUrl('')}
                                leftIcon={<RefreshCw size={14} />}
                              >
                                Palitan
                              </Button>
                            </div>
                          </>
                        )
                      ) : !recordedVideoUrl ? (
                        <div className="video-review-actions">
                          {isRecordingVideo ? (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              onClick={stopRecordingVideo}
                              leftIcon={<Square size={14} />}
                            >
                              Stop ({recordingSeconds}s / 30s)
                            </Button>
                          ) : (
                            <>
                              {cameraState === 'on' ? (
                                <Button
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  onClick={startRecordingShortVideo}
                                  disabled={analyzingManual}
                                  leftIcon={<Video size={14} />}
                                >
                                  {isAlreadyAttached ? 'I-record Ulit (15–30s)' : 'Record Video (15–30s)'}
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  onClick={() => void startCamera()}
                                  disabled={cameraState === 'starting' || analyzingManual}
                                  leftIcon={<Video size={14} />}
                                >
                                  {cameraState === 'starting' ? 'Binubuksan…' : 'Buksan ang Camera'}
                                </Button>
                              )}
                              <label className="upload-inline-photo-btn">
                                <Upload size={13} /> Upload Video
                                <input
                                  type="file"
                                  accept="video/*"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file) return;
                                    void handleUploadGuidedVideo(file, activeEv);
                                  }}
                                  hidden
                                />
                              </label>
                            </>
                          )}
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
                              type="button"
                              variant="primary"
                              size="sm"
                              loading={analyzingManual}
                              disabled={analyzingManual}
                              onClick={() => void attachRecordedVideoToEvidence(activeEv)}
                              leftIcon={<CheckCircle2 size={14} />}
                            >
                              Ilakip ang Video ({recordedDurationSec}s)
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={analyzingManual}
                              onClick={() => {
                                URL.revokeObjectURL(recordedVideoUrl);
                                setRecordedVideoUrl('');
                                setRecordedDurationSec(0);
                              }}
                              leftIcon={<RefreshCw size={14} />}
                            >
                              Palitan
                            </Button>
                          </div>
                        </>
                      )}

                      {capturedCount > 0 && !recordedVideoUrl && !pendingPhotoUrl && (
                        <div className="guided-submit-bar">
                          <span>
                            <strong>{capturedCount}</strong>/{reqList.length} ready
                          </span>
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={analyzingManual}
                            disabled={analyzingManual}
                            onClick={() => void submitCollectedEvidence()}
                            leftIcon={<Sparkles size={14} />}
                          >
                            Generate Final Assessment
                          </Button>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            {/* Compact Veterinary Assessment Card */}
            {assessment && (
              <VetAssessmentCard
                assessment={assessment}
                inventoryItems={inventory}
                isSaving={saving}
                isSaved={Boolean(savedRecordId)}
                onSave={() => {
                  if (!selectedAnimal) {
                    setPendingAnimalAction('save');
                  }
                  return handleSaveAssessment(assessment, selectedAnimal);
                }}
                onStartVideoConfirmation={confirmationVideoMode ? undefined : () => {
                  setLiveScanActive(false);
                  if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
                  setRecordedVideoUrl('');
                  setRecordedDurationSec(0);
                  setPendingPhotoUrl('');
                  if (assessment.requiredEvidence && assessment.requiredEvidence.length > 0 && !activeEvidenceId) {
                    setActiveEvidenceId(assessment.requiredEvidence[0].id);
                  }
                  setConfirmationVideoMode(true);
                }}
                onCreateTreatment={() => {
                  if (selectedAnimal) {
                    setShowResultsModal(false);
                    navigate(`/treatments?action=add&animalId=${encodeURIComponent(selectedAnimal.id)}`);
                  } else {
                    setPendingAnimalAction('treatment');
                    toast('Pumili muna ng alagang hayop para ma-record ang gamutan.', 'info');
                    setShowAnimalSelectModal(true);
                  }
                }}
              />
            )}
          </div>
          </ModalBody>
          <ModalFooter>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={resetScannerSession}
              disabled={analyzingManual || saving}
              leftIcon={<RefreshCw size={14} />}
            >
              Scan Ulit
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowResultsModal(false)}
            >
              Isara
            </Button>
          </ModalFooter>
        </Modal>
      </div>
      </>
      ) : (
      /* ── All Health Records & AI Scan History ── */
      <section
        className="alpas-card"
        style={{
          padding: 'clamp(14px, 2.4vw, 20px)',
          display: 'grid',
          gap: 12,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                width: 34,
                height: 34,
                borderRadius: 12,
                background: 'var(--alpafarm-success-soft, #DCFCE7)',
                color: 'var(--alpafarm-primary-strong, #075B35)',
                boxShadow: 'var(--neu-shadow-xs)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <History size={18} />
            </span>
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--alpafarm-text)' }}>
                Lahat ng Rekord ng Kalusugan ({combinedHealthHistory.length})
              </h2>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
                Lahat ng naitalang AI Health Scans at Health Records ng mga alaga.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'inline-flex', gap: 4, background: 'var(--alpafarm-surface-soft)', padding: 3, borderRadius: 10 }}>
              <button
                type="button"
                onClick={() => setHistoryFilter('all')}
                className={historyFilter === 'all' ? 'alpas-btn alpas-btn-primary' : 'alpas-btn alpas-btn-secondary'}
                style={{ padding: '5px 10px', fontSize: 12, borderRadius: 8 }}
              >
                Lahat
              </button>
              {selectedAnimal && (
                <button
                  type="button"
                  onClick={() => setHistoryFilter('selected')}
                  className={historyFilter === 'selected' ? 'alpas-btn alpas-btn-primary' : 'alpas-btn alpas-btn-secondary'}
                  style={{ padding: '5px 10px', fontSize: 12, borderRadius: 8 }}
                >
                  {selectedAnimal.name}
                </button>
              )}
            </div>

            <div style={{ position: 'relative', minWidth: 200, flex: '1 1 200px' }}>
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--alpafarm-text-secondary)',
                  pointerEvents: 'none',
                }}
              />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Maghanap ng alaga o resulta..."
                style={{
                  width: '100%',
                  padding: '6px 10px 6px 30px',
                  borderRadius: 10,
                  border: '1px solid var(--alpafarm-border)',
                  background: 'var(--alpafarm-surface-raised)',
                  color: 'var(--alpafarm-text)',
                  fontSize: 12.5,
                  outline: 'none',
                }}
              />
            </div>
          </div>
        </div>

        {combinedHealthHistory.length === 0 ? (
          <div
            style={{
              padding: '20px 14px',
              textAlign: 'center',
              borderRadius: 12,
              background: 'var(--alpafarm-surface-soft)',
              color: 'var(--alpafarm-text-secondary)',
              fontSize: 13,
            }}
          >
            Wala pang naitalang health scan o health record.
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            {combinedHealthHistory.slice(0, 30).map((item) => {
              const isHigh = item.risk.includes('EMERGENCY') || item.risk.includes('HIGH') || item.risk.includes('CRITICAL');
              const isMod = item.risk.includes('MODERATE') || item.risk.includes('WATCH') || item.risk.includes('LOW');
              const badgeBg = isHigh ? 'rgba(239,68,68,0.14)' : isMod ? 'rgba(234,179,8,0.16)' : 'rgba(34,197,94,0.14)';
              const badgeColor = isHigh ? '#dc2626' : isMod ? '#b45309' : '#15803d';

              return (
                <div
                  key={item.id}
                  onClick={() => item.animalId && navigate(`/animals/${item.animalId}`)}
                  role={item.animalId ? 'button' : undefined}
                  tabIndex={item.animalId ? 0 : undefined}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'var(--alpafarm-surface-raised)',
                    border: '1px solid var(--alpafarm-border)',
                    cursor: item.animalId ? 'pointer' : 'default',
                  }}
                >
                  <div style={{ display: 'grid', gap: 3, flex: '1 1 240px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                      <strong style={{ fontSize: 13.5, color: 'var(--alpafarm-text)' }}>
                        {item.animalName}
                      </strong>
                      <span style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)' }}>
                        {item.species} · #{item.animalTag}
                      </span>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 750,
                          padding: '2px 7px',
                          borderRadius: 9999,
                          background: item.kind === 'ai_scan' ? '#DCFCE7' : 'rgba(59,130,246,0.12)',
                          color: item.kind === 'ai_scan' ? '#075B35' : '#1d4ed8',
                        }}
                      >
                        {item.kind === 'ai_scan' ? 'AI Scan' : 'Health Record'}
                      </span>
                    </div>
                    <p style={{ margin: 0, fontSize: 12.5, color: 'var(--alpafarm-text-secondary)', lineHeight: 1.4 }}>
                      {item.summary}
                    </p>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      width: '100%',
                      paddingTop: 6,
                      borderTop: '1px solid var(--alpafarm-border)',
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 800,
                        padding: '3px 9px',
                        borderRadius: 9999,
                        background: badgeBg,
                        color: badgeColor,
                      }}
                    >
                      {item.risk}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--alpafarm-text-secondary)' }}>
                      {item.dateStr}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {/* ── Animal Selection Modal (Enforces Correct Species Profile Match) ── */}
      <Modal
        open={showAnimalSelectModal}
        onClose={() => {
          setPendingAnimalAction(null);
          setShowAnimalSelectModal(false);
        }}
        size="md"
      >
        <ModalHeader
          title="Pumili ng Tamang Profile ng Hayop"
          subtitle={
            assessment && (assessment.species === 'goat' || assessment.species === 'sheep')
              ? `Nakumpirmang Uri: ${assessment.species === 'sheep' ? 'Tupa (Sheep)' : 'Kambing (Goat)'}`
              : 'Ituro kung aling hayop ang sinusuri'
          }
          onClose={() => {
            setPendingAnimalAction(null);
            setShowAnimalSelectModal(false);
          }}
        />
        <ModalBody>
          <p className="modal-description" style={{ marginBottom: 12 }}>
            {pendingAnimalAction === 'treatment'
              ? 'Pumili ng alagang hayop para ma-record ang gamutan nito.'
              : assessment && (assessment.species === 'goat' || assessment.species === 'sheep')
                ? `Ituro kung sino ang ${assessment.species === 'sheep' ? 'Tupa' : 'Kambing'} na ito upang maitala at matandaan ng AI.`
                : 'Ituro kung sino sa iyong mga alagang kambing o tupa ang nasa larawan para matandaan ng AI sa susunod na scan.'}
          </p>

          {(() => {
            const candidateAnimals = farmAnimals.length > 0 ? farmAnimals : animals.filter(isAnimalActive);
            if (candidateAnimals.length === 0) {
              return (
                <div className="scanner-empty-box" style={{ textAlign: 'center', padding: '18px 12px' }}>
                  <p style={{ margin: '0 0 10px', fontSize: 13 }}>
                    Wala pang aktibong profile ng hayop sa iyong sakahan.
                  </p>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setPendingAnimalAction(null);
                      setShowAnimalSelectModal(false);
                      setShowResultsModal(false);
                      navigate('/animals');
                    }}
                  >
                    Magdagdag ng Hayop
                  </Button>
                </div>
              );
            }

            return (
              <div className="animal-modal-list">
                {candidateAnimals.map((a) => {
                  const aSp = String(a.species || '').toLowerCase();
                  const mismatch =
                    assessment &&
                    (assessment.species === 'goat' || assessment.species === 'sheep') &&
                    !(assessment.species === 'sheep' ? aSp.includes('sheep') : aSp.includes('goat'));
                  const candidateMatch = identityMatch.candidates.find((c) => c.animalId === a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      disabled={Boolean(mismatch)}
                      className={`animal-modal-item ${selectedAnimalId === a.id ? 'selected' : ''} ${mismatch ? 'mismatched-species' : ''}`}
                      onClick={() => {
                        const nextAction = pendingAnimalAction;
                        setPendingAnimalAction(null);
                        setSelectedAnimalId(a.id);
                        selectedAnimalIdRef.current = a.id;
                        selectedAnimalRef.current = a;
                        setIdentityMatch((prev) => ({
                          ...prev,
                          status: 'identified',
                          animalId: a.id,
                          confidence: 1,
                          method: 'manual_confirm',
                          reason: 'Pinatunayan ng magsasaka at idinagdag sa AI recognition gallery.',
                        }));
                        setShowAnimalSelectModal(false);
                        const capturedImg = initialCapturedPhotoRef.current || assessment?.initialCapturedPhoto || assessment?.imageUrl;
                        if (capturedImg && session?.access_token) {
                          void enrollAnimalForRecognition(a.id, session.access_token, {
                            imageDataUrl: capturedImg,
                            source: 'confirmed_scan',
                          }).catch(() => {});
                        }
                        if (assessment) {
                          const updatedAssessment = {
                            ...assessment,
                            animalId: a.id,
                            animalName: a.name,
                          };
                          setAssessment(updatedAssessment);
                          if (nextAction === 'treatment') {
                            setShowResultsModal(false);
                            navigate(`/treatments?action=add&animalId=${encodeURIComponent(a.id)}`);
                            return;
                          }
                          if (nextAction === 'save') {
                            void handleSaveAssessment(updatedAssessment, a);
                            return;
                          }
                        } else if (nextAction === 'treatment') {
                          setShowResultsModal(false);
                          navigate(`/treatments?action=add&animalId=${encodeURIComponent(a.id)}`);
                          return;
                        }
                        toast(`Nakilala bilang si ${a.name} — itinalaga at sinanay sa AI gallery.`, 'success');
                      }}
                    >
                      <div className="animal-modal-item-row">
                        {a.photo_url ? (
                          <img src={a.photo_url} alt={a.name} className="animal-modal-thumb" />
                        ) : (
                          <span className="animal-modal-thumb-fallback" aria-hidden="true">
                            {a.species === 'Sheep' ? 'T' : 'K'}
                          </span>
                        )}
                        <div className="animal-modal-item-text">
                          <div className="item-title">
                            {a.name}
                            {candidateMatch && candidateMatch.score > 0.25 && (
                              <span className="animal-modal-score-pill">
                                {Math.round(candidateMatch.score * 100)}% tugma
                              </span>
                            )}
                          </div>
                          <div className="item-subtitle">
                            {animalLabel(a)}{mismatch ? ` · Hindi tugma sa ${assessment?.species === 'sheep' ? 'Tupa' : 'Kambing'}` : ''}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </ModalBody>
        <ModalFooter>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setPendingAnimalAction(null);
              setShowAnimalSelectModal(false);
            }}
          >
            Kanselahin
          </Button>
        </ModalFooter>
      </Modal>

      {/* Hidden canvas used for processing and quality assessment */}
      <canvas ref={canvasRef} hidden />
    </main>
  );
}
