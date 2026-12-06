import React from 'react';
import {
  Archive,
  BarChart3,
  Bell,
  Database,
  DollarSign,
  Heart,
  HeartCrack,
  HeartPulse,
  History,
  LayoutDashboard,
  MessageSquare,
  Package,
  ScanLine,
  Settings as SettingsIcon,
  ShieldCheck,
  Stethoscope,
  Syringe,
  Users,
} from 'lucide-react';
import { GoatIcon } from './GoatIcon';

export interface NavItemConfig {
  to: string;
  label: string;
  icon: React.ReactNode;
  badgeKey?: 'notifications' | 'vaccinations' | 'inventory' | 'alerts';
  roles: ('farm_manager' | 'system_admin' | 'super_admin')[];
}

const FARM_ROLES: NavItemConfig['roles'] = ['farm_manager'];
const ADMIN_ROLES: NavItemConfig['roles'] = ['system_admin', 'super_admin'];

/** One source of truth for the active AlpasFarm navigation modules. */
export function getNavItemsForRole(role: string | null): NavItemConfig[] {
  const isAdmin = role === 'system_admin' || role === 'super_admin';

  // Administrators stay strictly inside the Admin Workspace modules
  if (isAdmin) {
    return [
      { to: '/admin', label: 'Admin Dashboard', icon: <LayoutDashboard size={20} strokeWidth={2.2} />, roles: ADMIN_ROLES },
      { to: '/admin/users', label: 'Mga User at Bukid', icon: <Users size={20} strokeWidth={2.2} />, roles: ADMIN_ROLES },
      { to: '/admin/data', label: 'Datos ng Sistema', icon: <Database size={20} strokeWidth={2.2} />, roles: ADMIN_ROLES },
      { to: '/admin/support', label: 'Mga Mensahe', icon: <MessageSquare size={20} strokeWidth={2.2} />, roles: ADMIN_ROLES },
      { to: '/admin/system', label: 'Sistema at Seguridad', icon: <ShieldCheck size={20} strokeWidth={2.2} />, roles: ADMIN_ROLES },
      { to: '/admin/settings', label: 'Aking Profile', icon: <SettingsIcon size={20} strokeWidth={2.2} />, roles: ADMIN_ROLES },
    ];
  }

  return [
    { to: '/dashboard', label: 'Kalagayan', icon: <LayoutDashboard size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/animals', label: 'Mga Hayop', icon: <GoatIcon size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/mortality', label: 'Mga Namatay na Hayop', icon: <HeartCrack size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/livestock-monitoring', label: 'Camera sa Gate', icon: <ScanLine size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/health-screening', label: 'Suriin ang Hayop', icon: <Stethoscope size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/inventory', label: 'Gamot at Damit', icon: <Package size={20} strokeWidth={2.2} />, badgeKey: 'inventory', roles: FARM_ROLES },
    { to: '/breeding', label: 'Pagpaparami', icon: <Heart size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/vaccinations', label: 'Bakuna', icon: <Syringe size={20} strokeWidth={2.2} />, badgeKey: 'vaccinations', roles: FARM_ROLES },
    { to: '/treatments', label: 'Gamutan', icon: <HeartPulse size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/sales', label: 'Benta', icon: <DollarSign size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/daily-alerts', label: 'Mga Paalala', icon: <Bell size={20} strokeWidth={2.2} />, badgeKey: 'alerts', roles: FARM_ROLES },
    { to: '/reports', label: 'Mga Ulat', icon: <BarChart3 size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/activity-log', label: 'Kasaysayan', icon: <History size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/settings', label: 'Aking Profile', icon: <SettingsIcon size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
    { to: '/archived-records', label: 'Mga Itinagong Tala', icon: <Archive size={20} strokeWidth={2.2} />, roles: FARM_ROLES },
  ];
}
