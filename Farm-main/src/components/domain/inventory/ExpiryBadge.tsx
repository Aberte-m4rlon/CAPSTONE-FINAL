import { Badge, type BadgeVariant } from '../../ui/Badge';
import { Calendar, AlertTriangle, AlertOctagon } from 'lucide-react';

export interface ExpiryBadgeProps {
  expiryDate?: string | null;
  size?: 'sm' | 'md';
}

export function ExpiryBadge({ expiryDate, size = 'sm' }: ExpiryBadgeProps) {
  if (!expiryDate) return null;

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const exp = expiryDate.includes('T') ? new Date(expiryDate) : new Date(`${expiryDate}T00:00:00`);
  if (Number.isNaN(exp.getTime())) return null;
  const expStart = new Date(exp.getFullYear(), exp.getMonth(), exp.getDate()).getTime();
  const diffDays = Math.round((expStart - todayStart) / (1000 * 60 * 60 * 24));

  let variant: BadgeVariant = 'neutral';
  let label = `Exp: ${expiryDate}`;
  let Icon = Calendar;

  if (diffDays < 0) {
    variant = 'danger';
    Icon = AlertOctagon;
    label = `Expired na (${Math.abs(diffDays)}d ago)`;
  } else if (diffDays === 0) {
    variant = 'warning';
    Icon = AlertTriangle;
    label = 'Mag-e-expire ngayon';
  } else if (diffDays <= 30) {
    variant = 'warning';
    Icon = AlertTriangle;
    label = `Malapit nang Mag-expire (${diffDays}d)`;
  }

  return (
    <Badge
      variant={variant}
      size={size}
      icon={<Icon size={size === 'sm' ? 12 : 14} />}
    >
      {label}
    </Badge>
  );
}
