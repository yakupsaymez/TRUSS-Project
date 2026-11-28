import { memo, useMemo, useRef, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Money, Seg } from '../shell/ui.jsx';
import { useSize, lin, px, clamp, localPoint } from './geom.js';
import { fillsFlat, consUnit, sapmaLabel, assetLabel } from '../data/derive.js';
import { addDays, dayDiff, fmtDate, fmtShort, nf, parseDay } from '../data/format.js';

const PCT_MIN = -60;
const PCT_MAX = 80;
const HIT = 14;

/** Nokta katmanı: yalnız durum === 'acik' (aktif_anomali === true) olan dolumlar kırmızı darbe halkası alır. */
const Points = memo(function Points({ pts, sel }) {
  return (
    <g className={`c-pts ${sel ? 'has-sel' : ''}`}>
      {pts.map((p) => {
        const cls = `c-pt ${p.aktif_anomali ? 'is-hi' : ''} ${sel === p.asset.id ? 'is-sel' : ''}`;
        return p.asset.sayac_turu === 'KM'
          ? <circle key={p.id} cx={p.px} cy={p.py} r={p.aktif_anomali ? 3.4 : 2.4} className={cls} />
          : <rect key={p.id} x={p.px - 2.4} y={p.py - 2.4} width="4.8" height="4.8" className={cls} />;
      })}
      {pts
        .filter((p) => p.aktif_anomali)
        .map((p) => (
          <circle key={`p${p.id}`} cx={p.px} cy={p.py} r="7" className="c-pulse" />
        ))}
    </g>
  );
});

/**
 * ENSTRÜMAN 02 — Yakıt Anomali & Sapma Koridoru (BUG-19).
 * Yapay ±%9 sigma tamamen kaldırılmıştır; doğrudan sunucu beklenen_esik ve sapma_yuzdesi değerleri kullanılır.
 * Aktif kırmızı alarm ve sayaç yalnız durum === 'acik' olan anomalileri içerir.
 */
