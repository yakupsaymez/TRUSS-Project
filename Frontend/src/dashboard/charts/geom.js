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
  const k = (r1 - r0) / (d1 - d0 || 1);
  const f = (v) => r0 + (v - d0) * k;
  f.inv = (p) => d0 + (p - r0) / k;
  return f;
}

/** Parçalı doğrusal ölçek (yakın vadeyi büyüten ufuk ekseni). */
export function piecewise(dom, rng) {
  const f = (v) => {
    if (v <= dom[0]) return rng[0];
    for (let i = 1; i < dom.length; i++) if (v <= dom[i]) return rng[i - 1] + ((v - dom[i - 1]) / (dom[i] - dom[i - 1])) * (rng[i] - rng[i - 1]);
    return rng[rng.length - 1];
  };
  f.inv = (p) => {
    if (p <= rng[0]) return dom[0];
    for (let i = 1; i < rng.length; i++) if (p <= rng[i]) return dom[i - 1] + ((p - rng[i - 1]) / (rng[i] - rng[i - 1])) * (dom[i] - dom[i - 1]);
    return dom[dom.length - 1];
  };
  return f;
}

export function niceTicks(min, max, n = 5) {
  const span = max - min || 1;
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const e = raw / mag;
  const step = (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * mag;
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) ticks.push(+v.toFixed(10));
  return { ticks, step, max: Math.ceil(max / step) * step };
}

/** 1px çizgileri piksel ızgarasına oturtur. */
export const px = (v) => Math.round(v) + 0.5;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function localPoint(e, el) {
  const r = el.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
}

/** Eksen etiketi kısaltma (₺ / km). */
export function axisNum(v) {
  if (v >= 1e6) return `${(v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}M`;
  if (v >= 1e3) return `${(v / 1e3).toLocaleString('tr-TR', { maximumFractionDigits: 0 })}B`;
  return v.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
}
