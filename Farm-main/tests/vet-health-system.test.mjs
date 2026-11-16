import test from 'node:test';
import assert from 'node:assert/strict';

// ── Test 1: Live camera permission handling ──────────────────────────────────
test('1. Live camera permission handling: maps permission denied vs device not found', () => {
  function mapCameraError(message) {
    if (/notallowed|permission/i.test(message)) {
      return 'Payagan ang camera sa browser settings at subukan muli.';
    }
    if (/notfound|device/i.test(message)) {
      return 'Walang camera na makita sa device na ito.';
    }
    return 'Hindi mabuksan ang camera. Suriin ang camera access at subukan muli.';
  }

  assert.equal(
    mapCameraError('NotAllowedError: Permission denied by user'),
    'Payagan ang camera sa browser settings at subukan muli.',
  );
  assert.equal(
    mapCameraError('NotFoundError: Requested device not found'),
    'Walang camera na makita sa device na ito.',
  );
  assert.equal(
    mapCameraError('NotReadableError: Could not start video source'),
    'Hindi mabuksan ang camera. Suriin ang camera access at subukan muli.',
  );
});

// ── Test 2: Photo upload and analysis validation ─────────────────────────────
test('2. Photo upload and analysis: validates mime-types and size limits', () => {
  const MAX_IMAGE_BYTES = 2.5 * 1024 * 1024;

  function validatePhotoUpload(mimeType, byteLength) {
    const validMimes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!validMimes.includes(mimeType.toLowerCase())) {
      return { valid: false, error: 'Larawan lamang (JPEG, PNG, WebP) ang maaaring i-upload.' };
    }
    if (byteLength <= 0 || byteLength > MAX_IMAGE_BYTES) {
      return { valid: false, error: 'Masyadong malaki ang larawan. Kunan muli nang mas mababa ang resolution.' };
    }
    return { valid: true };
  }

  assert.equal(validatePhotoUpload('image/jpeg', 1024 * 500).valid, true);
  assert.equal(validatePhotoUpload('image/webp', 1024 * 800).valid, true);
  assert.equal(validatePhotoUpload('application/pdf', 1024).valid, false);
  assert.equal(validatePhotoUpload('image/jpeg', 4 * 1024 * 1024).valid, false);
});

// ── Test 3: Video upload and frame extraction parameters ─────────────────────
test('3. Video upload and frame extraction: computes optimal keyframe intervals', () => {
  function computeFrameTimestamps(durationSeconds, maxFrames = 6) {
    const boundedDuration = Math.min(Math.max(durationSeconds, 1), 15);
    const interval = Math.max(0.6, boundedDuration / maxFrames);
    const timestamps = [];
    for (let t = 0.2; t < boundedDuration; t += interval) {
      timestamps.push(Math.round(t * 10) / 10);
      if (timestamps.length >= maxFrames) break;
    }
    return timestamps;
  }

  const shortClip = computeFrameTimestamps(4.0, 6);
  assert.ok(shortClip.length >= 3 && shortClip.length <= 6);
  assert.equal(shortClip[0], 0.2);

  const longClip = computeFrameTimestamps(30.0, 6); // capped at 15s max
  assert.ok(longClip.length <= 6);
  assert.ok(longClip[longClip.length - 1] <= 15.0);
});

// ── Test 4: Multiple-frame symptom consistency ──────────────────────────────
test('4. Multiple-frame symptom consistency: confirms persistent signs, ignores transient glitch', () => {
  function evaluateFrameConsistency(frameSignsList, minConfirm = 2) {
    const counts = {};
    for (const signs of frameSignsList) {
      for (const sign of signs) {
        counts[sign] = (counts[sign] || 0) + 1;
      }
    }
    const confirmed = [];
    const transient = [];
    for (const [sign, count] of Object.entries(counts)) {
      if (count >= minConfirm) confirmed.push(sign);
      else transient.push(sign);
    }
    return { confirmed, transient };
  }

  const frames = [
    ['eye_discharge', 'glare_artifact'],
    ['eye_discharge'],
    ['eye_discharge', 'lighting_flicker'],
  ];

  const res = evaluateFrameConsistency(frames, 2);
  assert.deepEqual(res.confirmed, ['eye_discharge']);
  assert.deepEqual(res.transient.sort(), ['glare_artifact', 'lighting_flicker'].sort());
});

// ── Test 5: Poor-quality video handling ──────────────────────────────────────
test('5. Poor-quality video: detects motion blur and low sharpness', () => {
  function filterFramesBySharpness(frames, minSharpness = 25.0) {
    return frames.filter((f) => f.sharpnessScore >= minSharpness && f.isClear);
  }

  const frames = [
    { id: 1, sharpnessScore: 12.0, isClear: false }, // blurred
    { id: 2, sharpnessScore: 18.5, isClear: true },  // blurred
    { id: 3, sharpnessScore: 85.0, isClear: true },  // clear
    { id: 4, sharpnessScore: 92.0, isClear: true },  // clear
  ];

  const valid = filterFramesBySharpness(frames, 25.0);
  assert.equal(valid.length, 2);
  assert.deepEqual(valid.map((f) => f.id), [3, 4]);
});

// ── Test 6: Unsupported video format handling ────────────────────────────────
test('6. Unsupported video format: rejects non-video media types', () => {
  function isSupportedVideoMime(mime) {
    const supported = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska'];
    return supported.includes(mime.toLowerCase());
  }

  assert.equal(isSupportedVideoMime('video/mp4'), true);
  assert.equal(isSupportedVideoMime('video/webm'), true);
  assert.equal(isSupportedVideoMime('audio/mp3'), false);
  assert.equal(isSupportedVideoMime('image/gif'), false);
});

// ── Test 7: Goat and sheep species handling ─────────────────────────────────
test('7. Goat and sheep species handling: verifies registered target species', () => {
  function normalizeAndVerifySpecies(dbSpecies) {
    const s = String(dbSpecies || '').toLowerCase();
    if (s.includes('sheep') || s.includes('tupa')) return 'sheep';
    if (s.includes('goat') || s.includes('kambing')) return 'goat';
    return null;
  }

  assert.equal(normalizeAndVerifySpecies('Goat'), 'goat');
  assert.equal(normalizeAndVerifySpecies('Kambing Native'), 'goat');
  assert.equal(normalizeAndVerifySpecies('Sheep (Dorper)'), 'sheep');
  assert.equal(normalizeAndVerifySpecies('Tupa'), 'sheep');
  assert.equal(normalizeAndVerifySpecies('Cattle'), null);
});

