-- ============================================================================
-- ALPASFARM MySQL Initial Seed Data
-- ============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- 1. Default Super Administrator User (Password: Password123!)
-- PBKDF2/sha256 hash or standard bcrypt
INSERT INTO users (id, email, password_hash, role, full_name, phone, is_active, created_at, updated_at)
VALUES (
  '11111111-1111-1111-1111-111111111111',
  'marlonaberte00@gmail.com',
  -- Scrypt hash for "Password123!"
  'b817895cf7d7ace38210d7d781c416d5:1c38dac1012ca0a455869b9d9ba9a94defa6af6f87ad2f68dbe9c884b13f3bb585942f9edcd02e8f4facf25b79d9d64396a4268efcf254e1949d73e213dcd5d3',
  'super_admin',
  'Marlon Aberte',
  '+639171234567',
  TRUE,
  NOW(3),
  NOW(3)
) ON DUPLICATE KEY UPDATE full_name = VALUES(full_name);

INSERT INTO profiles (id, role, full_name, email, phone, is_active, created_at, updated_at)
VALUES (
  '11111111-1111-1111-1111-111111111111',
  'super_admin',
  'Marlon Aberte',
  'marlonaberte00@gmail.com',
  '+639171234567',
  TRUE,
  NOW(3),
  NOW(3)
) ON DUPLICATE KEY UPDATE full_name = VALUES(full_name);

-- 2. Default Farm Settings
INSERT INTO settings (id, user_id, farm_name, target_weight_kg, gestation_days, temp_critical, heart_rate_high, expiry_warning_days, vaccine_due_days, breeding_min_age_months, breeding_min_weight_kg, created_at, updated_at)
VALUES (
  '22222222-2222-2222-2222-222222222222',
  '11111111-1111-1111-1111-111111111111',
  'AlpasFarm Integrated Livestock',
  35.00,
  150,
  40.00,
  90,
  15,
  30,
  8,
  25.00,
  NOW(3),
  NOW(3)
) ON DUPLICATE KEY UPDATE farm_name = VALUES(farm_name);

-- 3. Initial Sample Animals (Goat and Sheep)
INSERT INTO animals (
  id, user_id, tag_id, eartag_number, name, species, breed, sex, date_of_birth,
  weight_kg, health_status, health_risk_score, breeding_status, vaccination_status, notes, created_at, updated_at
) VALUES 
(
  'aaaa1111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-111111111111',
  'GT-001',
  '1001',
  'Bella',
  'Goat',
  'Anglo-Nubian',
  'Female',
  '2024-03-15',
  32.50,
  'Healthy',
  10,
  'Open',
  'Up to Date',
  'Malusog na inahin, magandang lahi.',
  NOW(3),
  NOW(3)
),
(
  'bbbb2222-2222-2222-2222-222222222222',
  '11111111-1111-1111-1111-111111111111',
  'GT-002',
  '1002',
  'Thunder',
  'Goat',
  'Boer',
  'Male',
  '2023-11-20',
  58.00,
  'Healthy',
  5,
  'Ready',
  'Up to Date',
  'Barako, aktibo at malakas.',
  NOW(3),
  NOW(3)
),
(
  'cccc3333-3333-3333-3333-333333333333',
  '11111111-1111-1111-1111-111111111111',
  'SH-001',
  '2001',
  'Luna',
  'Sheep',
  'Philippine Sheep',
  'Female',
  '2024-05-10',
  28.00,
  'Healthy',
  15,
  'Open',
  'Up to Date',
  'Maamong tupa, makapal ang balahibo.',
  NOW(3),
  NOW(3)
)
ON DUPLICATE KEY UPDATE name = VALUES(name);

-- 4. Initial Inventory Items
INSERT INTO inventory (id, user_id, name, category, quantity, unit, minimum_stock, purchase_date, cost, notes, created_at, updated_at)
VALUES 
(
  'inv11111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-111111111111',
  'Ivermectin 1%',
  'Medicine',
  250.00,
  'ml',
  50.00,
  CURDATE(),
  1250.00,
  'Pampurga laban sa internal at external parasites.',
  NOW(3),
  NOW(3)
),
(
  'inv22222-2222-2222-2222-222222222222',
  '11111111-1111-1111-1111-111111111111',
  'Concentrate Goat Pellets',
  'Feed',
  500.00,
  'kg',
  100.00,
  CURDATE(),
  12500.00,
  'High-protein grower pellets.',
  NOW(3),
  NOW(3)
)
ON DUPLICATE KEY UPDATE name = VALUES(name);

SET FOREIGN_KEY_CHECKS = 1;
