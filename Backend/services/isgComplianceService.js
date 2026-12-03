const crypto = require('node:crypto');
const AppError = require('../utils/AppError');
const { bugunTR, tarihStr, gunFarkiTR } = require('../utils/dateUtils');
const { resolveActorHasFinance, parseArsivDahil } = require('./raporPeriodHelpers');
const { CHECKLIST_LABELS } = require('./handoverInspectionService');

const CHECK_COLS = Object.keys(CHECKLIST_LABELS);
const ALLOWED_VERDICTS = new Set(['SAHA_GIRIS_UYGUN', 'SARTLI_UYARI', 'SAHA_GIRIS_ENGELLI']);
const isMgr = (a) => a?.role === 'SYSTEM_ADMIN' || a?.role === 'FLEET_MANAGER';

const maskKvkkUser = (userId, adSoyad, email) => {
  if (userId === null || userId === undefined) return { userId: null, name: null, kvkkAnonymized: false };
  const uid = Number(userId), rawEmail = String(email || '').trim(), rawName = String(adSoyad || '').trim();
  if (/@anon\.truss\.local$/i.test(rawEmail) || /^Anonim Kullanıcı\s*#/i.test(rawName)) {
    return { userId: uid, name: `KVKK Anonimleştirilmiş Kullanıcı (#${uid})`, kvkkAnonymized: true };
  }
  return { userId: uid, name: rawName || `Kullanıcı (#${uid})`, kvkkAnonymized: false };
};

const assertIsgActor = (actor, { requireManager = false } = {}) => {
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  if (requireManager) {
    if (!isMgr(actor)) throw new AppError(403, 'FORBIDDEN_INSUFFICIENT_ROLE', 'Bu işlem için yetkiniz bulunmamaktadır.');
    const y = actor.yetkiler && typeof actor.yetkiler === 'object' && !Array.isArray(actor.yetkiler) ? actor.yetkiler : {};
    if (actor.role === 'FLEET_MANAGER' && y.envanter === false && y.zimmet === false && y.bakim === false) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'İSG uygunluk matrisine erişim yetkiniz bulunmamaktadır.');
    }
  } else if (!isMgr(actor) && actor.role !== 'DRIVER') {
    throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu işlem için yetkiniz bulunmamaktadır.');
  }
};

const evaluateLegalDateStatus = (rawDate, todayTr) => {
  const date = tarihStr(rawDate);
  if (!date) return { date: null, daysRemaining: null, status: 'TANIMSIZ' };
  const daysRemaining = gunFarkiTR(date, todayTr);
  return { date, daysRemaining, status: daysRemaining < 0 ? 'SURESI_DOLMUS' : daysRemaining <= 30 ? 'YAKLASIYOR_30G' : 'GECERLI' };
};

const mapLastInspection = (row) => {
  if (!row?.muayene_id) return null;
  const items = CHECK_COLS.map((col) => ({ key: col, label: CHECKLIST_LABELS[col], status: row[col] || 'OK' }));
  const defectCount = items.filter((i) => i.status === 'KUSURLU' || i.status === 'KRITIK').length;
  const criticalCount = items.filter((i) => i.status === 'KRITIK').length;
  const hasCriticalDefect = row.genel_sonuc === 'KRITIK' || criticalCount > 0;
  const hasMinorDefect = !hasCriticalDefect && (row.genel_sonuc === 'KUSURLU' || defectCount > 0);
  const inspector = maskKvkkUser(row.yapan_user_id, row.yapan_ad, row.yapan_email);
  const driver = maskKvkkUser(row.sofor_user_id, row.sofor_ad, row.sofor_email);
  return {
    muayeneId: Number(row.muayene_id), muayeneTipi: row.muayene_tipi,
    muayeneTarihi: tarihStr(row.muayene_tarihi_str || row.muayene_tarihi),
    olusturmaTarihi: row.olusturma_tarihi ? new Date(row.olusturma_tarihi).toISOString() : null,
    sayacDegeri: row.sayac_degeri != null ? Number(row.sayac_degeri) : null, genelSonuc: row.genel_sonuc,
    inspectorId: inspector.userId, inspectorName: inspector.name, inspectorKvkkAnonymized: inspector.kvkkAnonymized,
    driverId: driver.userId, driverName: driver.name, driverKvkkAnonymized: driver.kvkkAnonymized,
    defectCount, criticalCount, hasCriticalDefect, hasMinorDefect,
    isEmriId: row.olusmus_is_emri_id ? Number(row.olusmus_is_emri_id) : null, items,
  };
};

