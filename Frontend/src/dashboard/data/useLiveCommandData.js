import { useCallback, useEffect, useRef } from 'react';
import useAuthStore from '@/store/useAuthStore';
import { DATA_SCOPES, subscribeDataChanged } from '@/utils/dataEvents';
import { setState } from './store.js';
import { adaptLiveCommandData, createEmptyLiveState } from './liveAdapter.js';
import { todayISO } from './format.js';
import {
  buildLiveLoadError,
  createEmptyRawCache,
  isAbortError,
  runScopedLiveFetch,
} from './liveScopeFetchers.js';

export function useLiveCommandData(authUser, token, navigate) {
  const reqSeqRef = useRef(0);
  const rawCacheRef = useRef(null);
  const activeCtrlRef = useRef(null);
  const reloadFnRef = useRef(null);
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    const activeToken = token || (typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null);
    if (!activeToken) {
      navigateRef.current('/login');
      return undefined;
    }

    let unmounted = false;
    rawCacheRef.current = createEmptyRawCache();

    const executeFetch = async (scope = 'ALL', detail = null) => {
      if (scope === DATA_SCOPES.DOCUMENT) return;
      if (scope === DATA_SCOPES.PROFILE) {
        const curUser = useAuthStore.getState().user;
        if (curUser && rawCacheRef.current) {
          setState(adaptLiveCommandData(rawCacheRef.current, { user: curUser, today: todayISO() }));
        }
        return;
      }

      if (activeCtrlRef.current) activeCtrlRef.current.abort();
      const controller = new AbortController();
      activeCtrlRef.current = controller;
      const seq = ++reqSeqRef.current;

      let verifiedUser = useAuthStore.getState().user;
      if (scope === 'ALL' || !verifiedUser) {
        const meRes = await useAuthStore.getState().refreshUser();
        if (unmounted || controller.signal.aborted || seq !== reqSeqRef.current) return;
        if (!meRes?.ok) {
          if (meRes?.reason === 'disabled') { navigateRef.current('/login?reason=disabled'); return; }
          if (meRes?.reason === 'expired' || meRes?.reason === 'missing') { navigateRef.current('/login?reason=expired'); return; }
          setState((prev) => ({
            ...(prev.liveReady ? prev : createEmptyLiveState(verifiedUser, todayISO())),
            liveReady: true,
            loadError: {
              status: meRes?.status || 503,
              code: meRes?.code || 'SESSION_VERIFY_FAILED',
              message: meRes?.message || 'Sunucu oturum doğrulaması tamamlanamadı.',
            },
          }));
          return;
        }
        verifiedUser = meRes.user;
      }

      if (!verifiedUser) {
        setState({
          ...createEmptyLiveState(null, todayISO()),
          liveReady: true,
          loadError: { status: 503, code: 'USER_MISSING', message: 'Kullanıcı oturumu doğrulanamadı.' },
        });
        return;
      }

      const orgCode = verifiedUser.org_id ? `ORG-${verifiedUser.org_id}` : 'TRUSS';
      setState((prev) =>
        prev.liveReady && prev.org?.kod === orgCode
          ? { ...prev, loadError: null }
          : createEmptyLiveState(verifiedUser, todayISO())
      );

      try {
        const nextCache = rawCacheRef.current || createEmptyRawCache();
        rawCacheRef.current = nextCache;
        await runScopedLiveFetch(scope, nextCache, verifiedUser, controller.signal, detail);
        if (unmounted || controller.signal.aborted || seq !== reqSeqRef.current) return;
        const adapted = adaptLiveCommandData(nextCache, { user: verifiedUser, today: todayISO() });
        setState({ ...adapted, loadError: null });
      } catch (err) {
        if (unmounted || controller.signal.aborted || seq !== reqSeqRef.current || isAbortError(err)) return;
        const status = err?.response?.status;
        const code = err?.response?.data?.code;
        if (status === 401 || (status === 403 && code === 'ACCOUNT_DISABLED')) return;
        setState((prev) => ({
          ...(prev.liveReady ? prev : createEmptyLiveState(verifiedUser, todayISO())),
          liveReady: true,
          loadError: buildLiveLoadError(err),
        }));
      }
    };

    reloadFnRef.current = () => executeFetch('ALL');
    executeFetch('ALL');

    const unsubscribe = subscribeDataChanged(null, (detail) => {
      executeFetch(detail?.scope || 'ALL', detail);
    });

    return () => {
      unmounted = true;
      reloadFnRef.current = null;
      if (activeCtrlRef.current) activeCtrlRef.current.abort();
      unsubscribe();
    };
  }, [authUser?.user_id, authUser?.role, token]);

  return useCallback(() => {
    if (reloadFnRef.current) reloadFnRef.current();
  }, []);
}
