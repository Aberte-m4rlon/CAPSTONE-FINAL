import React from 'react';

export type LogoSize =
  | 'hero'
  | 'login'
  | 'header'
  | 'mobile-header'
  | 'sidebar'
  | 'sidebar-collapsed'
  | 'sm'
  | 'md'
  | 'lg'
  | 'custom';

export interface AlpasFarmLogoProps {
  size?: LogoSize;
  variant?: 'full' | 'emblem';
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
  onClick?: () => void;
  role?: string;
  tabIndex?: number;
}

const LOGO_SRC = '/icons/icon-256.webp?v=4';
const DEFAULT_ALT = 'ALPASFARM – Smart Livestock Management System';

export const AlpasFarmLogo: React.FC<AlpasFarmLogoProps> = ({
  size = 'md',
  variant = 'full',
  alt = DEFAULT_ALT,
  className = '',
  style = {},
  onClick,
  role,
  tabIndex,
}) => {
  // Collapsed emblem for narrow sidebar state (40px)
  if (variant === 'emblem' || size === 'sidebar-collapsed') {
    return (
      <div
        className={`alpas-logo-emblem-wrap alpas-logo-animated-wrap ${className}`}
        onClick={onClick}
        role={role || (onClick ? 'button' : undefined)}
        tabIndex={tabIndex ?? (onClick ? 0 : undefined)}
        style={{
          width: 40,
          height: 40,
          borderRadius: 11,
          overflow: 'hidden',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          cursor: onClick ? 'pointer' : 'default',
          userSelect: 'none',
          ...style,
        }}
        title={alt}
      >
        <img
          src={LOGO_SRC}
          alt={alt}
          className="alpas-logo-animated-img"
          loading="eager"
          decoding="async"
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: 'block',
          }}
        />
      </div>
    );
  }

  // Horizontal compact lockup for mobile top header bar
  if (size === 'mobile-header') {
    return (
      <div
        className={`alpas-logo-mobile-lockup ${className}`}
        onClick={onClick}
        role={role || (onClick ? 'button' : undefined)}
        tabIndex={tabIndex ?? (onClick ? 0 : undefined)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 9,
          cursor: onClick ? 'pointer' : 'default',
          userSelect: 'none',
          flexShrink: 0,
          ...style,
        }}
        title={alt}
      >
        <img
          src="/icons/icon-192.png?v=3"
          alt="ALPAS FARM"
          className="alpas-logo-animated-img"
          loading="eager"
          decoding="async"
          style={{
            width: 36,
            height: 36,
            borderRadius: 10,
            objectFit: 'contain',
            display: 'block',
            flexShrink: 0,
            boxShadow: '0 3px 10px rgba(7, 91, 53, 0.2)',
          }}
        />
        <span style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', lineHeight: 1.12 }}>
          <strong
            style={{
              fontSize: 14,
              fontWeight: 850,
              letterSpacing: '0.03em',
              color: 'var(--color-text-primary, #0F172A)',
            }}
          >
            ALPAS FARM
          </strong>
          <span
            style={{
              fontSize: 10,
              fontWeight: 600,
              color: 'var(--color-text-secondary, #64748B)',
            }}
          >
            Smart Livestock System
          </span>
        </span>
      </div>
    );
  }

  // Predefined responsive classes & styles based on location
  const sizeClasses: Record<LogoSize, string> = {
    hero: 'alpas-logo-hero',
    login: 'alpas-logo-login',
    header: 'alpas-logo-header',
    'mobile-header': 'alpas-logo-mobile-header',
    sidebar: 'alpas-logo-sidebar',
    'sidebar-collapsed': 'alpas-logo-sidebar-collapsed',
    sm: 'alpas-logo-sm',
    md: 'alpas-logo-md',
    lg: 'alpas-logo-lg',
    custom: '',
  };

  return (
    <div
      className={`alpas-logo-container ${sizeClasses[size] || ''} ${className}`}
      onClick={onClick}
      role={role || (onClick ? 'button' : undefined)}
      tabIndex={tabIndex ?? (onClick ? 0 : undefined)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        cursor: onClick ? 'pointer' : 'default',
        userSelect: 'none',
        lineHeight: 0,
        ...style,
      }}
      title={alt}
    >
      <span className="alpas-logo-art alpas-logo-animated-art">
        <img
          src={LOGO_SRC}
          alt={alt}
          width={256}
          height={256}
          className="alpas-official-logo-img"
          loading="eager"
          decoding="async"
          fetchPriority="high"
          style={{
            width: 'auto',
            height: 'auto',
            maxWidth: '100%',
            objectFit: 'contain',
            display: 'block',
          }}
        />
        <span className="alpas-official-logo-tagline" aria-hidden="true">
          SMART LIVESTOCK MANAGEMENT
        </span>
      </span>
    </div>
  );
};

export default AlpasFarmLogo;
