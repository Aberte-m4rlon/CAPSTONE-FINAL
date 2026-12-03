import { createContext, useContext, useEffect, useId, useRef, Children, isValidElement, type ReactNode, type HTMLAttributes } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { Button } from './Button';
import {
  useModalFeedbackLifecycle,
  type ModalAnimationPhase,
  type ModalFeedbackEvent,
  type ModalFeedbackType,
} from '../../lib/modalFeedback';
import {
  ModalStatusBanner,
  ModalSuccessOverlay,
  useModalValidationFeedback,
} from './ModalStatusFeedback';

const ModalStatusContext = createContext<{
  feedback: ModalFeedbackEvent | null;
  dismissFeedback: () => void;
  phase: ModalAnimationPhase;
} | null>(null);

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | 'full';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: ModalSize;
  closeOnEsc?: boolean;
  closeOnOverlayClick?: boolean;
  feedback?: { type: ModalFeedbackType; message: string } | null;
  className?: string;
  role?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-label'?: string;
}

// ── Body Scroll Lock & Modal State Tracking (Ref-counted for nested modals) ─
let openModalCount = 0;
let prevBodyOverflow = '';
let prevBodyPaddingRight = '';
let nextUiModalSeq = 1;
const openModalStack: number[] = [];

function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;

    if (openModalCount === 0) {
      prevBodyOverflow = document.body.style.overflow;
      prevBodyPaddingRight = document.body.style.paddingRight;
      const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;

      document.body.style.overflow = 'hidden';
      document.body.classList.add('modal-open');
      document.body.setAttribute('data-modal-open', 'true');

      if (scrollbarWidth > 0) {
        document.body.style.paddingRight = `${scrollbarWidth}px`;
      }
    }
    openModalCount++;

    return () => {
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = prevBodyOverflow;
        document.body.style.paddingRight = prevBodyPaddingRight;
        document.body.classList.remove('modal-open');
        document.body.removeAttribute('data-modal-open');
      }
    };
  }, [active]);
}

function hasCompoundModalChild(nodes: ReactNode): boolean {
  return Children.toArray(nodes).some((child) => {
    if (!isValidElement(child)) return false;
    const type = child.type as any;
    const props = (child.props && typeof child.props === 'object' ? child.props : {}) as Record<string, any>;
    if (
      type === ModalHeader ||
      type === ModalBody ||
      type === ModalFooter ||
      type?.name === 'ModalHeader' ||
      type?.name === 'ModalBody' ||
      type?.name === 'ModalFooter' ||
      props.className?.includes?.('alpas-modal-body') ||
      props.className?.includes?.('alpas-modal-header')
    ) {
      return true;
    }
    if (type === 'form' && props.children) {
      return hasCompoundModalChild(props.children);
    }
    return false;
  });
}

