import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const syncCheckSource = await readFile(new URL('../api/_lib/breedingSyncCheck.ts', import.meta.url), 'utf8');
const compiledSyncCheck = ts.transpileModule(syncCheckSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const syncCheckMod = { exports: {} };
new Function('require', 'module', 'exports', compiledSyncCheck)(
  (name) => { throw new Error(`Unexpected require: ${name}`); },
  syncCheckMod,
  syncCheckMod.exports,
);

const source = await readFile(new URL('../src/lib/breedingWorkflow.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const workflowMod = { exports: {} };
new Function('require', 'module', 'exports', compiled)(
  (name) => {
    if (name === '../../api/_lib/breedingSyncCheck') return syncCheckMod.exports;
    throw new Error(`Unexpected require: ${name}`);
  },
  workflowMod,
  workflowMod.exports,
);
const { isBreedingDue, localDateKey, manilaTodayIso, needsBreedingDueSync } = workflowMod.exports;

test('compares a due date to the farm local calendar date', () => {
  assert.equal(localDateKey(new Date(2026, 9, 8)), '2026-10-08');
  assert.equal(isBreedingDue('Pregnant', '2026-10-08', '2026-10-08'), true);
  assert.equal(isBreedingDue('Pregnant', '2026-10-07', '2026-10-08'), true);
  assert.equal(isBreedingDue('Pregnant', '2026-10-09', '2026-10-08'), false);
});

test('only active pregnancy records with an expected date are due', () => {
  assert.equal(isBreedingDue('Kidded', '2026-10-07', '2026-10-08'), false);
  assert.equal(isBreedingDue('Failed', '2026-10-07', '2026-10-08'), false);
  assert.equal(isBreedingDue('Pregnant', null, '2026-10-08'), false);
  assert.equal(isBreedingDue('Pregnant', undefined, '2026-10-08'), false);
});

test('manilaTodayIso formats Asia/Manila calendar date across UTC midnight boundaries', () => {
  assert.equal(manilaTodayIso(new Date('2026-11-26T15:59:59Z')), '2026-11-26');
  assert.equal(manilaTodayIso(new Date('2026-11-26T16:00:00Z')), '2026-11-27');
});

test('needsBreedingDueSync skips no-op ticks when breeding alerts and read notifications are already synced', () => {
  assert.equal(needsBreedingDueSync({
    todayManila: '2026-11-27',
    dueBreedings: [],
    activeAlerts: [],
    unreadDueNotifications: [],
  }), false);

  // Even if breeding records exist with birth events, archived animals, or already-active matching alerts, no sync is needed
  assert.equal(needsBreedingDueSync({
    todayManila: '2026-11-27',
    dueBreedings: [
      { id: 'b1', user_id: 'u1', animal_id: 'a1', expected_kidding_date: '2026-11-26', status: 'Pregnant' },
      { id: 'b2', user_id: 'u1', animal_id: 'a2', expected_kidding_date: '2026-11-20', status: 'Pregnant' },
      { id: 'b3', user_id: 'u1', animal_id: 'a3', expected_kidding_date: '2026-11-18', status: 'Pregnant' },
    ],
    activeAlerts: [{ breeding_id: 'b1', user_id: 'u1', expected_due_date: '2026-11-26', active: true }],
    unreadDueNotifications: [],
    archivedAnimalIds: new Set(['a3']),
    birthBreedingIds: new Set(['b2']),
  }), false);

  // Needs sync when an eligible due breeding lacks an active alert or an unread breeding_due notification is stale
  assert.equal(needsBreedingDueSync({
    todayManila: '2026-11-27',
    dueBreedings: [
      { id: 'b1', user_id: 'u1', animal_id: 'a1', expected_kidding_date: '2026-11-27', status: 'Pregnant' },
    ],
    activeAlerts: [],
    unreadDueNotifications: [],
  }), true);

  assert.equal(needsBreedingDueSync({
    todayManila: '2026-11-27',
    dueBreedings: [],
    activeAlerts: [],
    unreadDueNotifications: [{ id: 'n1', user_id: 'u1', related_id: 'b1' }],
  }), true);
});
