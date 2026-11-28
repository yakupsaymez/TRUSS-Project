import { useEffect, useRef } from 'react';
import api from '@/services/api';
import useAuthStore from '@/store/useAuthStore';
import { subscribeDataChanged } from '@/utils/dataEvents';
import { setState } from './store.js';
import { adaptLiveCommandData, createEmptyLiveState, resolveHasFinanceAccess } from './liveAdapter.js';
import { todayISO } from './format.js';

export function useLiveCommandData(authUser, token, navigate) {
  const reqSeqRef = useRef(0);

  useEffect(() => {
    const activeToken = token || (typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null);
    if (!activeToken) {
      navigate('/login');
      return undefined;
    }

    let activeController = null;
    let unmounted = false;

    const loadAll = async () => {
      if (activeController) activeController.abort();
      const controller = new AbortController();
      activeController = controller;
      const seq = ++reqSeqRef.current;
      const cfg = { signal: controller.signal, silent403: true };

      const meRes = await useAuthStore.getState().refreshUser();
      if (unmounted || controller.signal.aborted || seq !== reqSeqRef.current) return;
      if (!meRes?.ok) {
        if (meRes?.reason === 'disabled') { navigate('/login?reason=disabled'); return; }
        if (meRes?.reason === 'expired' || meRes?.reason === 'missing') { navigate('/login?reason=expired'); return; }
      }

      const verifiedUser = meRes?.user || useAuthStore.getState().user;
      if (!verifiedUser) return;
      const canFin = resolveHasFinanceAccess(verifiedUser);
      const isMgr = verifiedUser.role === 'SYSTEM_ADMIN' || verifiedUser.role === 'FLEET_MANAGER';
      setState((prev) =>
        prev.liveReady && prev.org?.kod === (verifiedUser.org_id ? `ORG-${verifiedUser.org_id}` : 'TRUSS')
          ? prev
          : createEmptyLiveState(verifiedUser, todayISO())
      );

      const safeGet = (url) =>
        api
          .get(url, cfg)
          .then((r) => r.data)
          .catch((err) => {
            if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') throw err;
            return null;
          });

      try {
        const [
          aracData, yakitData, bakimData, parcaData, zimmetData,
          woData, gbData, bildirimData, anomData, ekipData, orgData,
        ] = await Promise.all([
          safeGet('/araclar?arsiv=dahil'),
          safeGet('/yakitlar'),
          safeGet('/bakimlar'),
          safeGet('/parcalar'),
          safeGet('/zimmetler'),
          safeGet('/is-emirleri'),
          safeGet('/geri-bildirim'),
          safeGet('/bildirimler?limit=30'),
          canFin ? safeGet('/yakitlar/anomaliler?durum=tumu&limit=200') : Promise.resolve(null),
          isMgr ? safeGet('/admin/users') : Promise.resolve(null),
          isMgr ? safeGet('/admin/organization') : Promise.resolve(null),
        ]);
        if (unmounted || controller.signal.aborted || seq !== reqSeqRef.current) return;

        const adapted = adaptLiveCommandData(
          {
            araclar: aracData?.araclar || [],
            yakitlar: yakitData?.yakitlar || [],
            bakimlar: bakimData?.bakimlar || [],
            parcalar: parcaData?.parcalar || [],
            zimmetler: zimmetData?.zimmetler || [],
            isEmirleri: woData?.is_emirleri || [],
            geriBildirimler: gbData?.geri_bildirimler || gbData?.kayitlar || [],
            bildirimler: bildirimData?.bildirimler || [],
            anomaliler: anomData?.anomaliler || [],
            ekipUsers: ekipData?.users || [],
            organization: orgData?.organization || null,
          },
          { user: verifiedUser, today: todayISO() }
        );
        setState(adapted);
      } catch {
        /* aborted or redirected via interceptor */
      }
    };

    loadAll();
    const unsubscribe = subscribeDataChanged(null, () => { loadAll(); });

    return () => {
      unmounted = true;
      if (activeController) activeController.abort();
      unsubscribe();
    };
  }, [authUser?.user_id, authUser?.role, token, navigate]);
}
