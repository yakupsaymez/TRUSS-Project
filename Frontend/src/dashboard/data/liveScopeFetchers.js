import api from '@/services/api';
import { DATA_SCOPES } from '@/utils/dataEvents';
import { resolveHasFinanceAccess } from './liveAdapter.js';
import { adaptWorkOrders, parseNumericId } from './liveOpsAdapter.js';
import { todayISO } from './format.js';

export const DEFAULT_MOVEMENT_LIMIT = 250;
export const DEFAULT_WO_LIMIT = 100;
export const DEFAULT_FEEDBACK_LIMIT = 100;

export function isAbortError(err) {
  return Boolean(err && (err.name === 'CanceledError' || err.name === 'AbortError' || err.code === 'ERR_CANCELED'));
}

export function buildLiveLoadError(err) {
  const status = err?.response?.status || 503;
  const data = err?.response?.data || {};
  const code =
    data.code ||
    (status === 429 ? 'RATE_LIMITED' : status >= 500 ? 'SERVER_ERROR' : 'NETWORK_ERROR');
  const message =
    data.message ||
    (status === 429
      ? 'İstek sınırı aşıldı (429). Lütfen birkaç saniye bekleyip yeniden deneyin.'
      : 'Canlı filo verileri yüklenemedi. Sunucu bağlantısını kontrol edip yeniden deneyin.');
  return { status, code, message };
}

async function getSlice(url, cfg, { allowForbidden = false, withTotal = false } = {}) {
  try {
    const res = await api.get(url, cfg);
    if (!withTotal) return res.data;
    const rawTotal = res.headers?.['x-total-count'];
    const rows = Array.isArray(res.data)
      ? res.data
      : (res.data?.kayitlar || res.data?.yakitlar || res.data?.bakimlar || []);
    const total = rawTotal != null && Number.isFinite(Number(rawTotal)) ? Number(rawTotal) : rows.length;
    return { rows, total };
  } catch (err) {
    if (isAbortError(err)) throw err;
    const status = err?.response?.status;
    const code = err?.response?.data?.code;
    if (status === 401 || (status === 403 && code === 'ACCOUNT_DISABLED')) throw err;
    if (allowForbidden && status === 403) {
      return withTotal ? { rows: [], total: 0 } : null;
    }
    throw err;
  }
}

export function createEmptyRawCache() {
  return {
    araclar: [],
    yakitlar: [],
    yakitToplam: 0,
    bakimlar: [],
    bakimToplam: 0,
    parcalar: [],
    zimmetler: [],
    isEmirleri: [],
    isEmirleriToplam: 0,
    geriBildirimler: [],
    geriBildirimToplam: 0,
    bildirimler: [],
    aksiyonMerkezi: null,
    notifSettings: null,
    denetimOnizleme: null,
    anomaliler: [],
    ekipUsers: [],
    organization: null,
    genelOzet: null,
    aylikTrend: [],
    butceOzeti: null,
  };
}

function getRoleGates(user) {
  const role = user?.role || user?.rol || 'DRIVER';
  const isMgr = role === 'SYSTEM_ADMIN' || role === 'FLEET_MANAGER';
  const canFin = resolveHasFinanceAccess(user);
  return { role, isMgr, canFin };
}

const dedupeBy = (prev, next, keyFn) => {
  const seen = new Set(prev.map(keyFn));
  const out = [...prev];
  for (const r of next) {
    const k = keyFn(r);
    if (!seen.has(k)) { seen.add(k); out.push(r); }
  }
  return out;
};

async function loadAraclar(cache, cfg) {
  const d = await getSlice('/araclar?arsiv=dahil', cfg);
  cache.araclar = d?.araclar || [];
}

async function loadYakitlar(cache, cfg) {
  const limit = Math.max(DEFAULT_MOVEMENT_LIMIT, cache.yakitlar?.length || 0);
  const { rows, total } = await getSlice(`/yakitlar?limit=${limit}&offset=0`, cfg, { withTotal: true });
  cache.yakitlar = rows;
  cache.yakitToplam = total;
}

async function loadBakimlar(cache, cfg) {
  const limit = Math.max(DEFAULT_MOVEMENT_LIMIT, cache.bakimlar?.length || 0);
  const { rows, total } = await getSlice(`/bakimlar?limit=${limit}&offset=0`, cfg, { withTotal: true });
  cache.bakimlar = rows;
  cache.bakimToplam = total;
}

async function loadParcalar(cache, cfg) {
  const d = await getSlice('/parcalar', cfg);
  cache.parcalar = d?.parcalar || [];
}

async function loadZimmetler(cache, cfg) {
  const d = await getSlice('/zimmetler', cfg, { allowForbidden: true });
  cache.zimmetler = d?.zimmetler || [];
}

async function loadIsEmirleri(cache, cfg) {
  const d = await getSlice(`/is-emirleri?limit=${DEFAULT_WO_LIMIT}&offset=0`, cfg);
  cache.isEmirleri = d?.is_emirleri || [];
  cache.isEmirleriToplam = Number(d?.toplam ?? cache.isEmirleri.length);
}