// ── Main Modal Component ──────────────────────────────────────────────────────
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = 'md',
  closeOnEsc = true,
  closeOnOverlayClick = true,
  feedback: explicitFeedback,
  className = '',
  role = 'dialog',
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-label': ariaLabel,
}: ModalProps) {
  const reactId = useId();
  const modalIdRef = useRef<number | null>(null);
  if (modalIdRef.current === null) {
    modalIdRef.current = nextUiModalSeq++;
  }
  const dialogRef = useRef<HTMLDivElement>(null);

  const {
    rendered,
    phase,
    feedback,
    animKind,
    animKey,
    triggerFeedback,
    dismissFeedback,
  } = useModalFeedbackLifecycle(open, modalIdRef.current, explicitFeedback);

  useScrollLock(rendered);
  useModalValidationFeedback(open && rendered, dialogRef, triggerFeedback, dismissFeedback);

  // Track modal stacking order so Escape closes only the topmost modal
  useEffect(() => {
    if (!open) return;
    const id = modalIdRef.current!;
    openModalStack.push(id);
    return () => {
      const idx = openModalStack.lastIndexOf(id);
      if (idx !== -1) openModalStack.splice(idx, 1);
    };
  }, [open]);

  // Keyboard Escape Handler
  useEffect(() => {
    if (!open || !closeOnEsc) return;
    const id = modalIdRef.current!;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openModalStack[openModalStack.length - 1] === id) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, closeOnEsc, onClose]);

  if (!rendered) return null;

  const getMaxWidth = (): string => {
    switch (size) {
      case 'sm': return '420px';
      case 'lg': return '720px';
      case 'xl': return '900px';
      case 'full': return '96vw';
      case 'md':
      default:   return '560px';
    }
  };

  // Inspect children (including inside <form>) to determine if caller already provided compound elements
  const hasCompoundContent = hasCompoundModalChild(children);

  const phaseClass = `alpas-modal-phase-${phase}`;
  const feedbackAnimClass = animKind
    ? `alpas-modal-anim-${animKind}-${animKey % 2 === 0 ? 'a' : 'b'}`
    : '';
  const isExiting = phase === 'exiting' || phase === 'exiting-success';

  return (
    <div
      id={`alpas-modal-${reactId}`}
      className={`alpas-modal-overlay ${phaseClass}`}
      onClick={!isExiting && closeOnOverlayClick ? onClose : undefined}
      role={role}
      aria-modal="true"
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      aria-label={ariaLabel}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(10, 14, 20, 0.58)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'max(8px, env(safe-area-inset-top, 8px)) max(8px, env(safe-area-inset-right, 8px)) max(8px, env(safe-area-inset-bottom, 8px)) max(8px, env(safe-area-inset-left, 8px))',
        boxSizing: 'border-box',
        pointerEvents: isExiting ? 'none' : 'auto',
      }}
    >
      <div
        ref={dialogRef}
        className={`alpas-modal alpas-modal-${size} ${phaseClass} ${feedbackAnimClass} ${feedback ? `has-feedback-${feedback.type}` : ''} ${className}`}
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: getMaxWidth(),
          maxHeight: 'min(92dvh, calc(100dvh - 24px))',
          background: 'var(--neu-surface, var(--color-surface, #FFFFFF))',
          border: '1px solid var(--neu-border-light, var(--color-border, rgba(226, 232, 240, 0.95)))',
          borderRadius: 'clamp(18px, 3.5vw, 26px)',
          boxShadow: 'var(--neu-shadow-modal, var(--shadow-modal, 0 24px 64px rgba(15, 23, 42, 0.25)))',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxSizing: 'border-box',
        }}
      >
        <ModalStatusContext.Provider value={{ feedback, dismissFeedback, phase }}>
          {/* If title or subtitle prop is supplied, render standard props-driven layout */}
          {(title || subtitle) ? (
            <>
              <ModalHeader onClose={onClose} subtitle={subtitle}>
                {title}
              </ModalHeader>
              <ModalBody>{children}</ModalBody>
              {footer && <ModalFooter>{footer}</ModalFooter>}
            </>
          ) : hasCompoundContent ? (
            /* Compound components already contain ModalHeader, ModalBody, ModalFooter as direct flex children */
            children
          ) : (
            /* Simple children without title/compound headers */
            <>
              <ModalBody>{children}</ModalBody>
              {footer && <ModalFooter>{footer}</ModalFooter>}
            </>
          )}
        </ModalStatusContext.Provider>

        {phase === 'exiting-success' && (
          <ModalSuccessOverlay message={feedback?.message} />
        )}
      </div>
    </div>
  );
}

// ── ModalHeader ───────────────────────────────────────────────────────────────
export interface ModalHeaderProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  onClose?: () => void;
}

