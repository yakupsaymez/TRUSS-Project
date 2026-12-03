import { useCallback, useEffect, useRef } from 'react';
import useAuthStore from '@/store/useAuthStore';
import { subscribeDataChanged } from '@/utils/dataEvents';
import { setState } from './store.js';
import { adaptLiveCommandData, createEmptyLiveState } from './liveAdapter.js';
import { todayISO } from './format.js';
import {
  appendNextRawPage,
  buildLiveLoadError,
  createEmptyRawCache,
  isAbortError,
  runScopedLiveFetch,
} from './liveScopeFetchers.js';

let activeLoadMoreHandler = null;

export async function requestLoadMoreSlice(kind) {
  if (typeof activeLoadMoreHandler !== 'function') return false;
  return activeLoadMoreHandler(kind);
}

function commitAdaptedState(nextCache, verifiedUser) {
  const adapted = adaptLiveCommandData(nextCache, { user: verifiedUser, today: todayISO() });
  setState({
    ...adapted,
    isEmirleriToplam: Number(nextCache.isEmirleriToplam ?? adapted.is_emirleri.length),
    taleplerToplam: Number(nextCache.geriBildirimToplam ?? adapted.talepler.length),
    yakitYukluSayisi: nextCache.yakitlar.length,
    bakimYukluSayisi: nextCache.bakimlar.length,
    loadError: null,
  });
}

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
      if (scope === 'profile' && detail?.action !== 'password') {
        const curUser = useAuthStore.getState().user;
        if (curUser && rawCacheRef.current) commitAdaptedState(rawCacheRef.current, curUser);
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
        commitAdaptedState(nextCache, verifiedUser);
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

    activeLoadMoreHandler = async (kind) => {
      const curUser = useAuthStore.getState().user;
      const cache = rawCacheRef.current;
      if (!curUser || !cache || unmounted) return false;
      await appendNextRawPage(kind, cache, { silent403: true });
      if (!unmounted) commitAdaptedState(cache, curUser);
      return true;
    };

    reloadFnRef.current = () => executeFetch('ALL');
    executeFetch('ALL');

    const unsubscribe = subscribeDataChanged(null, (detail) => {
      executeFetch(detail?.scope || 'ALL', detail);
    });

    return () => {
      unmounted = true;
      activeLoadMoreHandler = null;
      reloadFnRef.current = null;
      if (activeCtrlRef.current) activeCtrlRef.current.abort();
      unsubscribe();
    };
  }, [authUser?.user_id, authUser?.role, token]);

  return useCallback(() => {
    if (reloadFnRef.current) reloadFnRef.current();
  }, []);
}
