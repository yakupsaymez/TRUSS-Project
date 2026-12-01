import { lazy, Suspense, useMemo, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Money, Delta, Locked } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { scopeAssets } from '../data/rbac.js';
import { aggregateMonthly, mergeServerTrend, complianceDocs, partsFlat, fillsFlat, WO_LIVE } from '../data/derive.js';
import { fmtDate, nf, pctDelta, monthLong } from '../data/format.js';
import TcoSpectrum from '../charts/TcoSpectrum.jsx';
import FuelCorridor from '../charts/FuelCorridor.jsx';
import ComplianceHorizon from '../charts/ComplianceHorizon.jsx';
import WearMicrometer from '../charts/WearMicrometer.jsx';
import Spark from '../charts/Spark.jsx';
import ReadinessPulse from '../charts/ReadinessPulse.jsx';

const LazyDriverFieldCockpit = lazy(() => import('./overview/DriverFieldCockpit.jsx'));
const LazyCustodyLookupDrawer = lazy(() => import('../components/drawers/CustodyLookupDrawer.jsx'));

/** /app — Genel Bakış & Analitik (DRIVER rolünde ADD-24 Saha Kokpiti). */
export default function Overview() {
  const { role, user } = useDash();
  if (user?.rol === 'DRIVER' || role.rol === 'DRIVER') {
    return (
      <Suspense fallback={null}>
        <LazyDriverFieldCockpit />
      </Suspense>
    );
  }
  return <ManagerOverview />;
}

