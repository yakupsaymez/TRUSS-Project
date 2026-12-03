import { lazy, Suspense, useMemo, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Seg } from '../shell/ui.jsx';
import { Drawer } from '../shell/Shell.jsx';
import { useStore } from '../data/store.js';
import { scopeAssets, can, canCreateFuel, canManageFuel, canManageBakim } from '../data/rbac.js';
import { sapmaLabel } from '../data/derive.js';
import { addDays, nf } from '../data/format.js';
import { downloadReportCsv } from '../data/reportsClient.js';
import { requestLoadMoreSlice } from '../data/useLiveCommandData.js';
import { compareTr } from '../lib/parseMeter.js';
import { fold } from '../../lib/rand.js';
import MovementLedgerTable from './movements/MovementLedgerTable.jsx';

const LazyLedgerImport = lazy(() => import('./movements/LedgerImport.jsx'));
const LazyFuelEntryDrawer = lazy(() => import('../components/drawers/FuelEntryDrawer.jsx'));
const LazyFuelDeleteModal = lazy(() => import('../components/drawers/FuelDeleteModal.jsx'));
const LazyMaintEntryDrawer = lazy(() => import('../components/drawers/MaintEntryDrawer.jsx'));
const LazyMaintDeleteModal = lazy(() => import('../components/drawers/MaintDeleteModal.jsx'));

const TURLER = [
  ['ALL', 'TÜMÜ'],
  ['YAKIT', 'YAKIT'],
  ['SAYAC', 'SAYAÇ'],
  ['ZIMMET', 'ZİMMET'],
  ['BAKIM', 'BAKIM'],
];
const PAGE = 240;
const INIT_IMPORT_DRAFT = { mode: 'YAKIT', sourceProfile: 'AUTO', text: '', preview: null, errorOut: null };

function buildLedger(S, assets) {
  const ids = new Set(assets.map((a) => a.id));
  const fillById = new Map();
  const rows = [];
  for (const a of assets) {
    a.dolumlar.forEach((f) => fillById.set(f.id, f));
    a.okumalar.forEach((o, i) => rows.push({ id: `SY-${a.id}-${i}`, tarih: o.tarih, arac_id: a.id, kod: a.kod, tur: 'SAYAC', aciklama: o.kaynak, miktar: i ? o.deger - a.okumalar[i - 1].deger : 0, birim: a.sayac_turu, sayac: o.deger, tutar: null, belge_no: '—' }));
    a.reddedilen.forEach((r, i) => rows.push({ id: `SR-${a.id}-${i}`, tarih: r.tarih, arac_id: a.id, kod: a.kod, tur: 'SAYAC', aciklama: `REDDEDİLDİ · ${r.status} ${r.kod}`, miktar: 0, birim: a.sayac_turu, sayac: r.deger, tutar: null, belge_no: '—', flag: `${r.status} ${r.kod}` }));
    a.zimmet_muayeneleri.forEach((m) => rows.push({ id: m.id, tarih: m.tarih, arac_id: a.id, kod: a.kod, tur: 'ZIMMET', aciklama: `${m.tur === 'TESLIM' || m.tur === 'TESLIM_ALMA' ? 'Teslim Alma' : 'Teslim Etme'} muayenesi · ${m.surucu} · ${m.kusurlar.length} kusur · ${m.foto_sayisi} fotoğraf`, miktar: 1, birim: 'olay', sayac: null, tutar: null, belge_no: m.id, flag: m.kusurlar.some((k) => k.seviye === 'AĞIR') ? 'AĞIR KUSUR' : null }));
  }
  S.zimmet_devirleri.filter((d) => ids.has(d.arac_id)).forEach((d) => rows.push({ id: d.id, tarih: d.tarih, arac_id: d.arac_id, kod: d.kod, tur: 'ZIMMET', aciklama: `Zimmet devri · ${d.onceki} → ${d.yeni} · ${d.kaynak}`, miktar: 1, birim: 'olay', sayac: null, tutar: null, belge_no: d.id }));
  S.hareketler.filter((h) => ids.has(h.arac_id)).forEach((h) => {
    const f = fillById.get(h.id);
    const flag = f?.aktif_anomali ? `YAKIT ${f.sapma_yuzdesi != null ? sapmaLabel(f.sapma_yuzdesi) : 'AÇIK ANOMALİ'}` : null;
    rows.push({ ...h, sapma_yuzdesi: f?.sapma_yuzdesi ?? null, flag });
  });
  return rows.sort((x, y) => compareTr(y.tarih, x.tarih) || compareTr(x.kod, y.kod));
}

