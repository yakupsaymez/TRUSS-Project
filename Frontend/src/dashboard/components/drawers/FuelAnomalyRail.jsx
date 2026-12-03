import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Seg, Tag } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { can } from '../../data/rbac.js';
import { consUnit, sapmaLabel } from '../../data/derive.js';
import { fmtShort, isoDateTR, nf } from '../../data/format.js';

const LazyAnomalyReviewDrawer = lazy(() => import('./AnomalyReviewDrawer.jsx'));

const STATUS_TABS = [
  ['acik', 'AÇIK'],
  ['incelendi', 'İNCELENDİ'],
  ['yoksayildi', 'YOKSAYILDI'],
  ['tumu', 'TÜMÜ'],
];
const TONE_BY_STATUS = { acik: 'sig', incelendi: 'ok', yoksayildi: 'mute' };
const LABEL_BY_STATUS = { acik: 'AÇIK', incelendi: 'İNCELENDİ', yoksayildi: 'YOKSAYILDI' };

function mapAnomalyItems(S, fills, mode, assetByNumId) {
  if (S.live && Array.isArray(S.anomaliler) && S.anomaliler.length > 0) {
    return S.anomaliler
      .filter((r) => (mode === 'ALL' || (r.sayac_tipi === 'SMH' ? 'SMH' : 'KM') === mode) && (!assetByNumId.size || assetByNumId.has(Number(r.arac_id))))
      .map((r) => {
        const asset = assetByNumId.get(Number(r.arac_id));
        const durum = String(r.durum || 'acik').toLowerCase();
        return {
          key: `AN-${r.anomali_id}`, anomali_id: Number(r.anomali_id), yakit_id: Number(r.yakit_id), arac_id: Number(r.arac_id),
          assetId: asset?.id || `ARAC-${r.arac_id}`, fillId: `YK-${r.yakit_id}`, plaka: r.plaka || asset?.kod || `#${r.arac_id}`,
          sayac_tipi: r.sayac_tipi === 'SMH' ? 'SMH' : 'KM', yakit_tarih: isoDateTR(r.yakit_tarih),
          tip: r.tip, seviye: r.seviye,
          olculen_deger: r.olculen_deger != null ? Number(r.olculen_deger) : null,
          beklenen_esik: r.beklenen_esik != null ? Number(r.beklenen_esik) : null,
          sapma_yuzdesi: r.sapma_yuzdesi != null ? Number(r.sapma_yuzdesi) : null,
          aciklama: r.aciklama || '', durum, inceleme_notu: r.inceleme_notu || '',
          unitLabel: asset ? consUnit(asset) : (r.sayac_tipi === 'SMH' ? 'L/SMH' : 'L/100km'),
        };
      });
  }
  return fills
    .filter((f) => f.anomali_durum || f.aktif_anomali)
    .map((f) => {
      const durum = f.anomali_durum || (f.aktif_anomali ? 'acik' : 'incelendi');
      return {
        key: f.anomali_id ? `AN-${f.anomali_id}` : f.id, anomali_id: f.anomali_id || null, yakit_id: f.yakit_id || null, arac_id: f.asset.arac_id || null,
        assetId: f.asset.id, fillId: f.id, plaka: f.asset.kod, sayac_tipi: f.asset.sayac_turu, yakit_tarih: f.tarih,
        tip: f.anomali_tipi || 'yuksek_tuketim', seviye: f.anomali_seviye || 'uyari',
        olculen_deger: f.olculen_deger ?? f.tuketim, beklenen_esik: f.beklenen_esik, sapma_yuzdesi: f.sapma_yuzdesi,
        aciklama: f.anomali_aciklama || '', durum, inceleme_notu: f.inceleme_notu || '',
        unitLabel: f.tuketim != null ? consUnit(f.asset) : 'L',
      };
    });
}

