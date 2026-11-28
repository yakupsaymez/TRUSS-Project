import { memo, useMemo, useRef, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Money, Seg } from '../shell/ui.jsx';
import { useSize, lin, px, clamp, localPoint } from './geom.js';
import { fillsFlat, consUnit, zLabel, assetLabel } from '../data/derive.js';
import { addDays, dayDiff, fmtDate, fmtShort, nf, parseDay } from '../data/format.js';

const Z_MIN = -3.6;
const Z_MAX = 4.6;
const HIT = 14;

/** Nokta katmanı yalnız seçim değişince yeniden çizilir; nişangah 120 Hz'de bağımsız akar. */
const Points = memo(function Points({ pts, sel }) {
  return (
    <g className={`c-pts ${sel ? 'has-sel' : ''}`}>
      {pts.map((p) => {
        const cls = `c-pt ${p.z > 2 ? 'is-hi' : p.z < -2 ? 'is-lo' : ''} ${sel === p.asset.id ? 'is-sel' : ''}`;
        return p.asset.sayac_turu === 'KM' ? <circle key={p.id} cx={p.px} cy={p.py} r={p.z > 2 ? 3.4 : 2.4} className={cls} /> : <rect key={p.id} x={p.px - 2.4} y={p.py - 2.4} width="4.8" height="4.8" className={cls} />;
      })}
      {pts
        .filter((p) => p.z > 2)
        .map((p) => (
          <circle key={`p${p.id}`} cx={p.px} cy={p.py} r="7" className="c-pulse" />
        ))}
    </g>
  );
});