async function loadGeriBildirimler(cache, cfg) {
  const d = await getSlice(`/geri-bildirim?limit=${DEFAULT_FEEDBACK_LIMIT}&offset=0`, cfg);
  cache.geriBildirimler = d?.geri_bildirimler || d?.kayitlar || [];
  cache.geriBildirimToplam = Number(d?.toplam ?? cache.geriBildirimler.length);
}

async function loadBildirimler(cache, cfg) {
  const [d, act] = await Promise.all([
    getSlice('/bildirimler?limit=30', cfg),
    getSlice('/bildirimler/aksiyon-merkezi', cfg, { allowForbidden: true }),
  ]);
  cache.bildirimler = d?.bildirimler || [];
  cache.aksiyonMerkezi = act || null;
}

async function loadFinansAnalytics(cache, cfg, gates) {
  if (!gates.canFin) {
    cache.anomaliler = [];
    cache.genelOzet = null;
    cache.aylikTrend = [];
    cache.butceOzeti = null;
    return;
  }
  const tasks = [
    getSlice('/yakitlar/anomaliler?durum=tumu&limit=200', cfg, { allowForbidden: true }).then((d) => {
      cache.anomaliler = d?.anomaliler || [];
    }),
  ];
  if (gates.isMgr) {
    tasks.push(
      getSlice('/raporlar/genel-ozet', cfg, { allowForbidden: true }).then((d) => { cache.genelOzet = d || null; }),
      getSlice('/raporlar/aylik-trend?ay=12', cfg, { allowForbidden: true }).then((d) => { cache.aylikTrend = Array.isArray(d) ? d : []; }),
      getSlice('/raporlar/butce?arsiv_dahil=false', cfg, { allowForbidden: true }).then((d) => { cache.butceOzeti = d || null; })
    );
  } else {
    cache.genelOzet = null;
    cache.aylikTrend = [];
    cache.butceOzeti = null;
  }
  await Promise.all(tasks);
}

async function loadAdminTeam(cache, cfg, gates) {
  if (!gates.isMgr) { cache.ekipUsers = []; return; }
  const d = await getSlice('/admin/users', cfg, { allowForbidden: true });
  cache.ekipUsers = d?.users || [];
}

async function loadAdminOrg(cache, cfg, gates) {
  if (!gates.isMgr) { cache.organization = null; return; }
  const d = await getSlice('/admin/organization', cfg, { allowForbidden: true });
  cache.organization = d?.organization || null;
}

async function loadNotifSettings(cache, cfg) {
  const d = await getSlice('/users/settings/notifications', cfg, { allowForbidden: true });
  cache.notifSettings = d?.bildirim_tercihleri || d?.user?.bildirim_tercihleri || null;
}

async function loadAuditPreview(cache, cfg, gates) {
  if (gates.role !== 'SYSTEM_ADMIN') { cache.denetimOnizleme = null; return; }
  const d = await getSlice('/denetim-kayitlari?limit=15&offset=0', cfg, { allowForbidden: true });
  cache.denetimOnizleme = d || null;
}

export async function appendNextRawPage(kind, cache, cfg = { silent403: true }) {
  if (kind === 'movements') {
    const tasks = [];
    if (cache.yakitToplam > cache.yakitlar.length) {
      tasks.push(getSlice(`/yakitlar?limit=${DEFAULT_MOVEMENT_LIMIT}&offset=${cache.yakitlar.length}`, cfg, { withTotal: true }).then(({ rows, total }) => {
        cache.yakitlar = dedupeBy(cache.yakitlar, rows, (r) => Number(r.yakit_id));
        cache.yakitToplam = total;
      }));
    }
    if (cache.bakimToplam > cache.bakimlar.length) {
      tasks.push(getSlice(`/bakimlar?limit=${DEFAULT_MOVEMENT_LIMIT}&offset=${cache.bakimlar.length}`, cfg, { withTotal: true }).then(({ rows, total }) => {
        cache.bakimlar = dedupeBy(cache.bakimlar, rows, (r) => Number(r.bakim_id));
        cache.bakimToplam = total;
      }));
    }
    await Promise.all(tasks);
  } else if (kind === 'workorders') {
    const d = await getSlice(`/is-emirleri?limit=${DEFAULT_WO_LIMIT}&offset=${cache.isEmirleri.length}`, cfg);
    cache.isEmirleri = dedupeBy(cache.isEmirleri, d?.is_emirleri || [], (r) => Number(r.is_emri_id));
    cache.isEmirleriToplam = Number(d?.toplam ?? cache.isEmirleri.length);
  } else if (kind === 'feedbacks') {
    const d = await getSlice(`/geri-bildirim?limit=${DEFAULT_FEEDBACK_LIMIT}&offset=${cache.geriBildirimler.length}`, cfg);
    cache.geriBildirimler = dedupeBy(cache.geriBildirimler, d?.geri_bildirimler || [], (r) => Number(r.id));
    cache.geriBildirimToplam = Number(d?.toplam ?? cache.geriBildirimler.length);
  }
}