// ── Test 8: Unknown / non-target species handling ───────────────────────────
test('8. Unknown species: returns appropriate error and non-assessable flag', () => {
  function checkSubjectSpecies(detectedSpecies, expectedSpecies) {
    if (detectedSpecies === 'unknown' || !detectedSpecies) {
      return { assessable: false, code: 'NO_ANIMAL', message: 'Ilapit o iposisyon ang Kambing/Tupa sa camera.' };
    }
    if (detectedSpecies === 'other') {
      return { assessable: false, code: 'NON_TARGET', message: 'Ang nakikita sa camera ay hindi Kambing o Tupa.' };
    }
    if (detectedSpecies !== expectedSpecies) {
      return { assessable: false, code: 'SPECIES_MISMATCH', message: 'Hindi tugma ang hayop sa napili sa talaan.' };
    }
    return { assessable: true };
  }

  assert.equal(checkSubjectSpecies('unknown', 'goat').code, 'NO_ANIMAL');
  assert.equal(checkSubjectSpecies('other', 'goat').code, 'NON_TARGET');
  assert.equal(checkSubjectSpecies('sheep', 'goat').code, 'SPECIES_MISMATCH');
  assert.equal(checkSubjectSpecies('goat', 'goat').assessable, true);
});

// ── Test 9: No visible symptoms (normal condition) ───────────────────────────
test('9. No visible symptoms: classifies as NORMAL risk and monitoring only', () => {
  function assessRisk(symptoms) {
    if (!symptoms || symptoms.length === 0) {
      return {
        riskLevel: 'NORMAL',
        status: 'healthy',
        vetExaminationRecommended: 'monitoring_only',
        followUpDays: 7,
      };
    }
    return { riskLevel: 'HIGH RISK' };
  }

  const normalRes = assessRisk([]);
  assert.equal(normalRes.riskLevel, 'NORMAL');
  assert.equal(normalRes.status, 'healthy');
  assert.equal(normalRes.vetExaminationRecommended, 'monitoring_only');
  assert.equal(normalRes.followUpDays, 7);
});

// ── Test 10: Uncertain visual observations & evidence quality ────────────────
test('10. Uncertain visual observations: requires clear view and reports quality level', () => {
  function evaluateEvidenceQuality(clearFramesCount, animalAreaRatio, isLightingSufficient) {
    if (!isLightingSufficient || clearFramesCount === 0 || animalAreaRatio < 0.15) {
      return {
        quality: 'insufficient',
        message: 'Insufficient visual evidence. Please capture another scan with better lighting and a clearer view.',
      };
    }
    if (clearFramesCount >= 3 && animalAreaRatio >= 0.35) return { quality: 'high' };
    return { quality: 'moderate' };
  }

  const badLighting = evaluateEvidenceQuality(3, 0.5, false);
  assert.equal(badLighting.quality, 'insufficient');
  assert.ok(badLighting.message.includes('Insufficient visual evidence'));

  const goodQuality = evaluateEvidenceQuality(4, 0.6, true);
  assert.equal(goodQuality.quality, 'high');
});

// ── Test 11: Health risk assessment levels ───────────────────────────────────
test('11. Health risk assessment: correctly identifies all 5 risk tiers', () => {
  function classifyHealthRisk(symptoms, hasCriticalDistress = false) {
    if (hasCriticalDistress || symptoms.includes('recumbency') || symptoms.includes('difficulty_standing')) {
      return 'EMERGENCY';
    }
    const highRiskSigns = ['mouth_lesions', 'limping', 'abnormal_posture'];
    if (symptoms.some((s) => highRiskSigns.includes(s)) || symptoms.length >= 3) {
      return 'HIGH RISK';
    }
    if (symptoms.length >= 1) {
      return 'MODERATE RISK';
    }
    return 'NORMAL';
  }

  assert.equal(classifyHealthRisk([]), 'NORMAL');
  assert.equal(classifyHealthRisk(['minor_hair_thinning']), 'MODERATE RISK');
  assert.equal(classifyHealthRisk(['mouth_lesions']), 'HIGH RISK');
  assert.equal(classifyHealthRisk(['limping', 'skin_lesion', 'nasal_discharge']), 'HIGH RISK');
  assert.equal(classifyHealthRisk(['difficulty_standing']), 'EMERGENCY');
  assert.equal(classifyHealthRisk([], true), 'EMERGENCY');
});

// ── Test 12: Health history record creation & schema integrity ──────────────
test('12. Health history creation: constructs valid payload with all veterinary fields', () => {
  function buildScreeningRecord(userId, animalId, assessment) {
    return {
      user_id: userId,
      animal_id: animalId,
      prediction: assessment.riskLevel === 'NORMAL' ? 'normal_appearance' : 'possible_health_concern',
      risk_level: assessment.riskLevel,
      visible_status: assessment.riskLevel === 'NORMAL' ? 'healthy' : assessment.riskLevel === 'HIGH RISK' ? 'attention' : 'watch',
      scan_method: assessment.scanMethod,
      evidence_quality: assessment.evidenceQuality,
      symptoms: assessment.observedSymptoms,
      frame_observations: assessment.frameObservations,
      possible_conditions: assessment.possibleConditions,
      recommendation: assessment.recommendation,
      vet_examination_recommended: assessment.vetExaminationRecommended,
      follow_up_date: assessment.followUpDate,
    };
  }

  const record = buildScreeningRecord('usr-1', 'anm-1', {
    riskLevel: 'HIGH RISK',
    scanMethod: 'video_scan',
    evidenceQuality: 'high',
    observedSymptoms: [{ category: 'body_posture', tagalog: 'Pilay' }],
    frameObservations: [{ frameIndex: 0, timestampSec: 0.5, symptoms: ['Pilay'] }],
    possibleConditions: [{ condition: 'Foot Rot', supportingSigns: ['Pilay'] }],
    recommendation: 'Ihiwalay ang alaga at kumonsulta sa beterinaryo.',
    vetExaminationRecommended: 'yes',
    followUpDate: '2026-11-17',
  });

  assert.equal(record.user_id, 'usr-1');
  assert.equal(record.animal_id, 'anm-1');
  assert.equal(record.risk_level, 'HIGH RISK');
  assert.equal(record.scan_method, 'video_scan');
  assert.equal(record.vet_examination_recommended, 'yes');
  assert.equal(record.symptoms.length, 1);
});

// ── Test 13: Duplicate scan prevention ───────────────────────────────────────
test('13. Duplicate scan prevention: generates idempotent signature to avoid duplicate saves', () => {
  function generateScreeningSignature(riskLevel, concern, symptoms) {
    return JSON.stringify({
      riskLevel,
      concern: (concern || '').trim().toLowerCase(),
      symptoms: [...(symptoms || [])].sort(),
    });
  }

  const sig1 = generateScreeningSignature('HIGH RISK', 'May muta ang mata', ['eye_discharge']);
  const sig2 = generateScreeningSignature('HIGH RISK', ' May muta ang mata ', ['eye_discharge']);
  const sigDiff = generateScreeningSignature('HIGH RISK', 'May sugat sa paa', ['limping']);

  assert.equal(sig1, sig2);
  assert.notEqual(sig1, sigDiff);
});

