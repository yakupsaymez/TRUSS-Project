const AppError = require('../utils/AppError');
const { normalizeHeaderKey, sanitizeCsvTextField, extractCsvRecords, parseLocaleNumber, isFormulaCell } = require('../utils/csvTrHelpers');
const { normalizeTrPlateKey } = require('./uttsFuelStatementParser');
const { resolveActorHasFinance } = require('./raporPeriodHelpers');
const { maskKvkkUser } = require('./isgComplianceService');

const MAX_CUSTODY_ROWS = 500;
const MAX_CUSTODY_BYTES = 1024 * 1024;
const pad2 = (n) => String(n).padStart(2, '0');

const TRT_PARTS_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

const HEADER_ALIASES = Object.assign(Object.create(null), {
  plaka: 'plaka', arac_plaka: 'plaka', arac_plakasi: 'plaka', plaka_no: 'plaka', arac: 'plaka', tasit_plaka: 'plaka', plate: 'plaka',
  ihlal_zamani: 'tarih', ihlal_tarih_saat: 'tarih', tarih_saat: 'tarih', gecis_zamani: 'tarih', islem_zamani: 'tarih',
  ihlal_tarihi: 'tarih', gecis_tarihi: 'tarih', tarih: 'tarih', date: 'tarih',
  saat: 'saat', ihlal_saati: 'saat', gecis_saati: 'saat', zaman: 'saat', time: 'saat',
  tutanak_no: 'ref', referans_no: 'ref', makbuz_no: 'ref', ceza_no: 'ref', gecis_no: 'ref', seri_sira_no: 'ref', belge_no: 'ref', fis_no: 'ref', ref: 'ref',
  tutar: 'tutar', ceza_tutari: 'tutar', toplam_tutar: 'tutar', ucret: 'tutar', gecis_ucreti: 'tutar', miktar_tl: 'tutar', amount: 'tutar',
});

const isValidYmd = (y, m, d) => {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d) || y < 1990 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
};

