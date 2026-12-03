const AppError = require('../utils/AppError');
const { bugunTR, tarihStr, ileriTarihMi } = require('../utils/dateUtils');
const { assertNotArchived, assertOdometerChronology, normalizeMeterValue } = require('../utils/odometerGuard');
const { syncVehicleMeterTx } = require('./meterSyncService');
const { bindHandoverKeysTx } = require('./docVaultService');
const { createWorkOrderTx } = require('./workOrderWriteService');

const CHECKLIST_LABELS = Object.freeze({
  lastik_durumu: 'Lastikler',
  fren_durumu: 'Fren Sistemi',
  aydinlatma_durumu: 'Aydınlatma',
  sivi_sizinti_durumu: 'Sıvı / Sızıntı',
  kaporta_cam_durumu: 'Kaporta / Cam',
  guvenlik_ekipman_durumu: 'Güvenlik Ekipmanları',
  evrak_ruhsat_durumu: 'Evrak / Ruhsat',
  kabin_temizlik_durumu: 'Kabin / Temizlik',
});

const VALID_ITEM_STATES = new Set(['OK', 'KUSURLU', 'KRITIK']);
const VALID_MUAYENE_TYPES = new Set(['TESLIM_ALMA', 'TESLIM_ETME']);
const VALID_GENEL_SONUC = new Set(['TEMIZ', 'KUSURLU', 'KRITIK']);

const isMgr = (a) => a?.role === 'SYSTEM_ADMIN' || a?.role === 'FLEET_MANAGER';
const cleanStr = (v, max) => { const s = String(v || '').trim(); return s ? (max ? s.slice(0, max) : s) : null; };

const hasZimmetWritePermission = (actor) => {
  if (!actor) return false;
  if (actor.role === 'SYSTEM_ADMIN') return true;
  if (actor.role !== 'FLEET_MANAGER') return false;
  const y = actor.yetkiler && typeof actor.yetkiler === 'object' && !Array.isArray(actor.yetkiler) ? actor.yetkiler : {};
  return y.zimmet !== false;
};

