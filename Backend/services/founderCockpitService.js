const AppError = require('../utils/AppError');
const withTransaction = require('../utils/withTransaction');
const { bugunTR } = require('../utils/dateUtils');
const { createTenantWithAdminTx, setTenantReadOnlyState, getTenantReadOnlyState } = require('./tenantProvisioningService');
const { seedVehicleDefaultPartsTx } = require('./parcaSablonService');
const { requestPasswordResetOtp } = require('./passwordResetOtpService');
const emailService = require('./emailService');
const { replyToFounderInboxItem } = require('./devDirectV2Service');

const PILOT_MARKER = '[PILOT_ORNEK_VERI]';
const FORBIDDEN_DEMO_EMAIL_RE = /@(?:trussdemo\.com\.tr|orgb-demo\.com\.tr|truss\.demo)/i;

function buildPilotSampleSpecs(orgId) {
  return [
    { plaka: `34 PLT ${orgId}01`, marka: 'Ford', model: 'Transit', yil: 2024, kat: 'Ticari / Van', tip: 'KM', km: 18400, smh: 0, bKm: 15000, bSh: null, lt: 52, tut: 2340, mal: 4850 },
    { plaka: `34 PLT ${orgId}02`, marka: 'Renault', model: 'Megane', yil: 2024, kat: 'Otomobil', tip: 'KM', km: 12600, smh: 0, bKm: 15000, bSh: null, lt: 41, tut: 1845, mal: 3900 },
    { plaka: `06 PLT ${orgId}03`, marka: 'Mercedes', model: 'Actros', yil: 2023, kat: 'Ağır Vasıta / Çekici', tip: 'KM', km: 84500, smh: 0, bKm: 60000, bSh: null, lt: 280, tut: 12600, mal: 14200 },
    { plaka: `06 PLT ${orgId}04`, marka: 'CAT', model: '320D Ekskavatör', yil: 2023, kat: 'İş Makinesi', tip: 'SMH', km: 0, smh: 1240, bKm: null, bSh: 250, lt: 165, tut: 7425, mal: 11800 },
    { plaka: `35 PLT ${orgId}05`, marka: 'JCB', model: '3CX Beko Loder', yil: 2024, kat: 'İş Makinesi', tip: 'SMH', km: 0, smh: 620, bKm: null, bSh: 250, lt: 95, tut: 4275, mal: 7600 },
  ];
}

async function seedPilotSampleAssetsTx(client, organization, adminUser) {
  const orgId = organization.org_id;
  const bugun = bugunTR();
  let count = 0;
  for (const sp of buildPilotSampleSpecs(orgId)) {
    const val = sp.tip === 'SMH' ? sp.smh : sp.km;
    const aracOut = await client.query(
      `INSERT INTO araclar (org_id, plaka, marka, model, yil, kategori, sayac_tipi, guncel_km, guncel_calisma_saati, onerilen_bakim_km, calisma_saati_bakim)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING arac_id`,
      [orgId, sp.plaka, sp.marka, sp.model, sp.yil, sp.kat, sp.tip, sp.km, sp.smh, sp.bKm, sp.bSh]
    );
    const aracId = aracOut.rows[0].arac_id;
    count += 1;
    await seedVehicleDefaultPartsTx(client, { aracId, sayacTipi: sp.tip, baslangicSayaci: val, yakitTipi: 'Dizel', kategoriAdi: sp.kat, onerilenBakimKm: sp.bKm, trigerDegisimKm: sp.tip === 'KM' ? 90000 : null, calismaSaatiBakim: sp.bSh, bugun });
    await client.query('UPDATE parca_takip SET notlar = $2 WHERE arac_id = $1', [aracId, PILOT_MARKER]);
    await client.query(`INSERT INTO sayac_okumalari (org_id, arac_id, okuyan_user_id, sayac_tipi, sayac_degeri, onceki_deger, kaynak, okuma_tarihi, notlar) VALUES ($1, $2, $3, $4, $5, 0, 'MANUEL', $6::date, $7)`, [orgId, aracId, adminUser.user_id, sp.tip, val, bugun, PILOT_MARKER]);
    await client.query(`INSERT INTO yakitlar (arac_id, yakit_tipi, tarih, litre, tutar, km, notlar, olusturan_user_id) VALUES ($1, 'Dizel', $2::date, $3, $4, $5, $6, $7)`, [aracId, bugun, sp.lt, sp.tut, val, PILOT_MARKER, adminUser.user_id]);
    await client.query(`INSERT INTO bakimlar (arac_id, bakim_tipi, tarih, km, maliyet, notlar, olusturan_user_id) VALUES ($1, 'Periyodik Bakım', $2::date, $3, $4, $5, $6)`, [aracId, bugun, val, sp.mal, PILOT_MARKER, adminUser.user_id]);
    await client.query(
      `INSERT INTO denetim_kayitlari (org_id, user_id, kullanici_eposta, kullanici_rol, eylem, varlik_tipi, varlik_id, ozet, detay_json) VALUES ($1, $2, $3, 'SYSTEM_ADMIN', 'ARAC_EKLENDI', 'arac', $4, $5, $6::jsonb)`,
      [orgId, adminUser.user_id, adminUser.email.slice(0, 160), aracId, `${sp.plaka} örnek varlığı eklendi ${PILOT_MARKER}`, JSON.stringify({ pilot_sample: true, plaka: sp.plaka, sayac_tipi: sp.tip })]
    );
  }
  return count;
}

