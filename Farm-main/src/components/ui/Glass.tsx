import type { HTMLAttributes, ReactNode } from 'react';
import { Card, type CardProps } from './Card';
import { Button, type ButtonProps } from './Button';
import { Input, type InputProps } from './Input';
import { Badge, type BadgeProps } from './Badge';
import { Modal, type ModalProps } from './Modal';
import { StatCard, type StatCardProps } from './StatCard';

export type GlassVariant = 'light' | 'medium' | 'strong' | 'dark' | 'green';

const GLASS_CLASS_MAP: Record<GlassVariant, string> = {
  light: 'glass-light',
  medium: 'glass-medium',
  strong: 'glass-strong',
  dark: 'glass-dark',
  green: 'glass-green',
};

export interface GlassPanelProps extends HTMLAttributes<HTMLDivElement> {
  variant?: GlassVariant;
  children: ReactNode;
}

/** Reusable frosted glass surface container. */
export function GlassPanel({ variant = 'medium', className = '', children, ...props }: GlassPanelProps) {
  return (
    <div className={`${GLASS_CLASS_MAP[variant]} ${className}`.trim()} {...props}>
      {children}
    </div>
  );
}

/** Frosted glass card primitive. */
export function GlassCard({ className = '', ...props }: CardProps) {
  return <Card className={`glass-card ${className}`.trim()} {...props} />;
}

/** Frosted glass button primitive. */
export function GlassButton({ className = '', ...props }: ButtonProps) {
  return <Button className={`glass-btn ${className}`.trim()} {...props} />;
}

/** Frosted glass input primitive. */
export function GlassInput({ className = '', ...props }: InputProps) {
  return <Input className={`glass-input ${className}`.trim()} {...props} />;
}

/** Frosted glass badge primitive. */
export function GlassBadge(props: BadgeProps) {
  return <Badge {...props} />;
}

/** Frosted glass modal primitive. */
export function GlassModal(props: ModalProps) {
  return <Modal {...props} />;
}

/** Frosted glass stat card primitive. */
export function GlassStatCard(props: StatCardProps) {
  return <StatCard {...props} />;
}

export interface GlassPageContainerProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

/** Standard glass page container with consistent vertical spacing. */
export function GlassPageContainer({ className = '', children, ...props }: GlassPageContainerProps) {
  return (
    <div className={`alpas-page-container ${className}`.trim()} style={{ display: 'flex', flexDirection: 'column', gap: 16 }} {...props}>
      {children}
    </div>
  );
}
