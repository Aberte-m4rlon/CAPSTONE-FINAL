import { useState, useMemo, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useFarmData } from '../lib/useFarmData';
import { isAnimalActive } from '../lib/animalLifecycle';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useToast } from '../components/ui/Toast';
import { Modal, ModalHeader, ModalBody, ModalFooter, ConfirmDialog } from '../components/ui/Modal';
import { Button } from '../components/ui/Button';
import { FormField, Input, Select } from '../components/ui/Input';
import { EmptyState } from '../components/ui/EmptyState';
import { ExportMenuButton } from '../components/ui/ExportMenuButton';
import { Badge } from '../components/ui/Badge';
import { FilterToolbar, FilterSearch, FilterSelect } from '../components/FilterToolbar';
import { GoatIcon } from '../components/layout/GoatIcon';
import {
  Plus,
  Pencil,
  Trash2,
  History,
  TrendingDown,
  TrendingUp,
  PackageX,
  Package,
  PawPrint,
  Pill,
  Wrench,
  AlertTriangle,
  Baby,
  Scale,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Layers,
  Heart,
  DollarSign,
} from 'lucide-react';
import { inventoryStatus, formatDate, ageLabel } from '../lib/analytics';
import { isItemExpired } from '../lib/inventoryOperations';
import { createNotification } from '../lib/recommendations';
import type { InventoryItem, InventoryCategory, InventoryTransaction } from '../types';

// ─── helpers ─────────────────────────────────────────────────────────────────

function txSign(type: InventoryTransaction['type'] | 'STOCK_OUT'): '+' | '-' {
  return type === 'STOCK_IN' || type === 'ADJUSTMENT_IN' || type === 'RETURN' ? '+' : '-';
}

function txColor(type: InventoryTransaction['type'] | 'STOCK_OUT'): string {
  return txSign(type) === '+' ? '#16A34A' : '#EF4444';
}

function txLabel(type: InventoryTransaction['type'] | 'STOCK_OUT'): string {
  const map: Record<string, string> = {
    STOCK_IN: 'Pumasok (Stock In)',
    CONSUMPTION: 'Nagamit (Consumed)',
    STOCK_OUT: 'Nagamit (Bakuna)',
    REMOVAL: 'Tinanggal (Removed)',
    ADJUSTMENT_IN: 'Idinagdag (Adjustment +)',
    ADJUSTMENT_OUT: 'Ibiniwas (Adjustment −)',
    RETURN: 'Ibinalik (Returned)',
  };
  return map[type] ?? String(type);
}

function farmerInventoryStatus(status: ReturnType<typeof inventoryStatus>): string {
  switch (status.status) {
    case 'Expired': return 'Paso na';
    case 'Out of Stock': return 'Ubos na';
    case 'Expiring Soon': return status.daysToExpiry === 0 ? 'Mapapaso ngayon' : `Mapapaso sa ${status.daysToExpiry} araw`;
    case 'Low Stock': return 'Kaunti na';
    default: return 'Sapat pa';
  }
}

/** Calculate totals for one item from its transactions */
function itemTotals(itemId: string, txs: InventoryTransaction[]) {
  const mine = txs.filter((t) => t.inventory_item_id === itemId);
  let totalAdded = 0, totalConsumed = 0, totalRemoved = 0, totalAdjNet = 0;
  for (const t of mine) {
    const txType = String(t.type);
    if (txType === 'STOCK_IN' || txType === 'RETURN') totalAdded += t.quantity;
    else if (txType === 'CONSUMPTION' || txType === 'STOCK_OUT') totalConsumed += t.quantity;
    else if (txType === 'REMOVAL') totalRemoved += t.quantity;
    else if (txType === 'ADJUSTMENT_IN') totalAdjNet += t.quantity;
    else if (txType === 'ADJUSTMENT_OUT') totalAdjNet -= t.quantity;
  }
  return { totalAdded, totalConsumed, totalRemoved, totalAdjNet };
}

function defaultUnitForCategory(category: InventoryCategory): string {
  switch (category) {
    case 'Medicine':
    case 'Vitamins':
    case 'Supplements':
    case 'Supplement':
    case 'Dewormer':
      return 'ml';
    case 'Vaccines':
    case 'Vaccine':
      return 'dosis';
    case 'Supplies':
    case 'Equipment':
    case 'Tools':
    case 'Other':
      return 'pcs';
    default:
      return 'pcs';
  }
}

function getAgeMonths(dob: string | null | undefined): number | null {
  if (!dob) return null;
  const birth = new Date(dob);
  if (isNaN(birth.getTime())) return null;
  const now = new Date();
  const months = (now.getFullYear() - birth.getFullYear()) * 12 + (now.getMonth() - birth.getMonth());
  return months >= 0 ? months : 0;
}

const emptyForm = {
  name: '',
  category: 'Medicine' as InventoryCategory,
  quantity: '',
  unit: 'ml',
  minimum_stock: '',
  purchase_date: '',
  expiry_date: '',
  supplier: '',
  cost: '',
  notes: '',
};

// ─── Component ────────────────────────────────────────────────────────────────

