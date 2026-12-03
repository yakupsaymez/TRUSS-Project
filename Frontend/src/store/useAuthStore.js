import { create } from 'zustand';
import authService from '@/services/authService';

const TOKEN_KEY = 'token';
const USER_KEY = 'user';

const readUser = () => {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY)) || null;
  } catch {
    return null;
  }
};

const isUserChanged = (prev, next) => {
  if (!prev || !next) return prev !== next;
  const scalarKeys = [
    'user_id', 'ad_soyad', 'email', 'telefon',
    'email_bildirim_aktif', 'sms_bildirim_aktif', 'sms_gateway_ready',
    'org_id', 'org_unvan', 'org_vergi_no', 'org_fatura_eposta', 'org_adres', 'org_aktif',
    'role', 'aktif_mi', 'token_version', 'hasFinanceAccess',
  ];
  for (const k of scalarKeys) {
    if ((prev[k] ?? null) !== (next[k] ?? null)) return true;
  }
  if (JSON.stringify(prev.bildirim_tercihleri ?? null) !== JSON.stringify(next.bildirim_tercihleri ?? null)) {
    return true;
  }
  const a = prev.yetkiler && typeof prev.yetkiler === 'object' ? prev.yetkiler : {};
  const b = next.yetkiler && typeof next.yetkiler === 'object' ? next.yetkiler : {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (a[k] !== b[k]) return true;
  }
  return false;
};

let refreshInFlight = null;

const clearStorage = () => {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem('truss.app.rol');
    localStorage.removeItem('truss.app.finans');
    localStorage.removeItem('truss_outbox_count');
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
    sessionStorage.removeItem('X-Step-Up-Token');
    globalThis.indexedDB?.deleteDatabase?.('truss_field_outbox_v1');
  } catch {
    /* storage unavailable */
  }
};

const useAuthStore = create((set, get) => ({
  token: typeof localStorage !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null,
  user: typeof localStorage !== 'undefined' ? readUser() : null,
  isAuthenticated: Boolean(typeof localStorage !== 'undefined' && localStorage.getItem(TOKEN_KEY)),
  lastExitReason: null,

  setSession: (token, user) => {
    const prev = get().user;
    if (prev && (prev.org_id !== user?.org_id || prev.user_id !== user?.user_id)) {
      try { localStorage.removeItem('truss_outbox_count'); sessionStorage.removeItem('X-Step-Up-Token'); globalThis.indexedDB?.deleteDatabase?.('truss_field_outbox_v1'); } catch { /* ignore */ }
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('truss:session-cleared', { detail: { reason: 'tenant-switch' } }));
    }
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user || null));
    set({ token, user: user || null, isAuthenticated: true, lastExitReason: null });
  },

  setUser: (nextUser) => {
    if (!nextUser || typeof nextUser !== 'object') return;
    if (isUserChanged(get().user, nextUser)) {
      localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
      set({ user: nextUser });
    }
  },

  patchUser: (partial) => {
    if (!partial || typeof partial !== 'object') return;
    const cur = get().user || {};
    const nextUser = { ...cur, ...partial };
    localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    set({ user: nextUser });
  },

  clearLocalSession: (reason = 'logout') => {
    clearStorage();
    set({ token: null, user: null, isAuthenticated: false, lastExitReason: reason || 'logout' });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('truss:session-cleared', { detail: { reason: reason || 'logout' } }));
    }
  },

  login: async (credentials) => {
    const data = await authService.login(credentials);
    if (!data?.token) {
      throw new Error('Sunucudan token alınamadı.');
    }
    useAuthStore.getState().setSession(data.token, data.user);
    return data;
  },

  register: async (payload) => {
    const data = await authService.register(payload);
    if (!data?.token || !data?.user) {
      throw new Error('Kayıt oturumu başlatılamadı.');
    }
    useAuthStore.getState().setSession(data.token, data.user);
    return data;
  },

  refreshUser: async () => {
    const curToken = get().token || (typeof localStorage !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null);
    if (!curToken) return { ok: false, reason: 'missing' };
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
      try {
        const data = await authService.getMe();
        const nextUser = data?.user;
        if (!nextUser || typeof nextUser !== 'object') return { ok: false, reason: 'invalid' };
        if (isUserChanged(get().user, nextUser) || !get().isAuthenticated) {
          localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
          set({ token: curToken, user: nextUser, isAuthenticated: true });
        }
        return { ok: true, user: nextUser };
      } catch (err) {
        const status = err?.response?.status;
        const code = err?.response?.data?.code;
        if (status === 401 || (status === 403 && code === 'ACCOUNT_DISABLED')) {
          get().clearLocalSession(status === 403 ? 'disabled' : 'expired');
          return { ok: false, status, code, reason: status === 403 ? 'disabled' : 'expired' };
        }
        return {
          ok: false,
          status: status || 503,
          code: code || (status === 429 ? 'RATE_LIMITED' : 'NETWORK_ERROR'),
          message: err?.response?.data?.message || 'Sunucu oturum doğrulaması tamamlanamadı.',
          reason: 'network',
        };
      } finally {
        refreshInFlight = null;
      }
    })();
    return refreshInFlight;
  },

  logout: async () => {
    const hadToken = Boolean(get().token || (typeof localStorage !== 'undefined' && localStorage.getItem(TOKEN_KEY)));
    get().clearLocalSession('logout');
    if (hadToken) {
      await authService.logout().catch(() => null);
    }
  },
}));

globalThis.__TRUSS_AUTH_STORE__ = useAuthStore;

if (typeof window !== 'undefined') {
  window.addEventListener('truss:auth-invalidated', (ev) => {
    useAuthStore.getState().clearLocalSession(ev?.detail?.reason || 'expired');
  });
}

export default useAuthStore;