export function ModalHeader({
  title,
  subtitle,
  icon,
  children,
  onClose,
  className = '',
  style,
  ...props
}: ModalHeaderProps) {
  const displayTitle = title ?? children;

  return (
    <div
      className={`alpas-modal-header ${className}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '14px 18px',
        borderBottom: '1px solid var(--neu-border-subtle, var(--color-border-light, rgba(226, 232, 240, 0.8)))',
        position: 'sticky',
        top: 0,
        background: 'var(--neu-surface, var(--color-surface, #FFFFFF))',
        flexShrink: 0,
        zIndex: 20,
        ...style,
      }}
      {...props}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1, paddingRight: 10 }}>
        {icon && (
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 'var(--radius-sm, 10px)',
              background: 'var(--alpafarm-primary-soft)',
              color: 'var(--alpafarm-primary-strong)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {icon}
          </div>
        )}
        <div style={{ minWidth: 0, flex: 1 }}>
          <h3
            style={{
              margin: 0,
              fontSize: '16px',
              fontWeight: 700,
              color: 'var(--color-text-primary, #1F2933)',
              letterSpacing: '-0.01em',
              lineHeight: 1.3,
            }}
          >
            {displayTitle}
          </h3>
          {subtitle && (
            <p
              style={{
                margin: '2px 0 0 0',
                fontSize: '12px',
                color: 'var(--color-text-muted, #667085)',
                lineHeight: 1.35,
              }}
            >
              {subtitle}
            </p>
          )}
        </div>
      </div>

      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Isara"
          style={{
            minWidth: 36,
            minHeight: 36,
            width: 36,
            height: 36,
            borderRadius: '12px',
            background: 'var(--neu-surface-raised, rgba(148, 163, 184, 0.12))',
            border: '1px solid var(--neu-border-light, transparent)',
            boxShadow: 'var(--neu-shadow-xs)',
            color: 'var(--alpafarm-text-secondary, #475569)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            flexShrink: 0,
            transition: 'all 0.15s ease',
          }}
        >
          <X size={18} />
        </button>
      )}
    </div>
  );
}

// ── ModalBody ─────────────────────────────────────────────────────────────────
export function ModalBody({
  children,
  className = '',
  style,
  onFocusCapture,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  const statusCtx = useContext(ModalStatusContext);

  // Mobile virtual keyboard auto-centering
  const handleFocusCapture = (e: React.FocusEvent<HTMLDivElement>) => {
    onFocusCapture?.(e);
    const target = e.target as HTMLElement;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      setTimeout(() => {
        target.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
          inline: 'nearest',
        });
      }, 300);
    }
  };

  return (
    <div
      className={`alpas-modal-body ${className}`}
      onFocusCapture={handleFocusCapture}
      style={{
        padding: '16px 18px max(28px, env(safe-area-inset-bottom, 28px))',
        overflowY: 'auto',
        overflowX: 'hidden',
        WebkitOverflowScrolling: 'touch',
        touchAction: 'pan-y',
        overscrollBehavior: 'contain',
        flex: '1 1 auto',
        minHeight: 0,
        ...style,
      }}
      {...props}
    >
      {statusCtx?.feedback && statusCtx.phase !== 'exiting-success' && (
        <div style={{ marginBottom: 12 }}>
          <ModalStatusBanner feedback={statusCtx.feedback} onDismiss={statusCtx.dismissFeedback} />
        </div>
      )}
      {children}
    </div>
  );
}

// ── ModalFooter ───────────────────────────────────────────────────────────────
export function ModalFooter({
  children,
  className = '',
  style,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`alpas-modal-footer ${className}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: '10px',
        padding: '12px 18px max(14px, env(safe-area-inset-bottom, 14px))',
        borderTop: '1px solid var(--neu-border-subtle, var(--color-border-light, rgba(226, 232, 240, 0.8)))',
        background: 'var(--neu-surface, var(--color-surface, #FFFFFF))',
        flexShrink: 0,
        position: 'sticky',
        bottom: 0,
        zIndex: 20,
        ...style,
      }}
      {...props}
    >
      {children}
    </div>
  );
}

// ── Reusable Confirm Dialog ───────────────────────────────────────────────────
export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  variant?: 'danger' | 'warning' | 'primary';
  danger?: boolean;
  loading?: boolean;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Kumpirmahin',
  cancelLabel = 'Huwag Muna',
  onConfirm,
  onCancel,
  variant,
  danger,
  loading = false,
}: ConfirmDialogProps) {
  const effectiveVariant = danger ? 'danger' : (variant ?? 'danger');
  const isWarningOrDanger = effectiveVariant === 'warning' || effectiveVariant === 'danger';

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      role="alertdialog"
      className={isWarningOrDanger ? 'alpas-modal-anim-warning-a' : ''}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={effectiveVariant}
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <span
          className={`alpas-confirm-icon-pulse ${effectiveVariant === 'danger' ? 'is-danger' : ''}`}
          aria-hidden="true"
          style={
            effectiveVariant === 'primary'
              ? {
                  background: 'var(--alpafarm-primary-soft)',
                  color: 'var(--alpafarm-primary-strong)',
                  borderColor: 'rgba(32, 184, 106, 0.3)',
                  animation: 'none',
                }
              : undefined
          }
        >
          {isWarningOrDanger ? <AlertTriangle size={19} /> : <CheckCircle2 size={19} />}
        </span>
        <div style={{ fontSize: '14px', lineHeight: 1.55, color: 'var(--alpafarm-text-secondary, #475569)', flex: 1 }}>
          {message}
        </div>
      </div>
    </Modal>
  );
}
