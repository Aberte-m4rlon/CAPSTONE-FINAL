-- Migration: 20261115000001_ai_veterinary_health_monitoring_system.sql
-- Description: Professional AI Veterinary Assistance & Controlled Self-Learning Health System

BEGIN;

-- ── 1. EXTEND CAMERA HEALTH SCREENINGS TABLE ──────────────────────────────────
-- Adds professional veterinary assessment fields, multi-frame video timeline,
-- symptom categories, evidence quality, and review workflow.

ALTER TABLE public.camera_health_screenings
  ADD COLUMN IF NOT EXISTS scan_method text DEFAULT 'live_camera', -- live_camera | photo_upload | video_scan
  ADD COLUMN IF NOT EXISTS symptoms jsonb DEFAULT '[]'::jsonb, -- categorized symptoms array
  ADD COLUMN IF NOT EXISTS frame_observations jsonb DEFAULT '[]'::jsonb, -- multi-frame video timeline detections
  ADD COLUMN IF NOT EXISTS evidence_quality text DEFAULT 'moderate', -- high | moderate | limited | insufficient
  ADD COLUMN IF NOT EXISTS vet_examination_recommended text DEFAULT 'monitoring_only', -- yes | urgent | monitoring_only | no
  ADD COLUMN IF NOT EXISTS possible_conditions jsonb DEFAULT '[]'::jsonb, -- array of { condition, supporting_signs, missing_evidence, confidence_level }
  ADD COLUMN IF NOT EXISTS follow_up_instructions text,
  ADD COLUMN IF NOT EXISTS follow_up_date date,
  ADD COLUMN IF NOT EXISTS vet_review_status text DEFAULT 'not_needed', -- pending | reviewed | not_needed
  ADD COLUMN IF NOT EXISTS vet_notes text,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

-- Update visible_status constraint to support 5 risk levels or standard status values
ALTER TABLE public.camera_health_screenings
  DROP CONSTRAINT IF EXISTS camera_health_screenings_visible_status_check;

ALTER TABLE public.camera_health_screenings
  ADD CONSTRAINT camera_health_screenings_visible_status_check
  CHECK (visible_status IS NULL OR visible_status IN ('healthy', 'watch', 'attention', 'normal', 'low_risk', 'moderate_risk', 'high_risk', 'emergency'));

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_camera_screenings_scan_method
  ON public.camera_health_screenings(scan_method);

CREATE INDEX IF NOT EXISTS idx_camera_screenings_vet_review
  ON public.camera_health_screenings(vet_review_status);

CREATE INDEX IF NOT EXISTS idx_camera_screenings_follow_up
  ON public.camera_health_screenings(follow_up_date);


-- ── 2. VETERINARY TRAINING SAMPLES (SELF-LEARNING REPOSITORY) ────────────────
-- Stores human-reviewed photos and video keyframes with confirmed veterinary annotations
CREATE TABLE IF NOT EXISTS public.vet_training_samples (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  source_screening_id uuid REFERENCES public.camera_health_screenings(id) ON DELETE SET NULL,
  animal_id uuid REFERENCES public.animals(id) ON DELETE CASCADE,
  species text NOT NULL CHECK (species IN ('goat', 'sheep')),
  symptom_category text NOT NULL CHECK (symptom_category IN ('eye', 'nose_mouth', 'skin_coat', 'body_posture', 'behavioral', 'normal')),
  symptom_label text NOT NULL,
  image_path text,
  image_url text,
  frame_timestamp_sec numeric(6,2),
  annotation_status text NOT NULL DEFAULT 'pending_review'
    CHECK (annotation_status IN ('pending_review', 'farmer_corrected', 'vet_confirmed', 'approved', 'rejected')),
  farmer_feedback text CHECK (farmer_feedback IS NULL OR farmer_feedback IN ('correct', 'incorrect_symptom', 'not_a_goat', 'not_a_sheep', 'unclear_image', 'normal_animal', 'other')),
  feedback_notes text,
  is_vet_confirmed boolean NOT NULL DEFAULT false,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  dataset_version text NOT NULL DEFAULT 'v1.0',
  quality_score numeric(4,2) DEFAULT 80.0,
  is_active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.vet_training_samples ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "select_own_vet_samples" ON public.vet_training_samples;
CREATE POLICY "select_own_vet_samples" ON public.vet_training_samples
  FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('system_admin', 'super_admin')
    )
  );

