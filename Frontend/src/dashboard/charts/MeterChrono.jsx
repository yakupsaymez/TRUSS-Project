import { useId, useMemo, useRef, useState } from 'react';
import { useSize, lin, niceTicks, px, clamp, localPoint, axisNum } from './geom.js';
import { addDays, dayDiff, fmtDate, fmtShort, nf, parseDay, todayISO } from '../data/format.js';
import { METER_LIMIT } from '../data/api.js';

/**
 * Kronolojik sayaç doğrulama grafiği: doğrulanmış okumalar, reddedilen (422) denemeler,
 * son okumadan itibaren izinli pencere (geri akma yasağı ↔ fiziksel artış sınırı) ve canlı test önizlemesi.
 */
export default function MeterChrono({ asset, preview }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const wrapRef = useRef(null);
  const { w } = useSize(wrapRef);
  const [hov, setHov] = useState(null);
  const today = todayISO();
  const pts = asset.okumalar;
  const last = pts[pts.length - 1];
  const unit = asset.sayac_turu;
  const lim = METER_LIMIT[unit];
  const pv = preview && Number.isFinite(preview.v) && preview.tarih ? preview : null;

  const H = 210;
  const m = { l: 58, r: 16, t: 16, b: 30 };
  const pw = Math.max(10, w - m.l - m.r);
  const ph = H - m.t - m.b;
  const dEnd = [today, pv?.tarih, ...asset.reddedilen.map((r) => r.tarih)].filter(Boolean).sort().pop();
  const dEndPad = addDays(dEnd, 4);
  const x = lin(parseDay(pts[0].tarih), parseDay(dEndPad), m.l, m.l + pw);
  const vals = [...pts.map((p) => p.deger), ...(pv ? [pv.v] : []), ...asset.reddedilen.map((r) => r.deger)];
  const span = Math.max(...vals) - Math.min(...vals) || 1;
  const yt = niceTicks(Math.min(...vals) - span * 0.08, Math.max(...vals) + span * 0.12, 4);
  const y0 = yt.ticks[0] ?? Math.min(...vals);
  const y = lin(y0, yt.max, m.t + ph, m.t);

  const xs = useMemo(() => pts.map((p) => x(parseDay(p.tarih))), [pts, w, dEndPad]); // eslint-disable-line react-hooks/exhaustive-deps
  const onMove = (e) => {
    const p = localPoint(e, e.currentTarget);
    if (p.x < m.l - 6 || p.x > m.l + pw + 6) {
      setHov(null);
      return;
    }
    let bi = 0;
    let bd = Infinity;
    xs.forEach((xx, i) => {
      const d = Math.abs(xx - p.x);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    setHov(bi);
  };

  const xl = x(parseDay(last.tarih));
  const xr = x(parseDay(dEndPad));
  const capDays = dayDiff(last.tarih, dEndPad);
  const yCap = y(Math.min(yt.max * 1.5, last.deger + lim * capDays));
  const h = hov != null ? pts[hov] : null;
  const hp = hov ? pts[hov - 1] : null;
  const hd = h && hp ? dayDiff(hp.tarih, h.tarih) : 0;

  return (
    <div className="dx-chrono">
      <div className="dx-plot" ref={wrapRef}>
        {w > 0 && (
          <svg width={w} height={H} className="dx-svg" role="img" aria-label={`${asset.kod} sayaç kronolojisi`} onPointerMove={onMove} onPointerLeave={() => setHov(null)}>
            <defs>
              <clipPath id={`c${uid}`}>
                <rect x={m.l} y={m.t} width={pw} height={ph} />
              </clipPath>
            </defs>
            {yt.ticks.map((t) => (
              <g key={t}>
                <line x1={m.l} x2={m.l + pw} y1={px(y(t))} y2={px(y(t))} className="c-grid" />
                <text x={m.l - 7} y={y(t) + 3.5} textAnchor="end" className="c-ax">
                  {axisNum(t)}
                </text>
              </g>
            ))}
            <text x={m.l - 7} y={10} textAnchor="end" className="c-ax-t">
              {unit}
            </text>
            <g clipPath={`url(#c${uid})`}>
              <path d={`M${xl} ${y(last.deger)} L${xr} ${y(last.deger)} L${xr} ${yCap} Z`} className="c-window" />
              <line x1={xl} y1={y(last.deger)} x2={xr} y2={yCap} className="c-limit" />
            </g>
            {asset.durum !== 'ARSIV' && (
              <text x={xr - 4} y={Math.max(m.t + 10, yCap + 12)} textAnchor="end" className="c-note is-lim">
                SINIR {lim} {unit}/g
              </text>
            )}
            <path d={pts.map((p, i) => `${i ? 'L' : 'M'}${xs[i].toFixed(1)} ${y(p.deger).toFixed(1)}`).join(' ')} className="c-line" />
            {pts.map((p, i) => (
              <rect key={p.tarih + i} x={xs[i] - 2.5} y={y(p.deger) - 2.5} width="5" height="5" className={`c-mark ${hov === i ? 'is-on' : ''}`} />
            ))}
            {asset.reddedilen.map((r, i) => {
              const rx = x(parseDay(r.tarih));
              const ry = y(r.deger);
              return (
                <g key={`r${i}`} className="c-rej">
                  <path d={`M${rx - 4} ${ry - 4} L${rx + 4} ${ry + 4} M${rx + 4} ${ry - 4} L${rx - 4} ${ry + 4}`} />
                  <text x={rx + 7} y={ry + 3}>
                    422 {r.kod}
                  </text>
                </g>
              );
            })}
            {pv && (
              <g className={`c-preview ${pv.ok ? 'is-ok' : 'is-bad'}`}>
                <line x1={xl} y1={y(last.deger)} x2={x(parseDay(pv.tarih))} y2={y(pv.v)} />
                <circle cx={x(parseDay(pv.tarih))} cy={y(pv.v)} r="5" />
              </g>
            )}
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const d = addDays(pts[0].tarih, Math.round(dayDiff(pts[0].tarih, dEndPad) * f));
              return (
                <text key={f} x={clamp(x(parseDay(d)), m.l + 16, m.l + pw - 16)} y={H - 10} textAnchor="middle" className="c-ax">
                  {fmtShort(d)}
                </text>
              );
            })}
            <line x1={px(x(parseDay(today)))} x2={px(x(parseDay(today)))} y1={m.t} y2={m.t + ph} className="c-today" />
            {h && (
              <g className="c-cross" pointerEvents="none">
                <line x1={px(xs[hov])} x2={px(xs[hov])} y1={m.t} y2={m.t + ph} className="c-hair" />
                <line x1={m.l} x2={m.l + pw} y1={px(y(h.deger))} y2={px(y(h.deger))} className="c-hair" />
              </g>
            )}
          </svg>
        )}
      </div>
      <p className="dx-chrono__read" aria-live="polite">
        {h ? (
          <>
            <b>{fmtDate(h.tarih)}</b> · {nf(h.deger)} {unit}
            {hp && (
              <>
                {' '}
                · Δ +{nf(h.deger - hp.deger)} {unit} / {hd} g · <b>{nf((h.deger - hp.deger) / Math.max(1, hd))}</b> {unit}/g
              </>
            )}{' '}
            · {h.kaynak}
          </>
        ) : (
          <>
            Son doğrulanmış: <b>{fmtDate(last.tarih)}</b> · {nf(last.deger)} {unit} · gölgeli alan = izinli sonraki okuma penceresi
          </>
        )}
      </p>
    </div>
  );
}