const computeIsgVerdict = ({ arsivlendiMi, legalDates, lastInspection, vaultDocsCount }) => {
  const blockingReasons = [], warnings = [];
  if (arsivlendiMi) blockingReasons.push('Varlık pasif/arşiv durumunda (saha operasyonu kilitli).');
  if (legalDates.muayene.status === 'SURESI_DOLMUS') blockingReasons.push(`Zorunlu muayene süresi dolmuş (${legalDates.muayene.date}).`);
  if (legalDates.sigorta.status === 'SURESI_DOLMUS') blockingReasons.push(`Zorunlu trafik sigortası süresi dolmuş (${legalDates.sigorta.date}).`);
  if (lastInspection?.hasCriticalDefect) blockingReasons.push('Son 8-maddeli saha muayenesinde kritik/engelleyici kusur tespit edildi.');

  if (legalDates.muayene.status === 'TANIMSIZ') warnings.push('Zorunlu muayene vade tarihi tanımsız.');
  else if (legalDates.muayene.status === 'YAKLASIYOR_30G') warnings.push(`Muayene vadesine ${legalDates.muayene.daysRemaining} gün kaldı.`);
  if (legalDates.sigorta.status === 'TANIMSIZ') warnings.push('Zorunlu trafik sigortası vade tarihi tanımsız.');
  else if (legalDates.sigorta.status === 'YAKLASIYOR_30G') warnings.push(`Trafik sigortası vadesine ${legalDates.sigorta.daysRemaining} gün kaldı.`);
  if (legalDates.kasko.status === 'SURESI_DOLMUS') warnings.push(`Kasko poliçe süresi dolmuş (${legalDates.kasko.date}).`);
  else if (legalDates.kasko.status === 'YAKLASIYOR_30G') warnings.push(`Kasko vadesine ${legalDates.kasko.daysRemaining} gün kaldı.`);
  else if (legalDates.kasko.status === 'TANIMSIZ') warnings.push('Kasko poliçe vade tarihi tanımsız.');
  if (!lastInspection) warnings.push('Kayıtlı 8-maddeli saha/zimmet muayenesi bulunmuyor.');
  else if (lastInspection.hasMinorDefect) warnings.push(`Son saha muayenesinde ${lastInspection.defectCount} kusurlu kalem mevcut.`);
  if (vaultDocsCount === 0) warnings.push('Belge kasasında aktif kanıt belgesi bulunmuyor.');

  const gateVerdict = blockingReasons.length > 0 ? 'SAHA_GIRIS_ENGELLI' : warnings.length > 0 ? 'SARTLI_UYARI' : 'SAHA_GIRIS_UYGUN';
  return { gateVerdict, blockingReasons, warnings };
};

