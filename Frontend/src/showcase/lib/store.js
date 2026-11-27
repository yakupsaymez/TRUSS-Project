/**
 * Paylaşılan, React dışı mutable durum + minimal olay veri yolu.
 * WebGL döngüsü (60fps) React render'ı tetiklemeden buradan okur/yazar.
 */
const listeners = new Map();

export const bus = {
  on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => listeners.get(type)?.delete(fn);
  },
  emit(type, data) {
    listeners.get(type)?.forEach((fn) => fn(data));
  },
};

export const state = {
  route: 'home',
  lenis: null,
  scroll: 0,
  velocity: 0,
  story: 0,
  chapter: 0,
  tops: [],
  scrollMax: 1,
  mouse: { x: 0, y: 0, px: -100, py: -100, active: false },
  pointerDown: false,
  fps: 60,
  hud: null,
  reducedMotion:
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches,
};

/** Bölüm üst konumlarını belge koordinatında ölçer. */
export function measureSections() {
  const els = [...document.querySelectorAll('[data-story]')];
  const y = window.scrollY;
  state.tops = els.map((el) => el.getBoundingClientRect().top + y);
  state.scrollMax = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
}

/** Kaydırma konumunu sürekli hikâye koordinatına (0..N) çevirir. */
export function storyAt(y) {
  const t = state.tops;
  if (!t.length) return 0;
  if (y <= t[0]) return 0;
  for (let i = 0; i < t.length - 1; i++) {
    let end = t[i + 1];
    if (i === t.length - 2) end = Math.min(end, state.scrollMax);
    if (y < end) return i + Math.min(1, (y - t[i]) / Math.max(1, end - t[i]));
  }
  return t.length - 1;
}

export function scrollToId(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (state.lenis) state.lenis.scrollTo(el, { duration: 1.8 });
  else el.scrollIntoView({ behavior: 'smooth' });
}