/**
 * ENSTRÜMAN 02 — Yakıt Anomali & Sapma Koridoru.
 * Her dolum, kendi sınıf normuna (L/100km | L/SMH) göre σ biriminde konumlanır; ±1σ tünel, ±2σ tolerans sınırı.
 * Sınırı delen dolumlar sodyum darbe halkasıyla işaretlenir; tık → ilgili aracın teknik dosyası.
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
  const suspects = useMemo(() => fills.filter((f) => Math.abs(f.z) > 2).sort((a, b) => b.z - a.z), [fills]);
  const hi = suspects.filter((f) => f.z > 2).length;

  const mobile = w < 560;
  const H = mobile ? 260 : 300;
  const m = { l: mobile ? 40 : 54, r: 14, t: 18, b: 36 };
  const pw = Math.max(10, w - m.l - m.r);
  const ph = H - m.t - m.b;
  const d0 = addDays(today, -90);
  const x = lin(parseDay(d0), parseDay(today), m.l, m.l + pw);
  const y = lin(Z_MIN, Z_MAX, m.t + ph, m.t);

  const pts = useMemo(
    () => fills.map((f) => ({ ...f, px: +x(parseDay(f.tarih)).toFixed(1), py: +y(clamp(f.z, Z_MIN + 0.1, Z_MAX - 0.1)).toFixed(1) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fills, w, H],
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
  const crossZ = cross ? y.inv(cross.y) : 0;
  const tipLeft = hotPt ? clamp(hotPt.px + 14, 4, Math.max(4, w - 236)) : 0;
  const tipTop = hotPt ? clamp(hotPt.py - 20, 4, H - 132) : 0;

  return (
    <div className="dx-ins">
      <div className="dx-tools">
        <Seg
          label="Tüketim birimi"
          value={mode}
          onChange={setMode}
          options={[
            ['ALL', 'TÜMÜ · σ'],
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
            ±1σ tünel
          </li>
          <li>
            <i className="lg-lim" />
            ±2σ sınır
          </li>
          <li>
            <i className="lg-anom" />
            Şüpheli dolum
          </li>
        </ul>
        <span className="dx-tools__r">
          {fills.length} dolum · son 90 g
        </span>
      </div>
      <div className="dx-ins__grid">
        <div className="dx-plot" ref={wrapRef}>
          {w > 0 && (
            <svg width={w} height={H} className={`dx-svg ${hotPt ? 'is-pointer' : ''}`} role="img" aria-label="Yakıt sapma koridoru: her dolumun sınıf normuna göre sigma sapması" onPointerMove={onMove} onPointerLeave={() => (setCross(null), setHot(null))} onClick={() => hotPt && open(hotPt)}>
              <rect x={m.l} y={y(1)} width={pw} height={y(-1) - y(1)} className="c-band1" />
              <rect x={m.l} y={y(2)} width={pw} height={y(1) - y(2)} className="c-band2" />
              <rect x={m.l} y={y(-1)} width={pw} height={y(-2) - y(-1)} className="c-band2" />
              <rect x={m.l} y={m.t} width={pw} height={y(2) - m.t} className="c-breach" />
              {[-3, -2, -1, 0, 1, 2, 3, 4].map((z) => (
                <g key={z}>
                  <line x1={m.l} x2={m.l + pw} y1={px(y(z))} y2={px(y(z))} className={z === 0 ? 'c-baseline' : Math.abs(z) === 2 ? 'c-limit' : 'c-grid'} />
                  <text x={m.l - 7} y={y(z) + 3.5} textAnchor="end" className={`c-ax ${Math.abs(z) === 2 ? 'is-lim' : ''}`}>
                    {z === 0 ? 'BAZ' : `${z > 0 ? '+' : '−'}${Math.abs(z)}σ`}
                  </text>
                </g>
              ))}
              {!mobile && (
                <>
                  <text x={m.l + 6} y={y(2) - 5} className="c-note is-lim">
                    +2σ TOLERANS SINIRI · ŞÜPHELİ DOLUM BÖLGESİ
                  </text>
                  <text x={m.l + 6} y={y(0) - 5} className="c-note">
                    FİLO BAZ ÇİZGİSİ · sınıf normu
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
                  <g transform={`translate(${m.l - (mobile ? 38 : 50)} ${(hotPt ? hotPt.py : cross.y) - 8})`}>
                    <rect width={mobile ? 36 : 48} height="16" className="c-tag" />
                    <text x={mobile ? 18 : 24} y="11.5" textAnchor="middle" className="c-tag-t">
                      {zLabel(hotPt ? hotPt.z : crossZ)}
                    </text>
                  </g>
                  {hotPt && <circle cx={hotPt.px} cy={hotPt.py} r="9" className="c-reticle" />}
                </g>
              )}
            </svg>
          )}
          {hotPt && (
            <div className={`dx-tip ${hotPt.z > 2 ? 'is-hi' : hotPt.z < -2 ? 'is-lo' : ''}`} style={{ left: tipLeft, top: tipTop }}>
              <p className="dx-tip__h">
                <b>{hotPt.asset.kod}</b> {assetLabel(hotPt.asset)}
              </p>
              <p>
                {fmtDate(hotPt.tarih)} · {hotPt.istasyon}
              </p>
              <p>
                Tüketim <b>{nf(hotPt.tuketim, 1)}</b> {consUnit(hotPt.asset)} <i>baz {nf(hotPt.asset.sinif.baz, 1)}</i>
              </p>
              <p>
                Sapma <b>{zLabel(hotPt.z)}</b> {hotPt.z > 2 ? '· ŞÜPHELİ' : hotPt.z < -2 ? '· SAYAÇ ŞÜPHESİ' : '· TOLERANSTA'}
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
            <span>ŞÜPHELİ DOLUMLAR</span>
            <b className={hi ? 'is-sig' : ''}>{String(hi).padStart(2, '0')}</b>
            <small>+2σ üstü · {suspects.length - hi} düşük (−2σ)</small>
          </header>
          <ol className="dx-susp__list">
            {suspects.slice(0, 12).map((f) => (
              <li key={f.id}>
                <button type="button" className={`${f.z > 2 ? 'is-hi' : 'is-lo'} ${hot === f.id ? 'is-on' : ''}`} onClick={() => open(f)} onMouseEnter={() => setHot(f.id)} onMouseLeave={() => setHot(null)}>
                  <b>{f.asset.kod}</b>
                  <span>{fmtShort(f.tarih)}</span>
                  <span>
                    {nf(f.tuketim, 1)} <i>{consUnit(f.asset)}</i>
                  </span>
                  <em>{zLabel(f.z)}</em>
                </button>
              </li>
            ))}
            {!suspects.length && <li className="dx-empty">Tolerans dışı dolum yok.</li>}
          </ol>
        </aside>
      </div>
    </div>
  );
}
