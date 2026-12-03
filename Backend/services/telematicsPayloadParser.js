const AppError = require('../utils/AppError');
const { bugunTR } = require('../utils/dateUtils');
const { normalizeHeaderKey, isFormulaCell, sanitizeCsvTextField, extractCsvRecords, parseMeterCell } = require('../utils/csvTrHelpers');
const { normalizeTrPlateKey } = require('./uttsFuelStatementParser');

const SUPPORTED_PROVIDERS = Object.freeze(['AUTO', 'TRUSS_JSON', 'ARVENTO', 'TRIO_MOBIL', 'MOBILIZ']);
const MAX_TELEMATICS_BATCH = 500, MAX_TELEMATICS_BYTES = 1024 * 1024, MAX_FUTURE_DRIFT_MS = 10 * 60 * 1000;
const MAX_SMH_VALUE = 99999.9, MAX_KM_VALUE = 999999999;
const pad2 = (n) => String(n).padStart(2, '0');
const isBlank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const canonKey = (raw) => normalizeHeaderKey(String(raw ?? '').replace(/([a-z0-9çğıöşü])([A-ZÇĞİÖŞÜ])/g, '$1_$2'));

const TRT_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

const FIELD_ALIASES = Object.assign(Object.create(null), {
  plaka: 'plate', vehicle_plate: 'plate', plaka_no: 'plate', arac_plaka: 'plate', arac_plakasi: 'plate', plate: 'plate', arac_kodu: 'plate',
  cihaz_no: 'deviceId', device_id: 'deviceId', unit_id: 'deviceId', terminal_no: 'deviceId', imei: 'deviceId',
  km: 'km', toplam_km: 'km', odometer_km: 'km', guncel_km: 'km', sayac_km: 'km', kilometre: 'km', odometer: 'km',
  smh: 'smh', calisma_saati: 'smh', engine_hours: 'smh', motor_saati: 'smh', guncel_calisma_saati: 'smh', calisma_saat: 'smh', working_hours: 'smh',
  lat: 'lat', enlem: 'lat', latitude: 'lat', koordinat_lat: 'lat', son_enlem: 'lat', gps_lat: 'lat',
  lng: 'lng', lon: 'lng', boylam: 'lng', longitude: 'lng', koordinat_lon: 'lng', koordinat_lng: 'lng', son_boylam: 'lng', gps_lon: 'lng', gps_lng: 'lng',
  recorded_at: 'ts', timestamp: 'ts', tarih_saat: 'ts', son_konum_zamani: 'ts', zaman: 'ts', kayit_zamani: 'ts', gps_time: 'ts', okuma_tarihi: 'ts', tarih: 'ts',
  saat: 'time', time: 'time',
  konum_adi: 'loc', son_konum_adi: 'loc', adres: 'loc', geofence: 'loc', location_name: 'loc', location: 'loc', address: 'loc', bolge: 'loc', mahal: 'loc', saha: 'loc',
});

const isValidYmd = (y, m, d) => {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d) || y < 1990 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
};

const trtWallToEpochMs = (y, m, d, hh, mm, ss) => {
  const guess = Date.UTC(y, m - 1, d, hh - 3, mm, ss);
  const p = Object.fromEntries(TRT_FMT.formatToParts(new Date(guess)).map((x) => [x.type, Number(x.value)]));
  return guess + (Date.UTC(y, m - 1, d, hh, mm, ss) - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second));
};

const detectTelematicsProvider = (canonKeys) => {
  const set = new Set(canonKeys);
  if (set.has('cihaz_no') || set.has('toplam_km') || set.has('calisma_saati') || set.has('son_konum_zamani')) return 'ARVENTO';
  if (set.has('vehicle_plate') || set.has('odometer_km') || set.has('engine_hours') || set.has('geofence')) return 'TRIO_MOBIL';
  if (set.has('koordinat_lat') || set.has('koordinat_lon') || set.has('motor_saati')) return 'MOBILIZ';
  return 'TRUSS_JSON';
};

