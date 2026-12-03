import { Money, Seg, Delta, Locked } from '../shell/ui.jsx';
import { assetLabel } from '../data/derive.js';
import { monthLabel, monthLong, nf, pctDelta } from '../data/format.js';
import { TCO_PERIOD_OPTIONS } from '../data/reportsClient.js';

/** TCO spektrumu kontrol şeridi: kapsam, birim, dönem (30G..12A/ÖZEL), arşiv dahil, tablo & CSV aksiyonları. */
export function TcoToolbar({
  single, pool, assets, setScope, meter, setUnit, finance, canFin,
  period, setPeriod, customRange, setCustomRange, arsivDahil, setArsivDahil,
  onOpenBreakdown, onExportCsv, csvBusy, loading,
}) {
  const unitLegend = meter === 'HEPSI' ? '₺/KM (eğri)' : meter === 'SMH' ? '₺/Saat' : '₺/KM';
  return (
    <>
      <div className="dx-tools">
        <Seg
          label="Kapsam"
          value={single ? 'TEKIL' : 'FILO'}
          onChange={(v) => {
            if (v === 'FILO' || !assets.length) setScope('FILO');
            else setScope((pool[0] || assets[0]).id);
          }}
          options={[
            ['FILO', 'TÜM FİLO'],
            ['TEKIL', 'TEKİL ARAÇ', !assets.length],
          ]}
        />
        {single && (
          <label className="dx-select">
            <span className="dx-sr">Tekil varlık</span>
            <select value={single.id} onChange={(e) => setScope(e.target.value)}>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.kod} · {assetLabel(a)} · {a.sayac_turu}
                </option>
              ))}
            </select>
          </label>
        )}
        <Seg
          label="Birim maliyet"
          value={meter}
          onChange={setUnit}
          options={[
            ['HEPSI', 'HEPSİ · FİLO', !!single],
            ['KM', '₺/KM · ARAÇ', !!single],
            ['SMH', '₺/Saat · İŞ MAK.', !!single],
          ]}
        />
        <ul className="dx-legend" aria-label="Lejant">
          <li><i className="lg-fuel" />Yakıt</li>
          <li><i className="lg-maint" />Bakım / Onarım</li>
          <li><i className="lg-line" />{unitLegend}</li>
          {single && <li><i className="lg-ghost" />Filo ort. / varlık</li>}
          <li><i className="lg-anom" />Anomali</li>
        </ul>
      </div>

      {canFin && (
        <div className="dx-tools">
          <div className="dx-seg" role="group" aria-label="TCO dönemi">
            {TCO_PERIOD_OPTIONS.map(([code, label]) => (
              <button
                key={code}
                type="button"
                data-testid={`tco-period-${code}`}
                className={period === code ? 'is-on' : ''}
                aria-pressed={period === code}
                onClick={() => setPeriod(code)}
              >
                {label}
              </button>
            ))}
          </div>
          {period === 'OZEL' && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input
                type="date"
                aria-label="Başlangıç tarihi"
                data-testid="input-tco-start"
                value={customRange.baslangic}
                onChange={(e) => setCustomRange((r) => ({ ...r, baslangic: e.target.value }))}
                style={{ height: 28, padding: '0 8px', background: 'var(--well)', border: '1px solid var(--well-border)', color: 'var(--ink)', fontSize: 11 }}
              />
              <span className="dx-dim">→</span>
              <input
                type="date"
                aria-label="Bitiş tarihi"
                data-testid="input-tco-end"
                value={customRange.bitis}
                onChange={(e) => setCustomRange((r) => ({ ...r, bitis: e.target.value }))}
                style={{ height: 28, padding: '0 8px', background: 'var(--well)', border: '1px solid var(--well-border)', color: 'var(--ink)', fontSize: 11 }}
              />
            </div>
          )}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, cursor: 'pointer' }}>
            <button
              type="button"
              role="switch"
              aria-checked={arsivDahil}
              aria-label="Arşiv Dahil"
              data-testid="toggle-tco-include-archived"
              className={`dx-switch ${arsivDahil ? 'is-on' : ''}`}
              onClick={() => setArsivDahil((v) => !v)}
            >
              <i aria-hidden="true" />
            </button>
            <span>Arşiv Dahil</span>
          </label>
          <div style={{ marginLeft: 'auto', display: 'inline-flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {loading && <span className="dx-code">YENİLENİYOR…</span>}
            <button type="button" data-testid="btn-open-tco-breakdown" className="dx-btn dx-btn--xs dx-btn--line" onClick={onOpenBreakdown}>
              ARAÇ TCO TABLOSU
            </button>
            <button type="button" data-testid="btn-export-csv-tco" className="dx-btn dx-btn--xs dx-btn--solid" disabled={csvBusy} onClick={onExportCsv}>
              {csvBusy ? 'İNDİRİLİYOR…' : 'FİLO MALİYET CSV'}
            </button>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" data-testid="btn-open-efatura-erp" onClick={() => window.dispatchEvent(new CustomEvent('truss:open-efatura-erp', { detail: { tab: 'audit' } }))}>
              e-FATURA &amp; ERP
            </button>
          </div>
        </div>
      )}

      {!finance && (
        <p className="dx-lockline">
          <b>Finansal maliyet görünümü kilitli</b> — enstrüman normalize tüketim oranı moduna geçti (aylık {meter === 'HEPSI' ? 'yakıt' : meter} hacmi / zirve ay = %100).
        </p>
      )}
    </>
  );
}