export default function Movements() {
  const { role, toast, openVehicle } = useDash();
  const S = useStore((s) => s);
  const assets = useMemo(() => scopeAssets(role, S.assets), [role, S.assets]);
  const all = useMemo(() => buildLedger(S, assets), [S, assets]);
  const [tur, setTur] = useState('ALL');
  const [range, setRange] = useState('90');
  const [onlyFlag, setOnlyFlag] = useState(false);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [moreBusy, setMoreBusy] = useState(false);
  const [impOpen, setImpOpen] = useState(false);
  const [impDraft, setImpDraft] = useState(INIT_IMPORT_DRAFT);
  const [fuelDrawer, setFuelDrawer] = useState(null);
  const [fuelDeleteTarget, setFuelDeleteTarget] = useState(null);
  const [maintDrawer, setMaintDrawer] = useState(null);
  const [maintDeleteTarget, setMaintDeleteTarget] = useState(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvErr, setCsvErr] = useState(null);

  const canImport = can(role, 'hareket.ice_aktar');
  const canExportServerCsv = can(role, 'hareket.disa_aktar');
  const writableAssets = useMemo(() => assets.filter((a) => a.durum !== 'ARSIV'), [assets]);
  const showFuelCreate = canCreateFuel(role) && writableAssets.length > 0;
  const showFuelManage = canManageFuel(role);
  const showMaintManage = canManageBakim(role);
  const showMaintCreate = showMaintManage && writableAssets.length > 0;
  const from = range === 'ALL' ? '0000' : addDays(S.today, -Number(range));
  const f = fold(q.trim());
  const rows = all.filter((r) => (tur === 'ALL' || r.tur === tur) && r.tarih >= from && (!onlyFlag || r.flag) && (!f || fold(`${r.kod} ${r.aciklama} ${r.belge_no}`).includes(f)));
  const shownRows = rows.slice(0, page * PAGE);
  const flags = all.filter((r) => r.flag && r.tarih >= from).length;

  const hasMoreServer = (S.yakitToplam || 0) > (S.yakitYukluSayisi || 0) || (S.bakimToplam || 0) > (S.bakimYukluSayisi || 0);
  const hasMoreClient = rows.length > shownRows.length;
  const srvExtraCount = Math.max(0, (S.yakitToplam || 0) - (S.yakitYukluSayisi || 0)) + Math.max(0, (S.bakimToplam || 0) - (S.bakimYukluSayisi || 0));
  const displayTotal = rows.length + (range === 'ALL' && !f && !onlyFlag && (tur === 'ALL' || tur === 'YAKIT' || tur === 'BAKIM') ? srvExtraCount : 0);

  const handleLoadMore = async () => {
    if (moreBusy) return;
    if (hasMoreClient) { setPage((p) => p + 1); return; }
    if (!hasMoreServer) return;
    setMoreBusy(true);
    try {
      await requestLoadMoreSlice('movements');
      setPage((p) => p + 1);
    } finally {
      setMoreBusy(false);
    }
  };

  const exportServerCsv = async () => {
    if (csvBusy || !canExportServerCsv) return;
    setCsvBusy(true);
    setCsvErr(null);
    try {
      const tip = tur === 'YAKIT' || tur === 'BAKIM' ? tur : 'TUMU';
      const r = await downloadReportCsv('hareketler', {
        tip,
        baslangic: range === 'ALL' ? undefined : from,
        bitis: range === 'ALL' ? undefined : S.today,
      });
      toast(r);
    } catch (err) {
      const e = { status: err?.status || 500, code: err?.code || 'EXPORT_ERROR', message: err?.message || 'Hareketler CSV indirilemedi.' };
      setCsvErr(e);
      toast(e);
    } finally {
      setCsvBusy(false);
    }
  };

  return (
    <div className="dx-view">
      <ViewHead
        idx="03"
        kicker="DEFTER · YAKIT · BAKIM · SAYAÇ · ZİMMET"
        title="Hareketler Defteri"
        serif="Her fiş, her okuma, her devir — tek kronolojide, formül enjeksiyonuna kapalı."
        meta={
          <>
            <span>GÖSTERİLEN <b>{nf(shownRows.length)} / {nf(Math.max(shownRows.length, displayTotal))}</b></span>
            <span>BAYRAKLI <b className={flags ? 'is-sig' : ''}>{flags}</b></span>
            <span>DÖNEM <b>{range === 'ALL' ? 'TÜMÜ' : `SON ${range} G`}</b></span>
          </>
        }
      />
      {csvErr && (
        <div className="dx-panel fig" role="alert" data-testid="movements-csv-error">
          <div className="dx-pb"><p className="dx-verdict is-err"><b>{csvErr.status} · {csvErr.code}</b> {csvErr.message}</p></div>
        </div>
      )}
      <Panel
        code="LDG.01"
        title="Birleşik Defter"
        sub={`Gösterilen ${nf(shownRows.length)} / Toplam ${nf(Math.max(shownRows.length, displayTotal))} · yakıt ${nf(S.yakitYukluSayisi || 0)}/${nf(S.yakitToplam || 0)} · bakım ${nf(S.bakimYukluSayisi || 0)}/${nf(S.bakimToplam || 0)}`}
        bodyClass="dx-pb--flush"
        actions={
          <div className="dx-ph__a">
            {showFuelCreate && (
              <button type="button" data-testid="btn-open-fuel-create" className="dx-btn dx-btn--xs dx-btn--solid" onClick={() => setFuelDrawer({ key: `create-${Date.now()}`, mode: 'create', entry: null })}>
                + YAKIT FİŞİ
              </button>
            )}
            {showMaintCreate && (
              <button type="button" data-testid="btn-open-maint-create" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setMaintDrawer({ key: `mcreate-${Date.now()}`, mode: 'create', entry: null })}>
                + BAKIM KAYDI
              </button>
            )}
            {canImport && (
              <button type="button" data-testid="open-ledger-import-btn" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setImpOpen(true)}>
                + İÇE AKTAR
              </button>
            )}
            {canExportServerCsv && (
              <>
                <button type="button" data-testid="btn-export-csv-movements" className="dx-btn dx-btn--xs dx-btn--line" disabled={csvBusy} onClick={exportServerCsv}>
                  {csvBusy ? 'İNDİRİLİYOR…' : 'HAREKETLER CSV'}
                </button>
                <button type="button" className="dx-btn dx-btn--xs dx-btn--line" data-testid="btn-open-efatura-erp-movements" onClick={() => window.dispatchEvent(new CustomEvent('truss:open-efatura-erp', { detail: { tab: 'erp' } }))}>
                  e-FATURA &amp; MAHSUP
                </button>
              </>
            )}
          </div>
        }
      >
        <div className="dx-filters">
          <Seg label="Tür" value={tur} onChange={(v) => (setTur(v), setPage(1))} options={TURLER.map(([k, l]) => [k, `${l} ${k === 'ALL' ? all.length : all.filter((r) => r.tur === k).length}`])} />
          <Seg label="Dönem" value={range} onChange={(v) => (setRange(v), setPage(1))} options={[['30', '30 G'], ['90', '90 G'], ['ALL', 'TÜMÜ']]} />
          <button type="button" className={`dx-chip ${onlyFlag ? 'is-on is-warn' : ''}`} aria-pressed={onlyFlag} onClick={() => setOnlyFlag((v) => !v)}>
            YALNIZ ANOMALİ · {flags}
          </button>
          <label className="dx-search">
            <span aria-hidden="true">⌕</span>
            <input value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} placeholder="Araç kodu, açıklama, belge no…" aria-label="Defterde ara" />
          </label>
        </div>
        <MovementLedgerTable
          rows={shownRows}
          showFuelManage={showFuelManage}
          showMaintManage={showMaintManage}
          onOpenVehicle={openVehicle}
          onEditFuel={(r) => setFuelDrawer({ key: `edit-${r.yakit_id}-${Date.now()}`, mode: 'edit', entry: r })}
          onDeleteFuel={setFuelDeleteTarget}
          onEditMaint={(r) => setMaintDrawer({ key: `medit-${r.bakim_id}-${Date.now()}`, mode: 'edit', entry: r })}
          onDeleteMaint={setMaintDeleteTarget}
        />
        <div className="dx-more" style={{ gap: 12, alignItems: 'center' }} data-testid="movements-pagination-bar">
          <span className="dx-code">Gösterilen {nf(shownRows.length)} / Toplam {nf(Math.max(shownRows.length, displayTotal))}</span>
          {(hasMoreClient || hasMoreServer) && (
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={moreBusy} onClick={handleLoadMore} data-testid="btn-load-more-movements">
              {moreBusy ? 'YÜKLENİYOR…' : 'DAHA FAZLA YÜKLE'}
            </button>
          )}
        </div>
      </Panel>
      <Drawer open={impOpen} onClose={() => setImpOpen(false)} label="Toplu CSV İçe Aktarım">
        {impOpen && (
          <Suspense fallback={null}>
            <LazyLedgerImport draft={impDraft} onDraftChange={setImpDraft} onDone={() => setImpOpen(false)} />
          </Suspense>
        )}
      </Drawer>
      {!impOpen && (
        <Suspense fallback={null}>
          <LazyLedgerImport draft={impDraft} onDraftChange={setImpDraft} />
        </Suspense>
      )}
      {fuelDrawer && (
        <Suspense fallback={null}>
          <LazyFuelEntryDrawer key={fuelDrawer.key} open={Boolean(fuelDrawer)} mode={fuelDrawer.mode} assets={assets} lockedAsset={fuelDrawer.mode === 'edit' ? assets.find((a) => a.arac_id === Number(fuelDrawer.entry?.arac_num_id)) || null : null} entry={fuelDrawer.entry} onClose={() => setFuelDrawer(null)} />
        </Suspense>
      )}
      {fuelDeleteTarget && (
        <Suspense fallback={null}>
          <LazyFuelDeleteModal key={`del-${fuelDeleteTarget.yakit_id}`} entry={fuelDeleteTarget} open={Boolean(fuelDeleteTarget)} onClose={() => setFuelDeleteTarget(null)} />
        </Suspense>
      )}
      {maintDrawer && (
        <Suspense fallback={null}>
          <LazyMaintEntryDrawer key={maintDrawer.key} open={Boolean(maintDrawer)} mode={maintDrawer.mode} assets={assets} lockedAsset={maintDrawer.mode === 'edit' ? assets.find((a) => a.arac_id === Number(maintDrawer.entry?.arac_num_id)) || null : null} entry={maintDrawer.entry} onClose={() => setMaintDrawer(null)} />
        </Suspense>
      )}
      {maintDeleteTarget && (
        <Suspense fallback={null}>
          <LazyMaintDeleteModal key={`mdel-${maintDeleteTarget.bakim_id}`} entry={maintDeleteTarget} open={Boolean(maintDeleteTarget)} onClose={() => setMaintDeleteTarget(null)} />
        </Suspense>
      )}
    </div>
  );
}