const parseTelematicsTimestamp = (rawTs, rawTime, nowMs) => {
  const p = isBlank(rawTs) ? '' : String(rawTs).trim(), t = isBlank(rawTime) ? '' : String(rawTime).trim();
  const todayTr = bugunTR(new Date(nowMs));
  if (!p && !t) return { ok: true, epochMs: nowMs, okumaTarihi: todayTr, recordedAtIso: new Date(nowMs).toISOString() };
  if ((rawTs !== null && rawTs !== undefined && typeof rawTs === 'object' && !(rawTs instanceof Date)) || isFormulaCell(p) || (t && isFormulaCell(t))) {
    return { ok: false, code: 'INVALID_TIMESTAMP', reason: 'Geçersiz zaman damgası biçimi.' };
  }
  const src = rawTs instanceof Date ? (Number.isNaN(rawTs.getTime()) ? '' : rawTs.toISOString()) : (t && !/[T ]\d{1,2}:/.test(p) ? `${p} ${t}` : p);
  if (!src) return { ok: false, code: 'INVALID_TIMESTAMP', reason: 'Geçersiz zaman damgası.' };

  let epochMs = null;
  const isoTs = src.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?([Zz]|[+-]\d{2}(?::?\d{2})?)?$/);
  const trTs = !isoTs ? src.match(/^(\d{2})[./](\d{2})[./](\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/) : null;
  const isoDay = !isoTs && !trTs ? src.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  const trDay = !isoTs && !trTs && !isoDay ? src.match(/^(\d{2})[./](\d{2})[./](\d{4})$/) : null;

  if (isoTs) {
    const [, ys, ms, ds, hs, mins, secs = '00', frac = '', tz] = isoTs;
    const [y, m, d, hh, mm, ss] = [Number(ys), Number(ms), Number(ds), Number(hs), Number(mins), Number(secs)];
    if (!isValidYmd(y, m, d) || hh > 23 || mm > 59 || ss > 59) return { ok: false, code: 'INVALID_TIMESTAMP', reason: 'Geçersiz takvim tarihi veya saat.' };
    const msPart = frac ? Number(frac.slice(0, 3).padEnd(3, '0')) : 0;
    if (tz) {
      const dt = new Date(`${ys}-${ms}-${ds}T${pad2(hh)}:${pad2(mm)}:${pad2(ss)}.${String(msPart).padStart(3, '0')}${/^[+-]\d{2}$/.test(tz) ? `${tz}:00` : tz}`);
      if (Number.isNaN(dt.getTime())) return { ok: false, code: 'INVALID_TIMESTAMP', reason: 'Geçersiz saat dilimi.' };
      epochMs = dt.getTime();
    } else epochMs = trtWallToEpochMs(y, m, d, hh, mm, ss) + msPart;
  } else if (trTs) {
    const [d, m, y, hh, mm, ss] = [Number(trTs[1]), Number(trTs[2]), Number(trTs[3]), Number(trTs[4]), Number(trTs[5]), Number(trTs[6] || '00')];
    if (!isValidYmd(y, m, d) || hh > 23 || mm > 59 || ss > 59) return { ok: false, code: 'INVALID_TIMESTAMP', reason: 'Geçersiz TR tarih-saat değeri.' };
    epochMs = trtWallToEpochMs(y, m, d, hh, mm, ss);
  } else if (isoDay || trDay) {
    const [y, m, d] = isoDay ? [Number(isoDay[1]), Number(isoDay[2]), Number(isoDay[3])] : [Number(trDay[3]), Number(trDay[2]), Number(trDay[1])];
    if (!isValidYmd(y, m, d)) return { ok: false, code: 'INVALID_TIMESTAMP', reason: 'Geçersiz takvim tarihi.' };
    const ymd = `${y}-${pad2(m)}-${pad2(d)}`;
    if (ymd > todayTr) return { ok: false, code: 'INVALID_FUTURE_TIMESTAMP', reason: 'Gelecek tarihli GPS paketi kabul edilmez.' };
    epochMs = ymd === todayTr ? nowMs : trtWallToEpochMs(y, m, d, 12, 0, 0);
  } else return { ok: false, code: 'INVALID_TIMESTAMP', reason: 'Tanınmayan zaman damgası biçimi.' };

  if (epochMs > nowMs + MAX_FUTURE_DRIFT_MS) return { ok: false, code: 'INVALID_FUTURE_TIMESTAMP', reason: 'GPS zaman damgası +10 dk geleceğin ötesinde.' };
  const rawDay = bugunTR(new Date(epochMs));
  return { ok: true, epochMs, okumaTarihi: rawDay > todayTr ? todayTr : rawDay, recordedAtIso: new Date(epochMs).toISOString() };
};

const parseKmField = (raw) => {
  if (isBlank(raw)) return { present: false, ok: true, value: null };
  if (typeof raw === 'boolean' || typeof raw === 'object') return { present: true, ok: false, value: null };
  if (typeof raw === 'number') {
    const ok = Number.isFinite(raw) && raw >= 0 && raw <= MAX_KM_VALUE && Math.abs(raw - Math.round(raw)) <= 1e-6;
    return { present: true, ok, value: ok ? Math.round(raw) : null };
  }
  const parsed = parseMeterCell(raw), ok = !parsed.error && parsed.value !== null && parsed.value <= MAX_KM_VALUE && Number.isInteger(parsed.value);
  return { present: true, ok, value: ok ? parsed.value : null };
};

