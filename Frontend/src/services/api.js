import axios from 'axios';
import toast from 'react-hot-toast';
import idempotencyCoordinator, { isTransientMutationError } from './idempotencyClient.js';

const rawBase = ((typeof import.meta.env !== 'undefined' && import.meta.env.VITE_API_URL) || '').trim();
const API_BASE_URL = rawBase
    ? rawBase.replace(/\/+$/, '')
    : (typeof import.meta.env !== 'undefined' && import.meta.env.DEV ? 'http://localhost:5001/api' : '/api');

const api = axios.create({
    baseURL: API_BASE_URL,
    timeout: 20000,
});

let lastRequestId = null;

export function getLastRequestId() {
    return lastRequestId;
}

function captureRequestId(headers, data) {
    const reqId = headers?.['x-request-id'] || data?.requestId || null;
    if (typeof reqId === 'string' && reqId.trim()) {
        lastRequestId = reqId.trim();
    }
}

const waitRetry = (ms, signal) => new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener?.('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

// 1. İSTEK (REQUEST) MÜFETTİŞİ: Giden her isteğe Bearer token ve uygun mutasyonlara Idempotency-Key ekler.
api.interceptors.request.use((config) => {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
    }
    const idemKey = idempotencyCoordinator.acquireKey(config);
    if (idemKey) {
        if (typeof config.headers?.set === 'function') config.headers.set('Idempotency-Key', idemKey);
        else config.headers['Idempotency-Key'] = idemKey;
    }
    return config;
});

const AUTH_ENDPOINTS = [
    '/users/login',
    '/auth/login',
    '/users/register',
    '/auth/register',
    '/users/logout',
    '/auth/logout',
    '/users/settings/password',
    '/users/settings/account',
];

// Aynı anda birden fazla 401/ACCOUNT_DISABLED gelirse yalnızca TEK yönlendirme yapılır.
let isRedirecting = false;

function clearSessionAndRedirect(reason) {
    idempotencyCoordinator.reset();
    try {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('truss.app.rol');
        localStorage.removeItem('truss.app.finans');
        sessionStorage.removeItem('token');
        sessionStorage.removeItem('user');
    } catch {
        /* storage unavailable */
    }
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('truss:auth-invalidated', { detail: { reason } }));
    }
    if (typeof window === 'undefined') return;

    const isOnLogin = window.location.pathname.startsWith('/login');
    if (isOnLogin) {
        isRedirecting = false;
        return;
    }
    if (!isRedirecting) {
        isRedirecting = true;
        const query = reason === 'disabled' || reason === 'expired' ? `?reason=${reason}` : '';
        setTimeout(() => {
            isRedirecting = false;
            if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
                window.location.replace(`/login${query}`);
            }
        }, 80);
    }
}

// 2. CEVAP (RESPONSE) MÜFETTİŞİ: Gelen cevapları denetler ve 3G/4G geçici ağ kopmalarını kurtarır.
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

        const status = error.response?.status;
        const data = error.response?.data;
        const isAuthEndpoint = AUTH_ENDPOINTS.some((path) => error.config?.url?.includes(path));

        // 401 = oturum geçersiz. Login/Register'daki 401 "hatalı şifre" demektir; forma iletilir.
        if (status === 401 && !isAuthEndpoint) {
            clearSessionAndRedirect('expired');
            return Promise.reject(error);
        }

        // 403 ACCOUNT_DISABLED = hesap devre dışı bırakıldı; oturumu temizle ve girişe yönlendir.
        if (status === 403 && data?.code === 'ACCOUNT_DISABLED') {
            clearSessionAndRedirect('disabled');
            return Promise.reject(error);
        }

        // 403 = yetki yok. Oturuma DOKUNMA; yalnızca kullanıcıyı bilgilendir.
        if (status === 403 && !error.config?.silent403) {
            toast.error(data?.message || 'Bu işlem için yetkiniz yok.', { id: 'forbidden' });
        }

        return Promise.reject(error);
    }
);

if (typeof window !== 'undefined') {
    window.addEventListener('truss:session-cleared', () => idempotencyCoordinator.reset());
    window.addEventListener('truss:auth-invalidated', () => idempotencyCoordinator.reset());
}

export default api;
