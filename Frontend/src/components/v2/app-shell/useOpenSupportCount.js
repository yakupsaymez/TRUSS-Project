import { useCallback, useEffect, useRef, useState } from 'react';
import api from '@/services/api';
import { ROLES } from '@/components/v2/channelAccess';
import { DATA_SCOPES, subscribeDataChanged } from '@/utils/dataEvents';

const ALLOWED = new Set([ROLES.SYSTEM_ADMIN, ROLES.FLEET_MANAGER]);

export function useOpenSupportCount(role) {
  const [count, setCount] = useState(0);
  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  const canView = ALLOWED.has(role);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const fetchCount = useCallback(async () => {
    if (!canView) {
      setCount(0);
      return;
    }
    const seq = ++seqRef.current;
    try {
      const res = await api.get('/geri-bildirim', { silent403: true });
      if (!mountedRef.current || seq !== seqRef.current) return;
      const val = Number(res.data?.acik_sayisi ?? 0);
      setCount(Number.isFinite(val) ? val : 0);
    } catch {
      // Sessiz hata — badge kritik akışı bozmaz
    }
  }, [canView]);

  useEffect(() => {
    fetchCount();
  }, [fetchCount]);

  useEffect(() => {
    if (!canView) return undefined;
    return subscribeDataChanged(DATA_SCOPES.SUPPORT, fetchCount);
  }, [canView, fetchCount]);

  return count;
}