const parseSmhField = (raw) => {
  if (isBlank(raw)) return { present: false, ok: true, value: null };
  if (typeof raw === 'boolean' || typeof raw === 'object') return { present: true, ok: false, value: null };
  if (typeof raw === 'number') {
    const scaled = Math.round(raw * 10), ok = Number.isFinite(raw) && raw >= 0 && raw <= MAX_SMH_VALUE && Math.abs(raw * 10 - scaled) <= 1e-6;
    return { present: true, ok, value: ok ? scaled / 10 : null };
  }
  const parsed = parseMeterCell(raw), ok = !parsed.error && parsed.value !== null && parsed.value >= 0 && parsed.value <= MAX_SMH_VALUE;
  return { present: true, ok, value: ok ? parsed.value : null };
};

const parseCoordsPair = (rawLat, rawLng) => {
  const hasLat = !isBlank(rawLat), hasLng = !isBlank(rawLng);
  if (!hasLat && !hasLng) return { hasCoords: false, ok: true, lat: null, lng: null };
  if (!hasLat || !hasLng) return { hasCoords: true, ok: false, lat: null, lng: null };
  const toNum = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? v : null) : (typeof v === 'string' && !isFormulaCell(v) && /^-?\d+(?:[.,]\d+)?$/.test(v.trim()) ? Number(v.trim().replace(',', '.')) : null));
  const lat = toNum(rawLat), lng = toNum(rawLng);
  if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) return { hasCoords: true, ok: false, lat: null, lng: null };
  const rLat = Math.round(lat * 1e6) / 1e6, rLng = Math.round(lng * 1e6) / 1e6;
  if ((Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) || (Math.abs(rLat) < 0.0001 && Math.abs(rLng) < 0.0001)) return { hasCoords: true, ok: false, lat: null, lng: null };
  return { hasCoords: true, ok: true, lat: rLat, lng: rLng };
};

function extractRawEntries(rawInput) {
  let payload = rawInput;
  if (typeof payload === 'string') {
    if (Buffer.byteLength(payload, 'utf8') > MAX_TELEMATICS_BYTES) throw new AppError(413, 'TELEMATICS_PAYLOAD_TOO_LARGE', 'Telematik verisi 1 MB sınırını aşıyor.');
    const trimmed = payload.trim();
    if (!trimmed) throw new AppError(400, 'EMPTY_TELEMATICS_PAYLOAD', 'Telematik verisi boş olamaz.');
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try { payload = JSON.parse(trimmed); } catch { throw new AppError(400, 'INVALID_TELEMATICS_PAYLOAD', 'Geçersiz JSON biçimi.'); }
    } else payload = { csvText: payload };
  }
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && typeof payload.csvText === 'string') {
    if (Buffer.byteLength(payload.csvText, 'utf8') > MAX_TELEMATICS_BYTES) throw new AppError(413, 'TELEMATICS_PAYLOAD_TOO_LARGE', 'CSV boyutu 1 MB sınırını aşıyor.');
    let headerCells, dataRecords;
    try { ({ headerCells, dataRecords } = extractCsvRecords(payload.csvText)); } catch (err) {
      if (err?.code === 'CSV_ROW_LIMIT_EXCEEDED') throw new AppError(422, 'TELEMATICS_BATCH_LIMIT_EXCEEDED', `Tek seferde en fazla ${MAX_TELEMATICS_BATCH} telematik kaydı işlenebilir.`);
      throw new AppError(err?.status || 400, err?.code || 'CSV_INVALID_FORMAT', err?.message || 'Geçersiz telematik CSV formatı.');
    }
    if (!dataRecords.length) throw new AppError(400, 'EMPTY_TELEMATICS_PAYLOAD', 'Telematik CSV veri satırı içermiyor.');
    if (dataRecords.length > MAX_TELEMATICS_BATCH) throw new AppError(422, 'TELEMATICS_BATCH_LIMIT_EXCEEDED', `Tek seferde en fazla ${MAX_TELEMATICS_BATCH} telematik kaydı işlenebilir.`);
    const canonHeaders = headerCells.map(canonKey);
    return { canonKeys: canonHeaders, items: dataRecords.map(({ cells }) => Object.fromEntries(canonHeaders.map((k, i) => [k, cells[i] ?? '']))), preCanonicalized: true };
  }
  const arr = Array.isArray(payload) ? payload : (payload && typeof payload === 'object' ? (payload.records ?? payload.vehicles ?? payload.data ?? null) : null);
  if (!Array.isArray(arr)) throw new AppError(400, 'INVALID_TELEMATICS_PAYLOAD', 'Telematik verisi kayıt listesi veya geçerli CSV içeriği biçiminde gönderilmelidir.');
  if (!arr.length) throw new AppError(400, 'EMPTY_TELEMATICS_PAYLOAD', 'Telematik paketi en az 1 kayıt içermelidir.');
  if (arr.length > MAX_TELEMATICS_BATCH) throw new AppError(422, 'TELEMATICS_BATCH_LIMIT_EXCEEDED', `Tek seferde en fazla ${MAX_TELEMATICS_BATCH} telematik kaydı işlenebilir.`);
  const canonKeys = [];
  for (const item of arr.slice(0, 25)) if (item && typeof item === 'object' && !Array.isArray(item)) for (const k of Object.keys(item)) canonKeys.push(canonKey(k));
  return { canonKeys, items: arr, preCanonicalized: false };
}