const buildVehicleIsgDossier = async (client, actor, { vehicleId, now = new Date() } = {}) => {
  assertIsgActor(actor);
  const aracId = Number(vehicleId);
  if (!Number.isInteger(aracId) || aracId <= 0) throw new AppError(400, 'INVALID_ID', 'Geçersiz araç kimliği.');
  const orgId = Number(actor.org_id), todayTr = bugunTR(now);

  const vehRes = await client.query(
    `SELECT a.*, a.muayene_tarihi::text AS muayene_str, a.sigorta_tarihi::text AS sigorta_str, a.kasko_tarihi::text AS kasko_str, o.unvan AS org_unvan
     FROM araclar a INNER JOIN organizations o ON o.org_id = a.org_id WHERE a.org_id = $1 AND a.arac_id = $2 LIMIT 1`,
    [orgId, aracId]
  );
  if (vehRes.rowCount === 0) throw new AppError(404, 'VEHICLE_NOT_FOUND', 'Araç bulunamadı.');
  const a = vehRes.rows[0];

  const custRes = await client.query(
    `SELECT asa.atama_id, asa.sofor_user_id, asa.atanma_tarihi, u.ad_soyad, u.email FROM araclar ar
     INNER JOIN arac_sofor_atamalari asa ON asa.arac_id = ar.arac_id AND asa.aktif = TRUE
     INNER JOIN users u ON u.user_id = asa.sofor_user_id WHERE ar.org_id = $1 AND ar.arac_id = $2 LIMIT 1`,
    [orgId, aracId]
  );
  const custRow = custRes.rows[0] || null;
  if (actor.role === 'DRIVER' && Number(custRow?.sofor_user_id) !== Number(actor.user_id)) {
    throw new AppError(403, 'FORBIDDEN_VEHICLE_ACCESS', 'Bu araca erişim yetkiniz yoktur.');
  }

  const docKeys = [`MUAYENE:${aracId}`, `SIGORTA:${aracId}`, `KASKO:${aracId}`];
  const docFilterSql = resolveActorHasFinance(actor) ? '' : "AND bk.varlik_tipi IN ('arac', 'is_emri', 'zimmet')";
  const woRes = await client.query(
    `SELECT is_emri_id, baslik, oncelik, durum, planlanan_tarih::text AS planlanan_tarih, kaynak_belge_anahtari
     FROM is_emirleri WHERE org_id = $1 AND arac_id = $2 AND durum IN ('acik', 'serviste') AND kaynak_belge_anahtari = ANY($3::text[])
     ORDER BY olusturma_tarihi DESC, is_emri_id DESC`,
    [orgId, aracId, docKeys]
  );
  const inspRes = await client.query(
    `SELECT zm.*, zm.muayene_tarihi::text AS muayene_tarihi_str, yu.ad_soyad AS yapan_ad, yu.email AS yapan_email, su.ad_soyad AS sofor_ad, su.email AS sofor_email
     FROM zimmet_muayeneleri zm LEFT JOIN users yu ON yu.user_id = zm.yapan_user_id LEFT JOIN users su ON su.user_id = zm.sofor_user_id
     WHERE zm.org_id = $1 AND zm.arac_id = $2 ORDER BY zm.olusturma_tarihi DESC, zm.muayene_id DESC LIMIT 1`,
    [orgId, aracId]
  );
  const vaultRes = await client.query(
    `SELECT bk.belge_id, bk.varlik_tipi, bk.orijinal_ad, bk.mime_tipi, bk.boyut_bayt, bk.olusturma_tarihi
     FROM belge_kasasi bk WHERE bk.org_id = $1 AND bk.arac_id = $2 AND bk.durum = 'aktif' ${docFilterSql} ORDER BY bk.olusturma_tarihi DESC, bk.belge_id DESC`,
    [orgId, aracId]
  );

  const legalDates = { muayene: evaluateLegalDateStatus(a.muayene_str, todayTr), sigorta: evaluateLegalDateStatus(a.sigorta_str, todayTr), kasko: evaluateLegalDateStatus(a.kasko_str, todayTr) };
  const lastInspection = mapLastInspection(inspRes.rows[0]);
  const vaultDocuments = vaultRes.rows.map((d) => ({
    belgeId: Number(d.belge_id), varlikTipi: d.varlik_tipi, orijinalAd: d.orijinal_ad,
    mimeTipi: d.mime_tipi, boyutBayt: Number(d.boyut_bayt), yuklenmeTarihi: d.olusturma_tarihi ? new Date(d.olusturma_tarihi).toISOString() : null,
  }));
  const custDriver = custRow ? maskKvkkUser(custRow.sofor_user_id, custRow.ad_soyad, custRow.email) : null;
  const activeCustody = custRow ? { atamaId: Number(custRow.atama_id), driverId: custDriver.userId, driverName: custDriver.name, kvkkAnonymized: custDriver.kvkkAnonymized, assignedFrom: new Date(custRow.atanma_tarihi).toISOString() } : null;
  const { gateVerdict, blockingReasons, warnings } = computeIsgVerdict({ arsivlendiMi: Boolean(a.arsivlendi_mi), legalDates, lastInspection, vaultDocsCount: vaultDocuments.length });
  const guncelSayac = a.sayac_tipi === 'SMH' ? Number(a.guncel_calisma_saati || 0) : Number(a.guncel_km || 0);
  const generatedAt = now.toISOString();
  const verificationHash = crypto.createHash('sha256').update(JSON.stringify({ orgId, aracId, plaka: a.plaka, todayTr, gateVerdict, legalDates, lastInspectionId: lastInspection?.muayeneId || null, activeAtamaId: activeCustody?.atamaId || null, vaultIds: vaultDocuments.map((d) => d.belgeId) })).digest('hex');

  return {
    orgId, orgUnvan: a.org_unvan, todayTr, generatedAt, gateVerdict, blockingReasons, warnings, verificationHash,
    vehicle: {
      aracId, plaka: a.plaka, marka: a.marka, model: a.model, yil: Number(a.yil), kategori: a.kategori || 'Otomobil',
      sayacTipi: a.sayac_tipi, guncelSayac, guncelKm: Number(a.guncel_km || 0), guncelCalismaSaati: Number(a.guncel_calisma_saati || 0),
      sahaAdi: a.son_konum_adi || 'Merkez Saha', aktif: !a.arsivlendi_mi, arsivlendiMi: Boolean(a.arsivlendi_mi), arsivNedeni: a.arsiv_nedeni || null,
    },
    legalDates,
    openComplianceWorkOrders: woRes.rows.map((w) => ({
      isEmriId: Number(w.is_emri_id), baslik: w.baslik, oncelik: w.oncelik, durum: w.durum, planlananTarih: w.planlanan_tarih || null, kaynakBelgeAnahtari: w.kaynak_belge_anahtari,
    })),
    lastInspection, activeCustody, vaultDocuments,
    vaultSummary: { totalCount: vaultDocuments.length, totalBytes: vaultDocuments.reduce((s, d) => s + d.boyutBayt, 0) },
  };
};

