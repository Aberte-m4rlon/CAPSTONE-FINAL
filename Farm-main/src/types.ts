export type Species = 'Goat' | 'Sheep';
export type Sex = 'Male' | 'Female';
export type BreedingStatus = 'Open' | 'Pregnant' | 'Nursing' | 'Ready' | 'Not Ready' | 'Monitor';
export type VaccinationStatus = 'Up to Date' | 'Due Soon' | 'Overdue' | 'None';
export type InventoryTransactionType =
  | 'STOCK_IN'
  | 'CONSUMPTION'
  | 'REMOVAL'
  | 'ADJUSTMENT_IN'
  | 'ADJUSTMENT_OUT'
  | 'RETURN';

export interface InventoryTransaction {
  id: string;
  user_id: string;
  inventory_item_id: string;
  type: InventoryTransactionType;
  quantity: number;
  unit: string;
  reason: string | null;
  reference_type: string | null;
  reference_id: string | null;
  notes: string | null;
  previous_stock: number;
  new_stock: number;
  cost_per_unit: number | null;
  created_at: string;
}
export type NotificationType =
  | 'Health'
  | 'Vaccination'
  | 'Breeding'
  | 'Weight'
  | 'Inventory'
  | 'Expiry'
  | 'System'
  | 'Sales'
  | 'Medication'
  | 'Camera Counting'
  | 'Livestock Monitoring'
  | 'Security'
  | 'health'
  | 'breeding'
  | 'inventory'
  | 'vaccine'
  | 'expiry'
  | 'system'
  | 'weight';

export type Priority = 'Critical' | 'Warning' | 'Normal' | 'Success';
export type NotificationPriority = Priority | 'critical' | 'high' | 'medium' | 'low';

export interface Animal {
  id: string;
  user_id: string;
  public_qr_token?: string;
  public_profile_enabled?: boolean;
  public_show_birth_date?: boolean;
  tag_id: string;
  eartag_number?: number | null;
  camera_last_eartag_at?: string | null;
  name: string;
  species: Species;
  breed: string | null;
  sex: Sex;
  date_of_birth: string | null;
  color_markings: string | null;
  photo_url: string | null;
  weight_kg: number | null;
  breeding_status: BreedingStatus;
  last_mating_date: string | null;
  expected_kidding_date: string | null;
  last_vaccine_date: string | null;
  next_vaccine_date: string | null;
  vaccination_status: VaccinationStatus;
  archived: boolean;
  status?: 'Active' | 'Sold' | 'Deceased' | 'Transferred' | string;
  is_sold?: boolean;
  camera_last_seen_at?: string | null;
  camera_last_qr_at?: string | null;
  notes: string | null;
  mother_animal_id?: string | null;
  father_animal_id?: string | null;
  birth_event_id?: string | null;
  created_at: string;
  updated_at: string;
}

export type MortalityCause = 'disease' | 'accident' | 'birthing_complication' | 'unknown' | 'other';

export interface MortalityRecord {
  id: string;
  user_id: string;
  animal_id: string;
  date_of_death: string;
  estimated_time: string | null;
  cause_of_death: MortalityCause;
  cause_details: string | null;
  symptoms_before_death: string | null;
  previous_health_status: string | null;
  previous_treatment: string | null;
  notes: string | null;
  previous_animal_status: string;
  recorded_by: string | null;
  recorded_by_name: string;
  recorded_at: string;
  corrected_at: string | null;
  corrected_by: string | null;
  correction_reason: string | null;
}