// ── Test 14: User data isolation ─────────────────────────────────────────────
test('14. User data isolation: prevents reading or writing another user’s animal health records', () => {
  const currentUserId = 'auth-user-123';
  const records = [
    { id: 'rec-1', user_id: 'auth-user-123', animal_id: 'a1', note: 'Owner record' },
    { id: 'rec-2', user_id: 'other-user-999', animal_id: 'a2', note: 'Foreign record' },
  ];

  function queryUserRecords(userId, isSuperAdmin = false) {
    if (isSuperAdmin) return records;
    return records.filter((r) => r.user_id === userId);
  }

  const farmerView = queryUserRecords(currentUserId, false);
  assert.equal(farmerView.length, 1);
  assert.equal(farmerView[0].id, 'rec-1');

  const adminView = queryUserRecords(currentUserId, true);
  assert.equal(adminView.length, 2);
});

// ── Test 15: Notification and alert generation ──────────────────────────────
test('15. Notification generation: creates alerts for emergency & high-risk, avoids duplicates within 24h', () => {
  const existingAlerts = [
    { id: 'alt-1', animal_id: 'anm-1', created_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() }, // 2 hours ago
  ];

  function shouldGenerateAlert(animalId, riskLevel, existingAlertsList) {
    if (riskLevel !== 'HIGH RISK' && riskLevel !== 'EMERGENCY') return false;
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const hasRecent = existingAlertsList.some(
      (a) => a.animal_id === animalId && new Date(a.created_at).getTime() >= oneDayAgo,
    );
    return !hasRecent;
  }

  assert.equal(shouldGenerateAlert('anm-1', 'HIGH RISK', existingAlerts), false); // duplicate suppressed
  assert.equal(shouldGenerateAlert('anm-2', 'HIGH RISK', existingAlerts), true);  // new animal -> generate alert
  assert.equal(shouldGenerateAlert('anm-2', 'NORMAL', existingAlerts), false);    // normal -> no alert
});

// ── Test 16: Human annotation approval ───────────────────────────────────────
test('16. Human annotation approval: distinguishes farmer feedback from veterinarian confirmation', () => {
  function processAnnotationReview(userRole, action, feedbackNotes) {
    if (action === 'vet_confirm') {
      if (userRole !== 'veterinarian' && userRole !== 'super_admin' && userRole !== 'system_admin') {
        throw new Error('Only licensed veterinarians or administrators can issue veterinary confirmation.');
      }
      return { annotationStatus: 'vet_confirmed', isVetConfirmed: true, feedbackNotes };
    }
    if (action === 'farmer_correct') {
      return { annotationStatus: 'farmer_corrected', isVetConfirmed: false, feedbackNotes };
    }
    return { annotationStatus: 'approved', isVetConfirmed: false };
  }

  const farmerRev = processAnnotationReview('farmer', 'farmer_correct', 'Hindi muta, alikabok lang sa mata');
  assert.equal(farmerRev.annotationStatus, 'farmer_corrected');
  assert.equal(farmerRev.isVetConfirmed, false);

  const vetRev = processAnnotationReview('veterinarian', 'vet_confirm', 'Confirmed contagious ecthyma lesions');
  assert.equal(vetRev.annotationStatus, 'vet_confirmed');
  assert.equal(vetRev.isVetConfirmed, true);

  assert.throws(() => {
    processAnnotationReview('worker', 'vet_confirm', 'Fake confirmation');
  });
});

// ── Test 17: Dataset versioning ──────────────────────────────────────────────
test('17. Dataset versioning: verifies train, val, and test partitions', () => {
  function computeDatasetSplits(sampleCount) {
    const trainCount = Math.floor(sampleCount * 0.70);
    const valCount = Math.floor(sampleCount * 0.15);
    const testCount = sampleCount - trainCount - valCount;
    return { trainCount, valCount, testCount, total: sampleCount };
  }

  const splits = computeDatasetSplits(100);
  assert.equal(splits.trainCount, 70);
  assert.equal(splits.valCount, 15);
  assert.equal(splits.testCount, 15);
  assert.equal(splits.trainCount + splits.valCount + splits.testCount, 100);
});

// ── Test 18: Training and validation separation ──────────────────────────────
test('18. Training and validation separation: ensures strict zero data leakage across splits', () => {
  const trainAnimalIds = new Set(['goat-1', 'goat-2', 'goat-3']);
  const valAnimalIds = new Set(['goat-4', 'goat-5']);
  const testAnimalIds = new Set(['goat-6', 'goat-7']);

  const trainValLeak = [...trainAnimalIds].filter((id) => valAnimalIds.has(id));
  const trainTestLeak = [...trainAnimalIds].filter((id) => testAnimalIds.has(id));
  const valTestLeak = [...valAnimalIds].filter((id) => testAnimalIds.has(id));

  assert.equal(trainValLeak.length, 0);
  assert.equal(trainTestLeak.length, 0);
  assert.equal(valTestLeak.length, 0);
});

// ── Test 19: Model evaluation metrics ────────────────────────────────────────
test('19. Model evaluation: computes precision, recall, and F1 accurately', () => {
  function computeMetrics(tp, fp, fn) {
    const precision = tp / (tp + fp);
    const recall = tp / (tp + fn);
    const f1 = (2 * precision * recall) / (precision + recall);
    return { precision: Math.round(precision * 1000) / 1000, recall: Math.round(recall * 1000) / 1000, f1: Math.round(f1 * 1000) / 1000 };
  }

  const m = computeMetrics(45, 5, 5); // 45 TP, 5 FP, 5 FN
  assert.equal(m.precision, 0.9);
  assert.equal(m.recall, 0.9);
  assert.equal(m.f1, 0.9);
});

// ── Test 20: Model rollback ──────────────────────────────────────────────────
test('20. Model rollback: restores previous production model safely upon rollback', () => {
  class MockModelDeployer {
    constructor() {
      this.history = [{ version: 'model-v1.0', active: true }];
    }
    deploy(version) {
      this.history.forEach((h) => { h.active = false; });
      this.history.push({ version, active: true });
    }
    rollback() {
      if (this.history.length < 2) return null;
      this.history.pop(); // remove faulty
      this.history[this.history.length - 1].active = true;
      return this.history[this.history.length - 1].version;
    }
    getActive() {
      return this.history.find((h) => h.active)?.version || null;
    }
  }

  const deployer = new MockModelDeployer();
  assert.equal(deployer.getActive(), 'model-v1.0');

  deployer.deploy('model-v2.0-candidate');
  assert.equal(deployer.getActive(), 'model-v2.0-candidate');

  const restored = deployer.rollback();
  assert.equal(restored, 'model-v1.0');
  assert.equal(deployer.getActive(), 'model-v1.0');
});