export default function FuelCorridor({ assets, today }) {
  const { openVehicle } = useDash();
  const wrapRef = useRef(null);
  const { w } = useSize(wrapRef);
  const [mode, setMode] = useState('ALL');
  const [cross, setCross] = useState(null);
  const [hot, setHot] = useState(null);

  const all = useMemo(() => fillsFlat(assets), [assets]);
  const fills = useMemo(() => (mode === 'ALL' ? all : all.filter((f) => f.asset.sayac_turu === mode)), [all, mode]);
  const plottable = useMemo(
    () => fills.filter((f) => f.sapma_yuzdesi != null && Number.isFinite(Number(f.sapma_yuzdesi))),
    [fills]
  );
  const unmappedCount = fills.length - plottable.length;
  const openAnomalies = useMemo(
    () => fills
      .filter((f) => f.aktif_anomali === true)
      .sort((a, b) => Number(b.sapma_yuzdesi ?? 0) - Number(a.sapma_yuzdesi ?? 0)),
    [fills]
  );
  const hi = openAnomalies.length;

  const mobile = w < 560;
  const H = mobile ? 260 : 300;
  const m = { l: mobile ? 44 : 58, r: 14, t: 18, b: 36 };
  const pw = Math.max(10, w - m.l - m.r);
  const ph = H - m.t - m.b;
  const d0 = addDays(today, -90);
  const x = lin(parseDay(d0), parseDay(today), m.l, m.l + pw);
  const y = lin(PCT_MIN, PCT_MAX, m.t + ph, m.t);

  const pts = useMemo(
    () => plottable.map((f) => ({
      ...f,
      px: +x(parseDay(f.tarih)).toFixed(1),
      py: +y(clamp(Number(f.sapma_yuzdesi), PCT_MIN + 2, PCT_MAX - 2)).toFixed(1),
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plottable, w, H]
  );
  const hotPt = hot ? pts.find((p) => p.id === hot) : null;
  const sel = hotPt?.asset.id ?? null;
  const traj = sel ? pts.filter((p) => p.asset.id === sel).sort((a, b) => a.tarih.localeCompare(b.tarih, 'tr-TR')) : [];

  const onMove = (e) => {
    const p = localPoint(e, e.currentTarget);
    if (p.x < m.l || p.x > m.l + pw || p.y < m.t || p.y > m.t + ph) {
      setCross(null);
      setHot(null);
      return;
    }
    let best = null;
    let bd = HIT * HIT;
    for (const q of pts) {
      const dx = q.px - p.x;
      const dy = q.py - p.y;
      const d = dx * dx + dy * dy;
      if (d < bd) {
        bd = d;
        best = q;
      }
    }
    setCross({ x: p.x, y: p.y });
    setHot(best ? best.id : null);
  };
  const open = (f) => openVehicle(f.asset.id, { tab: 'yakit', fill: f.id });

  const ticks = [];
  for (let k = 0; k <= 90; k += 5) ticks.push(k);
  const crossDate = cross ? addDays(d0, Math.round(dayDiff(d0, today) * ((cross.x - m.l) / pw))) : null;
  const crossPct = cross ? y.inv(cross.y) : 0;
  const tipLeft = hotPt ? clamp(hotPt.px + 14, 4, Math.max(4, w - 240)) : 0;
  const tipTop = hotPt ? clamp(hotPt.py - 20, 4, H - 136) : 0;

  return (
    <div className="dx-ins">
      <div className="dx-tools">
        <Seg
          label="Tüketim birimi"
          value={mode}
          onChange={setMode}
          options={[
            ['ALL', 'TÜMÜ · % SAPMA'],
            ['KM', 'ARAÇ · L/100km'],
            ['SMH', 'İŞ MAK. · L/SMH'],
          ]}
        />
        <ul className="dx-legend">
          <li>
            <i className="lg-dot" />
            Araç dolumu
          </li>
          <li>
            <i className="lg-sq" />
            İş makinesi
          </li>
          <li>
            <i className="lg-band" />
            Eşik altı (normal)
          </li>
          <li>
            <i className="lg-lim" />
            Beklenen eşik (%0)
          </li>
          <li>
            <i className="lg-anom" />
            Açık anomali
          </li>
        </ul>
        <span className="dx-tools__r">
          {plottable.length} eşikli dolum{unmappedCount > 0 ? ` · ${unmappedCount} eşiksiz` : ''} · son 90 g
        </span>
      </div>
      <div className="dx-ins__grid">
        <div className="dx-plot" ref={wrapRef}>
          {w > 0 && (
            <svg width={w} height={H} className={`dx-svg ${hotPt ? 'is-pointer' : ''}`} role="img" aria-label="Yakıt anomali koridoru: beklenen eşiğe göre yüzde sapma" onPointerMove={onMove} onPointerLeave={() => (setCross(null), setHot(null))} onClick={() => hotPt && open(hotPt)}>
              <rect x={m.l} y={y(0)} width={pw} height={y(-30) - y(0)} className="c-band1" />
              <rect x={m.l} y={y(-30)} width={pw} height={y(PCT_MIN) - y(-30)} className="c-band2" />
              <rect x={m.l} y={m.t} width={pw} height={y(0) - m.t} className="c-breach" />
              {[-40, -20, 0, 20, 40, 60].map((pct) => (
                <g key={pct}>
                  <line x1={m.l} x2={m.l + pw} y1={px(y(pct))} y2={px(y(pct))} className={pct === 0 ? 'c-limit' : pct === -20 ? 'c-baseline' : 'c-grid'} />
                  <text x={m.l - 7} y={y(pct) + 3.5} textAnchor="end" className={`c-ax ${pct === 0 ? 'is-lim' : ''}`}>
                    {pct === 0 ? 'EŞİK' : `${pct > 0 ? '+' : '−'}%${Math.abs(pct)}`}
                  </text>
                </g>
              ))}
              {!mobile && (
                <>
                  <text x={m.l + 6} y={y(0) - 5} className="c-note is-lim">
                    BEKLENEN EŞİK SINIRI (%0) · EŞİK AŞIMI BÖLGESİ
                  </text>
                  <text x={m.l + 6} y={y(-20) - 5} className="c-note">
                    HEDEF TÜKETİM HATTI
                  </text>
                </>
              )}
              {ticks.map((k) => {
                const xx = px(x(parseDay(addDays(d0, k))));
                return (
                  <g key={k}>
                    <line x1={xx} x2={xx} y1={m.t + ph} y2={m.t + ph + (k % 15 === 0 ? 7 : 3)} className="c-tick" />
                    {k % 15 === 0 && (
                      <text x={xx} y={m.t + ph + 20} textAnchor="middle" className="c-ax">
                        {fmtShort(addDays(d0, k))}
                      </text>
                    )}
                  </g>
                );
              })}
              <line x1={px(m.l)} x2={px(m.l)} y1={m.t} y2={m.t + ph} className="c-axis" />
              {traj.length > 1 && <path d={traj.map((p, i) => `${i ? 'L' : 'M'}${p.px} ${p.py}`).join(' ')} className="c-traj" />}
              <Points pts={pts} sel={sel} />
              {cross && (
                <g className="c-cross" pointerEvents="none">
                  <line x1={px(hotPt ? hotPt.px : cross.x)} x2={px(hotPt ? hotPt.px : cross.x)} y1={m.t} y2={m.t + ph} className="c-hair" />
                  <line x1={m.l} x2={m.l + pw} y1={px(hotPt ? hotPt.py : cross.y)} y2={px(hotPt ? hotPt.py : cross.y)} className="c-hair" />
                  <g transform={`translate(${clamp(hotPt ? hotPt.px : cross.x, m.l + 24, m.l + pw - 24)} ${m.t + ph + 5})`}>
                    <rect x="-24" width="48" height="16" className="c-tag" />
                    <text y="11.5" textAnchor="middle" className="c-tag-t">
                      {fmtShort(hotPt ? hotPt.tarih : crossDate)}
                    </text>
                  </g>
                  <g transform={`translate(${m.l - (mobile ? 42 : 54)} ${(hotPt ? hotPt.py : cross.y) - 8})`}>
                    <rect width={mobile ? 40 : 52} height="16" className="c-tag" />
                    <text x={mobile ? 20 : 26} y="11.5" textAnchor="middle" className="c-tag-t">
                      {sapmaLabel(hotPt ? hotPt.sapma_yuzdesi : crossPct)}
                    </text>
                  </g>
                  {hotPt && <circle cx={hotPt.px} cy={hotPt.py} r="9" className="c-reticle" />}
                </g>
              )}
            </svg>
          )}
          {hotPt && (
            <div className={`dx-tip ${hotPt.aktif_anomali ? 'is-hi' : ''}`} style={{ left: tipLeft, top: tipTop }}>
              <p className="dx-tip__h">
                <b>{hotPt.asset.kod}</b> {assetLabel(hotPt.asset)}
              </p>
              <p>
                {fmtDate(hotPt.tarih)} · {hotPt.istasyon}
              </p>
              <p>
                Tüketim <b>{hotPt.tuketim != null ? nf(hotPt.tuketim, 1) : '—'}</b> {consUnit(hotPt.asset)}{' '}
                <i>eşik {hotPt.beklenen_esik != null ? nf(hotPt.beklenen_esik, 1) : 'yok'}</i>
              </p>
              <p>
                Sapma <b>{sapmaLabel(hotPt.sapma_yuzdesi)}</b>{' '}
                {hotPt.aktif_anomali
                  ? '· AÇIK ANOMALİ'
                  : hotPt.anomali_durum === 'yoksayildi'
                    ? '· YOKSAYILDI'
                    : hotPt.anomali_durum === 'incelendi'
                      ? '· İNCELENDİ'
                      : '· TOLERANSTA'}
              </p>
              <p>
                {nf(hotPt.litre, 1)} L · <Money v={hotPt.tutar} />
              </p>
              <p className="dx-tip__k">TIKLA → TEKNİK ARAÇ DOSYASI</p>
            </div>
          )}
        </div>
        <aside className="dx-susp">
          <header className="dx-susp__h">
            <span>AÇIK ANOMALİLER</span>
            <b className={hi ? 'is-sig' : ''}>{String(hi).padStart(2, '0')}</b>
            <small>durum = acik · beklenen eşik aşımı</small>
          </header>
          <ol className="dx-susp__list">
            {openAnomalies.slice(0, 12).map((f) => (
              <li key={f.id}>
                <button type="button" className={`is-hi ${hot === f.id ? 'is-on' : ''}`} onClick={() => open(f)} onMouseEnter={() => setHot(f.id)} onMouseLeave={() => setHot(null)}>
                  <b>{f.asset.kod}</b>
                  <span>{fmtShort(f.tarih)}</span>
                  <span>
                    {f.tuketim != null ? nf(f.tuketim, 1) : nf(f.litre, 1)} <i>{f.tuketim != null ? consUnit(f.asset) : 'L'}</i>
                  </span>
                  <em>{sapmaLabel(f.sapma_yuzdesi)}</em>
                </button>
              </li>
            ))}
            {!openAnomalies.length && <li className="dx-empty">Açık yakıt anomalisi yok.</li>}
          </ol>
        </aside>
      </div>
    </div>
  );
}
