import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hashPassword,
  verifyPassword,
  generateJwtToken,
  verifyJwtToken,
} from '../api/_lib/mysqlAuth.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('1. MySQL Schema: verifies all 41 tables exist in mysql/schema.sql', () => {
  const schemaPath = path.join(rootDir, 'mysql', 'schema.sql');
  assert.ok(fs.existsSync(schemaPath), 'mysql/schema.sql must exist');
  const content = fs.readFileSync(schemaPath, 'utf8');

  const requiredTables = [
    'users',
    'profiles',
    'animals',
    'health_records',
    'health_assessments',
    'health_cases',
    'treatment_records',
    'deworming_records',
    'health_alerts',
    'weight_records',
    'breeding_records',
    'breeding_birth_events',
    'breeding_due_alerts',
    'vaccinations',
    'feed_records',
    'milk_records',
    'inventory',
    'inventory_transactions',
    'inventory_usage',
    'camera_health_screenings',
    'vet_training_samples',
    'vet_dataset_versions',
    'vet_model_evaluations',
    'animal_sales',
    'mortality_records',
    'notifications',
    'notification_deliveries',
    'notification_preferences',
    'recommendations',
    'settings',
    'gate_devices',
    'gate_sessions',
    'gate_events',
    'gate_qr_verifications',
    'gate_alerts',
    'gate_camera_crossings',
    'gate_detection_sightings',
    'gate_live_tracks',
    'camera_gate_settings',
    'camera_gate_events',
    'counting_sessions',
    'counting_session_events',
    'counting_session_recordings',
    'activity_logs',
  ];

  for (const table of requiredTables) {
    const tableRegex = new RegExp(`CREATE TABLE IF NOT EXISTS\\s+${table}\\b`, 'i');
    assert.match(content, tableRegex, `Table ${table} must be defined in schema.sql`);
  }
});

test('2. MySQL Schema: verifies InnoDB engine and utf8mb4 charset', () => {
  const schemaPath = path.join(rootDir, 'mysql', 'schema.sql');
  const content = fs.readFileSync(schemaPath, 'utf8');
  assert.match(content, /ENGINE=InnoDB/i, 'Schema must use InnoDB storage engine');
  assert.match(content, /DEFAULT CHARSET=utf8mb4/i, 'Schema must use utf8mb4 charset');
  assert.match(content, /SET FOREIGN_KEY_CHECKS/i, 'Schema must handle foreign key check toggles');
});

test('3. MySQL Seed: verifies initial users, settings, and sample animals in seed.sql', () => {
  const seedPath = path.join(rootDir, 'mysql', 'seed.sql');
  assert.ok(fs.existsSync(seedPath), 'mysql/seed.sql must exist');
  const content = fs.readFileSync(seedPath, 'utf8');

  assert.match(content, /marlonaberte00@gmail\.com/i, 'Seed must insert super admin');
  assert.match(content, /AlpasFarm Integrated Livestock/i, 'Seed must insert default farm settings');
  assert.match(content, /Bella/i, 'Seed must contain sample goat');
  assert.match(content, /Luna/i, 'Seed must contain sample sheep');
  assert.match(content, /Ivermectin/i, 'Seed must contain initial inventory');
});

test('4. Password Hashing: verifies scrypt hash and password verification', () => {
  const password = 'StrongPassword2026!';
  const hash = hashPassword(password);
  assert.ok(hash.includes(':'), 'Hash must contain salt delimiter');

  assert.equal(verifyPassword(password, hash), true, 'Valid password must verify');
  assert.equal(verifyPassword('WrongPassword', hash), false, 'Incorrect password must be rejected');
  assert.equal(verifyPassword('', hash), false, 'Empty password must be rejected');
});

