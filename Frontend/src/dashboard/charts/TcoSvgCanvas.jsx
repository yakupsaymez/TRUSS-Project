import { lin, niceTicks, px, clamp, localPoint, axisNum } from './geom.js';
import { monthLabel, nf } from '../data/format.js';

/** TcoSpectrum SVG osiloskop çizimi (0 NaN/Infinity garantili). */
export default function TcoSvgCanvas({
  uid, w, single, meter, isHepsi, finance, series, fleet, fleetAvg, stats, hover, setHover, active, setPin,
}) {
  const mobile = w < 560;
  const H = mobile ? 250 : 300;
  const m = { l: mobile ? 44 : 62, r: mobile ? 38 : 56, t: 28, b: 42 };
  const pw = Math.max(10, w - m.l - m.r);
  const ph = H - m.t - m.b;
  const n = Math.max(1, series.length);
  const bw = pw / n;
  const barW = Math.max(6, Math.min(46, bw * 0.56));
  const xc = (i) => m.l + bw * (i + 0.5);

  const volOf = (s) => (isHepsi ? Number(s?.litre) || 0 : Number(s?.kullanim) || 0);
  const peak = Math.max(...series.map(volOf), 1);
  const norm = (s) => (volOf(s) / peak) * 100;
  const leftMax = finance
    ? Math.max(...series.map((s) => Number(s.toplam) || 0), ...(single ? fleetAvg.map((s) => Number(s.toplam) || 0) : [0])) * 1.12
    : 115;
  const yt = niceTicks(0, leftMax || 1, 4);
  const y = lin(0, yt.max || 1, m.t + ph, m.t);

  const lineVal = (s) => {
    const v = isHepsi ? s?.kmBirim : s?.birim;
    return Number.isFinite(Number(v)) ? Number(v) : 0;
  };
  const birimMax = Math.max(...series.map(lineVal), ...(single ? fleet.map(lineVal) : [0])) * 1.3;
  const bt = niceTicks(0, birimMax || 1, 4);
  const yb = lin(0, bt.max || 1, m.t + ph, m.t);
  const bDigits = bt.step < 1 ? 2 : bt.step < 10 ? 1 : 0;

  const cur = series[active] || { ym: '2026-01', yakit: 0, bakim: 0, toplam: 0, litre: 0, kullanim: 0, birim: 0, kmBirim: 0 };
  const linePath = (arr) => arr.map((s, i) => `${i ? 'L' : 'M'}${xc(i).toFixed(1)} ${yb(lineVal(s)).toFixed(1)}`).join(' ');
  const rawCrossY = finance ? yb(lineVal(cur)) : y(norm(cur));
  const crossY = Number.isFinite(rawCrossY) ? rawCrossY : m.t + ph;
  const tagMonth = `${monthLabel(cur.ym)} ${String(cur.ym || '2026-01').slice(2, 4)}`;
  const rightAxisTitle = meter === 'SMH' ? '₺/Saat' : '₺/KM';

  const onMove = (e) => {
    const p = localPoint(e, e.currentTarget);
    if (p.x < m.l || p.x > m.l + pw || p.y < m.t - 10 || p.y > m.t + ph + 30) { setHover(null); return; }
    setHover(clamp(Math.floor((p.x - m.l) / bw), 0, n - 1));
  };
  const onKey = (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); setPin((p) => Math.max(0, p - 1)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); setPin((p) => Math.min(n - 1, p + 1)); }
  };

  return (
    <svg width={w} height={H} className="dx-svg" role="img" aria-label={`TCO spektrumu, ${single ? single.kod : 'tüm filo'}, görünüm ${meter}`} tabIndex={0} onPointerMove={onMove} onPointerLeave={() => setHover(null)} onClick={() => hover != null && setPin(hover)} onKeyDown={onKey}>
      <defs>
        <pattern id={`h${uid}`} patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(45)">
          <rect width="4" height="4" className="c-hatch-bg" /><line x1="0.5" y1="0" x2="0.5" y2="4" className="c-hatch" />
        </pattern>
        <pattern id={`l${uid}`} patternUnits="userSpaceOnUse" width="7" height="7" patternTransform="rotate(-45)">
          <line x1="0.5" y1="0" x2="0.5" y2="7" className="c-lockhatch" />
        </pattern>
      </defs>
      <text x={m.l - 8} y={14} className="c-ax-t" textAnchor="end">{finance ? '₺ TCO' : `ORAN % · ${isHepsi ? 'LİTRE' : meter}`}</text>
      <text x={m.l + pw + 8} y={14} className="c-ax-t">{finance ? rightAxisTitle : 'KİLİTLİ'}</text>
      {yt.ticks.map((t) => (
        <g key={`y${t}`}>
          <line x1={m.l} x2={m.l + pw} y1={px(y(t))} y2={px(y(t))} className={t === 0 ? 'c-base' : 'c-grid'} />
          <text x={m.l - 8} y={y(t) + 3.5} className="c-ax" textAnchor="end">{finance ? axisNum(t) : `%${t}`}</text>
        </g>
      ))}
      {bt.ticks.map((t) => (
        <text key={`b${t}`} x={m.l + pw + 8} y={yb(t) + 3.5} className="c-ax">{finance ? nf(t, bDigits) : '•••'}</text>
      ))}
      <line x1={px(m.l)} x2={px(m.l)} y1={m.t} y2={m.t + ph} className="c-axis" />
      <line x1={px(m.l + pw)} x2={px(m.l + pw)} y1={m.t} y2={m.t + ph} className="c-axis" />
      {series.map((s, i) => {
        const x0 = m.l + bw * i;
        return (
          <g key={`r${s.ym}`}>
            <line x1={px(x0)} x2={px(x0)} y1={m.t + ph} y2={m.t + ph + 7} className="c-tick" />
            <text x={xc(i)} y={m.t + ph + 19} textAnchor="middle" className={`c-ax ${i === active ? 'is-on' : ''}`}>{monthLabel(s.ym)}</text>
            {(i === 0 || s.ym.endsWith('-01')) && <text x={x0 + 2} y={m.t + ph + 33} className="c-ax c-ax--yr">{s.ym.slice(0, 4)}</text>}
          </g>
        );
      })}
      {series.map((s, i) => {
        const x = xc(i) - barW / 2;
        const base = y(0);
        if (!finance) {
          const h = Math.max(0, base - y(norm(s)));
          return <rect key={`v${s.ym}`} x={x + 0.5} y={base - h} width={barW - 1} height={h} className={`c-vol ${i === active ? 'is-on' : ''}`} />;
        }
        const yakitVal = Number(s?.yakit) || 0;
        const bakimVal = Number(s?.bakim) || 0;
        const hf = Math.max(0, base - y(yakitVal));
        const hm = Math.max(0, y(yakitVal) - y(yakitVal + bakimVal));
        return (
          <g key={`b${s.ym}`} className={i === active ? 'is-on' : ''}>
            <rect x={x} y={base - hf} width={barW} height={hf} className="c-fuel" />
            <rect x={x} y={base - hf - hm} width={barW} height={hm} fill={`url(#h${uid})`} className="c-maint" />
            {single && <line x1={x - 5} x2={x + barW + 5} y1={px(y(fleetAvg[i]?.toplam || 0))} y2={px(y(fleetAvg[i]?.toplam || 0))} className="c-ghost" />}
            {stats.anom[i] && stats.mean > 0 && (
              <g className="c-anom">
                <path d={`M${xc(i)} ${base - hf - hm - 6} l-4 -7 h8 z`} />
                <text x={xc(i)} y={base - hf - hm - 17} textAnchor="middle">+{Math.round(((s.toplam - stats.mean) / stats.mean) * 100)}%</text>
              </g>
            )}
          </g>
        );
      })}
      {finance && series.length > 0 && (
        <>
          {single && fleet.length > 0 && <path d={linePath(fleet)} className="c-line c-line--ghost" />}
          <path d={linePath(series)} className="c-line" />
          {series.map((s, i) => (
            <rect key={`m${s.ym}`} x={xc(i) - 2.5} y={yb(lineVal(s)) - 2.5} width="5" height="5" className={`c-mark ${i === active ? 'is-on' : ''}`} />
          ))}
        </>
      )}
      {!finance && (
        <g className="c-lockband">
          <rect x={m.l + 1} y={m.t} width={pw - 2} height={ph} fill={`url(#l${uid})`} />
          <rect x={m.l + pw - 206} y={m.t + 6} width="200" height="22" className="c-lockbox" />
          <text x={m.l + pw - 106} y={m.t + 21} textAnchor="middle">₺ ••••·•• // FİNANS KİLİTLİ</text>
        </g>
      )}
      <g className={`c-cross ${hover == null ? 'is-pinned' : ''}`} pointerEvents="none">
        <line x1={px(xc(active))} x2={px(xc(active))} y1={m.t - 6} y2={m.t + ph} className="c-hair" />
        <line x1={m.l} x2={m.l + pw} y1={px(crossY)} y2={px(crossY)} className="c-hair" />
        <g transform={`translate(${clamp(xc(active), m.l + 26, m.l + pw - 26)} ${m.t + ph + 6})`}>
          <rect x="-26" y="0" width="52" height="16" className="c-tag" />
          <text x="0" y="11.5" textAnchor="middle" className="c-tag-t">{tagMonth}</text>
        </g>
      </g>
    </svg>
  );
}
