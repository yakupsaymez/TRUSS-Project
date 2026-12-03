import { useEffect, useRef, useState } from 'react';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Panel, Seg, Tag, Copy, Field } from '../../shell/ui.jsx';
import { can } from '../../data/rbac.js';
import { setTicketState, replyTicket, createTicket, TICKET_STATES, STATE_LABEL, TYPE_LABEL, APP_TYPES } from '../../data/requests.js';
import { fmtStamp } from '../../data/format.js';

const ROLE_LABEL = { ziyaretci: 'ZİYARETÇİ', kullanici: 'KULLANICI', destek: 'TRUSS' };
const STATE_TONE = { ACIK: 'sig', INCELENIYOR: 'amb', COZULDU: 'ok' };

export default function TicketPane({ t }) {
  const { role, toast, user } = useDash();
  const [reply, setReply] = useState('');
  const [durumDraft, setDurumDraft] = useState(t.durum);
  const [adminNote, setAdminNote] = useState(t.yonetici_notu || '');
  const [reviewBanner, setReviewBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const noteRef = useRef(t.yonetici_notu || '');
  const noteDirtyRef = useRef(false);
  const durumDirtyRef = useRef(false);
  const ticketKeyRef = useRef(t.id || t.ref);

  useEffect(() => {
    const curKey = t.id || t.ref;
    if (ticketKeyRef.current !== curKey) {
      ticketKeyRef.current = curKey;
      noteDirtyRef.current = false;
      durumDirtyRef.current = false;
    }
    if (!durumDirtyRef.current) setDurumDraft(t.durum);
    if (!noteDirtyRef.current) {
      const next = t.yonetici_notu || '';
      noteRef.current = next;
      setAdminNote(next);
    }
  }, [t.id, t.ref, t.durum, t.yonetici_notu]);

  const isTenantTicket = t.kaynak !== 'vitrin';
  const canManage = role.rol === 'SYSTEM_ADMIN' && can(role, 'talep.yonet') && isTenantTicket;
  const canReply = isTenantTicket && (role.rol === 'SYSTEM_ADMIN' || (t.user_id != null && Number(t.user_id) === Number(user?.user_id)));
  const msgCount = (t.mesajlar || []).length;
  const atLimit = msgCount >= 30;

  const send = async (e) => {
    e.preventDefault();
    if (busy || !canReply || !reply.trim()) return;
    setBusy(true);
    const r = await replyTicket(role, user, t, reply);
    setBusy(false);
    toast(r);
    if (r.ok) setReply('');
  };

  const onStateChange = async (nextDurum) => {
    if (!canManage || busy) return;
    durumDirtyRef.current = true;
    setDurumDraft(nextDurum);
    setBusy(true);
    setReviewBanner(null);
    const curNote = noteRef.current;
    const noteArg = curNote.trim() !== (t.yonetici_notu || '') ? curNote : undefined;
    const r = await setTicketState(role, t, nextDurum, noteArg);
    setBusy(false);
    if (r.ok) {
      durumDirtyRef.current = false;
      if (noteArg !== undefined) noteDirtyRef.current = false;
    }
    setReviewBanner(r);
    toast(r);
  };

  const onSaveReview = async (e) => {
    e.preventDefault();
    if (!canManage || busy) return;
    setBusy(true);
    setReviewBanner(null);
    const r = await setTicketState(role, t, durumDraft, noteRef.current);
    setBusy(false);
    if (r.ok) {
      noteDirtyRef.current = false;
      durumDirtyRef.current = false;
    }
    setReviewBanner(r);
    toast(r);
  };

  return (
    <Panel code={t.ref} title={`${TYPE_LABEL[t.tur]} · ${t.ziyaretci_ad}`} sub={`Talep inceleme ve durum yönetimi · Kayıt ${t.ref}`} actions={<Copy text={t.ref} label="Referansı kopyala" />}>
      <dl className="dx-kunye">
        {[['Bildiren Ad Soyad', t.ziyaretci_ad], ['Kurum / Birim', t.ziyaretci_firma], [`İletişim (${t.iletisim_turu})`, t.ziyaretci_iletisim]].map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd><span>{v}</span><Copy text={v} label={`${k} kopyala`} /></dd></div>
        ))}
        <div><dt>Kaynak · Oluşturma (UTC+3)</dt><dd><i className="dx-src is-uygulama">UYGULAMA</i> {fmtStamp(t.olusturma)}</dd></div>
        {t.kullanici_id && (<div><dt>Kullanıcı Kaydı</dt><dd className="c-mono">{t.kullanici_id}{t.surucu_id ? ` · ${t.surucu_id}` : ''}</dd></div>)}
        <div data-testid="ticket-admin-note-display"><dt>Yönetici İnceleme Notu</dt><dd><span>{t.yonetici_notu || 'Henüz yönetici inceleme notu eklenmedi.'}</span></dd></div>
      </dl>

      {reviewBanner && (
        <div className="dx-panel fig" role="status" style={{ marginBottom: 12 }} data-testid="ticket-review-banner">
          <div className="dx-pb"><p className={`dx-verdict ${reviewBanner.ok ? 'is-ok' : 'is-err'}`}><b>{reviewBanner.status} · {reviewBanner.code}</b> {reviewBanner.message}</p></div>
        </div>
      )}

      {canManage ? (
        <form className="dx-woform" onSubmit={onSaveReview} noValidate style={{ marginBottom: 14 }}>
          <div className="dx-field is-span">
            <span className="dx-field__l">Durum · Yönetici İncelemesi (Sistem Yöneticisi)</span>
            <Seg label="Talep durumu" value={durumDraft} onChange={onStateChange} options={TICKET_STATES} />
          </div>
          <Field label="Yönetici İnceleme Notu (en fazla 500 karakter)" className="is-span">
            <textarea rows={2} maxLength={500} disabled={busy} value={adminNote} onChange={(e) => { noteDirtyRef.current = true; noteRef.current = e.target.value; setAdminNote(e.target.value); }} placeholder="Talep sahibi ve yöneticilerin göreceği resmi inceleme/çözüm notu…" data-testid="input-ticket-admin-note" />
          </Field>
          <div className="dx-woform__a is-span">
            <button type="submit" className="dx-btn dx-btn--solid dx-btn--xs" disabled={busy} data-testid="btn-save-ticket-review">
              {busy ? 'KAYDEDİLİYOR…' : 'YANITI / DURUMU KAYDET'}
            </button>
          </div>
        </form>
      ) : (
        <div className="dx-chips" style={{ marginBottom: 14 }} data-testid="ticket-readonly-badge">
          <Tag tone={STATE_TONE[t.durum] || 'mute'}>{STATE_LABEL[t.durum] || t.durum}</Tag>
          <Tag tone="mute">SALT-OKUNUR · YÖNETİCİ İNCELEMESİ (Sistem Yöneticisi)</Tag>
        </div>
      )}

      <section className="dx-sub">
        <h3 className="dx-h3"><span>MESAJLAR</span> Talep yazışma geçmişi · {msgCount}/30 kayıt</h3>
        <ol className="dx-thread">
          {(t.mesajlar || []).map((m, i) => (
            <li key={m.id || `${m.zaman}-${i}`} className={`is-${m.rol}`}>
              <header><b>{m.yazar}</b><Tag tone={m.rol === 'destek' ? 'ok' : 'mute'}>{ROLE_LABEL[m.rol] || m.rol}</Tag><small>{fmtStamp(m.zaman)}</small></header>
              <p>{m.metin}</p>
            </li>
          ))}
        </ol>
        {canReply ? (
          <form className="dx-reply" onSubmit={send}>
            <textarea rows={3} value={reply} disabled={atLimit} onChange={(e) => setReply(e.target.value)} placeholder={atLimit ? '30 mesaj sınırına ulaşıldı (422 MESSAGE_LIMIT_REACHED)' : `${t.ref} için yanıt yazın…`} aria-label="Yanıt" />
            <button type="submit" className="dx-btn dx-btn--solid dx-btn--xs" disabled={busy || atLimit || !reply.trim()}>{busy ? 'GÖNDERİLİYOR…' : 'YANITLA ↵'}</button>
          </form>
        ) : (
          <p className="dx-axcap">Mesaj ekleme yetkisi talep sahibi ve Sistem Yöneticisi ile sınırlıdır.</p>
        )}
      </section>
    </Panel>
  );
}

