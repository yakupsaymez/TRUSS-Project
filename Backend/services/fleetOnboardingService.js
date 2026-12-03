const AppError = require('../utils/AppError');
const { bugunTR } = require('../utils/dateUtils');
const { normalizeHeaderKey } = require('../utils/csvTrHelpers');
const { normalizePlakaTR, seedVehicleDefaultPartsTx } = require('./parcaSablonService');
const { parseFleetOnboardingCsv } = require('./fleetOnboardingParser');

const foldKey = (val) => normalizeHeaderKey(val || '');

const resolveOrgId = (actor) => {
  const orgId = Number(actor?.orgId ?? actor?.org_id);
  if (!Number.isInteger(orgId) || orgId <= 0) {
    throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  }
  return orgId;
};

const loadExistingPlatesMap = async (db, orgId) => {
  const plateQuery = await db.query('SELECT plaka, arsivlendi_mi FROM araclar WHERE org_id = $1', [orgId]);
  const byPlate = new Map();
  for (const item of plateQuery.rows) byPlate.set(normalizePlakaTR(item.plaka), Boolean(item.arsivlendi_mi));
  return byPlate;
};

const loadCatalogMaps = async (db) => {
  const [katQuery, modelQuery] = await Promise.all([
    db.query('SELECT kategori_id, ad FROM ref_kategoriler WHERE aktif = TRUE ORDER BY sira_no ASC, kategori_id ASC'),
    db.query(
      `SELECT mo.model_id, mo.ad AS model_adi, ma.ad AS marka_adi, mo.kategori_id, ka.ad AS kategori_adi,
              v.varyant_id, v.yakit_tipi, v.onerilen_bakim_km, v.triger_degisim_km, v.calisma_saati_bakim
       FROM ref_modeller mo
       JOIN ref_markalar ma ON ma.marka_id = mo.marka_id AND ma.aktif = TRUE
       LEFT JOIN ref_kategoriler ka ON ka.kategori_id = mo.kategori_id AND ka.aktif = TRUE
       LEFT JOIN LATERAL (
         SELECT varyant_id, yakit_tipi, onerilen_bakim_km, triger_degisim_km, calisma_saati_bakim
         FROM ref_arac_varyantlari rv WHERE rv.model_id = mo.model_id ORDER BY rv.varyant_id ASC LIMIT 1
       ) v ON TRUE
       WHERE (mo.kategori_id IS NULL OR ka.kategori_id IS NOT NULL)
       ORDER BY mo.model_id ASC`
    ),
  ]);
  const katMap = new Map();
  for (const k of katQuery.rows) katMap.set(foldKey(k.ad), k);
  const tripleMap = new Map();
  const pairMap = new Map();
  for (const m of modelQuery.rows) {
    const [mk, md] = [foldKey(m.marka_adi), foldKey(m.model_adi)];
    if (!mk || !md) continue;
    const pairKey = `${mk}|${md}`;
    if (!pairMap.has(pairKey)) pairMap.set(pairKey, m);
    if (m.kategori_adi && !tripleMap.has(`${foldKey(m.kategori_adi)}|${pairKey}`)) {
      tripleMap.set(`${foldKey(m.kategori_adi)}|${pairKey}`, m);
    }
  }
  return { katMap, tripleMap, pairMap };
};

