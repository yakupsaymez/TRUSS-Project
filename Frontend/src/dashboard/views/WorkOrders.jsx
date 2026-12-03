import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Seg, Tag, Money } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { scopeAssets, can } from '../data/rbac.js';
import { WO_LABEL, WO_TONE, PRIO_LABEL, CAT_LABEL, resolveWoUiCat, woTotal, assetLabel } from '../data/derive.js';
import { addDays, dayDiff, fmtShort, nf } from '../data/format.js';
import { downloadReportCsv } from '../data/reportsClient.js';
import { fetchSingleWorkOrderLive } from '../data/liveScopeFetchers.js';
import { requestLoadMoreSlice } from '../data/useLiveCommandData.js';
import { fold } from '../../lib/rand.js';
import WoDetail from './workorders/WoDetail.jsx';

const LazyWoComposer = lazy(() => import('./workorders/WoComposer.jsx'));

const TABS = [
  ['AKTIF', 'AKTİF'],
  ['ACIK', 'AÇIK'],
  ['DEVAM_EDIYOR', 'DEVAM'],
  ['TAMAMLANDI', 'TAMAM'],
  ['IPTAL', 'İPTAL'],
  ['TUMU', 'TÜMÜ'],
];
const TAB_TO_DURUM = Object.freeze({ ACIK: 'acik', DEVAM_EDIYOR: 'serviste', TAMAMLANDI: 'tamamlandi', IPTAL: 'iptal' });
const PRIOS = [['ALL', 'TÜM ÖNCELİK'], ['YUKSEK', 'YÜKSEK/KRİTİK'], ['NORMAL', 'NORMAL'], ['DUSUK', 'DÜŞÜK']];
const CATS = [
  ['ALL', 'TÜM KATEGORİ'],
  ['ARIZA', 'Arıza'],
  ['BAKIM', 'Periyodik Bakım'],
  ['LASTIK', 'Lastik / Palet'],
  ['MUAYENE_KUSURU', 'Hasar/Kusur'],
  ['BELGE', 'Belge/Diğer'],
];
const match = (tab, w) => (tab === 'TUMU' ? true : tab === 'AKTIF' ? w.durum === 'ACIK' || w.durum === 'DEVAM_EDIYOR' : w.durum === tab);

const readInitialWoId = () => {
  if (typeof window === 'undefined') return null;
  const p = new URLSearchParams(window.location.search);
  const raw = p.get('id') || p.get('is_emri_id');
  return raw ? (/^\d+$/.test(raw) ? `İE-${raw}` : raw) : null;
};