export function TicketComposer({ onDone }) {
  const { role, toast, user } = useDash();
  const [tur, setTur] = useState('HATA');
  const [baslik, setBaslik] = useState('');
  const [mesaj, setMesaj] = useState('');
  const [busy, setBusy] = useState(false);
  useOverlayStack(true, () => { if (!busy) onDone(null); });
  const roleLabel = { SYSTEM_ADMIN: 'Sistem Yöneticisi', FLEET_MANAGER: 'Filo Yöneticisi', DRIVER: 'Sürücü / Operatör' }[role.rol] || role.etiket;

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const r = await createTicket(role, user, { tur, baslik, mesaj });
    setBusy(false);
    toast(r);
    if (r.ok) onDone(r.data.ref);
  };

  return (
    <Panel code="REQ.NEW" title="Yeni uygulama içi talep" sub="Kurum içi destek ve saha geri bildirim kaydı" actions={<button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => onDone(null)}>VAZGEÇ ×</button>}>
      <form className="dx-woform" onSubmit={submit} noValidate>
        <div className="dx-field is-span"><span className="dx-field__l">Talep Türü</span><Seg label="Talep türü" value={tur} onChange={setTur} options={APP_TYPES.map((k) => [k, TYPE_LABEL[k]])} /></div>
        <Field label="Başvuru Sahibi (Oturumdan)" className="is-span"><input value={user ? `${user.ad} · ${user.eposta} · ${roleLabel}` : roleLabel} readOnly /></Field>
        <Field label="Konu Başlığı (3–140 karakter)" className="is-span"><input value={baslik} onChange={(e) => setBaslik(e.target.value)} placeholder="ör. Saha GPS telemetri gecikmesi" /></Field>
        <Field label="Detaylı Açıklama (10–2000 karakter)" className="is-span"><textarea rows={5} value={mesaj} onChange={(e) => setMesaj(e.target.value)} placeholder="Modül, adım, beklenen ve gerçekleşen davranış…" /></Field>
        <div className="dx-woform__a is-span"><button type="submit" className="dx-btn dx-btn--solid" disabled={busy}>{busy ? 'GÖNDERİLİYOR…' : 'TALEBİ GÖNDER ↵'}</button></div>
      </form>
    </Panel>
  );
}
