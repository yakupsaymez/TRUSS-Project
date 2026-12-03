import { scopeAssets } from '../../data/rbac.js';

export const PENDING_QR_KEY = 'truss:pending_qr_arac';
export const PENDING_TTL_MS = 5 * 60 * 1000;

const SAFE_QR_RE = /^[A-Za-z0-9\s_-]{1,32}$/;
const compactPlate = (v) => String(v || '').replace(/[iİıI]/g, 'I').toLocaleUpperCase('tr-TR').replace(/[\s-]+/g, '');

export function consumePendingQrTarget() {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search || '');
    const rawUrl = params.get('qr_arac');
    if (rawUrl) {
      params.delete('qr_arac');
      const rest = params.toString();
      const nextUrl = rest || window.location.hash
        ? `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash || ''}`
        : window.location.pathname;
      window.history.replaceState(null, '', nextUrl);
      try { sessionStorage.removeItem(PENDING_QR_KEY); } catch { /* ignore */ }
      const cleaned = rawUrl.trim().slice(0, 32);
      return SAFE_QR_RE.test(cleaned) ? cleaned : null;
    }
  } catch { /* ignore */ }
  try {
    const stored = sessionStorage.getItem(PENDING_QR_KEY);
    if (!stored) return null;
    sessionStorage.removeItem(PENDING_QR_KEY);
    const parsed = JSON.parse(stored);
    if (!parsed || typeof parsed.q !== 'string' || typeof parsed.ts !== 'number') return null;
    if (Date.now() - parsed.ts > PENDING_TTL_MS) return null;
    const cleaned = parsed.q.trim().slice(0, 32);
    return SAFE_QR_RE.test(cleaned) ? cleaned : null;
  } catch {
    return null;
  }
}

export function clearPwaSessionArtifacts() {
  if (typeof window === 'undefined') return;
  try { sessionStorage.removeItem(PENDING_QR_KEY); } catch { /* ignore */ }
  try { navigator.serviceWorker?.controller?.postMessage({ type: 'TRUSS_CLEAR_SW_CACHE' }); } catch { /* ignore */ }
}

export function resolveScopedQrAsset(query, role, assets = []) {
  const raw = String(query || '').trim();
  if (!raw || !role || !Array.isArray(assets)) return null;
  const norm = raw.replace(/[iİıI]/g, 'I').toUpperCase();
  const plateNorm = compactPlate(raw);
  return (
    scopeAssets(role, assets).find((a) => {
      if (!a) return false;
      if (String(a.id || '').toUpperCase() === norm) return true;
      if (a.arac_id != null && String(a.arac_id) === norm) return true;
      const p = compactPlate(a.plaka || a.kod || '');
      return Boolean(p && plateNorm && p === plateNorm);
    }) || null
  );
}

let deferredPrompt = null;
let appInstalled = false;
let swRegistered = false;
const listeners = new Set();

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone === true || appInstalled);
}

const getSnapshot = () => ({ canPromptInstall: Boolean(deferredPrompt), standalone: isStandalonePwa() });
const notifyListeners = () => { const s = getSnapshot(); listeners.forEach((fn) => fn(s)); };

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; notifyListeners(); });
  window.addEventListener('appinstalled', () => { deferredPrompt = null; appInstalled = true; notifyListeners(); });
}

export function subscribePwaInstallState(cb) {
  listeners.add(cb);
  cb(getSnapshot());
  return () => listeners.delete(cb);
}

export async function triggerPwaInstallPrompt() {
  if (!deferredPrompt) return { outcome: 'unavailable' };
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  await promptEvent.prompt?.();
  const choice = await promptEvent.userChoice;
  notifyListeners();
  return { outcome: choice?.outcome || 'dismissed' };
}

export function registerProductionServiceWorker() {
  if (swRegistered || typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!('serviceWorker' in navigator) || navigator.webdriver || window.location.protocol !== 'https:') return false;
  swRegistered = true;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { swRegistered = false; });
  return true;
}
