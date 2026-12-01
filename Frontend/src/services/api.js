import axios from 'axios';
import toast from 'react-hot-toast';
import idempotencyCoordinator, { isTransientMutationError } from './idempotencyClient.js';

const rawBase = ((typeof import.meta.env !== 'undefined' && import.meta.env.VITE_API_URL) || '').trim();
const API_BASE_URL = rawBase
  ? rawBase.replace(/\/+$/, '')
  : (typeof import.meta.env !== 'undefined' && import.meta.env.DEV ? 'http://localhost:5001/api' : '/api');

const STEP_UP_KEY = 'X-Step-Up-Token';
const api = axios.create({ baseURL: API_BASE_URL, timeout: 20000 });

let lastRequestId = null;
let inFlightStepUpPromise = null;
let isRedirecting = false;

export const getLastRequestId = () => lastRequestId;

function captureRequestId(headers, data) {
  const reqId = headers?.['x-request-id'] || data?.requestId || null;
  if (typeof reqId === 'string' && reqId.trim()) lastRequestId = reqId.trim();
}

const clearStepUpStorage = () => {
  try { if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(STEP_UP_KEY); } catch { /* ignore */ }
};

function readActiveStepUpToken() {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(STEP_UP_KEY);
    if (!raw) return null;
    if (raw.startsWith('st1.')) return raw;
    const parsed = JSON.parse(raw);
    if (!parsed?.token || (parsed.expiresAtMs && parsed.expiresAtMs <= Date.now())) {
      sessionStorage.removeItem(STEP_UP_KEY);
      return null;
    }
    const curUser = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('user') || 'null') : null;
    if (curUser && ((parsed.userId && parsed.userId !== curUser.user_id) || (parsed.orgId && parsed.orgId !== curUser.org_id))) {
      sessionStorage.removeItem(STEP_UP_KEY);
      return null;
    }
    return parsed.token;
  } catch { return null; }
}

function requestSingleFlightStepUp(scope, fallbackError) {
  if (typeof window === 'undefined') return Promise.reject(fallbackError);
  if (inFlightStepUpPromise) return inFlightStepUpPromise;
  let acked = false, settleResolve, settleReject;
  const promise = new Promise((resolve, reject) => { settleResolve = resolve; settleReject = reject; })
    .finally(() => { if (inFlightStepUpPromise === promise) inFlightStepUpPromise = null; });
  inFlightStepUpPromise = promise;
  window.dispatchEvent(new CustomEvent('truss:step-up-required', {
    detail: { scope: scope || 'critical_action', ack: () => { acked = true; }, resolve: settleResolve, reject: (e) => settleReject(e || fallbackError) },
  }));
  if (!acked) { inFlightStepUpPromise = null; settleReject(fallbackError); }
  return promise;
}

const setHdr = (headers, key, val) => {
  if (typeof headers?.set === 'function') headers.set(key, val);
  else if (headers) headers[key] = val;
};

const waitRetry = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) return resolve();
  const t = setTimeout(resolve, ms);
  signal?.addEventListener?.('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

api.interceptors.request.use((config) => {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  const stepUpTok = readActiveStepUpToken();
  if (stepUpTok) setHdr(config.headers, STEP_UP_KEY, stepUpTok);
  const idemKey = idempotencyCoordinator.acquireKey(config);
  if (idemKey) setHdr(config.headers, 'Idempotency-Key', idemKey);
  return config;
});

const AUTH_ENDPOINTS = ['/users/login', '/auth/login', '/users/register', '/auth/register', '/users/logout', '/auth/logout', '/users/settings/password', '/users/settings/account'];

function clearSessionAndRedirect(reason) {
  idempotencyCoordinator.reset();
  clearStepUpStorage();
  try {
    for (const k of ['token', 'user', 'truss.app.rol', 'truss.app.finans']) localStorage.removeItem(k);
    sessionStorage.removeItem('token'); sessionStorage.removeItem('user');
  } catch { /* ignore */ }
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('truss:auth-invalidated', { detail: { reason } }));
  if (window.location.pathname.startsWith('/login')) { isRedirecting = false; return; }
  if (!isRedirecting) {
    isRedirecting = true;
    const query = reason === 'disabled' || reason === 'expired' ? `?reason=${reason}` : '';
    setTimeout(() => {
      isRedirecting = false;
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) window.location.replace(`/login${query}`);
    }, 80);
  }
}

api.interceptors.response.use(
  (response) => {
    captureRequestId(response?.headers, response?.data);
    idempotencyCoordinator.settleSuccess(response?.config);
    return response;
  },
  async (error) => {
    captureRequestId(error.response?.headers, error.response?.data);
    const cfg = error?.config;
    idempotencyCoordinator.settleError(cfg, error);

    if (cfg?._idempotencyKey && !cfg._idempotentRetried && !cfg.signal?.aborted && isTransientMutationError(error)) {
      cfg._idempotentRetried = true;
      await waitRetry(idempotencyCoordinator.retryDelayMs, cfg.signal);
      if (!cfg.signal?.aborted) return api.request(cfg);
    }

    const status = error.response?.status, data = error.response?.data;
    if (status === 401 && !AUTH_ENDPOINTS.some((p) => cfg?.url?.includes(p))) { clearSessionAndRedirect('expired'); return Promise.reject(error); }
    if (status === 403 && data?.code === 'ACCOUNT_DISABLED') { clearSessionAndRedirect('disabled'); return Promise.reject(error); }

    if (status === 403 && data?.code === 'STEP_UP_REQUIRED' && cfg && !cfg._stepUpRetried && !cfg.signal?.aborted) {
      clearStepUpStorage();
      try {
        const elevatedToken = await requestSingleFlightStepUp(data?.scope, error);
        if (elevatedToken && !cfg.signal?.aborted) {
          cfg._stepUpRetried = true;
          delete cfg._idempotencyKey; delete cfg._idempotentAuto; delete cfg._idempotencyFp;
          if (typeof cfg.headers?.delete === 'function') cfg.headers.delete('Idempotency-Key'); else if (cfg.headers) delete cfg.headers['Idempotency-Key'];
          setHdr(cfg.headers, STEP_UP_KEY, elevatedToken);
          return api.request(cfg);
        }
      } catch { return Promise.reject(error); }
    }

    if (status === 403 && !cfg?.silent403) toast.error(data?.message || data?.error || 'Bu işlem için yetkiniz yok.', { id: 'forbidden' });
    return Promise.reject(error);
  }
);

if (typeof window !== 'undefined') {
  const resetAll = () => { idempotencyCoordinator.reset(); clearStepUpStorage(); };
  window.addEventListener('truss:session-cleared', resetAll);
  window.addEventListener('truss:auth-invalidated', resetAll);
}

export default api;