export default function WorkOrders() {
  const { role, finance, toast, prefill, clearPrefill } = useDash();
  const S = useStore((s) => s);
  const canExportServerCsv = can(role, 'finans');
  const scoped = useMemo(() => scopeAssets(role, S.assets), [role, S.assets]);
  const byId = useMemo(() => new Map(S.assets.map((a) => [a.id, a])), [S.assets]);
  const list = useMemo(() => {
    const ids = new Set(scoped.map((a) => a.id));
    return S.is_emirleri.filter((w) => (w.arac_id ? ids.has(w.arac_id) : role.rol !== 'DRIVER'));
  }, [S.is_emirleri, scoped, role]);

  const [tab, setTab] = useState('AKTIF');
  const [prio, setPrio] = useState('ALL');
  const [cat, setCat] = useState('ALL');
  const [q, setQ] = useState('');
  const [selId, setSelId] = useState(readInitialWoId);
  const [remoteWo, setRemoteWo] = useState(null);
  const [manual, setManual] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvErr, setCsvErr] = useState(null);

  const composing = !!prefill || manual;
  const f = fold(q.trim());
  const rows = list.filter(
    (w) =>
      match(tab, w) &&
      (prio === 'ALL' || w.oncelik === prio || (prio === 'YUKSEK' && w.oncelik === 'KRITIK')) &&
      (cat === 'ALL' || resolveWoUiCat(w) === cat) &&
      (!f || fold(`${w.id} ${w.baslik} ${byId.get(w.arac_id)?.kod || ''} ${w.atanan} ${w.kaynak} ${w.raw_durum || ''} ${w.raw_kategori || ''}`).includes(f))
  );

  useEffect(() => {
    if (!selId || list.some((w) => w.id === selId)) { setRemoteWo(null); return undefined; }
    const ctrl = new AbortController();
    fetchSingleWorkOrderLive(selId, { fin: finance, today: S.today }, ctrl.signal).then((wo) => {
      if (!ctrl.signal.aborted) setRemoteWo(wo);
    });
    return () => ctrl.abort();
  }, [selId, list, finance, S.today]);

  const sel = list.find((w) => w.id === selId) || (remoteWo?.id === selId ? remoteWo : null) || rows[0] || null;
  const count = (t) => list.filter((w) => match(t, w)).length;
  const cutoff12m = addDays(S.today, -365);
  const cost12m = useMemo(
    () => list.filter((w) => w.durum !== 'IPTAL' && (!w.olusturma || w.olusturma >= cutoff12m)).reduce((s, w) => s + woTotal(w), 0),
    [list, cutoff12m]
  );

  const hasMoreServer = (S.isEmirleriToplam || 0) > S.is_emirleri.length;
  const totalServer = Math.max(list.length, Number(S.isEmirleriToplam || list.length));

  const handleLoadMore = async () => {
    if (moreBusy || !hasMoreServer) return;
    setMoreBusy(true);
    try { await requestLoadMoreSlice('workorders'); } finally { setMoreBusy(false); }
  };

  const done = (wo) => {
    clearPrefill();
    setManual(false);
    if (wo?.id) setSelId(wo.id);
  };

  const exportWorkOrdersCsv = async () => {
    if (csvBusy || !canExportServerCsv) return;
    setCsvBusy(true);
    setCsvErr(null);
    try {
      const durum = TAB_TO_DURUM[tab] || 'TUMU';
      toast(await downloadReportCsv('is-emirleri', { durum }));
    } catch (err) {
      const e = { status: err?.status || 500, code: err?.code || 'EXPORT_ERROR', message: err?.message || 'İş emirleri CSV indirilemedi.' };
      setCsvErr(e);
      toast(e);
    } finally {
      setCsvBusy(false);
    }
  };

  return (
    <div className="dx-view">
      <ViewHead
        idx="05"
        kicker="İŞ EMRİ · AKIŞ"
        title="İş Emirleri"
        serif="Kusur, belge ya da aşınma — her tetik tek bir emir zincirine bağlanır."
        meta={
          <>
            <span>AÇIK <b>{count('ACIK')}</b> · DEVAM <b>{count('DEVAM_EDIYOR')}</b></span>
            <span>YÜKSEK <b className="is-sig">{list.filter((w) => match('AKTIF', w) && (w.oncelik === 'YUKSEK' || w.oncelik === 'KRITIK')).length}</b></span>
            <span>MALİYET · 12a <Money v={cost12m} compact /></span>
          </>
        }
      />
      {csvErr && (
        <div className="dx-panel fig" role="alert" data-testid="workorders-csv-error">
          <div className="dx-pb"><p className="dx-verdict is-err"><b>{csvErr.status} · {csvErr.code}</b> {csvErr.message}</p></div>
        </div>
      )}
      <div className="dx-2col">
        <Panel
          code="WO.01"
          title="Emir Kuyruğu"
          sub={`Aktif ve geçmiş iş emirleri · Gösterilen ${nf(rows.length)} / Toplam ${nf(tab === 'TUMU' && prio === 'ALL' && cat === 'ALL' && !f ? totalServer : Math.max(rows.length, rows.length + (hasMoreServer ? totalServer - list.length : 0)))}`}
          bodyClass="dx-pb--flush"
          actions={
            <div className="dx-ph__a">
              {canExportServerCsv && (
                <button type="button" data-testid="btn-export-csv-workorders" className="dx-btn dx-btn--line dx-btn--xs" disabled={csvBusy} onClick={exportWorkOrdersCsv}>
                  {csvBusy ? 'İNDİRİLİYOR…' : 'İŞ EMİRLERİ CSV'}
                </button>
              )}
              <button type="button" className="dx-btn dx-btn--solid dx-btn--xs" disabled={!can(role, 'is_emri.ac')} onClick={() => setManual(true)}>
                + YENİ EMİR
              </button>
            </div>
          }
        >
          <div className="dx-filters">
            <Seg label="Durum" value={tab} onChange={setTab} options={TABS.map(([k, l]) => [k, `${l} ${count(k)}`])} />
            <label className="dx-select">
              <span className="dx-sr">Öncelik filtresi</span>
              <select value={prio} onChange={(e) => setPrio(e.target.value)} aria-label="Öncelik filtresi">
                {PRIOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label className="dx-select">
              <span className="dx-sr">Kategori filtresi</span>
              <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Kategori filtresi">
                {CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label className="dx-search">
              <span aria-hidden="true">⌕</span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Emir no, başlık, araç, atanan…" aria-label="İş emirlerinde ara" />
            </label>
          </div>
          <ol className="dx-wolist">
            {rows.map((w) => {
              const a = byId.get(w.arac_id);
              const hasTermin = Boolean(w.termin);
              const left = hasTermin ? dayDiff(S.today, w.termin) : null;
              const late = hasTermin && left < 0 && match('AKTIF', w);
              const uiCat = resolveWoUiCat(w);
              return (
                <li key={w.id}>
                  <button type="button" className={`dx-wo ${sel?.id === w.id && !composing ? 'is-on' : ''} ${late ? 'is-late' : ''} ${a?.durum === 'ARSIV' ? 'is-arch' : ''}`} onClick={() => (setSelId(w.id), done(null))}>
                    <span className="dx-wo__id"><b>{w.id}</b><Tag tone={WO_TONE[w.durum]}>{WO_LABEL[w.durum]}</Tag></span>
                    <span className="dx-wo__t">{w.baslik}</span>
                    <span className="dx-wo__m">{a ? `${a.kod} · ${assetLabel(a)}` : 'Sürücü belgesi'} · {CAT_LABEL[uiCat]}{a?.durum === 'ARSIV' && ' · ⊘ ARŞİV'}</span>
                    <span className="dx-wo__r">
                      <i className={`dx-prio is-${w.oncelik === 'KRITIK' ? 'yuksek' : w.oncelik.toLowerCase()}`}>{PRIO_LABEL[w.oncelik]}</i>
                      <small className={late ? 'is-sig' : ''}>{hasTermin ? `${fmtShort(w.termin)} · ${late ? `${-left} g gecikti` : `${left} g`}` : 'Planlanmadı'}</small>
                      <Money v={woTotal(w)} compact />
                    </span>
                  </button>
                </li>
              );
            })}
            {!rows.length && <li className="dx-empty">Bu filtrede iş emri yok.</li>}
          </ol>
          <div className="dx-more" style={{ gap: 12, alignItems: 'center' }} data-testid="workorders-pagination-bar">
            <span className="dx-code">Gösterilen {nf(list.length)} / Toplam {nf(totalServer)}</span>
            {hasMoreServer && (
              <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={moreBusy} onClick={handleLoadMore} data-testid="btn-load-more-workorders">
                {moreBusy ? 'YÜKLENİYOR…' : 'DAHA FAZLA YÜKLE'}
              </button>
            )}
          </div>
        </Panel>
        <div className="dx-2col__r">
          {composing ? (
            <Suspense fallback={null}>
              <LazyWoComposer key={prefill?._t || 'manual'} prefill={prefill} assets={scoped} onDone={done} />
            </Suspense>
          ) : sel ? (
            <WoDetail key={sel.id} wo={sel} asset={byId.get(sel.arac_id)} />
          ) : (
            <Panel code="WO.00" title="Emir seçin" sub="Soldan bir emir seçin ya da yeni emir açın">
              <p className="dx-hint">
                Ön-dolgu kaynakları: <b>Uyumluluk Ufku</b> (belge bitişi) · <b>Parça Ömrü</b> (eşik altı) · <b>Takvim</b> (planlı bakım) · <b>Zimmet muayenesi</b> (kusur). Arşivli araca bağlı emirler <b>409 VEHICLE_ARCHIVED</b> ile mühürlüdür.
              </p>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