const buildWallResult = (y, m, d, hh, mm, ss) => {
  if (!isValidYmd(y, m, d) || hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
  const ymd = `${y}-${pad2(m)}-${pad2(d)}`, hms = `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
  return { tsWall: `${ymd} ${hms}`, displayTr: `${pad2(d)}.${pad2(m)}.${y} ${hms}`, isoTr: `${ymd}T${hms}+03:00` };
};

const parseViolationTimestampTr = (rawPrimary, rawTime = '') => {
  const p = String(rawPrimary ?? '').trim(), t = String(rawTime ?? '').trim();
  if (!p || isFormulaCell(p) || (t && isFormulaCell(t))) return null;
  const combined = t && !/[T ]\d{1,2}:/.test(p) ? `${p} ${t}` : p;

  const isoM = combined.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?([Zz]|[+-]\d{2}(?::?\d{2})?)?$/);
  if (isoM) {
    const [, ys, ms, ds, hs, mins, secs = '00', tz] = isoM;
    const [y, m, d, hh, mm, ss] = [Number(ys), Number(ms), Number(ds), Number(hs), Number(mins), Number(secs)];
    if (!isValidYmd(y, m, d) || hh > 23 || mm > 59 || ss > 59) return null;
    if (tz) {
      const dt = new Date(`${ys}-${ms}-${ds}T${pad2(hh)}:${pad2(mm)}:${pad2(ss)}${/^[+-]\d{2}$/.test(tz) ? `${tz}:00` : tz}`);
      if (Number.isNaN(dt.getTime())) return null;
      const parts = Object.fromEntries(TRT_PARTS_FMT.formatToParts(dt).map((x) => [x.type, x.value]));
      return buildWallResult(Number(parts.year), Number(parts.month), Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    }
    return buildWallResult(y, m, d, hh, mm, ss);
  }
  const trM = combined.match(/^(\d{2})[./](\d{2})[./](\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  return trM ? buildWallResult(Number(trM[3]), Number(trM[2]), Number(trM[1]), Number(trM[4]), Number(trM[5]), Number(trM[6] || '00')) : null;
};

const assertCustodyActor = (actor) => {
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  if (actor.role !== 'SYSTEM_ADMIN' && actor.role !== 'FLEET_MANAGER') {
    throw new AppError(403, 'FORBIDDEN_INSUFFICIENT_ROLE', 'Zimmet sorgulama yetkisi yalnızca yöneticilere aittir.');
  }
  const y = actor.yetkiler && typeof actor.yetkiler === 'object' && !Array.isArray(actor.yetkiler) ? actor.yetkiler : {};
  if (actor.role === 'FLEET_MANAGER' && y.zimmet === false && y.envanter === false) {
    throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Bu işlem için zimmet veya envanter yetkisi gereklidir.');
  }
};

const parseBulkCustodyCsv = (csvText, hasFin) => {
  const rawStr = String(csvText ?? '');
  if (Buffer.byteLength(rawStr, 'utf8') > MAX_CUSTODY_BYTES) throw new AppError(413, 'CUSTODY_CSV_TOO_LARGE', 'CSV boyutu 1 MB sınırını aşıyor.');
  let headerCells, dataRecords;
  try {
    ({ headerCells, dataRecords } = extractCsvRecords(rawStr));
  } catch (err) {
    if (err?.code === 'CSV_ROW_LIMIT_EXCEEDED') throw new AppError(422, 'CUSTODY_QUERY_LIMIT_EXCEEDED', `Tek seferde en fazla ${MAX_CUSTODY_ROWS} satır sorgulanabilir.`);
    throw new AppError(err?.status || 400, err?.code || 'CSV_INVALID_FORMAT', err?.message || 'Geçersiz CSV formatı.');
  }
  if (dataRecords.length === 0) throw new AppError(400, 'CSV_EMPTY', 'CSV veri satırı içermiyor.');
  if (dataRecords.length > MAX_CUSTODY_ROWS) throw new AppError(422, 'CUSTODY_QUERY_LIMIT_EXCEEDED', `Tek seferde en fazla ${MAX_CUSTODY_ROWS} satır sorgulanabilir.`);
  const colMap = {};
  headerCells.map(normalizeHeaderKey).forEach((norm, idx) => { const c = HEADER_ALIASES[norm]; if (c && colMap[c] === undefined) colMap[c] = idx; });
  if (colMap.plaka === undefined || colMap.tarih === undefined) {
    throw new AppError(400, 'CSV_MISSING_HEADERS', 'Zorunlu CSV başlıkları eksik (Plaka ve İhlal Tarihi/Zamanı gereklidir).');
  }
  return dataRecords.map(({ satir_no, cells }) => {
    const get = (k) => (colMap[k] !== undefined ? String(cells[colMap[k]] ?? '').trim() : '');
    const rawPlate = get('plaka'), rawDate = get('tarih'), rawTime = get('saat');
    const rawAmt = hasFin && colMap.tutar !== undefined ? parseLocaleNumber(get('tutar')) : null;
    return {
      rowNo: satir_no, rawPlate, plateKey: normalizeTrPlateKey(rawPlate),
      rawTimestamp: rawTime ? `${rawDate} ${rawTime}` : rawDate, parsedTs: parseViolationTimestampTr(rawDate, rawTime),
      referansNo: sanitizeCsvTextField(get('ref'), 80).value, tutar: rawAmt !== null && rawAmt >= 0 ? rawAmt : null,
    };
  });
};

const formatNeighbor = (atamaId, userId, ad, email, fromTs, toTs) => {
  if (!atamaId) return null;
  const drv = maskKvkkUser(userId, ad, email);
  return {
    atamaId: Number(atamaId), driverId: drv.userId, driverName: drv.name, kvkkAnonymized: drv.kvkkAnonymized,
    assignedFrom: fromTs ? new Date(fromTs).toISOString() : null, assignedTo: toTs ? new Date(toTs).toISOString() : null,
  };
};

const lookupCustodyByTimestamp = async (client, actor, input = {}) => {
  assertCustodyActor(actor);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError(400, 'INVALID_PAYLOAD', 'Geçersiz sorgu verisi.');
  const orgId = Number(actor.org_id), hasFin = resolveActorHasFinance(actor);
  const rawCsv = input.csvText ?? input.csv_text;
  const isBulk = rawCsv !== undefined && rawCsv !== null && String(rawCsv).trim() !== '';

  let items;
  if (isBulk) {
    items = parseBulkCustodyCsv(rawCsv, hasFin);
  } else {
    const rawPlate = String(input.plaka ?? '').trim(), plateKey = normalizeTrPlateKey(rawPlate);
    if (!plateKey) throw new AppError(422, 'INVALID_PLATE', 'Geçerli bir araç plakası girilmelidir.');
    const rawTs = input.ihlalTarihSaat ?? input.ihlal_tarih_saat ?? '';
    const parsedTs = parseViolationTimestampTr(rawTs, input.saat ?? '');
    if (!parsedTs) throw new AppError(422, 'INVALID_VIOLATION_TIMESTAMP', 'Geçerli bir ihlal tarih ve saati (Europe/Istanbul) girilmelidir.');
    const rawAmt = hasFin && input.tutar !== undefined && input.tutar !== null && input.tutar !== '' ? parseLocaleNumber(input.tutar) : null;
    items = [{ rowNo: 1, rawPlate, plateKey, rawTimestamp: String(rawTs).trim(), parsedTs, referansNo: sanitizeCsvTextField(input.referansNo ?? input.referans_no ?? '', 80).value, tutar: rawAmt !== null && rawAmt >= 0 ? rawAmt : null }];
  }

  const vehRes = await client.query('SELECT arac_id, plaka, marka, model FROM araclar WHERE org_id = $1', [orgId]);
  const plateMap = new Map(vehRes.rows.map((v) => [normalizeTrPlateKey(v.plaka), v]).filter(([k]) => k));
  if (!isBulk && !plateMap.has(items[0].plateKey)) throw new AppError(404, 'VEHICLE_NOT_FOUND', 'Plaka bu organizasyon envanterinde bulunamadı.');

  const probeIdx = [], probeAracIds = [], probeWalls = [];
  items.forEach((it, idx) => {
    const veh = it.plateKey ? plateMap.get(it.plateKey) : null;
    if (veh && it.parsedTs) { probeIdx.push(idx); probeAracIds.push(Number(veh.arac_id)); probeWalls.push(it.parsedTs.tsWall); }
  });

  const sqlByIdx = new Map();
  if (probeIdx.length > 0) {
    const qRes = await client.query(
      `WITH probes AS (SELECT q.p_idx, q.arac_id, (q.ts_wall::timestamp AT TIME ZONE 'Europe/Istanbul') AS v_ts FROM UNNEST($2::int[], $3::int[], $4::text[]) AS q(p_idx, arac_id, ts_wall))
       SELECT p.p_idx, m.atama_id, m.sofor_user_id, m.atanma_tarihi, m.teslim_tarihi, mu.ad_soyad AS drv_ad, mu.email AS drv_email, hm.muayene_id AS handover_id, hm.olusturma_tarihi AS handover_at,
              pr.atama_id AS pr_id, pr.sofor_user_id AS pr_uid, pr.atanma_tarihi AS pr_from, pr.teslim_tarihi AS pr_to, pru.ad_soyad AS pr_ad, pru.email AS pr_email,
              nx.atama_id AS nx_id, nx.sofor_user_id AS nx_uid, nx.atanma_tarihi AS nx_from, nx.teslim_tarihi AS nx_to, nxu.ad_soyad AS nx_ad, nxu.email AS nx_email
       FROM probes p INNER JOIN araclar a ON a.org_id = $1 AND a.arac_id = p.arac_id
       LEFT JOIN LATERAL (SELECT s.atama_id, s.sofor_user_id, s.atanma_tarihi, s.teslim_tarihi FROM arac_sofor_atamalari s WHERE s.arac_id = a.arac_id AND s.atanma_tarihi <= p.v_ts AND (CASE WHEN s.teslim_tarihi IS NOT NULL THEN s.teslim_tarihi >= p.v_ts ELSE s.aktif = TRUE END) ORDER BY s.atanma_tarihi DESC, s.atama_id DESC LIMIT 1) m ON TRUE
       LEFT JOIN users mu ON mu.user_id = m.sofor_user_id
       LEFT JOIN LATERAL (SELECT z.muayene_id, z.olusturma_tarihi FROM zimmet_muayeneleri z WHERE z.org_id = $1 AND z.arac_id = a.arac_id ORDER BY (z.atama_id = m.atama_id) DESC, ABS(EXTRACT(EPOCH FROM (z.olusturma_tarihi - p.v_ts))) ASC, z.muayene_id DESC LIMIT 1) hm ON m.atama_id IS NOT NULL
       LEFT JOIN LATERAL (SELECT s.atama_id, s.sofor_user_id, s.atanma_tarihi, s.teslim_tarihi FROM arac_sofor_atamalari s WHERE s.arac_id = a.arac_id AND COALESCE(s.teslim_tarihi, s.atanma_tarihi) < p.v_ts ORDER BY COALESCE(s.teslim_tarihi, s.atanma_tarihi) DESC, s.atama_id DESC LIMIT 1) pr ON m.atama_id IS NULL
       LEFT JOIN users pru ON pru.user_id = pr.sofor_user_id
       LEFT JOIN LATERAL (SELECT s.atama_id, s.sofor_user_id, s.atanma_tarihi, s.teslim_tarihi FROM arac_sofor_atamalari s WHERE s.arac_id = a.arac_id AND s.atanma_tarihi > p.v_ts ORDER BY s.atanma_tarihi ASC, s.atama_id ASC LIMIT 1) nx ON m.atama_id IS NULL
       LEFT JOIN users nxu ON nxu.user_id = nx.sofor_user_id ORDER BY p.p_idx ASC`,
      [orgId, probeIdx, probeAracIds, probeWalls]
    );
    for (const r of qRes.rows) sqlByIdx.set(Number(r.p_idx), r);
  }

  const results = items.map((it, idx) => {
    const base = { rowNo: it.rowNo, plakaInput: it.rawPlate, plakaNormalized: it.plateKey || null, referansNo: it.referansNo, tutar: hasFin ? it.tutar : null, financeMasked: !hasFin };
    if (!it.plateKey) return { ...base, matchStatus: 'INVALID_PLATE', violationTimestamp: null, driverId: null, driverName: null };
    if (!it.parsedTs) return { ...base, matchStatus: 'INVALID_TIMESTAMP', violationTimestamp: null, driverId: null, driverName: null };
    const veh = plateMap.get(it.plateKey);
    if (!veh) return { ...base, matchStatus: 'VEHICLE_NOT_FOUND', violationTimestamp: it.parsedTs.isoTr, violationDisplayTr: it.parsedTs.displayTr, driverId: null, driverName: null };
    const dbRow = sqlByIdx.get(idx);
    if (dbRow?.atama_id) {
      const drv = maskKvkkUser(dbRow.sofor_user_id, dbRow.drv_ad, dbRow.drv_email);
      return {
        ...base, aracId: Number(veh.arac_id), plaka: veh.plaka, markaModel: `${veh.marka} ${veh.model}`.trim(),
        matchStatus: 'MATCHED', violationTimestamp: it.parsedTs.isoTr, violationDisplayTr: it.parsedTs.displayTr,
        atamaId: Number(dbRow.atama_id), driverId: drv.userId, driverName: drv.name, kvkkAnonymized: drv.kvkkAnonymized,
        assignedFrom: new Date(dbRow.atanma_tarihi).toISOString(), assignedTo: dbRow.teslim_tarihi ? new Date(dbRow.teslim_tarihi).toISOString() : null,
        handoverInspectionId: dbRow.handover_id ? Number(dbRow.handover_id) : null, handoverAt: dbRow.handover_at ? new Date(dbRow.handover_at).toISOString() : null,
        nearestPriorCustody: null, nearestNextCustody: null,
      };
    }
    return {
      ...base, aracId: Number(veh.arac_id), plaka: veh.plaka, markaModel: `${veh.marka} ${veh.model}`.trim(),
      matchStatus: 'UNASSIGNED_AT_TIMESTAMP', violationTimestamp: it.parsedTs.isoTr, violationDisplayTr: it.parsedTs.displayTr,
      atamaId: null, driverId: null, driverName: null, kvkkAnonymized: false, assignedFrom: null, assignedTo: null, handoverInspectionId: null, handoverAt: null,
      nearestPriorCustody: formatNeighbor(dbRow?.pr_id, dbRow?.pr_uid, dbRow?.pr_ad, dbRow?.pr_email, dbRow?.pr_from, dbRow?.pr_to),
      nearestNextCustody: formatNeighbor(dbRow?.nx_id, dbRow?.nx_uid, dbRow?.nx_ad, dbRow?.nx_email, dbRow?.nx_from, dbRow?.nx_to),
    };
  });

  if (!isBulk) return { mode: 'SINGLE', ...results[0], results };
  return {
    mode: 'BULK', results,
    summary: {
      total: results.length, matched: results.filter((r) => r.matchStatus === 'MATCHED').length,
      unassigned: results.filter((r) => r.matchStatus === 'UNASSIGNED_AT_TIMESTAMP').length,
      vehicleNotFound: results.filter((r) => r.matchStatus === 'VEHICLE_NOT_FOUND').length,
      invalid: results.filter((r) => r.matchStatus === 'INVALID_PLATE' || r.matchStatus === 'INVALID_TIMESTAMP').length,
    },
  };
};

module.exports = { MAX_CUSTODY_ROWS, parseViolationTimestampTr, lookupCustodyByTimestamp };
