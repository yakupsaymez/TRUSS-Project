import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '@/services/api';
import useAuthStore from '@/store/useAuthStore';
import { DATA_SCOPES, emitDataChanged, subscribeDataChanged } from '@/utils/dataEvents';

export function useTaleplerController() {
  const user = useAuthStore((s) => s.user);
  const isSystemAdmin = user?.role === 'SYSTEM_ADMIN';

  const [items, setItems] = useState([]);
  const [acikSayisi, setAcikSayisi] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState('ALL');
  const [selectedId, setSelectedId] = useState(null);

  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [updatingDurum, setUpdatingDurum] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchList = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError('');
    try {
      const params = {};
      if (activeTab === 'ACIK') params.durum = 'ACIK';
      if (activeTab === 'VITRIN' && isSystemAdmin) params.kaynak = 'VITRIN';
      if (activeTab === 'APP') params.kaynak = 'APP';
      if (search.trim()) params.arama = search.trim();

      const res = await api.get('/geri-bildirim', { params, silent403: true });
      if (!mountedRef.current || seq !== seqRef.current) return;
      const list = Array.isArray(res.data?.geri_bildirimler) ? res.data.geri_bildirimler : [];
      setItems(list);
      setAcikSayisi(Number(res.data?.acik_sayisi ?? 0));
      setSelectedId((prev) => {
        if (prev && list.some((x) => x.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      setError(err?.response?.data?.message || 'Talepler yüklenemedi.');
    } finally {
      if (mountedRef.current && seq === seqRef.current) setLoading(false);
    }
  }, [activeTab, isSystemAdmin, search]);

  useEffect(() => {
    const t = setTimeout(fetchList, search ? 220 : 0);
    return () => clearTimeout(t);
  }, [fetchList, search]);

  useEffect(() => {
    return subscribeDataChanged(DATA_SCOPES.SUPPORT, fetchList, { ignoreSource: 'talepler-inbox' });
  }, [fetchList]);

  const handleSendReply = async (event) => {
    event.preventDefault();
    const clean = replyText.trim();
    if (!selectedId || !clean) return;
    setSendingReply(true);
    try {
      const res = await api.post(`/geri-bildirim/${selectedId}/mesaj`, { metin: clean });
      if (!mountedRef.current) return;
      const updated = res.data?.geri_bildirim;
      setItems((prev) =>
        prev.map((it) =>
          it.id === selectedId
            ? { ...it, mesajlar: updated?.mesajlar || it.mesajlar, guncellenme_tarihi: updated?.guncellenme_tarihi }
            : it
        )
      );
      setReplyText('');
      emitDataChanged(DATA_SCOPES.SUPPORT, { source: 'talepler-inbox' });
    } catch (err) {
      if (!mountedRef.current) return;
      toast.error(err?.response?.data?.message || 'Yanıt gönderilemedi.');
    } finally {
      if (mountedRef.current) setSendingReply(false);
    }
  };

  const handleUpdateDurum = async (durum) => {
    if (!isSystemAdmin || !selectedId) return;
    setUpdatingDurum(true);
    try {
      const res = await api.patch(`/geri-bildirim/${selectedId}/durum`, { durum });
      if (!mountedRef.current) return;
      const updated = res.data?.geri_bildirim;
      setItems((prev) =>
        prev.map((it) => (it.id === selectedId ? { ...it, durum: updated?.durum || durum } : it))
      );
      toast.success('Talep durumu güncellendi.');
      emitDataChanged(DATA_SCOPES.SUPPORT, { source: 'talepler-inbox' });
      fetchList();
    } catch (err) {
      if (!mountedRef.current) return;
      toast.error(err?.response?.data?.message || 'Durum güncellenemedi.');
    } finally {
      if (mountedRef.current) setUpdatingDurum(false);
    }
  };

  const handleCopy = async (value) => {
    if (!value) return;
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedText(true);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedText(false), 2000);
    } catch {
      setCopiedText(false);
    }
  };

  const selectedTalep = items.find((x) => x.id === selectedId) || null;

  return {
    actor: user,
    isSystemAdmin,
    items,
    acikSayisi,
    loading,
    error,
    search,
    setSearch,
    activeTab,
    setActiveTab,
    selectedId,
    setSelectedId,
    selectedTalep,
    replyText,
    setReplyText,
    sendingReply,
    updatingDurum,
    copiedText,
    fetchList,
    handleSendReply,
    handleUpdateDurum,
    handleCopy,
  };
}
