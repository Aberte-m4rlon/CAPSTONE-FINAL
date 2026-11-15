-- ============================================================================
-- ALPASFARM MySQL 8.0+ Database Schema
-- Intelligent Goat & Sheep Farm Management System
-- Translation from PostgreSQL / Supabase to MySQL 8.0+ InnoDB
-- ============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------------------------------------------------------
-- 1. USERS & PROFILES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(36) PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('farm_manager', 'system_admin', 'super_admin') NOT NULL DEFAULT 'farm_manager',
  full_name VARCHAR(255) NULL,
  phone VARCHAR(50) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_users_email (email),
  INDEX idx_users_role (role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS profiles (
  id VARCHAR(36) PRIMARY KEY,
  role VARCHAR(50) NOT NULL DEFAULT 'farm_manager',
  full_name VARCHAR(255) NULL,
  email VARCHAR(255) NULL,
  phone VARCHAR(50) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_profiles_user FOREIGN KEY (id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 2. ANIMALS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS animals (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  tag_id VARCHAR(100) NOT NULL,
  eartag_number VARCHAR(100) NULL,
  name VARCHAR(255) NOT NULL,
  species VARCHAR(50) NOT NULL DEFAULT 'Goat',
  breed VARCHAR(100) NULL,
  sex VARCHAR(50) NOT NULL DEFAULT 'Female',
  date_of_birth DATE NULL,
  color_markings TEXT NULL,
  photo_url TEXT NULL,
  weight_kg DECIMAL(7,2) NULL,
  health_status VARCHAR(50) NOT NULL DEFAULT 'Healthy',
  health_risk_score INT NOT NULL DEFAULT 0,
  current_temperature DECIMAL(5,2) NULL,
  current_heart_rate INT NULL,
  breeding_status VARCHAR(50) NOT NULL DEFAULT 'Open',
  last_mating_date DATE NULL,
  expected_kidding_date DATE NULL,
  last_vaccine_date DATE NULL,
  next_vaccine_date DATE NULL,
  vaccination_status VARCHAR(50) NOT NULL DEFAULT 'None',
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  is_sold BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT NULL,
  camera_last_seen_at DATETIME(3) NULL,
  camera_last_eartag_at DATETIME(3) NULL,
  camera_last_qr_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_animals_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_animals_user_id (user_id),
  INDEX idx_animals_tag_id (tag_id),
  INDEX idx_animals_eartag_number (eartag_number),
  INDEX idx_animals_species (species),
  INDEX idx_animals_health_status (health_status),
  INDEX idx_animals_archived (archived)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 3. HEALTH & CLINICAL RECORDS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS health_records (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  record_date DATE NOT NULL,
  temperature DECIMAL(5,2) NULL,
  heart_rate INT NULL,
  appetite VARCHAR(50) NOT NULL DEFAULT 'Normal',
  activity_level VARCHAR(50) NOT NULL DEFAULT 'Normal',
  cough BOOLEAN NOT NULL DEFAULT FALSE,
  diarrhea BOOLEAN NOT NULL DEFAULT FALSE,
  nasal_discharge BOOLEAN NOT NULL DEFAULT FALSE,
  eye_condition VARCHAR(50) NOT NULL DEFAULT 'Normal',
  body_condition VARCHAR(50) NOT NULL DEFAULT 'Good',
  risk_score INT NOT NULL DEFAULT 0,
  risk_level VARCHAR(50) NOT NULL DEFAULT 'Low',
  reasons TEXT NULL,
  recommendation TEXT NULL,
  scan_image_url TEXT NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_health_records_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_health_records_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  INDEX idx_health_records_user (user_id),
  INDEX idx_health_records_animal (animal_id),
  INDEX idx_health_records_date (record_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS health_assessments (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  assessment_date DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  temperature DECIMAL(5,2) NULL,
  heart_rate INT NULL,
  respiratory_rate INT NULL,
  appetite VARCHAR(50) NOT NULL DEFAULT 'Normal',
  activity_level VARCHAR(50) NOT NULL DEFAULT 'Normal',
  body_condition_score DECIMAL(3,1) DEFAULT 3.0,
  cough BOOLEAN NOT NULL DEFAULT FALSE,
  diarrhea BOOLEAN NOT NULL DEFAULT FALSE,
  nasal_discharge BOOLEAN NOT NULL DEFAULT FALSE,
  eye_condition VARCHAR(50) NOT NULL DEFAULT 'Normal',
  symptoms JSON NULL,
  observation_notes TEXT NULL,
  photo_url TEXT NULL,
  photo_path TEXT NULL,
  ai_risk_category VARCHAR(50) NOT NULL DEFAULT 'Normal',
  ai_risk_score INT DEFAULT 0,
  ai_confidence DECIMAL(5,4) NULL,
  ai_model_version VARCHAR(100) DEFAULT 'health-risk-v1.0.0',
  ai_explanation TEXT NULL,
  ai_input_reference JSON NULL,
  is_rule_fallback BOOLEAN NOT NULL DEFAULT FALSE,
  urgent_attention_flag BOOLEAN NOT NULL DEFAULT FALSE,
  reviewed_by VARCHAR(36) NULL,
  reviewed_at DATETIME(3) NULL,
  recorded_by_name VARCHAR(255) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_health_assessments_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_health_assessments_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS health_cases (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  assessment_id VARCHAR(36) NULL,
  case_number VARCHAR(100) NOT NULL,
  suspected_condition VARCHAR(255) NOT NULL,
  confirmed_diagnosis VARCHAR(255) NULL,
  date_reported DATE NOT NULL,
  severity VARCHAR(50) NOT NULL DEFAULT 'Moderate',
  attending_veterinarian VARCHAR(255) NULL,
  clinical_notes TEXT NULL,
  case_status VARCHAR(50) NOT NULL DEFAULT 'Open',
  follow_up_date DATE NULL,
  attachments JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_health_cases_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_health_cases_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  INDEX idx_health_cases_user (user_id),
  INDEX idx_health_cases_animal (animal_id),
  INDEX idx_health_cases_status (case_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 4. INVENTORY & TREATMENTS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS inventory (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  name VARCHAR(255) NOT NULL,
  category VARCHAR(100) NOT NULL DEFAULT 'Feed',
  quantity DECIMAL(10,2) NOT NULL DEFAULT 0,
  unit VARCHAR(50) NOT NULL DEFAULT 'kg',
  minimum_stock DECIMAL(10,2) NOT NULL DEFAULT 0,
  purchase_date DATE NULL,
  expiry_date DATE NULL,
  supplier VARCHAR(255) NULL,
  cost DECIMAL(10,2) NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_inventory_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_inventory_user (user_id),
  INDEX idx_inventory_expiry (expiry_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS treatment_records (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  case_id VARCHAR(36) NULL,
  inventory_id VARCHAR(36) NULL,
  medicine_name VARCHAR(255) NOT NULL,
  active_ingredient VARCHAR(255) NULL,
  dosage VARCHAR(100) NOT NULL,
  unit VARCHAR(50) NOT NULL DEFAULT 'ml',
  route VARCHAR(100) NOT NULL DEFAULT 'Oral',
  frequency VARCHAR(100) NOT NULL DEFAULT 'Once daily',
  start_date DATE NOT NULL,
  end_date DATE NULL,
  administering_person VARCHAR(255) NULL,
  prescribing_veterinarian VARCHAR(255) NULL,
  withdrawal_period_days INT DEFAULT 0,
  withdrawal_end_date DATE NULL,
  treatment_notes TEXT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'Ongoing',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_treatment_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_treatment_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  CONSTRAINT fk_treatment_inventory FOREIGN KEY (inventory_id) REFERENCES inventory(id) ON DELETE SET NULL,
  INDEX idx_treatment_user (user_id),
  INDEX idx_treatment_animal (animal_id),
  INDEX idx_treatment_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory_transactions (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  inventory_id VARCHAR(36) NOT NULL,
  transaction_type VARCHAR(50) NOT NULL, -- 'in' | 'out' | 'adjust'
  quantity DECIMAL(10,2) NOT NULL,
  unit VARCHAR(50) NOT NULL,
  reason VARCHAR(255) NULL,
  reference_type VARCHAR(100) NULL,
  reference_id VARCHAR(100) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_inv_tx_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_inv_tx_inventory FOREIGN KEY (inventory_id) REFERENCES inventory(id) ON DELETE CASCADE,
  INDEX idx_inv_tx_user (user_id),
  INDEX idx_inv_tx_inventory (inventory_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory_usage (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  inventory_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NULL,
  quantity_used DECIMAL(10,2) NOT NULL,
  unit VARCHAR(50) NOT NULL,
  dosage VARCHAR(100) NULL,
  treatment_status VARCHAR(100) NULL,
  usage_date DATE NOT NULL,
  reason TEXT NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_inv_usage_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_inv_usage_inventory FOREIGN KEY (inventory_id) REFERENCES inventory(id) ON DELETE CASCADE,
  INDEX idx_inv_usage_user (user_id),
  INDEX idx_inv_usage_animal (animal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS deworming_records (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  product_name VARCHAR(255) NOT NULL,
  date_administered DATE NOT NULL,
  next_due_date DATE NULL,
  provider VARCHAR(255) NULL,
  batch_number VARCHAR(100) NULL,
  dosage VARCHAR(100) NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'Completed',
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_deworming_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_deworming_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS health_alerts (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  alert_type VARCHAR(100) NOT NULL,
  severity VARCHAR(50) NOT NULL DEFAULT 'warning',
  message TEXT NOT NULL,
  source_id VARCHAR(100) NULL,
  is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_health_alerts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_health_alerts_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  INDEX idx_health_alerts_user (user_id),
  INDEX idx_health_alerts_animal (animal_id),
  INDEX idx_health_alerts_resolved (is_resolved)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 5. WEIGHT, BREEDING, VACCINATION
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS weight_records (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  record_date DATE NOT NULL,
  weight_kg DECIMAL(7,2) NOT NULL,
  previous_weight_kg DECIMAL(7,2) NULL,
  weight_change_kg DECIMAL(7,2) NULL,
  daily_gain_kg DECIMAL(7,2) NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_weight_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_weight_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  INDEX idx_weight_user (user_id),
  INDEX idx_weight_animal (animal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS breeding_records (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  partner_id VARCHAR(36) NULL,
  mating_date DATE NOT NULL,
  expected_kidding_date DATE NULL,
  actual_kidding_date DATE NULL,
  offspring_count INT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'Pregnant',
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_breeding_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_breeding_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  INDEX idx_breeding_user (user_id),
  INDEX idx_breeding_animal (animal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS breeding_birth_events (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  mother_id VARCHAR(36) NOT NULL,
  father_id VARCHAR(36) NULL,
  breeding_record_id VARCHAR(36) NULL,
  birth_date DATE NOT NULL,
  offspring_count INT NOT NULL DEFAULT 1,
  living_count INT NOT NULL DEFAULT 1,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_birth_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_birth_mother FOREIGN KEY (mother_id) REFERENCES animals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS breeding_due_alerts (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  breeding_record_id VARCHAR(36) NOT NULL,
  due_date DATE NOT NULL,
  alert_status VARCHAR(50) NOT NULL DEFAULT 'pending',
  days_remaining INT NOT NULL DEFAULT 0,
  acknowledged_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_bda_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_bda_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vaccinations (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  vaccine_name VARCHAR(255) NOT NULL,
  date_given DATE NOT NULL,
  next_due_date DATE NULL,
  veterinarian VARCHAR(255) NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_vacc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_vacc_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  INDEX idx_vacc_user (user_id),
  INDEX idx_vacc_animal (animal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS feed_records (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  record_date DATE NOT NULL,
  feed_type VARCHAR(100) NOT NULL,
  quantity_kg DECIMAL(7,2) NOT NULL DEFAULT 0,
  cost DECIMAL(10,2) NOT NULL DEFAULT 0,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_feed_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_feed_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS milk_records (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  record_date DATE NOT NULL,
  yield_litres DECIMAL(6,2) NOT NULL DEFAULT 0,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_milk_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_milk_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 6. CAMERA HEALTH SCREENINGS & VET AI MODULE
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS camera_health_screenings (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  image_path TEXT NULL,
  image_url TEXT NULL,
  prediction VARCHAR(100) NOT NULL DEFAULT 'low_confidence',
  confidence DECIMAL(5,4) NOT NULL DEFAULT 0,
  model_version VARCHAR(100) NOT NULL DEFAULT 'goat-health-v1',
  quality_score INT NOT NULL DEFAULT 0,
  quality_issues JSON NULL,
  visible_status VARCHAR(50) NULL,
  observed_concern TEXT NULL,
  affected_area VARCHAR(100) NULL,
  recommendation TEXT NULL,
  scan_method VARCHAR(50) DEFAULT 'live_camera',
  symptoms JSON NULL,
  frame_observations JSON NULL,
  evidence_quality VARCHAR(50) DEFAULT 'moderate',
  vet_examination_recommended VARCHAR(50) DEFAULT 'monitoring_only',
  possible_conditions JSON NULL,
  follow_up_instructions TEXT NULL,
  follow_up_date DATE NULL,
  vet_review_status VARCHAR(50) DEFAULT 'not_needed',
  vet_notes TEXT NULL,
  reviewed_by VARCHAR(36) NULL,
  reviewed_at DATETIME(3) NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_chs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_chs_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  INDEX idx_chs_user (user_id),
  INDEX idx_chs_animal (animal_id),
  INDEX idx_chs_scan_method (scan_method),
  INDEX idx_chs_vet_review (vet_review_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vet_training_samples (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  source_screening_id VARCHAR(36) NULL,
  animal_id VARCHAR(36) NOT NULL,
  species VARCHAR(50) NOT NULL,
  symptom_category VARCHAR(50) NOT NULL,
  symptom_label VARCHAR(255) NOT NULL,
  image_path TEXT NULL,
  image_url TEXT NULL,
  frame_timestamp_sec DECIMAL(6,2) NULL,
  annotation_status VARCHAR(50) NOT NULL DEFAULT 'pending_review',
  farmer_feedback VARCHAR(50) NULL,
  feedback_notes TEXT NULL,
  is_vet_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  reviewed_by VARCHAR(36) NULL,
  reviewed_at DATETIME(3) NULL,
  dataset_version VARCHAR(50) NOT NULL DEFAULT 'v1.0',
  quality_score DECIMAL(4,2) DEFAULT 80.0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  metadata JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_vts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_vts_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  INDEX idx_vts_status (annotation_status),
  INDEX idx_vts_species (species),
  INDEX idx_vts_category (symptom_category),
  INDEX idx_vts_version (dataset_version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vet_dataset_versions (
  id VARCHAR(36) PRIMARY KEY,
  version_tag VARCHAR(100) NOT NULL UNIQUE,
  description TEXT NULL,
  sample_count INT NOT NULL DEFAULT 0,
  train_count INT NOT NULL DEFAULT 0,
  val_count INT NOT NULL DEFAULT 0,
  test_count INT NOT NULL DEFAULT 0,
  class_distribution JSON NULL,
  evaluation_metrics JSON NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'draft',
  created_by VARCHAR(36) NULL,
  deployed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_vdv_version (version_tag),
  INDEX idx_vdv_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vet_model_evaluations (
  id VARCHAR(36) PRIMARY KEY,
  model_name VARCHAR(255) NOT NULL,
  model_version VARCHAR(100) NOT NULL,
  dataset_version_id VARCHAR(36) NULL,
  precision_score DECIMAL(5,4) NOT NULL DEFAULT 0,
  recall_score DECIMAL(5,4) NOT NULL DEFAULT 0,
  f1_score DECIMAL(5,4) NOT NULL DEFAULT 0,
  per_class_metrics JSON NULL,
  class_imbalance_detected BOOLEAN NOT NULL DEFAULT FALSE,
  is_active_production BOOLEAN NOT NULL DEFAULT FALSE,
  promoted_by VARCHAR(36) NULL,
  promoted_at DATETIME(3) NULL,
  rollback_target_version VARCHAR(100) NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 7. SALES & MORTALITY
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS animal_sales (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  sale_date DATE NOT NULL,
  sold_weight DECIMAL(7,2) NOT NULL,
  price_per_kg DECIMAL(10,2) NULL,
  selling_price DECIMAL(10,2) NOT NULL,
  amount_received DECIMAL(10,2) NOT NULL DEFAULT 0,
  remaining_balance DECIMAL(10,2) NOT NULL DEFAULT 0,
  payment_status VARCHAR(50) NOT NULL DEFAULT 'Pending',
  buyer_name VARCHAR(255) NULL,
  buyer_contact VARCHAR(100) NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_sales_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_sales_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  INDEX idx_sales_user (user_id),
  INDEX idx_sales_animal (animal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mortality_records (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  date_of_death DATE NOT NULL,
  cause_of_death VARCHAR(255) NOT NULL,
  suspected_cause VARCHAR(255) NULL,
  symptoms_observed TEXT NULL,
  disposal_method VARCHAR(100) NULL,
  veterinarian VARCHAR(255) NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_mortality_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_mortality_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE,
  INDEX idx_mortality_user (user_id),
  INDEX idx_mortality_animal (animal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 8. NOTIFICATIONS, RECOMMENDATIONS & SETTINGS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  type VARCHAR(50) NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  priority VARCHAR(50) NOT NULL DEFAULT 'Normal',
  link VARCHAR(255) NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_notif_user (user_id),
  INDEX idx_notif_read (is_read)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id VARCHAR(36) PRIMARY KEY,
  notification_id VARCHAR(36) NOT NULL,
  channel VARCHAR(50) NOT NULL, -- 'email' | 'sms' | 'push'
  status VARCHAR(50) NOT NULL, -- 'sent' | 'delivered' | 'failed'
  error_message TEXT NULL,
  delivered_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notification_preferences (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL UNIQUE,
  email_notifications BOOLEAN NOT NULL DEFAULT TRUE,
  sms_notifications BOOLEAN NOT NULL DEFAULT FALSE,
  health_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  breeding_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  inventory_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_np_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS recommendations (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  category VARCHAR(100) NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  priority VARCHAR(50) NOT NULL,
  severity_color VARCHAR(50) NULL,
  link VARCHAR(255) NULL,
  dismissed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_recs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_recs_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS settings (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL UNIQUE,
  farm_name VARCHAR(255) NOT NULL DEFAULT 'AlpasFarm',
  target_weight_kg DECIMAL(7,2) DEFAULT 35.00,
  gestation_days INT DEFAULT 150,
  temp_critical DECIMAL(5,2) DEFAULT 40.00,
  heart_rate_high INT DEFAULT 90,
  expiry_warning_days INT DEFAULT 15,
  vaccine_due_days INT DEFAULT 30,
  breeding_min_age_months INT DEFAULT 8,
  breeding_min_weight_kg DECIMAL(7,2) DEFAULT 25.00,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_settings_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 9. SMART GATE & CAMERA MONITORING
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gate_devices (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  name VARCHAR(255) NOT NULL,
  location VARCHAR(255) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_gate_devices_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_gate_device_user_name (user_id, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gate_sessions (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  gate_id VARCHAR(36) NOT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'monitoring', -- 'monitoring' | 'reconciled' | 'cancelled'
  expected_animal_ids JSON NULL,
  expected_count INT NOT NULL DEFAULT 0,
  entered_count INT NOT NULL DEFAULT 0,
  exited_count INT NOT NULL DEFAULT 0,
  missing_count INT NOT NULL DEFAULT 0,
  reconciliation_window_minutes INT NOT NULL DEFAULT 60,
  started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ended_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_gate_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_gate_sessions_gate FOREIGN KEY (gate_id) REFERENCES gate_devices(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gate_events (
  id VARCHAR(36) PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL,
  user_id VARCHAR(36) NOT NULL,
  gate_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  direction VARCHAR(50) NOT NULL, -- 'entry' | 'exit'
  species_detected VARCHAR(50) NOT NULL,
  qr_verified BOOLEAN NOT NULL DEFAULT TRUE,
  eartag_verified BOOLEAN NOT NULL DEFAULT FALSE,
  eartag_number VARCHAR(100) NULL,
  movement_observation TEXT NULL,
  confidence DECIMAL(5,4) NOT NULL DEFAULT 0.95,
  tracking_id VARCHAR(100) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_gate_events_session FOREIGN KEY (session_id) REFERENCES gate_sessions(id),
  CONSTRAINT fk_gate_events_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_gate_events_gate FOREIGN KEY (gate_id) REFERENCES gate_devices(id),
  CONSTRAINT fk_gate_events_animal FOREIGN KEY (animal_id) REFERENCES animals(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gate_qr_verifications (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  session_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3) NOT NULL,
  used_at DATETIME(3) NULL,
  CONSTRAINT fk_gqv_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_gqv_session FOREIGN KEY (session_id) REFERENCES gate_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_gqv_animal FOREIGN KEY (animal_id) REFERENCES animals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gate_alerts (
  id VARCHAR(36) PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL,
  user_id VARCHAR(36) NOT NULL,
  gate_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NULL,
  alert_type VARCHAR(100) NOT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'open',
  message TEXT NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_ga_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gate_camera_crossings (
  id VARCHAR(36) PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NULL,
  direction VARCHAR(50) NOT NULL,
  species_detected VARCHAR(50) NOT NULL,
  qr_verified BOOLEAN NOT NULL DEFAULT FALSE,
  eartag_verified BOOLEAN NOT NULL DEFAULT FALSE,
  movement_observation TEXT NULL,
  confidence DECIMAL(5,4) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_gcc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gate_detection_sightings (
  id VARCHAR(36) PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NULL,
  tracking_id VARCHAR(100) NULL,
  species_detected VARCHAR(50) NOT NULL,
  confidence DECIMAL(5,4) NOT NULL DEFAULT 0,
  eartag_number VARCHAR(100) NULL,
  qr_code VARCHAR(255) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_gds_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gate_live_tracks (
  id VARCHAR(36) PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL,
  tracking_id VARCHAR(100) NOT NULL,
  species_detected VARCHAR(50) NOT NULL,
  confidence DECIMAL(5,4) NOT NULL,
  bbox JSON NULL,
  last_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS camera_gate_settings (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL UNIQUE,
  device_name VARCHAR(255) NOT NULL DEFAULT 'Default Camera',
  detection_confidence DECIMAL(5,4) NOT NULL DEFAULT 0.60,
  crossing_line_position DECIMAL(5,4) NOT NULL DEFAULT 0.50,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS camera_gate_events (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NULL,
  event_type VARCHAR(100) NOT NULL,
  direction VARCHAR(50) NULL,
  details JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 10. COUNTING SESSIONS & RECORDINGS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS counting_sessions (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'active',
  expected_count INT NOT NULL DEFAULT 0,
  actual_count INT NOT NULL DEFAULT 0,
  net_occupancy INT NOT NULL DEFAULT 0,
  goat_count INT NOT NULL DEFAULT 0,
  sheep_count INT NOT NULL DEFAULT 0,
  started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ended_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS counting_session_events (
  id VARCHAR(36) PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL,
  user_id VARCHAR(36) NOT NULL,
  animal_id VARCHAR(36) NULL,
  direction VARCHAR(50) NOT NULL,
  species VARCHAR(50) NOT NULL,
  confidence DECIMAL(5,4) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS counting_session_recordings (
  id VARCHAR(36) PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL,
  file_path TEXT NOT NULL,
  duration_seconds DECIMAL(8,2) NOT NULL DEFAULT 0,
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS counting_session_recording_segments (
  id VARCHAR(36) PRIMARY KEY,
  recording_id VARCHAR(36) NOT NULL,
  start_time_seconds DECIMAL(8,2) NOT NULL,
  end_time_seconds DECIMAL(8,2) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS counting_session_recording_gaps (
  id VARCHAR(36) PRIMARY KEY,
  recording_id VARCHAR(36) NOT NULL,
  gap_start_seconds DECIMAL(8,2) NOT NULL,
  gap_end_seconds DECIMAL(8,2) NOT NULL,
  reason VARCHAR(255) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS counting_session_camera_outages (
  id VARCHAR(36) PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL,
  outage_start DATETIME(3) NOT NULL,
  outage_end DATETIME(3) NULL,
  reason VARCHAR(255) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 11. AUDIT & ACTIVITY LOGS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS activity_logs (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  action VARCHAR(255) NOT NULL,
  entity_type VARCHAR(100) NOT NULL,
  entity_id VARCHAR(100) NULL,
  details JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_activity_user (user_id),
  INDEX idx_activity_date (created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
