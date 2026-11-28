import { useLayoutEffect, useState } from 'react';

/** Kapsayıcı genişliğini piksel hassasiyetinde izler (SVG'yi viewBox ile esnetmek yerine gerçek pikselde çizeriz). */
export function useSize(ref) {
  const [s, setS] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      const h = Math.round(e.contentRect.height);
      setS((p) => (p.w === w && p.h === h ? p : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return s;
}

export function lin(d0, d1, r0, r1) {
  const a0 = Number.isFinite(d0) ? d0 : 0;
  const a1 = Number.isFinite(d1) ? d1 : a0 + 1;
  const b0 = Number.isFinite(r0) ? r0 : 0;
  const b1 = Number.isFinite(r1) ? r1 : b0;
  const denom = a1 - a0;
  const k = Number.isFinite(denom) && denom !== 0 ? (b1 - b0) / denom : 0;
  const f = (v) => (Number.isFinite(v) ? b0 + (v - a0) * k : b0);
  f.inv = (p) => (Number.isFinite(p) && k !== 0 ? a0 + (p - b0) / k : a0);
  return f;
}

/** Parçalı doğrusal ölçek (yakın vadeyi büyüten ufuk ekseni). */
export function piecewise(dom, rng) {
  const f = (v) => {
    if (!Number.isFinite(v) || v <= dom[0]) return rng[0];
    for (let i = 1; i < dom.length; i++) {
      if (v <= dom[i]) {
        const span = dom[i] - dom[i - 1] || 1;
        return rng[i - 1] + ((v - dom[i - 1]) / span) * (rng[i] - rng[i - 1]);
      }
    }
    return rng[rng.length - 1];
  };
  f.inv = (p) => {
    if (!Number.isFinite(p) || p <= rng[0]) return dom[0];
    for (let i = 1; i < rng.length; i++) {
      if (p <= rng[i]) {
        const span = rng[i] - rng[i - 1] || 1;
        return dom[i - 1] + ((p - rng[i - 1]) / span) * (dom[i] - dom[i - 1]);
      }
    }
    return dom[dom.length - 1];
  };
  return f;
}

export function niceTicks(min, max, n = 5) {
  const safeMin = Number.isFinite(min) ? min : 0;
  const safeMax = Number.isFinite(max) && max > safeMin ? max : safeMin + 1;
  const span = safeMax - safeMin || 1;
  const raw = span / Math.max(1, n);
  const mag = 10 ** Math.floor(Math.log10(Math.max(1e-9, raw)));
  const e = raw / mag;
  const step = (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * mag;
  const ticks = [];
  for (let v = Math.ceil(safeMin / step) * step; v <= safeMax + step * 1e-6 && ticks.length < 32; v += step) {
    ticks.push(+v.toFixed(10));
  }
  if (!ticks.length) ticks.push(+safeMin.toFixed(10));
  return { ticks, step, max: Math.ceil(safeMax / step) * step };
}

/** 1px çizgileri piksel ızgarasına oturtur (NaN zırhlı). */
export const px = (v) => (Number.isFinite(v) ? Math.round(v) + 0.5 : 0.5);
export const clamp = (v, a, b) => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : a);

export function localPoint(e, el) {
  const r = el.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
}

/** Eksen etiketi kısaltma (₺ / km). */
export function axisNum(v) {
  if (!Number.isFinite(v)) return '0';
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}M`;
  if (Math.abs(v) >= 1e3) return `${(v / 1e3).toLocaleString('tr-TR', { maximumFractionDigits: 0 })}B`;
  return v.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
}
