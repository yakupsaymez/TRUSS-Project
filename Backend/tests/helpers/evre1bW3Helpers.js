const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { buildListAraclarSql } = require('../../routes/arac/aracListQuery');
const { buildUnifiedTcoCteQuery } = require('../../services/tcoService');
const { bugunTR, gunEkleTR } = require('../../utils/dateUtils');

const ROOT_DIR = path.resolve(__dirname, '../../..');
const loadEsm = (rel) => import(pathToFileURL(path.join(ROOT_DIR, rel)).href);

function collectPlanNodes(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push({
    type: node['Node Type'],
    relation: node['Relation Name'] || null,
    index: node['Index Name'] || null,
  });
  for (const child of node.Plans || []) collectPlanNodes(child, out);
  return out;
}

async function verifyPureW3FrontendModules(today) {
  const [deriveMod, projMod, topoMod, vaultClientMod] = await Promise.all([
    loadEsm('Frontend/src/dashboard/data/derive.js'),
    loadEsm('Frontend/src/dashboard/data/liveProjectionHelpers.js'),
    loadEsm('Frontend/src/dashboard/charts/topo.js'),
    loadEsm('Frontend/src/dashboard/data/vaultClient.js'),
  ]);

  // BUG-18: FE derive HEPSİ karışık havuzda birim === null, ayrı kmBirim / smhBirim korunur
  const feAgg = deriveMod.aggregateMonthly(
    [
      { sayac_turu: 'KM', tco: [{ ym: '2026-11', yakit: 10000, bakim: 0, kullanim: 1000, litre: 300 }] },
      { sayac_turu: 'SMH', tco: [{ ym: '2026-11', yakit: 8000, bakim: 0, kullanim: 20, litre: 200 }] },
    ],
    ['2026-11']
  );
  assert.equal(feAgg[0].birim, null);
  assert.equal(feAgg[0].kmBirim, 10);
  assert.equal(feAgg[0].smhBirim, 400);

  // BUG-11: Bursa koordinatı Gebze'ye yamamaz; koordinatsız araç 'Saha atanmadı' döner
  const bursaSite = projMod.resolveVehicleSite({ son_konum_adi: 'Bursa Nilüfer Lojistik' }, 40.2215, 28.9432);
  assert.equal(bursaSite.ad.includes('Gebze'), false);
  assert.equal(bursaSite.ad, 'Bursa Nilüfer Lojistik');
  const noCoordSite = projMod.resolveVehicleSite({ son_konum_adi: null }, null, null);
  assert.equal(noCoordSite.ad, 'Saha atanmadı');
  assert.equal(noCoordSite.unmapped, true);

  // BUG-19: Yalnız durum === 'acik' anomali aktif kırmızı bayrak taşır; uydurma ±%9 sigma yoktur
  const anomMap = projMod.indexAnomaliesByYakit([
    { yakit_id: 11, durum: 'yoksayildi', tip: 'yuksek_tuketim', beklenen_esik: 35, olculen_deger: 45 },
    { yakit_id: 12, durum: 'acik', tip: 'yuksek_tuketim', beklenen_esik: 35, olculen_deger: 45.5 },
  ]);
  const dismissedFill = projMod.projectFuelFill({ y: { yakit_id: 11, tarih: today, km: 1200, litre: 90, tutar: 4000 }, prev: { km: 1000 }, id: 'ARAC-1', sayac_turu: 'KM', guncel_sayac: 1200, hedef: 28, fin: true, anomEntry: anomMap.get(11) });
  const openFill = projMod.projectFuelFill({ y: { yakit_id: 12, tarih: today, km: 1400, litre: 91, tutar: 4000 }, prev: { km: 1200 }, id: 'ARAC-1', sayac_turu: 'KM', guncel_sayac: 1400, hedef: 28, fin: true, anomEntry: anomMap.get(12) });
  assert.equal(dismissedFill.fillObj.aktif_anomali, false);
  assert.equal(openFill.fillObj.aktif_anomali, true);

  // FE-BUG-16: Tek nokta / dar sınırda 0.08° minimum tampon (0'a bölünme engeli)
  const singlePtProj = topoMod.projector({ latMin: 40.2215, latMax: 40.2215, lonMin: 28.9432, lonMax: 28.9432 });
  const [px, py] = singlePtProj(40.2215, 28.9432);
  assert.ok(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(singlePtProj.kmPx));
  assert.ok(singlePtProj.bounds.latMax - singlePtProj.bounds.latMin >= 0.08 - 1e-9);

  // FE-BUG-15: RAM tamponlama (file.arrayBuffer) öncesi boyut ve MIME reddi
  let ramReadCalled = false;
  const hugeFakeFile = {
    name: 'dev.pdf', type: 'application/pdf', size: 25 * 1024 * 1024,
    arrayBuffer: async () => { ramReadCalled = true; return new ArrayBuffer(8); },
  };
  const preSizeReject = await vaultClientMod.uploadAndBindVaultDocument({ aracNumId: 1, varlikTipi: 'is_emri', varlikId: 1, file: hugeFakeFile });
  assert.equal(preSizeReject.ok, false);
  assert.equal(preSizeReject.code, 'INVALID_FILE_SIZE');
  assert.equal(ramReadCalled, false, 'Geçersiz boyutta arrayBuffer() çağrılmamalı');

  const badMimeFile = {
    name: 'zararli.svg', type: 'image/svg+xml', size: 120,
    arrayBuffer: async () => { ramReadCalled = true; return new ArrayBuffer(8); },
  };
  const preMimeReject = await vaultClientMod.uploadAndBindVaultDocument({ aracNumId: 1, varlikTipi: 'is_emri', varlikId: 1, file: badMimeFile });
  assert.equal(preMimeReject.code, 'INVALID_MIME_TYPE');
  assert.equal(ramReadCalled, false, 'Geçersiz MIME tipinde arrayBuffer() çağrılmamalı');
}

