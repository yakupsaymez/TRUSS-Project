import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { DATA_SCOPES, subscribeDataChanged } from '@/utils/dataEvents';
import { useDash } from '../shell/context.js';
import { useStore } from '../data/store.js';
import { can } from '../data/rbac.js';
import TcoBudgetMeter from './TcoBudgetMeter.jsx';
import TcoSvgCanvas from './TcoSvgCanvas.jsx';
import { TcoToolbar, TcoReadout } from './TcoPanels.jsx';
import { useSize, clamp } from './geom.js';
import { aggregateMonthly, mergeServerTrend, assetMonthly } from '../data/derive.js';
import { addDays, todayISO } from '../data/format.js';
import {
  downloadReportCsv,
  fetchTcoReportBundle,
  getCachedOrgBudget,
  isReportAbortError,
  monthsBetween,
  resolveTcoDateWindow,
} from '../data/reportsClient.js';

const LazyTcoBreakdownDrawer = lazy(() => import('./TcoBreakdownDrawer.jsx'));

const emptyBucket = (ym, isHepsi) => ({
  ym, yakit: 0, bakim: 0, litre: 0, n: 0, toplam: 0, kullanim: 0,
  birim: isHepsi ? null : 0, kmToplam: 0, kmKullanim: 0, kmBirim: 0, smhToplam: 0, smhKullanim: 0, smhBirim: 0,
});

/**
 * ENSTRÜMAN 01 — TCO & Birim Maliyet Spektrumu (ADD-17 + ADD-18 [OPUS-01] + ADD-19).
 * Soğuk açılışta 'KM' birimi korunur; ₺/KM ve ₺/Saat paydaları hiçbir modda ortak paydada toplanmaz.
 */
