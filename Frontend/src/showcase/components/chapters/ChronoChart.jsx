import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bus } from '../../lib/store.js';
import { fmt0, fmt1 } from '../../lib/rand.js';

const DATASETS = {
  SMH: { asset: 'EKS-07 · Paletli Ekskavatör', unit: 'SMH', max: 24, base: 4790, inc: [7.5, 8.1, 6.9, 9.2, 0, 8.4, 7.7, 8.8, 6.5], step: 0.5, typical: 8, fmt: fmt1 },
  KM: { asset: 'DMP-12 · Damperli Kamyon', unit: 'KM', max: 1500, base: 182340, inc: [312, 280, 0, 355, 298, 410, 265, 330, 301], step: 10, typical: 310, fmt: fmt0 },
};
const FUEL = [31.2, 30.8, 31.9, 30.5, 31.4, 38.9, 31.1, 30.9];

const build = (ds) => {
  let v = ds.base;
  return ds.inc.map((d, i) => {
    v += d;
    return { day: i - ds.inc.length, v };
  });
};

const dayLabel = (off) =>
  new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit' }).format(new Date(Date.now() + off * 86400000));

/** FIG.02 — Kronolojik sayaç kilidi: tutamağı sürükleyip okuma gönder. */
export default function ChronoChart() {
  const [mode, setMode] = useState('SMH');
  const ds = DATASETS[mode];
  const [readings, setReadings] = useState(() => build(DATASETS.SMH));
  const [cand, setCand] = useState(() => build(DATASETS.SMH).at(-1).v + 8);
  const [verdict, setVerdict] = useState(null);
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const drag = useRef(false);
  const geo = useRef(null);

  const last = readings.at(-1).v;
  const domain = useMemo(() => {
    const first = readings[0].v;
    const lo = first - (last - first + ds.max) * 0.1;
    const hi = last + ds.max * 1.45;
    return { lo, hi };
  }, [readings, last, ds.max]);

  const switchMode = (m) => {
    const d = DATASETS[m];
    const r = build(d);
    setMode(m);
    setReadings(r);
    setCand(r.at(-1).v + d.typical);
    setVerdict(null);
  };

  const draw = useCallback(() => {
    const cv = canvasRef.current;
    const wrap = wrapRef.current;
    if (!cv || !wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = wrap.clientWidth;
    const h = Math.max(190, Math.min(260, w * 0.46));
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.height = `${h}px`;
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const pad = { l: 62, r: 18, t: 16, b: 26 };
    const days = readings.length;
    const xOf = (d) => pad.l + ((d + days + 0.5) / (days + 1.6)) * (w - pad.l - pad.r);
    const yOf = (v) => pad.t + (1 - (v - domain.lo) / (domain.hi - domain.lo)) * (h - pad.t - pad.b);
    geo.current = { yOf, h, pad, inv: (py) => domain.lo + (1 - (py - pad.t) / (h - pad.t - pad.b)) * (domain.hi - domain.lo) };
    const css = getComputedStyle(cv);
    const BONE = css.getPropertyValue('--bone').trim() || '#e9e4d8';
    const SOD = css.getPropertyValue('--sodium').trim() || '#ff5b14';
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    for (let i = 0; i <= 4; i++) {
      const v = domain.lo + ((domain.hi - domain.lo) * i) / 4;
      const y = yOf(v);
      ctx.strokeStyle = 'rgba(233,228,216,0.08)';
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(w - pad.r, y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(233,228,216,0.45)';
      ctx.textAlign = 'right';
      ctx.fillText(ds.fmt(v), pad.l - 8, y);
    }
    ctx.textAlign = 'center';
    const sparse = w < 560;
    readings.forEach((r) => {
      if (sparse && r.day % 2 !== 0) return;
      ctx.fillStyle = 'rgba(233,228,216,0.35)';
      ctx.fillText(dayLabel(r.day), xOf(r.day), h - 10);
    });
    ctx.fillStyle = BONE;
    ctx.fillText('BUGÜN', xOf(0), h - 10);

    const zx = xOf(-0.5);
    const hatch = (y0, y1) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(zx, y0, w - pad.r - zx, y1 - y0);
      ctx.clip();
      ctx.fillStyle = 'rgba(255,91,20,0.07)';
      ctx.fillRect(zx, y0, w - zx, y1 - y0);
      ctx.strokeStyle = 'rgba(255,91,20,0.45)';
      for (let k = -h; k < w; k += 7) {
        ctx.beginPath();
        ctx.moveTo(zx + k, y1);
        ctx.lineTo(zx + k + (y1 - y0), y0);
        ctx.stroke();
      }
      ctx.restore();
    };
    const yLast = yOf(last);
    const yMax = yOf(last + ds.max);
    hatch(yLast, h - pad.b);
    hatch(pad.t, yMax);
    ctx.fillStyle = 'rgba(233,228,216,0.05)';
    ctx.fillRect(zx, yMax, w - pad.r - zx, yLast - yMax);

    ctx.strokeStyle = BONE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    readings.forEach((r, i) => {
      const x = xOf(r.day);
      const y = yOf(r.v);
      if (i === 0) ctx.moveTo(x, y);
      else {
        ctx.lineTo(x, yOf(readings[i - 1].v));
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
    ctx.lineWidth = 1;
    readings.forEach((r) => {
      ctx.fillStyle = '#0b0b0a';
      ctx.strokeStyle = BONE;
      ctx.fillRect(xOf(r.day) - 3, yOf(r.v) - 3, 6, 6);
      ctx.strokeRect(xOf(r.day) - 3, yOf(r.v) - 3, 6, 6);
    });

    const valid = cand >= last && cand - last <= ds.max;
    const cx = xOf(0);
    const cy = yOf(Math.max(domain.lo, Math.min(domain.hi, cand)));
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = valid ? 'rgba(233,228,216,0.6)' : SOD;
    ctx.beginPath();
    ctx.moveTo(xOf(-1), yLast);
    ctx.lineTo(cx, cy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = valid ? BONE : SOD;
    ctx.fillRect(cx - 7, cy - 7, 14, 14);
    ctx.fillStyle = '#0b0b0a';
    ctx.fillRect(cx - 2, cy - 2, 4, 4);
    ctx.fillStyle = valid ? BONE : SOD;
    ctx.textAlign = 'right';
    ctx.fillText(`${ds.fmt(cand)} ${ds.unit}`, cx - 14, cy - 12);
  }, [readings, cand, domain, ds, last]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (wrapRef.current) ro.observe(wrapRef.current);
    document.fonts?.ready?.then(draw);
    return () => ro.disconnect();
  }, [draw]);

  const setFromPointer = (e) => {
    const g = geo.current;
    if (!g) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const v = g.inv(e.clientY - rect.top);
    setCand(Math.round(v / ds.step) * ds.step);
    setVerdict(null);
  };

  const submit = () => {
    const delta = cand - last;
    if (delta < 0) {
      setVerdict({ ok: false, code: '422 SAYAC_KRONOLOJİ İHLALİ', text: `${ds.fmt(cand)} < ${ds.fmt(last)} ${ds.unit} — sayaç geriye alınamaz` });
      bus.emit('anomaly');
    } else if (delta > ds.max) {
      setVerdict({ ok: false, code: 'YÜKSEK GÜNLÜK ARTIŞ UYARISI (1500 KM / 24 SMH)', text: `+${ds.fmt(delta)} ${ds.unit} / 1 gün > ${ds.max} ${ds.unit} eşiği` });
      bus.emit('anomaly');
    } else {
      setVerdict({ ok: true, code: '201 KABUL', text: `+${ds.fmt(delta)} ${ds.unit} · parça ömrü ve TCO eğrisi güncellendi` });
      setReadings((r) => [...r.slice(1).map((x) => ({ ...x, day: x.day - 1 })), { day: -1, v: cand }]);
      setCand(cand + ds.typical);
    }
  };

  const fuelMax = Math.max(...FUEL);
  const base = 31.1;

  return (
    <div className="cc">
      <div className="cc__top">
        <div className="seg" role="radiogroup" aria-label="Sayaç türü">
          {['SMH', 'KM'].map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'is-on' : ''} onClick={() => switchMode(m)}>
              {m}
            </button>
          ))}
        </div>
        <span className="mono cc__asset">{ds.asset}</span>
      </div>
      <div className="cc__plot" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="cc__canvas"
          role="img"
          aria-label={`Sayaç okumaları grafiği, son okuma ${ds.fmt(last)} ${ds.unit}`}
          onPointerDown={(e) => {
            drag.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            setFromPointer(e);
          }}
          onPointerMove={(e) => drag.current && setFromPointer(e)}
          onPointerUp={() => (drag.current = false)}
          onPointerCancel={() => (drag.current = false)}
        />
      </div>
      <div className="cc__legend mono" aria-hidden="true">
        <span>
          <i /> KRONOLOJİ KİLİDİ · &lt; son okuma
        </span>
        <span>
          <i /> GÜNLÜK ARTIŞ UYARISI · &gt; +{ds.max} {ds.unit}/gün
        </span>
      </div>
      <div className="cc__controls">
        <div className="cc__stepper">
          <button type="button" className="btn btn--ghost" aria-label="Azalt" onClick={() => { setCand((c) => c - ds.step * (mode === 'SMH' ? 4 : 10)); setVerdict(null); }}>
            −
          </button>
          <output className="mono cc__val">
            {ds.fmt(cand)} <small>{ds.unit}</small>
          </output>
          <button type="button" className="btn btn--ghost" aria-label="Artır" onClick={() => { setCand((c) => c + ds.step * (mode === 'SMH' ? 4 : 10)); setVerdict(null); }}>
            +
          </button>
        </div>
        <button type="button" className="btn btn--sodium" onClick={submit}>
          OKUMAYI GÖNDER
        </button>
      </div>
      <div className={`cc__verdict mono ${verdict ? (verdict.ok ? 'is-ok' : 'is-bad') : ''}`} aria-live="polite">
        {verdict ? (
          <>
            <b>{verdict.code}</b> {verdict.text}
          </>
        ) : (
          <>Tutamağı sürükleyin ya da ± ile ayarlayın. Son okuma: {ds.fmt(last)} {ds.unit}</>
        )}
      </div>
      <div className="cc__tco">
        <div className="mono cc__tco-h">
          <span>TCO · YAKIT L/SMH · 8 HAFTA</span>
          <span className="cc__flag">SAPMA +%{Math.round(((FUEL[5] - base) / base) * 100)} · H-3</span>
        </div>
        <svg viewBox="0 0 320 54" preserveAspectRatio="none" className="cc__bars" aria-hidden="true">
          <line x1="0" x2="320" y1={54 - (base / fuelMax) * 48} y2={54 - (base / fuelMax) * 48} className="cc__base" />
          {FUEL.map((f, i) => {
            const bh = (f / fuelMax) * 48;
            return <rect key={i} x={i * 40 + 6} y={54 - bh} width="28" height={bh} className={i === 5 ? 'cc__bar is-hot' : 'cc__bar'} />;
          })}
        </svg>
      </div>
    </div>
  );
}
