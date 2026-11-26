import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api, { getLastRequestId } from '@/services/api';
import { DATA_SCOPES, emitDataChanged, subscribeDataChanged } from '@/utils/dataEvents';

export function useSupportChat({ mode = 'visitor', open, pathname = '/' }) {
  const isVisitor = mode === 'visitor';
  const openedAtRef = useRef(Date.now());
  const mountedRef = useRef(true);
  const seqRef = useRef(0);

  const [vKategori, setVKategori] = useState('DEMO');
  const [ziyaretciAd, setZiyaretciAd] = useState('');
  const [ziyaretciFirma, setZiyaretciFirma] = useState('');
  const [ziyaretciIletisim, setZiyaretciIletisim] = useState('');
  const [vMesaj, setVMesaj] = useState('');
  const [website, setWebsite] = useState('');
  const [visitorReply, setVisitorReply] = useState(null);

  const [appView, setAppView] = useState('list');
  const [items, setItems] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [aKategori, setAKategori] = useState('DESTEK');
  const [baslik, setBaslik] = useState('');
  const [aMesaj, setAMesaj] = useState('');
  const [replyText, setReplyText] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (open && !openedAtRef.current) openedAtRef.current = Date.now();
  }, [open]);

  const fetchItems = useCallback(async () => {
    if (isVisitor) return;
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const res = await api.get('/geri-bildirim', { silent403: true });
      if (!mountedRef.current || seq !== seqRef.current) return;
      const list = Array.isArray(res.data?.geri_bildirimler) ? res.data.geri_bildirimler : [];
      setItems(list);
      setSelectedId((prev) => (prev && list.some((x) => x.id === prev) ? prev : null));
    } catch { /* Sessiz hata */ } finally {
      if (mountedRef.current && seq === seqRef.current) setLoading(false);
    }
  }, [isVisitor]);

  useEffect(() => { if (!isVisitor && open) fetchItems(); }, [isVisitor, open, fetchItems]);
  useEffect(() => {
    if (isVisitor) return undefined;
    return subscribeDataChanged(DATA_SCOPES.SUPPORT, () => { if (open) fetchItems(); });
  }, [isVisitor, open, fetchItems]);

  const submitVisitor = async (event) => {
    event.preventDefault();
    if (ziyaretciAd.trim().length < 2) return setFormError('Ad soyad en az 2 karakter olmalıdır.');
    if (ziyaretciIletisim.trim().length < 3) return setFormError('E-posta veya telefon giriniz.');
    if (vMesaj.trim().length < 10) return setFormError('Mesaj en az 10 karakter olmalıdır.');

    setFormError('');
    setSubmitting(true);
    try {
      const res = await api.post('/geri-bildirim/vitrin', {
        kategori: vKategori,
        ziyaretci_ad: ziyaretciAd.trim(),
        ziyaretci_firma: ziyaretciFirma.trim() || undefined,
        ziyaretci_iletisim: ziyaretciIletisim.trim(),
        mesaj: vMesaj.trim(),
        website,
        elapsed_ms: Date.now() - openedAtRef.current,
      });
      if (!mountedRef.current) return;
      const refCode = res.data?.talep?.referans_kodu || 'TRS-00000';
      setVisitorReply({ sentText: vMesaj.trim(), referansKodu: refCode });
      setVMesaj('');
    } catch (err) {
      if (!mountedRef.current) return;
      setFormError(err?.response?.data?.message || 'Talebiniz gönderilemedi.');
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const submitAppCreate = async (event) => {
    event.preventDefault();
    if (baslik.trim().length < 3) return setFormError('Başlık en az 3 karakter olmalıdır.');
    if (aMesaj.trim().length < 10) return setFormError('Mesaj en az 10 karakter olmalıdır.');

    setFormError('');
    setSubmitting(true);
    try {
      const res = await api.post('/geri-bildirim', {
        kategori: aKategori,
        baslik: baslik.trim(),
        mesaj: aMesaj.trim(),
        sayfa_yolu: pathname,
        son_istek_id: getLastRequestId(),
      });
      if (!mountedRef.current) return;
      toast.success('Talebiniz oluşturuldu.');
      setBaslik('');
      setAMesaj('');
      emitDataChanged(DATA_SCOPES.SUPPORT, { source: 'support-popover' });
      const created = res.data?.geri_bildirim;
      await fetchItems();
      if (created?.id) {
        setSelectedId(created.id);
        setAppView('thread');
      } else {
        setAppView('list');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setFormError(err?.response?.data?.message || 'Talep gönderilemedi.');
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const submitAppReply = async (event) => {
    event.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    setFormError('');
    setSubmitting(true);
    try {
      const res = await api.post(`/geri-bildirim/${selectedId}/mesaj`, { metin: replyText.trim() });
      if (!mountedRef.current) return;
      const updated = res.data?.geri_bildirim;
      setItems((prev) =>
        prev.map((it) => (it.id === selectedId ? { ...it, mesajlar: updated?.mesajlar || it.mesajlar } : it))
      );
      setReplyText('');
      emitDataChanged(DATA_SCOPES.SUPPORT, { source: 'support-popover' });
    } catch (err) {
      if (!mountedRef.current) return;
      setFormError(err?.response?.data?.message || 'Mesaj gönderilemedi.');
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const selectedItem = items.find((x) => x.id === selectedId) || null;
  const resetVisitor = () => {
    setVisitorReply(null);
    setFormError('');
  };

  return {
    isVisitor,
    vKategori, setVKategori,
    ziyaretciAd, setZiyaretciAd,
    ziyaretciFirma, setZiyaretciFirma,
    ziyaretciIletisim, setZiyaretciIletisim,
    vMesaj, setVMesaj,
    website, setWebsite,
    visitorReply, resetVisitor,
    appView, setAppView,
    items, selectedItem, setSelectedId, loading,
    aKategori, setAKategori,
    baslik, setBaslik,
    aMesaj, setAMesaj,
    replyText, setReplyText,
    submitting, formError, setFormError,
    submitVisitor, submitAppCreate, submitAppReply,
  };
}
