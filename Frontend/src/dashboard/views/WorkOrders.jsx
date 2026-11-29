import { lazy, Suspense, useMemo, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Seg, Tag, Money } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { scopeAssets, can } from '../data/rbac.js';
import { WO_LABEL, WO_TONE, PRIO_LABEL, CAT_LABEL, woTotal, assetLabel } from '../data/derive.js';
import { dayDiff, fmtShort } from '../data/format.js';
import { downloadReportCsv } from '../data/reportsClient.js';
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
const TAB_TO_DURUM = Object.freeze({
  ACIK: 'acik',
  DEVAM_EDIYOR: 'serviste',
  TAMAMLANDI: 'tamamlandi',
  IPTAL: 'iptal',
});
const PRIOS = [
  ['ALL', 'TÜM ÖNCELİK'],
  ['YUKSEK', 'YÜKSEK/KRİTİK'],
  ['NORMAL', 'NORMAL'],
  ['DUSUK', 'DÜŞÜK'],
];
const CATS = [
  ['ALL', 'TÜM KATEGORİ'],
  ['ARIZA', 'Arıza'],
  ['BAKIM', 'Periyodik/Lastik'],
  ['MUAYENE_KUSURU', 'Hasar/Kusur'],
  ['BELGE', 'Belge/Diğer'],
];
const match = (tab, w) => (tab === 'TUMU' ? true : tab === 'AKTIF' ? w.durum === 'ACIK' || w.durum === 'DEVAM_EDIYOR' : w.durum === tab);

export default function WorkOrders() {
  const { role, toast, prefill, clearPrefill } = useDash();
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
  const [selId, setSelId] = useState(null);
  const [manual, setManual] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvErr, setCsvErr] = useState(null);
  const composing = !!prefill || manual;
  const f = fold(q.trim());
  const rows = list.filter(
    (w) =>
      match(tab, w) &&
      (prio === 'ALL' || w.oncelik === prio || (prio === 'YUKSEK' && w.oncelik === 'KRITIK')) &&
      (cat === 'ALL' || w.kategori === cat) &&
      (!f || fold(`${w.id} ${w.baslik} ${byId.get(w.arac_id)?.kod || ''} ${w.atanan} ${w.kaynak} ${w.raw_durum || ''} ${w.raw_kategori || ''}`).includes(f))
  );
  const sel = list.find((w) => w.id === selId) || rows[0] || null;
  const count = (t) => list.filter((w) => match(t, w)).length;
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
      const r = await downloadReportCsv('is-emirleri', { durum });
      toast(r);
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
            <span>MALİYET · 12a <Money v={list.reduce((s, w) => s + woTotal(w), 0)} compact /></span>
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
          sub="GET /api/is-emirleri"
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
              return (
                <li key={w.id}>
                  <button type="button" className={`dx-wo ${sel?.id === w.id && !composing ? 'is-on' : ''} ${late ? 'is-late' : ''} ${a?.durum === 'ARSIV' ? 'is-arch' : ''}`} onClick={() => (setSelId(w.id), done(null))}>
                    <span className="dx-wo__id"><b>{w.id}</b><Tag tone={WO_TONE[w.durum]}>{WO_LABEL[w.durum]}</Tag></span>
                    <span className="dx-wo__t">{w.baslik}</span>
                    <span className="dx-wo__m">{a ? `${a.kod} · ${assetLabel(a)}` : 'Sürücü belgesi'} · {CAT_LABEL[w.kategori]}{a?.durum === 'ARSIV' && ' · ⊘ ARŞİV'}</span>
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
        </Panel>
        <div className="dx-2col__r">
          {composing ? (
            <Suspense fallback={null}>
              <LazyWoComposer key={prefill?._t || 'manual'} prefill={prefill} assets={scoped} onDone={done} />
            </Suspense>
          ) : sel ? (
            <WoDetail key={`${sel.id}-${sel.durum}-${sel.kalemler.length}-${woTotal(sel)}`} wo={sel} asset={byId.get(sel.arac_id)} />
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
