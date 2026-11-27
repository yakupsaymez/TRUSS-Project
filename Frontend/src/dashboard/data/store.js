import { useSyncExternalStore } from 'react';
import { composeSeed } from './seedOps.js';

/**
 * Tek kaynaklı istemci deposu. Backend bağlandığında `composeSeed()` yerine
 * api.js içindeki GET uç noktalarından gelen yanıtlar `setState` ile yazılır.
 */
let S = null;
const subs = new Set();

export const getState = () => (S ??= composeSeed());

export function setState(fn) {
  S = { ...getState(), ...fn(getState()) };
  subs.forEach((f) => f());
}

const subscribe = (f) => {
  subs.add(f);
  return () => subs.delete(f);
};

/** Seçici yalnız depodaki mevcut referansları döndürmeli (türetilmiş nesne üretmemeli). */
export const useStore = (sel) => useSyncExternalStore(subscribe, () => sel(getState()));
