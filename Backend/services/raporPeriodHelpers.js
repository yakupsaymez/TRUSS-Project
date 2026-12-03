const AppError = require('../utils/AppError');
const { bugunTR, tarihStr, gunEkleTR, gunFarkiTR } = require('../utils/dateUtils');

const DONEM_CODE_DAYS = Object.freeze({
  '30G': 30,
  '90G': 90,
  '6A': 180,
  '12A': 365,
});

const ALLOWED_DONEM_GUN = new Set([30, 90, 180, 365]);

const parseArsivDahil = (raw) => {
  if (raw === true || raw === 1) return true;
  const s = String(raw ?? '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'evet';
};

const resolveActorHasFinance = (actor) => {
  if (!actor) return false;
  if (actor.role === 'SYSTEM_ADMIN') return true;
  if (typeof actor.hasFinanceAccess === 'boolean') return actor.hasFinanceAccess;
  if (actor.yetkiler && typeof actor.yetkiler === 'object' && !Array.isArray(actor.yetkiler)) {
    if (actor.yetkiler.finans === true) return true;
    if (actor.role === 'FLEET_MANAGER' && actor.yetkiler.finans !== false) return true;
    return false;
  }
  return actor.role === 'FLEET_MANAGER';
};

const safePct = (spent, target) => {
  const s = Number(spent);
  const t = Number(target);
  if (!Number.isFinite(s) || !Number.isFinite(t) || t <= 0) return 0;
  return Math.round((s / t) * 1000) / 10;
};

const parseStrictDateParam = (raw, field, errorCode = 'INVALID_DATE_RANGE', statusCode = 422) => {
  if (raw === undefined || raw === null || raw === '') return null;
  const str = String(raw).trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(str) ? tarihStr(str) : null;
  if (!parsed) {
    const lbl = field === 'baslangic' ? 'başlangıç' : field === 'bitis' ? 'bitiş' : field;
    throw new AppError(statusCode, errorCode, `Geçersiz ${lbl} tarihi (YYYY-MM-DD beklenir).`);
  }
  return parsed;
};

const resolveReportDateWindow = (
  query = {},
  { defaultDays = null, invalidDateStatus = 422, invalidDateCode = 'INVALID_DATE_RANGE', invalidPeriodStatus = 400 } = {}
) => {
  const start = parseStrictDateParam(query.baslangic, 'baslangic', invalidDateCode, invalidDateStatus);
  const end = parseStrictDateParam(query.bitis, 'bitis', invalidDateCode, invalidDateStatus);
  if (start && end && start > end) {
    throw new AppError(422, 'INVALID_DATE_RANGE', 'Başlangıç tarihi bitiş tarihinden büyük olamaz.');
  }

  const today = bugunTR();

  if (query.donem_gun !== undefined && query.donem_gun !== null && query.donem_gun !== '') {
    const dg = Number(query.donem_gun);
    if (!Number.isInteger(dg) || !ALLOWED_DONEM_GUN.has(dg)) {
      throw new AppError(invalidPeriodStatus, 'INVALID_PERIOD', 'Dönem gün sayısı 30, 90, 180 veya 365 olmalıdır.');
    }
    const effEnd = end || today;
    const effStart = start || gunEkleTR(effEnd, -dg);
    if (effStart > effEnd) throw new AppError(422, 'INVALID_DATE_RANGE', 'Başlangıç tarihi bitiş tarihinden büyük olamaz.');
    return { start: effStart, end: effEnd, donemGun: dg, hasDateFilter: true };
  }

  if (query.donem !== undefined && query.donem !== null && query.donem !== '') {
    const code = String(query.donem).trim().toUpperCase();
    if (code === 'OZEL' || code === 'ÖZEL') {
      const effEnd = end || today;
      const effStart = start || gunEkleTR(effEnd, -90);
      if (effStart > effEnd) throw new AppError(422, 'INVALID_DATE_RANGE', 'Başlangıç tarihi bitiş tarihinden büyük olamaz.');
      return { start: effStart, end: effEnd, donemGun: Math.max(1, gunFarkiTR(effEnd, effStart) || 1), hasDateFilter: true };
    }
    const mappedDays = DONEM_CODE_DAYS[code];
    if (!mappedDays) {
      throw new AppError(422, 'INVALID_DATE_RANGE', 'Geçersiz dönem parametresi (30G, 90G, 6A, 12A veya OZEL beklenir).');
    }
    const effEnd = end || today;
    const effStart = start || gunEkleTR(effEnd, -mappedDays);
    if (effStart > effEnd) throw new AppError(422, 'INVALID_DATE_RANGE', 'Başlangıç tarihi bitiş tarihinden büyük olamaz.');
    return { start: effStart, end: effEnd, donemGun: mappedDays, hasDateFilter: true };
  }

  if (query.ay_sayisi !== undefined && query.ay_sayisi !== null && query.ay_sayisi !== '') {
    const mCnt = Number(query.ay_sayisi);
    if (!Number.isInteger(mCnt) || mCnt < 1 || mCnt > 36) {
      throw new AppError(422, 'INVALID_DATE_RANGE', 'Ay sayısı 1 ile 36 arasında tam sayı olmalıdır.');
    }
    const effEnd = end || today;
    const effStart = start || gunEkleTR(effEnd, -(mCnt * 30));
    if (effStart > effEnd) throw new AppError(422, 'INVALID_DATE_RANGE', 'Başlangıç tarihi bitiş tarihinden büyük olamaz.');
    return { start: effStart, end: effEnd, donemGun: mCnt * 30, aySayisi: mCnt, hasDateFilter: true };
  }

  if (start || end) {
    const effEnd = end || today;
    const effStart = start || gunEkleTR(effEnd, -(defaultDays || 365));
    if (effStart > effEnd) throw new AppError(422, 'INVALID_DATE_RANGE', 'Başlangıç tarihi bitiş tarihinden büyük olamaz.');
    return { start: effStart, end: effEnd, donemGun: Math.max(1, gunFarkiTR(effEnd, effStart) || 1), hasDateFilter: true };
  }

  if (defaultDays != null) {
    return { start: gunEkleTR(today, -defaultDays), end: today, donemGun: defaultDays, hasDateFilter: true };
  }

  return { start: null, end: null, donemGun: null, hasDateFilter: false };
};

module.exports = {
  DONEM_CODE_DAYS,
  ALLOWED_DONEM_GUN,
  parseArsivDahil,
  resolveActorHasFinance,
  safePct,
  parseStrictDateParam,
  resolveReportDateWindow,
};