export default function FuelAnomalyRail({ assets, fills, mode, hot, setHot }) {
  const { role, openVehicle, toast } = useDash();
  const S = useStore((s) => s);
  const canReview = can(role, 'finans');
  const [durumFilter, setDurumFilter] = useState('acik');
  const [visibleLimit, setVisibleLimit] = useState(16);
  const [scanBanner, setScanBanner] = useState(null);
  const [scanBusy, setScanBusy] = useState(false);
  const scanBusyRef = useRef(false);
  const [reviewTarget, setReviewTarget] = useState(null);

  const assetByNumId = useMemo(() => new Map(assets.filter((a) => a.arac_id).map((a) => [Number(a.arac_id), a])), [assets]);
  const items = useMemo(() => mapAnomalyItems(S, fills, mode, assetByNumId), [S, fills, mode, assetByNumId]);
  const openCount = useMemo(() => items.filter((x) => x.durum === 'acik').length, [items]);
  const visibleItems = useMemo(() => (durumFilter === 'tumu' ? items : items.filter((x) => x.durum === durumFilter)), [items, durumFilter]);

  const onScan90d = async () => {
    if (scanBusyRef.current) return;
    scanBusyRef.current = true; setScanBusy(true); setScanBanner(null);
    try {
      const { scanFuelAnomaliesLive } = await import('./fuelClient.js');
      const r = await scanFuelAnomaliesLive();
      setScanBanner(r);
      toast(r);
    } finally { scanBusyRef.current = false; setScanBusy(false); }
  };

  return (
    <aside className="dx-susp" data-testid="fuel-anomaly-rail">
      <header className="dx-susp__h">
        <div className="dx-dos__top">
          <span>AÇIK ANOMALİLER</span>
          {canReview && (
            <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" disabled={scanBusy} onClick={onScan90d} data-testid="btn-scan-anomalies-90d">
              {scanBusy ? 'TARANIYOR…' : '90G TARA'}
            </button>
          )}
        </div>
        <b className={openCount ? 'is-sig' : ''}>{String(openCount).padStart(2, '0')}</b>
        <small>Açık kayıtlar · Gösterilen {Math.min(visibleLimit, visibleItems.length)} / Toplam {visibleItems.length}</small>
      </header>
      <div data-testid="seg-anomaly-filter">
        <Seg label="Anomali durum filtresi" value={durumFilter} onChange={(v) => { setDurumFilter(v); setVisibleLimit(16); }} options={STATUS_TABS} />
      </div>
      {scanBanner && (
        <div className="dx-panel fig" role="status" data-testid="anomaly-scan-banner">
          <div className="dx-pb"><p className={`dx-verdict ${scanBanner.ok ? 'is-ok' : 'is-err'}`}><b>{scanBanner.status} · {scanBanner.code}</b> {scanBanner.message}</p></div>
        </div>
      )}
      <ul className="dx-vault" data-testid="anomaly-rail-list">
        {visibleItems.slice(0, visibleLimit).map((it) => {
          const isOpen = it.durum === 'acik';
          return (
            <li
              key={it.key}
              className={isOpen && hot === it.fillId ? 'is-on' : ''}
              onMouseEnter={() => setHot(it.fillId)}
              onMouseLeave={() => setHot(null)}
              data-testid="anomaly-rail-item"
              data-anomaly-status={it.durum}
            >
              <span className="dx-vault__t">
                <button type="button" className="dx-linkbtn" onClick={() => openVehicle(it.assetId, { tab: 'yakit', fill: it.fillId })}>
                  <b>{it.plaka}</b>
                  <small>{fmtShort(it.yakit_tarih)}</small>
                </button>
                <small>
                  <Tag tone={TONE_BY_STATUS[it.durum] || 'mute'}>{LABEL_BY_STATUS[it.durum] || it.durum}</Tag>{' '}
                  {it.olculen_deger != null ? `${nf(it.olculen_deger, 1)} ${it.unitLabel}` : ''}{' '}
                  {it.sapma_yuzdesi != null ? `(${sapmaLabel(it.sapma_yuzdesi)})` : ''}
                </small>
                {it.inceleme_notu && <small data-testid="anomaly-item-note">Not: {it.inceleme_notu}</small>}
              </span>
              {canReview && it.anomali_id && (
                <span className="dx-vault__d">
                  <button type="button" className={`dx-btn dx-btn--xs ${isOpen ? 'dx-btn--sig' : 'dx-btn--ghost'}`} onClick={() => setReviewTarget(it)} data-testid="btn-review-anomaly">
                    İNCELE / KARAR
                  </button>
                </span>
              )}
            </li>
          );
        })}
        {!visibleItems.length && <li className="dx-empty">Seçili filtrede yakıt anomalisi yok.</li>}
      </ul>
      {visibleItems.length > visibleLimit && (
        <div className="dx-more">
          <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setVisibleLimit((n) => n + 32)} data-testid="btn-load-more-anomalies">
            DAHA FAZLA YÜKLE ({Math.min(visibleLimit, visibleItems.length)} / {visibleItems.length})
          </button>
        </div>
      )}
      {reviewTarget && (
        <Suspense fallback={null}>
          <LazyAnomalyReviewDrawer key={reviewTarget.anomali_id} anomaly={reviewTarget} open={Boolean(reviewTarget)} onClose={() => setReviewTarget(null)} />
        </Suspense>
      )}
    </aside>
  );
}