DROP POLICY IF EXISTS "insert_own_vet_samples" ON public.vet_training_samples;
CREATE POLICY "insert_own_vet_samples" ON public.vet_training_samples
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "update_own_vet_samples" ON public.vet_training_samples;
CREATE POLICY "update_own_vet_samples" ON public.vet_training_samples
  FOR UPDATE TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('system_admin', 'super_admin')
    )
  )
  WITH CHECK (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('system_admin', 'super_admin')
    )
  );

DROP POLICY IF EXISTS "delete_own_vet_samples" ON public.vet_training_samples;
CREATE POLICY "delete_own_vet_samples" ON public.vet_training_samples
  FOR DELETE TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('system_admin', 'super_admin')
    )
  );

CREATE INDEX IF NOT EXISTS idx_vet_training_samples_user_id ON public.vet_training_samples(user_id);
CREATE INDEX IF NOT EXISTS idx_vet_training_samples_status ON public.vet_training_samples(annotation_status);
CREATE INDEX IF NOT EXISTS idx_vet_training_samples_species ON public.vet_training_samples(species);
CREATE INDEX IF NOT EXISTS idx_vet_training_samples_category ON public.vet_training_samples(symptom_category);
CREATE INDEX IF NOT EXISTS idx_vet_training_samples_version ON public.vet_training_samples(dataset_version);


-- ── 3. DATASET VERSIONS TABLE ────────────────────────────────────────────────
-- Manages vetted versions of datasets, preventing leakage with train/val/test splits
CREATE TABLE IF NOT EXISTS public.vet_dataset_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_tag text UNIQUE NOT NULL,
  description text,
  sample_count int NOT NULL DEFAULT 0,
  train_count int NOT NULL DEFAULT 0,
  val_count int NOT NULL DEFAULT 0,
  test_count int NOT NULL DEFAULT 0,
  class_distribution jsonb NOT NULL DEFAULT '{}'::jsonb,
  evaluation_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'ready_for_training', 'training', 'evaluated', 'deployed', 'archived')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  deployed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.vet_dataset_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_vet_dataset_versions" ON public.vet_dataset_versions;
CREATE POLICY "read_vet_dataset_versions" ON public.vet_dataset_versions
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "admin_manage_vet_dataset_versions" ON public.vet_dataset_versions;
CREATE POLICY "admin_manage_vet_dataset_versions" ON public.vet_dataset_versions
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('system_admin', 'super_admin')
    )
  );


-- ── 4. MODEL EVALUATIONS AND REGISTRY TABLE ──────────────────────────────────
-- Records candidate model evaluations and supports safe rollback
CREATE TABLE IF NOT EXISTS public.vet_model_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_name text NOT NULL DEFAULT 'alpasfarm-vet-symptom-detector',
  model_version text NOT NULL,
  dataset_version text NOT NULL,
  previous_version text,
  overall_accuracy numeric(5,4) NOT NULL DEFAULT 0.0,
  macro_precision numeric(5,4) NOT NULL DEFAULT 0.0,
  macro_recall numeric(5,4) NOT NULL DEFAULT 0.0,
  macro_f1 numeric(5,4) NOT NULL DEFAULT 0.0,
  per_class_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  confusion_matrix jsonb NOT NULL DEFAULT '[]'::jsonb,
  class_imbalance_notes text,
  status text NOT NULL DEFAULT 'candidate'
    CHECK (status IN ('candidate', 'approved', 'rejected', 'deployed', 'rolled_back')),
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.vet_model_evaluations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_vet_model_evaluations" ON public.vet_model_evaluations;
CREATE POLICY "read_vet_model_evaluations" ON public.vet_model_evaluations
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "admin_manage_vet_model_evaluations" ON public.vet_model_evaluations;
CREATE POLICY "admin_manage_vet_model_evaluations" ON public.vet_model_evaluations
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('system_admin', 'super_admin')
    )
  );

CREATE INDEX IF NOT EXISTS idx_vet_model_evaluations_status ON public.vet_model_evaluations(status);
CREATE INDEX IF NOT EXISTS idx_vet_model_evaluations_version ON public.vet_model_evaluations(model_version);

COMMIT;