const insertAuditRowTx = (client, actor, { orgId, eylem, varlikTipi, varlikId, ozet, detay, ipAdresi = null }) =>
  client.query(
    `INSERT INTO denetim_kayitlari (org_id, user_id, kullanici_eposta, kullanici_rol, eylem, varlik_tipi, varlik_id, ozet, detay_json, ip_adresi)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
    [
      orgId, actor?.user_id ?? null,
      actor?.email ? String(actor.email).trim().slice(0, 160) : null,
      actor?.role ? String(actor.role).trim().slice(0, 40) : null,
      eylem, varlikTipi, varlikId, ozet, detay ? JSON.stringify(detay) : null,
      ipAdresi ? String(ipAdresi).trim().slice(0, 64) : null,
    ]
  );

const validateAndNormalizeChecklist = (input) => {
  const checklist = {}, defects = [], defectEntries = [];
  let worst = 'TEMIZ';
  for (const [col, label] of Object.entries(CHECKLIST_LABELS)) {
    const raw = input[col];
    if (raw === undefined) { checklist[col] = 'OK'; continue; }
    const norm = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (!VALID_ITEM_STATES.has(norm)) {
      throw new AppError(422, 'INVALID_INSPECTION_ITEM', `${label} muayene kalemi yalnızca Sağlam, Kusurlu veya Kritik olarak işaretlenebilir.`);
    }
    checklist[col] = norm;
    if (norm === 'KRITIK' || norm === 'KUSURLU') {
      if (norm === 'KRITIK') worst = 'KRITIK';
      else if (worst !== 'KRITIK') worst = 'KUSURLU';
      defects.push(`${label} (${norm === 'KRITIK' ? 'KRİTİK' : 'KUSURLU'})`);
      defectEntries.push({ col, label, val: norm });
    }
  }
  let genelSonuc = worst;
  if (input.genel_sonuc !== undefined && input.genel_sonuc !== null && input.genel_sonuc !== '') {
    const gNorm = String(input.genel_sonuc).trim().toUpperCase();
    if (!VALID_GENEL_SONUC.has(gNorm)) throw new AppError(422, 'INVALID_INSPECTION_RESULT', 'Genel muayene sonucu Temiz, Kusurlu veya Kritik olmalıdır.');
    genelSonuc = gNorm;
  }
  if (worst === 'KRITIK') genelSonuc = 'KRITIK';
  else if (worst === 'KUSURLU' && genelSonuc === 'TEMIZ') genelSonuc = 'KUSURLU';
  return { checklist, defects, defectEntries, genelSonuc };
};

const recordHandoverInspectionTx = async (client, actor, input = {}) => {
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  const atamaId = Number(input.atamaId ?? input.atama_id);
  if (!Number.isInteger(atamaId) || atamaId <= 0) throw new AppError(400, 'INVALID_ID', 'Geçersiz zimmet kimliği.');

  const preQ = await client.query(
    `SELECT asa.atama_id, asa.arac_id, asa.sofor_user_id, asa.aktif, a.org_id
     FROM arac_sofor_atamalari asa INNER JOIN araclar a ON a.arac_id = asa.arac_id WHERE asa.atama_id = $1`,
    [atamaId]
  );
  const pre = preQ.rows[0];
  if (!pre || Number(pre.org_id) !== Number(actor.org_id)) throw new AppError(404, 'ASSIGNMENT_NOT_FOUND', 'Zimmet kaydı bulunamadı.');

  if (isMgr(actor) && !hasZimmetWritePermission(actor)) throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Bu işlem için Zimmet & Saha Muayenesi yetkiniz bulunmamaktadır.');
  if (!isMgr(actor) && actor.role !== 'DRIVER') throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu işlem için yetkiniz bulunmamaktadır.');
  if (input.kapat_zimmet === true && !isMgr(actor)) throw new AppError(403, 'FORBIDDEN_ROLE', 'Zimmeti kapatma yetkisi yalnızca yöneticilere aittir.');

  // Kanonik kilit sırası (DİKİŞ-4): ÖNCE araclar FOR UPDATE, SONRA arac_sofor_atamalari FOR UPDATE
  const arac = (await client.query(
    'SELECT arac_id, org_id, plaka, sayac_tipi, guncel_km, guncel_calisma_saati, arsivlendi_mi FROM araclar WHERE arac_id = $1 AND org_id = $2 FOR UPDATE',
    [pre.arac_id, actor.org_id]
  )).rows[0];
  if (!arac) throw new AppError(404, 'VEHICLE_NOT_FOUND', 'Araç bulunamadı.');
  assertNotArchived(arac, 'zimmet muayenesi', 'eklenemez');

  const atama = (await client.query(
    'SELECT atama_id, arac_id, sofor_user_id, aktif FROM arac_sofor_atamalari WHERE atama_id = $1 AND arac_id = $2 FOR UPDATE',
    [atamaId, arac.arac_id]
  )).rows[0];
  if (!atama) throw new AppError(404, 'ASSIGNMENT_NOT_FOUND', 'Zimmet kaydı bulunamadı.');
  if (actor.role === 'DRIVER') {
    if (Number(atama.sofor_user_id) !== Number(actor.user_id) || !atama.aktif) {
      throw new AppError(403, 'FORBIDDEN_ASSIGNMENT_ACCESS', 'Yalnızca aktif kendi zimmetiniz için muayene kaydedebilirsiniz.');
    }
  } else if (!atama.aktif) {
    throw new AppError(409, 'ASSIGNMENT_ALREADY_CLOSED', 'Kapalı zimmet kaydına yeni muayene eklenemez.');
  }

  const rawTip = String(input.muayene_tipi ?? input.muayene_turu ?? '').trim().toUpperCase();
  if (!VALID_MUAYENE_TYPES.has(rawTip)) throw new AppError(422, 'INVALID_INSPECTION_TYPE', 'Muayene türü Teslim Alma veya Teslim Etme olarak seçilmelidir.');
  const rawTarih = input.muayene_tarihi !== undefined ? input.muayene_tarihi : bugunTR();
  const gun = tarihStr(rawTarih);
  if (!gun) throw new AppError(400, 'INVALID_DATE', 'Geçersiz muayene tarihi formatı.');
  if (ileriTarihMi(rawTarih)) throw new AppError(400, 'FUTURE_DATE', 'İleri tarihli muayene kaydı girilemez.');

  const sayac = Number(input.sayac_degeri);
  if (input.sayac_degeri === undefined || input.sayac_degeri === null || input.sayac_degeri === '' || !Number.isFinite(sayac) || sayac < 0) {
    throw new AppError(422, 'INVALID_ODOMETER', 'Geçerli bir sayaç değeri girilmelidir.');
  }
  const { checklist, defects, defectEntries, genelSonuc } = validateAndNormalizeChecklist(input);
  const normSayac = normalizeMeterValue(sayac, arac.sayac_tipi);
  await assertOdometerChronology(client, { aracId: arac.arac_id, tarih: gun, deger: normSayac, sayacTipi: arac.sayac_tipi });

  const dup = await client.query('SELECT 1 FROM zimmet_muayeneleri WHERE atama_id = $1 AND muayene_tipi = $2', [atamaId, rawTip]);
  if (dup.rowCount > 0) throw new AppError(409, 'HANDOVER_ALREADY_RECORDED', 'Bu zimmet için bu muayene tipi zaten kaydedilmiş.');

  const closedAssignment = input.kapat_zimmet === true && atama.aktif
    ? (await client.query('UPDATE arac_sofor_atamalari SET aktif = FALSE, teslim_tarihi = GREATEST(atanma_tarihi, clock_timestamp()) WHERE atama_id = $1 AND aktif = TRUE RETURNING *', [atamaId])).rows[0] || null
    : null;

  const notlar = cleanStr(input.notlar, 2000);
  let ins;
  try {
    ins = await client.query(
      `INSERT INTO zimmet_muayeneleri (
         org_id, atama_id, arac_id, sofor_user_id, yapan_user_id, muayene_tipi, muayene_tarihi, sayac_degeri, genel_sonuc,
         lastik_durumu, fren_durumu, aydinlatma_durumu, sivi_sizinti_durumu, kaporta_cam_durumu, guvenlik_ekipman_durumu, evrak_ruhsat_durumu, kabin_temizlik_durumu, notlar
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       RETURNING *, muayene_tarihi::text AS muayene_tarihi`,
      [
        arac.org_id, atamaId, arac.arac_id, atama.sofor_user_id, actor.user_id, rawTip, gun, normSayac, genelSonuc,
        checklist.lastik_durumu, checklist.fren_durumu, checklist.aydinlatma_durumu, checklist.sivi_sizinti_durumu,
        checklist.kaporta_cam_durumu, checklist.guvenlik_ekipman_durumu, checklist.evrak_ruhsat_durumu, checklist.kabin_temizlik_durumu, notlar,
      ]
    );
  } catch (err) {
    if (err.code === '23505') throw new AppError(409, 'HANDOVER_ALREADY_RECORDED', 'Bu zimmet için bu muayene tipi zaten kaydedilmiş.');
    throw err;
  }

  const row = ins.rows[0];
  row.sayac_degeri = Number(row.sayac_degeri);
  row.belgeler = await bindHandoverKeysTx(client, actor, { muayeneId: row.muayene_id, aracId: arac.arac_id, orgId: arac.org_id, keys: input.belge_anahtarlari });

  let woOut = null;
  if (input.otomatik_is_emri !== false && (genelSonuc === 'KUSURLU' || genelSonuc === 'KRITIK')) {
    const tipEtiket = rawTip === 'TESLIM_ALMA' ? 'Teslim Alma' : 'Teslim Etme';
    const baslik = `${arac.plaka} Zimmet Muayene Arızası (${tipEtiket})`.slice(0, 160);
    const aciklama = [defects.length > 0 ? `Tespit edilen kusurlar: ${defects.join(', ')}` : `Genel sonuç: ${genelSonuc}`, notlar ? `Not: ${notlar}` : null].filter(Boolean).join('\n');
    const trustedKalemler = (defectEntries.length > 0 ? defectEntries : [{ col: 'genel', label: 'Genel Muayene Kusuru', val: genelSonuc }]).map((d, idx) => ({
      kalem_id: `ZM-${row.muayene_id}-${idx + 1}`, ad: `${d.label} (${d.val === 'KRITIK' ? 'KRİTİK' : 'KUSURLU'})`.slice(0, 160),
      aciklama: `${d.label} — Saha zimmet muayenesi (${d.val})`.slice(0, 160), tur: 'ISCILIK', miktar: 1, birim_fiyat: 0, tutar: 0,
    }));
    woOut = await createWorkOrderTx(client, actor, {
      arac_id: arac.arac_id, baslik, aciklama, kategori: 'ariza', oncelik: genelSonuc === 'KRITIK' ? 'kritik' : 'yuksek', bildirilen_sayac: normSayac,
    }, { lockedArac: arac, trustedKalemler });
    await client.query('UPDATE zimmet_muayeneleri SET olusmus_is_emri_id = $2 WHERE muayene_id = $1', [row.muayene_id, woOut.row.is_emri_id]);
    Object.assign(row, { olusmus_is_emri_id: woOut.row.is_emri_id, is_emri_id: woOut.row.is_emri_id, is_emri_durum: woOut.row.durum, is_emri_oncelik: woOut.row.oncelik });
    if (woOut.auditCtx) {
      await insertAuditRowTx(client, actor, { orgId: arac.org_id, eylem: woOut.auditCtx.eylem, varlikTipi: woOut.auditCtx.varlik_tipi, varlikId: woOut.auditCtx.varlik_id, ozet: woOut.auditCtx.ozet, detay: woOut.auditCtx.detay, ipAdresi: input.ipAdresi });
    }
  }

  await syncVehicleMeterTx(client, actor, { aracId: arac.arac_id, sayacDegeri: normSayac, okumaTarihi: gun, kaynak: 'MUAYENE', notlar, lockedArac: arac });
  await insertAuditRowTx(client, actor, {
    orgId: arac.org_id, eylem: 'ZIMMET_MUAYENE_EKLENDI', varlikTipi: 'zimmet', varlikId: row.muayene_id,
    ozet: `${arac.plaka} aracı için ${rawTip} muayenesi (${genelSonuc}) kaydedildi.`,
    detay: { atama_id: atamaId, arac_id: arac.arac_id, muayene_tipi: rawTip, genel_sonuc: genelSonuc, sayac_degeri: normSayac, olusmus_is_emri_id: row.olusmus_is_emri_id || null },
    ipAdresi: input.ipAdresi,
  });

  return { row, is_emri: woOut?.row || null, assignment: closedAssignment, auditPersistedInTx: true };
};

module.exports = { CHECKLIST_LABELS, hasZimmetWritePermission, recordHandoverInspectionTx };