async function listTenantsOverview(db) {
  const aggOut = await db.query(
    `SELECT o.org_id, o.unvan, o.vergi_no, o.plan_tipi, o.aktif, o.olusturulma_tarihi,
            (SELECT COUNT(*)::int FROM araclar a WHERE a.org_id = o.org_id AND a.arsivlendi_mi = FALSE) AS active_vehicles,
            (SELECT COUNT(*)::int FROM users u WHERE u.org_id = o.org_id AND u.aktif_mi = TRUE) AS active_users,
            (SELECT COUNT(*)::int FROM is_emirleri ie WHERE ie.org_id = o.org_id AND ie.durum IN ('acik', 'serviste')) AS open_work_orders,
            (SELECT COUNT(*)::int FROM araclar a WHERE a.org_id = o.org_id AND (
              EXISTS (SELECT 1 FROM denetim_kayitlari dk WHERE dk.org_id = o.org_id AND dk.varlik_tipi = 'arac' AND dk.varlik_id = a.arac_id AND (dk.detay_json->>'pilot_sample') = 'true')
              OR EXISTS (SELECT 1 FROM bakimlar b WHERE b.arac_id = a.arac_id AND b.notlar = $1))) AS pilot_sample_vehicles
     FROM organizations o ORDER BY o.org_id DESC`,
    [PILOT_MARKER]
  );
  return Promise.all(aggOut.rows.map(async (row) => {
    const ro = await getTenantReadOnlyState(db, row.org_id);
    const elapsedDays = Math.max(0, Math.floor((Date.now() - new Date(row.olusturulma_tarihi).getTime()) / 86_400_000));
    return {
      org_id: row.org_id, unvan: row.unvan, vergi_no: row.vergi_no || null, plan_tipi: row.plan_tipi, aktif: row.aktif,
      olusturulma_tarihi: row.olusturulma_tarihi, active_vehicles: row.active_vehicles, active_users: row.active_users,
      open_work_orders: row.open_work_orders, pilot_sample_vehicles: row.pilot_sample_vehicles,
      pilot_remaining_days: row.plan_tipi === 'PILOT' ? Math.max(0, 14 - elapsedDays) : null,
      suspended: ro.suspended, access_mode: ro.accessMode, suspension_reason: ro.reason,
    };
  }));
}

