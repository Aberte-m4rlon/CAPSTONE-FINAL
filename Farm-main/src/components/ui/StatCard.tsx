import { type ReactNode } from 'react';
import { Card } from './Card';
import { TrendingUp, TrendingDown, ChevronRight } from 'lucide-react';

export type StatCardStatus = 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

export interface StatCardProps {
  title?: string;
  label?: string;
  value: string | number;
  description?: string;
  subtitle?: string;
  subtext?: string;
  icon?: ReactNode;
  status?: StatCardStatus;
  accentColor?: string;
  statusColor?: string;
  change?: string | number;
  changeType?: 'warning' | 'neutral' | 'positive' | 'negative' | string;
  trend?: {
    value: number | string;
    isPositive?: boolean;
    label?: string;
  };
  loading?: boolean;
  onClick?: () => void;
  className?: string;
}

export function StatCard({
  title,
  label,
  value,
  description,
  subtitle,
  subtext,
  icon,
  status = 'default',
  accentColor,
  statusColor,
  change,
  changeType,
  trend,
  loading = false,
  onClick,
  className = '',
}: StatCardProps) {
  const displayTitle = title ?? label ?? '';
  const displayDesc = description ?? subtitle ?? subtext;

  const colorInput = accentColor ?? statusColor;

  // ── Status styling ──
  const effectiveStatus = colorInput 
    ? (colorInput === 'red' || colorInput === 'danger' ? 'danger' 
       : colorInput === 'green' || colorInput === 'success' || colorInput === 'positive' ? 'success'
       : colorInput === 'orange' || colorInput === 'warning' ? 'warning'
       : colorInput === 'blue' || colorInput === 'info' ? 'info'
       : colorInput === 'primary' || colorInput === 'accent' ? 'primary' : 'default')
    : status;

  const effectiveTrend = trend ?? (change ? {
    value: change,
    isPositive: changeType === 'positive' || (typeof change === 'string' && change.startsWith('+')),
    label: undefined,
  } : undefined);

  const getStatusStyles = () => {
    switch (effectiveStatus) {
      case 'primary':
        return {
          iconBg: 'rgba(34, 197, 94, 0.16)',
          iconColor: 'var(--alpafarm-primary, #22C55E)',
          badgeBorder: 'rgba(34, 197, 94, 0.24)',
        };
      case 'danger':
        return {
          iconBg: 'rgba(239, 68, 68, 0.14)',
          iconColor: 'var(--color-danger, #EF4444)',
          badgeBorder: 'rgba(239, 68, 68, 0.25)',
        };
      case 'warning':
        return {
          iconBg: 'rgba(245, 158, 11, 0.14)',
          iconColor: 'var(--color-warning, #F59E0B)',
          badgeBorder: 'rgba(245, 158, 11, 0.25)',
        };
      case 'success':
        return {
          iconBg: 'rgba(34, 197, 94, 0.16)',
          iconColor: 'var(--alpafarm-primary, #22C55E)',
          badgeBorder: 'rgba(34, 197, 94, 0.24)',
        };
      case 'info':
        return {
          iconBg: 'rgba(34, 197, 94, 0.16)',
          iconColor: 'var(--alpafarm-primary, #22C55E)',
          badgeBorder: 'rgba(34, 197, 94, 0.24)',
        };
      case 'default':
      default:
        return {
          iconBg: 'rgba(34, 197, 94, 0.16)',
          iconColor: 'var(--alpafarm-primary, #22C55E)',
          badgeBorder: 'rgba(34, 197, 94, 0.24)',
        };
    }
  };

  const { iconBg, iconColor } = getStatusStyles();

  return (
    <Card
      variant={onClick ? 'interactive' : 'default'}
      padding="md"
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      } : undefined}
      className={`alpas-stat-card ${onClick ? 'is-clickable' : ''} ${className}`}
    >
      <div className="alpas-stat-header">
        <div className="alpas-stat-info">
          <span className="alpas-stat-title" style={{ color: 'var(--alpafarm-text-secondary, #4C6959)', fontWeight: 700 }}>
            {displayTitle}
          </span>
          {loading ? (
            <div className="alpas-stat-loading" />
          ) : (
            <div className="alpas-stat-value" style={{ color: 'var(--alpafarm-primary, #238B45)', fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>
              {value}
            </div>
          )}
        </div>

        {icon && (
          <div
            className="alpas-stat-icon"
            style={{
              background: iconBg,
              color: iconColor,
              border: '1px solid rgba(35, 139, 69, 0.16)',
            }}
          >
            {icon}
          </div>
        )}
      </div>

      {(displayDesc || effectiveTrend || onClick) && (
        <div className="alpas-stat-footer" style={{ justifyContent: 'space-between', width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {effectiveTrend && (
              <span
                className={`alpas-stat-trend ${effectiveTrend.isPositive ? 'trend-positive' : 'trend-negative'}`}
              >
                {effectiveTrend.isPositive ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                {effectiveTrend.value}
              </span>
            )}
            {displayDesc && (
              <span className="alpas-stat-desc" style={{ color: 'var(--alpafarm-text-secondary, #50645A)' }}>
                {displayDesc}
              </span>
            )}
          </div>
          {onClick && (
            <ChevronRight size={14} className="alpas-stat-chevron" aria-hidden="true" />
          )}
        </div>
      )}
    </Card>
  );
}
