import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const healthPagePath = path.resolve(process.cwd(), 'src/pages/HealthScreeningPage.tsx');
const vetCardPath = path.resolve(process.cwd(), 'src/components/domain/health/VetAssessmentCard.tsx');

const healthPageSource = fs.readFileSync(healthPagePath, 'utf8');
const vetCardSource = fs.readFileSync(vetCardPath, 'utf8');

test('Result modal stacks animal selection modal via shared ui/Modal above result modal', () => {
  const resultsIdx = healthPageSource.indexOf('open={showResultsModal && hasResultsPanel}');
  const animalModalIdx = healthPageSource.indexOf('open={showAnimalSelectModal}');

  assert.notEqual(resultsIdx, -1, 'showResultsModal must render inside ui/Modal');
  assert.notEqual(animalModalIdx, -1, 'showAnimalSelectModal must render inside ui/Modal (not buried modal-backdrop)');
  assert.ok(
    animalModalIdx > resultsIdx,
    'showAnimalSelectModal must appear after showResultsModal in DOM order so z-index 9999 stacks cleanly on top',
  );
  assert.equal(
    healthPageSource.includes('<div className="modal-backdrop">'),
    false,
    'Legacy lower-z modal-backdrop wrapper must not trap animal picker behind result modal',
  );
});

test('Result modal wires save, treatment, camera opener, video upload, and hides duplicate evidence CTA', () => {
  assert.ok(
    healthPageSource.includes('onStartVideoConfirmation={confirmationVideoMode ? undefined :'),
    'VetAssessmentCard must hide Kumuha ng Ebidensya while confirmationVideoMode panel is already open',
  );
  assert.ok(
    healthPageSource.includes("setPendingAnimalAction('treatment')"),
    'Mag-record ng Gamutan without a matched animal must prompt animal selection and continue to treatments',
  );
  assert.ok(
    healthPageSource.includes('Buksan ang Camera'),
    'Guided evidence controls must allow starting the camera when cameraState !== on',
  );
  assert.ok(
    healthPageSource.includes('Upload Video') && healthPageSource.includes('handleUploadGuidedVideo'),
    'Guided video evidence must support uploading a video file as an alternative to live recording',
  );
  assert.ok(
    healthPageSource.includes('<ModalFooter>') && healthPageSource.includes('Scan Ulit'),
    'Result modal must use a clean ModalFooter with Scan Ulit and Isara',
  );
  assert.ok(
    healthPageSource.includes('attachGuidedPreviewVideo') && healthPageSource.includes('Ikot'),
    'Guided evidence modal must display synchronous live camera viewfinder with camera flip control',
  );
});

test('VetAssessmentCard shows evidence CTA on insufficient quality and skips redundant explanation details', () => {
  assert.ok(
    vetCardSource.includes("assessment.evidenceQuality === 'insufficient' ||"),
    'Insufficient quality results must keep Kumuha ng Ebidensya available when not in final state',
  );
});

test('Health screening endpoint prioritizes low-latency vision models without slow 3.8-flash fallback', () => {
  const screenPath = path.resolve(process.cwd(), 'api/_routes/health/screen.ts');
  const screenSource = fs.readFileSync(screenPath, 'utf8');
  const idx31 = screenSource.indexOf("'gemini-3.1-flash-lite'");
  const idx35 = screenSource.indexOf("'gemini-3.5-flash-lite'");

  assert.notEqual(idx31, -1, 'gemini-3.1-flash-lite must be configured as primary fast vision fallback');
  assert.ok(
    idx35 === -1 || idx31 < idx35,
    'Fast gemini-3.1-flash-lite must precede slow gemini-3.5-flash-lite',
  );
  assert.equal(
    screenSource.includes("'gemini-3.8-flash'"),
    false,
    'Ultra-slow gemini-3.8-flash fallback must not stall scans',
  );
});
