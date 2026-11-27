import { useEffect, useLayoutEffect, useRef } from 'react';
import { createStage } from '../showcase/gl/Stage.js';
import { state } from '../showcase/lib/store.js';

const STORY_BY_VIEW = {
  '': 2.0,
  filo: 1.88,
  harita: 2.42,
  hareketler: 2.06,
  parcalar: 2.18,
  'is-emirleri': 2.3,
  takvim: 2.12,
  ekip: 1.92,
  talepler: 2.24,
  ayarlar: 1.96,
};

const SPAN = 1000;

function applyCommandStory(viewKey) {
  const target = STORY_BY_VIEW[viewKey] ?? 2.0;
  const clamped = Math.min(5.999, Math.max(1.001, target));
  const idx = Math.floor(clamped);
  const frac = clamped - idx;
  const y = typeof window !== 'undefined' ? window.scrollY || 0 : 0;
  const tops = new Array(7);
  for (let k = 0; k < 7; k += 1) {
    if (k < idx) tops[k] = y - 10000 + k * 100;
    else if (k === idx) tops[k] = y - frac * SPAN;
    else if (k === idx + 1) tops[k] = y + (1 - frac) * SPAN;
    else tops[k] = y + 2000 + k * 1000;
  }
  state.scrollMax = y + 100000;
  state.tops = tops;
}

/**
 * `/app/*` komuta sahnesi: mühürlü `showcase/gl/Stage.js` motorunu tek byte değiştirmeden
 * salt-okunur import ile çalıştırır. Lenis kullanılmaz; sekme geçişlerinde `Stage`'in kendi
 * Catmull-Rom + sönümlü kamera interpolasyonu (`02 // KRONOLOJİ` sodyum kiriş pozu çevresinde)
 * yumuşak mikro-geçiş yapar. Unmount anında RAF ve WebGL kaynakları `stage.dispose()` ile temizlenir.
 */
export default function CommandStage({ viewKey = '' }) {
  const canvasRef = useRef(null);
  const viewKeyRef = useRef(viewKey);
  viewKeyRef.current = viewKey;

  useLayoutEffect(() => {
    state.route = 'app';
    state.lenis = null;
    state.velocity = 0;
    state.hud = null;
    applyCommandStory(viewKeyRef.current);

    const canvas = canvasRef.current;
    const stage = canvas ? createStage(canvas) : null;

    return () => {
      stage?.dispose();
      state.tops = [];
      state.scrollMax = 1;
      state.velocity = 0;
      state.pointerDown = false;
      state.hud = null;
      document.documentElement.classList.remove('no-webgl');
    };
  }, []);

  useEffect(() => {
    applyCommandStory(viewKey);
  }, [viewKey]);

  return (
    <div className="command-stage stage" aria-hidden="true">
      <canvas ref={canvasRef} className="gl command-stage__canvas" />
      <div className="gl-fallback command-stage__fallback" />
      <div className="vignette command-stage__vignette" />
      <div className="grain command-stage__grain" />
    </div>
  );
}
