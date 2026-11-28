import { useSyncExternalStore } from 'react';
import { composeSeed } from './seedOps.js';
import { createEmptyLiveState } from './liveAdapter.js';

/**
 * Tek kaynaklı istemci deposu. Gerçek JWT oturumu mevcutsa boş canlı kabukla başlar
 * ve PostgreSQL 16 API uçlarından gelen yanıtlarla `setState` üzerinden doldurulur.
 */
let S = null;
const subs = new Set();

const hasBrowserToken = () => {
  try {
    return typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('token'));
  } catch {
    return false;
  }
};

export const getState = () => {
  if (!S) {
    S = hasBrowserToken() ? createEmptyLiveState() : composeSeed();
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

const subscribe = (f) => {
  subs.add(f);
  return () => subs.delete(f);
};

/** Seçici yalnız depodaki mevcut referansları döndürmeli (türetilmiş nesne üretmemeli). */
export const useStore = (sel) => useSyncExternalStore(subscribe, () => sel(getState()));