const enrichParsedRows = (parsedRows, existingPlates, { katMap, tripleMap, pairMap }) =>
  parsedRows.map((row) => {
    const katFold = foldKey(row.kategori);
    const matchedKat = katFold ? katMap.get(katFold) || null : null;
    const pairKey = `${foldKey(row.marka)}|${foldKey(row.model)}`;
    const hit = (katFold ? tripleMap.get(`${katFold}|${pairKey}`) : null) || pairMap.get(pairKey) || null;
    const defaultKatAdi = row.kategori || (row.sayacTipi === 'SMH' ? 'İş Makinesi' : 'Otomobil');
    const catalog = hit
      ? {
          catalogMatched: true,
          kategoriId: matchedKat?.kategori_id ?? hit.kategori_id ?? null,
          kategoriAdi: matchedKat?.ad || hit.kategori_adi || defaultKatAdi,
          varyantId: hit.varyant_id ?? null,
          yakitTipi: hit.yakit_tipi || 'Dizel',
          onerilenBakimKm: row.sayacTipi === 'KM' ? (Number(hit.onerilen_bakim_km) > 0 ? Number(hit.onerilen_bakim_km) : 15000) : null,
          calismaSaatiBakim: row.sayacTipi === 'SMH' ? (Number(hit.calisma_saati_bakim) > 0 ? Number(hit.calisma_saati_bakim) : 250) : null,
          trigerDegisimKmRaw: row.sayacTipi === 'KM' ? hit.triger_degisim_km : null,
        }
      : {
          catalogMatched: false, kategoriId: matchedKat?.kategori_id ?? null, kategoriAdi: defaultKatAdi,
          varyantId: null, yakitTipi: 'Dizel', onerilenBakimKm: row.sayacTipi === 'KM' ? 15000 : null,
          calismaSaatiBakim: row.sayacTipi === 'SMH' ? 250 : null, trigerDegisimKmRaw: null,
        };

    if (row.status === 'KABUL' && row.plaka && existingPlates.has(row.plaka)) {
      return {
        ...row, ...catalog, status: 'ATLANDI_MUKERRER', code: 'PLATE_ALREADY_EXISTS',
        reason: existingPlates.get(row.plaka) ? 'Plaka organizasyon arşivinde zaten kayıtlı.' : 'Plaka organizasyonda zaten kayıtlı.',
      };
    }
    return { ...row, ...catalog };
  });

const buildSummary = (rows) => ({
  totalRows: rows.length,
  validCount: rows.filter((r) => r.status === 'KABUL').length,
  duplicateCount: rows.filter((r) => r.status === 'ATLANDI_MUKERRER').length,
  errorCount: rows.filter((r) => r.status === 'HATALI').length,
});

const previewFleetCsv = async (pool, actor, { csvText } = {}) => {
  const orgId = resolveOrgId(actor);
  const parsed = parseFleetOnboardingCsv(csvText);
  const [existingPlates, catalogMaps] = await Promise.all([loadExistingPlatesMap(pool, orgId), loadCatalogMaps(pool)]);
  const enriched = enrichParsedRows(parsed.rows, existingPlates, catalogMaps);
  return {
    summary: buildSummary(enriched),
    rows: enriched.map((r) => ({
      rowNo: r.rowNo, status: r.status, code: r.code, reason: r.reason,
      plaka: r.plaka, kategori: r.kategoriAdi, marka: r.marka, model: r.model, yil: r.yil,
      sayacTipi: r.sayacTipi, baslangicSayac: r.baslangicSayac,
      muayeneTarihi: r.muayeneTarihi, sigortaTarihi: r.sigortaTarihi, kaskoTarihi: r.kaskoTarihi,
      sahaAdi: r.sahaAdi, mulkiyetTipi: r.mulkiyetTipi, catalogMatched: r.catalogMatched,
    })),
  };
};