async function provisionTenantFromCockpit(db, input = {}, envOverride = null) {
  const planTipi = String(input.plan_tipi ?? input.planTipi ?? 'PILOT').trim().toUpperCase();
  if (!['PILOT', 'ENTERPRISE'].includes(planTipi)) throw new AppError(422, 'INVALID_PLAN_TYPE', 'Plan tipi PILOT veya ENTERPRISE olmalıdır.');
  const rawEmail = String(input.admin_email ?? input.adminEmail ?? input.email ?? '').trim();
  if (FORBIDDEN_DEMO_EMAIL_RE.test(rawEmail)) throw new AppError(422, 'DEMO_DOMAIN_FORBIDDEN', 'Demo e-posta alan adları canlı kiracı kurulumunda kullanılamaz.');
  const rawPass = input.admin_password ?? input.adminPassword ?? input.password;
  const hasPass = rawPass !== undefined && rawPass !== null && String(rawPass) !== '';
  const shouldSeed = Boolean(input.seed_pilot_sample) && planTipi === 'PILOT';
  const shouldOtp = input.send_welcome_otp === undefined ? true : Boolean(input.send_welcome_otp);
  const leadId = input.source_lead_id !== undefined && input.source_lead_id !== null && input.source_lead_id !== '' ? Number(input.source_lead_id) : null;

  const txOut = await withTransaction(async (client) => {
    const created = await createTenantWithAdminTx(client, {
      orgName: input.unvan ?? input.orgName, vergiNo: input.vergi_no ?? input.vergiNo, planTipi,
      faturaEposta: input.fatura_eposta ?? input.faturaEposta, adres: input.adres,
      adminName: input.admin_ad_soyad ?? input.adminName ?? input.ad_soyad, adminEmail: rawEmail,
      adminPassword: hasPass ? String(rawPass) : undefined, generatePassword: !hasPass, actorLabel: 'ops:cockpit',
    });
    const seededVehicles = shouldSeed ? await seedPilotSampleAssetsTx(client, created.organization, created.adminUser) : 0;
    if (Number.isInteger(leadId) && leadId > 0) {
      await client.query(`UPDATE geri_bildirimler SET durum = 'COZULDU', yonetici_notu = $2, guncellenme_tarihi = NOW() WHERE id = $1 AND org_id IS NULL`, [leadId, `Kiracı hazırlandı: ORG-#${created.organization.org_id} (${planTipi})`]);
    }
    return { ...created, seededVehicles };
  }, db);

  let inviteDispatched = false;
  const esc = emailService.escapeHtml;
  const mailOut = await emailService.sendTransactionalEmail({
    to: txOut.adminUser.email, subject: `TRUSS Kurumsal Hesabınız Hazır — ${txOut.organization.unvan}`,
    html: `<p>Sayın ${esc(txOut.adminUser.ad_soyad)},</p><p><strong>${esc(txOut.organization.unvan)}</strong> (${esc(planTipi)}) çalışma alanınız etkinleştirildi.</p>`,
    text: `Sayın ${txOut.adminUser.ad_soyad}, ${txOut.organization.unvan} (${planTipi}) TRUSS çalışma alanınız etkinleştirildi.`, category: 'tenant_welcome',
  }, envOverride).catch(() => null);
  if (mailOut?.sent) inviteDispatched = true;
  if (shouldOtp) {
    const otpOut = await requestPasswordResetOtp(db, { email: txOut.adminUser.email }, { env: envOverride || process.env }).catch(() => null);
    if (otpOut?.ok) inviteDispatched = true;
  }
  return { organization: txOut.organization, adminUser: txOut.adminUser, generatedPassword: txOut.generatedPassword, seededVehicles: txOut.seededVehicles, inviteDispatched };
}

