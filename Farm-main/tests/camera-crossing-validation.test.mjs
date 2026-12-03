import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../api/_lib/cameraCrossingValidation.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { validateCrossings } = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled).toString('base64')
);

const crossing = {
  session_id: '123e4567-e89b-42d3-a456-426614174000',
  event_key: '123e4567-e89b-42d3-a456-426614174001',
  tracking_id: 'T-017',
  animal_type: 'goat',
  direction: 'entry',
  event_type: 'ENTRY',
  crossing_direction: 'bottom-to-top',
  previous_side: 'bottom',
  current_side: 'top',
  previous_centroid: { x: 0.5, y: 0.7 },
  current_centroid: { x: 0.5, y: 0.4 },
  line_y: 0.55,
  crossing_margin: 0.03,
  frame_width: 640,
  frame_height: 480,
  minimum_displacement_px: 16,
  track_state: 'ACTIVE',
  validation_status: 'confirmed',
  confidence: 0.91,
  config_revision: 4,
};

test('accepts a confirmed entry whose gate orientation is bottom-to-top', () => {
  const result = validateCrossings([crossing]);
  assert.equal(result?.length, 1);
  assert.equal(result?.[0].direction, 'entry');
  assert.equal(result?.[0].crossing_direction, 'bottom-to-top');
});

test('rejects a trajectory that only approaches the line', () => {
  const result = validateCrossings([{
    ...crossing,
    current_centroid: { x: 0.5, y: 0.6 },
  }]);
  assert.equal(result, null);
});

test('rejects duplicate event IDs in one batch', () => {
  assert.equal(validateCrossings([crossing, crossing]), null);
});

test('accepts an empty crossings list for live detection frames with no crossings', () => {
  assert.deepEqual(validateCrossings([]), []);
});
