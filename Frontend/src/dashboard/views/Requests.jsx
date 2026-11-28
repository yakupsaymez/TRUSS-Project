import { useEffect, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Seg, Tag } from '../shell/ui.jsx';
import { useTickets, scopeTickets, acikSayisi, TICKET_TYPES, TYPE_LABEL, STATE_LABEL } from '../data/requests.js';
import { relTime } from '../data/format.js';
import { fold } from '../../lib/rand.js';
import TicketPane, { TicketComposer } from './requests/TicketPane.jsx';

const stateTone = { ACIK: 'sig', INCELENIYOR: 'amb', COZULDU: 'mute' };

/**
 * /app/talepler — ADR-43 / ADR-48 2 sütunlu Canlı Destek & Vitrin Lead Konsolu.
 * Sol: filtreli talep listesi (HATA · ONERI · DESTEK · DEMO · ILETISIM) · sağ: künye, durum, mesajlar JSONB (<= 30).
 */
export default function Requests() {
  const { role } = useDash();
  const all = scopeTickets(role, useTickets());
  const [tur, setTur] = useState('ALL');
  const [durum, setDurum] = useState('ALL');
  const [kaynak, setKaynak] = useState('ALL');
  const [q, setQ] = useState('');
  const [selRef, setSelRef] = useState(null);
  const [composing, setComposing] = useState(() => typeof window !== 'undefined' && window.location.search.includes('new=1'));

  useEffect(() => {
    const onOpenNew = () => setComposing(true);
    window.addEventListener('truss:open-ticket-composer', onOpenNew);
    return () => window.removeEventListener('truss:open-ticket-composer', onOpenNew);
  }, []);

  const f = fold(q.trim());
  const rows = all.filter(
    (t) =>
      (tur === 'ALL' || t.tur === tur) &&
      (durum === 'ALL' || (durum === 'OPEN' ? t.durum !== 'COZULDU' : t.durum === durum)) &&
      (kaynak === 'ALL' || t.kaynak === kaynak) &&
      (!f || fold(`${t.ref} ${t.baslik || ''} ${t.ziyaretci_ad} ${t.ziyaretci_firma} ${t.ziyaretci_iletisim} ${t.mesaj}`).includes(f)),
  );
  const sel = all.find((t) => t.ref === selRef) || rows[0] || null;
  const acik = acikSayisi(all);
  const cnt = (k) => all.filter((t) => t.tur === k && t.durum !== 'COZULDU').length;

  return (
    <div className="dx-view">
      <ViewHead
        idx="08"
        kicker="ADR-43 · DESTEK · LEAD"
        title="Talepler & Lead Konsolu"
        serif="Vitrinden gelen demo talebi ile sahadan gelen hata kaydı aynı defterde yaşar."
        meta={
          <>
            <span>
              acik_sayisi <b className={acik ? 'is-sig' : ''}>{acik}</b>
            </span>
            <span>
              VİTRİN <b>{all.filter((t) => t.kaynak === 'vitrin').length}</b> · UYGULAMA <b>{all.filter((t) => t.kaynak === 'uygulama').length}</b>
            </span>
            <span>
              KAPSAM <b>{role.rol === 'DRIVER' ? 'KENDİ TALEPLERİM' : role.rol === 'SYSTEM_ADMIN' ? 'TÜMÜ + VİTRİN' : 'ORGANİZASYON'}</b>
            </span>
          </>
        }
      />
      <div className="dx-2col dx-2col--req">
        <Panel
          code="REQ.01"
          title="Talep Kutusu"
          sub="GET /api/geri-bildirim · TRS-xxxxx"
          bodyClass="dx-pb--flush"
          actions={
            <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" onClick={() => setComposing(true)}>
              + TALEP
            </button>
          }
        >
          <div className="dx-reqtabs" role="tablist" aria-label="Talep türü">
            {[['ALL', 'TÜMÜ'], ...TICKET_TYPES].map(([k, l]) => {
              const n = k === 'ALL' ? acik : cnt(k);
              return (
                <button key={k} type="button" role="tab" aria-selected={tur === k} className={tur === k ? 'is-on' : ''} onClick={() => setTur(k)}>
                  {l}
                  {n > 0 && <em aria-label={`${n} açık`}>{n}</em>}
                </button>
              );
            })}
          </div>
          <div className="dx-filters">
            <Seg
              label="Durum"
              value={durum}
              onChange={setDurum}
              options={[
                ['ALL', 'TÜMÜ'],
                ['OPEN', 'AÇIK + İNCELENİYOR'],
                ['COZULDU', 'ÇÖZÜLDÜ'],
              ]}
            />
            <Seg
              label="Kaynak"
              value={kaynak}
              onChange={setKaynak}
              options={[
                ['ALL', 'TÜMÜ'],
                ['vitrin', 'VİTRİN'],
                ['uygulama', 'UYGULAMA'],
              ]}
            />
            <label className="dx-search">
              <span aria-hidden="true">⌕</span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="TRS-, ad, firma, iletişim…" aria-label="Taleplerde ara" />
            </label>
          </div>
          <ol className="dx-reqlist">
            {rows.map((t) => (
              <li key={t.ref}>
                <button type="button" className={`dx-req ${sel?.ref === t.ref && !composing ? 'is-on' : ''} ${t.durum === 'ACIK' ? 'is-open' : ''}`} onClick={() => (setSelRef(t.ref), setComposing(false))}>
                  <span className="dx-req__h">
                    <b>{t.ref}</b>
                    <Tag tone={t.tur === 'HATA' ? 'amb' : 'mute'}>{TYPE_LABEL[t.tur]}</Tag>
                    <Tag tone={stateTone[t.durum]}>{STATE_LABEL[t.durum]}</Tag>
                  </span>
                  <span className="dx-req__t">
                    {t.ziyaretci_ad} <i>·</i> {t.ziyaretci_firma}
                  </span>
                  <span className="dx-req__m">{t.mesaj}</span>
                  <span className="dx-req__f">
                    <i className={`dx-src is-${t.kaynak}`}>{t.kaynak === 'vitrin' ? 'VİTRİN' : 'UYGULAMA'}</i>
                    <small>
                      {relTime(t.olusturma)} · {(t.mesajlar || []).length} mesaj
                    </small>
                  </span>
                </button>
              </li>
            ))}
            {!rows.length && <li className="dx-empty">Bu filtrede talep yok.</li>}
          </ol>
        </Panel>
        <div className="dx-2col__r">
          {composing ? (
            <TicketComposer onDone={(ref) => (setComposing(false), ref && setSelRef(ref))} />
          ) : sel ? (
            <TicketPane key={`${sel.ref}-${sel.durum}-${(sel.mesajlar || []).length}`} t={sel} />
          ) : (
            <Panel code="REQ.00" title="Talep seçin" sub="Kutu boş" />
          )}
        </div>
      </div>
    </div>
  );
}