/** Osiloskop okuması: HEPSİ modunda KM ve SMH birim maliyetlerini paydaları karıştırmadan ayrı gösterir. */
export function TcoReadout({ hover, cur, prev, finance, stats, active, share, single, meter, isHepsi, fleet, fa, pool, srvOzet }) {
  const unitLabel = meter === 'SMH' ? '₺/Saat' : '₺/KM';
  return (
    <aside className="dx-osc" aria-live="polite">
      <header className="dx-osc__h">
        <span>{hover != null ? 'TARAMA' : 'KİLİTLİ OKUMA'}</span>
        <b>{monthLong(cur.ym)}</b>
      </header>
      <dl className="dx-osc__rows">
        <div>
          <dt>Yakıt</dt>
          <dd><Money v={cur.yakit} /></dd>
          <dd>{finance ? <Delta v={pctDelta(cur.yakit, prev?.yakit)} /> : <span className="dx-delta">•••</span>}</dd>
        </div>
        <div>
          <dt>Bakım / Onarım</dt>
          <dd><Money v={cur.bakim} /></dd>
          <dd>{finance ? <Delta v={pctDelta(cur.bakim, prev?.bakim)} /> : <span className="dx-delta">•••</span>}</dd>
        </div>
        <div className={`is-strong ${finance && stats.anom[active] ? 'is-anom' : ''}`}>
          <dt>Toplam TCO</dt>
          <dd><Money v={cur.toplam} /></dd>
          <dd>{finance ? <Delta v={pctDelta(cur.toplam, prev?.toplam)} warnAt={12} /> : <span className="dx-delta">•••</span>}</dd>
        </div>
        {isHepsi ? (
          <>
            <div>
              <dt>₺/KM · Araç</dt>
              <dd>{finance ? nf(cur.kmBirim, 2) : <Locked />}</dd>
              <dd>{nf(cur.kmKullanim)} KM</dd>
            </div>
            <div>
              <dt>₺/Saat · İş Mak.</dt>
              <dd>{finance ? nf(cur.smhBirim, 2) : <Locked />}</dd>
              <dd>{nf(cur.smhKullanim)} SMH</dd>
            </div>
          </>
        ) : (
          <>
            <div>
              <dt>{unitLabel}</dt>
              <dd>{finance ? nf(cur.birim, 2) : <Locked />}</dd>
              <dd>{finance ? <Delta v={pctDelta(cur.birim, prev?.birim)} /> : <span className="dx-delta">•••</span>}</dd>
            </div>
            <div>
              <dt>Kullanım</dt>
              <dd>{nf(cur.kullanim)} {meter}</dd>
              <dd><Delta v={pctDelta(cur.kullanim, prev?.kullanim)} /></dd>
            </div>
          </>
        )}
        <div>
          <dt>Yakıt hacmi</dt>
          <dd>{nf(cur.litre)} L</dd>
          <dd />
        </div>
      </dl>
      <div className="dx-split" aria-label="Kırılım">
        {finance ? (
          <>
            <i style={{ width: `${(share * 100).toFixed(1)}%` }} />
            <span>YAKIT %{nf(share * 100, 0)} · BAKIM %{nf((1 - share) * 100, 0)}</span>
          </>
        ) : (
          <span>KIRILIM · YETKİ KİLİTLİ</span>
        )}
      </div>
      <div className="dx-osc__cmp">
        {single ? (
          <>
            <p className="dx-osc__k">TEKİL ↔ FİLO · {monthLabel(cur.ym)}</p>
            <p><b>{single.kod}</b> {unitLabel} {finance ? nf(cur.birim, 2) : '•••'} <i>vs</i> filo {finance ? nf(fleet[active]?.birim, 2) : '•••'}</p>
            <p className="dx-osc__big">
              {finance ? <Delta v={pctDelta(cur.birim, fleet[active]?.birim)} warnAt={10} /> : <Locked />}
              <small>TCO / varlık: {finance ? <Money v={fa?.toplam || 0} compact /> : '•••'} filo ortalaması</small>
            </p>
          </>
        ) : (
          <>
            <p className="dx-osc__k">KAPSAM{srvOzet ? ' · DOĞRULANMIŞ HAVUZ HESABI' : ''}</p>
            <p><b>{pool.length}</b> varlık · {isHepsi ? 'KM + SMH ayrı havuz' : `sayaç ${meter}`} · aktif {fleet[active]?.n ?? 0}</p>
            {finance && srvOzet && (
              <p className="dx-osc__note" data-testid="tco-server-pool-summary">
                Dönem TCO <Money v={Number(srvOzet.toplam_filo_maliyet ?? srvOzet.toplam_gider ?? 0)} compact />
                {' · '}KM {srvOzet.km_havuzu?.birim_maliyet != null ? `${nf(Number(srvOzet.km_havuzu.birim_maliyet), 2)} ₺/KM` : '—'}
                {' · '}SMH {srvOzet.smh_havuzu?.birim_maliyet != null ? `${nf(Number(srvOzet.smh_havuzu.birim_maliyet), 2)} ₺/Saat` : '—'}
              </p>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