async function verifyPgBug18ExplainPlans(pool, orgId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL enable_seqscan = off');
    const today = bugunTR();
    const cutoff30 = gunEkleTR(today, -30);
    const cutoff90 = gunEkleTR(today, -90);

    const listSql = buildListAraclarSql('a.org_id = $1', 'AND a.arsivlendi_mi = FALSE', 2);
    const expArac = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${listSql}`, [orgId, cutoff30]);
    const aracPlan = expArac.rows[0]['QUERY PLAN'][0];
    const aracNodes = collectPlanNodes(aracPlan.Plan);
    const bakimScans = aracNodes.filter((n) => n.relation === 'bakimlar');
    const yakitIdxUsed = aracNodes.some((n) => n.index === 'idx_yakitlar_arac_tarih_km');
    assert.equal(bakimScans.length, 1, 'listAraclar tekil bakimlar LATERAL taraması yapmalı');
    assert.equal(yakitIdxUsed, true, 'listAraclar idx_yakitlar_arac_tarih_km örtücü indeksini kullanmalı');

    const tcoSql = buildUnifiedTcoCteQuery('a.org_id = $1', 2, 3, false);
    const expTco = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${tcoSql}`, [orgId, cutoff90, today]);
    const tcoPlan = expTco.rows[0]['QUERY PLAN'][0];
    const tcoNodes = collectPlanNodes(tcoPlan.Plan);
    const parcaScans = tcoNodes.filter((n) => n.relation === 'parca_takip');
    assert.equal(parcaScans.length, 1, 'tcoService birleşik CTE parca_takip tablosunu tek geçişte okumalı');

    const expWo = await client.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
       SELECT ie.is_emri_id, ie.baslik, ie.durum, ie.olusturma_tarihi
       FROM is_emirleri ie
       INNER JOIN araclar a ON a.arac_id = ie.arac_id
       WHERE ie.org_id = $1 AND a.org_id = $1
       ORDER BY ie.olusturma_tarihi DESC, ie.is_emri_id DESC
       LIMIT 25 OFFSET 0`,
      [orgId]
    );
    const woPlan = expWo.rows[0]['QUERY PLAN'][0];
    const woNodes = collectPlanNodes(woPlan.Plan);
    const woUsesOrderIdx = woNodes.some((n) => n.index === 'idx_is_emirleri_org_tarih_id');
    const woHasTopSort = woPlan.Plan['Node Type'] === 'Limit' && woPlan.Plan.Plans?.[0]?.['Node Type'] === 'Sort';
    assert.equal(woUsesOrderIdx, true, 'is_emirleri sorgusu idx_is_emirleri_org_tarih_id bileşik indeksini kullanmalı');
    assert.equal(woHasTopSort, false, 'is_emirleri sıralaması indeks üzerinden Sort adımı olmadan yürümeli');

    const expAudit = await client.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
       SELECT dk.*, (SELECT u.ad_soyad FROM users u WHERE u.user_id = dk.user_id) AS kullanici_ad_soyad
       FROM denetim_kayitlari dk
       WHERE dk.org_id = $1
       ORDER BY dk.olusturma_tarihi DESC, dk.denetim_id DESC
       LIMIT 50 OFFSET 0`,
      [orgId]
    );
    const auditPlan = expAudit.rows[0]['QUERY PLAN'][0];
    const auditNodes = collectPlanNodes(auditPlan.Plan);
    const auditUsesIdx = auditNodes.some((n) => n.index === 'idx_denetim_org_tarih');
    const auditHasTopSort = auditPlan.Plan['Node Type'] === 'Limit' && auditPlan.Plan.Plans?.[0]?.['Node Type'] === 'Sort';
    assert.equal(auditUsesIdx, true, 'denetim_kayitlari sorgusu idx_denetim_org_tarih bileşik indeksini kullanmalı');
    assert.equal(auditHasTopSort, false, 'denetim_kayitlari sıralaması indeks üzerinden Sort adımı olmadan yürümeli');

    await client.query('ROLLBACK');
    return {
      listAraclarMs: aracPlan['Execution Time'],
      bakimLateralScans: bakimScans.length,
      yakitCoveringIdx: 'idx_yakitlar_arac_tarih_km',
      tcoUnifiedCteMs: tcoPlan['Execution Time'],
      isEmirleriOrderIdx: 'idx_is_emirleri_org_tarih_id',
      isEmirleriMs: woPlan['Execution Time'],
      denetimOrderIdx: 'idx_denetim_org_tarih',
      denetimMs: auditPlan['Execution Time'],
    };
  } finally {
    client.release();
  }
}

module.exports = { verifyPureW3FrontendModules, verifyPgBug18ExplainPlans };
