import { useEffect, useRef, type RefObject } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ModalFeedbackEvent, ModalFeedbackType } from '../../lib/modalFeedback';

const FEEDBACK_META: Record<ModalFeedbackType, { heading: string }> = {
  success: { heading: 'Matagumpay' },
  error: { heading: 'Hindi Na-save / May Mali' },
  warning: { heading: 'Paalala / Babala' },
  info: { heading: 'Impormasyon' },
};

export function ModalStatusBanner({
  feedback,
  onDismiss,
}: {
  feedback: ModalFeedbackEvent | null;
  onDismiss?: () => void;
}) {
  if (!feedback) return null;

  const { heading } = FEEDBACK_META[feedback.type];
  const Icon =
    feedback.type === 'success'
      ? CheckCircle2
      : feedback.type === 'error'
      ? XCircle
      : feedback.type === 'warning'
      ? AlertTriangle
      : Info;

  return (
    <div
      key={feedback.id}
      role={feedback.type === 'error' || feedback.type === 'warning' ? 'alert' : 'status'}
      aria-live={feedback.type === 'error' ? 'assertive' : 'polite'}
      className={`alpas-modal-feedback is-${feedback.type}`}
    >
      <span className="alpas-modal-feedback-icon" aria-hidden="true">
        <Icon size={17} strokeWidth={2.4} />
      </span>
      <div className="alpas-modal-feedback-copy">
        <strong>{heading}</strong>
        <span>{feedback.message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          className="alpas-modal-feedback-close"
          onClick={onDismiss}
          aria-label="Isara ang mensahe"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}

export function ModalSuccessOverlay({ message }: { message?: string }) {
  return (
    <div className="alpas-modal-success-overlay" role="status" aria-live="polite">
      <div className="alpas-modal-success-badge">
        <svg className="alpas-modal-success-check" viewBox="0 0 36 36" aria-hidden="true">
          <path
            d="M8.5 18.5 L15 25 L27.5 11.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div className="alpas-modal-success-title">Matagumpay na na-save!</div>
      {message && <div className="alpas-modal-success-desc">{message}</div>}
    </div>
  );
}

/**
 * Watches inline field validation errors (`.alpas-field-error-text`) rendered
 * inside an open modal body so failing form validation shakes the modal and
 * surfaces a clear summary banner even if the form skips `toast()`.
 */
export function useModalValidationFeedback(
  active: boolean,
  dialogRef: RefObject<HTMLDivElement | null>,
  onFeedback: (type: ModalFeedbackType, message: string) => void,
  onClearValidation?: () => void,
) {
  const prevErrorSigRef = useRef('');
  const onFeedbackRef = useRef(onFeedback);
  const onClearRef = useRef(onClearValidation);
  onFeedbackRef.current = onFeedback;
  onClearRef.current = onClearValidation;

  useEffect(() => {
    if (!active) {
      prevErrorSigRef.current = '';
      return;
    }
    const root = dialogRef.current;
    if (!root || typeof MutationObserver === 'undefined') return;

    const inspectErrors = () => {
      const nodes = Array.from(root.querySelectorAll('.alpas-field-error-text'));
      const messages = nodes.map((n) => n.textContent?.trim() || '').filter(Boolean);
      const sig = messages.join('|');
      if (sig === prevErrorSigRef.current) return;
      const hadErrors = prevErrorSigRef.current.length > 0;
      prevErrorSigRef.current = sig;

      if (messages.length > 0) {
        const summary =
          messages.length === 1
            ? messages[0]
            : `May ${messages.length} patlang na kailangang punan o itama bago i-save.`;
        onFeedbackRef.current('error', summary);
        nodes[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (hadErrors) {
        onClearRef.current?.();
      }
    };

    inspectErrors();
    const observer = new MutationObserver(inspectErrors);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [active, dialogRef]);
}
