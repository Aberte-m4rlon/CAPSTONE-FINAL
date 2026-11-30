import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('AppHeader logout asks for confirmation before signing out', () => {
  const header = readRepoFile('src/components/layout/AppHeader.tsx');
  assert.ok(
    header.includes("import { ConfirmDialog } from '../ui/Modal'") &&
    header.includes('const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false)'),
    'AppHeader must render the shared confirm dialog with its own open state',
  );
  assert.ok(
    header.includes('setLogoutConfirmOpen(true)') &&
    !header.includes('onClick={handleSignOut}'),
    'the profile logout button must open the confirmation instead of signing out immediately',
  );
  assert.ok(
    header.includes('title="Mag-logout ka na ba?"') &&
    header.includes('Sigurado ka bang gusto mong lumabas sa account mo?') &&
    header.includes('confirmLabel="Oo, mag-logout"') &&
    header.includes('loading={signingOut}'),
    'the confirmation must ask the user and show sign-out progress',
  );
  assert.ok(
    header.includes('setLogoutConfirmOpen(false);') &&
    header.includes('await signOut();'),
    'sign-out must only run after the confirmation is accepted',
  );
});

test('Admin Console logout also uses the shared confirmation dialog', () => {
  const admin = readRepoFile('src/pages/AdminPage.tsx');
  assert.ok(
    admin.includes('const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false)') &&
    admin.includes('const handleAdminSignOut = async () => {') &&
    admin.includes('onClick={() => setLogoutConfirmOpen(true)}'),
    'admin settings logout must open a confirmation first',
  );
  assert.ok(
    admin.includes('title="Mag-logout ka na ba?"') &&
    admin.includes('Sigurado ka bang gusto mong lumabas sa Admin Console?') &&
    admin.includes('onConfirm={() => { void handleAdminSignOut(); }}'),
    'admin logout confirmation must call the guarded sign-out handler',
  );
  assert.ok(
    !admin.includes('void signOut().then(() => navigate(\'/login\', { replace: true }))'),
    'admin logout must not bypass the confirmation dialog',
  );
});
