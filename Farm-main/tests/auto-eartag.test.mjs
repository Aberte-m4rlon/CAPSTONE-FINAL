import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('animalId.ts exports lowest-unused eartag generator, DB fetcher, and collision retry handling', () => {
  const animalId = readRepoFile('src/lib/animalId.ts');

  assert.ok(
    animalId.includes('export function normalizeEartagNumber(') &&
      animalId.includes('export function generateNextEartagNumber(') &&
      animalId.includes('export async function fetchNextUniqueEartagNumber(') &&
      animalId.includes("if (animal.archived) continue;") &&
      animalId.includes('while (used.has(candidate))') &&
      animalId.includes('autoAssignEartag?: boolean') &&
      animalId.includes('onAutoIncrementEartag?: (newEartag: number) => void') &&
      animalId.includes('idx_animals_user_eartag_number_unique_active'),
    'animalId.ts must compute lowest unused non-archived eartag number, query Supabase, and retry eartag unique conflicts',
  );
});

test('AnimalsPage auto-fills lowest unused eartag number automatically without needing an Auto button', () => {
  const animalsPage = readRepoFile('src/pages/AnimalsPage.tsx');

  assert.ok(
    animalsPage.includes('generateNextEartagNumber(farmData.animals, user?.id)') &&
      animalsPage.includes('fetchNextUniqueEartagNumber(user?.id, farmData.animals)') &&
      animalsPage.includes('eartagManuallyEditedRef') &&
      animalsPage.includes('autoAssignEartag: !eartagManuallyEditedRef.current') &&
      animalsPage.includes('Numero ng Eartag (Auto)') &&
      animalsPage.includes('!animal.archived && animalEartagNumber !== null') &&
      !/\n\s*Auto\s*\n\s*<\/Button>/.test(animalsPage),
    'AnimalsPage must auto-assign lowest unused eartag numbers automatically without requiring an Auto button',
  );
});

test('BreedingPage and BreedingDueAlertCenter auto-assign unused eartag numbers to newborn offspring without an Auto button', () => {
  const breedingPage = readRepoFile('src/pages/BreedingPage.tsx');
  const dueAlerts = readRepoFile('src/components/domain/breeding/BreedingDueAlertCenter.tsx');

  assert.ok(
    breedingPage.includes('generateNextEartagNumber(farmData.animals, user?.id)') &&
      breedingPage.includes('fetchNextUniqueEartagNumber(user?.id, farmData.animals)') &&
      breedingPage.includes('eartag_number: resolvedEartag') &&
      breedingPage.includes('Numero ng Eartag (Auto)') &&
      !/\n\s*Auto\s*\n\s*<\/Button>/.test(breedingPage),
    'BreedingPage offspring registration must auto-assign and save unused eartag numbers without requiring an Auto button',
  );

  assert.ok(
    dueAlerts.includes('fetchNextUniqueEartagNumber(user.id, farmData.animals)') &&
      dueAlerts.includes('.update({ eartag_number: nextEartag })'),
    'BreedingDueAlertCenter must assign unused eartag numbers to birthed newborns',
  );
});
