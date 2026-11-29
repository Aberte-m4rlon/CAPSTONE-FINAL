import { useCallback, useEffect, useRef, useState } from 'react';

export type ModalFeedbackType = 'success' | 'error' | 'warning' | 'info';

export interface ModalFeedbackEvent {
  id: number;
  type: ModalFeedbackType;
  message: string;
  timestamp: number;
  targetModalId: number | null;
}

type Listener = (event: ModalFeedbackEvent) => void;

const listeners = new Set<Listener>();
const openModalStack: number[] = [];

let seq = 0;
let lastSuccessEvent: ModalFeedbackEvent | null = null;

export function registerOpenModal(modalId: number) {
  if (!openModalStack.includes(modalId)) {
    openModalStack.push(modalId);
  }
}

export function unregisterOpenModal(modalId: number) {
  const idx = openModalStack.lastIndexOf(modalId);
  if (idx !== -1) openModalStack.splice(idx, 1);
}

export function getTopOpenModalId(): number | null {
  return openModalStack.length > 0 ? openModalStack[openModalStack.length - 1] : null;
}

export function publishModalFeedback(type: ModalFeedbackType, message: string, targetModalId?: number) {
  const resolvedTarget = targetModalId ?? getTopOpenModalId();
  const event: ModalFeedbackEvent = {
    id: ++seq,
    type,
    message,
    timestamp: Date.now(),
    targetModalId: resolvedTarget,
  };
  if (type === 'success') {
    lastSuccessEvent = event;
  }
  listeners.forEach((fn) => fn(event));
}

export function subscribeModalFeedback(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function consumeRecentModalSuccess(windowMs = 450): ModalFeedbackEvent | null {
  if (!lastSuccessEvent) return null;
  if (Date.now() - lastSuccessEvent.timestamp <= windowMs) {
    const matched = lastSuccessEvent;
    lastSuccessEvent = null;
    return matched;
  }
  return null;
}

export type ModalAnimationPhase = 'entering' | 'open' | 'exiting' | 'exiting-success';

/**
 * Shared lifecycle & outcome animation controller for both modern (`ui/Modal`)
 * and legacy (`components/Modal`) dialogs so open/close transitions, error
 * shakes, warning pulses, and save-success checkmark celebrations behave uniformly.
 */
export function useModalFeedbackLifecycle(
  open: boolean,
  modalId: number,
  explicitFeedback?: { type: ModalFeedbackType; message: string } | null,
) {
  const [rendered, setRendered] = useState(open);
  const [phase, setPhase] = useState<ModalAnimationPhase>(open ? 'open' : 'exiting');
  const [feedback, setFeedback] = useState<ModalFeedbackEvent | null>(null);
  const [animKey, setAnimKey] = useState(0);
  const [animKind, setAnimKind] = useState<ModalFeedbackType | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const clearExitTimer = () => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  };

  const triggerFeedback = useCallback((type: ModalFeedbackType, message: string) => {
    const evt: ModalFeedbackEvent = {
      id: ++seq,
      type,
      message,
      timestamp: Date.now(),
      targetModalId: modalId,
    };
    setFeedback(evt);
    setAnimKind(type);
    setAnimKey((k) => k + 1);

    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setAnimKind(null);
      if (type === 'info' || type === 'success') {
        setFeedback((curr) => (curr?.id === evt.id ? null : curr));
      }
    }, type === 'error' || type === 'warning' ? 6000 : 4000);
  }, [modalId]);

  const dismissFeedback = useCallback(() => setFeedback(null), []);

  useEffect(() => {
    if (open) {
      clearExitTimer();
      registerOpenModal(modalId);
      setRendered(true);
      setPhase('entering');
      setFeedback(null);
      setAnimKind(null);
      const t = window.setTimeout(() => setPhase('open'), 260);
      return () => {
        window.clearTimeout(t);
        unregisterOpenModal(modalId);
      };
    }

    unregisterOpenModal(modalId);
    if (!rendered) return;

    const recentSuccess = consumeRecentModalSuccess(450);
    const isSuccessClose = Boolean(
      recentSuccess && (recentSuccess.targetModalId === null || recentSuccess.targetModalId === modalId),
    ) || feedback?.type === 'success';

    if (isSuccessClose) {
      const successMsg = recentSuccess?.message || feedback?.message || 'Matagumpay na na-save!';
      setFeedback({
        id: ++seq,
        type: 'success',
        message: successMsg,
        timestamp: Date.now(),
        targetModalId: modalId,
      });
      setAnimKind('success');
      setAnimKey((k) => k + 1);
      setPhase('exiting-success');
      exitTimerRef.current = window.setTimeout(() => {
        setRendered(false);
        setFeedback(null);
        setAnimKind(null);
      }, 680);
    } else {
      setPhase('exiting');
      exitTimerRef.current = window.setTimeout(() => {
        setRendered(false);
        setFeedback(null);
        setAnimKind(null);
      }, 170);
    }

    return () => clearExitTimer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, modalId]);

  useEffect(() => {
    if (!explicitFeedback?.message) return;
    if (open) triggerFeedback(explicitFeedback.type, explicitFeedback.message);
  }, [explicitFeedback?.type, explicitFeedback?.message, open]);

  useEffect(() => {
    return subscribeModalFeedback((event) => {
      if (!openRef.current) return;
      if (event.targetModalId !== null && event.targetModalId !== modalId) return;
      triggerFeedback(event.type, event.message);
    });
  }, [modalId]);

  useEffect(() => {
    return () => {
      clearExitTimer();
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
      unregisterOpenModal(modalId);
    };
  }, [modalId]);

  return {
    rendered,
    phase,
    feedback,
    animKind,
    animKey,
    triggerFeedback,
    dismissFeedback,
  };
}
