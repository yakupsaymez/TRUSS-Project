import { useCallback, useEffect, useRef, useState } from 'react';

const readQueuedOutboxCount = () => {
  try {
    return Math.max(0, Number(localStorage.getItem('truss_outbox_count')) || 0);
  } catch {
    return 0;
  }
};

export function useDashboardRuntime({ liveReady, authUser, toast }) {
  const [outboxCount, setOutboxCount] = useState(readQueuedOutboxCount);
  const [stepUpState, setStepUpState] = useState({ open: false, scope: 'critical_action' });
  const stepUpPendingRef = useRef(null);

  useEffect(() => {
    const syncCount = () => setOutboxCount(readQueuedOutboxCount());
    const notifyFlush = (r) => {
      if (r?.synced > 0) {
        toast({ ok: true, status: 200, code: 'SAHA_KUYRUGU_ESITLENDI', message: `${r.synced} çevrimdışı saha kaydı eşitlendi.` });
      }
    };
    const flushIfQueued = () => {
      syncCount();
      if (readQueuedOutboxCount() <= 0 || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
      import('../../services/offlineFieldOutbox.js').then((m) => m.flushFieldOutbox()).then(notifyFlush).catch(() => null);
    };
    const onOnline = () => {
      import('../../services/offlineFieldOutbox.js')
        .then((m) => (readQueuedOutboxCount() > 0 ? m.flushFieldOutbox() : null))
        .then(notifyFlush)
        .catch(() => null);
    };
    if (liveReady && authUser) flushIfQueued();
    window.addEventListener('truss:outbox-changed', syncCount);
    window.addEventListener('truss:session-cleared', syncCount);
    window.addEventListener('storage', syncCount);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('truss:outbox-changed', syncCount);
      window.removeEventListener('truss:session-cleared', syncCount);
      window.removeEventListener('storage', syncCount);
      window.removeEventListener('online', onOnline);
    };
  }, [liveReady, authUser, toast]);

  useEffect(() => {
    const onRequired = (ev) => {
      const detail = ev?.detail;
      if (!detail) return;
      detail.ack?.();
      stepUpPendingRef.current = { resolve: detail.resolve, reject: detail.reject };
      setStepUpState({ open: true, scope: detail.scope || 'critical_action' });
    };
    const onManualOpen = (ev) => {
      setStepUpState({ open: true, scope: ev?.detail?.scope || 'manual.elevate' });
    };
    const onSessionCleared = () => {
      if (stepUpPendingRef.current) {
        stepUpPendingRef.current.reject?.();
        stepUpPendingRef.current = null;
      }
      setStepUpState({ open: false, scope: 'critical_action' });
    };
    window.addEventListener('truss:step-up-required', onRequired);
    window.addEventListener('truss:step-up-open', onManualOpen);
    window.addEventListener('truss:session-cleared', onSessionCleared);
    return () => {
      window.removeEventListener('truss:step-up-required', onRequired);
      window.removeEventListener('truss:step-up-open', onManualOpen);
      window.removeEventListener('truss:session-cleared', onSessionCleared);
    };
  }, []);

  const handleStepUpVerified = useCallback((token) => {
    const pending = stepUpPendingRef.current;
    stepUpPendingRef.current = null;
    setStepUpState((prev) => ({ ...prev, open: false }));
    pending?.resolve?.(token);
  }, []);

  const handleStepUpClose = useCallback(() => {
    const pending = stepUpPendingRef.current;
    stepUpPendingRef.current = null;
    setStepUpState((prev) => ({ ...prev, open: false }));
    pending?.reject?.();
  }, []);

  return { outboxCount, stepUpState, handleStepUpVerified, handleStepUpClose };
}
