import { useEffect, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Seg, Tag } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { useTickets, scopeTickets, acikSayisi, APP_TYPES, TYPE_LABEL, STATE_LABEL } from '../data/requests.js';
import { requestLoadMoreSlice } from '../data/useLiveCommandData.js';
import { nf, relTime } from '../data/format.js';
import { fold } from '../../lib/rand.js';
import TicketPane, { TicketComposer } from './requests/TicketPane.jsx';

const stateTone = { ACIK: 'sig', INCELENIYOR: 'amb', COZULDU: 'mute' };

/**
 * /app/talepler — ADR-43 / ADR-48 2 sütunlu Kurum İçi Destek Konsolu.
 * Sol: filtreli kurum içi talep listesi (HATA · ONERI · DESTEK) · sağ: künye, durum, mesajlar JSONB (<= 30).
 */
export default function Requests() {
  const { role, openDevFeedback } = useDash();
  const rawTickets = useTickets();
  const taleplerToplam = useStore((s) => s.taleplerToplam);
  const all = scopeTickets(role, rawTickets);
  const [tur, setTur] = useState('ALL');
  const [durum, setDurum] = useState('ALL');
  const [q, setQ] = useState('');
  const [selRef, setSelRef] = useState(null);
  const [moreBusy, setMoreBusy] = useState(false);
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
      (!f || fold(`${t.ref} ${t.baslik || ''} ${t.ziyaretci_ad} ${t.ziyaretci_firma} ${t.ziyaretci_iletisim} ${t.mesaj}`).includes(f)),
  );
  const sel = all.find((t) => t.ref === selRef) || rows[0] || null;
  const acik = acikSayisi(all);
  const cnt = (k) => all.filter((t) => t.tur === k && t.durum !== 'COZULDU').length;
  const hasMoreServer = (taleplerToplam || 0) > (rawTickets?.length || 0);
  const totalCount = Math.max(all.length, Number(taleplerToplam || all.length));

  const handleLoadMore = async () => {
    if (moreBusy || !hasMoreServer) return;
    setMoreBusy(true);
    try { await requestLoadMoreSlice('feedbacks'); } finally { setMoreBusy(false); }
  };

  return (
    <div className="dx-view">
      <ViewHead
        idx="08"
        kicker="ADR-43 · KURUM İÇİ DESTEK"
        title="Talepler Konsolu"
        serif="Sahadan ve operasyondan gelen kurum içi destek kayıtları izole organizasyon defterinde yönetilir."
        meta={
          <>
            <span>AÇIK TALEP <b className={acik ? 'is-sig' : ''}>{acik}</b></span>
            <span>GÖSTERİLEN <b>{nf(all.length)} / {nf(totalCount)}</b></span>
            <span>KAPSAM <b>{role.rol === 'DRIVER' ? 'KENDİ TALEPLERİM' : role.rol === 'SYSTEM_ADMIN' ? 'ORGANİZASYON · YÖNETİCİ' : 'ORGANİZASYON · SALT-OKUNUR'}</b></span>
          </>
        }
      />
      <div className="dx-2col dx-2col--req">
        <Panel
          code="REQ.01"
          title="Talep Kutusu"
          sub={`Uygulama içi destek ve saha bildirimleri · Gösterilen ${nf(rows.length)} / Toplam ${nf(totalCount)}`}
          bodyClass="dx-pb--flush"
          actions={
            <div className="dx-chips">
              <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => openDevFeedback?.()} data-testid="btn-requests-dev-feedback">
                GELİŞTİRİCİYE BİLDİR
              </button>
              <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" onClick={() => setComposing(true)}>
                + TALEP
              </button>
            </div>
          }
        >
          <div className="dx-reqtabs" role="tablist" aria-label="Talep türü">
            {[['ALL', 'TÜMÜ'], ...APP_TYPES.map((k) => [k, TYPE_LABEL[k]])].map(([k, l]) => {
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
            <Seg label="Durum" value={durum} onChange={setDurum} options={[['ALL', 'TÜMÜ'], ['OPEN', 'AÇIK + İNCELENİYOR'], ['COZULDU', 'ÇÖZÜLDÜ']]} />
            <label className="dx-search">
              <span aria-hidden="true">⌕</span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="TRS-, başlık, gönderen, mesaj…" aria-label="Taleplerde ara" />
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
                  <span className="dx-req__t">{t.ziyaretci_ad} <i>·</i> {t.ziyaretci_firma}</span>
                  <span className="dx-req__m">{t.mesaj}</span>
                  <span className="dx-req__f">
                    <i className="dx-src is-uygulama">UYGULAMA</i>
                    <small>{relTime(t.olusturma)} · {(t.mesajlar || []).length} mesaj</small>
                  </span>
                </button>
              </li>
            ))}
            {!rows.length && <li className="dx-empty">Bu filtrede talep yok.</li>}
          </ol>
          <div className="dx-more" style={{ gap: 12, alignItems: 'center' }} data-testid="requests-pagination-bar">
            <span className="dx-code">Gösterilen {nf(all.length)} / Toplam {nf(totalCount)}</span>
            {hasMoreServer && (
              <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={moreBusy} onClick={handleLoadMore} data-testid="btn-load-more-requests">
                {moreBusy ? 'YÜKLENİYOR…' : 'DAHA FAZLA YÜKLE'}
              </button>
            )}
          </div>
        </Panel>
        <div className="dx-2col__r">
          {composing ? (
            <TicketComposer onDone={(ref) => (setComposing(false), ref && setSelRef(ref))} />
          ) : sel ? (
            <TicketPane key={sel.ref} t={sel} />
          ) : (
            <Panel code="REQ.00" title="Talep seçin" sub="Kutu boş" />
          )}
        </div>
      </div>
    </div>
  );
}