function parseTelematicsPayload(rawInput, { provider = 'AUTO', now = new Date() } = {}) {
  const reqProvider = String(provider || 'AUTO').trim().toUpperCase();
  if (!SUPPORTED_PROVIDERS.includes(reqProvider)) throw new AppError(400, 'INVALID_TELEMATICS_PROVIDER', `Desteklenmeyen telematik sağlayıcısı: ${reqProvider}`);
  const { canonKeys, items, preCanonicalized } = extractRawEntries(rawInput);
  const detectedProvider = reqProvider === 'AUTO' ? detectTelematicsProvider(canonKeys) : reqProvider;
  const nowMs = now instanceof Date ? now.getTime() : Date.now();

  const records = items.map((rawItem, index) => {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      return { index, valid: false, errorCode: 'INVALID_RECORD', reason: 'Kayıt nesne olmalıdır.', rawPlate: null, plate: '' };
    }
    const mapped = Object.create(null);
    for (const [k, v] of Object.entries(rawItem)) {
      const alias = FIELD_ALIASES[preCanonicalized ? k : canonKey(k)];
      if (alias && (mapped[alias] === undefined || isBlank(mapped[alias]))) mapped[alias] = v;
    }
    const rawPlate = isBlank(mapped.plate) ? null : String(mapped.plate).trim().slice(0, 32), plate = normalizeTrPlateKey(mapped.plate);
    if (!plate || plate.length < 5 || plate.length > 14 || !/\d/.test(plate) || !/[A-ZÇĞÖŞÜ]/.test(plate)) {
      return { index, valid: false, errorCode: 'INVALID_PLATE', reason: 'Geçersiz plaka biçimi.', rawPlate, plate };
    }
    const tsRes = parseTelematicsTimestamp(mapped.ts, mapped.time, nowMs);
    if (!tsRes.ok) return { index, valid: false, errorCode: tsRes.code, reason: tsRes.reason, rawPlate, plate };
    const coords = parseCoordsPair(mapped.lat, mapped.lng);
    if (!coords.ok) return { index, valid: false, errorCode: 'INVALID_COORDINATES', reason: 'Geçersiz veya (0,0) başlangıç noktası GPS koordinatı.', rawPlate, plate };
    const kmRes = parseKmField(mapped.km), smhRes = parseSmhField(mapped.smh);
    if (!kmRes.ok || !smhRes.ok) return { index, valid: false, errorCode: 'INVALID_METER', reason: 'Geçersiz KM veya SMH sayaç değeri.', rawPlate, plate };
    if (!kmRes.present && !smhRes.present && !coords.hasCoords) {
      return { index, valid: false, errorCode: 'EMPTY_TELEMETRY_RECORD', reason: 'Kayıtta geçerli sayaç veya GPS koordinatı bulunmuyor.', rawPlate, plate };
    }
    return {
      index, valid: true, errorCode: null, reason: null, rawPlate, plate,
      deviceId: !isBlank(mapped.deviceId) ? sanitizeCsvTextField(String(mapped.deviceId), 64).value : null,
      recordedAtIso: tsRes.recordedAtIso, okumaTarihi: tsRes.okumaTarihi, epochMs: tsRes.epochMs,
      km: kmRes.value, smh: smhRes.value, hasKm: kmRes.present, hasSmh: smhRes.present,
      hasCoords: coords.hasCoords, lat: coords.lat, lng: coords.lng,
      locationName: !isBlank(mapped.loc) ? sanitizeCsvTextField(String(mapped.loc), 160).value : null,
    };
  });
  return { detectedProvider, records };
}

module.exports = { SUPPORTED_PROVIDERS, MAX_TELEMATICS_BATCH, detectTelematicsProvider, parseTelematicsPayload };
