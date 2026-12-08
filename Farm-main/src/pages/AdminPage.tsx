import { useState, useEffect, useMemo, Fragment, type ChangeEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Camera,
  CheckCircle,
  CheckCircle2,
  Database,
  DollarSign,
  Eye,
  EyeOff,
  Heart,
  HeartCrack,
  HeartPulse,
  History,
  KeyRound,
  Mail,
  MessageSquare,
  Package,
  PawPrint,
  Pencil,
  Phone,
  RefreshCw,
  Save,
  Scale,
  Send,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Syringe,
  Trash2,
  User,
  UserCog,
  UserMinus,
  UserRoundCheck,
  Users,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { ALL_ROLES, getRoleLabel, isAdminRole, type UserRole, useAuth } from '../lib/auth';
import { adminApi } from '../lib/adminApi';
import { supabase } from '../lib/supabase';
import { removeFarmerAvatar, uploadFarmerAvatar } from '../lib/userAvatar';
import { isValidAccountEmail, normalizeEmailInput, refreshAccountSession, updateAccountEmail } from '../lib/userEmail';
import { formatDate } from '../lib/analytics';
import { isAnimalActive } from '../lib/animalLifecycle';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/Toast';
import { Card } from '../components/ui/Card';
import { StatCard } from '../components/ui/StatCard';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { ExportMenuButton } from '../components/ui/ExportMenuButton';
import { ConfirmDialog, Modal, ModalBody, ModalFooter, ModalHeader } from '../components/ui/Modal';
import { FormField, Input, Select } from '../components/ui/Input';
import { FilterSearch, FilterSelect, FilterToolbar } from '../components/FilterToolbar';

interface UserRecordBreakdown {
  animals: number;
  weights: number;
  screenings: number;
  treatments: number;
  vaccinations: number;
  inventory: number;
  breeding: number;
  sales: number;
  mortality: number;
  cameraGate: number;
  activityLogs: number;
}

interface AdminUserRow {
  id: string;
  email: string;
  created_at: string;
  last_sign_in_at: string | null;
  animal_count: number;
  farm_name: string | null;
  role: UserRole;
  is_active: boolean;
  full_name: string | null;
  record_breakdown?: UserRecordBreakdown;
  total_records?: number;
}

interface MonthlyTrendPoint {
  month: string;
  weights: number;
  screenings: number;
  treatments: number;
  vaccinations: number;
  inventory: number;
  gateEvents: number;
  logs: number;
  total: number;
}

interface RecentSystemActivity {
  id: string;
  farm_user_id: string;
  actor_name: string | null;
  module: string;
  action: string;
  entity_name: string | null;
  status: string | null;
  created_at: string;
  farm_email: string | null;
  farm_name: string | null;
}

interface SystemOverview {
  grandTotalRecords: number;
  coreOperationsTotal: number;
  cameraGateTotal: number;
  tableCounts: {
    profiles: number;
    settings: number;
    animals: number;
    animalsActive: number;
    goatsActive: number;
    sheepActive: number;
    weightRecords: number;
    cameraHealthScreenings: number;
    treatmentRecords: number;
    vaccinations: number;
    inventoryItems: number;
    inventoryTransactions: number;
    inventoryUsage: number;
    breedingRecords: number;
    animalSales: number;
    mortalityRecords: number;
    gateSessions: number;
    gateEvents: number;
    countingSessions: number;
    countingSessionEvents: number;
    notifications: number;
    activityLogs: number;
  };
  monthlyTrend: MonthlyTrendPoint[];
  activityModules: Array<{ module: string; count: number }>;
  recentActivity: RecentSystemActivity[];
  generatedAt: string;
  queryDurationMs: number;
}

interface FarmDetail {
  counts?: Record<string, number>;
  animals: any[];
  weightRecords: any[];
  vaccinations: any[];
  treatments?: any[];
  screenings?: any[];
  inventory?: any[];
  gateSessions?: any[];
  activityLogs?: any[];
  settings: any | null;
}

interface SupportInquiry {
  id: string;
  ticketId: string;
  referenceCode: string;
  senderName: string;
  senderEmail: string;
  senderPhone: string;
  farmName: string;
  category: string;
  subject: string;
  message: string;
  status: 'open' | 'replied' | 'resolved';
  adminReply: string | null;
  repliedAt: string | null;
  repliedByEmail: string | null;
  farmUserId: string | null;
  createdAt: string;
}

type AdminSection = 'dashboard' | 'users' | 'data' | 'support' | 'system' | 'settings';
type ChartMetricKey = 'total' | 'weights' | 'screenings' | 'treatments' | 'vaccinations' | 'inventory' | 'gateEvents' | 'logs';
type DataCategory = 'all' | 'herd' | 'operations' | 'inventory' | 'camera' | 'audit';
type InspectorTab = 'summary' | 'animals' | 'care' | 'inventory' | 'logs';

function resolveSectionFromPath(pathname: string): AdminSection {
  if (pathname.startsWith('/admin/users')) return 'users';
  if (pathname.startsWith('/admin/data')) return 'data';
  if (pathname.startsWith('/admin/support')) return 'support';
  if (pathname.startsWith('/admin/system')) return 'system';
  if (pathname.startsWith('/admin/settings')) return 'settings';
  return 'dashboard';
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-US', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

function formatPhtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Manila',
  });
}