const commitFleetCsv = async (pool, actor, { csvText, ipAddress = null } = {}) => {
  const orgId = resolveOrgId(actor);
  const parsed = parseFleetOnboardingCsv(csvText);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const orgLock = await client.query('SELECT org_id FROM organizations WHERE org_id = $1 FOR UPDATE', [orgId]);
    if (orgLock.rowCount === 0) throw new AppError(404, 'ORGANIZATION_NOT_FOUND', 'Organizasyon bulunamadı.');

    const existingPlates = await loadExistingPlatesMap(client, orgId);
    const catalogMaps = await loadCatalogMaps(client);
    const enriched = enrichParsedRows(parsed.rows, existingPlates, catalogMaps);
    const summaryCounts = buildSummary(enriched);
    const validRows = enriched.filter((r) => r.status === 'KABUL');
    if (validRows.length === 0) throw new AppError(422, 'GECERLI_ARAC_SATIRI_YOK', 'İçe aktarılacak geçerli araç satırı bulunamadı.');

    const bugun = bugunTR();
    const actorUserId = actor?.userId ? Number(actor.userId) : null;
    const actorEmail = actor?.email ? String(actor.email).trim().slice(0, 160) : null;
    const actorRole = actor?.role ? String(actor.role).trim().slice(0, 40) : null;
    const safeIp = ipAddress ? String(ipAddress).trim().slice(0, 64) : null;
    const createdList = [];

    for (const row of validRows) {
      const guncelKm = row.sayacTipi === 'SMH' ? 0 : row.baslangicSayac;
      const guncelSaat = row.sayacTipi === 'SMH' ? row.baslangicSayac : 0;
      const hasCoords = row.enlem !== null && row.boylam !== null;
      const ins = await client.query(
        `INSERT INTO araclar (
           plaka, kategori_id, kategori, marka, model, yil, org_id, guncel_km, guncel_calisma_saati, sayac_tipi,
           varyant_id, onerilen_bakim_km, calisma_saati_bakim, muayene_tarihi, sigorta_tarihi, kasko_tarihi,
           depo_kapasitesi_l, hedef_tuketim, son_konum_adi, son_enlem, son_boylam, son_konum_zamani
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
           $11, $12, $13, $14, $15, $16,
           $17, $18, $19, $20, $21, CASE WHEN $22::boolean THEN NOW() ELSE NULL END
         ) RETURNING arac_id, plaka, kategori, marka, model, yil, sayac_tipi`,
        [
          row.plaka, row.kategoriId, row.kategoriAdi, row.marka, row.model, row.yil, orgId, guncelKm, guncelSaat, row.sayacTipi,
          row.varyantId, row.onerilenBakimKm, row.calismaSaatiBakim, row.muayeneTarihi, row.sigortaTarihi, row.kaskoTarihi,
          row.depoKapasitesiL, row.hedefTuketim, row.sahaAdi, row.enlem, row.boylam, hasCoords,
        ]
      );
      const created = ins.rows[0];
      await seedVehicleDefaultPartsTx(client, {
        aracId: created.arac_id, sayacTipi: row.sayacTipi, baslangicSayaci: row.baslangicSayac,
        yakitTipi: row.yakitTipi, kategoriAdi: row.kategoriAdi, onerilenBakimKm: row.onerilenBakimKm,
        trigerDegisimKm: row.trigerDegisimKmRaw, calismaSaatiBakim: row.calismaSaatiBakim, bugun,
      });
      if (row.baslangicSayac > 0) {
        await client.query(
          `INSERT INTO sayac_okumalari (org_id, arac_id, okuyan_user_id, sayac_tipi, sayac_degeri, onceki_deger, kaynak, okuma_tarihi, notlar)
           VALUES ($1, $2, $3, $4, $5, NULL, 'MANUEL', $6, 'Toplu filo kurulumu başlangıç sayacı')`,
          [orgId, created.arac_id, actorUserId, row.sayacTipi, row.baslangicSayac, bugun]
        );
      }
      const detayJson = JSON.stringify({
        plaka: created.plaka, marka: created.marka, model: created.model, yil: created.yil,
        sayac_tipi: row.sayacTipi, mulkiyet_tipi: row.mulkiyetTipi, notlar: row.notlar || null,
        ...(row.sasiNo ? { sasi_no: row.sasiNo } : {}), kaynak: 'FILO_BASLANGIC_CSV',
      });
      await client.query(
        `INSERT INTO denetim_kayitlari (org_id, user_id, kullanici_eposta, kullanici_rol, eylem, varlik_tipi, varlik_id, ozet, detay_json, ip_adresi)
         VALUES ($1, $2, $3, $4, 'ARAC_EKLENDI', 'arac', $5, $6, $7::jsonb, $8)`,
        [orgId, actorUserId, actorEmail, actorRole, created.arac_id, `${created.plaka} plakalı araç (${created.marka} ${created.model}) toplu filo kurulumu ile eklendi.`, detayJson, safeIp]
      );
      createdList.push({ ...created, mulkiyet_tipi: row.mulkiyetTipi });
    }

    await client.query('COMMIT');
    return {
      message: 'Toplu filo kurulumu tamamlandı.',
      summary: { totalRows: summaryCounts.totalRows, createdCount: createdList.length, duplicateCount: summaryCounts.duplicateCount, errorCount: summaryCounts.errorCount },
      createdVehicles: createdList.slice(0, 50),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null);
    throw err;
  } finally {
    client.release();
  }
};

module.exports = { previewFleetCsv, commitFleetCsv };
