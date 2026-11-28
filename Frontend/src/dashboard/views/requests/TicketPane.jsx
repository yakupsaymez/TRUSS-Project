import { useState } from 'react';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Panel, Seg, Tag, Copy, Field } from '../../shell/ui.jsx';
import { can } from '../../data/rbac.js';
import { setTicketState, replyTicket, createTicket, TICKET_STATES, TYPE_LABEL, APP_TYPES, MIN_ELAPSED_MS } from '../../data/requests.js';
import { fmtStamp, nf } from '../../data/format.js';

const ROLE_LABEL = { ziyaretci: 'ZİYARETÇİ', kullanici: 'KULLANICI', destek: 'TRUSS' };

/** Sağ sütun: ziyaretçi/kullanıcı künyesi, canlı durum seçici (PATCH /durum) ve mesajlar JSONB (<= 30) yazışması. */
export default function TicketPane({ t }) {
  const { role, toast, user } = useDash();
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const manage = can(role, 'talep.yonet');
  const msgCount = (t.mesajlar || []).length;
  const atLimit = msgCount >= 30;

  const send = async (e) => {
    e.preventDefault();
    if (busy || !reply.trim()) return;
    setBusy(true);
    const r = await replyTicket(role, user, t, reply);
    setBusy(false);
    toast(r);
    if (r.ok) setReply('');
  };

  const onStateChange = async (v) => {
    if (busy) return;
    setBusy(true);
    const r = await setTicketState(role, t, v);
    setBusy(false);
    toast(r);
  };

  const human = t.elapsed_ms == null ? null : t.elapsed_ms >= MIN_ELAPSED_MS;

  return (
    <Panel code={t.ref} title={`${TYPE_LABEL[t.tur]} · ${t.ziyaretci_ad}`} sub={`PATCH /api/geri-bildirim/${t.id || t.ref}/durum`} actions={<Copy text={t.ref} label="Referansı kopyala" />}>
      <dl className="dx-kunye">
        {[
          ['ziyaretci_ad', t.ziyaretci_ad],
          ['ziyaretci_firma', t.ziyaretci_firma],
          [`ziyaretci_iletisim · ${t.iletisim_turu}`, t.ziyaretci_iletisim],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>
              <span>{v}</span>
              <Copy text={v} label={`${k} kopyala`} />
            </dd>
          </div>
        ))}
        <div>
          <dt>kaynak · oluşturma (UTC+3)</dt>
          <dd>
            <i className={`dx-src is-${t.kaynak}`}>{t.kaynak === 'vitrin' ? 'VİTRİN' : 'UYGULAMA'}</i> {fmtStamp(t.olusturma)}
          </dd>
        </div>
        {t.kaynak === 'vitrin' && (
          <div>
            <dt>bot kalkanı</dt>
            <dd className="c-mono">
              website === &quot;&quot; ✓ · elapsed_ms = {nf(t.elapsed_ms)} {human ? `≥ ${MIN_ELAPSED_MS} ✓` : `< ${MIN_ELAPSED_MS} ✗`}
            </dd>
          </div>
        )}
        {t.kullanici_id && (
          <div>
            <dt>kullanici_id</dt>
            <dd className="c-mono">
              {t.kullanici_id}
              {t.surucu_id ? ` · ${t.surucu_id}` : ''}
            </dd>
          </div>
        )}
      </dl>
      <div className="dx-field">
        <span className="dx-field__l">durum {manage ? '' : '· SYSTEM_ADMIN gerekli (403)'}</span>
        <Seg label="Talep durumu" value={t.durum} onChange={onStateChange} options={TICKET_STATES} />
      </div>
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>MESAJLAR</span> JSONB yazışma dizisi · {msgCount}/30 kayıt
        </h3>
        <ol className="dx-thread">
          {(t.mesajlar || []).map((m, i) => (
            <li key={m.id || `${m.zaman}-${i}`} className={`is-${m.rol}`}>
              <header>
                <b>{m.yazar}</b>
                <Tag tone={m.rol === 'destek' ? 'ok' : 'mute'}>{ROLE_LABEL[m.rol] || m.rol}</Tag>
                <small>{fmtStamp(m.zaman)}</small>
              </header>
              <p>{m.metin}</p>
            </li>
          ))}
        </ol>
        <form className="dx-reply" onSubmit={send}>
          <textarea
            rows={3}
            value={reply}
            disabled={atLimit}
            onChange={(e) => setReply(e.target.value)}
            placeholder={atLimit ? '30 mesaj sınırına ulaşıldı (422 MESSAGE_LIMIT_REACHED)' : `${t.ref} için yanıt yazın…`}
            aria-label="Yanıt"
          />
          <button type="submit" className="dx-btn dx-btn--solid dx-btn--xs" disabled={busy || atLimit || !reply.trim()}>
            {busy ? 'GÖNDERİLİYOR…' : 'YANITLA ↵'}
          </button>
        </form>
      </section>
    </Panel>
  );
}

/** Uygulama içi talep (HATA · ONERI · DESTEK) — POST /api/geri-bildirim (mesaj 10..2000 karakter). */
export function TicketComposer({ onDone }) {
  const { role, toast, user } = useDash();
  const [tur, setTur] = useState('HATA');
  const [baslik, setBaslik] = useState('');
  const [mesaj, setMesaj] = useState('');
  const [busy, setBusy] = useState(false);
  useOverlayStack(true, () => {
    if (!busy) onDone(null);
  });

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
    <Panel
      code="REQ.NEW"
      title="Yeni uygulama içi talep"
      sub="POST /api/geri-bildirim · TRS-000xx"
      actions={
        <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => onDone(null)}>
          VAZGEÇ ×
        </button>
      }
    >
      <form className="dx-woform" onSubmit={submit} noValidate>
        <div className="dx-field is-span">
          <span className="dx-field__l">tur</span>
          <Seg label="Talep türü" value={tur} onChange={setTur} options={APP_TYPES.map((k) => [k, TYPE_LABEL[k]])} />
        </div>
        <Field label="künye (oturumdan)" className="is-span">
          <input value={user ? `${user.ad} · ${user.eposta} · ${role.etiket}` : role.etiket} readOnly />
        </Field>
        <Field label="baslik (3..140 krk)" className="is-span">
          <input value={baslik} onChange={(e) => setBaslik(e.target.value)} placeholder="ör. Saha GPS telemetri gecikmesi" />
        </Field>
        <Field label="mesaj (10..2000 krk)" className="is-span">
          <textarea rows={5} value={mesaj} onChange={(e) => setMesaj(e.target.value)} placeholder="Modül, adım, beklenen ve gerçekleşen davranış…" />
        </Field>
        <div className="dx-woform__a is-span">
          <button type="submit" className="dx-btn dx-btn--solid" disabled={busy}>
            {busy ? 'GÖNDERİLİYOR…' : 'TALEBİ GÖNDER ↵'}
          </button>
        </div>
      </form>
    </Panel>
  );
}