async function updateTenantCockpitState(db, orgId, { action, reason, purge_pilot_sample } = {}) {
  const parsedOrgId = Number(orgId);
  if (!Number.isInteger(parsedOrgId) || parsedOrgId <= 0) throw new AppError(422, 'INVALID_ORG_ID', 'Geçerli pozitif kurum kimliği zorunludur.');
  const act = String(action || '').trim().toLowerCase();
  if (act === 'suspend' || act === 'resume') return setTenantReadOnlyState({ orgId: parsedOrgId, suspended: act === 'suspend', reason, actorLabel: 'ops:inbox' }, db);
  if (act !== 'upgrade_enterprise') throw new AppError(400, 'INVALID_TENANT_ACTION', 'İşlem suspend, resume veya upgrade_enterprise olmalıdır.');

  return withTransaction(async (client) => {
    const lockOut = await client.query('SELECT org_id, unvan, plan_tipi FROM organizations WHERE org_id = $1 FOR UPDATE', [parsedOrgId]);
    if (lockOut.rowCount === 0) throw new AppError(404, 'ORGANIZATION_NOT_FOUND', 'Kurum bulunamadı.');
    let purgedVehicles = 0;
    if (purge_pilot_sample === true) {
      const candOut = await client.query(
        `SELECT a.arac_id FROM araclar a WHERE a.org_id = $1 AND (
           EXISTS (SELECT 1 FROM denetim_kayitlari dk WHERE dk.org_id = $1 AND dk.varlik_tipi = 'arac' AND dk.varlik_id = a.arac_id AND (dk.detay_json->>'pilot_sample') = 'true')
           OR EXISTS (SELECT 1 FROM bakimlar b WHERE b.arac_id = a.arac_id AND b.notlar = $2)
           OR EXISTS (SELECT 1 FROM sayac_okumalari s WHERE s.org_id = $1 AND s.arac_id = a.arac_id AND s.notlar = $2))`,
        [parsedOrgId, PILOT_MARKER]
      );
      const pilotIds = candOut.rows.map((r) => r.arac_id);
      await client.query('DELETE FROM sayac_okumalari WHERE org_id = $1 AND notlar = $2', [parsedOrgId, PILOT_MARKER]);
      await client.query('DELETE FROM yakitlar USING araclar a WHERE yakitlar.arac_id = a.arac_id AND a.org_id = $1 AND yakitlar.notlar = $2', [parsedOrgId, PILOT_MARKER]);
      await client.query('DELETE FROM bakimlar USING araclar a WHERE bakimlar.arac_id = a.arac_id AND a.org_id = $1 AND bakimlar.notlar = $2', [parsedOrgId, PILOT_MARKER]);
      if (pilotIds.length > 0) {
        const cleanOut = await client.query(
          `SELECT a.arac_id FROM araclar a WHERE a.org_id = $1 AND a.arac_id = ANY($2::int[])
             AND NOT EXISTS (SELECT 1 FROM sayac_okumalari x WHERE x.arac_id = a.arac_id) AND NOT EXISTS (SELECT 1 FROM yakitlar x WHERE x.arac_id = a.arac_id)
             AND NOT EXISTS (SELECT 1 FROM bakimlar x WHERE x.arac_id = a.arac_id) AND NOT EXISTS (SELECT 1 FROM is_emirleri x WHERE x.arac_id = a.arac_id)
             AND NOT EXISTS (SELECT 1 FROM arac_sofor_atamalari x WHERE x.arac_id = a.arac_id) AND NOT EXISTS (SELECT 1 FROM belge_kasasi x WHERE x.arac_id = a.arac_id)
             AND NOT EXISTS (SELECT 1 FROM zimmet_muayeneleri x WHERE x.arac_id = a.arac_id)`,
          [parsedOrgId, pilotIds]
        );
        const delIds = cleanOut.rows.map((r) => r.arac_id);
        if (delIds.length > 0) {
          await client.query('DELETE FROM parca_takip WHERE arac_id = ANY($1::int[])', [delIds]);
          await client.query("DELETE FROM denetim_kayitlari WHERE org_id = $1 AND varlik_tipi = 'arac' AND varlik_id = ANY($2::int[])", [parsedOrgId, delIds]);
          purgedVehicles = (await client.query('DELETE FROM araclar WHERE org_id = $1 AND arac_id = ANY($2::int[])', [parsedOrgId, delIds])).rowCount;
        }
      }
    }
    await client.query("UPDATE organizations SET plan_tipi = 'ENTERPRISE' WHERE org_id = $1", [parsedOrgId]);
    const detail = { previous_plan: lockOut.rows[0].plan_tipi, plan_tipi: 'ENTERPRISE', purge_pilot_sample: Boolean(purge_pilot_sample), purged_vehicles: purgedVehicles, actor_label: 'ops:inbox' };
    await client.query(
      `INSERT INTO denetim_kayitlari (org_id, user_id, kullanici_eposta, kullanici_rol, eylem, varlik_tipi, varlik_id, ozet, detay_json) VALUES ($1, NULL, NULL, 'OPS_CLI', 'TENANT_PLAN_UPDATED', 'organizations', $1, $2, $3::jsonb)`,
      [parsedOrgId, `"${lockOut.rows[0].unvan}" planı ENTERPRISE olarak güncellendi.`, JSON.stringify(detail)]
    );
    return { orgId: parsedOrgId, orgName: lockOut.rows[0].unvan, plan_tipi: 'ENTERPRISE', purgedVehicles };
  }, db);
}