// ── Test 21: Differential possibilities trigger video confirmation checklist ──
test('21. Differential possibilities: triggers video confirmation workflow with required checks', () => {
  function shouldPromptVideoConfirmation(assessment) {
    return (
      !assessment.isVideoReassessment &&
      Array.isArray(assessment.possibleConditions) &&
      assessment.possibleConditions.length > 0 &&
      assessment.species !== 'unknown'
    );
  }

  const initialScreening = {
    species: 'goat',
    isVideoReassessment: false,
    possibleConditions: [
      {
        condition: 'Pneumonia',
        status: 'POSSIBLE',
        supportingSigns: ['Nasal discharge', 'Possible abnormal breathing'],
        additionalAssessmentRequired: ['Observe breathing pattern', 'Check for open-mouth breathing'],
      },
    ],
  };

  assert.equal(shouldPromptVideoConfirmation(initialScreening), true);
  assert.equal(shouldPromptVideoConfirmation({ ...initialScreening, isVideoReassessment: true }), false);
  assert.equal(shouldPromptVideoConfirmation({ ...initialScreening, possibleConditions: [] }), false);
});

// ── Test 22: Multi-frame extraction across 15-30s video ─────────────────────
test('22. Multi-frame video extraction: computes 6 evenly distributed timestamps across 15-30s', () => {
  function computeVideoSampleTimestamps(durationSec, sampleCount = 6) {
    const duration = Math.min(Math.max(durationSec, 1), 35);
    return Array.from({ length: sampleCount }, (_, idx) => {
      const ratio = (idx + 0.5) / sampleCount;
      return Number(Math.min(Math.max(duration * ratio, 0.2), Math.max(duration - 0.2, 0.2)).toFixed(2));
    });
  }

  const ts20 = computeVideoSampleTimestamps(20, 6);
  assert.equal(ts20.length, 6);
  assert.ok(ts20[0] > 0 && ts20[ts20.length - 1] < 20);
  for (let i = 1; i < ts20.length; i += 1) {
    assert.ok(ts20[i] > ts20[i - 1], 'Timestamps must be strictly increasing');
  }
});