export function InventoryPage() {
  const farmData = useFarmData();
  const { user, profile } = useAuth();
  const isSuperAdmin = profile?.role === 'super_admin';
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const warningDays = farmData.settings?.expiry_warning_days ?? 15;
  // Legacy feed rows stay in Supabase for historical integrity, but are no longer
  // part of current inventory workflows or stock summaries.
  const operationalInventory = useMemo(
    () => farmData.inventory.filter((item) => !/^feed$/i.test((item.category || '').trim())),
    [farmData.inventory],
  );
  const operationalItemIds = useMemo(() => new Set(operationalInventory.map((item) => item.id)), [operationalInventory]);
  const allTx = useMemo(
    () => farmData.inventoryTransactions.filter((transaction) => operationalItemIds.has(transaction.inventory_item_id)),
    [farmData.inventoryTransactions, operationalItemIds],
  );

  // Active view tab: 'all' | 'livestock' | 'health' | 'equipment'
  const [activeTab, setActiveTab] = useState<'all' | 'livestock' | 'health' | 'equipment' | 'financials'>('all');

  // ── Add/Edit modal ──
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [unitTouched, setUnitTouched] = useState(false);
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<InventoryItem | null>(null);

  // ── Filters ──
  const [fCategory, setFCategory] = useState('All');
  const [fStatus, setFStatus] = useState('All');
  const [search, setSearch] = useState('');

  // ── Consume modal ──
  const [consumeOpen, setConsumeOpen] = useState(false);
  const [consumeItem, setConsumeItem] = useState<InventoryItem | null>(null);
  const [consumeQty, setConsumeQty] = useState('');
  const [consumeReason, setConsumeReason] = useState('');
  const [consumeAnimalId, setConsumeAnimalId] = useState('');
  const [consumeSaving, setConsumeSaving] = useState(false);

  // ── Stock-in modal ──
  const [stockInOpen, setStockInOpen] = useState(false);
  const [stockInItem, setStockInItem] = useState<InventoryItem | null>(null);
  const [stockInQty, setStockInQty] = useState('');
  const [stockInCost, setStockInCost] = useState('');
  const [stockInSupplier, setStockInSupplier] = useState('');
  const [stockInDate, setStockInDate] = useState(new Date().toISOString().split('T')[0]);
  const [stockInNotes, setStockInNotes] = useState('');
  const [stockInSaving, setStockInSaving] = useState(false);

  // ── Remove modal ──
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeItem, setRemoveItem] = useState<InventoryItem | null>(null);
  const [removeQty, setRemoveQty] = useState('');
  const [removeReason, setRemoveReason] = useState('');
  const [removeNotes, setRemoveNotes] = useState('');
  const [removeSaving, setRemoveSaving] = useState(false);

  // ── History modal ──
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyItem, setHistoryItem] = useState<InventoryItem | null>(null);

  // ── Dynamic livestock metrics from saved animal and breeding records ────────
  const activeAnimals = useMemo(() => {
    return farmData.animals.filter(isAnimalActive);
  }, [farmData.animals]);

  const livestockMetrics = useMemo(() => {
    const total = activeAnimals.length;
    const goats = activeAnimals.filter((a) => (a.species || '').toLowerCase() === 'goat').length;
    const sheep = activeAnimals.filter((a) => (a.species || '').toLowerCase() === 'sheep').length;

    const male = activeAnimals.filter((a) => a.sex === 'Male').length;
    const female = activeAnimals.filter((a) => a.sex === 'Female').length;

    let young = 0;
    let adult = 0;
    for (const a of activeAnimals) {
      const m = getAgeMonths(a.date_of_birth);
      if (m !== null) {
        if (m < 12) young++;
        else adult++;
      } else {
        if (a.weight_kg !== null && a.weight_kg < 20) young++;
        else adult++;
      }
    }

    // Pregnant animals
    const pregnant = activeAnimals.filter((a) => {
      if (a.breeding_status === 'Pregnant') return true;
      return farmData.breedingRecords.some((r) => r.animal_id === a.id && r.status === 'Pregnant');
    }).length;

    // Breeding ready females (age >= 8 months or weight >= 25kg, not pregnant)
    const breedingFemales = activeAnimals.filter((a) => {
      if (a.sex !== 'Female' || a.breeding_status === 'Pregnant') return false;
      const m = getAgeMonths(a.date_of_birth);
      return (m !== null && m >= 8) || (a.weight_kg !== null && a.weight_kg >= 25);
    }).length;

    // Breeding males (mature males >= 8 months or weight >= 30kg)
    const breedingMales = activeAnimals.filter((a) => {
      if (a.sex !== 'Male') return false;
      const m = getAgeMonths(a.date_of_birth);
      return (m !== null && m >= 8) || (a.weight_kg !== null && a.weight_kg >= 30);
    }).length;

    // Expected kidding count from active pregnant breeding records
    const expectedKidding = farmData.breedingRecords.filter(
      (r) => r.status === 'Pregnant' && r.expected_kidding_date,
    ).length;

    return {
      total,
      goats,
      sheep,
      male,
      female,
      young,
      adult,
      pregnant,
      notPregnant: Math.max(0, female - pregnant),
      breedingFemales,
      breedingMales,
      expectedKidding,
    };
  }, [activeAnimals, farmData.breedingRecords]);

  const healthSuppliesStats = useMemo(() => {
    const healthItems = operationalInventory.filter((i) => {
      const c = (i.category || '').toLowerCase();
      return (
        c === 'medicine' ||
        c === 'vaccines' ||
        c === 'vitamins' ||
        c === 'supplements' ||
        c.includes('med') ||
        c.includes('vacc') ||
        c.includes('vit')
      );
    });
    const medsCount = healthItems.filter((i) => (i.category || '').toLowerCase().includes('med')).length;
    const vaxCount = healthItems.filter((i) => (i.category || '').toLowerCase().includes('vacc')).length;
    const suppCount = healthItems.filter((i) => {
      const c = (i.category || '').toLowerCase();
      return c.includes('vit') || c.includes('supp');
    }).length;
    const totalUnits = healthItems.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
    return {
      itemCount: healthItems.length,
      medsCount,
      vaxCount,
      suppCount,
      totalUnits,
    };
  }, [operationalInventory]);

  const equipmentToolsStats = useMemo(() => {
    const items = operationalInventory.filter((i) => {
      const c = (i.category || '').toLowerCase();
      return (
        c === 'equipment' ||
        c === 'tools' ||
        c === 'supplies' ||
        c === 'supply' ||
        c.includes('equip') ||
        c.includes('tool')
      );
    });
    const equipCount = items.filter((i) => (i.category || '').toLowerCase().includes('equip')).length;
    const toolsCount = items.filter((i) => (i.category || '').toLowerCase().includes('tool')).length;
    const suppliesCount = items.filter((i) => {
      const c = (i.category || '').toLowerCase();
      return c === 'supplies' || c === 'supply';
    }).length;
    const totalUnits = items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
    return {
      itemCount: items.length,
      equipCount,
      toolsCount,
      suppliesCount,
      totalUnits,
    };
  }, [operationalInventory]);

  // ── Filtered Physical Inventory list ────────────────────────────────────────
  const filtered = useMemo(() => {
    return operationalInventory
      .filter((i) => {
        const c = (i.category || '').toLowerCase();
        if (activeTab === 'health') {
          return (
            c === 'medicine' ||
            c === 'medicines' ||
            c === 'vaccine' ||
            c === 'vaccines' ||
            c === 'vitamins' ||
            c === 'vitamin' ||
            c === 'supplement' ||
            c === 'supplements' ||
            c === 'dewormer' ||
            c.includes('med') ||
            c.includes('vacc') ||
            c.includes('vit')
          );
        }
        if (activeTab === 'equipment') {
          return (
            c === 'equipment' ||
            c === 'tools' ||
            c === 'supplies' ||
            c === 'supply' ||
            c.includes('equip') ||
            c.includes('tool')
          );
        }
        return true;
      })
      .filter((i) => fCategory === 'All' || i.category === fCategory)
      .filter((i) => {
        if (fStatus === 'All') return true;
        const s = inventoryStatus(i, warningDays);
        return s.status === fStatus;
      })
      .filter(
        (i) =>
          !search ||
          i.name.toLowerCase().includes(search.toLowerCase()) ||
          (i.supplier ?? '').toLowerCase().includes(search.toLowerCase()),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [operationalInventory, activeTab, fCategory, fStatus, search, warningDays]);

  // ── Financial and stock summary ─────────────────────────────────────────────
  const summary = useMemo(() => {
    const inv = operationalInventory;
    const warningDaysLocal = warningDays;
    const lowStock = inv.filter((i) => inventoryStatus(i, warningDaysLocal).status === 'Low Stock').length;
    const outOfStock = inv.filter((i) => inventoryStatus(i, warningDaysLocal).status === 'Out of Stock').length;
    const expiring = inv.filter((i) => inventoryStatus(i, warningDaysLocal).status === 'Expiring Soon').length;
    const expired = inv.filter((i) => inventoryStatus(i, warningDaysLocal).status === 'Expired').length;

    const isConsumptionTx = (t: InventoryTransaction) => {
      const txType = String(t.type);
      return txType === 'CONSUMPTION' || txType === 'STOCK_OUT';
    };

    const totalConsumed = allTx.filter(isConsumptionTx).reduce((s, t) => s + t.quantity, 0);

    // Time boundaries
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    const weekAgo = new Date(now);
    weekAgo.setDate(weekAgo.getDate() - 7);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const consumedToday = allTx
      .filter((t) => isConsumptionTx(t) && t.created_at.startsWith(todayStr))
      .reduce((s, t) => s + t.quantity, 0);

    const consumedWeek = allTx
      .filter((t) => isConsumptionTx(t) && new Date(t.created_at) >= weekAgo)
      .reduce((s, t) => s + t.quantity, 0);

    const consumedMonth = allTx
      .filter((t) => isConsumptionTx(t) && new Date(t.created_at) >= monthStart)
      .reduce((s, t) => s + t.quantity, 0);

    const addedMonth = allTx
      .filter((t) => (t.type === 'STOCK_IN' || t.type === 'RETURN') && new Date(t.created_at) >= monthStart)
      .reduce((s, t) => s + t.quantity, 0);

    // Spend transactions (only STOCK_IN represents purchases, not RETURN)
    const spendTx = allTx.filter((t) => t.type === 'STOCK_IN');
    const totalSpent = spendTx.reduce((s, t) => s + t.quantity * (Number(t.cost_per_unit) || 0), 0);
    const spentThisMonth = spendTx
      .filter((t) => new Date(t.created_at) >= monthStart)
      .reduce((s, t) => s + t.quantity * (Number(t.cost_per_unit) || 0), 0);
    const spentThisWeek = spendTx
      .filter((t) => new Date(t.created_at) >= weekAgo)
      .reduce((s, t) => s + t.quantity * (Number(t.cost_per_unit) || 0), 0);
    const spentToday = spendTx
      .filter((t) => t.created_at.startsWith(todayStr))
      .reduce((s, t) => s + t.quantity * (Number(t.cost_per_unit) || 0), 0);

    const totalSpentFallback =
      totalSpent === 0
        ? inv.reduce((s, i) => s + (Number(i.cost) || 0) * (Number(i.quantity) || 0), 0)
        : totalSpent;

    const consumedTx = allTx.filter(isConsumptionTx);
    const totalConsumedValue = consumedTx.reduce((s, t) => s + t.quantity * (Number(t.cost_per_unit) || 0), 0);
    const consumedValueMonth = consumedTx
      .filter((t) => new Date(t.created_at) >= monthStart)
      .reduce((s, t) => s + t.quantity * (Number(t.cost_per_unit) || 0), 0);

    const currentInventoryValue = inv.reduce((s, i) => s + Number(i.quantity) * (Number(i.cost) || 0), 0);

    const byCategory: Record<string, number> = {};
    for (const t of spendTx) {
      const item = inv.find((i) => i.id === t.inventory_item_id);
      const cat = item?.category ?? 'Other';
      byCategory[cat] = (byCategory[cat] || 0) + t.quantity * (Number(t.cost_per_unit) || 0);
    }

    return {
      totalItems: inv.length,
      lowStock,
      outOfStock,
      expiring,
      expired,
      totalValue: currentInventoryValue,
      totalConsumed,
      consumedToday,
      consumedWeek,
      consumedMonth,
      addedMonth,
      totalSpent: totalSpentFallback,
      spentThisMonth,
      spentThisWeek,
      spentToday,
      totalConsumedValue,
      consumedValueMonth,
      currentInventoryValue,
      byCategory,
    };
  }, [operationalInventory, allTx, warningDays]);

  // ── Core transaction helper ─────────────────────────────────────────────────
  const recordTransaction = async (
    item: InventoryItem,
    type: InventoryTransaction['type'],
    qty: number,
    reason: string | null,
    notes: string | null,
    costPerUnit?: number | null,
    referenceType?: string | null,
    referenceId?: string | null,
  ): Promise<{ newStock: number } | null> => {
    if (!user) return null;
    if (!isSuperAdmin && item.user_id !== user.id) {
      toast('Walang pahintulot sa gamit na ito sa imbentaryo.', 'danger');
      return null;
    }
    const { data, error } = await supabase.rpc('record_inventory_transaction', {
      p_user_id: item.user_id,
      p_inventory_item_id: item.id,
      p_type: type,
      p_quantity: qty,
      p_reason: reason || null,
      p_notes: notes || null,
      p_cost_per_unit: costPerUnit ?? item.cost ?? null,
      p_reference_type: referenceType ?? null,
      p_reference_id: referenceId ?? null,
    });
    if (error) throw error;
    if (!data?.success) throw new Error('Hindi nakumpirma ang inventory transaction.');
    return { newStock: Number(data.new_stock) };
  };

  // ── Consume (Usage) ─────────────────────────────────────────────────────────
  const openConsume = (item: InventoryItem) => {
    setConsumeItem(item);
    setConsumeQty('');
    setConsumeReason('');
    setConsumeAnimalId('');
    setConsumeOpen(true);
  };

  const handleConsumeStock = async () => {
    if (!consumeItem || consumeSaving || !user) return;
    if (!isSuperAdmin && consumeItem.user_id !== user.id) {
      toast('Walang pahintulot sa gamit na ito.', 'danger');
      return;
    }
    if (isItemExpired(consumeItem)) {
      toast('Paso na ang item na ito. Gamitin ang "Bawasan ang Stock (Expired)" sa halip na itala bilang nagamit.', 'danger');
      return;
    }

    const qty = Number(consumeQty);
    if (!consumeQty || isNaN(qty) || qty <= 0) {
      toast('Maglagay ng wastong dami.', 'danger');
      return;
    }
    if (qty > Number(consumeItem.quantity)) {
      toast(`Kulang ang stock (${consumeItem.quantity} ${consumeItem.unit} lamang ang natitira).`, 'danger');
      return;
    }
    setConsumeSaving(true);
    try {
      const targetAnimal = consumeAnimalId ? farmData.animals.find((a) => a.id === consumeAnimalId) : null;
      if (consumeAnimalId && (!targetAnimal || (!isSuperAdmin && targetAnimal.user_id !== user.id))) {
        toast('Walang pahintulot sa napiling alaga.', 'danger');
        setConsumeSaving(false);
        return;
      }

      const txNotes = targetAnimal
        ? `Ginamit para kay ${targetAnimal.tag_id} (${targetAnimal.name || 'Walang Pangalan'})`
        : null;

      const result = await recordTransaction(
        consumeItem,
        'CONSUMPTION',
        qty,
        consumeReason || 'Usage',
        txNotes,
        null,
        targetAnimal ? 'animal' : null,
        targetAnimal ? targetAnimal.id : null,
      );
      if (!result) {
        setConsumeSaving(false);
        return;
      }

      const notifyStockThreshold = async (itemObj: InventoryItem, newQty: number, detailNote: string) => {
        const nextStatus = inventoryStatus({ ...itemObj, quantity: newQty }, warningDays);
        if (nextStatus.status === 'OK') return;
        const todayStr = new Date().toISOString().slice(0, 10);
        const eventKey = `inv_${itemObj.id}_${nextStatus.status.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${todayStr}`;
        await createNotification(
          user?.id ?? '',
          'Inventory',
          `${itemObj.name}: ${nextStatus.label}`,
          `${detailNote} Natitirang stock: ${newQty} ${itemObj.unit}${Number(itemObj.minimum_stock) > 0 ? ` (Minimum: ${itemObj.minimum_stock} ${itemObj.unit})` : ''}.`,
          nextStatus.status === 'Out of Stock' || nextStatus.status === 'Expired' ? 'Critical' : 'Warning',
          '/inventory',
          eventKey,
        );
      };

      await notifyStockThreshold(consumeItem, result.newStock, `Nagamit: ${qty} ${consumeItem.unit}.`);

      toast(`Naitala: −${qty} ${consumeItem.unit} ng ${consumeItem.name}. Natitira: ${result.newStock} ${consumeItem.unit}.`, 'success');
      setConsumeOpen(false);
      farmData.refresh();
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : 'Hindi naitala ang paggamit ng gamit. Suriin ang dami at subukan muli.', 'danger');
    } finally {
      setConsumeSaving(false);
    }
  };

  // ── Stock-in ────────────────────────────────────────────────────────────────
  const openStockIn = (item: InventoryItem) => {
    setStockInItem(item);
    setStockInQty('');
    setStockInCost('');
    setStockInSupplier(item.supplier ?? '');
    setStockInDate(new Date().toISOString().split('T')[0]);
    setStockInNotes('');
    setStockInOpen(true);
  };

  const handleStockIn = async () => {
    if (!stockInItem || stockInSaving || !user) return;
    if (!isSuperAdmin && stockInItem.user_id !== user.id) {
      toast('Walang pahintulot sa gamit na ito.', 'danger');
      return;
    }
    const qty = Number(stockInQty);
    if (!stockInQty || isNaN(qty) || qty <= 0) {
      toast('Maglagay ng wastong dami.', 'danger');
      return;
    }
    if (stockInCost !== '' && (isNaN(Number(stockInCost)) || Number(stockInCost) < 0)) {
      toast('Hindi maaaring negatibo ang halaga ng bilihin.', 'danger');
      return;
    }
    const todayIso = new Date().toISOString().split('T')[0];
    if (stockInDate && stockInDate > todayIso) {
      toast('Hindi maaaring nasa hinaharap ang petsa natanggap.', 'danger');
      return;
    }
    setStockInSaving(true);
    try {
      const costPerUnit = stockInCost ? Number(stockInCost) / qty : stockInItem.cost;
      const notes = [
        stockInSupplier ? `Supplier: ${stockInSupplier}` : '',
        stockInDate ? `Date: ${stockInDate}` : '',
        stockInNotes,
      ].filter(Boolean).join(' | ') || null;

      const { data, error } = await supabase.rpc('record_inventory_stock_in', {
        p_user_id: stockInItem.user_id,
        p_inventory_item_id: stockInItem.id,
        p_quantity: qty,
        p_reason: 'Stock replenishment',
        p_notes: notes,
        p_cost_per_unit: costPerUnit ?? null,
        p_supplier: stockInSupplier || null,
        p_purchase_date: stockInDate || null,
      });
      if (error) throw error;
      if (!data?.success) throw new Error('Hindi nakumpirma ang pagpasok ng stock at history nito.');
      const newStock = Number(data.new_stock);

      toast(`Naidagdag ang ${qty} ${stockInItem.unit} sa ${stockInItem.name}. Bagong stock: ${newStock} ${stockInItem.unit}.`, 'success');
      setStockInOpen(false);
      farmData.refresh();
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : 'Hindi nadagdag ang stock. Suriin ang dami at subukan muli.', 'danger');
    } finally {
      setStockInSaving(false);
    }
  };

  // ── Remove (spoilage/loss) ──────────────────────────────────────────────────
  const openRemove = (item: InventoryItem) => {
    setRemoveItem(item);
    setRemoveQty('');
    const itemStat = inventoryStatus(item, warningDays);
    setRemoveReason(itemStat.status === 'Expired' ? 'Expired' : '');
    setRemoveNotes('');
    setRemoveOpen(true);
  };

  const handleRemove = async () => {
    if (!removeItem || removeSaving) return;
    if (Number(removeItem.quantity) <= 0) {
      toast('Walang natitirang stock na maaaring ibawas.', 'danger');
      return;
    }
    const qty = Number(removeQty);
    if (!removeQty || isNaN(qty) || qty <= 0) {
      toast('Maglagay ng wastong dami.', 'danger');
      return;
    }
    if (qty > Number(removeItem.quantity)) {
      toast(`Hindi maaaring magbawas ng higit sa natitirang stock (${removeItem.quantity} ${removeItem.unit}).`, 'danger');
      return;
    }
    if (!removeReason.trim()) {
      toast('Pumili o magbigay ng dahilan sa pagbawas.', 'danger');
      return;
    }
    setRemoveSaving(true);
    try {
      const result = await recordTransaction(removeItem, 'REMOVAL', qty, removeReason, removeNotes || null);
      if (!result) {
        setRemoveSaving(false);
        return;
      }
      const remStatus = inventoryStatus({ ...removeItem, quantity: result.newStock }, warningDays);
      if (remStatus.status !== 'OK') {
        const todayStr = new Date().toISOString().slice(0, 10);
        void createNotification(
          user?.id ?? '',
          'Inventory',
          `${removeItem.name}: ${remStatus.label}`,
          `Nabawas (${removeReason}): ${qty} ${removeItem.unit}. Natitirang stock: ${result.newStock} ${removeItem.unit}.`,
          remStatus.status === 'Out of Stock' || remStatus.status === 'Expired' ? 'Critical' : 'Warning',
          '/inventory',
          `inv_${removeItem.id}_${remStatus.status.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${todayStr}`,
        ).catch(() => {});
      }
      toast(`Nabawas ang ${qty} ${removeItem.unit} mula sa ${removeItem.name}. Natitira: ${result.newStock} ${removeItem.unit}.`, 'success');
      setRemoveOpen(false);
      farmData.refresh();
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : 'Hindi naitala ang bawas sa stock. Suriin ang dami at subukan muli.', 'danger');
    } finally {
      setRemoveSaving(false);
    }
  };

  // ── History modal ───────────────────────────────────────────────────────────
  const openHistory = (item: InventoryItem) => {
    setHistoryItem(item);
    setHistoryOpen(true);
  };

  const historyTx = useMemo(
    () =>
      historyItem
        ? [...allTx.filter((t) => t.inventory_item_id === historyItem.id)].sort(
            (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
          )
        : [],
    [historyItem, allTx],
  );

  // ── Add/Edit item ───────────────────────────────────────────────────────────
  const openAdd = () => {
    setEditing(null);
    setForm(emptyForm);
    setUnitTouched(false);
    setMoreDetailsOpen(false);
    setErrors({});
    setModalOpen(true);
  };

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const q = params.get('q');
    if (q !== null) {
      setActiveTab('all');
      setSearch(q);
    }
    if (params.get('action') === 'add') {
      openAdd();
      navigate(location.pathname, { replace: true });
    }
  }, [location.search]);

  const openEdit = (item: InventoryItem) => {
    setEditing(item);
    setForm({
      name: item.name,
      category: item.category,
      quantity: String(item.quantity),
      unit: item.unit,
      minimum_stock: String(item.minimum_stock),
      purchase_date: item.purchase_date ?? '',
      expiry_date: item.expiry_date ?? '',
      supplier: item.supplier ?? '',
      cost: item.cost !== null && item.cost !== undefined ? String(item.cost) : '',
      notes: item.notes ?? '',
    });
    setUnitTouched(true);
    setMoreDetailsOpen(false);
    setErrors({});
    setModalOpen(true);
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = 'Pangalan ng item ay kailangan.';
    if (form.quantity === '' || isNaN(Number(form.quantity)) || Number(form.quantity) < 0)
      e.quantity = 'Wastong dami ay kailangan.';
    if (!form.unit.trim()) e.unit = 'Sukat o yunit ay kailangan.';
    if (form.minimum_stock !== '' && (isNaN(Number(form.minimum_stock)) || Number(form.minimum_stock) < 0))
      e.minimum_stock = 'Hindi maaaring negatibo ang minimum na stock.';
    if (form.cost !== '' && (isNaN(Number(form.cost)) || Number(form.cost) < 0))
      e.cost = 'Hindi maaaring negatibo ang presyo.';
    const todayIso = new Date().toISOString().split('T')[0];
    if (form.purchase_date && form.purchase_date > todayIso)
      e.purchase_date = 'Hindi maaaring nasa hinaharap ang petsa ng pagbili.';
    if (form.purchase_date && form.expiry_date && form.expiry_date < form.purchase_date)
      e.expiry_date = 'Hindi maaaring mas maaga ang expiration kaysa petsa ng pagbili.';
    if (e.minimum_stock || e.cost || e.purchase_date || e.expiry_date) {
      setMoreDetailsOpen(true);
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async () => {
    if (!validate() || !user) return;
    setSaving(true);
    try {
      if (editing) {
        if (!isSuperAdmin && editing.user_id !== user.id) {
          toast('Walang pahintulot na i-edit ang gamit na ito.', 'danger');
          return;
        }
      }

      const { data, error } = await supabase.rpc('save_inventory_item', {
        p_user_id: editing?.user_id ?? user.id,
        p_inventory_item_id: editing?.id ?? null,
        p_name: form.name.trim(),
        p_category: form.category,
        p_quantity: Number(form.quantity),
        p_unit: form.unit.trim() || defaultUnitForCategory(form.category),
        p_minimum_stock: Number(form.minimum_stock) || 0,
        p_purchase_date: form.purchase_date || null,
        p_expiry_date: form.expiry_date || null,
        p_supplier: form.supplier.trim() || null,
        p_cost: form.cost !== '' ? Number(form.cost) : null,
        p_notes: form.notes.trim() || null,
      });
      if (error) throw error;
      if (!data?.success) throw new Error('Hindi nakumpirma ang pag-save ng item at stock history.');

      const savedUnit = form.unit.trim() || defaultUnitForCategory(form.category);
      const savedItemCheck = inventoryStatus(
        {
          id: String(data.inventory_item_id || editing?.id || form.name),
          name: form.name.trim(),
          category: form.category,
          quantity: Number(form.quantity),
          unit: savedUnit,
          minimum_stock: Number(form.minimum_stock) || 0,
          expiry_date: form.expiry_date || null,
        } as InventoryItem,
        warningDays,
      );
      if (savedItemCheck.status !== 'OK') {
        const todayStr = new Date().toISOString().slice(0, 10);
        const itemRef = String(data.inventory_item_id || editing?.id || form.name.trim().toLowerCase().replace(/\s+/g, '_'));
        void createNotification(
          editing?.user_id ?? user.id,
          'Inventory',
          `${form.name.trim()}: ${savedItemCheck.label}`,
          `Na-update ang stock (${form.quantity} ${savedUnit}, Minimum: ${Number(form.minimum_stock) || 0}).`,
          savedItemCheck.status === 'Out of Stock' || savedItemCheck.status === 'Expired' ? 'Critical' : 'Warning',
          '/inventory',
          `inv_${itemRef}_${savedItemCheck.status.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${todayStr}`,
        ).catch(() => {});
      }

      toast(editing ? 'Matagumpay na na-update ang gamit sa imbentaryo.' : 'Matagumpay na naidagdag sa imbentaryo.', 'success');

      setModalOpen(false);
      farmData.refresh();
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : 'Hindi na-save ang gamit. Suriin ang impormasyon at subukan muli.', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete || !user) return;
    try {
      let invDel = supabase.from('inventory').update({
        archived_at: new Date().toISOString(), archived_by: user.id,
      }).eq('id', confirmDelete.id);
      if (!isSuperAdmin) {
        invDel = invDel.eq('user_id', user.id);
      }
      const { error } = await invDel;
      if (error) throw error;
      toast('In-archive ang item. Nananatili ang stock at transaction history; maaari itong ibalik sa Archived Records.', 'success');
      setConfirmDelete(null);
      farmData.refresh();
    } catch {
      toast('Hindi ma-archive ang item.', 'danger');
    }
  };

  // ─── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="inv-page-root" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <style>{`
        .gen-inv-grid {
          display: grid !important;
          grid-template-columns: repeat(5, minmax(0, 1fr)) !important;
          gap: 10px !important;
        }
        .gen-inv-grid .kpi-card {
          padding: 10px 12px;
        }
        .gen-inv-grid .kpi-top {
          margin-bottom: 4px;
        }
        .gen-inv-grid .kpi-value {
          font-size: 22px;
          line-height: 1.15;
        }
        .gen-inv-grid .kpi-delta {
          font-size: 11px;
          margin-top: 2px;
        }
        .inventory-table-desktop {
          max-height: calc(100vh - 380px);
          min-height: 200px;
          overflow-y: auto;
        }
        .inventory-table-desktop thead th {
          position: sticky;
          top: 0;
          z-index: 2;
          background: var(--alpafarm-surface, #ffffff);
        }
        .inventory-mobile-cards {
          max-height: calc(100dvh - 340px);
          overflow-y: auto;
          padding-right: 4px;
        }
        @media (max-width: 1199px) {
          .gen-inv-grid {
            grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
            gap: 8px !important;
          }
        }
        @media (max-width: 767px) {
          .inv-page-root .dashboard-stats.stats-grid.gen-inv-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            gap: 6px !important;
          }
          .inv-page-root .gen-inv-grid > .kpi-card {
            padding: 8px 10px !important;
            min-width: 0 !important;
            min-height: 0 !important;
            border-radius: 14px !important;
          }
          .inv-page-root .gen-inv-grid > .kpi-card:last-child {
            grid-column: 1 / -1 !important;
          }
          .gen-inv-grid .kpi-top {
            flex-direction: row !important;
            align-items: center !important;
            justify-content: space-between !important;
            gap: 6px !important;
            margin-bottom: 2px !important;
          }
          .gen-inv-grid .kpi-icon {
            width: 26px !important;
            height: 26px !important;
            flex-shrink: 0 !important;
          }
          .gen-inv-grid .kpi-value {
            font-size: 17px !important;
            line-height: 1.15 !important;
          }
          .gen-inv-grid .kpi-label {
            font-size: 10px !important;
            white-space: nowrap !important;
            overflow: hidden !important;
            text-overflow: ellipsis !important;
          }
          .gen-inv-grid .kpi-delta {
            display: none !important;
          }
          .inventory-mobile-cards {
            max-height: calc(100dvh - 320px);
          }
          .inv-tabs-bar {
            display: grid !important;
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            width: 100% !important;
            gap: 5px !important;
            padding: 5px !important;
            border-radius: 14px !important;
          }
          .inv-tabs-bar > button {
            justify-content: center !important;
            width: 100% !important;
            padding: 7px 8px !important;
            font-size: 12px !important;
            border-radius: 10px !important;
          }
          .inv-tabs-bar > button:last-child {
            grid-column: 1 / -1 !important;
          }
        }
      `}</style>
      {/* ── Page Header ── */}
      <header className="alerts-header-card" style={{ marginBottom: 0 }}>
        <div>
          <h1 style={{ fontSize: 21, fontWeight: 850, margin: 0, letterSpacing: '-0.3px', color: 'var(--alpafarm-text)' }}>
            Gamot at Gamit
          </h1>
          <p style={{ color: 'var(--alpafarm-text-secondary)', fontSize: 12.5, marginTop: 3, marginBottom: 0 }}>
            Mga bakuna, gamot, kagamitan, at suplay para sa mga kambing at tupa.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="alerts-actions-grid">
          <ExportMenuButton
            disabled={filtered.length === 0}
            label="I-download"
            getExportData={() => ({
              title: 'Imbentaryo ng Gamot at Gamit',
              subtitle: `${filtered.length} aytem`,
              fileName: `alpasfarm-imbentaryo-${new Date().toISOString().slice(0, 10)}`,
              headers: ['Pangalan', 'Kategorya', 'Dami', 'Sukat', 'Min. Stock', 'Expiry Date', 'Supplier'],
              rows: filtered.map((item) => [
                item.name,
                item.category,
                item.quantity,
                item.unit,
                item.minimum_stock,
                item.expiry_date || '—',
                item.supplier || '—',
              ]),
            })}
          />
          <button
            type="button"
            className="alpas-btn alpas-btn-primary"
            onClick={openAdd}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', fontSize: 12.5, fontWeight: 700 }}
          >
            <Plus size={15} />
            Magdagdag ng Gamit
          </button>
        </div>
      </header>

      {/* ── Main Inventory Overview (Top 5 Cards) ── */}
      <div>
        <div style={{ fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px', color: 'var(--alpafarm-text-secondary)', marginBottom: 8 }}>
          Mahahalagang Tala ng Bukid
        </div>
        <div className="dashboard-stats stats-grid gen-inv-grid">
          {/* 1. Livestock */}
          <div className="kpi-card" onClick={() => setActiveTab('livestock')} style={{ cursor: 'pointer' }}>
            <div className="kpi-top">
              <div className="kpi-icon green">
                <Layers size={18} />
              </div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--alpafarm-text-secondary)' }}>Alagang Hayop</span>
            </div>
            <div className="kpi-value">{livestockMetrics.total}</div>
            <div className="kpi-label">Kambing at Tupa</div>
            <div className="kpi-delta up" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span>{livestockMetrics.goats} kambing · {livestockMetrics.sheep} tupa</span>
            </div>
          </div>

          {/* 2. Health Supplies */}
          <div className="kpi-card" onClick={() => { setActiveTab('health'); setFCategory('All'); setFStatus('All'); }} style={{ cursor: 'pointer' }}>
            <div className="kpi-top">
              <div className="kpi-icon green">
                <Pill size={18} />
              </div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--alpafarm-text-secondary)' }}>Gamot at Bakuna</span>
            </div>
            <div className="kpi-value">{healthSuppliesStats.itemCount} <span style={{ fontSize: 14 }}>uri</span></div>
            <div className="kpi-label">Kalusugan at Gamot</div>
            <div className="kpi-delta up">
              {healthSuppliesStats.medsCount} gamot · {healthSuppliesStats.vaxCount} bakuna{healthSuppliesStats.suppCount > 0 ? ` · ${healthSuppliesStats.suppCount} bitamina` : ''}
            </div>
          </div>

          {/* 4. Farm Supplies */}
          <div className="kpi-card" onClick={() => { setActiveTab('equipment'); setFCategory('Supplies'); setFStatus('All'); }} style={{ cursor: 'pointer' }}>
            <div className="kpi-top">
              <div className="kpi-icon blue">
                <Package size={18} />
              </div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--alpafarm-text-secondary)' }}>Suplay</span>
            </div>
            <div className="kpi-value">{equipmentToolsStats.suppliesCount} <span style={{ fontSize: 14 }}>uri</span></div>
            <div className="kpi-label">Suplay para sa Alaga</div>
            <div className="kpi-delta up">
              Mga kailangang suplay
            </div>
          </div>

          {/* 5. Equipment */}
          <div className="kpi-card" onClick={() => { setActiveTab('equipment'); setFCategory('All'); setFStatus('All'); }} style={{ cursor: 'pointer' }}>
            <div className="kpi-top">
              <div className="kpi-icon blue">
                <Wrench size={18} />
              </div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--alpafarm-text-secondary)' }}>Kagamitan</span>
            </div>
            <div className="kpi-value">{equipmentToolsStats.equipCount + equipmentToolsStats.toolsCount} <span style={{ fontSize: 14 }}>gamit</span></div>
            <div className="kpi-label">Gamit sa Bukid</div>
            <div className="kpi-delta up">
              {equipmentToolsStats.equipCount} kagamitan · {equipmentToolsStats.toolsCount} tools
            </div>
          </div>

          {/* 6. Low Stock */}
          <div className="kpi-card" onClick={() => { setActiveTab('all'); setFCategory('All'); setFStatus('Low Stock'); }} style={{ cursor: 'pointer' }}>
            <div className="kpi-top">
              <div className="kpi-icon red" style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#EF4444' }}>
                <AlertTriangle size={18} />
              </div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: '#EF4444' }}>Paubos na Stock</span>
            </div>
            <div className="kpi-value" style={{ color: summary.lowStock > 0 ? '#EF4444' : undefined }}>
              {summary.lowStock} <span style={{ fontSize: 14 }}>item</span>
            </div>
            <div className="kpi-label">Kailangang Restock</div>
            <div className="kpi-delta down">
              Mababang antas ng imbentaryo
            </div>
          </div>
        </div>
      </div>

      {/* ── Active Alerts Strip ── */}
      {(summary.lowStock > 0 || summary.expired > 0 || summary.expiring > 0) && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: 12,
            background: 'var(--neu-surface, var(--color-surface, #FFFFFF))',
            border: '1px solid var(--neu-border-light, var(--color-border, #E2E8F0))',
            boxShadow: 'var(--neu-shadow-card)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 13, color: 'var(--alpafarm-text, #0F172A)' }}>
              <AlertTriangle size={16} color="#F59E0B" />
              Mga Alerto sa Bukid:
            </div>

            {summary.lowStock > 0 && (
              <span
                onClick={() => { setActiveTab('all'); setFStatus('Low Stock'); }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 8,
                  background: 'rgba(245, 158, 11, 0.12)',
                  color: '#D97706',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <PackageX size={14} />
                {summary.lowStock} Mababang Stock sa Supplies
              </span>
            )}

            {summary.expired > 0 && (
              <span
                onClick={() => { setActiveTab('all'); setFStatus('Expired'); }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 8,
                  background: 'rgba(239, 68, 68, 0.12)',
                  color: '#DC2626',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <AlertTriangle size={14} />
                {summary.expired} Expired na Gamot o Gamit
              </span>
            )}

            {summary.expiring > 0 && (
              <span
                onClick={() => { setActiveTab('all'); setFStatus('Expiring Soon'); }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 8,
                  background: 'rgba(245, 158, 11, 0.12)',
                  color: '#D97706',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <History size={14} />
                {summary.expiring} Malapit Nang Mag-expire
              </span>
            )}
          </div>
        </div>
      )}

      {/* ── Category Quick Filter Tabs ── */}
      <div
        className="inv-tabs-bar"
        style={{
          display: 'inline-flex',
          gap: 6,
          flexWrap: 'wrap',
          padding: 6,
          borderRadius: 18,
          background: 'var(--neu-surface-soft, var(--alpafarm-surface-raised))',
          boxShadow: 'var(--neu-shadow-inset)',
          border: '1px solid var(--neu-border-light, var(--alpafarm-border))',
          width: 'fit-content',
          maxWidth: '100%',
        }}
      >
        {[
          { key: 'all', label: 'Lahat', icon: <Layers size={15} /> },
          { key: 'livestock', label: `Kambing at Tupa (${livestockMetrics.total})`, icon: <PawPrint size={15} /> },
          { key: 'health', label: 'Gamot', icon: <Pill size={15} /> },
          { key: 'equipment', label: 'Kagamitan', icon: <Wrench size={15} /> },
          { key: 'financials', label: 'Gastos', icon: <DollarSign size={15} /> },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key as typeof activeTab)}
            className={activeTab === tab.key ? 'alpas-btn alpas-btn-primary' : 'alpas-btn alpas-btn-secondary'}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 14px',
              borderRadius: 13,
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* ══════════════════════════════════════════════════════════════════════════
          SECTION 1B: ALAGANG HAYOP (Kambing at Tupa Overview & Roster)
          ══════════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'livestock' && (
        <div className="card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <PawPrint size={20} color="#238B45" />
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--color-text-primary, #0F172A)' }}>
                  Bilang at Kalagayan ng mga Alaga ({livestockMetrics.total})
                </h3>
              </div>
              <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--color-text-secondary, #64748B)' }}>
                Aktibong kambing at tupa sa bukid mula sa iyong nakatalang listahan ng hayop.
              </p>
            </div>
            <button
              type="button"
              className="alpas-btn alpas-btn-secondary"
              onClick={() => navigate('/animals')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', fontSize: 12.5, fontWeight: 700 }}
            >
              Pumunta sa Mga Hayop <ArrowRight size={14} />
            </button>
          </div>

          <div className="dashboard-stats stats-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 16 }}>
            <div className="kpi-card" style={{ padding: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--alpafarm-text-secondary)' }}>Espesye</div>
              <div style={{ fontSize: 19, fontWeight: 850, color: 'var(--alpafarm-text)', marginTop: 2 }}>{livestockMetrics.goats} / {livestockMetrics.sheep}</div>
              <div style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)' }}>Kambing · Tupa</div>
            </div>
            <div className="kpi-card" style={{ padding: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--alpafarm-text-secondary)' }}>Kasarian</div>
              <div style={{ fontSize: 19, fontWeight: 850, color: 'var(--alpafarm-text)', marginTop: 2 }}>{livestockMetrics.female} / {livestockMetrics.male}</div>
              <div style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)' }}>Babae · Lalaki</div>
            </div>
            <div className="kpi-card" style={{ padding: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--alpafarm-text-secondary)' }}>Gulang</div>
              <div style={{ fontSize: 19, fontWeight: 850, color: 'var(--alpafarm-text)', marginTop: 2 }}>{livestockMetrics.adult} / {livestockMetrics.young}</div>
              <div style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)' }}>Adult · Bata</div>
            </div>
            <div className="kpi-card" style={{ padding: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--alpafarm-text-secondary)' }}>Pagpaparami</div>
              <div style={{ fontSize: 19, fontWeight: 850, color: 'var(--alpafarm-text)', marginTop: 2 }}>{livestockMetrics.pregnant} buntis</div>
              <div style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)' }}>{livestockMetrics.breedingFemales} handang inahin · {livestockMetrics.expectedKidding} expected</div>
            </div>
          </div>

          {activeAnimals.length === 0 ? (
            <EmptyState
              icon={<PawPrint size={32} />}
              title="Wala pang aktibong alaga sa bukid"
              description="Magdagdag ng kambing o tupa sa Mga Hayop upang makita rito ang kanilang listahan."
            />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
              {activeAnimals.slice(0, 60).map((animal) => (
                <button
                  key={animal.id}
                  type="button"
                  className="inventory-mobile-card"
                  onClick={() => navigate(`/animals/${animal.id}`)}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 12px', textAlign: 'left', cursor: 'pointer', width: '100%' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <span style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--alpafarm-success-soft, #DCFCE7)', color: 'var(--alpafarm-primary-strong, #075B35)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <GoatIcon size={18} color="currentColor" />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 750, fontSize: 13.5, color: 'var(--alpafarm-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {animal.name || animal.tag_id}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)' }}>
                        {animal.species === 'Goat' ? 'Kambing' : 'Tupa'} · {animal.eartag_number ? `Eartag ${animal.eartag_number}` : animal.tag_id}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--alpafarm-text-secondary)' }}>
                        {animal.date_of_birth ? ageLabel(animal.date_of_birth) : 'Walang edad'} · {animal.weight_kg ? `${animal.weight_kg} kg` : 'Walang timbang'}
                      </div>
                    </div>
                  </div>
                  <ArrowRight size={15} style={{ flexShrink: 0, color: 'var(--alpafarm-text-secondary)' }} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════
          SECTION 2: FARM STOCKS & RESOURCES (Gamot, Kagamitan, Supplies)
          ══════════════════════════════════════════════════════════════════════════ */}
      {(activeTab === 'all' || activeTab === 'health' || activeTab === 'equipment') && (
        <div className="card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Package size={20} color="#238B45" />
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--color-text-primary, #0F172A)' }}>
                  Imbentaryo ng mga Gamit at Supplies (Farm Stocks & Resources)
                </h3>
              </div>
              <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--color-text-secondary, #64748B)' }}>
                Gamot, bakuna, kagamitan, at iba pang kasangkapan para sa pagpapatakbo ng bukid.
              </p>
            </div>
          </div>

          {/* Filters */}
          <FilterToolbar>
            <FilterSearch placeholder="Hanapin ang pangalan ng gamit o supplier..." value={search} onChange={setSearch} />
            <FilterSelect
              value={fCategory}
              onChange={setFCategory}
              options={[
                { value: 'All', label: 'Lahat ng gamit' },
                { value: 'Medicine', label: 'Gamot' },
                { value: 'Vaccines', label: 'Bakuna' },
                { value: 'Vitamins', label: 'Bitamina' },
                { value: 'Supplements', label: 'Suplemento' },
                { value: 'Supplies', label: 'Supply' },
                { value: 'Equipment', label: 'Kagamitan' },
                { value: 'Tools', label: 'Kasangkapan' },
                { value: 'Other', label: 'Iba pa' },
              ]}
              ariaLabel="Uri ng gamit"
            />
            <FilterSelect
              value={fStatus}
              onChange={setFStatus}
              options={[
                { value: 'All', label: 'Lahat ng kalagayan' },
                { value: 'OK', label: 'Sapat pa' },
                { value: 'Low Stock', label: 'Kaunti na' },
                { value: 'Out of Stock', label: 'Ubos na' },
                { value: 'Expiring Soon', label: 'Malapit nang mapaso' },
                { value: 'Expired', label: 'Paso na' },
              ]}
              ariaLabel="Kalagayan ng stock"
            />
          </FilterToolbar>

          {/* Physical Inventory Table */}
          {filtered.length === 0 ? (
            <EmptyState
              icon={<Package size={32} />}
              title="Walang natagpuang gamit o supply"
              description="Magdagdag ng gamot o kagamitan upang masubaybayan ang stock at paggamit."
            />
          ) : (
            <>
            <div className="table-wrap inventory-table-desktop" style={{ overflowX: 'auto' }}>
              <table className="data-table" style={{ width: '100%', tableLayout: 'auto' }}>
                <thead>
                  <tr>
                    <th>Gamit</th>
                    <th>Stock</th>
                    <th>Status</th>
                    <th>Halaga / Expire</th>
                    <th style={{ textAlign: 'right' }}>Mga Aksyon</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((i) => {
                    const s = inventoryStatus(i, warningDays);
                    const tots = itemTotals(i.id, allTx);
                    const value = Number(i.quantity) * (Number(i.cost) || 0);
                    return (
                      <tr key={i.id}>
                        <td style={{ minWidth: 160 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--alpafarm-text, #0F172A)' }}>
                              {i.name}
                            </span>
                            <span
                              className="badge"
                              style={{
                                background: 'var(--alpafarm-surface-soft, #F1F5F9)',
                                border: '1px solid var(--alpafarm-border, #E2E8F0)',
                                color: 'var(--alpafarm-text-secondary, #475569)',
                                fontSize: 10,
                                padding: '2px 7px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {i.category}
                            </span>
                          </div>
                          {i.supplier && (
                            <div style={{ fontSize: 11, color: 'var(--alpafarm-text-secondary, #64748B)', marginTop: 2 }}>
                              {i.supplier}
                            </div>
                          )}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <div
                            style={{
                              fontWeight: 800,
                              fontSize: 14,
                              color:
                                Number(i.quantity) <= 0
                                  ? '#EF4444'
                                  : Number(i.quantity) <= Number(i.minimum_stock)
                                  ? '#F59E0B'
                                  : 'var(--alpafarm-text, #0F172A)',
                            }}
                          >
                            {Number(i.quantity).toFixed(Number.isInteger(Number(i.quantity)) ? 0 : 1)} {i.unit}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--alpafarm-text-secondary, #64748B)', marginTop: 2 }}>
                            Min: {i.minimum_stock} {i.unit}
                            {tots.totalConsumed > 0 ? ` · Nagamit: ${tots.totalConsumed.toFixed(Number.isInteger(tots.totalConsumed) ? 0 : 1)} ${i.unit}` : ''}
                          </div>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <span
                            className={`badge badge-${
                              s.color === 'green'
                                ? 'green'
                                : s.color === 'orange'
                                ? 'orange'
                                : s.color === 'red'
                                ? 'red'
                                : 'gray'
                            }`}
                            style={{ whiteSpace: 'nowrap' }}
                          >
                            {farmerInventoryStatus(s)}
                          </span>
                        </td>
                        <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 700, color: 'var(--alpafarm-text, #0F172A)' }}>
                            {value > 0 ? `₱${value.toLocaleString('en-PH', { maximumFractionDigits: 0 })}` : '—'}
                          </div>
                          {i.expiry_date && (
                            <div style={{ fontSize: 11, color: 'var(--alpafarm-text-secondary, #64748B)', marginTop: 2 }}>
                              Exp: {formatDate(i.expiry_date)}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="row-actions" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap', gap: 5 }}>
                            {[
                              { fn: () => openConsume(i), title: 'Itala ang nagamit (Gamitin)', color: '#EF4444', bg: 'rgba(239,68,68,0.1)', icon: <TrendingDown size={15} /> },
                              { fn: () => openStockIn(i), title: 'Dagdagan ang stock', color: 'var(--alpafarm-primary-strong, #16A34A)', bg: 'var(--alpafarm-success-soft, rgba(22,163,74,0.12))', icon: <TrendingUp size={15} /> },
                              { fn: () => openRemove(i), title: 'Tapon / Bawas (Spoilage)', color: '#D97706', bg: 'rgba(245,158,11,0.12)', icon: <PackageX size={15} /> },
                              { fn: () => openHistory(i), title: 'Kasaysayan ng stock', color: 'var(--alpafarm-text, #334155)', bg: 'var(--alpafarm-surface-soft, rgba(15,23,42,0.06))', icon: <History size={15} /> },
                              { fn: () => openEdit(i), title: 'I-edit', color: 'var(--alpafarm-text, #334155)', bg: 'var(--alpafarm-surface-soft, rgba(15,23,42,0.06))', icon: <Pencil size={15} /> },
                              { fn: () => setConfirmDelete(i), title: 'Burahin', color: '#EF4444', bg: 'rgba(239,68,68,0.1)', icon: <Trash2 size={15} /> },
                            ].map((act, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={act.fn}
                                title={act.title}
                                aria-label={act.title}
                                style={{
                                  width: 30,
                                  height: 30,
                                  padding: 0,
                                  border: 'none',
                                  borderRadius: 8,
                                  background: act.bg,
                                  color: act.color,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0,
                                  cursor: 'pointer',
                                }}
                              >
                                {act.icon}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="inventory-mobile-cards">
              {filtered.map((i) => {
                const status = inventoryStatus(i, warningDays);
                const totals = itemTotals(i.id, allTx);
                const value = Number(i.quantity) * (Number(i.cost) || 0);
                return (
                  <article className="inventory-mobile-card" key={i.id}>
                    <div className="inventory-mobile-card-heading">
                      <div><strong>{i.name}</strong><span>{i.category}{i.supplier ? ` · ${i.supplier}` : ''}</span></div>
                      <span className={`inventory-mobile-status is-${status.color}`}>{farmerInventoryStatus(status)}</span>
                    </div>
                    <div className="inventory-mobile-stock">
                      <strong>{Number(i.quantity).toFixed(Number.isInteger(Number(i.quantity)) ? 0 : 1)} {i.unit}</strong>
                      <span>Kasalukuyang stock</span>
                    </div>
                    <div className="inventory-mobile-details">
                      <span>Kabuuang nagamit: {totals.totalConsumed > 0 ? `${totals.totalConsumed} ${i.unit}` : 'Wala'}</span>
                      <span>Minimum na stock: {i.minimum_stock} {i.unit}</span>
                      <span>Petsa ng pag-expire: {formatDate(i.expiry_date)}</span>
                      {value > 0 && <span>Tinatayang halaga: ₱{value.toLocaleString('en-PH', { maximumFractionDigits: 0 })}</span>}
                    </div>
                    <div className="inventory-mobile-actions">
                      <Button variant="primary" size="sm" onClick={() => openConsume(i)} leftIcon={<TrendingDown size={14} />}>Gamitin</Button>
                      <Button variant="secondary" size="sm" onClick={() => openStockIn(i)} leftIcon={<TrendingUp size={14} />}>Dagdag stock</Button>
                      <details className="compact-actions-menu">
                        <summary>Iba pa</summary>
                        <div className="animal-actions-menu-items">
                          <button onClick={() => openRemove(i)}><PackageX size={15} /> Itala ang tapon o bawas</button>
                          <button onClick={() => openHistory(i)}><History size={15} /> Tingnan ang kasaysayan</button>
                          <button onClick={() => openEdit(i)}><Pencil size={15} /> I-edit</button>
                          <button onClick={() => setConfirmDelete(i)}><Trash2 size={15} /> Burahin</button>
                        </div>
                      </details>
                    </div>
                  </article>
                );
              })}
            </div>
            </>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════
          SECTION 3: INVENTORY FINANCIALS & USAGE (Gastos at Paggamit)
          ══════════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'financials' && (
        <div className="card" style={{ padding: 18 }}>
          <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            <DollarSign size={16} color="#238B45" />
            Gastos at halaga ng imbentaryo
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 12, marginBottom: 12 }} className="inv-main-expense">
            {[
              { label: 'Kabuuang Binili (Total Purchased)', value: summary.totalSpent, color: 'var(--alpafarm-primary-strong, #176B35)' },
              { label: 'Kabuuang Nagamit (Total Consumed)', value: summary.totalConsumedValue, color: 'var(--alpafarm-text-secondary, #50645A)' },
              { label: 'Kasalukuyang Halaga (Stock Asset Value)', value: summary.currentInventoryValue, color: 'var(--alpafarm-primary, #238B45)' },
            ].map((e) => (
              <div
                key={e.label}
                style={{
                  padding: '14px 16px',
                  borderRadius: 16,
                  background: 'var(--neu-surface-soft, var(--color-surface-elevated, #F8FAFC))',
                  boxShadow: 'var(--neu-shadow-inset)',
                  border: '1px solid var(--neu-border-subtle, var(--color-border, #E2E8F0))',
                }}
              >
                <div style={{ fontSize: 11, color: 'var(--alpafarm-text-secondary, #64748B)', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 6 }}>
                  {e.label}
                </div>
                <div style={{ fontSize: 18, fontWeight: 900, color: e.color }}>
                  ₱{e.value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 10 }} className="inv-expense-grid">
            {[
              { label: 'Ngayong Araw', value: summary.spentToday },
              { label: 'Ngayong Linggo', value: summary.spentThisWeek },
              { label: 'Ngayong Buwan', value: summary.spentThisMonth },
              { label: 'Kabuuang Gastos', value: summary.totalSpent },
            ].map((e) => (
              <div
                key={e.label}
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--color-surface-elevated, #F8FAFC)',
                  border: '1px solid var(--color-border, #E2E8F0)',
                }}
              >
                <div style={{ fontSize: 10, color: 'var(--color-text-secondary, #64748B)', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 3 }}>
                  {e.label}
                </div>
                <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--color-text-primary, #0F172A)' }}>
                  ₱{e.value.toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Add/Edit Modal ── */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} size="md">
        <ModalHeader
          title={editing ? 'I-edit ang gamit sa bukid' : 'Magdagdag ng gamit sa bukid'}
          onClose={() => setModalOpen(false)}
        />
        <ModalBody>
          {(() => {
            const unitLocked = Boolean(editing && (Number(editing.quantity) > 0 || Number(form.quantity) > 0));
            const todayIso = new Date().toISOString().split('T')[0];
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="modal-form-grid-2">
                  <FormField label="Pangalan ng gamit" required error={errors.name}>
                    <Input
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="Hal. pampurga, bitamina, first aid kit"
                    />
                  </FormField>

                  <FormField label="Uri ng gamit">
                    <Select
                      value={form.category}
                      onChange={(e) => {
                        const nextCat = e.target.value as InventoryCategory;
                        setForm((prev) => ({
                          ...prev,
                          category: nextCat,
                          unit: !editing && !unitTouched ? defaultUnitForCategory(nextCat) : prev.unit,
                        }));
                      }}
                      options={[
                        { value: 'Medicine', label: 'Gamot' },
                        { value: 'Vaccines', label: 'Bakuna' },
                        { value: 'Vitamins', label: 'Bitamina' },
                        { value: 'Supplements', label: 'Suplemento' },
                        { value: 'Supplies', label: 'Pang-araw-araw na gamit' },
                        { value: 'Equipment', label: 'Kagamitan' },
                        { value: 'Tools', label: 'Kasangkapan' },
                        { value: 'Other', label: 'Iba pa' },
                      ]}
                    />
                  </FormField>
                </div>

                <div className="modal-form-grid-2">
                  <FormField label="Dami" required error={errors.quantity}>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.quantity}
                      onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                      placeholder="Hal. 50"
                    />
                  </FormField>

                  <FormField
                    label="Sukat o yunit"
                    required
                    error={errors.unit}
                    hint={unitLocked ? 'Hindi maaaring palitan ang yunit habang may natitirang stock.' : undefined}
                  >
                    <Input
                      value={form.unit}
                      disabled={unitLocked}
                      onChange={(e) => {
                        setUnitTouched(true);
                        setForm({ ...form, unit: e.target.value });
                      }}
                      placeholder="Hal. ml, bote, dosis, kg"
                    />
                  </FormField>
                </div>

                <details
                  className="farmer-form-more"
                  open={moreDetailsOpen}
                  onToggle={(e) => setMoreDetailsOpen(e.currentTarget.open)}
                >
                  <summary>Iba pang detalye (opsyonal)</summary>
                  <div className="farmer-form-more-content">
                    <div className="modal-form-grid-2">
                      <FormField label="Paubos na kapag umabot sa" error={errors.minimum_stock}>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          value={form.minimum_stock}
                          onChange={(e) => setForm({ ...form, minimum_stock: e.target.value })}
                          placeholder="Hal. 10"
                        />
                      </FormField>

                      <FormField label="Presyo bawat yunit (₱)" error={errors.cost}>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          value={form.cost}
                          onChange={(e) => setForm({ ...form, cost: e.target.value })}
                          placeholder="Hal. 120"
                        />
                      </FormField>
                    </div>

                    <div className="modal-form-grid-2">
                      <FormField label="Petsa ng pagbili" error={errors.purchase_date}>
                        <Input
                          type="date"
                          max={todayIso}
                          value={form.purchase_date}
                          onChange={(e) => setForm({ ...form, purchase_date: e.target.value })}
                        />
                      </FormField>

                      <FormField label="Petsa ng pag-expire" error={errors.expiry_date}>
                        <Input
                          type="date"
                          min={form.purchase_date || undefined}
                          value={form.expiry_date}
                          onChange={(e) => setForm({ ...form, expiry_date: e.target.value })}
                        />
                      </FormField>
                    </div>

                    <FormField label="Pinagbilhan">
                      <Input
                        value={form.supplier}
                        onChange={(e) => setForm({ ...form, supplier: e.target.value })}
                        placeholder="Hal. tindahan ng agrikultura"
                      />
                    </FormField>

                    <FormField label="Tala">
                      <textarea
                        className="form-textarea"
                        value={form.notes}
                        onChange={(e) => setForm({ ...form, notes: e.target.value })}
                        placeholder="Dagdag na detalye tungkol sa gamit..."
                        style={{ minHeight: 80 }}
                      />
                    </FormField>
                  </div>
                </details>
              </div>
            );
          })()}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setModalOpen(false)}>
            Kanselahin
          </Button>
          <Button variant="primary" onClick={handleSave} loading={saving}>
            {editing ? 'I-save ang Pagbabago' : 'I-save ang Stock'}
          </Button>
        </ModalFooter>
      </Modal>

      {/* ── Consume Modal ── */}
      <Modal open={consumeOpen} onClose={() => setConsumeOpen(false)} size="md">
        <ModalHeader title="Itala ang Nagamit sa Bukid o sa Alaga" onClose={() => setConsumeOpen(false)} />
        <ModalBody>
          {consumeItem && (() => {
            const consumeExpired = isItemExpired(consumeItem);
            const consumeEmpty = Number(consumeItem.quantity) <= 0;
            const consumeQtyNum = Number(consumeQty);
            const consumeExceeds = Boolean(consumeQty && !isNaN(consumeQtyNum) && consumeQtyNum > Number(consumeItem.quantity));
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: 12,
                    background: 'var(--color-surface-elevated, #F8FAFC)',
                    border: '1px solid var(--color-border, #E2E8F0)',
                    fontSize: 13,
                  }}
                >
                  <div style={{ fontWeight: 700, color: 'var(--color-text-primary, #0F172A)' }}>
                    {consumeItem.name}
                  </div>
                  <div style={{ color: 'var(--color-text-secondary, #64748B)', marginTop: 3 }}>
                    Magagamit na stock:{' '}
                    <strong
                      style={{
                        color:
                          consumeEmpty
                            ? '#EF4444'
                            : Number(consumeItem.quantity) <= Number(consumeItem.minimum_stock)
                              ? '#F59E0B'
                              : '#16A34A',
                      }}
                    >
                      {consumeItem.quantity} {consumeItem.unit}
                    </strong>
                  </div>
                </div>

                {(consumeExpired || consumeEmpty) && (
                  <div
                    role="alert"
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.35)',
                      color: '#B91C1C',
                      fontSize: 12.5,
                      fontWeight: 600,
                      lineHeight: 1.45,
                    }}
                  >
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                    <div>
                      {consumeExpired
                        ? `Paso na ang item na ito (${formatDate(consumeItem.expiry_date)}). Gamitin ang "Bawasan ang Stock" at piliin ang dahilan na Expired sa halip na itala bilang nagamit.`
                        : 'Ubos na ang stock ng item na ito. Magdagdag muna ng stock bago magtala ng paggamit.'}
                    </div>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                  <FormField
                    label="Dami ng Nagamit"
                    required
                    error={
                      consumeExceeds
                        ? `Lumalampas sa stock (${consumeItem.quantity} ${consumeItem.unit})`
                        : undefined
                    }
                  >
                    <Input
                      type="number"
                      step="0.01"
                      min="0.01"
                      max={consumeItem.quantity}
                      disabled={consumeExpired || consumeEmpty}
                      value={consumeQty}
                      onChange={(e) => setConsumeQty(e.target.value)}
                      placeholder={`Max ${consumeItem.quantity}`}
                    />
                  </FormField>

                </div>

                <FormField label="Ginamit Para sa Partikular na Kambing o Tupa (Opsyonal)">
                  <Select
                    value={consumeAnimalId}
                    onChange={(e) => setConsumeAnimalId(e.target.value)}
                    disabled={consumeExpired || consumeEmpty}
                    searchPlaceholder="Maghanap ng pangalan, tag ID, o uri..."
                    options={[
                      { value: '', label: '-- Pangkalahatang Gamit sa Bukid (Hindi para sa partikular na alaga) --' },
                      ...activeAnimals.map((a) => ({
                        value: a.id,
                        label: `${a.tag_id} ${a.name ? `(${a.name})` : ''} — ${a.species === 'Goat' ? 'Kambing' : 'Tupa'}`,
                        searchText: `${a.tag_id} ${a.name || ''} ${a.eartag_number ?? ''} ${a.species}`,
                      })),
                    ]}
                  />
                </FormField>

                <FormField label="Dahilan o Deskripsyon ng Paggamit">
                  <textarea
                    className="form-textarea"
                    disabled={consumeExpired || consumeEmpty}
                    value={consumeReason}
                    onChange={(e) => setConsumeReason(e.target.value)}
                    placeholder="Hal. Pagpupurga, panggagamot, o pagwawasto ng stock..."
                    style={{ minHeight: 80 }}
                  />
                </FormField>
              </div>
            );
          })()}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setConsumeOpen(false)}>
            Kanselahin
          </Button>
          <Button
            variant="danger"
            onClick={handleConsumeStock}
            loading={consumeSaving}
            disabled={
              !consumeItem ||
              isItemExpired(consumeItem) ||
              Number(consumeItem.quantity) <= 0 ||
              !consumeQty ||
              isNaN(Number(consumeQty)) ||
              Number(consumeQty) <= 0 ||
              Number(consumeQty) > Number(consumeItem.quantity)
            }
            leftIcon={<TrendingDown size={14} />}
          >
            Itala ang Nagamit
          </Button>
        </ModalFooter>
      </Modal>

      {/* ── Stock-In Modal ── */}
      <Modal open={stockInOpen} onClose={() => setStockInOpen(false)} size="md">
        <ModalHeader title="Dagdagan ang Stock (Stock In)" onClose={() => setStockInOpen(false)} />
        <ModalBody>
          {stockInItem && (() => {
            const todayIso = new Date().toISOString().split('T')[0];
            const costNeg = stockInCost !== '' && (isNaN(Number(stockInCost)) || Number(stockInCost) < 0);
            const futureDate = Boolean(stockInDate && stockInDate > todayIso);
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: 12,
                    background: 'var(--color-surface-elevated, #F8FAFC)',
                    border: '1px solid var(--color-border, #E2E8F0)',
                    fontSize: 13,
                  }}
                >
                  <div style={{ fontWeight: 700, color: 'var(--color-text-primary, #0F172A)' }}>
                    {stockInItem.name}
                  </div>
                  <div style={{ color: 'var(--color-text-secondary, #64748B)', marginTop: 3 }}>
                    Kasalukuyang stock: <strong>{stockInItem.quantity} {stockInItem.unit}</strong>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                  <FormField
                    label="Dami na Idadagdag"
                    required
                    error={stockInQty && Number(stockInQty) <= 0 ? 'Dapat higit sa 0 ang dami.' : undefined}
                  >
                    <Input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={stockInQty}
                      onChange={(e) => setStockInQty(e.target.value)}
                      placeholder="Hal. 20"
                    />
                  </FormField>

                  <FormField
                    label="Kabuuang Halaga ng Bilihin (₱)"
                    error={costNeg ? 'Hindi maaaring negatibo ang halaga.' : undefined}
                  >
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={stockInCost}
                      onChange={(e) => setStockInCost(e.target.value)}
                      placeholder="Opsyonal"
                    />
                  </FormField>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                  <FormField label="Supplier">
                    <Input
                      value={stockInSupplier}
                      onChange={(e) => setStockInSupplier(e.target.value)}
                      placeholder="Supplier..."
                    />
                  </FormField>

                  <FormField
                    label="Petsa Natanggap"
                    error={futureDate ? 'Hindi maaaring nasa hinaharap ang petsa.' : undefined}
                  >
                    <Input
                      type="date"
                      max={todayIso}
                      value={stockInDate}
                      onChange={(e) => setStockInDate(e.target.value)}
                    />
                  </FormField>
                </div>

                <FormField label="Mga Tala / Notes">
                  <textarea
                    className="form-textarea"
                    value={stockInNotes}
                    onChange={(e) => setStockInNotes(e.target.value)}
                    placeholder="Numero ng resibo, batch number, atbp."
                    style={{ minHeight: 80 }}
                  />
                </FormField>
              </div>
            );
          })()}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setStockInOpen(false)}>
            Kanselahin
          </Button>
          <Button
            variant="primary"
            onClick={handleStockIn}
            loading={stockInSaving}
            disabled={
              !stockInQty ||
              isNaN(Number(stockInQty)) ||
              Number(stockInQty) <= 0 ||
              (stockInCost !== '' && (isNaN(Number(stockInCost)) || Number(stockInCost) < 0)) ||
              Boolean(stockInDate && stockInDate > new Date().toISOString().split('T')[0])
            }
            leftIcon={<TrendingUp size={14} />}
          >
            Dagdagan ang Stock
          </Button>
        </ModalFooter>
      </Modal>

      {/* ── Remove Modal ── */}
      <Modal open={removeOpen} onClose={() => setRemoveOpen(false)} size="md">
        <ModalHeader title="Bawasan ang Stock (Spoilage / Loss)" onClose={() => setRemoveOpen(false)} />
        <ModalBody>
          {removeItem && (() => {
            const removeEmpty = Number(removeItem.quantity) <= 0;
            const removeQtyNum = Number(removeQty);
            const removeExceeds = Boolean(removeQty && !isNaN(removeQtyNum) && removeQtyNum > Number(removeItem.quantity));
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: 12,
                    background: 'var(--color-surface-elevated, #F8FAFC)',
                    border: '1px solid var(--color-border, #E2E8F0)',
                    fontSize: 13,
                  }}
                >
                  <div style={{ fontWeight: 700, color: 'var(--color-text-primary, #0F172A)' }}>
                    {removeItem.name}
                  </div>
                  <div style={{ color: 'var(--color-text-secondary, #64748B)', marginTop: 3 }}>
                    Kasalukuyang stock:{' '}
                    <strong style={{ color: removeEmpty ? '#EF4444' : undefined }}>
                      {removeItem.quantity} {removeItem.unit}
                    </strong>
                  </div>
                </div>

                {removeEmpty && (
                  <div
                    role="alert"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.35)',
                      color: '#B91C1C',
                      fontSize: 12.5,
                      fontWeight: 600,
                    }}
                  >
                    <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                    <span>Walang natitirang stock na maaaring ibawas.</span>
                  </div>
                )}

                <FormField
                  label="Dami na Ibabawas"
                  required
                  error={
                    removeExceeds
                      ? `Lumalampas sa natitirang stock (${removeItem.quantity} ${removeItem.unit})`
                      : undefined
                  }
                >
                  <Input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={removeItem.quantity}
                    disabled={removeEmpty}
                    value={removeQty}
                    onChange={(e) => setRemoveQty(e.target.value)}
                    placeholder={`Max ${removeItem.quantity}`}
                  />
                </FormField>

                <FormField label="Dahilan ng Pagbawas" required>
                  <Select
                    value={removeReason}
                    disabled={removeEmpty}
                    onChange={(e) => setRemoveReason(e.target.value)}
                    options={[
                      { value: '', label: 'Pumili ng dahilan...' },
                      { value: 'Spoiled', label: 'Napanis / Nabulok (Spoiled)' },
                      { value: 'Expired', label: 'Nag-expire na (Expired)' },
                      { value: 'Damaged', label: 'Nasira (Damaged)' },
                      { value: 'Lost', label: 'Nawala (Lost)' },
                      { value: 'Incorrect stock count', label: 'Maling bilang sa imbentaryo' },
                      { value: 'Other', label: 'Iba pang dahilan' },
                    ]}
                  />
                </FormField>

                <FormField label="Mga Tala / Notes">
                  <textarea
                    className="form-textarea"
                    disabled={removeEmpty}
                    value={removeNotes}
                    onChange={(e) => setRemoveNotes(e.target.value)}
                    placeholder="Karagdagang paliwanag..."
                    style={{ minHeight: 80 }}
                  />
                </FormField>
              </div>
            );
          })()}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setRemoveOpen(false)}>
            Kanselahin
          </Button>
          <Button
            variant="danger"
            onClick={handleRemove}
            loading={removeSaving}
            disabled={
              !removeItem ||
              Number(removeItem.quantity) <= 0 ||
              !removeQty ||
              isNaN(Number(removeQty)) ||
              Number(removeQty) <= 0 ||
              Number(removeQty) > Number(removeItem.quantity) ||
              !removeReason.trim()
            }
            leftIcon={<PackageX size={14} />}
          >
            Kumpirmahin ang Pagbawas
          </Button>
        </ModalFooter>
      </Modal>

      {/* ── History Modal ── */}
      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} size="xl">
        <ModalHeader
          title={historyItem ? `Kasaysayan ng Stock — ${historyItem.name}` : 'Kasaysayan ng Stock'}
          onClose={() => setHistoryOpen(false)}
        />
        <ModalBody>
          {historyItem && (
            <div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
                {(() => {
                  const tots = itemTotals(historyItem.id, allTx);
                  return [
                    { label: 'Kasalukuyang Stock', value: `${historyItem.quantity} ${historyItem.unit}`, color: 'var(--alpafarm-primary, #238B45)' },
                    { label: 'Kabuuang Idinagdag', value: `+${tots.totalAdded} ${historyItem.unit}`, color: 'var(--alpafarm-primary-strong, #16A34A)' },
                    { label: 'Kabuuang Nagamit', value: `−${tots.totalConsumed} ${historyItem.unit}`, color: 'var(--alpafarm-danger, #EF4444)' },
                    { label: 'Kabuuang Nabawas', value: `−${tots.totalRemoved} ${historyItem.unit}`, color: 'var(--alpafarm-warning, #F59E0B)' },
                  ].map((s) => (
                    <div
                      key={s.label}
                      style={{
                        flex: '1 1 100px',
                        padding: '10px 14px',
                        borderRadius: 14,
                        background: 'var(--neu-surface-soft, var(--color-surface-elevated, #F8FAFC))',
                        boxShadow: 'var(--neu-shadow-inset)',
                        border: '1px solid var(--neu-border-subtle, var(--color-border, #E2E8F0))',
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: 16, fontWeight: 800, color: s.color }}>{s.value}</div>
                      <div style={{ fontSize: 11, color: 'var(--color-text-secondary, #64748B)', marginTop: 2 }}>{s.label}</div>
                    </div>
                  ));
                })()}
              </div>

              {historyTx.length === 0 ? (
                <EmptyState
                  icon={<History size={32} />}
                  title="Walang naitalang kasaysayan"
                  description="Lalabas dito ang bawat galaw ng stock (pagdagdag, paggamit, o pagbawas)."
                />
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Petsa</th>
                        <th>Uri</th>
                        <th>Dami</th>
                        <th>Dati</th>
                        <th>Bago</th>
                        <th>Dahilan</th>
                        <th>Mga Tala</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyTx.map((t) => (
                        <tr key={t.id}>
                          <td style={{ fontSize: 12, color: 'var(--color-text-secondary, #64748B)', whiteSpace: 'nowrap' }}>
                            {new Date(t.created_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })}
                          </td>
                          <td>
                            <Badge variant={txSign(t.type) === '+' ? 'success' : 'danger'} size="sm">
                              {txLabel(t.type)}
                            </Badge>
                          </td>
                          <td style={{ fontWeight: 700, color: txColor(t.type) }}>
                            {txSign(t.type)}{t.quantity} {t.unit}
                          </td>
                          <td style={{ fontSize: 12, color: 'var(--color-text-secondary, #64748B)' }}>{t.previous_stock} {t.unit}</td>
                          <td style={{ fontSize: 12, fontWeight: 600 }}>{t.new_stock} {t.unit}</td>
                          <td style={{ fontSize: 12, color: 'var(--color-text-secondary, #64748B)', maxWidth: 160 }}>{t.reason ?? '—'}</td>
                          <td style={{ fontSize: 11, color: 'var(--color-text-secondary, #64748B)', maxWidth: 160 }}>{t.notes ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setHistoryOpen(false)}>
            Isara
          </Button>
        </ModalFooter>
      </Modal>

      <ConfirmDialog
        open={!!confirmDelete}
        title="Burahin ang item?"
        message={`Mapupunta ang ${confirmDelete?.name} sa Mga Itinagong Tala (Archive) at maaari pang ibalik o burahin nang tuluyan doon.`}
        confirmLabel="Burahin"
        cancelLabel="Huwag Muna"
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