test('5. JWT Tokens: generates and validates HMAC-SHA256 tokens', () => {
  const user = {
    id: 'user-12345',
    email: 'farmer@alpasfarm.ph',
    role: 'farm_manager',
    full_name: 'Juan Dela Cruz',
  };

  const token = generateJwtToken(user, 3600);
  assert.ok(token && token.split('.').length === 3, 'JWT must have 3 segments');

  const payload = verifyJwtToken(token);
  assert.ok(payload, 'Token must verify successfully');
  assert.equal(payload.sub, user.id);
  assert.equal(payload.email, user.email);
  assert.equal(payload.role, user.role);
  assert.equal(payload.full_name, user.full_name);

  // Tampered token check
  const tampered = token.slice(0, -5) + 'xxxxx';
  assert.equal(verifyJwtToken(tampered), null, 'Tampered token must be rejected');
});

test('6. JWT Expiration: rejects expired tokens', () => {
  const user = {
    id: 'user-expired',
    email: 'expired@alpasfarm.ph',
    role: 'farm_manager',
  };

  const expiredToken = generateJwtToken(user, -10);
  const payload = verifyJwtToken(expiredToken);
  assert.equal(payload, null, 'Expired token must return null');
});

test('7. Docker Compose: docker-compose.mysql.yml configures MySQL, API, and Web', () => {
  const composePath = path.join(rootDir, 'docker-compose.mysql.yml');
  assert.ok(fs.existsSync(composePath), 'docker-compose.mysql.yml must exist');
  const content = fs.readFileSync(composePath, 'utf8');

  assert.match(content, /image:\s*mysql:8\.0/i, 'Must use mysql:8.0 image');
  assert.match(content, /01_schema\.sql/i, 'Must mount schema.sql to entrypoint');
  assert.match(content, /02_seed\.sql/i, 'Must mount seed.sql to entrypoint');
  assert.match(content, /MYSQL_HOST:\s*mysql/i, 'API service must point to MySQL host');
});

test('8. AI Vet Health Tables in MySQL: verifies 5-tier risk and dataset versioning support', () => {
  const schemaPath = path.join(rootDir, 'mysql', 'schema.sql');
  const content = fs.readFileSync(schemaPath, 'utf8');

  assert.match(content, /scan_method VARCHAR\(50\)/i);
  assert.match(content, /symptoms JSON/i);
  assert.match(content, /frame_observations JSON/i);
  assert.match(content, /evidence_quality VARCHAR\(50\)/i);
  assert.match(content, /vet_examination_recommended VARCHAR\(50\)/i);
  assert.match(content, /possible_conditions JSON/i);
  assert.match(content, /vet_review_status VARCHAR\(50\)/i);

  assert.match(content, /CREATE TABLE IF NOT EXISTS vet_training_samples/i);
  assert.match(content, /CREATE TABLE IF NOT EXISTS vet_dataset_versions/i);
  assert.match(content, /CREATE TABLE IF NOT EXISTS vet_model_evaluations/i);
});

test('9. MySQL Client Adapter: verifies QueryBuilder chaining syntax', () => {
  const clientPath = path.join(rootDir, 'src', 'lib', 'mysqlClient.ts');
  assert.ok(fs.existsSync(clientPath), 'src/lib/mysqlClient.ts must exist');
  const content = fs.readFileSync(clientPath, 'utf8');

  assert.match(content, /class QueryBuilder/i);
  assert.match(content, /select\(/i);
  assert.match(content, /insert\(/i);
  assert.match(content, /update\(/i);
  assert.match(content, /delete\(/i);
  assert.match(content, /eq\(/i);
  assert.match(content, /in\(/i);
  assert.match(content, /order\(/i);
  assert.match(content, /limit\(/i);
  assert.match(content, /single\(/i);
  assert.match(content, /maybeSingle\(/i);
  assert.match(content, /mysqlAuth/i);
  assert.match(content, /mysqlStorage/i);
});

test('10. Supabase Proxy Switcher: verifies seamless MySQL default delegation', () => {
  const supabasePath = path.join(rootDir, 'src', 'lib', 'supabase.ts');
  const content = fs.readFileSync(supabasePath, 'utf8');

  assert.match(content, /mysqlClient/i);
  assert.match(content, /new Proxy/i);
  assert.match(content, /VITE_DB_BACKEND/i);
});
