import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('animalQr provides eartag formatting and labeled PNG generator', () => {
  const animalQr = readRepoFile('src/lib/animalQr.ts');

  assert.ok(
    animalQr.includes('export function getAnimalEartagText') &&
      animalQr.includes('export function formatAnimalEartagLabel') &&
      animalQr.includes('export async function buildLabeledAnimalQrDataUrl') &&
      animalQr.includes('formatAnimalEartagLabel(animal).toUpperCase()') &&
      animalQr.includes('animal.tag_id'),
    'animalQr.ts must expose eartag label helpers and render the eartag number onto downloaded QR PNG cards',
  );
});

test('AnimalsPage QR modal, download, and print include the eartag number', () => {
  const animalsPage = readRepoFile('src/pages/AnimalsPage.tsx');

  assert.ok(
    animalsPage.includes('buildLabeledAnimalQrDataUrl(qrAnimal)') &&
      animalsPage.includes('qr-${eartagSlug}${qrAnimal.tag_id}.png') &&
      animalsPage.includes('const eartagLabel = formatAnimalEartagLabel(qrAnimal)') &&
      animalsPage.includes('<span class="eartag-pill">${escapeHtml(eartagLabel)}</span>') &&
      animalsPage.includes('{formatAnimalEartagLabel(qrAnimal)}'),
    'AnimalsPage QR modal, PNG download, and print layout must include the eartag number',
  );
});

test('AnimalQRCardModal preview, PNG download, and print passport card include the eartag number', () => {
  const modal = readRepoFile('src/components/domain/health/AnimalQRCardModal.tsx');

  assert.ok(
    modal.includes('buildLabeledAnimalQrDataUrl(animal)') &&
      modal.includes('AlpasFarm_QR_${eartagSlug}${animal.tag_id}') &&
      modal.includes('<span class="eartag-pill">${escapeHtml(eartagLabel)}</span>') &&
      modal.includes('{eartagLabel} · {animal.tag_id}'),
    'AnimalQRCardModal must include the eartag number in card preview, PNG download, and printed passport card',
  );
});
