import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { Seg, Tag, Money } from '../shell/ui.jsx';
import { nf } from '../data/format.js';

const POOL_FILTERS = [
  ['ALL', 'TÜM FİLO'],
  ['KM', 'KM HAVUZU (₺/KM)'],
  ['SMH', 'SMH HAVUZU (₺/SAAT)'],
];

/**
 * ADD-18 (OPUS-01): Dönem & Arşiv Filtreli Araç TCO Kırılım Çekmecesi (React.lazy).
 * KM (₺/KM) ve SMH (₺/Saat) birim maliyetleri kesinlikle ayrı havuzlarda listelenir.
 */
export default function TcoBreakdownDrawer({
  open,
  onClose,
  tcoAnalizi,
  aracMaliyet,
  dateWindow,
  arsivDahil,
  csvBusy,
  onExportCsv,
}) {
  const [poolTab, setPoolTab] = useState('ALL');
  const panelRef = useRef(null);

  useOverlayStack(open, onClose, { lockScroll: true });

  useEffect(() => {
    if (!open) return undefined;
    const id = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(id);
  }, [open]);

  const rows = useMemo(() => {
    const src = Array.isArray(aracMaliyet) && aracMaliyet.length > 0
      ? aracMaliyet
      : (Array.isArray(tcoAnalizi?.araclar) ? tcoAnalizi.araclar : []);
    const normalized = src.map((r) => {
      const sayac_tipi = r.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
      const yakit = Number(r.toplam_yakit ?? r.yakit_maliyet ?? 0) || 0;
      const bakim = Number(r.toplam_bakim ?? r.bakim_maliyet ?? 0) || 0;
      const parca = Number(r.parca_maliyet ?? 0) || 0;
      const toplam = Number(r.toplam_maliyet ?? yakit + bakim + parca) || 0;
      const mesafe = Number(r.donem_mesafe ?? 0) || 0;
      const birim = r.birim_maliyet !== null && r.birim_maliyet !== undefined && Number.isFinite(Number(r.birim_maliyet))
        ? Number(r.birim_maliyet)
        : null;
      const butcePayi = Number(r.butce_orani_yuzde ?? r.butce_payi_yuzde ?? 0) || 0;
      return {
        arac_id: r.arac_id,
        plaka: r.plaka,
        kategori: r.kategori || (sayac_tipi === 'SMH' ? 'İş Makinesi' : 'Araç'),
        marka_model: r.marka_model || [r.marka, r.model].filter(Boolean).join(' '),
        sayac_tipi,
        birim_etiket: sayac_tipi === 'SMH' ? '₺/Saat' : '₺/KM',
        arsivlendi_mi: Boolean(r.arsivlendi_mi),
        yakit,
        bakim: bakim + parca,
        toplam,
        mesafe,
        birim,
        butcePayi,
      };
    });
    const filtered = poolTab === 'ALL' ? normalized : normalized.filter((x) => x.sayac_tipi === poolTab);
    return filtered.sort((a, b) => (b.birim ?? -1) - (a.birim ?? -1) || b.toplam - a.toplam);
  }, [aracMaliyet, tcoAnalizi, poolTab]);

  if (!open || typeof document === 'undefined') return null;

  const ozet = tcoAnalizi?.ozet || {};
  const kmPool = ozet.km_havuzu || {};
  const smhPool = ozet.smh_havuzu || {};
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 60 }} data-testid="drawer-tco-breakdown">
      <div className="dx-drawer__scrim" onClick={onClose} aria-hidden="true" />
      <aside
        className="dx-drawer__panel"
        role="dialog"
        aria-modal="true"
        aria-label="Araç bazlı TCO kırılım tablosu"
        tabIndex={-1}
        ref={panelRef}
      >
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">GET /api/raporlar/arac-maliyet · SQL NUMERIC AYRI HAVUZ</span>
            <button type="button" className="dx-iconbtn" onClick={onClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>ARAÇ TCO & BİRİM MALİYET TABLOSU</h2>
            <Tag tone={arsivDahil ? 'sig' : 'mute'}>{arsivDahil ? 'ARŞİV DAHİL' : 'AKTİF FİLO'}</Tag>
          </div>
          <p className="dx-dos__sub">
            Dönem: {dateWindow?.baslangic || '—'} → {dateWindow?.bitis || '—'} · ₺/KM ve ₺/Saat paydaları ayrı hesaplanır
          </p>
        </header>

        <div className="dx-dos__body dx-stack">
          <dl className="dx-facts dx-facts--3">
            <div>
              <dt>Dönem Filo TCO</dt>
              <dd><Money v={Number(ozet.toplam_filo_maliyet || 0)} /></dd>
            </div>
            <div data-testid="breakdown-km-pool">
              <dt>KM Havuzu · ₺/KM</dt>
              <dd>
                {kmPool.birim_maliyet != null ? `${nf(Number(kmPool.birim_maliyet), 2)} ₺/KM` : '—'}
                <small> · {nf(Number(kmPool.toplam_mesafe || 0))} KM</small>
              </dd>
            </div>
            <div data-testid="breakdown-smh-pool">
              <dt>SMH Havuzu · ₺/Saat</dt>
              <dd>
                {smhPool.birim_maliyet != null ? `${nf(Number(smhPool.birim_maliyet), 2)} ₺/Saat` : '—'}
                <small> · {nf(Number(smhPool.toplam_saat || 0), 1)} Saat</small>
              </dd>
            </div>
          </dl>

          <div className="dx-tools">
            <Seg label="Havuz filtresi" value={poolTab} onChange={setPoolTab} options={POOL_FILTERS} />
            <button
              type="button"
              className="dx-btn dx-btn--xs dx-btn--solid"
              disabled={csvBusy}
              onClick={onExportCsv}
              data-testid="btn-drawer-export-csv-tco"
            >
              {csvBusy ? 'İNDİRİLİYOR…' : 'FİLO MALİYET CSV ↓'}
            </button>
          </div>

          <div className="dx-tscroll">
            <table className="dx-table" data-testid="table-tco-breakdown">
              <thead>
                <tr>
                  <th>PLAKA · MODEL</th>
                  <th>HAVUZ</th>
                  <th>YAKIT</th>
                  <th>BAKIM</th>
                  <th>TOPLAM TCO</th>
                  <th>KULLANIM</th>
                  <th>BİRİM MALİYET</th>
                  <th>BÜTÇE %</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.arac_id}>
                    <td>
                      <b>{r.plaka}</b>
                      {r.arsivlendi_mi && <> <Tag tone="line">ARŞİV</Tag></>}
                      <br />
                      <small className="dx-dim">{r.kategori} · {r.marka_model}</small>
                    </td>
                    <td><span className={`dx-unit dx-unit--${r.sayac_tipi.toLowerCase()}`}>{r.sayac_tipi}</span></td>
                    <td><Money v={r.yakit} compact /></td>
                    <td><Money v={r.bakim} compact /></td>
                    <td><b><Money v={r.toplam} compact /></b></td>
                    <td>{r.mesafe > 0 ? `${nf(r.mesafe, r.sayac_tipi === 'SMH' ? 1 : 0)} ${r.sayac_tipi}` : '—'}</td>
                    <td>
                      {r.birim != null ? <b>{nf(r.birim, 2)} {r.birim_etiket}</b> : <span className="dx-dim">Yetersiz veri</span>}
                    </td>
                    <td>%{nf(r.butcePayi, 1)}</td>
                  </tr>
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={8} className="dx-empty">Seçili dönemde varlık maliyeti bulunamadı.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </aside>
    </div>,
    host
  );
}