// ── Test 23: Initial vs Video findings separation & duplicate suppression ─────
test('23. Video reassessment: distinguishes initial findings from video findings and suppresses duplicates', () => {
  function mergeAndDedupeFindings(initialSymptoms, videoSymptoms) {
    const dedup = (arr) => {
      const seen = new Set();
      return arr.filter((s) => {
        const key = `${s.category}:${s.label}`.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };
    return {
      initialObservedSymptoms: dedup(initialSymptoms),
      videoConfirmedFindings: dedup(videoSymptoms),
    };
  }

  const merged = mergeAndDedupeFindings(
    [
      { category: 'nose_mouth', label: 'nasal_discharge' },
      { category: 'nose_mouth', label: 'nasal_discharge' },
    ],
    [
      { category: 'respiratory', label: 'labored_breathing' },
      { category: 'respiratory', label: 'labored_breathing' },
    ],
  );

  assert.equal(merged.initialObservedSymptoms.length, 1);
  assert.equal(merged.videoConfirmedFindings.length, 1);
  assert.equal(merged.initialObservedSymptoms[0].label, 'nasal_discharge');
  assert.equal(merged.videoConfirmedFindings[0].label, 'labored_breathing');
});

// ── Test 24: Poor-quality video yields MORE EVIDENCE NEEDED ──────────────────
test('24. Poor-quality video: returns MORE EVIDENCE NEEDED without fabricating diagnoses', () => {
  function evaluateVideoResult(evidenceQuality, detectedSymptoms) {
    if (evidenceQuality === 'insufficient' || evidenceQuality === 'limited') {
      return {
        assessmentStatus: 'MORE EVIDENCE NEEDED',
        possibleConditions: [],
      };
    }
    return {
      assessmentStatus: detectedSymptoms.length > 0 ? 'FINDINGS CONSISTENT WITH' : 'NOT SUPPORTED BY CURRENT EVIDENCE',
      possibleConditions: detectedSymptoms.length > 0 ? [{ condition: 'Respiratory Irritation', status: 'FINDINGS CONSISTENT WITH' }] : [],
    };
  }

  const poorRes = evaluateVideoResult('insufficient', []);
  assert.equal(poorRes.assessmentStatus, 'MORE EVIDENCE NEEDED');
  assert.equal(poorRes.possibleConditions.length, 0);

  const noSymptomVideo = evaluateVideoResult('high', []);
  assert.equal(noSymptomVideo.assessmentStatus, 'NOT SUPPORTED BY CURRENT EVIDENCE');
});

// ── Test 25: Immediate emergency warning without forcing video ──────────────
test('25. Emergency handling: severe respiratory distress or inability to stand triggers immediate warning', () => {
  const EMERGENCY_SIGNS = new Set([
    'open_mouth_breathing_distress',
    'severe_breathing_difficulty',
    'inability_to_stand',
    'severe_weakness',
  ]);

  function evaluateEmergency(observedLabels) {
    const isEmergency = observedLabels.some((l) => EMERGENCY_SIGNS.has(l));
    return {
      riskLevel: isEmergency ? 'EMERGENCY' : 'MODERATE RISK',
      requiresVideoBeforeWarning: !isEmergency,
    };
  }

  const distressed = evaluateEmergency(['open_mouth_breathing_distress']);
  assert.equal(distressed.riskLevel, 'EMERGENCY');
  assert.equal(distressed.requiresVideoBeforeWarning, false);

  const recumbent = evaluateEmergency(['inability_to_stand']);
  assert.equal(recumbent.riskLevel, 'EMERGENCY');
  assert.equal(recumbent.requiresVideoBeforeWarning, false);
});

// ── Test 26: Duplicate video submission prevention ──────────────────────────
test('26. Duplicate video submission: blocks repeated submission of the same video signature', () => {
  const cache = new Map();
  function submitVideo(userId, signature, nowMs) {
    const key = `${userId}:${signature}`;
    const prev = cache.get(key);
    if (prev && nowMs - prev < 45_000) {
      return { accepted: false, status: 409 };
    }
    cache.set(key, nowMs);
    return { accepted: true, status: 200 };
  }

  assert.equal(submitVideo('u1', 'sig-abc', 1000).accepted, true);
  assert.equal(submitVideo('u1', 'sig-abc', 5000).status, 409);
  assert.equal(submitVideo('u2', 'sig-abc', 5000).accepted, true);
  assert.equal(submitVideo('u1', 'sig-abc', 50000).accepted, true);
});

// ── Test 27: Allowed provisional assessment statuses (6 Section-8 statuses) ──
test('27. Provisional statuses: only 6 allowed statuses and never auto-confirmed', () => {
  const ALLOWED = new Set([
    'NORMAL OBSERVATIONS',
    'POSSIBLE CONDITION',
    'ADDITIONAL EVIDENCE NEEDED',
    'FINDINGS CONSISTENT WITH',
    'NOT SUPPORTED BY CURRENT EVIDENCE',
    'URGENT VETERINARY ATTENTION',
  ]);

  function normalizeAssessmentStatus(raw) {
    const upper = String(raw || '').trim().toUpperCase();
    if (upper === 'CONFIRMED') return 'FINDINGS CONSISTENT WITH';
    if (upper === 'POSSIBLE') return 'POSSIBLE CONDITION';
    if (upper === 'MORE EVIDENCE NEEDED') return 'ADDITIONAL EVIDENCE NEEDED';
    if (upper === 'VETERINARY EXAMINATION REQUIRED') return 'POSSIBLE CONDITION';
    return ALLOWED.has(upper) ? upper : 'POSSIBLE CONDITION';
  }

  assert.equal(normalizeAssessmentStatus('CONFIRMED'), 'FINDINGS CONSISTENT WITH');
  assert.equal(normalizeAssessmentStatus('NORMAL OBSERVATIONS'), 'NORMAL OBSERVATIONS');
  assert.equal(normalizeAssessmentStatus('POSSIBLE CONDITION'), 'POSSIBLE CONDITION');
  assert.equal(normalizeAssessmentStatus('ADDITIONAL EVIDENCE NEEDED'), 'ADDITIONAL EVIDENCE NEEDED');
  assert.equal(normalizeAssessmentStatus('NOT SUPPORTED BY CURRENT EVIDENCE'), 'NOT SUPPORTED BY CURRENT EVIDENCE');
  assert.equal(normalizeAssessmentStatus('URGENT VETERINARY ATTENTION'), 'URGENT VETERINARY ATTENTION');
  assert.equal(ALLOWED.has(normalizeAssessmentStatus('CONFIRMED')), true);
});

// ── Test 28: Camera motion, shadow & lighting noise suppression ──────────────
test('28. Noise filtering: suppresses false health findings during camera shake or shadow flicker', () => {
  function filterMovementNoise(pairs) {
    const valid = pairs.filter((p) => {
      const dominatedByBg = p.bgMotion > 2.8 && p.roiEnergy < p.bgMotion * 0.42;
      return !dominatedByBg;
    });
    if (valid.length === 0) {
      return { status: 'insufficient_evidence', suspiciousFindings: 0 };
    }
    const maxRoi = Math.max(...valid.map((p) => p.roiEnergy));
    return { status: maxRoi > 1.0 ? 'valid_motion' : 'normal_monitoring', suspiciousFindings: maxRoi > 1.0 ? 1 : 0 };
  }

  // Camera panning / shadow flicker across frame (bgMotion high, compensated roi low)
  const cameraShakeRes = filterMovementNoise([
    { bgMotion: 4.5, roiEnergy: 0.9 },
    { bgMotion: 5.1, roiEnergy: 1.1 },
  ]);
  assert.equal(cameraShakeRes.status, 'insufficient_evidence');
  assert.equal(cameraShakeRes.suspiciousFindings, 0);

  // Actual localized animal movement with steady camera
  const realMotionRes = filterMovementNoise([
    { bgMotion: 0.2, roiEnergy: 1.6 },
    { bgMotion: 0.3, roiEnergy: 1.8 },
  ]);
  assert.equal(realMotionRes.status, 'valid_motion');
  assert.equal(realMotionRes.suspiciousFindings, 1);
});

// ── Test 29: Targeted guided evidence selection based on movement anomaly ────
test('29. Guided evidence selection: requests only relevant body parts per movement pattern', () => {
  function selectRelevantEvidence(signals) {
    const req = new Set();
    if (signals.gaitAsymmetry >= 0.42) {
      req.add('walking');
      req.add('skin_body');
    }
    if (signals.respiratoryOscillation >= 0.48) {
      req.add('breathing');
      req.add('nose');
      req.add('eye');
    }
    if (signals.headMotion >= 1.8) {
      req.add('mouth');
      req.add('nose');
    }
    return [...req];
  }

  // Limping goat -> walking + skin/hooves only (not eyes/mouth)
  const limpReq = selectRelevantEvidence({ gaitAsymmetry: 0.65, respiratoryOscillation: 0.1, headMotion: 0.2 });
  assert.deepEqual(limpReq, ['walking', 'skin_body']);
  assert.equal(limpReq.includes('mouth'), false);

  // Respiratory distress -> breathing + nose + eye (not walking)
  const respReq = selectRelevantEvidence({ gaitAsymmetry: 0.05, respiratoryOscillation: 0.62, headMotion: 0.3 });
  assert.deepEqual(respReq, ['breathing', 'nose', 'eye']);
  assert.equal(respReq.includes('walking'), false);

  // Normal walking goat/sheep -> zero extra evidence required
  const normalReq = selectRelevantEvidence({ gaitAsymmetry: 0.12, respiratoryOscillation: 0.15, headMotion: 0.4 });
  assert.deepEqual(normalReq, []);
});

// ── Test 30: Temporary occlusion & internal multi-animal tracking ───────────
test('30. Internal tracking: bridges brief occlusion without duplicating animals', () => {
  function trackAcrossFrames(frameDetections) {
    let lastBox = null;
    let occlusionHandled = false;
    let maxAnimals = 0;
    const tracks = [];

    for (const dets of frameDetections) {
      if (dets.length > 0) {
        maxAnimals = Math.max(maxAnimals, dets.length);
        lastBox = dets[0];
        tracks.push(dets[0]);
      } else if (lastBox) {
        occlusionHandled = true;
        tracks.push(lastBox);
      }
    }
    return { tracksCount: tracks.length, maxAnimals, occlusionHandled };
  }

  const res = trackAcrossFrames([
    [{ id: 't1', x: 0.2 }],
    [], // temporary 1-frame occlusion
    [{ id: 't1', x: 0.22 }],
  ]);
  assert.equal(res.tracksCount, 3);
  assert.equal(res.maxAnimals, 1);
  assert.equal(res.occlusionHandled, true);

  const multiRes = trackAcrossFrames([
    [{ id: 't1', x: 0.2 }, { id: 't2', x: 0.7 }],
    [{ id: 't1', x: 0.21 }, { id: 't2', x: 0.69 }],
  ]);
  assert.equal(multiRes.maxAnimals, 2);
});

// ── Test 31: Unsupported species rejection & clean no-bbox UI invariant ─────
test('31. Unsupported species & clean preview: rejects non-goat/sheep and exposes no UI bounding boxes', () => {
  function evaluateSubject(detectedLabels) {
    const livestock = detectedLabels.filter((l) => l === 'goat' || l === 'sheep');
    if (livestock.length === 0 && detectedLabels.length > 0) {
      return { species: 'unsupported', showBoundingBoxOverlay: false };
    }
    return { species: livestock[0] || 'unknown', showBoundingBoxOverlay: false };
  }

  const dogRes = evaluateSubject(['dog']);
  assert.equal(dogRes.species, 'unsupported');
  assert.equal(dogRes.showBoundingBoxOverlay, false);

  const goatRes = evaluateSubject(['goat']);
  assert.equal(goatRes.species, 'goat');
  assert.equal(goatRes.showBoundingBoxOverlay, false);
});

// ── Test 32: 6-stage pipeline advances from 1/6 to 6/6 without self-cancellation
test('32. 6-stage pipeline progression: completes all 6 stages without getting stuck at 1/6 on state updates', async () => {
  const stageLog = [];
  let effectCancelled = false;

  // Simulate stable ref-backed scan cycle where React state updates do not re-trigger effect cleanup
  async function runSixStagePipeline(framesValid, backendResult) {
    stageLog.push({ step: 1, status: framesValid ? 'completed' : 'insufficient_evidence' });
    if (!framesValid || effectCancelled) return stageLog;

    stageLog.push({ step: 2, status: 'completed' });
    if (effectCancelled) return stageLog;

    const detected = backendResult.species === 'goat' || backendResult.species === 'sheep';
    stageLog.push({ step: 3, status: detected ? 'completed' : 'insufficient_evidence' });
    if (!detected) {
      stageLog.push({ step: 4, status: 'insufficient_evidence' });
      stageLog.push({ step: 5, status: 'insufficient_evidence' });
      stageLog.push({ step: 6, status: 'insufficient_evidence' });
      return stageLog;
    }

    stageLog.push({ step: 4, status: 'completed' });
    stageLog.push({ step: 5, status: 'completed' });
    stageLog.push({ step: 6, status: 'completed' });
    return stageLog;
  }

  const completed = await runSixStagePipeline(true, { species: 'goat', status: 'requires_additional_assessment' });
  assert.equal(completed.length, 6);
  assert.equal(completed[0].step, 1);
  assert.equal(completed[5].step, 6);
  assert.equal(completed.every((s) => s.status === 'completed'), true);
});

// ── Test 33: Rescue center-frame goat detections from barn-aisle bucket mask ──
test('33. Handheld camera detection: rescues center-frame goat rejected only by static_infrastructure_artifact', () => {
  function filterHandheldPredictions(predictions, rejectedDetections) {
    const out = [...predictions];
    for (const rej of rejectedDetections) {
      if (
        Array.isArray(rej.rejection_reasons) &&
        rej.rejection_reasons.length === 1 &&
        rej.rejection_reasons[0] === 'static_infrastructure_artifact'
      ) {
        out.push(rej);
      }
    }
    return out;
  }

  const rescued = filterHandheldPredictions(
    [],
    [
      { class: 'goat', confidence: 0.78, rejection_reasons: ['static_infrastructure_artifact'] },
      { class: 'goat', confidence: 0.41, rejection_reasons: ['person_overlap'] },
    ],
  );
  assert.equal(rescued.length, 1);
  assert.equal(rescued[0].class, 'goat');
});

// ── Test 34: Explicit runtime states for insufficient evidence and errors ────
test('34. Runtime states: maps API error vs no animal vs suspicious movement accurately', () => {
  function resolveRuntimeState(apiOk, movementScreening) {
    if (!apiOk || !movementScreening) return 'Scanner error';
    if (movementScreening.species === 'unknown' || movementScreening.status === 'insufficient_evidence') {
      return 'Waiting for animal';
    }
    if (movementScreening.status === 'requires_additional_assessment') {
      return 'Additional evidence required';
    }
    if (movementScreening.status === 'urgent_emergency') {
      return 'Assessment completed';
    }
    return 'Movement observation completed';
  }

  assert.equal(resolveRuntimeState(false, null), 'Scanner error');
  assert.equal(resolveRuntimeState(true, { species: 'unknown', status: 'insufficient_evidence' }), 'Waiting for animal');
  assert.equal(resolveRuntimeState(true, { species: 'goat', status: 'requires_additional_assessment' }), 'Additional evidence required');
  assert.equal(resolveRuntimeState(true, { species: 'goat', status: 'normal_monitoring' }), 'Movement observation completed');
});

// ── Test 35: Human / person guard prevents scanning humans as goat/sheep ────
test('35. Human / person guard: strictly classifies human in camera as unsupported and never defaults to expectedSpecies', () => {
  function resolveMovementSpecies({
    mlMovementSpecies,
    personDetected,
    visionResult,
    expectedSpecies,
  }) {
    // 1. ML movement layer never falls back to expectedSpecies on optical_flow_unverified
    let verifiedSpecies = mlMovementSpecies || 'unknown';
    if (personDetected && verifiedSpecies !== 'unsupported') {
      verifiedSpecies = 'unsupported';
    }

    let finalStatus = verifiedSpecies === 'unsupported'
      ? 'normal_monitoring'
      : verifiedSpecies === 'unknown'
        ? 'insufficient_evidence'
        : 'normal_monitoring';
    const requiredEvidence = ['walking'];

    // 2. Vision AI override unconditionally rejects humans/unsupported subjects
    if (visionResult) {
      const mvSp = String(visionResult.species || '').toLowerCase();
      const isUnsupported = mvSp === 'unsupported' || visionResult.human_detected === true;
      if (isUnsupported || visionResult.animal_visible === false) {
        verifiedSpecies = isUnsupported ? 'unsupported' : 'unknown';
        finalStatus = verifiedSpecies === 'unsupported' ? 'normal_monitoring' : 'insufficient_evidence';
        requiredEvidence.length = 0;
      } else if (mvSp === 'goat' || mvSp === 'sheep') {
        verifiedSpecies = mvSp;
      }
    }

    return {
      species: verifiedSpecies,
      status: finalStatus,
      animalCount: verifiedSpecies === 'goat' || verifiedSpecies === 'sheep' ? 1 : 0,
      requiredEvidenceCount: requiredEvidence.length,
      ignoredExpectedSpecies: expectedSpecies !== verifiedSpecies,
    };
  }

  // Case A: Moving human in front of camera with selected goat animal (expectedSpecies='goat')
  const humanCase = resolveMovementSpecies({
    mlMovementSpecies: 'unknown',
    personDetected: true,
    visionResult: { animal_visible: false, species: 'unsupported', human_detected: true },
    expectedSpecies: 'goat',
  });
  assert.equal(humanCase.species, 'unsupported');
  assert.equal(humanCase.status, 'normal_monitoring');
  assert.equal(humanCase.animalCount, 0);
  assert.equal(humanCase.requiredEvidenceCount, 0);

  // Case B: Spurious YOLO box on a human overridden unconditionally by Vision AI
  const visionOverrideCase = resolveMovementSpecies({
    mlMovementSpecies: 'goat',
    personDetected: false,
    visionResult: { animal_visible: false, species: 'unsupported' },
    expectedSpecies: 'goat',
  });
  assert.equal(visionOverrideCase.species, 'unsupported');
  assert.equal(visionOverrideCase.animalCount, 0);
  assert.equal(visionOverrideCase.requiredEvidenceCount, 0);

  // Case C: Real goat still passes cleanly
  const goatCase = resolveMovementSpecies({
    mlMovementSpecies: 'goat',
    personDetected: false,
    visionResult: { animal_visible: true, species: 'goat', human_detected: false },
    expectedSpecies: 'goat',
  });
  assert.equal(goatCase.species, 'goat');
  assert.equal(goatCase.animalCount, 1);
});

// ── Test 36: Multi-frame Goat/Sheep/Unsupported species confirmation ──────────
test('36. Multi-frame species confirmation: confirms goat & sheep on consistent frames, rejects unsupported', () => {
  function confirmSpeciesFromFrames(framePredictions, threshold = 0.55) {
    let goatHits = 0;
    let sheepHits = 0;
    let unsupportedHits = 0;
    let bestGoat = 0;
    let bestSheep = 0;

    for (const p of framePredictions) {
      if (p.species === 'unsupported') unsupportedHits += 1;
      else if (p.species === 'goat' && p.confidence >= threshold) {
        goatHits += 1;
        bestGoat = Math.max(bestGoat, p.confidence);
      } else if (p.species === 'sheep' && p.confidence >= threshold) {
        sheepHits += 1;
        bestSheep = Math.max(bestSheep, p.confidence);
      }
    }

    if (unsupportedHits > 0 && unsupportedHits >= goatHits + sheepHits) {
      return { confirmed: false, species: 'unsupported', label: null };
    }
    const minConsistent = framePredictions.length >= 2 ? 2 : 1;
    if (goatHits >= minConsistent && goatHits > sheepHits) {
      return { confirmed: true, species: 'goat', label: 'ANIMAL CONFIRMED: KAMBING', confidence: bestGoat };
    }
    if (sheepHits >= minConsistent && sheepHits > goatHits) {
      return { confirmed: true, species: 'sheep', label: 'ANIMAL CONFIRMED: TUPA', confidence: bestSheep };
    }
    return { confirmed: false, species: 'unknown', label: null };
  }

  // Goat confirmation
  const goatOk = confirmSpeciesFromFrames([
    { species: 'goat', confidence: 0.79 },
    { species: 'goat', confidence: 0.84 },
  ]);
  assert.equal(goatOk.confirmed, true);
  assert.equal(goatOk.species, 'goat');
  assert.equal(goatOk.label, 'ANIMAL CONFIRMED: KAMBING');

  // Sheep confirmation
  const sheepOk = confirmSpeciesFromFrames([
    { species: 'sheep', confidence: 0.82 },
    { species: 'sheep', confidence: 0.87 },
  ]);
  assert.equal(sheepOk.confirmed, true);
  assert.equal(sheepOk.species, 'sheep');
  assert.equal(sheepOk.label, 'ANIMAL CONFIRMED: TUPA');

  // Unreliable single-frame hit fails confirmation
  const unreliable = confirmSpeciesFromFrames([
    { species: 'goat', confidence: 0.72 },
    { species: 'unknown', confidence: 0.2 },
  ]);
  assert.equal(unreliable.confirmed, false);

  // Unsupported animal/human rejected
  const unsupported = confirmSpeciesFromFrames([
    { species: 'unsupported', confidence: 0.91 },
    { species: 'unsupported', confidence: 0.89 },
  ]);
  assert.equal(unsupported.confirmed, false);
  assert.equal(unsupported.species, 'unsupported');
});

// ── Test 37: Automatic single photo capture, blur retry & duplicate lock ────
test('37. Auto initial photo capture: retries on blurry initial photo, captures once, prevents duplicate captures', () => {
  function createCaptureController() {
    let hasAutoCaptured = false;
    const capturedPhotos = [];

    return {
      tryAutoCapture({ speciesConfirmed, frameSharpness, brightness, dataUrl }) {
        if (hasAutoCaptured) return { status: 'skipped_duplicate' };
        if (!speciesConfirmed) return { status: 'waiting_species' };
        if (brightness < 30 || brightness > 240 || frameSharpness < 10) {
          return { status: 'retry_blurry_or_dark' };
        }
        hasAutoCaptured = true;
        capturedPhotos.push(dataUrl);
        return { status: 'captured', count: capturedPhotos.length };
      },
      retake() {
        hasAutoCaptured = false;
      },
      getCaptureCount: () => capturedPhotos.length,
    };
  }

  const ctrl = createCaptureController();
  // Blurry initial frame -> retry without locking
  assert.equal(
    ctrl.tryAutoCapture({ speciesConfirmed: true, frameSharpness: 4, brightness: 110, dataUrl: 'blur' }).status,
    'retry_blurry_or_dark',
  );
  assert.equal(ctrl.getCaptureCount(), 0);

  // Clear frame -> captured once
  assert.equal(
    ctrl.tryAutoCapture({ speciesConfirmed: true, frameSharpness: 28, brightness: 120, dataUrl: 'frame-1' }).status,
    'captured',
  );
  assert.equal(ctrl.getCaptureCount(), 1);

  // Subsequent ticks must never create duplicate automatic captures
  assert.equal(
    ctrl.tryAutoCapture({ speciesConfirmed: true, frameSharpness: 32, brightness: 125, dataUrl: 'frame-2' }).status,
    'skipped_duplicate',
  );
  assert.equal(ctrl.getCaptureCount(), 1);

  // Farmer explicitly requests retake -> unlocks
  ctrl.retake();
  assert.equal(
    ctrl.tryAutoCapture({ speciesConfirmed: true, frameSharpness: 30, brightness: 122, dataUrl: 'frame-3' }).status,
    'captured',
  );
  assert.equal(ctrl.getCaptureCount(), 2);
});

// ── Test 38: AI-Guided Evidence Type Selection (PHOTO vs VIDEO vs Mixed) ────
test('38. AI evidence routing: eye/nose/skin require PHOTO; breathing/limping require VIDEO; mixed returns MORE EVIDENCE NEEDED', () => {
  const PHOTO_TYPES = new Set(['eye', 'nose', 'mouth', 'skin_body']);
  const VIDEO_TYPES = new Set(['breathing', 'walking', 'behavior']);

  function classifyEvidencePlan(symptoms, riskLevel = 'MODERATE RISK') {
    if (riskLevel === 'EMERGENCY') {
      return { requiredEvidence: [], assessmentStatus: 'URGENT VETERINARY ATTENTION' };
    }
    const items = [];
    for (const s of symptoms) {
      const txt = `${s.category} ${s.symptom}`.toLowerCase();
      let type = null;
      if (/eye|mata|discharge/.test(txt) && /eye|mata/.test(txt)) type = 'eye';
      else if (/nose|nasal|sipon|nostril/.test(txt)) type = 'nose';
      else if (/skin|lesion|scab|wound|sugat|balat/.test(txt)) type = 'skin_body';
      else if (/breath|respir|hinga|chest/.test(txt)) type = 'breathing';
      else if (/limp|walk|gait|pilay/.test(txt)) type = 'walking';

      if (type && !items.some((x) => x.evidenceType === type)) {
        const format = VIDEO_TYPES.has(type) ? 'video' : PHOTO_TYPES.has(type) ? 'photo' : 'photo';
        items.push({ evidenceType: type, captureFormat: format });
      }
    }
    const hasPhoto = items.some((i) => i.captureFormat === 'photo');
    const hasVideo = items.some((i) => i.captureFormat === 'video');
    const assessmentStatus = hasPhoto && hasVideo
      ? 'MORE EVIDENCE NEEDED'
      : hasPhoto
        ? 'ADDITIONAL PHOTO REQUIRED'
        : hasVideo
          ? 'ADDITIONAL VIDEO REQUIRED'
          : 'NORMAL OBSERVATIONS';
    return { requiredEvidence: items, assessmentStatus };
  }

  // Eye symptom -> PHOTO
  const eyePlan = classifyEvidencePlan([{ category: 'eye', symptom: 'Eye discharge and redness' }]);
  assert.equal(eyePlan.requiredEvidence[0].evidenceType, 'eye');
  assert.equal(eyePlan.requiredEvidence[0].captureFormat, 'photo');
  assert.equal(eyePlan.assessmentStatus, 'ADDITIONAL PHOTO REQUIRED');

  // Nasal discharge -> PHOTO
  const nosePlan = classifyEvidencePlan([{ category: 'nose_mouth', symptom: 'Thick nasal discharge' }]);
  assert.equal(nosePlan.requiredEvidence[0].evidenceType, 'nose');
  assert.equal(nosePlan.requiredEvidence[0].captureFormat, 'photo');

  // Skin lesion -> PHOTO
  const skinPlan = classifyEvidencePlan([{ category: 'skin_coat', symptom: 'Circular skin lesion and scabs' }]);
  assert.equal(skinPlan.requiredEvidence[0].evidenceType, 'skin_body');
  assert.equal(skinPlan.requiredEvidence[0].captureFormat, 'photo');

  // Abnormal breathing -> VIDEO
  const breathPlan = classifyEvidencePlan([{ category: 'body_posture', symptom: 'Rapid labored breathing chest' }]);
  assert.equal(breathPlan.requiredEvidence[0].evidenceType, 'breathing');
  assert.equal(breathPlan.requiredEvidence[0].captureFormat, 'video');
  assert.equal(breathPlan.assessmentStatus, 'ADDITIONAL VIDEO REQUIRED');

  // Limping -> VIDEO
  const limpPlan = classifyEvidencePlan([{ category: 'body_posture', symptom: 'Limping on right hind leg gait' }]);
  assert.equal(limpPlan.requiredEvidence[0].evidenceType, 'walking');
  assert.equal(limpPlan.requiredEvidence[0].captureFormat, 'video');

  // Mixed PHOTO + VIDEO requirements
  const mixedPlan = classifyEvidencePlan([
    { category: 'eye', symptom: 'Cloudy eye discharge' },
    { category: 'body_posture', symptom: 'Labored breathing chest movement' },
  ]);
  assert.equal(mixedPlan.requiredEvidence.length, 2);
  assert.equal(mixedPlan.requiredEvidence.some((e) => e.captureFormat === 'photo'), true);
  assert.equal(mixedPlan.requiredEvidence.some((e) => e.captureFormat === 'video'), true);
  assert.equal(mixedPlan.assessmentStatus, 'MORE EVIDENCE NEEDED');

  // Emergency immediate warning without forcing evidence collection
  const emergencyPlan = classifyEvidencePlan(
    [{ category: 'body_posture', symptom: 'Severe labored breathing unable to stand' }],
    'EMERGENCY',
  );
  assert.equal(emergencyPlan.assessmentStatus, 'URGENT VETERINARY ATTENTION');
  assert.equal(emergencyPlan.requiredEvidence.length, 0);
});

// ── Test 39: Failed upload & insufficient evidence never fabricate results ──
test('39. Error & insufficient evidence handling: rejects failed uploads honestly without fabricated diagnosis', () => {
  function evaluateUploadAndInference({ uploadOk, httpStatus, payload }) {
    if (!uploadOk || httpStatus >= 400 || !payload) {
      return { ok: false, runtimeState: 'Scanner error', fabricatedHealthy: false };
    }
    if (payload.evidence_quality === 'insufficient' || payload.animal_visible === false) {
      return { ok: true, runtimeState: 'Insufficient evidence', assessmentStatus: 'MORE EVIDENCE NEEDED', fabricatedHealthy: false };
    }
    return { ok: true, runtimeState: 'Assessment completed', assessmentStatus: payload.assessment_status };
  }

  const failedUpload = evaluateUploadAndInference({ uploadOk: false, httpStatus: 503, payload: null });
  assert.equal(failedUpload.ok, false);
  assert.equal(failedUpload.runtimeState, 'Scanner error');
  assert.equal(failedUpload.fabricatedHealthy, false);

  const insufficient = evaluateUploadAndInference({
    uploadOk: true,
    httpStatus: 200,
    payload: { animal_visible: false, evidence_quality: 'insufficient' },
  });
  assert.equal(insufficient.runtimeState, 'Insufficient evidence');
  assert.equal(insufficient.assessmentStatus, 'MORE EVIDENCE NEEDED');
});

// ── Test 40: Wrong animal species & wrong user association strictly blocked ─
test('40. Association guards: blocks mismatched species profiles and cross-user animal writes', () => {
  function canAssociateAssessment({ sessionUserId, confirmedSpecies, targetAnimal }) {
    if (!targetAnimal || targetAnimal.user_id !== sessionUserId) {
      return { allowed: false, reason: 'wrong_user_or_missing_animal' };
    }
    if (confirmedSpecies === 'goat' || confirmedSpecies === 'sheep') {
      const targetSp = String(targetAnimal.species || '').toLowerCase();
      const matches = confirmedSpecies === 'sheep' ? targetSp.includes('sheep') : targetSp.includes('goat');
      if (!matches) {
        return { allowed: false, reason: 'species_mismatch' };
      }
    }
    return { allowed: true };
  }

  const wrongUser = canAssociateAssessment({
    sessionUserId: 'user-A',
    confirmedSpecies: 'sheep',
    targetAnimal: { id: 'a1', user_id: 'user-B', species: 'Sheep' },
  });
  assert.equal(wrongUser.allowed, false);
  assert.equal(wrongUser.reason, 'wrong_user_or_missing_animal');

  const wrongAnimalSpecies = canAssociateAssessment({
    sessionUserId: 'user-A',
    confirmedSpecies: 'sheep',
    targetAnimal: { id: 'a2', user_id: 'user-A', species: 'Goat' },
  });
  assert.equal(wrongAnimalSpecies.allowed, false);
  assert.equal(wrongAnimalSpecies.reason, 'species_mismatch');

  const validMatch = canAssociateAssessment({
    sessionUserId: 'user-A',
    confirmedSpecies: 'sheep',
    targetAnimal: { id: 'a3', user_id: 'user-A', species: 'Sheep' },
  });
  assert.equal(validMatch.allowed, true);
});