export default function TcoSpectrum({ assets, months }) {
  const { finance, role, go, toast } = useDash();
  const storeTrend = useStore((s) => s.aylikTrend);
  const storeToday = useStore((s) => s.today) || todayISO();
  const canFin = can(role, 'finans');
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const wrapRef = useRef(null);
  const reqSeqRef = useRef(0);
  const { w } = useSize(wrapRef);

  const [unit, setUnitState] = useState('KM');
  const [userToggled, setUserToggled] = useState(false);
  const [scope, setScope] = useState('FILO');
  const [hover, setHover] = useState(null);
  const [pin, setPin] = useState(Math.max(0, months.length - 1));
  const [period, setPeriod] = useState('12A');
  const [customRange, setCustomRange] = useState(() => ({ baslangic: addDays(storeToday, -90), bitis: storeToday }));
  const [arsivDahil, setArsivDahil] = useState(false);
  const [bundle, setBundle] = useState(() => {
    const b = getCachedOrgBudget();
    return b ? { tcoAnalizi: null, genelOzet: null, aylikTrend: null, aracMaliyet: [], butce: b } : null;
  });
  const [loading, setLoading] = useState(false);
  const [errBanner, setErrBanner] = useState(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const setUnit = (nextUnit) => { setUserToggled(true); setUnitState(nextUnit); };

  const scopedAssets = useMemo(
    () => (arsivDahil ? assets : assets.filter((a) => a.durum !== 'ARSIV')),
    [assets, arsivDahil]
  );

  useEffect(() => {
    if (!scopedAssets.length || userToggled) return;
    const kmCount = scopedAssets.filter((a) => a.sayac_turu === 'KM').length;
    const smhCount = scopedAssets.filter((a) => a.sayac_turu === 'SMH').length;
    if (kmCount > 0 && kmCount >= smhCount) setUnitState('KM');
    else if (smhCount > 0) setUnitState('SMH');
  }, [scopedAssets, userToggled]);

  useEffect(
    () => subscribeDataChanged([DATA_SCOPES.ALL, DATA_SCOPES.BUDGET, DATA_SCOPES.MOVEMENT, DATA_SCOPES.VEHICLE, DATA_SCOPES.WORK_ORDER], () => setRefreshTick((n) => n + 1)),
    []
  );

  const dateWindow = useMemo(
    () => resolveTcoDateWindow(period, storeToday, customRange),
    [period, storeToday, customRange]
  );

  useEffect(() => {
    if (!canFin) return undefined;
    const seq = ++reqSeqRef.current;
    const ctrl = new AbortController();
    setLoading(true);
    setErrBanner(null);
    fetchTcoReportBundle({ baslangic: dateWindow.baslangic, bitis: dateWindow.bitis, arsivDahil }, ctrl.signal)
      .then((res) => {
        if (seq === reqSeqRef.current) { setBundle(res); setLoading(false); }
      })
      .catch((err) => {
        if (isReportAbortError(err) || seq !== reqSeqRef.current) return;
        setLoading(false);
        setErrBanner({ status: err?.status || err?.response?.status || 500, code: err?.code || 'REPORT_ERROR', message: err?.message || 'Rapor verisi alınamadı.' });
      });
    return () => ctrl.abort();
  }, [canFin, dateWindow.baslangic, dateWindow.bitis, arsivDahil, refreshTick]);

  const activeMonths = useMemo(
    () => monthsBetween(dateWindow.baslangic, dateWindow.bitis, months),
    [dateWindow.baslangic, dateWindow.bitis, months]
  );

  const single = scope === 'FILO' ? null : scopedAssets.find((a) => a.id === scope) || null;
  const meter = single ? single.sayac_turu : unit;
  const isHepsi = !single && meter === 'HEPSI';
  const pool = useMemo(
    () => (isHepsi ? scopedAssets : scopedAssets.filter((a) => a.sayac_turu === meter)),
    [scopedAssets, isHepsi, meter]
  );

  const fleet = useMemo(() => {
    const base12 = aggregateMonthly(pool, months);
    const byYm = new Map(base12.map((x) => [x.ym, x]));
    const aligned = activeMonths.map((ym) => byYm.get(ym) || emptyBucket(ym, isHepsi));
    const srvTrend = Array.isArray(bundle?.aylikTrend)
      ? bundle.aylikTrend
      : (period === '12A' && !arsivDahil && Array.isArray(storeTrend) ? storeTrend : []);
    const srvMode = isHepsi ? 'ALL' : meter;
    return finance && role.rol !== 'DRIVER' && srvTrend.length > 0
      ? mergeServerTrend(aligned, srvTrend, srvMode)
      : aligned;
  }, [pool, months, activeMonths, bundle?.aylikTrend, period, arsivDahil, storeTrend, finance, role.rol, isHepsi, meter]);

  const series = useMemo(() => {
    if (!single) return fleet;
    const byYm = new Map(assetMonthly(single).map((x) => [x.ym, x]));
    return activeMonths.map((ym) => byYm.get(ym) || emptyBucket(ym, false));
  }, [single, fleet, activeMonths]);

  useEffect(() => {
    setPin((p) => clamp(p, 0, Math.max(0, series.length - 1)));
  }, [series.length]);

  const fleetAvg = useMemo(
    () => fleet.map((m) => { const k = Math.max(1, m.n); return { ...m, yakit: m.yakit / k, bakim: m.bakim / k, toplam: m.toplam / k, kullanim: m.kullanim / k }; }),
    [fleet]
  );
  const stats = useMemo(() => {
    const len = Math.max(1, series.length);
    const t = series.map((s) => Number(s.toplam) || 0);
    const mean = t.reduce((a, b) => a + b, 0) / len;
    const sd = Math.sqrt(t.reduce((a, b) => a + (b - mean) ** 2, 0) / len);
    return { mean, sd, anom: t.map((v) => mean > 0 && sd > 0 && v > mean + 1.25 * sd) };
  }, [series]);

  const handleExportCsv = async () => {
    if (csvBusy || !canFin) return;
    setCsvBusy(true);
    setErrBanner(null);
    try {
      const r = await downloadReportCsv('filo-maliyet', { baslangic: dateWindow.baslangic, bitis: dateWindow.bitis, arsiv_dahil: arsivDahil });
      toast(r);
    } catch (err) {
      const e = { status: err?.status || 500, code: err?.code || 'EXPORT_ERROR', message: err?.message || 'CSV indirilemedi.' };
      setErrBanner(e);
      toast(e);
    } finally {
      setCsvBusy(false);
    }
  };

  const n = Math.max(1, series.length);
  const active = clamp(hover ?? pin, 0, n - 1);
  const cur = series[active] || emptyBucket(storeToday.slice(0, 7), isHepsi);
  const prev = active > 0 ? series[active - 1] : null;
  const fa = fleetAvg[active] || cur;
  const share = cur.toplam > 0 ? cur.yakit / cur.toplam : 0;

  return (
    <div className="dx-ins" data-unit={meter}>
      {canFin && <TcoBudgetMeter butceSummary={bundle?.butce} onOpenSettings={() => go('ayarlar')} />}
      {errBanner && (
        <div className="dx-panel fig" role="alert" style={{ marginBottom: 12 }}>
          <div className="dx-pb"><p className="dx-verdict is-err"><b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}</p></div>
        </div>
      )}
      <TcoToolbar
        single={single} pool={pool} assets={scopedAssets} setScope={setScope} meter={meter} setUnit={setUnit}
        finance={finance} canFin={canFin} period={period} setPeriod={setPeriod} customRange={customRange}
        setCustomRange={setCustomRange} arsivDahil={arsivDahil} setArsivDahil={setArsivDahil}
        onOpenBreakdown={() => setDrawerOpen(true)} onExportCsv={handleExportCsv} csvBusy={csvBusy} loading={loading}
      />
      <div className="dx-ins__grid">
        <div className="dx-plot" ref={wrapRef}>
          {w > 0 && (
            <TcoSvgCanvas
              uid={uid} w={w} single={single} meter={meter} isHepsi={isHepsi} finance={finance}
              series={series} fleet={fleet} fleetAvg={fleetAvg} stats={stats}
              hover={hover} setHover={setHover} active={active} setPin={setPin}
            />
          )}
        </div>
        <TcoReadout
          hover={hover} cur={cur} prev={prev} finance={finance} stats={stats} active={active}
          share={share} single={single} meter={meter} isHepsi={isHepsi} fleet={fleet} fa={fa} pool={pool}
          srvOzet={bundle?.tcoAnalizi?.ozet || bundle?.genelOzet || null}
        />
      </div>
      {drawerOpen && canFin && (
        <Suspense fallback={null}>
          <LazyTcoBreakdownDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            tcoAnalizi={bundle?.tcoAnalizi}
            aracMaliyet={bundle?.aracMaliyet}
            dateWindow={dateWindow}
            arsivDahil={arsivDahil}
            csvBusy={csvBusy}
            onExportCsv={handleExportCsv}
          />
        </Suspense>
      )}
    </div>
  );
}