function ManagerOverview() {
  const { role, finance, openTickets, toast } = useDash();
  const [custodyOpen, setCustodyOpen] = useState(false);
  const [isgCsvBusy, setIsgCsvBusy] = useState(false);
  const S = useStore((s) => s);
  const canOpsIsg = role.rol === 'SYSTEM_ADMIN' || (role.rol === 'FLEET_MANAGER' && !(role.yetkiler?.envanter === false && role.yetkiler?.zimmet === false));

  const handleExportIsgMatrix = async () => {
    if (isgCsvBusy || !canOpsIsg) return;
    setIsgCsvBusy(true);
    try {
      const { downloadFleetIsgCsv } = await import('../components/drawers/custodyIsgClient.js');
      toast(await downloadFleetIsgCsv());
    } catch (err) {
      toast({ status: err?.status || 500, code: err?.code || 'ISG_CSV_ERROR', message: err?.message || 'Filo İSG matrisi indirilemedi.' });
    } finally {
      setIsgCsvBusy(false);
    }
  };
  const assets = useMemo(() => scopeAssets(role, S.assets), [role, S.assets]);
  const live = useMemo(() => assets.filter((a) => a.durum !== 'ARSIV'), [assets]);
  const docs = useMemo(() => complianceDocs(S.belgeler, live, S.drivers, S.today), [S.belgeler, live, S.drivers, S.today]);
  const parts = useMemo(() => partsFlat(live), [live]);
  const fills = useMemo(() => fillsFlat(live), [live]);
  const kmPool = useMemo(() => assets.filter((a) => a.sayac_turu === 'KM'), [assets]);
  const smhPool = useMemo(() => assets.filter((a) => a.sayac_turu === 'SMH'), [assets]);
  const useSrvTrend = finance && role.rol !== 'DRIVER' && Array.isArray(S.aylikTrend) && S.aylikTrend.length > 0;
  const all = useMemo(() => {
    const base = aggregateMonthly(assets, S.months);
    return useSrvTrend ? mergeServerTrend(base, S.aylikTrend, 'ALL') : base;
  }, [assets, S.months, useSrvTrend, S.aylikTrend]);
  const km = useMemo(() => {
    const base = aggregateMonthly(kmPool, S.months);
    return useSrvTrend ? mergeServerTrend(base, S.aylikTrend, 'KM') : base;
  }, [kmPool, S.months, useSrvTrend, S.aylikTrend]);
  const smh = useMemo(() => {
    const base = aggregateMonthly(smhPool, S.months);
    return useSrvTrend ? mergeServerTrend(base, S.aylikTrend, 'SMH') : base;
  }, [smhPool, S.months, useSrvTrend, S.aylikTrend]);
  const ids = useMemo(() => new Set(assets.map((a) => a.id)), [assets]);
  const wos = S.is_emirleri.filter((w) => !w.arac_id || ids.has(w.arac_id));

  const last = all[all.length - 1];
  const prev = all[all.length - 2];
  const tco12 = all.reduce((s, m) => s + m.toplam, 0);
  const susp = fills.filter((f) => f.aktif_anomali === true).length;
  const overdue = docs.filter((d) => d.bucket === 'GECIKMIS').length;
  const crit = docs.filter((d) => d.bucket === 'KRITIK').length;
  const openWo = wos.filter(WO_LIVE);
  const kmLast = km[km.length - 1];
  const kmPrev = km[km.length - 2];
  const smhLast = smh[smh.length - 1];

  const kpis = [
    { k: 'AKTİF VARLIK', v: <>{live.length}<small>/{assets.length}</small></>, sub: `KM ${live.filter((a) => a.sayac_turu === 'KM').length} · SMH ${live.filter((a) => a.sayac_turu === 'SMH').length} · arşiv ${assets.length - live.length}`, spark: all.map((m) => m.n) },
    { k: 'TCO · 12 AY', v: <Money v={tco12} compact />, sub: <>son ay {finance ? <Delta v={pctDelta(last.toplam, prev.toplam)} warnAt={12} /> : <Locked />}</>, spark: all.map((m) => m.toplam), money: true },
    {
      k: '₺/KM · ₺/SAAT',
      v: finance ? nf(kmLast.birim, 2) : <span className="dx-money is-lock">•••</span>,
      sub: finance
        ? <>{monthLong(kmLast.ym)} <Delta v={pctDelta(kmLast.birim, kmPrev.birim)} />{smhPool.length > 0 ? ` · SMH ${nf(smhLast.birim, 2)} ₺/s` : ''}</>
        : <>{monthLong(kmLast.ym)} <Locked /></>,
      spark: km.map((m) => m.birim ?? 0),
      money: true,
    },
    { k: 'ŞÜPHELİ DOLUM', v: String(susp).padStart(2, '0'), sub: 'açık anomali · beklenen eşik aşımı', tone: susp ? 'sig' : '' },
    { k: 'GECİKMİŞ BELGE', v: String(overdue).padStart(2, '0'), sub: `kritik ${crit} · yaklaşan ${docs.filter((d) => d.bucket === 'YAKLASAN').length}`, tone: overdue ? 'sig' : crit ? 'amb' : '' },
    { k: 'AÇIK İŞ EMRİ', v: String(openWo.length).padStart(2, '0'), sub: `devam ${openWo.filter((w) => w.durum === 'DEVAM_EDIYOR').length} · yüksek ${openWo.filter((w) => w.oncelik === 'YUKSEK' || w.oncelik === 'KRITIK').length}` },
  ];

  return (
    <div className="dx-view">
      <ViewHead
        idx="00"
        kicker="KOMUTA · ANALİTİK"
        title="Genel Bakış"
        serif="Maliyet, tüketim ve uyumluluk — tek enstrüman masasında."
        meta={
          <>
            <span>
              KAPSAM <b>{role.rol === 'DRIVER' ? 'ZİMMETLİ VARLIKLAR' : `${S.org.unvan || S.org.kod} · TÜM FİLO`}</b>
            </span>
            <span>
              VERİ <b>{S.live ? 'CANLI · POSTGRESQL 16' : 'ÖNİZLEME · DETERMİNİSTİK'}</b>
            </span>
            <span>
              DÖNEM <b>{monthLong(S.months[0])} → {monthLong(S.months[11])}</b>
            </span>
            <span>
              BUGÜN <b>{fmtDate(S.today)} · UTC+3</b>
            </span>
          </>
        }
      />
      <div className="dx-kpis">
        {kpis.map((c) => (
          <div key={c.k} className={`dx-kpi ${c.tone ? `is-${c.tone}` : ''}`}>
            <span className="dx-kpi__k">{c.k}</span>
            <b className="dx-kpi__v">{c.v}</b>
            <span className="dx-kpi__s">{c.sub}</span>
            {c.spark && <Spark values={c.spark} locked={c.money && !finance} />}
          </div>
        ))}
      </div>
      <Panel code="INS.00" title="Filo Hazırlık & Aktiflik Nabzı" sub="AKTİF · BOŞTA · BAKIMDA · ARŞİV — saha kırılımı · kritik parça & açık talep sinyali">
        <ReadinessPulse assets={assets} parts={parts} openTickets={openTickets} />
      </Panel>
      <Panel code="INS.01" title="TCO & Birim Maliyet Spektrumu" sub="Yakıt + Bakım/Onarım · ₺/KM & ₺/Saat ayrı havuz · 12 ay">
        <TcoSpectrum assets={assets} months={S.months} />
      </Panel>
      <Panel code="INS.02" title="Yakıt Anomali & Sapma Koridoru" sub="L/100km · L/SMH → % sapma · beklenen eşik aşımı">
        <FuelCorridor assets={live} today={S.today} />
      </Panel>
      <div className="dx-grid2">
        <Panel
          code="INS.03A"
          title="Yasal Uyumluluk Ufku"
          sub="Muayene · Trafik Sigortası · Kasko · Sürücü Belgeleri · UTC+3"
          actions={
            canOpsIsg ? (
              <div className="dx-ph__a">
                <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={isgCsvBusy} onClick={handleExportIsgMatrix} data-testid="reports-isg-csv-btn">
                  {isgCsvBusy ? 'İNDİRİLİYOR…' : 'FİLO İSG MATRİSİ (.CSV)'}
                </button>
                <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" onClick={() => setCustodyOpen(true)} data-testid="reports-custody-lookup-btn">
                  CEZA / HGS ZİMMET SORGULA
                </button>
              </div>
            ) : null
          }
        >
          <ComplianceHorizon docs={docs} workOrders={S.is_emirleri} today={S.today} />
        </Panel>
        <Panel code="INS.03B" title="Parça Aşınma Mikrometresi" sub="parca_takip · araç üzerindeki ömür · kalan_km / kalan_smh">
          <WearMicrometer parts={parts} limit={10} />
        </Panel>
      </div>
      {custodyOpen && canOpsIsg && (
        <Suspense fallback={null}>
          <LazyCustodyLookupDrawer open={custodyOpen} onClose={() => setCustodyOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
