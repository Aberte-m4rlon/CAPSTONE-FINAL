import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('Offline RPC handlers align with live SQL inventory contracts and write ledger records', () => {
  const offlineStore = readRepoFile('src/lib/offlineStore.ts');

  assert.ok(
    offlineStore.includes("case 'save_inventory_item':") &&
      offlineStore.includes('params.p_inventory_item_id || params.p_id') &&
      offlineStore.includes('snapshot.inventoryTransactions = [tx, ...snapshot.inventoryTransactions]') &&
      offlineStore.includes('inventory_item_id: itemId'),
    'save_inventory_item offline handler must read p_inventory_item_id and record initial/adjustment ledger entry',
  );

  assert.ok(
    offlineStore.includes("case 'record_inventory_stock_in':") &&
      offlineStore.includes('params.p_inventory_item_id || params.p_inventory_id') &&
      offlineStore.includes("type: 'STOCK_IN'"),
    'record_inventory_stock_in offline handler must read p_inventory_item_id and append STOCK_IN transaction',
  );

  assert.ok(
    offlineStore.includes("case 'record_inventory_transaction':") &&
      offlineStore.includes('params.p_type || params.p_transaction_type') &&
      offlineStore.includes("rawType === 'STOCK_IN' || rawType === 'ADJUSTMENT_IN' || rawType === 'RETURN'"),
    'record_inventory_transaction offline handler must subtract stock for CONSUMPTION/REMOVAL/ADJUSTMENT_OUT',
  );

  assert.ok(
    offlineStore.includes("case 'administer_medication_treatment':") &&
      offlineStore.includes('snapshot.inventoryUsage = [') &&
      offlineStore.includes('snapshot.inventoryTransactions = [') &&
      offlineStore.includes("usage_id: usageId") &&
      offlineStore.includes("transaction_id: txId"),
    'administer_medication_treatment offline handler must update stock, usage, and transaction ledgers',
  );
});

test('VaccinationsPage skips expired/out-of-stock auto-picks and deducts atomically via CONSUMPTION RPC', () => {
  const vaccinationsPage = readRepoFile('src/pages/VaccinationsPage.tsx');

  assert.ok(
    vaccinationsPage.includes('Number(i.quantity) > 0 && (!i.expiry_date || i.expiry_date >= todayStr)') &&
      vaccinationsPage.includes("supabase.rpc('record_inventory_transaction'") &&
      vaccinationsPage.includes("p_type: 'CONSUMPTION'") &&
      !vaccinationsPage.includes("type: 'STOCK_OUT'"),
    'VaccinationsPage must only auto-select in-stock non-expired vaccines and deduct atomically with CONSUMPTION type',
  );
});

test('MedicationTreatmentModal excludes archived inventory and guards against expired medicines', () => {
  const modal = readRepoFile('src/components/domain/health/MedicationTreatmentModal.tsx');

  assert.ok(
    modal.includes(".is('archived_at', null)") &&
      modal.includes('!isItemExpired(item)') &&
      modal.includes('disabled={isOut || expired}') &&
      modal.includes('Expired na ang gamot na ito'),
    'MedicationTreatmentModal must filter out archived rows, skip expired prefill picks, and disable expired options',
  );
});

test('InventoryPage aligns KPI tabs, handles legacy STOCK_OUT totals, validates forms, and protects stock actions', () => {
  const inventoryPage = readRepoFile('src/pages/InventoryPage.tsx');

  assert.equal(
    (inventoryPage.match(/<style>/g) || []).length,
    1,
    'InventoryPage must consolidate its inline styles into a single <style> block',
  );
  assert.ok(
    inventoryPage.includes('Kabuuang nagamit:') && !inventoryPage.includes('Nagamit ngayong buwan:'),
    'Mobile card label must match totalConsumed wording',
  );
  assert.ok(
    inventoryPage.includes("txSign(type: InventoryTransaction['type'] | 'STOCK_OUT')") &&
      inventoryPage.includes("txType === 'CONSUMPTION' || txType === 'STOCK_OUT'") &&
      inventoryPage.includes('defaultUnitForCategory(') &&
      inventoryPage.includes('unitLocked') &&
      inventoryPage.includes('isItemExpired(consumeItem)') &&
      inventoryPage.includes("setRemoveReason(itemStat.status === 'Expired' ? 'Expired' : '')") &&
      inventoryPage.includes('e.purchase_date =') &&
      inventoryPage.includes('e.expiry_date =') &&
      inventoryPage.includes('setMoreDetailsOpen(true)'),
    'InventoryPage must handle legacy STOCK_OUT history, lock units on stock > 0 edits, block expired consumption, auto-default Expired removal reason, and validate optional detail dates/costs',
  );
});