const buildFleetIsgMatrix = async (client, actor, filters = {}, now = new Date()) => {
  assertIsgActor(actor, { requireManager: true });
  const verdictFilter = filters.verdict ? String(filters.verdict).trim().toUpperCase() : null;
  if (verdictFilter && !ALLOWED_VERDICTS.has(verdictFilter)) throw new AppError(400, 'INVALID_VERDICT_FILTER', 'Geçersiz kapı kararı filtresi.');
  const sahaFilter = filters.saha ? String(filters.saha).trim().toLocaleLowerCase('tr-TR') : '';
  const excludeArchived = filters.arsiv_dahil !== undefined && !parseArsivDahil(filters.arsiv_dahil);
  const docTypeSql = resolveActorHasFinance(actor) ? '' : "AND bk.varlik_tipi IN ('arac', 'is_emri', 'zimmet')";
  const todayTr = bugunTR(now);

  const res = await client.query(
    `SELECT a.arac_id, a.plaka, a.marka, a.model, a.kategori, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati, a.son_konum_adi, a.arsivlendi_mi,
            a.muayene_tarihi::text AS muayene_str, a.sigorta_tarihi::text AS sigorta_str, a.kasko_tarihi::text AS kasko_str,
            zm.muayene_id, zm.muayene_tipi, zm.muayene_tarihi::text AS zm_tarih, zm.genel_sonuc, zm.lastik_durumu, zm.fren_durumu, zm.aydinlatma_durumu,
            zm.sivi_sizinti_durumu, zm.kaporta_cam_durumu, zm.guvenlik_ekipman_durumu, zm.evrak_ruhsat_durumu, zm.kabin_temizlik_durumu,
            asa.sofor_user_id, u.ad_soyad AS sofor_ad, u.email AS sofor_email, COALESCE(dc.cnt, 0)::int AS doc_cnt
     FROM araclar a
     LEFT JOIN LATERAL (SELECT z.* FROM zimmet_muayeneleri z WHERE z.org_id = $1 AND z.arac_id = a.arac_id ORDER BY z.olusturma_tarihi DESC, z.muayene_id DESC LIMIT 1) zm ON TRUE
     LEFT JOIN LATERAL (SELECT s.sofor_user_id FROM arac_sofor_atamalari s WHERE s.arac_id = a.arac_id AND s.aktif = TRUE LIMIT 1) asa ON TRUE
     LEFT JOIN users u ON u.user_id = asa.sofor_user_id
     LEFT JOIN LATERAL (SELECT COUNT(*)::int AS cnt FROM belge_kasasi bk WHERE bk.org_id = $1 AND bk.arac_id = a.arac_id AND bk.durum = 'aktif' ${docTypeSql}) dc ON TRUE
     WHERE a.org_id = $1 ${excludeArchived ? 'AND a.arsivlendi_mi = FALSE' : ''} ORDER BY a.arsivlendi_mi ASC, a.plaka ASC`,
    [Number(actor.org_id)]
  );

  const vTr = { SAHA_GIRIS_UYGUN: 'Saha Girişine Uygun', SARTLI_UYARI: 'Şartlı Uyarı', SAHA_GIRIS_ENGELLI: 'Saha Girişi Engelli' };
  const dTr = { GECERLI: 'Geçerli', YAKLASIYOR_30G: '30 Gün İçinde', SURESI_DOLMUS: 'Süresi Dolmuş', TANIMSIZ: 'Tanımsız' };
  const sTr = { TEMIZ: 'Temiz', KUSURLU: 'Kusurlu', KRITIK: 'Kritik' };
  const rows = [];
  for (const r of res.rows) {
    const sahaAdi = r.son_konum_adi || 'Merkez Saha';
    if (sahaFilter && !sahaAdi.toLocaleLowerCase('tr-TR').includes(sahaFilter)) continue;
    const legalDates = { muayene: evaluateLegalDateStatus(r.muayene_str, todayTr), sigorta: evaluateLegalDateStatus(r.sigorta_str, todayTr), kasko: evaluateLegalDateStatus(r.kasko_str, todayTr) };
    const lastInspection = r.muayene_id ? mapLastInspection({ ...r, muayene_tarihi_str: r.zm_tarih }) : null;
    const { gateVerdict, blockingReasons, warnings } = computeIsgVerdict({ arsivlendiMi: Boolean(r.arsivlendi_mi), legalDates, lastInspection, vaultDocsCount: r.doc_cnt });
    if (verdictFilter && gateVerdict !== verdictFilter) continue;
    const drv = r.sofor_user_id ? maskKvkkUser(r.sofor_user_id, r.sofor_ad, r.sofor_email) : null;
    rows.push({
      plaka: r.plaka, marka_model: `${r.marka} ${r.model}`.trim(), kategori: r.kategori || 'Otomobil', saha: sahaAdi,
      durum: r.arsivlendi_mi ? 'Pasif / Arşiv' : 'Aktif', sayac_tipi: r.sayac_tipi,
      guncel_sayac: r.sayac_tipi === 'SMH' ? Number(r.guncel_calisma_saati || 0) : Number(r.guncel_km || 0), kapi_karari: vTr[gateVerdict] || gateVerdict,
      muayene_tarihi: legalDates.muayene.date || '', muayene_durum: dTr[legalDates.muayene.status] || legalDates.muayene.status,
      sigorta_tarihi: legalDates.sigorta.date || '', sigorta_durum: dTr[legalDates.sigorta.status] || legalDates.sigorta.status,
      kasko_tarihi: legalDates.kasko.date || '', kasko_durum: dTr[legalDates.kasko.status] || legalDates.kasko.status,
      son_saha_muayenesi: lastInspection ? `${lastInspection.muayeneTarihi} (${sTr[lastInspection.genelSonuc] || lastInspection.genelSonuc})` : 'Kayıt Yok',
      aktif_sofor: drv ? drv.name : 'Havuzda', aktif_belge_sayisi: r.doc_cnt, aciklama: [...blockingReasons, ...warnings].join(' | '),
    });
  }
  return { todayTr, filename: `filo-isg-uygunluk-${todayTr}.csv`, rows };
};

module.exports = { maskKvkkUser, evaluateLegalDateStatus, computeIsgVerdict, buildVehicleIsgDossier, buildFleetIsgMatrix };