export async function fetchSingleWorkOrderLive(idOrCode, { fin = false, today = todayISO() } = {}, signal) {
  const numId = parseNumericId(idOrCode);
  if (!numId) return null;
  try {
    const { data } = await api.get(`/is-emirleri/${numId}`, { signal, silent403: true });
    return data?.is_emri ? adaptWorkOrders([data.is_emri], { fin, today })[0] || null : null;
  } catch {
    return null;
  }
}

export const SCOPE_FETCHERS = Object.freeze({
  ALL: (c, cfg, g) => Promise.all([
    loadAraclar(c, cfg), loadYakitlar(c, cfg), loadBakimlar(c, cfg), loadParcalar(c, cfg),
    loadZimmetler(c, cfg), loadIsEmirleri(c, cfg), loadGeriBildirimler(c, cfg), loadBildirimler(c, cfg),
    loadFinansAnalytics(c, cfg, g), loadAdminTeam(c, cfg, g), loadAdminOrg(c, cfg, g),
    loadNotifSettings(c, cfg), loadAuditPreview(c, cfg, g),
  ]),
  [DATA_SCOPES.PROFILE]: (c, cfg, g) => loadAuditPreview(c, cfg, g),
  [DATA_SCOPES.DOCUMENT]: (c, cfg, g) => Promise.all([loadBildirimler(c, cfg), loadAuditPreview(c, cfg, g)]),
  [DATA_SCOPES.NOTIFICATION]: (c, cfg) => loadBildirimler(c, cfg),
  [DATA_SCOPES.SUPPORT]: (c, cfg, g) => Promise.all([loadGeriBildirimler(c, cfg), loadAuditPreview(c, cfg, g)]),
  [DATA_SCOPES.ORG]: (c, cfg, g) => Promise.all([loadAdminOrg(c, cfg, g), loadAuditPreview(c, cfg, g)]),
  [DATA_SCOPES.TEAM]: (c, cfg, g) => Promise.all([loadAdminTeam(c, cfg, g), loadAraclar(c, cfg), loadZimmetler(c, cfg), loadAuditPreview(c, cfg, g)]),
  [DATA_SCOPES.HANDOVER]: (c, cfg, g) => Promise.all([loadZimmetler(c, cfg), loadAraclar(c, cfg), loadIsEmirleri(c, cfg), loadAdminTeam(c, cfg, g), loadBildirimler(c, cfg), loadAuditPreview(c, cfg, g)]),
  [DATA_SCOPES.COMPONENT]: (c, cfg, g) => Promise.all([loadParcalar(c, cfg), loadAraclar(c, cfg), loadBildirimler(c, cfg), loadAuditPreview(c, cfg, g)]),
  [DATA_SCOPES.WORK_ORDER]: (c, cfg, g) => Promise.all([loadIsEmirleri(c, cfg), loadAraclar(c, cfg), loadBakimlar(c, cfg), loadParcalar(c, cfg), loadFinansAnalytics(c, cfg, g), loadBildirimler(c, cfg), loadAuditPreview(c, cfg, g)]),
  [DATA_SCOPES.MOVEMENT]: (c, cfg, g, detail) =>
    detail?.entity === 'yakit'
      ? Promise.all([loadYakitlar(c, cfg), loadAraclar(c, cfg), loadFinansAnalytics(c, cfg, g), loadBildirimler(c, cfg), loadAuditPreview(c, cfg, g)])
      : Promise.all([loadYakitlar(c, cfg), loadBakimlar(c, cfg), loadAraclar(c, cfg), loadParcalar(c, cfg), loadFinansAnalytics(c, cfg, g), loadBildirimler(c, cfg), loadAuditPreview(c, cfg, g)]),
  [DATA_SCOPES.FUEL_ANOMALY]: (c, cfg, g) => Promise.all([loadFinansAnalytics(c, cfg, g), loadBildirimler(c, cfg), loadAuditPreview(c, cfg, g)]),
  [DATA_SCOPES.BUDGET]: (c, cfg, g) => Promise.all([loadFinansAnalytics(c, cfg, g), loadBildirimler(c, cfg), loadAuditPreview(c, cfg, g)]),
  [DATA_SCOPES.VEHICLE]: (c, cfg, g) => Promise.all([loadAraclar(c, cfg), loadParcalar(c, cfg), loadZimmetler(c, cfg), loadIsEmirleri(c, cfg), loadFinansAnalytics(c, cfg, g), loadBildirimler(c, cfg), loadAuditPreview(c, cfg, g)]),
});

export async function runScopedLiveFetch(scope, rawCache, user, signal, detail = null) {
  const gates = getRoleGates(user);
  const cfg = { signal, silent403: true };
  const fn = SCOPE_FETCHERS[scope] || SCOPE_FETCHERS.ALL;
  await fn(rawCache, cfg, gates, detail);
  return rawCache;
}