async function getSystemPulse(db) {
  const pulseOut = await db.query(
    `SELECT
       (SELECT COUNT(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS pg_active_connections,
       (SELECT COUNT(*)::int FROM organizations) AS total_tenants,
       (SELECT COUNT(*)::int FROM organizations WHERE plan_tipi = 'PILOT') AS pilot_tenants,
       (SELECT COUNT(*)::int FROM araclar WHERE arsivlendi_mi = FALSE) AS active_vehicles,
       (SELECT COUNT(*)::int FROM geri_bildirimler gb WHERE gb.org_id IS NOT NULL AND (gb.rol = 'DEV_DIRECT' OR gb.baslik LIKE '[DEV_DIRECT]%') AND gb.durum <> 'COZULDU') AS open_dev_direct,
       (SELECT COUNT(*)::int FROM geri_bildirimler gb WHERE gb.org_id IS NOT NULL AND (gb.rol = 'DEV_DIRECT' OR gb.baslik LIKE '[DEV_DIRECT]%') AND gb.durum <> 'COZULDU' AND EXISTS (SELECT 1 FROM jsonb_array_elements(gb.mesajlar) m WHERE m->>'aciliyet' = 'SAHA_DURUSU')) AS open_saha_durusu,
       (SELECT COUNT(*)::int FROM geri_bildirimler gb WHERE gb.org_id IS NULL AND gb.kategori = 'DEMO' AND gb.durum <> 'COZULDU') AS pending_demo_leads`
  );
  const r = pulseOut.rows[0] || {};
  const mem = process.memoryUsage();
  return {
    pg_active_connections: r.pg_active_connections ?? 0, total_tenants: r.total_tenants ?? 0, pilot_tenants: r.pilot_tenants ?? 0,
    active_vehicles: r.active_vehicles ?? 0, open_dev_direct: r.open_dev_direct ?? 0, open_saha_durusu: r.open_saha_durusu ?? 0,
    pending_demo_leads: r.pending_demo_leads ?? 0, uptime_sec: Math.round(process.uptime()),
    memory: { rssMb: Math.round((mem.rss / 1_048_576) * 10) / 10, heapUsedMb: Math.round((mem.heapUsed / 1_048_576) * 10) / 10 },
    modes: {
      public_self_register_mode: String(process.env.PUBLIC_SELF_REGISTER_MODE || 'disabled').trim().toLowerCase(),
      vault_driver: String(process.env.VAULT_DRIVER || process.env.DOC_VAULT_DRIVER || 'local').trim().toLowerCase(),
      node_env: String(process.env.NODE_ENV || 'development'),
    },
    checked_at: new Date().toISOString(),
  };
}

async function dispatchCockpitHttpAction(db, { method, pathname, body }) {
  const replyMatch = /^\/api\/items\/(\d+)\/reply$/.exec(pathname);
  if (replyMatch && method === 'POST') return { status: 200, payload: { ok: true, item: await replyToFounderInboxItem(db, Number(replyMatch[1]), body || {}) } };
  if (pathname === '/api/tenants' && method === 'GET') return { status: 200, payload: { ok: true, tenants: await listTenantsOverview(db) } };
  if (pathname === '/api/tenants/provision' && method === 'POST') return { status: 201, payload: { ok: true, ...(await provisionTenantFromCockpit(db, body || {})) } };
  const stateMatch = /^\/api\/tenants\/(\d+)\/state$/.exec(pathname);
  if (stateMatch && (method === 'POST' || method === 'PATCH')) return { status: 200, payload: { ok: true, state: await updateTenantCockpitState(db, Number(stateMatch[1]), body || {}) } };
  if (pathname === '/api/pulse' && method === 'GET') return { status: 200, payload: { ok: true, pulse: await getSystemPulse(db) } };
  return null;
}

module.exports = { PILOT_MARKER, listTenantsOverview, provisionTenantFromCockpit, updateTenantCockpitState, getSystemPulse, dispatchCockpitHttpAction };
