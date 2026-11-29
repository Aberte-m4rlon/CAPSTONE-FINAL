import { AdminPage, roleBadgeStyle } from './AdminPage';
import { type UserRole } from '../lib/auth';

export function roleBadge(role: UserRole) {
  const styled = roleBadgeStyle(role);
  return {
    ...styled,
    bg: role === 'farm_manager' ? 'var(--neu-surface-soft, var(--alpafarm-surface-soft))' : styled.bg,
  };
}

export function SuperAdminPage() {
  return <AdminPage />;
}
