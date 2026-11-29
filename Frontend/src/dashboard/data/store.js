import { useSyncExternalStore } from 'react';
import { createEmptyLiveState } from './liveAdapter.js';

/**
 * Tek kaynaklı canlı istemci deposu (ADR-48: sıfır statik mock geri-düşüşü).
 * Depo her zaman boş canlı kabukla başlar ve yalnız PostgreSQL 16 API yanıtlarıyla doldurulur.
 */
let S = null;
const subs = new Set();

export const getState = () => {
  if (!S) {
    S = createEmptyLiveState();
  }
  return S;
};

export function setState(fn) {
  const cur = getState();
  const patch = typeof fn === 'function' ? fn(cur) : fn;
  S = { ...cur, ...patch };
  subs.forEach((f) => f());
}

export function resetLiveStore() {
  S = null;
  subs.forEach((f) => f());
}

if (typeof window !== 'undefined') {
  const clearOnAuthExit = () => resetLiveStore();
  window.addEventListener('truss:auth-invalidated', clearOnAuthExit);
  window.addEventListener('truss:session-cleared', clearOnAuthExit);
}

export const subscribeStore = (f) => {
  subs.add(f);
  return () => subs.delete(f);
};

/** Seçici yalnız depodaki mevcut referansları döndürmeli (türetilmiş nesne üretmemeli). */
export const useStore = (sel) => useSyncExternalStore(subscribeStore, () => sel(getState()));