export interface HealthRecord {
  id: string;
  user_id: string;
  animal_id: string;
  record_date: string;
  reasons: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface WeightRecord {
  id: string;
  user_id: string;
  animal_id: string;
  record_date: string;
  weight_kg: number;
  previous_weight_kg: number | null;
  weight_change_kg: number | null;
  daily_gain_kg: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface BreedingRecord {
  id: string;
  user_id: string;
  animal_id: string;
  partner_id: string | null;
  mating_date: string;
  expected_kidding_date: string | null;
  actual_kidding_date: string | null;
  offspring_count: number | null;
  status: 'Planned' | 'Pregnant' | 'Kidded' | 'Failed' | 'Monitor';
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface BreedingBirthEvent {
  id: string;
  user_id: string;
  breeding_id: string;
  mother_id: string;
  father_id: string | null;
  outcome: 'successful' | 'failed';
  result_label: string | null;
  event_date: string;
  actual_birth_date: string | null;
  birth_time: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface BreedingDueAlert {
  id: string;
  user_id: string;
  breeding_id: string;
  animal_id: string;
  expected_due_date: string;
  active: boolean;
  acknowledged_at: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Vaccination {
  id: string;
  user_id: string;
  animal_id: string;
  vaccine_name: string;
  date_given: string;
  next_due_date: string | null;
  veterinarian: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type InventoryCategory =
  | 'Feed'
  | 'Medicine'
  | 'Vaccine'
  | 'Vaccines'
  | 'Dewormer'
  | 'Supplement'
  | 'Supplements'
  | 'Vitamins'
  | 'Supplies'
  | 'Equipment'
  | 'Tools'
  | 'Other';

export type TreatmentStatus =
  | 'Kailangan ng Gamot'
  | 'Kasalukuyang Ginagamot'
  | 'Tapos na ang Gamot'
  | 'Hindi pa Nabibigyan'
  | 'Bantayan';

export type TreatmentUsageType =
  | 'Medication'
  | 'Deworming'
  | 'Supplement'
  | 'Treatment';

export interface InventoryItem {
  id: string;
  user_id: string;
  name: string;
  category: InventoryCategory;
  quantity: number;
  unit: string;
  minimum_stock: number;
  purchase_date: string | null;
  expiry_date: string | null;
  supplier: string | null;
  cost: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface InventoryUsageRecord {
  id: string;
  user_id: string;
  inventory_id: string;
  animal_id?: string | null;
  quantity_used: number;
  unit: string;
  usage_date: string;
  reason?: string | null;
  treatment_status?: TreatmentStatus | string | null;
  dosage?: string | null;
  frequency?: string | null;
  next_due_date?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface Notification {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  description: string | null;
  message?: string | null;
  priority: NotificationPriority;
  severity?: 'critical' | 'warning' | 'normal' | 'info';
  link: string | null;
  action_url?: string | null;
  animal_id?: string | null;
  related_type?: 'animal' | 'health' | 'inventory' | 'breeding' | 'vaccination' | 'sale' | 'system' | null;
  related_id?: string | null;
  event_key?: string | null;
  read: boolean;
  is_read?: boolean;
  created_at: string;
  updated_at?: string;
  read_at?: string | null;
  deliveries?: NotificationDelivery[];
}

export type DeliveryChannel = 'in_app' | 'sms' | 'email';
export type DeliveryStatus = 'pending' | 'retrying' | 'sent' | 'delivered' | 'failed' | 'skipped';

export interface NotificationDelivery {
  id: string;
  user_id?: string;
  notification_id?: string | null;
  channel: DeliveryChannel;
  recipient?: string | null;
  subject?: string | null;
  category?: string | null;
  severity?: 'info' | 'normal' | 'warning' | 'critical' | string;
  provider?: string | null;
  status: DeliveryStatus;
  provider_message_id?: string | null;
  error_message?: string | null;
  attempt_count: number;
  sent_at?: string | null;
  delivered_at?: string | null;
  next_retry_at?: string | null;
  link?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface EmailProviderStatusInfo {
  configured: boolean;
  provider: 'Resend' | 'SendGrid' | 'Unconfigured';
  fromAddress: string;
  fromName: string;
  domain: string;
  domainVerified: boolean;
  domainStatus: string;
  verifiedAccountEmail?: string;
  activeRecipientEmail?: string;
  customEmailVerified?: boolean;
  pendingNotificationEmail?: string | null;
}

export interface NotificationPreferences {
  id?: string;
  user_id?: string;
  email_enabled: boolean;
  notification_email?: string | null;
  pending_notification_email?: string | null;
  notification_email_verified: boolean;
  notification_email_verified_at?: string | null;
  min_email_severity: 'all' | 'normal' | 'warning' | 'critical';
  email_frequency: 'immediate' | 'hourly_digest' | 'daily_digest';
  health_in_app: boolean;
  health_sms: boolean;
  health_email: boolean;
  monitoring_in_app: boolean;
  monitoring_sms: boolean;
  monitoring_email: boolean;
  inventory_in_app: boolean;
  inventory_sms: boolean;
  inventory_email: boolean;
  breeding_in_app: boolean;
  breeding_sms: boolean;
  breeding_email: boolean;
  vaccination_in_app: boolean;
  vaccination_sms: boolean;
  vaccination_email: boolean;
  medication_in_app: boolean;
  medication_sms: boolean;
  medication_email: boolean;
  sales_in_app: boolean;
  sales_sms: boolean;
  sales_email: boolean;
  security_in_app: boolean;
  security_sms: boolean;
  security_email: boolean;
  system_in_app: boolean;
  system_sms: boolean;
  system_email: boolean;
  critical_bypass: boolean;
  security_critical_policy: 'always_notify' | 'respect_preferences';
  system_critical_policy: 'always_notify' | 'respect_preferences';
}

export interface Recommendation {
  id: string;
  user_id: string;
  category: string;
  title: string;
  description: string | null;
  priority: Priority;
  severity_color: 'red' | 'orange' | 'yellow' | 'green' | 'blue';
  link: string | null;
  dismissed: boolean;
  created_at: string;
}

export interface Settings {
  id: string;
  user_id: string;
  farm_name: string;
  target_weight_kg: number;
  gestation_days: number;
  expiry_warning_days: number;
  vaccine_due_days: number;
  breeding_min_age_months: number;
  breeding_min_weight_kg: number;
  created_at: string;
  updated_at: string;
}

export type PaymentStatus = 'Bayad na' | 'May Kulang' | 'Pending';

export interface AnimalSale {
  id: string;
  user_id: string;
  animal_id: string;
  animal_tag_id: string;
  animal_name: string;
  species: Species | string;
  sold_weight: number;
  selling_price: number;
  price_per_kg: number | null;
  buyer_name: string | null;
  buyer_contact: string | null;
  payment_status: PaymentStatus;
  amount_received: number;
  remaining_balance: number;
  sale_date: string;
  notes: string | null;
  sold_by: string | null;
  created_at: string;
  updated_at: string;
}

// ─── Complete Animal Health Management Module Interfaces ──────────────────────

export type CaseSeverity = 'Mild' | 'Moderate' | 'Severe' | 'Critical';
export type CaseStatus = 'Open' | 'Under Treatment' | 'Monitoring' | 'Recovered' | 'Closed';
export type TreatmentRoute = 'Oral' | 'Injectable SC' | 'Injectable IM' | 'Topical' | 'Pour-on' | 'Eye drop';
export type TreatmentRecordStatus = 'Scheduled' | 'Ongoing' | 'Completed' | 'Discontinued';
export type HealthAlertType =
  | 'pending_vet_review'
  | 'treatment_follow_up';

export interface HealthCase {
  id: string;
  user_id: string;
  animal_id: string;
  assessment_id?: string | null;
  case_number: string;
  suspected_condition: string;
  confirmed_diagnosis?: string | null;
  date_reported: string;
  severity: CaseSeverity;
  attending_veterinarian?: string | null;
  clinical_notes?: string | null;
  case_status: CaseStatus;
  follow_up_date?: string | null;
  attachments?: string[];
  created_at: string;
  updated_at: string;
}

export interface TreatmentRecord {
  id: string;
  user_id: string;
  animal_id: string;
  case_id?: string | null;
  inventory_id?: string | null;
  medicine_name: string;
  active_ingredient?: string | null;
  dosage: string;
  unit: string;
  route: TreatmentRoute | string;
  frequency: string;
  start_date: string;
  end_date?: string | null;
  administering_person?: string | null;
  prescribing_veterinarian?: string | null;
  withdrawal_period_days?: number;
  withdrawal_end_date?: string | null;
  treatment_notes?: string | null;
  status: TreatmentRecordStatus;
  created_at: string;
  updated_at: string;
}

export interface HealthAlert {
  id: string;
  user_id: string;
  animal_id: string;
  alert_type: HealthAlertType | string;
  severity: 'critical' | 'warning' | 'normal' | 'info';
  message: string;
  source_id?: string | null;
  is_read: boolean;
  is_resolved: boolean;
  resolved_at?: string | null;
  resolved_by?: string | null;
  created_at: string;
}

// ─── AI Veterinary Health Monitoring Interfaces ──────────────────────────────

export type VetRiskLevel = 'NORMAL' | 'LOW RISK' | 'MODERATE RISK' | 'HIGH RISK' | 'EMERGENCY';

export type VetSymptomCategory =
  | 'eye'
  | 'nose_mouth'
  | 'skin_coat'
  | 'body_posture'
  | 'behavioral';

export type VetAssessmentStatus =
  | 'NORMAL OBSERVATIONS'
  | 'POSSIBLE CONDITION'
  | 'ADDITIONAL PHOTO REQUIRED'
  | 'ADDITIONAL VIDEO REQUIRED'
  | 'MORE EVIDENCE NEEDED'
  | 'ADDITIONAL EVIDENCE NEEDED'
  | 'FINDINGS CONSISTENT WITH'
  | 'NOT SUPPORTED BY CURRENT EVIDENCE'
  | 'URGENT VETERINARY ATTENTION';

export type MovementEvidenceType =
  | 'eye'
  | 'nose'
  | 'mouth'
  | 'skin_body'
  | 'breathing'
  | 'walking'
  | 'behavior';

export interface GuidedEvidenceRequest {
  id: string;
  evidenceType: MovementEvidenceType;
  captureFormat: 'photo' | 'video';
  title: string;
  initialFinding: string;
  aiInstruction: string;
  targetBodyPart: string;
  instructions: string[];
  recommendedDurationSec?: number;
  priority: 'high' | 'medium';
  reasonFromMovement?: string;
}

export interface MovementScreeningResult {
  status: 'normal_monitoring' | 'requires_additional_assessment' | 'urgent_emergency' | 'insufficient_evidence';
  species: 'goat' | 'sheep' | 'unsupported' | 'unknown';
  animalCount: number;
  observations: string[];
  initialAssessment: string;
  reasoning: string;
  domains: {
    walkingAndMovement: string;
    bodyPosture: string;
    activityAndBehavior: string;
    respiratoryBehavior: string;
  };
  noiseFilterSummary: {
    cameraMotionDetected: boolean;
    lightingChangeFiltered: boolean;
    backgroundNoiseSuppressed: boolean;
    occlusionHandled: boolean;
    qualityScore: number;
  };
  requiredEvidence: GuidedEvidenceRequest[];
  metrics: {
    framesAnalyzed: number;
    spanSeconds: number;
    animalMotionEnergy: number;
    gaitAsymmetryScore: number;
    postureInstabilityScore: number;
    inactivityRatio: number;
    respiratoryOscillationScore: number;
  };
  scanTimestamp: string;
  analysisModel: string;
}

export interface VetObservedSymptom {
  id: string;
  category: VetSymptomCategory;
  name: string;
  tagalog: string;
  severity: 'mild' | 'moderate' | 'severe';
  confidence: number;
  evidenceNotes: string;
}

export interface VetPossibleCondition {
  condition: string;
  category: string;
  supportingSigns: string[];
  missingEvidence: string[];
  confidenceLevel: 'possible' | 'likely' | 'unconfirmed';
  status?: VetAssessmentStatus;
  additionalAssessmentRequired?: string[];
}

export interface VetFrameObservation {
  frameIndex: number;
  timestampSec: number;
  timestampLabel: string;
  symptoms: string[];
  confidence: number;
  sharpnessScore: number;
  thumbnailDataUrl?: string;
}

export interface VetAssessment {
  id?: string;
  animalId: string;
  animalName: string;
  species: 'goat' | 'sheep' | 'unsupported' | 'unknown';
  scanDate: string;
  scanMethod: 'live_camera' | 'photo_upload' | 'video_scan';
  evidenceQuality: 'high' | 'moderate' | 'limited' | 'insufficient';
  riskLevel: VetRiskLevel;
  assessmentStatus?: VetAssessmentStatus;
  aiConfidence?: number;
  explanation?: string;
  observedSymptoms: VetObservedSymptom[];
  initialCapturedPhoto?: string | null;
  initialObservations?: string[];
  initialMovementObservations?: string[];
  requiredEvidence?: GuidedEvidenceRequest[];
  isFinalAssessment?: boolean;
  evidenceCollected?: Array<{
    evidenceType: MovementEvidenceType;
    captureFormat?: 'photo' | 'video';
    title: string;
    previewUrl?: string;
    durationSec?: number;
    frameCount?: number;
  }>;
  videoAnalysisFindings?: string[];
  initialObservedSymptoms?: VetObservedSymptom[];
  videoConfirmedFindings?: VetObservedSymptom[];
  isVideoReassessment?: boolean;
  videoDurationSec?: number;
  frameObservations: VetFrameObservation[];
  possibleConditions: VetPossibleCondition[];
  recommendedNextActions: string[];
  vetExaminationRecommended: 'urgent' | 'yes' | 'monitoring_only' | 'no';
  followUpInstructions: string;
  followUpDate?: string | null;
  analysisModel: string;
  imageUrl?: string | null;
  insufficientEvidenceMessage?: string | null;
}

export interface VetTrainingSample {
  id: string;
  user_id: string;
  animal_id?: string | null;
  source_screening_id?: string | null;
  species: 'goat' | 'sheep';
  symptom_category: VetSymptomCategory | 'normal';
  symptom_label: string;
  image_path?: string | null;
  image_url?: string | null;
  frame_timestamp_sec?: number | null;
  annotation_status: 'pending_review' | 'farmer_corrected' | 'vet_confirmed' | 'approved' | 'rejected';
  farmer_feedback?: 'correct' | 'incorrect_symptom' | 'not_a_goat' | 'not_a_sheep' | 'unclear_image' | 'normal_animal' | 'other' | null;
  feedback_notes?: string | null;
  is_vet_confirmed: boolean;
  dataset_version: string;
  quality_score: number;
  created_at: string;
}

export interface VetDatasetVersion {
  id: string;
  version_tag: string;
  description: string;
  sample_count: number;
  train_count: number;
  val_count: number;
  test_count: number;
  class_distribution: Record<string, number>;
  evaluation_metrics: Record<string, number>;
  status: 'draft' | 'ready_for_training' | 'training' | 'evaluated' | 'deployed' | 'archived';
  deployed_at?: string | null;
  created_at: string;
}

export interface VetModelEvaluation {
  id: string;
  model_name: string;
  model_version: string;
  dataset_version: string;
  previous_version?: string | null;
  overall_accuracy: number;
  macro_precision: number;
  macro_recall: number;
  macro_f1: number;
  per_class_metrics: Record<string, { precision: number; recall: number; f1: number; support: number }>;
  class_imbalance_notes?: string | null;
  status: 'candidate' | 'approved' | 'rejected' | 'deployed' | 'rolled_back';
  approved_at?: string | null;
  notes?: string | null;
  created_at: string;
}

