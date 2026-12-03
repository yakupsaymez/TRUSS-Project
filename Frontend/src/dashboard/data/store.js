import { useSyncExternalStore } from 'react';
import { createEmptyLiveState } from './liveAdapter.js';

/**
 * Tek kaynaklı canlı istemci deposu (ADR-48: sıfır statik mock geri-düşüşü).
 * Depo her zaman boş canlı kabukla başlar ve yalnız PostgreSQL 16 API yanıtlarıyla doldurulur.
 */
let S = null;
let rejectedMetersByVehicle = {};
const subs = new Set();

const attachRejectedMeters = (assets) =>
  assets.map((a) => {
    const kept = rejectedMetersByVehicle[a.id];
    return kept && kept.length > 0 ? { ...a, reddedilen: kept } : a;
  });

export const getState = () => {
  if (!S) {
    S = { ...createEmptyLiveState(), rejectedMetersByVehicle };
  }
  return S;
};

export function setState(fn) {
  const cur = getState();
  const patch = typeof fn === 'function' ? fn(cur) : fn;
  const nextAssets = Array.isArray(patch?.assets) ? attachRejectedMeters(patch.assets) : undefined;
  S = {
    ...cur,
    ...patch,
    ...(nextAssets ? { assets: nextAssets } : {}),
    rejectedMetersByVehicle,
  };
  subs.forEach((f) => f());
}

export function recordRejectedMeterAttempt(aracId, attempt) {
  if (!aracId || !attempt) return;
  const nextList = [...(rejectedMetersByVehicle[aracId] || []), attempt];
  rejectedMetersByVehicle = { ...rejectedMetersByVehicle, [aracId]: nextList };
  const cur = getState();
  S = {
    ...cur,
    rejectedMetersByVehicle,
    assets: cur.assets.map((x) => (x.id === aracId ? { ...x, reddedilen: nextList } : x)),
  };
  subs.forEach((f) => f());
}

export function resetLiveStore() {
  rejectedMetersByVehicle = {};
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
