import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useDash } from '../shell/context.js';
import { useStore } from '../data/store.js';
import { TcoToolbar, TcoReadout } from './TcoPanels.jsx';
import { useSize, lin, niceTicks, px, clamp, localPoint, axisNum } from './geom.js';
import { aggregateMonthly, mergeServerTrend, assetMonthly } from '../data/derive.js';
import { monthLabel, nf } from '../data/format.js';

/**
 * ENSTRÜMAN 01 — TCO & Birim Maliyet Spektrumu (FE-BUG-08 + BUG-18).
 * Soğuk açılışta 'SMH' kilitlenmesi kaldırılmıştır; canlı filo yüklendiğinde userToggled=false
 * iken çoğunluk sayaç tipine (KM varsa ve çoğunluktaysa 'KM', yalnız SMH filosuysa 'SMH') senkronize olur.
 * 'HEPSI' modunda toplam ₺ barları çizilir; ₺/KM ve ₺/Saat paydaları ASLA birbirine toplanmaz.
 */
export default function TcoSpectrum({ assets, months }) {
  const { finance, role } = useDash();
  const aylikTrend = useStore((s) => s.aylikTrend);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const wrapRef = useRef(null);
  const { w } = useSize(wrapRef);
  const [unit, setUnitState] = useState('KM');
  const [userToggled, setUserToggled] = useState(false);
  const [scope, setScope] = useState('FILO');
  const [hover, setHover] = useState(null);
  const [pin, setPin] = useState(months.length - 1);

  const setUnit = (nextUnit) => {
    setUserToggled(true);
    setUnitState(nextUnit);
  };

  useEffect(() => {
    if (!assets.length || userToggled) return;
    const kmCount = assets.filter((a) => a.sayac_turu === 'KM').length;
    const smhCount = assets.filter((a) => a.sayac_turu === 'SMH').length;
    if (kmCount > 0 && kmCount >= smhCount) {
      setUnitState('KM');
    } else if (smhCount > 0) {
      setUnitState('SMH');
    }
  }, [assets, userToggled]);

  const single = scope === 'FILO' ? null : assets.find((a) => a.id === scope) || null;
  const meter = single ? single.sayac_turu : unit;
  const isHepsi = !single && meter === 'HEPSI';
  const pool = useMemo(
    () => (isHepsi ? assets : assets.filter((a) => a.sayac_turu === meter)),
    [assets, isHepsi, meter]
  );
  const fleet = useMemo(() => {
    const base = aggregateMonthly(pool, months);
    const srvMode = isHepsi ? 'ALL' : meter;
    return finance && role.rol !== 'DRIVER' && Array.isArray(aylikTrend) && aylikTrend.length > 0
      ? mergeServerTrend(base, aylikTrend, srvMode)
      : base;
  }, [pool, months, finance, role.rol, aylikTrend, isHepsi, meter]);
  const series = useMemo(() => (single ? assetMonthly(single) : fleet), [single, fleet]);
  const fleetAvg = useMemo(
    () =>
      fleet.map((m) => {
        const k = Math.max(1, m.n);
        return { ...m, yakit: m.yakit / k, bakim: m.bakim / k, toplam: m.toplam / k, kullanim: m.kullanim / k };
      }),
    [fleet]
  );
  const stats = useMemo(() => {
    const t = series.map((s) => s.toplam);
    const mean = t.reduce((a, b) => a + b, 0) / t.length;
    const sd = Math.sqrt(t.reduce((a, b) => a + (b - mean) ** 2, 0) / t.length);
    return { mean, sd, anom: t.map((v) => sd > 0 && v > mean + 1.25 * sd) };
  }, [series]);

  const mobile = w < 560;
  const H = mobile ? 250 : 300;
  const m = { l: mobile ? 44 : 62, r: mobile ? 38 : 56, t: 28, b: 42 };
  const pw = Math.max(10, w - m.l - m.r);
  const ph = H - m.t - m.b;
  const n = series.length;
  const bw = pw / n;
  const barW = Math.max(6, Math.min(46, bw * 0.56));
  const xc = (i) => m.l + bw * (i + 0.5);

  const volOf = (s) => (isHepsi ? s.litre : s.kullanim);
  const peak = Math.max(...series.map(volOf), 1);
  const norm = (s) => (volOf(s) / peak) * 100;
  const leftMax = finance ? Math.max(...series.map((s) => s.toplam), ...(single ? fleetAvg.map((s) => s.toplam) : [0])) * 1.12 : 115;
  const yt = niceTicks(0, leftMax || 1, 4);
  const y = lin(0, yt.max, m.t + ph, m.t);

  const lineVal = (s) => (isHepsi ? s.kmBirim : (s.birim ?? 0));
  const birimMax = Math.max(...series.map(lineVal), ...(single ? fleet.map(lineVal) : [0])) * 1.3;
  const bt = niceTicks(0, birimMax || 1, 4);
  const yb = lin(0, bt.max, m.t + ph, m.t);
  const bDigits = bt.step < 1 ? 2 : bt.step < 10 ? 1 : 0;

  const active = hover ?? pin;
  const cur = series[active];
  const prev = series[active - 1];
  const fa = fleetAvg[active];

  const onMove = (e) => {
    const p = localPoint(e, e.currentTarget);
    if (p.x < m.l || p.x > m.l + pw || p.y < m.t - 10 || p.y > m.t + ph + 30) {
      setHover(null);
      return;
    }
    setHover(clamp(Math.floor((p.x - m.l) / bw), 0, n - 1));
  };
  const onKey = (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPin((p) => Math.max(0, p - 1));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPin((p) => Math.min(n - 1, p + 1));
    }
  };

  const linePath = (arr) => arr.map((s, i) => `${i ? 'L' : 'M'}${xc(i).toFixed(1)} ${yb(lineVal(s)).toFixed(1)}`).join(' ');
  const crossY = finance ? yb(lineVal(cur)) : y(norm(cur));
  const tagMonth = `${monthLabel(cur.ym)} ${cur.ym.slice(2, 4)}`;
  const share = cur.toplam ? cur.yakit / cur.toplam : 0;
  const rightAxisTitle = isHepsi ? '₺/KM' : (meter === 'SMH' ? '₺/Saat' : '₺/KM');

  return (
    <div className="dx-ins" data-unit={meter}>
      <TcoToolbar single={single} pool={pool} assets={assets} setScope={setScope} meter={meter} setUnit={setUnit} finance={finance} />
      <div className="dx-ins__grid">
        <div className="dx-plot" ref={wrapRef}>
          {w > 0 && (
            <svg width={w} height={H} className="dx-svg" role="img" aria-label={`12 aylık TCO spektrumu, ${single ? single.kod : 'tüm filo'}, görünüm ${meter}`} tabIndex={0} onPointerMove={onMove} onPointerLeave={() => setHover(null)} onClick={() => hover != null && setPin(hover)} onKeyDown={onKey}>
              <defs>
                <pattern id={`h${uid}`} patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(45)">
                  <rect width="4" height="4" className="c-hatch-bg" />
                  <line x1="0.5" y1="0" x2="0.5" y2="4" className="c-hatch" />
                </pattern>
                <pattern id={`l${uid}`} patternUnits="userSpaceOnUse" width="7" height="7" patternTransform="rotate(-45)">
                  <line x1="0.5" y1="0" x2="0.5" y2="7" className="c-lockhatch" />
                </pattern>
              </defs>
              <text x={m.l - 8} y={14} className="c-ax-t" textAnchor="end">
                {finance ? '₺ TCO' : `ORAN % · ${isHepsi ? 'LİTRE' : meter}`}
              </text>
              <text x={m.l + pw + 8} y={14} className="c-ax-t">
                {finance ? rightAxisTitle : 'KİLİTLİ'}
              </text>
              {yt.ticks.map((t) => (
                <g key={`y${t}`}>
                  <line x1={m.l} x2={m.l + pw} y1={px(y(t))} y2={px(y(t))} className={t === 0 ? 'c-base' : 'c-grid'} />
                  <text x={m.l - 8} y={y(t) + 3.5} className="c-ax" textAnchor="end">
                    {finance ? axisNum(t) : `%${t}`}
                  </text>
                </g>
              ))}
              {bt.ticks.map((t) => (
                <text key={`b${t}`} x={m.l + pw + 8} y={yb(t) + 3.5} className="c-ax">
                  {finance ? nf(t, bDigits) : '•••'}
                </text>
              ))}
              <line x1={px(m.l)} x2={px(m.l)} y1={m.t} y2={m.t + ph} className="c-axis" />
              <line x1={px(m.l + pw)} x2={px(m.l + pw)} y1={m.t} y2={m.t + ph} className="c-axis" />
              {series.map((s, i) => {
                const x0 = m.l + bw * i;
                return (
                  <g key={`r${s.ym}`}>
                    <line x1={px(x0)} x2={px(x0)} y1={m.t + ph} y2={m.t + ph + 7} className="c-tick" />
                    {[0.25, 0.5, 0.75].map((q) => (
                      <line key={q} x1={px(x0 + bw * q)} x2={px(x0 + bw * q)} y1={m.t + ph} y2={m.t + ph + (q === 0.5 ? 4 : 2.5)} className="c-tick" />
                    ))}
                    <text x={xc(i)} y={m.t + ph + 19} textAnchor="middle" className={`c-ax ${i === active ? 'is-on' : ''}`}>
                      {monthLabel(s.ym)}
                    </text>
                    {(i === 0 || s.ym.endsWith('-01')) && (
                      <text x={x0 + 2} y={m.t + ph + 33} className="c-ax c-ax--yr">
                        {s.ym.slice(0, 4)}
                      </text>
                    )}
                  </g>
                );
              })}
              {series.map((s, i) => {
                const x = xc(i) - barW / 2;
                const base = y(0);
                if (!finance) {
                  const h = base - y(norm(s));
                  return <rect key={`v${s.ym}`} x={x + 0.5} y={base - h} width={barW - 1} height={Math.max(0, h)} className={`c-vol ${i === active ? 'is-on' : ''}`} style={{ y: base - h, height: Math.max(0, h) }} />;
                }
                const hf = base - y(s.yakit);
                const hm = y(s.yakit) - y(s.yakit + s.bakim);
                return (
                  <g key={`b${s.ym}`} className={i === active ? 'is-on' : ''}>
                    <rect x={x} y={base - hf} width={barW} height={Math.max(0, hf)} className="c-fuel" style={{ y: base - hf, height: Math.max(0, hf) }} />
                    <rect x={x} y={base - hf - hm} width={barW} height={Math.max(0, hm)} fill={`url(#h${uid})`} className="c-maint" style={{ y: base - hf - hm, height: Math.max(0, hm) }} />
                    {single && <line x1={x - 5} x2={x + barW + 5} y1={px(y(fleetAvg[i].toplam))} y2={px(y(fleetAvg[i].toplam))} className="c-ghost" />}
                    {stats.anom[i] && (
                      <g className="c-anom">
                        <path d={`M${xc(i)} ${base - hf - hm - 6} l-4 -7 h8 z`} />
                        <text x={xc(i)} y={base - hf - hm - 17} textAnchor="middle">
                          +{Math.round(((s.toplam - stats.mean) / stats.mean) * 100)}%
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
              {finance && (
                <>
                  {single && <path d={linePath(fleet)} className="c-line c-line--ghost" />}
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
                  <text x={m.l + pw - 106} y={m.t + 21} textAnchor="middle">
                    ₺ ••••·•• // FİNANS KİLİTLİ
                  </text>
                </g>
              )}
              <g className={`c-cross ${hover == null ? 'is-pinned' : ''}`} pointerEvents="none">
                <rect x={xc(active) - barW / 2 - 3} y={finance ? Math.min(y(cur.toplam), yb(lineVal(cur))) - 4 : y(norm(cur)) - 4} width={barW + 6} height={y(0) - (finance ? Math.min(y(cur.toplam), yb(lineVal(cur))) : y(norm(cur))) + 4} className="c-focus" />
                <line x1={px(xc(active))} x2={px(xc(active))} y1={m.t - 6} y2={m.t + ph} className="c-hair" />
                <line x1={m.l} x2={m.l + pw} y1={px(crossY)} y2={px(crossY)} className="c-hair" />
                <g transform={`translate(${clamp(xc(active), m.l + 26, m.l + pw - 26)} ${m.t + ph + 6})`}>
                  <rect x="-26" y="0" width="52" height="16" className="c-tag" />
                  <text x="0" y="11.5" textAnchor="middle" className="c-tag-t">
                    {tagMonth}
                  </text>
                </g>
                <g transform={`translate(${m.l + pw} ${crossY - 8})`}>
                  <rect x="0" y="0" width={m.r - 2} height="16" className="c-tag" />
                  <text x="4" y="11.5" textAnchor="middle" className="c-tag-t">
                    {finance ? nf(lineVal(cur), bDigits) : `%${nf(norm(cur))}`}
                  </text>
                </g>
                {hover == null && (
                  <text x={xc(active) + 6} y={m.t - 10} className="c-pin">
                    KİLİT
                  </text>
                )}
              </g>
            </svg>
          )}
        </div>
        <TcoReadout hover={hover} cur={cur} prev={prev} finance={finance} stats={stats} active={active} share={share} single={single} meter={meter} isHepsi={isHepsi} fleet={fleet} fa={fa} pool={pool} />
      </div>
    </div>
  );
}