function getInitials(label: string | null | undefined): string {
  const clean = (label || '').trim();
  if (!clean) return 'AF';
  const parts = clean.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function roleBadgeStyle(r: UserRole) {
  if (r === 'super_admin' || r === 'system_admin') {
    return {
      bg: 'var(--alpafarm-success-soft, #EAF6ED)',
      color: 'var(--alpafarm-primary, #176B35)',
      border: 'rgba(32, 184, 106, 0.28)',
      label: 'Admin',
    };
  }
  return {
    bg: 'var(--neu-surface-soft, var(--alpafarm-surface-soft))',
    color: 'var(--alpafarm-text-secondary, #50645A)',
    border: 'var(--neu-border-light, var(--alpafarm-border))',
    label: 'Farm Manager',
  };
}

const CHART_METRIC_OPTIONS: Array<{ key: ChartMetricKey; label: string; color: string }> = [
  { key: 'total', label: 'Lahat ng Farm Operations', color: '#20B86A' },
  { key: 'weights', label: 'Timbang', color: '#16A34A' },
  { key: 'screenings', label: 'AI Health Scans', color: '#0EA5E9' },
  { key: 'treatments', label: 'Gamutan', color: '#F59E0B' },
  { key: 'vaccinations', label: 'Bakuna', color: '#8B5CF6' },
  { key: 'inventory', label: 'Imbentaryo', color: '#14B8A6' },
  { key: 'gateEvents', label: 'Camera Gate', color: '#EC4899' },
  { key: 'logs', label: 'Activity Logs', color: '#22C55E' },
];

export function AdminPage() {
  const { user, profile, role, clearPasswordRecovery } = useAuth();
  const { darkMode } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const section = resolveSectionFromPath(location.pathname);
  const isAdmin = isAdminRole(role);
  const canManageAccounts = isAdmin;

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [overview, setOverview] = useState<SystemOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Interactive controls
  const [chartMetric, setChartMetric] = useState<ChartMetricKey>('total');
  const [search, setSearch] = useState(() => new URLSearchParams(location.search).get('q') || '');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [sortBy, setSortBy] = useState<'records' | 'animals' | 'newest' | 'login'>('records');
  const [dataCategory, setDataCategory] = useState<DataCategory>('all');
  const [selectedTableKey, setSelectedTableKey] = useState<string | null>(null);
  const [logSearch, setLogSearch] = useState(() => new URLSearchParams(location.search).get('q') || '');
  const [logModuleFilter, setLogModuleFilter] = useState<string>('all');

  // Farm Inspector & User Modals
  const [inspectUser, setInspectUser] = useState<AdminUserRow | null>(null);
  const [inspectTab, setInspectTab] = useState<InspectorTab>('summary');
  const [farmDetails, setFarmDetails] = useState<Record<string, FarmDetail>>({});
  const [loadingDetail, setLoadingDetail] = useState<string | null>(null);
  const [editRoleUser, setEditRoleUser] = useState<AdminUserRow | null>(null);
  const [newRole, setNewRole] = useState<UserRole>('farm_manager');
  const [savingRole, setSavingRole] = useState(false);
  const [editEmailUser, setEditEmailUser] = useState<AdminUserRow | null>(null);
  const [editEmailInput, setEditEmailInput] = useState('');
  const [savingUserEmail, setSavingUserEmail] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState<AdminUserRow | null>(null);

  // Admin account settings state
  const [adminName, setAdminName] = useState(profile?.full_name || user?.user_metadata?.full_name || '');
  const [adminPhone, setAdminPhone] = useState(
    (typeof user?.user_metadata?.phone === 'string' && user.user_metadata.phone) || profile?.phone || '',
  );
  const [savingName, setSavingName] = useState(false);
  const [uploadingAdminAvatar, setUploadingAdminAvatar] = useState(false);
  const [adminAvatarOverride, setAdminAvatarOverride] = useState<string | null | undefined>(undefined);
  const [adminAvatarLoadFailed, setAdminAvatarLoadFailed] = useState(false);
  const [adminEmailOverride, setAdminEmailOverride] = useState<string | undefined>(undefined);
  const [editingAdminEmail, setEditingAdminEmail] = useState(false);
  const [adminEmailInput, setAdminEmailInput] = useState('');
  const [savingAdminEmail, setSavingAdminEmail] = useState(false);
  const [pwForm, setPwForm] = useState({ newPw: '', confirm: '' });
  const [showAdminNewPw, setShowAdminNewPw] = useState(false);
  const [showAdminConfirmPw, setShowAdminConfirmPw] = useState(false);
  const [savingPw, setSavingPw] = useState(false);

  // Farmer Support Inbox state
  const [supportInquiries, setSupportInquiries] = useState<SupportInquiry[]>([]);
  const [supportContact, setSupportContact] = useState<{ name: string; email: string; phone: string } | null>(null);
  const [supportFilter, setSupportFilter] = useState<'all' | 'open' | 'replied' | 'resolved'>('all');
  const [supportSearch, setSupportSearch] = useState('');
  const [replyTarget, setReplyTarget] = useState<SupportInquiry | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const currentAdminEmail = adminEmailOverride ?? user?.email ?? '';

  useEffect(() => {
    const q = new URLSearchParams(location.search).get('q');
    if (q !== null) {
      setSearch(q);
      setLogSearch(q);
    }
    const cat = new URLSearchParams(location.search).get('cat');
    if (cat === 'herd' || cat === 'operations' || cat === 'inventory' || cat === 'camera' || cat === 'audit') {
      setDataCategory(cat);
    }
  }, [location.search]);

  useEffect(() => {
    setAdminName(profile?.full_name || user?.user_metadata?.full_name || '');
    setAdminPhone(
      (typeof user?.user_metadata?.phone === 'string' && user.user_metadata.phone) || profile?.phone || '',
    );
  }, [profile?.full_name, profile?.phone, user?.user_metadata?.full_name, user?.user_metadata?.phone]);

  useEffect(() => {
    if (user?.email && adminEmailOverride && normalizeEmailInput(user.email) === normalizeEmailInput(adminEmailOverride)) {
      setAdminEmailOverride(undefined);
    }
  }, [user?.email, adminEmailOverride]);

  const loadSupportInbox = async () => {
    try {
      const payload = await adminApi<{
        contact?: { name: string; email: string; phone: string };
        inquiries?: SupportInquiry[];
      }>('/api/support?inbox=1');
      if (payload.contact) setSupportContact(payload.contact);
      if (Array.isArray(payload.inquiries)) setSupportInquiries(payload.inquiries);
    } catch {
      // Keep non-blocking if support inbox has no messages yet
    }
  };

  const loadAdminData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [payload] = await Promise.all([
        adminApi<{ users: AdminUserRow[]; systemOverview?: SystemOverview }>('/api/admin/users'),
        loadSupportInbox(),
      ]);
      setUsers(payload.users || []);
      setOverview(payload.systemOverview || null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Hindi ma-load ang admin data.';
      setLoadError(msg);
      toast(msg, 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) void loadAdminData();
  }, [isAdmin]);

  const handleSendSupportReply = async () => {
    if (!replyTarget || sendingReply) return;
    const clean = replyText.trim();
    if (clean.length < 2) {
      toast('Maglagay ng mensahe bilang sagot sa magsasaka.', 'warning');
      return;
    }
    setSendingReply(true);
    try {
      const res = await adminApi<{ ok: boolean; emailSent?: boolean }>('/api/support', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'reply',
          ticketId: replyTarget.ticketId,
          replyMessage: clean,
        }),
      });
      toast(
        res.emailSent
          ? `Naipadala na ang tugon sa email ni ${replyTarget.senderName} (${replyTarget.senderEmail}).`
          : 'Naitala na ang iyong tugon sa Support Inbox.',
        'success',
      );
      setReplyTarget(null);
      setReplyText('');
      await loadSupportInbox();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi naipadala ang sagot.', 'danger');
    } finally {
      setSendingReply(false);
    }
  };

  const handleUpdateSupportStatus = async (item: SupportInquiry, status: 'open' | 'resolved') => {
    try {
      await adminApi('/api/support', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'status', ticketId: item.ticketId, status }),
      });
      toast(status === 'resolved' ? 'Minarkahan bilang naayos.' : 'Binuksan muli ang mensahe.', 'success');
      await loadSupportInbox();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi na-update ang status.', 'danger');
    }
  };

  const openFarmInspector = async (u: AdminUserRow) => {
    setInspectUser(u);
    setInspectTab('summary');
    if (farmDetails[u.id]) return;
    setLoadingDetail(u.id);
    try {
      const details = await adminApi<FarmDetail>(`/api/admin/users?userId=${encodeURIComponent(u.id)}`);
      setFarmDetails((prev) => ({ ...prev, [u.id]: details }));
    } catch {
      toast('Hindi ma-load ang detalye ng bukid.', 'danger');
    } finally {
      setLoadingDetail(null);
    }
  };

  const handleRoleChange = async () => {
    if (!editRoleUser || !newRole) return;
    setSavingRole(true);
    try {
      await adminApi('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'role', userId: editRoleUser.id, role: newRole }),
      });
      toast(`Na-update ang tungkulin ni ${editRoleUser.email} sa ${getRoleLabel(newRole)}.`, 'success');
      setEditRoleUser(null);
      await loadAdminData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Nabigo ang pagpapalit ng tungkulin.', 'danger');
    } finally {
      setSavingRole(false);
    }
  };

  const toggleAccountStatus = async () => {
    if (!confirmDeactivate) return;
    try {
      await adminApi('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'active', userId: confirmDeactivate.id, isActive: !confirmDeactivate.is_active }),
      });
      toast(
        `Na${confirmDeactivate.is_active ? '-deactivate' : '-activate'} ang account ni ${confirmDeactivate.email}.`,
        'success',
      );
      setConfirmDeactivate(null);
      await loadAdminData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Nabigo ang pag-update ng account.', 'danger');
    }
  };

  const sendPasswordReset = async (email: string) => {
    try {
      const res = await fetch('/api/auth/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset-password', email }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'Hindi naipadala ang password reset.');
      }
      toast(`Naipadala na ang password reset email sa ${email}.`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi naipadala ang password reset.', 'danger');
    }
  };

  const handleAdminAvatarUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploadingAdminAvatar) return;
    setUploadingAdminAvatar(true);
    try {
      const result = await uploadFarmerAvatar(file);
      if (result.avatarUrl) {
        setAdminAvatarLoadFailed(false);
        setAdminAvatarOverride(result.avatarUrl);
      }
      toast('Na-update ang profile picture.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi nai-upload ang profile picture.', 'danger');
    } finally {
      setUploadingAdminAvatar(false);
    }
  };

  const handleAdminAvatarRemove = async () => {
    if (uploadingAdminAvatar) return;
    setUploadingAdminAvatar(true);
    try {
      await removeFarmerAvatar();
      setAdminAvatarOverride(null);
      setAdminAvatarLoadFailed(false);
      toast('Tinanggal ang profile picture.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi matanggal ang profile picture.', 'danger');
    } finally {
      setUploadingAdminAvatar(false);
    }
  };

  const handleSaveAdminName = async () => {
    if (!user?.id) return;
    const trimmed = adminName.trim();
    const cleanPhone = adminPhone.trim();
    if (!trimmed) {
      toast('Ilagay ang pangalan.', 'warning');
      return;
    }
    setSavingName(true);
    try {
      const { error: profileErr } = await supabase
        .from('profiles')
        .update({ full_name: trimmed, phone: cleanPhone || null })
        .eq('id', user.id);
      if (profileErr) throw profileErr;
      const { error: authErr } = await supabase.auth.updateUser({ data: { full_name: trimmed, phone: cleanPhone } });
      if (authErr) throw authErr;
      toast('Na-save ang personal na impormasyon.', 'success');
      await loadAdminData();
    } catch {
      toast('Hindi na-save ang profile.', 'danger');
    } finally {
      setSavingName(false);
    }
  };

  const handleSaveAdminEmail = async () => {
    if (savingAdminEmail) return;
    const clean = normalizeEmailInput(adminEmailInput);
    if (!isValidAccountEmail(clean)) {
      toast('Pakilagay ang wastong Email o Gmail address.', 'warning');
      return;
    }
    if (clean === normalizeEmailInput(currentAdminEmail)) {
      setEditingAdminEmail(false);
      toast('Ito na ang kasalukuyang Email / Gmail ng admin account.', 'info');
      return;
    }
    setSavingAdminEmail(true);
    try {
      const result = await updateAccountEmail(clean);
      setAdminEmailOverride(result.email);
      setEditingAdminEmail(false);
      toast(`Matagumpay na na-update ang iyong Email / Gmail sa ${result.email}.`, 'success');
      await loadAdminData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi na-update ang Email / Gmail.', 'danger');
    } finally {
      setSavingAdminEmail(false);
    }
  };

  const handleSaveUserEmail = async () => {
    if (!editEmailUser || savingUserEmail) return;
    const clean = normalizeEmailInput(editEmailInput);
    if (!isValidAccountEmail(clean)) {
      toast('Pakilagay ang wastong Email o Gmail address.', 'warning');
      return;
    }
    if (clean === normalizeEmailInput(editEmailUser.email)) {
      setEditEmailUser(null);
      return;
    }
    setSavingUserEmail(true);
    try {
      const result = await adminApi<{ success: boolean; email: string }>('/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'email', userId: editEmailUser.id, email: clean }),
      });
      if (editEmailUser.id === user?.id) {
        setAdminEmailOverride(result.email || clean);
        await refreshAccountSession();
      }
      toast(`Na-update ang Email / Gmail ng account sa ${result.email || clean}.`, 'success');
      setEditEmailUser(null);
      await loadAdminData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi na-update ang Email / Gmail.', 'danger');
    } finally {
      setSavingUserEmail(false);
    }
  };

  const handleAdminPasswordChange = async () => {
    if (!pwForm.newPw || pwForm.newPw.length < 8) {
      toast('Ang bagong password ay dapat may 8 o higit pang karakter.', 'warning');
      return;
    }
    if (pwForm.newPw !== pwForm.confirm) {
      toast('Hindi magkatugma ang password.', 'warning');
      return;
    }
    setSavingPw(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: pwForm.newPw });
      if (error) throw error;
      clearPasswordRecovery();
      setPwForm({ newPw: '', confirm: '' });
      toast('Matagumpay na napalitan ang admin password.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hindi napalitan ang password.', 'danger');
    } finally {
      setSavingPw(false);
    }
  };

  const getAdminExportData = () => {
    const rows: string[][] = [];
    if (overview) {
      rows.push(['SYSTEM TOTAL', 'Grand Total Records', String(overview.grandTotalRecords), `Generated ${overview.generatedAt}`]);
      for (const tile of tableCatalog) {
        rows.push([tile.category.toUpperCase(), `${tile.label} (${tile.tableName})`, String(tile.count), tile.desc]);
      }
    }
    for (const u of users) {
      rows.push([
        'USER FARM',
        u.email,
        String(u.total_records ?? u.animal_count),
        `role=${u.role}; animals=${u.animal_count}; farm=${u.farm_name || 'N/A'}`,
      ]);
    }
    return {
      title: 'System Data Overview',
      subtitle: `${users.length} users · ${overview?.grandTotalRecords ?? 0} total records`,
      fileName: `alpasfarm-admin-system-data-${new Date().toISOString().slice(0, 10)}`,
      headers: ['Category', 'Metric / User', 'Count', 'Details'],
      rows,
    };
  };

  const summaryStats = useMemo(() => {
    const tc = overview?.tableCounts;
    return {
      totalUsers: users.length,
      activeUsers: users.filter((u) => u.is_active).length,
      admins: users.filter((u) => u.role === 'super_admin' || u.role === 'system_admin').length,
      farmManagers: users.filter((u) => u.role === 'farm_manager').length,
      activeFarms: users.filter((u) => (u.total_records || u.animal_count) > 0).length,
      totalAnimals: tc?.animalsActive ?? users.reduce((s, u) => s + u.animal_count, 0),
      grandTotalRecords: overview?.grandTotalRecords ?? 0,
      coreOperationsTotal: overview?.coreOperationsTotal ?? 0,
      cameraGateTotal: overview?.cameraGateTotal ?? 0,
      activityLogs: tc?.activityLogs ?? 0,
      notifications: tc?.notifications ?? 0,
    };
  }, [users, overview]);

  const tableCatalog = useMemo(() => {
    const tc = overview?.tableCounts;
    if (!tc) return [];
    return [
      { key: 'weight_records', tableName: 'weight_records', label: 'Talaan ng Timbang', count: tc.weightRecords, category: 'operations' as const, logModule: 'Weight', icon: <Scale size={18} />, desc: 'Kasaysayan ng pagtimbang at daily weight gain' },
      { key: 'camera_health_screenings', tableName: 'camera_health_screenings', label: 'AI Health Screenings', count: tc.cameraHealthScreenings, category: 'operations' as const, logModule: 'Health', icon: <Stethoscope size={18} />, desc: 'Mga camera scan at visual health check' },
      { key: 'treatment_records', tableName: 'treatment_records', label: 'Mga Gamutan', count: tc.treatmentRecords, category: 'operations' as const, logModule: 'Treatment', icon: <HeartPulse size={18} />, desc: 'Mga naibigay na gamot at treatment log' },
      { key: 'vaccinations', tableName: 'vaccinations', label: 'Mga Bakuna', count: tc.vaccinations, category: 'operations' as const, logModule: 'Vaccination', icon: <Syringe size={18} />, desc: 'Iskedyul at tala ng bakuna ng kawan' },
      { key: 'animals', tableName: 'animals', label: 'Kambing at Tupa', count: tc.animals, category: 'herd' as const, logModule: 'Animals', icon: <PawPrint size={18} />, desc: `${tc.goatsActive} aktibong kambing · ${tc.sheepActive} tupa` },
      { key: 'breeding_records', tableName: 'breeding_records', label: 'Pagpaparami (Breeding)', count: tc.breedingRecords, category: 'herd' as const, logModule: 'Breeding', icon: <Heart size={18} />, desc: 'Pagbubuntis, mating, at birth monitoring' },
      { key: 'animal_sales', tableName: 'animal_sales', label: 'Benta ng Hayop', count: tc.animalSales, category: 'herd' as const, logModule: 'Sales', icon: <DollarSign size={18} />, desc: 'Mga naibentang alaga at kita ng bukid' },
      { key: 'mortality_records', tableName: 'mortality_records', label: 'Namatay na Hayop', count: tc.mortalityRecords, category: 'herd' as const, logModule: 'Animals', icon: <HeartCrack size={18} />, desc: 'Talaan ng mortality at kalagayan' },
      { key: 'inventory', tableName: 'inventory', label: 'Gamot at Gamit (Items)', count: tc.inventoryItems, category: 'inventory' as const, logModule: 'Inventory', icon: <Package size={18} />, desc: 'Mga naka-rehistro na pakain, gamot, at kagamitan' },
      { key: 'inventory_transactions', tableName: 'inventory_transactions', label: 'Stock Transactions', count: tc.inventoryTransactions, category: 'inventory' as const, logModule: 'Inventory', icon: <BarChart3 size={18} />, desc: 'Pagdagdag at bawas ng stock sa bawat bukid' },
      { key: 'inventory_usage', tableName: 'inventory_usage', label: 'Paggamit ng Gamot/Stock', count: tc.inventoryUsage, category: 'inventory' as const, logModule: 'Inventory', icon: <Package size={18} />, desc: 'Log ng aktwal na gamit bawat alaga' },
      { key: 'counting_session_events', tableName: 'counting_session_events', label: 'CCTV Detection Events', count: tc.countingSessionEvents, category: 'camera' as const, logModule: 'Camera', icon: <Camera size={18} />, desc: 'Awtomatikong pagbilang mula sa video/camera' },
      { key: 'gate_events', tableName: 'gate_events', label: 'Gate Crossing Events', count: tc.gateEvents, category: 'camera' as const, logModule: 'Camera', icon: <Camera size={18} />, desc: 'Pagpasok at paglabas ng mga alaga sa gate' },
      { key: 'counting_sessions', tableName: 'counting_sessions', label: 'CCTV Counting Sessions', count: tc.countingSessions, category: 'camera' as const, logModule: 'Camera', icon: <Activity size={18} />, desc: 'Mga sesyon ng pagbibilang sa camera' },
      { key: 'gate_sessions', tableName: 'gate_sessions', label: 'Camera Gate Sessions', count: tc.gateSessions, category: 'camera' as const, logModule: 'Camera', icon: <Activity size={18} />, desc: 'Aktibo at natapos na pagsubaybay sa gate' },
      { key: 'activity_logs', tableName: 'activity_logs', label: 'Kasaysayan / Audit Logs', count: tc.activityLogs, category: 'audit' as const, logModule: 'all', icon: <History size={18} />, desc: 'Lahat ng naitalang aksyon at oras ng paggamit' },
      { key: 'notifications', tableName: 'notifications', label: 'Mga Paalala at Alerto', count: tc.notifications, category: 'audit' as const, logModule: 'Alerts', icon: <Bell size={18} />, desc: 'Mga alerto sa kalusugan, bakuna, at pagbubuntis' },
      { key: 'profiles', tableName: 'profiles + settings', label: 'Mga Account at Bukid', count: tc.profiles + tc.settings, category: 'audit' as const, logModule: 'Authentication', icon: <Users size={18} />, desc: `${tc.profiles} profiles · ${tc.settings} farm settings` },
    ];
  }, [overview]);

  const filteredTables = useMemo(
    () => tableCatalog.filter((t) => dataCategory === 'all' || t.category === dataCategory),
    [tableCatalog, dataCategory],
  );

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...users]
      .filter((u) => {
        const matchSearch =
          !q ||
          u.email.toLowerCase().includes(q) ||
          (u.full_name ?? '').toLowerCase().includes(q) ||
          (u.farm_name ?? '').toLowerCase().includes(q);
        const matchRole =
          roleFilter === 'all' ||
          (roleFilter === 'admin'
            ? u.role === 'super_admin' || u.role === 'system_admin'
            : u.role === roleFilter);
        const matchStatus = statusFilter === 'all' || (statusFilter === 'active' ? u.is_active : !u.is_active);
        return matchSearch && matchRole && matchStatus;
      })
      .sort((a, b) => {
        if (sortBy === 'records') return (b.total_records ?? 0) - (a.total_records ?? 0);
        if (sortBy === 'animals') return b.animal_count - a.animal_count;
        if (sortBy === 'login') {
          return (new Date(b.last_sign_in_at || 0).getTime()) - (new Date(a.last_sign_in_at || 0).getTime());
        }
        return (new Date(b.created_at || 0).getTime()) - (new Date(a.created_at || 0).getTime());
      });
  }, [users, search, roleFilter, statusFilter, sortBy]);

  const filteredActivity = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return (overview?.recentActivity || []).filter((item) => {
      const matchMod = logModuleFilter === 'all' || item.module === logModuleFilter;
      const matchQ =
        !q ||
        item.module.toLowerCase().includes(q) ||
        item.action.toLowerCase().includes(q) ||
        (item.entity_name ?? '').toLowerCase().includes(q) ||
        (item.actor_name ?? '').toLowerCase().includes(q) ||
        (item.farm_email ?? '').toLowerCase().includes(q) ||
        (item.farm_name ?? '').toLowerCase().includes(q);
      return matchMod && matchQ;
    });
  }, [overview?.recentActivity, logModuleFilter, logSearch]);

  const topFarms = useMemo(
    () =>
      [...users]
        .filter((u) => (u.total_records ?? u.animal_count) > 0)
        .sort((a, b) => (b.total_records ?? 0) - (a.total_records ?? 0))
        .slice(0, 5),
    [users],
  );

  const chartData = useMemo(
    () => (overview?.monthlyTrend || []).map((pt) => ({ ...pt, label: formatMonthLabel(pt.month) })),
    [overview?.monthlyTrend],
  );
  const activeChartMeta = CHART_METRIC_OPTIONS.find((m) => m.key === chartMetric) || CHART_METRIC_OPTIONS[0];

  const openSupportCount = useMemo(
    () => supportInquiries.filter((item) => item.status === 'open').length,
    [supportInquiries],
  );

  const filteredSupportInquiries = useMemo(() => {
    const q = supportSearch.trim().toLowerCase();
    return supportInquiries.filter((item) => {
      const matchStatus = supportFilter === 'all' || item.status === supportFilter;
      const matchQuery =
        !q
        || item.senderName.toLowerCase().includes(q)
        || item.senderEmail.toLowerCase().includes(q)
        || item.farmName.toLowerCase().includes(q)
        || item.category.toLowerCase().includes(q)
        || item.message.toLowerCase().includes(q)
        || item.referenceCode.toLowerCase().includes(q);
      return matchStatus && matchQuery;
    });
  }, [supportInquiries, supportFilter, supportSearch]);

  if (!isAdmin) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 400, gap: 16, textAlign: 'center', padding: 24 }}>
        <ShieldAlert size={52} color="#EF4444" />
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>Walang Pahintulot</h2>
        <p style={{ color: 'var(--alpafarm-text-secondary)', fontSize: 14, maxWidth: 360 }}>
          Kailangan ang Administrator account upang mabuksan ang Admin Console.
        </p>
        <Button onClick={() => navigate('/dashboard')}>Bumalik</Button>
      </div>
    );
  }

  const detail = inspectUser ? farmDetails[inspectUser.id] : undefined;

  const sectionHeaderMeta: Record<AdminSection, { title: string; subtitle: string; icon: JSX.Element; showCsv: boolean; showRefresh: boolean }> = {
    dashboard: {
      title: 'Admin Dashboard',
      subtitle: 'Live na buod ng sistema, mga bukid, at aktibidad ng platform.',
      icon: <ShieldCheck size={20} />,
      showCsv: false,
      showRefresh: true,
    },
    users: {
      title: 'Mga User at Bukid',
      subtitle: 'Pamamahala ng account, tungkulin, at detalye ng bawat bukid.',
      icon: <Users size={20} />,
      showCsv: false,
      showRefresh: true,
    },
    data: {
      title: 'Datos ng Sistema',
      subtitle: 'Imbentaryo ng mga table sa database at live activity logs.',
      icon: <Database size={20} />,
      showCsv: true,
      showRefresh: true,
    },
    support: {
      title: 'Mga Mensahe ng Magsasaka',
      subtitle: 'Support inbox para sa tulong, katanungan, at direktang email reply.',
      icon: <MessageSquare size={20} />,
      showCsv: false,
      showRefresh: true,
    },
    system: {
      title: 'Sistema at Seguridad',
      subtitle: 'Kalusugan ng server, latency, at antas ng mga tungkulin.',
      icon: <Activity size={20} />,
      showCsv: false,
      showRefresh: true,
    },
    settings: {
      title: 'Aking Profile',
      subtitle: 'Personal na impormasyon, public contact, at seguridad ng password.',
      icon: <User size={20} />,
      showCsv: false,
      showRefresh: false,
    },
  };
  const currentHeader = sectionHeaderMeta[section];

  return (
    <div className="admin-shell">
      {/* ── Top Contextual Command Header ── */}
      <div className="admin-header-bar">
        <div className="admin-header-lead">
          <span className="admin-header-icon-badge" aria-hidden="true">
            {currentHeader.icon}
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="admin-header-title-row">
              <h1 className="admin-header-title">{currentHeader.title}</h1>
              <span className="admin-role-pill">{getRoleLabel(role)}</span>
            </div>
            <p className="admin-header-sub">{currentHeader.subtitle}</p>
            {section !== 'settings' && (
              <div className="admin-header-meta-strip">
                <span className="admin-meta-pill">
                  <Mail size={11} color="var(--alpafarm-primary)" />
                  {supportContact?.email || currentAdminEmail}
                </span>
                {(supportContact?.phone || adminPhone) && (
                  <span className="admin-meta-pill">
                    <Phone size={11} color="var(--alpafarm-primary)" />
                    {supportContact?.phone || adminPhone}
                  </span>
                )}
                {overview?.generatedAt && (
                  <span className="admin-meta-pill">
                    <Activity size={11} color="var(--alpafarm-primary)" />
                    Synced {formatPhtDateTime(overview.generatedAt)} · {overview.queryDurationMs} ms
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {(currentHeader.showCsv || currentHeader.showRefresh) && (
          <div className="admin-header-actions">
            {currentHeader.showCsv && (
              <ExportMenuButton
                getExportData={getAdminExportData}
                disabled={loading}
                size="sm"
                label="I-download PDF"
              />
            )}
            {currentHeader.showRefresh && (
              <Button variant="primary" size="sm" onClick={loadAdminData} loading={loading} leftIcon={<RefreshCw size={14} />}>
                I-refresh
              </Button>
            )}
          </div>
        )}
      </div>

      {loadError && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '14px 16px', borderRadius: 16, background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.30)' }}>
          <AlertTriangle size={18} color="#EF4444" style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <div style={{ fontWeight: 800, fontSize: 13.5, color: '#EF4444' }}>May problema sa pagkuha ng system data</div>
            <div style={{ fontSize: 12.5, color: 'var(--alpafarm-text-secondary)' }}>{loadError}</div>
          </div>
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SECTION 1: ADMIN DASHBOARD                                          */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {section === 'dashboard' && (
        <>
          {openSupportCount > 0 && (
            <div className="admin-support-alert">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ width: 36, height: 36, borderRadius: 11, background: 'var(--alpafarm-primary)', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <MessageSquare size={17} />
                </span>
                <div>
                  <strong style={{ fontSize: 14, color: 'var(--alpafarm-text)' }}>
                    May {openSupportCount} {openSupportCount === 1 ? 'bagong mensahe' : 'bagong mga mensahe'} mula sa magsasaka
                  </strong>
                  <div style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
                    Buksan ang Support Inbox para basahin at sagutin direkta sa email.
                  </div>
                </div>
              </div>
              <Button variant="primary" size="sm" onClick={() => navigate('/admin/support')} leftIcon={<MessageSquare size={14} />}>
                Buksan ang Mga Mensahe
              </Button>
            </div>
          )}

          <section className="admin-hero-banner" aria-label="Buod ng Datos sa Buong Sistema">
            <div style={{ minWidth: 0, position: 'relative', zIndex: 1 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 11px', borderRadius: 999, background: 'rgba(255,255,255,0.16)', fontSize: 11.5, fontWeight: 700, marginBottom: 10 }}>
                <Activity size={13} /> Live Database Monitoring
              </div>
              <h2 style={{ fontSize: 'clamp(19px, 4.5vw, 25px)', fontWeight: 900, margin: '0 0 6px', lineHeight: 1.2, color: '#FFFFFF' }}>
                Kabuuang Kalagayan at Datos ng Platform
              </h2>
              <p style={{ margin: '0 0 16px', fontSize: 13.5, color: 'rgba(255,255,255,0.9)', lineHeight: 1.5, maxWidth: 620 }}>
                Subaybayan ang lahat ng bukid, rehistradong user, timbang, AI health scans, bakuna, gamutan, imbentaryo, at suporta sa mga magsasaka sa iisang dashboard.
              </p>
              <div className="admin-hero-actions">
                <button type="button" className="admin-hero-btn-primary" onClick={() => navigate('/admin/data')}>
                  <Database size={15} /> Tingnan Lahat ng Datos
                </button>
                <button type="button" className="admin-hero-btn-ghost" onClick={() => navigate('/admin/users')}>
                  <Users size={15} /> Mga User
                </button>
                <button type="button" className="admin-hero-btn-ghost" onClick={() => navigate('/admin/support')}>
                  <MessageSquare size={15} /> Suporta ({openSupportCount})
                </button>
              </div>
            </div>

            <div className="admin-hero-total-box">
              <span style={{ fontSize: 11.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'rgba(255,255,255,0.85)' }}>
                Kabuuang Data Records
              </span>
              <div style={{ fontSize: 'clamp(30px, 8vw, 42px)', fontWeight: 900, lineHeight: 1.05, fontVariantNumeric: 'tabular-nums', color: '#FFFFFF' }}>
                {loading ? '—' : summaryStats.grandTotalRecords.toLocaleString()}
              </div>
              <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.92)', display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
                <span><strong>{summaryStats.totalUsers}</strong> users</span>
                <span>·</span>
                <span><strong>{summaryStats.activeFarms}</strong> aktibong bukid</span>
                <span>·</span>
                <span><strong>{overview?.tableCounts.animals ?? 0}</strong> hayop</span>
              </div>
            </div>
          </section>

          {/* Interactive Clickable KPI Cards */}
          <div className="admin-kpi-grid">
            <StatCard
              icon={<Users size={20} />}
              accentColor="green"
              loading={loading}
              value={summaryStats.totalUsers}
              label="Mga User sa Sistema"
              subtext={`${summaryStats.activeUsers} aktibo · ${summaryStats.admins} admin`}
              onClick={() => navigate('/admin/users')}
            />
            <StatCard
              icon={<PawPrint size={20} />}
              accentColor="green"
              loading={loading}
              value={overview?.tableCounts.animals ?? 0}
              label="Kambing at Tupa"
              subtext={`${overview?.tableCounts.goatsActive ?? 0} kambing · ${overview?.tableCounts.sheepActive ?? 0} tupa`}
              onClick={() => navigate('/admin/data?cat=herd')}
            />
            <StatCard
              icon={<HeartPulse size={20} />}
              accentColor="primary"
              loading={loading}
              value={summaryStats.coreOperationsTotal.toLocaleString()}
              label="Farm Operations Data"
              subtext="Timbang, scan, gamot, bakuna, stock"
              onClick={() => navigate('/admin/data?cat=operations')}
            />
            <StatCard
              icon={<Camera size={20} />}
              accentColor="info"
              loading={loading}
              value={summaryStats.cameraGateTotal.toLocaleString()}
              label="Camera Gate & Counting"
              subtext={`${overview?.tableCounts.gateEvents ?? 0} gate · ${overview?.tableCounts.countingSessionEvents ?? 0} CCTV`}
              onClick={() => navigate('/admin/data?cat=camera')}
            />
            <StatCard
              icon={<History size={20} />}
              accentColor="warning"
              loading={loading}
              value={summaryStats.activityLogs.toLocaleString()}
              label="Kasaysayan / Audit Logs"
              subtext={`${summaryStats.notifications.toLocaleString()} sistema paalala`}
              onClick={() => navigate('/admin/data?cat=audit')}
            />
          </div>

          {/* Interactive Charts Grid */}
          <div className="admin-charts-grid">
            <Card variant="glass" padding="md">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <BarChart3 size={18} color="var(--alpafarm-primary)" /> Buwanang Aktibidad ng Sistema
                  </h3>
                  <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
                    Pumili ng module chip para suriin ang buwanang pagdami ng records
                  </p>
                </div>
                {chartData.length > 0 && (() => {
                  const totalMetric = chartData.reduce((acc, row) => acc + Number(row[chartMetric] || 0), 0);
                  const peakRow = chartData.reduce(
                    (best, cur) => (Number(cur[chartMetric] || 0) > Number(best[chartMetric] || 0) ? cur : best),
                    chartData[0],
                  );
                  return (
                    <span className="admin-chart-pill">
                      <span>{totalMetric} kabuuan</span>
                      {peakRow && Number(peakRow[chartMetric] || 0) > 0 && (
                        <span>· Peak: {peakRow.label} ({peakRow[chartMetric]})</span>
                      )}
                    </span>
                  );
                })()}
              </div>

              <div className="admin-filter-row" style={{ marginBottom: 14 }}>
                {CHART_METRIC_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={`admin-filter-chip ${chartMetric === opt.key ? 'is-active' : ''}`}
                    onClick={() => setChartMetric(opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {loading ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}><div className="spinner" /></div>
              ) : chartData.length === 0 ? (
                <EmptyState icon={<BarChart3 size={30} />} title="Wala pang buwanang datos" description="Lalabas dito ang buwanang bilang kapag may mga record na." />
              ) : (
                <div style={{ width: '100%', height: 270 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                      <defs>
                        <linearGradient id="adminBarGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={activeChartMeta.color} stopOpacity={0.95} />
                          <stop offset="100%" stopColor={activeChartMeta.color} stopOpacity={0.68} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(18,59,38,0.09)'} />
                      <XAxis dataKey="label" tick={{ fill: darkMode ? '#A6B3BD' : '#4C6959', fontSize: 12, fontWeight: 600 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: darkMode ? '#A6B3BD' : '#4C6959', fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                      <Tooltip
                        cursor={{ fill: darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(22,163,74,0.06)' }}
                        contentStyle={{
                          background: darkMode ? '#1E2732' : '#FFFFFF',
                          border: `1px solid ${darkMode ? 'rgba(255,255,255,0.14)' : 'rgba(22,163,74,0.2)'}`,
                          borderRadius: 14,
                          boxShadow: darkMode ? '0 10px 26px rgba(0,0,0,0.4)' : '0 10px 24px rgba(15,45,28,0.12)',
                          color: darkMode ? '#F1F5F2' : '#123B26',
                          fontSize: 12.5,
                          fontWeight: 700,
                        }}
                      />
                      <Bar
                        dataKey={chartMetric}
                        name={activeChartMeta.label}
                        fill="url(#adminBarGrad)"
                        radius={[10, 10, 0, 0]}
                        maxBarSize={48}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            {/* Interactive Module Data Breakdown */}
            <Card variant="glass" padding="md">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 8 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Database size={18} color="var(--alpafarm-primary)" /> Bilang ng Datos bawat Table
                  </h3>
                  <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
                    Pindutin para buksan sa Datos Explorer
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => navigate('/admin/data')}>
                  Lahat
                </Button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {tableCatalog.slice(0, 8).map((item) => {
                  const pct = summaryStats.grandTotalRecords > 0
                    ? Math.max(4, Math.round((item.count / summaryStats.grandTotalRecords) * 100))
                    : 0;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      className="admin-breakdown-row"
                      onClick={() => {
                        setSelectedTableKey(item.key);
                        setDataCategory(item.category);
                        setLogModuleFilter(item.logModule === 'all' ? 'all' : item.logModule);
                        navigate('/admin/data');
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, width: '100%' }}>
                        <span style={{ fontWeight: 700, color: 'var(--alpafarm-text)', display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                          <span style={{ color: 'var(--alpafarm-primary)', display: 'inline-flex', flexShrink: 0 }}>{item.icon}</span>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
                        </span>
                        <span style={{ fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: 'var(--alpafarm-primary)', flexShrink: 0 }}>
                          {item.count.toLocaleString()}
                        </span>
                      </div>
                      <div className="admin-progress-track">
                        <div className="admin-progress-fill" style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>
          </div>

          {/* Top Active Farms Leaderboard */}
          <Card variant="glass" padding="none">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--neu-border-subtle)', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <PawPrint size={17} color="var(--alpafarm-primary)" /> Mga Pinaka-Aktibong Bukid (Top Farms by Data)
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
                  Pindutin ang bukid para suriin ang buong talaan
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => navigate('/admin/users')}>
                Tingnan Lahat ({users.length})
              </Button>
            </div>
            {loading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 36 }}><div className="spinner" /></div>
            ) : topFarms.length === 0 ? (
              <EmptyState icon={<Users size={30} />} title="Wala pang aktibong bukid" description="Wala pang naitalang records sa mga bukid." />
            ) : (
              <>
                <div className="table-wrap report-table-desktop" style={{ boxShadow: 'none', border: 'none' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Bukid / Account</th>
                        <th style={{ textAlign: 'center' }}>Hayop</th>
                        <th style={{ textAlign: 'center' }}>Timbang</th>
                        <th style={{ textAlign: 'center' }}>AI Scans</th>
                        <th style={{ textAlign: 'center' }}>Gamot & Bakuna</th>
                        <th style={{ textAlign: 'center' }}>Imbentaryo</th>
                        <th style={{ textAlign: 'center' }}>Gate Events</th>
                        <th style={{ textAlign: 'right' }}>Kabuuang Records</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topFarms.map((u) => {
                        const b = u.record_breakdown;
                        const label = u.farm_name || u.full_name || u.email;
                        return (
                          <tr key={u.id} style={{ cursor: 'pointer' }} onClick={() => void openFarmInspector(u)}>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <span className="admin-avatar-circle">{getInitials(label)}</span>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 700, fontSize: 13 }}>{label}</div>
                                  <div style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)' }}>{u.email}</div>
                                </div>
                              </div>
                            </td>
                            <td style={{ textAlign: 'center', fontWeight: 700 }}>{u.animal_count}</td>
                            <td style={{ textAlign: 'center' }}>{b?.weights ?? 0}</td>
                            <td style={{ textAlign: 'center' }}>{b?.screenings ?? 0}</td>
                            <td style={{ textAlign: 'center' }}>{(b?.treatments ?? 0) + (b?.vaccinations ?? 0)}</td>
                            <td style={{ textAlign: 'center' }}>{b?.inventory ?? 0}</td>
                            <td style={{ textAlign: 'center' }}>{b?.cameraGate ?? 0}</td>
                            <td style={{ textAlign: 'right', fontWeight: 900, color: 'var(--alpafarm-primary)', fontVariantNumeric: 'tabular-nums' }}>
                              {(u.total_records ?? 0).toLocaleString()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="report-cards-mobile">
                  {topFarms.map((u) => {
                    const b = u.record_breakdown;
                    const label = u.farm_name || u.full_name || u.email;
                    return (
                      <article
                        key={u.id}
                        className="admin-mobile-card"
                        onClick={() => void openFarmInspector(u)}
                        style={{ cursor: 'pointer' }}
                      >
                        <div className="admin-mobile-card-head">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                            <span className="admin-avatar-circle">{getInitials(label)}</span>
                            <div style={{ minWidth: 0 }}>
                              <strong style={{ display: 'block', fontSize: 13.5, color: 'var(--alpafarm-text)', overflowWrap: 'anywhere' }}>{label}</strong>
                              <span style={{ display: 'block', fontSize: 11.5, color: 'var(--alpafarm-text-secondary)', overflowWrap: 'anywhere' }}>{u.email}</span>
                            </div>
                          </div>
                          <Badge variant="success" size="sm">{(u.total_records ?? 0).toLocaleString()} rec</Badge>
                        </div>
                        <div className="admin-mobile-stat-grid">
                          <div className="admin-mobile-stat-box"><span>Hayop</span><strong>{u.animal_count}</strong></div>
                          <div className="admin-mobile-stat-box"><span>Timbang</span><strong>{b?.weights ?? 0}</strong></div>
                          <div className="admin-mobile-stat-box"><span>AI Scans</span><strong>{b?.screenings ?? 0}</strong></div>
                          <div className="admin-mobile-stat-box"><span>Gamot/Bakuna</span><strong>{(b?.treatments ?? 0) + (b?.vaccinations ?? 0)}</strong></div>
                          <div className="admin-mobile-stat-box"><span>Imbentaryo</span><strong>{b?.inventory ?? 0}</strong></div>
                          <div className="admin-mobile-stat-box"><span>Gate Events</span><strong>{b?.cameraGate ?? 0}</strong></div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </Card>
        </>
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SECTION 2: MGA USER AT BUKID                                        */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {section === 'users' && (
        <>
          <div className="admin-users-summary-strip" role="group" aria-label="Buod ng mga user">
            <button
              type="button"
              className={`admin-users-summary-chip ${roleFilter === 'all' && statusFilter === 'all' ? 'is-active' : ''}`}
              onClick={() => { setRoleFilter('all'); setStatusFilter('all'); }}
            >
              <span className="admin-users-summary-label">Lahat ng User</span>
              <span className="admin-users-summary-val">{summaryStats.totalUsers}</span>
            </button>
            <button
              type="button"
              className={`admin-users-summary-chip ${statusFilter === 'active' && roleFilter === 'all' ? 'is-active' : ''}`}
              onClick={() => { setRoleFilter('all'); setStatusFilter('active'); }}
            >
              <span className="admin-users-summary-label">Aktibo</span>
              <span className="admin-users-summary-val" style={{ color: 'var(--alpafarm-primary)' }}>{summaryStats.activeUsers}</span>
            </button>
            <button
              type="button"
              className={`admin-users-summary-chip ${roleFilter === 'farm_manager' ? 'is-active' : ''}`}
              onClick={() => { setRoleFilter('farm_manager'); setStatusFilter('all'); }}
            >
              <span className="admin-users-summary-label">Farm Manager</span>
              <span className="admin-users-summary-val">{summaryStats.farmManagers}</span>
            </button>
            <button
              type="button"
              className={`admin-users-summary-chip ${roleFilter === 'admin' ? 'is-active' : ''}`}
              onClick={() => { setRoleFilter('admin'); setStatusFilter('all'); }}
            >
              <span className="admin-users-summary-label">Admin</span>
              <span className="admin-users-summary-val">{summaryStats.admins}</span>
            </button>
          </div>

          <FilterToolbar
            rightAction={
              <span style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary)', fontWeight: 700 }}>
                {filteredUsers.length} sa {users.length} users
              </span>
            }
          >
            <FilterSearch placeholder="Maghanap ng email, pangalan, o bukid..." value={search} onChange={setSearch} minWidth={230} />
            <FilterSelect
              value={roleFilter}
              onChange={setRoleFilter}
              options={[
                { value: 'all', label: 'Lahat ng Tungkulin' },
                { value: 'admin', label: 'Admin' },
                { value: 'farm_manager', label: 'Farm Manager' },
              ]}
              ariaLabel="Filter tungkulin"
              minWidth={165}
            />
            <FilterSelect
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as 'all' | 'active' | 'inactive')}
              options={[
                { value: 'all', label: 'Lahat ng Katayuan' },
                { value: 'active', label: 'Aktibo' },
                { value: 'inactive', label: 'Hindi Aktibo' },
              ]}
              ariaLabel="Filter status"
              minWidth={145}
            />
            <FilterSelect
              value={sortBy}
              onChange={(v) => setSortBy(v as 'records' | 'animals' | 'newest' | 'login')}
              options={[
                { value: 'records', label: 'Pinakamaraming Data' },
                { value: 'animals', label: 'Pinakamaraming Hayop' },
                { value: 'login', label: 'Huling Pag-login' },
                { value: 'newest', label: 'Bagong Rehistro' },
              ]}
              ariaLabel="Sort users"
              minWidth={170}
            />
          </FilterToolbar>

          <Card variant="glass" padding="none">
            {loading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}><div className="spinner" /></div>
            ) : filteredUsers.length === 0 ? (
              <EmptyState icon={<Users size={32} />} title="Walang nahanap na user" description="Subukang palitan ang search o filter." />
            ) : (
              <>
                <div className="table-wrap report-table-desktop" style={{ boxShadow: 'none', border: 'none' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>User at Bukid</th>
                        <th>Tungkulin</th>
                        <th>Katayuan</th>
                        <th style={{ textAlign: 'center' }}>Hayop</th>
                        <th style={{ textAlign: 'right' }}>Kabuuang Data</th>
                        <th>Huling Login</th>
                        <th>Mga Aksyon</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredUsers.map((u) => {
                        const rb = roleBadgeStyle(u.role);
                        const isMe = u.id === user?.id;
                        const displayLabel = u.full_name || u.farm_name || u.email;
                        return (
                          <tr key={u.id} style={{ cursor: 'pointer', opacity: u.is_active ? 1 : 0.6 }} onClick={() => void openFarmInspector(u)}>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <span className="admin-avatar-circle">{getInitials(displayLabel)}</span>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                    <span>{u.full_name || u.email}</span>
                                    {isMe && <Badge variant="primary" size="sm">Ikaw</Badge>}
                                  </div>
                                  <div style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)' }}>
                                    {u.email}{u.farm_name ? ` · ${u.farm_name}` : ''}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td>
                              <span style={{ display: 'inline-flex', padding: '3px 9px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: rb.bg, border: `1px solid ${rb.border}`, color: rb.color, whiteSpace: 'nowrap' }}>
                                {rb.label}
                              </span>
                            </td>
                            <td>
                              <Badge variant={u.is_active ? 'success' : 'danger'} size="sm">
                                {u.is_active ? 'Aktibo' : 'Hindi Aktibo'}
                              </Badge>
                            </td>
                            <td style={{ textAlign: 'center', fontWeight: 700 }}>{u.animal_count}</td>
                            <td style={{ textAlign: 'right', fontWeight: 900, color: 'var(--alpafarm-primary)', fontVariantNumeric: 'tabular-nums' }}>
                              {(u.total_records ?? 0).toLocaleString()}
                            </td>
                            <td style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary)', whiteSpace: 'nowrap' }}>
                              {u.last_sign_in_at ? formatDate(u.last_sign_in_at) : 'Wala pa'}
                            </td>
                            <td onClick={(e) => e.stopPropagation()}>
                              <div className="admin-user-actions-wrap">
                                <Button variant="secondary" size="sm" title="Suriin ang datos ng bukid" onClick={() => void openFarmInspector(u)} leftIcon={<Eye size={13} />}>
                                  Suriin
                                </Button>
                                {canManageAccounts && !isMe && (
                                  <Button variant="ghost" size="sm" title="Palitan ang tungkulin" onClick={() => { setEditRoleUser(u); setNewRole(isAdminRole(u.role) ? 'super_admin' : 'farm_manager'); }} leftIcon={<UserCog size={13} />}>
                                    Role
                                  </Button>
                                )}
                                {canManageAccounts && (!isAdminRole(u.role) || role === 'super_admin' || isMe) && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    title="Palitan ang Email / Gmail"
                                    onClick={() => { setEditEmailUser(u); setEditEmailInput(u.email); }}
                                    leftIcon={<Pencil size={13} />}
                                  >
                                    Email
                                  </Button>
                                )}
                                {canManageAccounts && !isMe && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    title={u.is_active ? 'I-deactivate' : 'I-activate'}
                                    onClick={() => setConfirmDeactivate(u)}
                                    style={{ color: u.is_active ? '#F59E0B' : '#16A34A' }}
                                    leftIcon={u.is_active ? <UserMinus size={13} /> : <UserRoundCheck size={13} />}
                                  >
                                    {u.is_active ? 'I-off' : 'I-on'}
                                  </Button>
                                )}
                                <Button variant="ghost" size="sm" title="Magpadala ng password reset" onClick={() => void sendPasswordReset(u.email)} leftIcon={<Mail size={13} />}>
                                  Reset
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="report-cards-mobile">
                  {filteredUsers.map((u) => {
                    const rb = roleBadgeStyle(u.role);
                    const isMe = u.id === user?.id;
                    const displayLabel = u.full_name || u.farm_name || u.email;
                    return (
                      <article key={u.id} className="admin-mobile-card" onClick={() => void openFarmInspector(u)} style={{ cursor: 'pointer', opacity: u.is_active ? 1 : 0.65 }}>
                        <div className="admin-mobile-card-head">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                            <span className="admin-avatar-circle">{getInitials(displayLabel)}</span>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--alpafarm-text)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', overflowWrap: 'anywhere' }}>
                                <span>{u.full_name || u.email}</span>
                                {isMe && <Badge variant="primary" size="sm">Ikaw</Badge>}
                              </div>
                              <div style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)', overflowWrap: 'anywhere' }}>{u.email}</div>
                            </div>
                          </div>
                          <Badge variant={u.is_active ? 'success' : 'danger'} size="sm">{u.is_active ? 'Aktibo' : 'Hindi Aktibo'}</Badge>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                          <span style={{ display: 'inline-flex', padding: '2px 9px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: rb.bg, border: `1px solid ${rb.border}`, color: rb.color }}>
                            {rb.label}
                          </span>
                          <span style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)' }}>
                            Login: <strong>{u.last_sign_in_at ? formatDate(u.last_sign_in_at) : 'Wala pa'}</strong>
                          </span>
                        </div>

                        <div className="admin-mobile-stat-grid">
                          <div className="admin-mobile-stat-box"><span>Bukid</span><strong>{u.farm_name || '—'}</strong></div>
                          <div className="admin-mobile-stat-box"><span>Hayop</span><strong>{u.animal_count}</strong></div>
                          <div className="admin-mobile-stat-box"><span>Records</span><strong style={{ color: 'var(--alpafarm-primary)' }}>{(u.total_records ?? 0).toLocaleString()}</strong></div>
                        </div>

                        <div className="admin-user-actions-wrap" style={{ justifyContent: 'flex-start', paddingTop: 4, borderTop: '1px solid var(--neu-border-subtle)' }} onClick={(e) => e.stopPropagation()}>
                          <Button variant="secondary" size="sm" onClick={() => void openFarmInspector(u)} leftIcon={<Eye size={13} />}>Suriin</Button>
                          {canManageAccounts && (!isAdminRole(u.role) || role === 'super_admin' || isMe) && (
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Palitan ang Email / Gmail"
                              onClick={() => { setEditEmailUser(u); setEditEmailInput(u.email); }}
                              leftIcon={<Pencil size={13} />}
                            >
                              Email
                            </Button>
                          )}
                          {canManageAccounts && !isMe && (
                            <Button variant="ghost" size="sm" onClick={() => { setEditRoleUser(u); setNewRole(isAdminRole(u.role) ? 'super_admin' : 'farm_manager'); }} leftIcon={<UserCog size={13} />}>
                              Role
                            </Button>
                          )}
                          {canManageAccounts && !isMe && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirmDeactivate(u)}
                              style={{ color: u.is_active ? '#F59E0B' : '#16A34A' }}
                              leftIcon={u.is_active ? <UserMinus size={13} /> : <UserRoundCheck size={13} />}
                            >
                              {u.is_active ? 'I-off' : 'I-on'}
                            </Button>
                          )}
                          <Button variant="ghost" size="sm" onClick={() => void sendPasswordReset(u.email)} leftIcon={<Mail size={13} />}>
                            Reset
                          </Button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </Card>
        </>
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SECTION 3: DATOS NG SISTEMA                                         */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {section === 'data' && (
        <>
          <Card variant="glass" padding="md">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 17.5, fontWeight: 900, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Database size={18} color="var(--alpafarm-primary)" /> Imbentaryo ng Datos sa Database
                </h2>
                <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--alpafarm-text-secondary)' }}>
                  Kabuuang <strong>{summaryStats.grandTotalRecords.toLocaleString()}</strong> live records sa 19 tables ({filteredTables.length} ipinapakita)
                </p>
              </div>
              <div className="admin-filter-row">
                {([
                  ['all', 'Lahat'],
                  ['operations', 'Kalusugan & Timbang'],
                  ['herd', 'Kawan & Benta'],
                  ['inventory', 'Imbentaryo'],
                  ['camera', 'Camera Gate'],
                  ['audit', 'Audit & Accounts'],
                ] as Array<[DataCategory, string]>).map(([catKey, label]) => (
                  <button
                    key={catKey}
                    type="button"
                    className={`admin-filter-chip ${dataCategory === catKey ? 'is-active' : ''}`}
                    onClick={() => setDataCategory(catKey)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><div className="spinner" /></div>
            ) : (
              <div className="admin-data-grid">
                {filteredTables.map((tile) => {
                  const isSel = selectedTableKey === tile.key;
                  const pctNum = summaryStats.grandTotalRecords > 0
                    ? (tile.count / summaryStats.grandTotalRecords) * 100
                    : 0;
                  const pct = pctNum.toFixed(1);
                  return (
                    <button
                      key={tile.key}
                      type="button"
                      className={`admin-table-tile ${isSel ? 'is-selected' : ''}`}
                      onClick={() => {
                        setSelectedTableKey(isSel ? null : tile.key);
                        setLogModuleFilter(!isSel && tile.logModule !== 'all' ? tile.logModule : 'all');
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ display: 'inline-flex', padding: 8, borderRadius: 12, background: 'var(--alpafarm-primary-soft)', color: 'var(--alpafarm-primary)' }}>
                          {tile.icon}
                        </span>
                        <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--alpafarm-text-muted)', whiteSpace: 'nowrap' }}>
                          {pct}% ng DB
                        </span>
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 'clamp(20px, 4vw, 25px)', fontWeight: 900, color: 'var(--alpafarm-text)', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>
                          {tile.count.toLocaleString()}
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--alpafarm-text)', marginTop: 4, lineHeight: 1.25 }}>
                          {tile.label}
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--alpafarm-text-muted)', marginTop: 2, overflowWrap: 'anywhere' }}>
                          <code>{tile.tableName}</code>
                        </div>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--alpafarm-text-secondary)', lineHeight: 1.4, marginTop: 'auto' }}>
                        {tile.desc}
                      </div>
                      <div className="admin-progress-track" aria-hidden="true">
                        <div className="admin-progress-fill" style={{ width: `${Math.min(100, Math.max(pctNum > 0 ? 4 : 0, Math.round(pctNum)))}%` }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* System-wide Activity Log Feed */}
          <Card variant="glass" padding="none">
            <div className="admin-activity-head">
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <History size={17} color="var(--alpafarm-primary)" />
                  <span>Pinakabagong Kasaysayan sa Buong Sistema</span>
                  {selectedTableKey && (
                    <button
                      type="button"
                      className="admin-filter-chip is-active"
                      style={{ padding: '3px 10px', fontSize: 11 }}
                      onClick={() => { setSelectedTableKey(null); setLogModuleFilter('all'); }}
                    >
                      Filter: {logModuleFilter} ×
                    </button>
                  )}
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
                  Pinakabagong 45 pangyayari sa lahat ng account ({summaryStats.activityLogs.toLocaleString()} kabuuang logs)
                </p>
              </div>
              <div className="admin-activity-controls">
                <FilterSearch placeholder="Hanapin ang user, module, hayop..." value={logSearch} onChange={setLogSearch} minWidth={210} />
                <FilterSelect
                  value={logModuleFilter}
                  onChange={setLogModuleFilter}
                  options={[
                    { value: 'all', label: 'Lahat ng Module' },
                    ...(overview?.activityModules || []).map((m) => ({
                      value: m.module,
                      label: `${m.module} (${m.count.toLocaleString()})`,
                    })),
                  ]}
                  ariaLabel="Filter activity module"
                  minWidth={170}
                />
              </div>
            </div>

            {filteredActivity.length === 0 ? (
              <EmptyState icon={<History size={30} />} title="Walang katugmang log" description="Walang activity record na tugma sa napiling filter." />
            ) : (
              <>
                <div className="table-wrap report-table-desktop" style={{ boxShadow: 'none', border: 'none' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Petsa / Oras (PHT)</th>
                        <th>Account / Bukid</th>
                        <th>Module</th>
                        <th>Gawain</th>
                        <th>Detalye</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredActivity.map((log) => (
                        <tr key={log.id}>
                          <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{formatPhtDateTime(log.created_at)}</td>
                          <td>
                            <div style={{ fontWeight: 600, fontSize: 12.5 }}>{log.actor_name || log.farm_email || 'System'}</div>
                            {log.farm_name && <div style={{ fontSize: 11, color: 'var(--alpafarm-text-secondary)' }}>{log.farm_name}</div>}
                          </td>
                          <td><Badge variant="success" size="sm">{log.module}</Badge></td>
                          <td style={{ fontSize: 12.5, fontWeight: 600 }}>{log.action}</td>
                          <td style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>{log.entity_name || '—'}</td>
                          <td><Badge variant={log.status === 'success' ? 'success' : 'warning'} size="sm">{log.status || 'success'}</Badge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="report-cards-mobile">
                  {filteredActivity.map((log) => (
                    <article key={log.id} className="admin-mobile-card">
                      <div className="admin-mobile-card-head">
                        <Badge variant="success" size="sm">{log.module}</Badge>
                        <Badge variant={log.status === 'success' ? 'success' : 'warning'} size="sm">{log.status || 'success'}</Badge>
                      </div>
                      <div>
                        <strong style={{ display: 'block', fontSize: 13.5, color: 'var(--alpafarm-text)' }}>{log.action}</strong>
                        <span style={{ display: 'block', fontSize: 11.5, color: 'var(--alpafarm-text-secondary)', marginTop: 2, overflowWrap: 'anywhere' }}>
                          {log.actor_name || log.farm_email || 'System'}{log.farm_name ? ` · ${log.farm_name}` : ''}
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, fontSize: 11.5, color: 'var(--alpafarm-text-muted)', paddingTop: 6, borderTop: '1px solid var(--neu-border-subtle)' }}>
                        <span>{log.entity_name || 'Walang detalye'}</span>
                        <span>{formatPhtDateTime(log.created_at)}</span>
                      </div>
                    </article>
                  ))}
                </div>
              </>
            )}
          </Card>
        </>
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SECTION 3B: MGA MENSAHE AT SUPORTA (/admin/support)                 */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {section === 'support' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="admin-contact-card">
            <div style={{ minWidth: 0, flex: '1 1 280px' }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--alpafarm-primary)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={14} /> Kasalukuyang Contact Info para sa Magsasaka
              </div>
              <div style={{ fontSize: 13, color: 'var(--alpafarm-text-secondary)', marginTop: 4 }}>
                Ito ang lumalabas kapag pinindot ng mga magsasaka ang <strong>Makipag-ugnay sa Admin</strong> sa sidebar o login page:
              </div>
              <div className="admin-contact-chips">
                <span className="admin-contact-chip">
                  <Mail size={14} color="var(--alpafarm-primary)" />
                  {supportContact?.email || currentAdminEmail}
                </span>
                {(supportContact?.phone || adminPhone) && (
                  <span className="admin-contact-chip">
                    <Phone size={14} color="var(--alpafarm-primary)" />
                    {supportContact?.phone || adminPhone}
                  </span>
                )}
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => navigate('/admin/settings')} leftIcon={<Pencil size={13} />}>
              I-update sa Profile
            </Button>
          </div>

          <FilterToolbar
            rightAction={
              <span style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary)', fontWeight: 700 }}>
                {filteredSupportInquiries.length} mensahe ({openSupportCount} hindi pa nasagot)
              </span>
            }
          >
            <FilterSearch
              placeholder="Hanapin ang magsasaka, email, o mensahe..."
              value={supportSearch}
              onChange={setSupportSearch}
              minWidth={230}
            />
            <div className="admin-filter-row">
              {([
                ['all', 'Lahat'],
                ['open', `Bago (${supportInquiries.filter((i) => i.status === 'open').length})`],
                ['replied', `Nasagot (${supportInquiries.filter((i) => i.status === 'replied').length})`],
                ['resolved', `Naayos (${supportInquiries.filter((i) => i.status === 'resolved').length})`],
              ] as Array<['all' | 'open' | 'replied' | 'resolved', string]>).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`admin-filter-chip ${supportFilter === key ? 'is-active' : ''}`}
                  onClick={() => setSupportFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </FilterToolbar>

          {filteredSupportInquiries.length === 0 ? (
            <Card variant="glass" padding="lg">
              <EmptyState
                icon={<MessageSquare size={32} />}
                title="Walang mensahe mula sa magsasaka"
                description="Lalabas dito ang lahat ng katanungan o tulong na ipinadala ng mga magsasaka mula sa Makipag-ugnay sa Admin."
              />
            </Card>
          ) : (
            <div className="admin-support-list">
              {filteredSupportInquiries.map((item) => (
                <article
                  key={item.ticketId}
                  className={`admin-support-card ${item.status === 'open' ? 'is-open' : item.status === 'replied' ? 'is-replied' : 'is-resolved'}`}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0 }}>
                      <span className="admin-avatar-circle">{getInitials(item.senderName)}</span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 14.5, color: 'var(--alpafarm-text)' }}>{item.senderName}</strong>
                          <Badge variant="primary" size="sm">#{item.referenceCode}</Badge>
                          <Badge variant="default" size="sm">{item.category}</Badge>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary)', marginTop: 3, overflowWrap: 'anywhere' }}>
                          {item.senderEmail}
                          {item.senderPhone ? ` · ${item.senderPhone}` : ''}
                          {item.farmName ? ` · ${item.farmName}` : ''}
                        </div>
                      </div>
                    </div>
                    <Badge
                      variant={item.status === 'open' ? 'warning' : item.status === 'replied' ? 'info' : 'success'}
                      size="sm"
                    >
                      {item.status === 'open' ? 'Bagong Mensahe' : item.status === 'replied' ? 'Nasagot na' : 'Naayos na'}
                    </Badge>
                  </div>

                  <div className="admin-support-message">{item.message}</div>

                  {item.adminReply && (
                    <div className="admin-support-reply-box">
                      <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--alpafarm-primary)', marginBottom: 4 }}>
                        TUGON NG ADMIN {item.repliedAt ? `· ${formatPhtDateTime(item.repliedAt)}` : ''}
                      </div>
                      <div>{item.adminReply}</div>
                    </div>
                  )}

                  <div className="admin-support-card-footer">
                    <span style={{ fontSize: 11.5, color: 'var(--alpafarm-text-muted)' }}>
                      {formatPhtDateTime(item.createdAt)}
                    </span>
                    <div className="admin-support-card-actions">
                      <Button
                        variant="primary"
                        size="sm"
                        leftIcon={<Send size={13} />}
                        onClick={() => {
                          setReplyTarget(item);
                          setReplyText('');
                        }}
                      >
                        Mag-reply via Email
                      </Button>
                      {item.status !== 'resolved' ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          leftIcon={<CheckCircle size={13} />}
                          onClick={() => void handleUpdateSupportStatus(item, 'resolved')}
                        >
                          Markahang Naayos
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleUpdateSupportStatus(item, 'open')}
                        >
                          Buksan Muli
                        </Button>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SECTION 4: SISTEMA AT SEGURIDAD                                     */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {section === 'system' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="admin-system-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <span className="admin-header-icon-badge" style={{ background: loadError ? 'rgba(239,68,68,0.12)' : 'var(--alpafarm-primary)', color: loadError ? '#EF4444' : '#FFFFFF', border: 'none' }}>
                <ShieldCheck size={20} />
              </span>
              <div>
                <div style={{ fontSize: 15, fontWeight: 900, color: 'var(--alpafarm-text)' }}>
                  {loading ? 'Sinusuri ang kalusugan ng server…' : loadError ? 'May na-detect na babala sa koneksyon' : 'Lahat ng Pangunahing Serbisyo ay Online'}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--alpafarm-text-secondary)', marginTop: 2 }}>
                  Service-role API latency: <strong>{overview?.queryDurationMs ?? 0} ms</strong> · <strong>{summaryStats.grandTotalRecords.toLocaleString()}</strong> total records
                </div>
              </div>
            </div>
            <Badge variant={loadError ? 'danger' : 'success'} size="md">
              {loading ? 'Checking' : loadError ? 'Attention Needed' : 'Operational'}
            </Badge>
          </div>

          <div className="admin-system-grid">
            <Card variant="glass" padding="lg">
              <h2 style={{ margin: '0 0 14px', fontSize: 16.5, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Activity size={18} color="var(--alpafarm-primary)" /> Kalusugan ng Platform at Server
              </h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {[
                  { label: 'Admin Authentication Session', status: user ? `Aktibo (${currentAdminEmail})` : 'Walang session', ok: Boolean(user) },
                  { label: 'Admin Route & Role Isolation', status: 'Aktibo — Admin Workspace Only', ok: true },
                  { label: 'Database & Service-Role API', status: loading ? 'Sinusuri...' : loadError ? 'May Problema' : `Konektado (${overview?.queryDurationMs ?? 0} ms · ${summaryStats.grandTotalRecords.toLocaleString()} records)`, ok: loading ? null : !loadError },
                  { label: 'Farmer Support & Email Relay', status: `Handa (${openSupportCount} open tickets)`, ok: true },
                  { label: 'Client Web App Build', status: 'Online at Handa', ok: true },
                ].map((row) => (
                  <div key={row.label} className="admin-system-check-row">
                    <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--alpafarm-text)' }}>{row.label}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, fontWeight: 800, color: row.ok === null ? 'var(--alpafarm-warning)' : row.ok ? 'var(--alpafarm-success)' : 'var(--alpafarm-danger)' }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'currentColor' }} />
                      {row.status}
                    </span>
                  </div>
                ))}
              </div>
            </Card>

            <Card variant="glass" padding="lg">
              <h2 style={{ margin: '0 0 14px', fontSize: 16.5, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShieldCheck size={18} color="var(--alpafarm-primary)" /> Antas ng mga Tungkulin (Role Hierarchy)
              </h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {[
                  {
                    r: 'super_admin' as UserRole,
                    count: summaryStats.admins,
                    desc: 'Iisang buong Admin role: pamamahala ng mga user, pag-assign ng role, farm inspection, support inbox, at pagsubaybay sa lahat ng sistema data.',
                    scopes: ['/admin/*', 'User & Role Control', 'Support Inbox', 'Audit Export'],
                  },
                  {
                    r: 'farm_manager' as UserRole,
                    count: summaryStats.farmManagers,
                    desc: 'Gumagamit ng farm workspace para sa mga hayop, timbang, bakuna, gamutan, benta, at gate camera.',
                    scopes: ['Farm Dashboard', 'Herd & Health', 'Camera Gate', 'Reports'],
                  },
                ].map((item) => {
                  const rb = roleBadgeStyle(item.r);
                  return (
                    <div key={item.r} style={{ padding: 16, borderRadius: 16, background: rb.bg, border: `1px solid ${rb.border}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: 14.5, color: rb.color }}>{rb.label}</strong>
                        <span style={{ fontSize: 22, fontWeight: 900, color: rb.color, fontVariantNumeric: 'tabular-nums' }}>{item.count}</span>
                      </div>
                      <p style={{ margin: 0, fontSize: 12.5, color: 'var(--alpafarm-text-secondary)', lineHeight: 1.5 }}>{item.desc}</p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                        {item.scopes.map((scope) => (
                          <span key={scope} className="admin-meta-pill" style={{ background: 'var(--alpafarm-surface)' }}>
                            {scope}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SECTION 5: PROFILE SETTINGS (ADMIN ONLY)                            */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {section === 'settings' && (() => {
        const adminDisplayName = (adminName || profile?.full_name || user?.user_metadata?.full_name || currentAdminEmail.split('@')[0] || 'Administrator').trim();
        const adminInitials = adminDisplayName
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((part: string) => part[0]?.toUpperCase() || '')
          .join('') || 'AD';
        const rawAdminAvatar = user?.user_metadata?.avatar_url;
        const sessionAdminAvatar = typeof rawAdminAvatar === 'string'
          ? rawAdminAvatar
          : (typeof user?.user_metadata?.picture === 'string' ? user.user_metadata.picture : '');
        const resolvedAdminAvatar = adminAvatarOverride !== undefined ? (adminAvatarOverride || '') : sessionAdminAvatar;

        return (
          <div className="settings-page-wrap farmer-profile-page" style={{ maxWidth: '100%', padding: 0 }}>
            <Card variant="glass" padding="none" className="settings-card settings-hero-card">
              <div className="farmer-profile-banner" aria-hidden="true" />
              <div className="farmer-profile-hero-body">
                <div className="farmer-profile-hero">
                  <label
                    className={`farmer-profile-avatar farmer-profile-avatar-editable${uploadingAdminAvatar ? ' is-uploading' : ''}`}
                    title={uploadingAdminAvatar ? 'Nina-upload ang profile picture…' : 'Pindutin para palitan ang profile picture'}
                  >
                    {resolvedAdminAvatar && !adminAvatarLoadFailed ? (
                      <img
                        src={resolvedAdminAvatar}
                        alt={`Profile picture ni ${adminDisplayName}`}
                        referrerPolicy="no-referrer"
                        onError={() => setAdminAvatarLoadFailed(true)}
                      />
                    ) : (
                      <span aria-hidden="true">{adminInitials}</span>
                    )}
                    <span className="farmer-profile-avatar-camera" aria-hidden="true"><Camera size={14} /></span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleAdminAvatarUpload}
                      disabled={uploadingAdminAvatar}
                      aria-label="Mag-upload ng admin profile picture"
                    />
                  </label>

                  <div className="farmer-profile-meta">
                    <div className="farmer-profile-name-row">
                      <h2 className="farmer-profile-name">{adminDisplayName}</h2>
                      <span className="farmer-profile-role-badge">{getRoleLabel(role)}</span>
                    </div>
                    <div className="farmer-profile-sub">
                      {currentAdminEmail && <span><Mail size={13} /> {currentAdminEmail}</span>}
                      {adminPhone && <span><Phone size={13} /> {adminPhone}</span>}
                    </div>
                    <div className="farmer-profile-avatar-actions">
                      <small>{uploadingAdminAvatar ? 'Nina-upload ang larawan…' : 'Pindutin ang larawan para palitan.'}</small>
                      {resolvedAdminAvatar && (
                        <button
                          type="button"
                          className="farmer-profile-remove-photo"
                          onClick={handleAdminAvatarRemove}
                          disabled={uploadingAdminAvatar}
                        >
                          <Trash2 size={13} /> Tanggalin
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </Card>

            <Card variant="glass" padding="lg" className="settings-card farmer-profile-form-card">
              <div className="farmer-profile-card-head">
                <div className="farmer-profile-card-icon" aria-hidden="true">
                  <User size={18} />
                </div>
                <div>
                  <h3 className="settings-section-title">Personal na Impormasyon</h3>
                  <p className="settings-helper" style={{ marginBottom: 0 }}>
                    I-update ang iyong pangalan, numero ng telepono, at Email / Gmail.
                  </p>
                </div>
              </div>

              <div className="settings-form-grid farmer-profile-grid">
                <FormField label="Buong Pangalan">
                  <Input
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    placeholder="Ilagay ang pangalan"
                    autoComplete="name"
                  />
                </FormField>

                <FormField label="Numero ng Telepono">
                  <Input
                    value={adminPhone}
                    onChange={(e) => setAdminPhone(e.target.value)}
                    placeholder="0917 123 4567"
                    autoComplete="tel"
                  />
                </FormField>
              </div>

              <div className="farmer-profile-email-panel">
                <div className="farmer-profile-email-row">
                  <div className="farmer-profile-email-info">
                    <Mail size={15} />
                    <div>
                      <small>Nakarehistrong Email / Gmail</small>
                      <strong>{currentAdminEmail || 'Walang nakarehistrong email'}</strong>
                    </div>
                  </div>
                  <div className="farmer-profile-email-actions">
                    <span className="farmer-profile-verified-chip">
                      <CheckCircle2 size={13} /> Verified Account
                    </span>
                    {!editingAdminEmail && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => { setAdminEmailInput(currentAdminEmail); setEditingAdminEmail(true); }}
                        leftIcon={<Pencil size={13} />}
                      >
                        Palitan ang Email
                      </Button>
                    )}
                  </div>
                </div>
                {editingAdminEmail && (
                  <div className="farmer-profile-email-editor">
                    <FormField label="Bagong Email / Gmail Address">
                      <Input
                        type="email"
                        value={adminEmailInput}
                        onChange={(e) => setAdminEmailInput(e.target.value)}
                        placeholder="admin@alpasfarm.com"
                        autoComplete="email"
                        aria-label="Bagong Admin Email o Gmail Address"
                        disabled={savingAdminEmail}
                      />
                    </FormField>
                    <p className="farmer-profile-email-hint">
                      Mananatili ang iyong Admin role at lahat ng access kapag pinalitan ang Email / Gmail.
                    </p>
                    <div className="farmer-profile-email-editor-actions">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditingAdminEmail(false)}
                        disabled={savingAdminEmail}
                      >
                        Kanselahin
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => void handleSaveAdminEmail()}
                        loading={savingAdminEmail}
                        disabled={savingAdminEmail || !isValidAccountEmail(adminEmailInput) || normalizeEmailInput(adminEmailInput) === normalizeEmailInput(currentAdminEmail)}
                        leftIcon={<Save size={14} />}
                      >
                        I-update ang Gmail
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              <div className="settings-actions settings-actions-with-status farmer-profile-actions">
                <span className="farmer-profile-save-hint" aria-live="polite">
                  I-save ang mga pagbabago sa iyong profile
                </span>
                <Button
                  variant="primary"
                  size="md"
                  onClick={handleSaveAdminName}
                  loading={savingName}
                  leftIcon={<Save size={15} />}
                >
                  I-save ang Profile
                </Button>
              </div>
            </Card>

            <Card variant="glass" padding="lg" className="settings-card farmer-profile-form-card">
              <div className="farmer-profile-card-head">
                <div className="farmer-profile-card-icon" aria-hidden="true">
                  <KeyRound size={18} />
                </div>
                <div>
                  <h3 className="settings-section-title">Palitan ang Password</h3>
                  <p className="settings-helper" style={{ marginBottom: 0 }}>
                    Magtakda ng bagong password na may hindi bababa sa 8 karakter.
                  </p>
                </div>
              </div>

              <div className="settings-form-grid farmer-profile-grid">
                <FormField label="Bagong Password">
                  <div style={{ position: 'relative' }}>
                    <Input
                      type={showAdminNewPw ? 'text' : 'password'}
                      placeholder="Hindi bababa sa 8 karakter"
                      value={pwForm.newPw}
                      onChange={(e) => setPwForm((p) => ({ ...p, newPw: e.target.value }))}
                      autoComplete="new-password"
                      disabled={savingPw}
                      style={{ paddingRight: 40 }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminNewPw((v) => !v)}
                      aria-label={showAdminNewPw ? 'Itago ang bagong password' : 'Ipakita ang bagong password'}
                      style={{
                        position: 'absolute',
                        right: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: 'var(--color-text-muted, #64748B)',
                        display: 'flex',
                        alignItems: 'center',
                        padding: 4,
                      }}
                    >
                      {showAdminNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </FormField>

                <FormField label="Kumpirmahin ang Password">
                  <div style={{ position: 'relative' }}>
                    <Input
                      type={showAdminConfirmPw ? 'text' : 'password'}
                      placeholder="I-type muli ang bagong password"
                      value={pwForm.confirm}
                      onChange={(e) => setPwForm((p) => ({ ...p, confirm: e.target.value }))}
                      autoComplete="new-password"
                      disabled={savingPw}
                      style={{ paddingRight: 40 }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminConfirmPw((v) => !v)}
                      aria-label={showAdminConfirmPw ? 'Itago ang kumpirmasyon ng password' : 'Ipakita ang kumpirmasyon ng password'}
                      style={{
                        position: 'absolute',
                        right: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: 'var(--color-text-muted, #64748B)',
                        display: 'flex',
                        alignItems: 'center',
                        padding: 4,
                      }}
                    >
                      {showAdminConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </FormField>
              </div>

              <div className="settings-actions settings-actions-with-status farmer-profile-actions">
                <span className="farmer-profile-save-hint" aria-live="polite">
                  {pwForm.newPw && pwForm.newPw.length < 8
                    ? 'Kailangan ng hindi bababa sa 8 karakter'
                    : pwForm.confirm && pwForm.newPw !== pwForm.confirm
                      ? 'Hindi magkatugma ang password'
                      : 'Gamitin ang malakas na password para sa seguridad'}
                </span>
                <Button
                  variant="primary"
                  size="md"
                  onClick={handleAdminPasswordChange}
                  loading={savingPw}
                  disabled={savingPw || pwForm.newPw.length < 8 || pwForm.newPw !== pwForm.confirm}
                  leftIcon={<KeyRound size={15} />}
                >
                  I-update ang Password
                </Button>
              </div>
            </Card>
          </div>
        );
      })()}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* MODAL: INTERACTIVE FARM DATA INSPECTOR                              */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {inspectUser && (
        <Modal open={!!inspectUser} onClose={() => setInspectUser(null)} size="lg">
          <ModalHeader
            title={inspectUser.farm_name || inspectUser.full_name || inspectUser.email}
            subtitle={`${inspectUser.email} · ${getRoleLabel(inspectUser.role)}`}
            icon={<Database size={18} color="var(--alpafarm-primary)" />}
          />
          <ModalBody>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
              {([
                ['summary', 'Buod ng Datos'],
                ['animals', `Mga Hayop (${detail?.animals?.length ?? inspectUser.animal_count})`],
                ['care', 'Timbang, Scan & Gamot'],
                ['inventory', 'Imbentaryo & Gate'],
                ['logs', 'Activity Logs'],
              ] as Array<[InspectorTab, string]>).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  className={`admin-filter-chip ${inspectTab === k ? 'is-active' : ''}`}
                  onClick={() => setInspectTab(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {loadingDetail === inspectUser.id ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 36 }}><div className="spinner" /></div>
            ) : !detail ? (
              <p style={{ fontSize: 13, color: 'var(--alpafarm-text-secondary)' }}>Hindi ma-load ang detalye ng bukid.</p>
            ) : (
              <>
                {inspectTab === 'summary' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
                    {[
                      ['Kabuuang Records', detail.counts?.totalRecords ?? inspectUser.total_records ?? 0],
                      ['Mga Hayop', detail.counts?.animals ?? detail.animals.length],
                      ['Timbang', detail.counts?.weightRecords ?? 0],
                      ['AI Health Scans', detail.counts?.cameraHealthScreenings ?? 0],
                      ['Gamutan', detail.counts?.treatmentRecords ?? 0],
                      ['Bakuna', detail.counts?.vaccinations ?? 0],
                      ['Imbentaryo Items', detail.counts?.inventory ?? 0],
                      ['Stock Transactions', detail.counts?.inventoryTransactions ?? 0],
                      ['Inventory Usage', detail.counts?.inventoryUsage ?? 0],
                      ['Gate Sessions', detail.counts?.gateSessions ?? 0],
                      ['Gate Events', detail.counts?.gateEvents ?? 0],
                      ['CCTV Sessions', detail.counts?.countingSessions ?? 0],
                      ['Activity Logs', detail.counts?.activityLogs ?? 0],
                    ].map(([lbl, val]) => (
                      <div key={String(lbl)} style={{ padding: '10px 12px', borderRadius: 14, background: 'var(--neu-surface-soft)', border: '1px solid var(--neu-border-light)' }}>
                        <div style={{ fontSize: 11, color: 'var(--alpafarm-text-secondary)', fontWeight: 700 }}>{lbl}</div>
                        <div style={{ fontSize: 20, fontWeight: 900, color: 'var(--alpafarm-primary)', fontVariantNumeric: 'tabular-nums' }}>
                          {Number(val).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {inspectTab === 'animals' && (
                  detail.animals.length === 0 ? (
                    <p style={{ fontSize: 13, color: 'var(--alpafarm-text-secondary)' }}>Wala pang nakatalang hayop.</p>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, maxHeight: 300, overflowY: 'auto' }}>
                      {detail.animals.map((a: any) => (
                        <span
                          key={a.id}
                          style={{
                            padding: '5px 11px',
                            borderRadius: 10,
                            fontSize: 12,
                            fontWeight: 700,
                            background: isAnimalActive(a) ? 'var(--alpafarm-success-soft)' : 'var(--neu-surface-soft)',
                            color: isAnimalActive(a) ? 'var(--alpafarm-primary)' : 'var(--alpafarm-text-secondary)',
                            border: '1px solid var(--neu-border-light)',
                          }}
                        >
                          {a.name} ({a.tag_id}) · {a.species} {a.weight_kg ? `· ${a.weight_kg}kg` : ''}
                        </span>
                      ))}
                    </div>
                  )
                )}

                {inspectTab === 'care' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 320, overflowY: 'auto', fontSize: 12 }}>
                    <div>
                      <strong>Kamakailang Timbang ({detail.weightRecords.length} ipinapakita)</strong>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        {detail.weightRecords.slice(0, 8).map((w: any) => (
                          <span key={w.id} style={{ padding: '4px 9px', borderRadius: 8, background: 'var(--neu-surface-soft)' }}>
                            {formatDate(w.record_date)}: <strong>{w.weight_kg} kg</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                    <div>
                      <strong>Kamakailang Gamutan ({detail.treatments?.length ?? 0} ipinapakita)</strong>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        {(detail.treatments || []).slice(0, 8).map((t: any) => (
                          <span key={t.id} style={{ padding: '4px 9px', borderRadius: 8, background: 'var(--neu-surface-soft)' }}>
                            {t.medicine_name} ({t.dosage} {t.unit}) · {formatDate(t.start_date)}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div>
                      <strong>Kamakailang Bakuna ({detail.vaccinations.length} ipinapakita)</strong>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        {detail.vaccinations.slice(0, 8).map((v: any) => (
                          <span key={v.id} style={{ padding: '4px 9px', borderRadius: 8, background: 'var(--neu-surface-soft)' }}>
                            {v.vaccine_name} · {formatDate(v.date_given)}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {inspectTab === 'inventory' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 320, overflowY: 'auto', fontSize: 12 }}>
                    <div>
                      <strong>Stock Items ({detail.inventory?.length ?? 0})</strong>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        {(detail.inventory || []).map((i: any) => (
                          <span key={i.id} style={{ padding: '4px 9px', borderRadius: 8, background: 'var(--neu-surface-soft)' }}>
                            {i.name}: <strong>{i.quantity} {i.unit}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                    <div>
                      <strong>Camera Gate Sessions ({detail.gateSessions?.length ?? 0})</strong>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        {(detail.gateSessions || []).map((g: any) => (
                          <span key={g.id} style={{ padding: '4px 9px', borderRadius: 8, background: 'var(--neu-surface-soft)' }}>
                            {g.session_name || formatPhtDateTime(g.started_at)} · In {g.total_entry_count ?? 0} / Out {g.total_exit_count ?? 0}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {inspectTab === 'logs' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 320, overflowY: 'auto', fontSize: 12 }}>
                    {(detail.activityLogs || []).map((l: any) => (
                      <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 10, background: 'var(--neu-surface-soft)' }}>
                        <span><strong>[{l.module}]</strong> {l.action} · {l.entity_name || 'Record'}</span>
                        <span style={{ color: 'var(--alpafarm-text-secondary)', whiteSpace: 'nowrap' }}>{formatPhtDateTime(l.created_at)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setInspectUser(null)}>Isara</Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Role change modal */}
      {editRoleUser && (
        <Modal open={!!editRoleUser} onClose={() => setEditRoleUser(null)} size="md">
          <ModalHeader
            title="Palitan ang Tungkulin"
            subtitle={editRoleUser.email}
            icon={<UserCog size={18} color="var(--alpafarm-primary)" />}
          />
          <ModalBody>
            <div style={{ marginBottom: 14 }}>
              <label className="form-label">Kasalukuyang Tungkulin</label>
              <div style={{ fontSize: 13.5, fontWeight: 800, color: roleBadgeStyle(editRoleUser.role).color }}>
                {roleBadgeStyle(editRoleUser.role).label}
              </div>
            </div>
            <FormField label="Bagong Tungkulin" required>
              <Select value={newRole} onChange={(e) => setNewRole(e.target.value as UserRole)}>
                {ALL_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </Select>
            </FormField>
            {(newRole === 'super_admin' || newRole === 'system_admin') && (
              <div style={{ padding: '10px 14px', borderRadius: 12, background: 'var(--alpafarm-success-soft)', border: '1px solid rgba(32, 184, 106, 0.28)', marginTop: 12, fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
                Ang email na ito ay ididiretso sa Admin Console kapag nag-sign in at hindi papasok sa farm dashboard.
              </div>
            )}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setEditRoleUser(null)}>Kanselahin</Button>
            <Button variant="primary" onClick={handleRoleChange} loading={savingRole} disabled={savingRole || (isAdminRole(newRole) && isAdminRole(editRoleUser.role)) || newRole === editRoleUser.role}>
              Kumpirmahin
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Email / Gmail change modal */}
      {editEmailUser && (
        <Modal open={!!editEmailUser} onClose={() => !savingUserEmail && setEditEmailUser(null)} size="md">
          <ModalHeader
            title="Palitan ang Email / Gmail"
            subtitle={editEmailUser.full_name || editEmailUser.email}
            icon={<Mail size={18} color="var(--alpafarm-primary)" />}
          />
          <ModalBody>
            <div style={{ marginBottom: 14 }}>
              <label className="form-label">Kasalukuyang Email / Gmail</label>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--alpafarm-text)', wordBreak: 'break-word' }}>
                {editEmailUser.email}
              </div>
            </div>
            <FormField label="Bagong Email / Gmail Address" required>
              <Input
                type="email"
                value={editEmailInput}
                onChange={(e) => setEditEmailInput(e.target.value)}
                placeholder="bagong.pangalan@gmail.com"
                autoComplete="email"
                disabled={savingUserEmail}
              />
            </FormField>
            <div style={{ padding: '10px 14px', borderRadius: 12, background: 'var(--alpafarm-success-soft)', border: '1px solid rgba(32, 184, 106, 0.28)', marginTop: 12, fontSize: 12, color: 'var(--alpafarm-text-secondary)' }}>
              Mananatili ang tungkulin ({roleBadgeStyle(editEmailUser.role).label}) at lahat ng tala ng bukid pagkatapos ma-update ang email.
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setEditEmailUser(null)} disabled={savingUserEmail}>Kanselahin</Button>
            <Button
              variant="primary"
              onClick={() => void handleSaveUserEmail()}
              loading={savingUserEmail}
              disabled={
                savingUserEmail
                || !isValidAccountEmail(editEmailInput)
                || normalizeEmailInput(editEmailInput) === normalizeEmailInput(editEmailUser.email)
              }
            >
              I-update ang Gmail
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Support Reply Modal */}
      {replyTarget && (
        <Modal open={!!replyTarget} onClose={() => !sendingReply && setReplyTarget(null)} size="md">
          <ModalHeader
            title={`Sumagot kay ${replyTarget.senderName}`}
            subtitle={`${replyTarget.senderEmail} · #${replyTarget.referenceCode} (${replyTarget.category})`}
            icon={<Send size={18} color="var(--alpafarm-primary)" />}
          />
          <ModalBody>
            <div className="admin-support-message" style={{ marginBottom: 14 }}>
              {replyTarget.message}
            </div>
            <FormField label="Iyong Tugon sa Magsasaka" required>
              <textarea
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="Isulat ang iyong tugon. Direktang ipapadala ito sa email ng magsasaka..."
                rows={4}
                disabled={sendingReply}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 12,
                  border: '1px solid var(--alpafarm-border)',
                  background: 'var(--input-bg, var(--alpafarm-surface))',
                  color: 'var(--alpafarm-text)',
                  fontSize: 13.5,
                  fontFamily: 'inherit',
                  boxSizing: 'border-box',
                  resize: 'vertical',
                }}
              />
            </FormField>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setReplyTarget(null)} disabled={sendingReply}>
              Kanselahin
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleSendSupportReply()}
              loading={sendingReply}
              disabled={sendingReply || replyText.trim().length < 2}
              leftIcon={<Send size={14} />}
            >
              Ipadala ang Tugon
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Deactivation confirm */}
      <ConfirmDialog
        open={!!confirmDeactivate}
        title={confirmDeactivate?.is_active ? 'I-deactivate ang account?' : 'I-activate ang account?'}
        message={
          confirmDeactivate?.is_active
            ? `Mawawalan ng access si ${confirmDeactivate.email}, pero mananatili ang lahat ng farm records.`
            : `Maibabalik ang access ni ${confirmDeactivate?.email} sa ALPASFARM.`
        }
        confirmLabel={confirmDeactivate?.is_active ? 'I-deactivate' : 'I-activate'}
        danger={!!confirmDeactivate?.is_active}
        onConfirm={toggleAccountStatus}
        onCancel={() => setConfirmDeactivate(null)}
      />
    </div>
  );
}
