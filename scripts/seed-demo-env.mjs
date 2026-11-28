import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  DEMO_PASSWORD, DEMO_LEAD_PREFIX, DEMO_ORGS, DEMO_USERS, DEMO_PARTS,
  todayTR, addDaysISO, buildDemoVehicles, buildVehicleSeries, seedDemoVaultAndNotifications,
} from './seed-data/demoBlueprint.mjs';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const DEFAULT_BACKEND_ENV = path.join(ROOT_DIR, 'Backend', '.env');
const require = createRequire(import.meta.url);
const { Pool } = require('../Backend/node_modules/pg');
const bcrypt = require('../Backend/node_modules/bcrypt');
const { runMigrations } = require('../Backend/scripts/migrate.js');
const { writeLocalObject, pruneOrphanLocalVaultFiles } = require('../Backend/utils/localVaultDriver.js');

export const SEED_DEMO_LOCK_KEY = [1414681939, 47];
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const PROD_DB_RE = /(?:^|[-_.])prod(?:uction)?(?:$|[-_.])/i;

function loadEnvFile(filePath) {
  const abs = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(abs)) throw new Error(`Env dosyasi bulunamadi: ${filePath}`);
  const parsed = {};
  for (const rawLine of fs.readFileSync(abs, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    parsed[line.slice(0, eq).trim()] = val;
  }
  return parsed;
}

export function assertSafeSeedEnvironment(env = {}) {
  const nodeEnv = String(env.NODE_ENV || '').trim().toLowerCase();
  if (nodeEnv === 'production') {
    throw Object.assign(new Error('SEED_FORBIDDEN_IN_PROD: NODE_ENV=production ortaminda seed:demo calistirilamaz.'), { code: 'SEED_FORBIDDEN_IN_PROD' });
  }
  const dbUrl = typeof env.DATABASE_URL === 'string' ? env.DATABASE_URL.trim() : '';
  let host = String(env.DB_HOST || '').trim().toLowerCase();
  let dbName = String(env.DB_NAME || '').trim();
  if (dbUrl) {
    let parsed;
    try { parsed = new URL(dbUrl); } catch {
      throw Object.assign(new Error('INVALID_DATABASE_URL: Gecersiz DATABASE_URL bicimi.'), { code: 'INVALID_DATABASE_URL' });
    }
    host = (parsed.hostname || '').toLowerCase();
    dbName = decodeURIComponent((parsed.pathname || '').replace(/^\/+/, ''));
  }
  if (!host) throw Object.assign(new Error('MISSING_DB_HOST: DATABASE_URL veya DB_HOST tanimli degil.'), { code: 'MISSING_DB_HOST' });
  const isUnixSocket = host.startsWith('/var/run/postgresql') || host.startsWith('/tmp');
  if (!LOOPBACK_HOSTS.has(host) && !isUnixSocket) {
    throw Object.assign(new Error(`SEED_REMOTE_DB_BLOCKED: Yalniz yerel test veritabanina izin verilir (hedef: ${host}).`), { code: 'SEED_REMOTE_DB_BLOCKED' });
  }
  if (PROD_DB_RE.test(dbName)) throw Object.assign(new Error(`SEED_PROD_DB_BLOCKED: Uretim veritabani adina (${dbName}) tohumlama yapilamaz.`), { code: 'SEED_PROD_DB_BLOCKED' });
  return { host, dbName };
}

function createPoolFromEnv(env) {
  const dbUrl = typeof env.DATABASE_URL === 'string' ? env.DATABASE_URL.trim() : '';
  if (dbUrl) return new Pool({ connectionString: dbUrl });
  return new Pool({ host: env.DB_HOST, port: Number(env.DB_PORT || 5432), user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME });
}

export async function seedDemoEnvironment(options = {}) {
  const env = options.env || process.env;
  assertSafeSeedEnvironment(env);
  const today = options.today || todayTR(options.now || new Date());
  const bcryptRounds = Number.isInteger(options.bcryptRounds) ? options.bcryptRounds : 10;
  const pool = options.pool || createPoolFromEnv(env);
  const ownsPool = !options.pool;

  if (options.ensureMigrations !== false) {
    await runMigrations(pool, options.schema ? { schema: options.schema } : {});
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, bcryptRounds);
  let client = null;
  let settled = false;

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    if (options.schema) await client.query(`SET LOCAL search_path TO "${options.schema}"`);
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', SEED_DEMO_LOCK_KEY);

    const orgIds = {};
    for (const org of Object.values(DEMO_ORGS)) {
      const r = await client.query(
        `INSERT INTO organizations (unvan, vergi_no, plan_tipi, aktif, aylik_yakit_butcesi, aylik_bakim_butcesi)
         VALUES ($1, $2, $3, TRUE, $4, $5)
         ON CONFLICT (vergi_no) DO UPDATE SET unvan = EXCLUDED.unvan, plan_tipi = EXCLUDED.plan_tipi, aktif = TRUE,
           aylik_yakit_butcesi = EXCLUDED.aylik_yakit_butcesi, aylik_bakim_butcesi = EXCLUDED.aylik_bakim_butcesi
         RETURNING org_id`,
        [org.unvan, org.vergi_no, org.plan_tipi, org.aylik_yakit_butcesi, org.aylik_bakim_butcesi]
      );
      orgIds[org.key] = r.rows[0].org_id;
    }

    const userIds = {};
    for (const u of DEMO_USERS) {
      const r = await client.query(
        `INSERT INTO users (ad_soyad, email, sifre, telefon, org_id, role, yetkiler, aktif_mi)
         VALUES ($1, $2, $3, $4, $5, $6::user_role_type, $7::jsonb, $8)
         ON CONFLICT (email) DO UPDATE SET ad_soyad = EXCLUDED.ad_soyad, sifre = EXCLUDED.sifre, telefon = EXCLUDED.telefon,
           org_id = EXCLUDED.org_id, role = EXCLUDED.role, yetkiler = EXCLUDED.yetkiler, aktif_mi = EXCLUDED.aktif_mi
         RETURNING user_id`,
        [u.ad_soyad, u.email, passwordHash, u.telefon, orgIds[u.orgKey], u.role, JSON.stringify(u.yetkiler), u.aktif_mi]
      );
      userIds[u.key] = r.rows[0].user_id;
    }

    const vehicles = buildDemoVehicles(today);
    const aracIds = {};
    for (const v of vehicles) {
      const r = await client.query(
        `INSERT INTO araclar (
           plaka, kategori, marka, model, yil, kullanici_id, org_id, guncel_km, guncel_calisma_saati, sayac_tipi,
           onerilen_bakim_km, triger_degisim_km, calisma_saati_bakim, muayene_tarihi, sigorta_tarihi, kasko_tarihi,
           depo_kapasitesi_l, hedef_tuketim, son_enlem, son_boylam, son_konum_adi, son_konum_zamani,
           arsivlendi_mi, arsiv_tarihi, arsiv_nedeni
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
           CASE WHEN $19::numeric IS NULL THEN NULL ELSE NOW() - INTERVAL '18 minutes' END,
           $22::boolean, CASE WHEN $22::boolean THEN NOW() - INTERVAL '120 days' ELSE NULL END, $23
         )
         ON CONFLICT (org_id, plaka) DO UPDATE SET kategori = EXCLUDED.kategori, marka = EXCLUDED.marka, model = EXCLUDED.model,
           yil = EXCLUDED.yil, kullanici_id = EXCLUDED.kullanici_id, org_id = EXCLUDED.org_id, guncel_km = EXCLUDED.guncel_km,
           guncel_calisma_saati = EXCLUDED.guncel_calisma_saati, sayac_tipi = EXCLUDED.sayac_tipi,
           onerilen_bakim_km = EXCLUDED.onerilen_bakim_km, triger_degisim_km = EXCLUDED.triger_degisim_km,
           calisma_saati_bakim = EXCLUDED.calisma_saati_bakim, muayene_tarihi = EXCLUDED.muayene_tarihi,
           sigorta_tarihi = EXCLUDED.sigorta_tarihi, kasko_tarihi = EXCLUDED.kasko_tarihi,
           depo_kapasitesi_l = EXCLUDED.depo_kapasitesi_l, hedef_tuketim = EXCLUDED.hedef_tuketim,
           son_enlem = EXCLUDED.son_enlem, son_boylam = EXCLUDED.son_boylam, son_konum_adi = EXCLUDED.son_konum_adi,
           son_konum_zamani = EXCLUDED.son_konum_zamani, arsivlendi_mi = EXCLUDED.arsivlendi_mi,
           arsiv_tarihi = EXCLUDED.arsiv_tarihi, arsiv_nedeni = EXCLUDED.arsiv_nedeni
         RETURNING arac_id`,
        [
          v.plaka, v.kategori, v.marka, v.model, v.yil, userIds[v.ownerKey], orgIds[v.orgKey], v.guncel_km, v.guncel_calisma_saati,
          v.sayac_tipi, v.onerilen_bakim_km, v.triger_degisim_km, v.calisma_saati_bakim, v.muayene_tarihi, v.sigorta_tarihi,
          v.kasko_tarihi, v.depo_kapasitesi_l, v.hedef_tuketim, v.son_enlem, v.son_boylam, v.son_konum_adi || null,
          v.arsivlendi_mi, v.arsiv_nedeni || null,
        ]
      );
      aracIds[v.key] = r.rows[0].arac_id;
    }

    const demoOrgList = Object.values(orgIds), demoAracList = Object.values(aracIds), demoUserList = Object.values(userIds);
    // Ters-topolojik silim zırhı (ON DELETE RESTRICT 23503 koruması)
    await client.query('DELETE FROM zimmet_muayeneleri WHERE org_id = ANY($1::int[]) OR arac_id = ANY($2::int[])', [demoOrgList, demoAracList]);
    await client.query('DELETE FROM arac_sofor_atamalari WHERE arac_id = ANY($1::int[]) OR sofor_user_id = ANY($2::int[])', [demoAracList, demoUserList]);
    await client.query('DELETE FROM belge_kasasi WHERE org_id = ANY($1::int[]) OR arac_id = ANY($2::int[])', [demoOrgList, demoAracList]);
    await client.query('DELETE FROM yakit_anomalileri WHERE org_id = ANY($1::int[]) OR arac_id = ANY($2::int[])', [demoOrgList, demoAracList]);
    await client.query('DELETE FROM sayac_okumalari WHERE org_id = ANY($1::int[]) OR arac_id = ANY($2::int[])', [demoOrgList, demoAracList]);
    await client.query('DELETE FROM yakitlar WHERE arac_id = ANY($1::int[])', [demoAracList]);
    await client.query('DELETE FROM bakimlar WHERE arac_id = ANY($1::int[])', [demoAracList]);
    await client.query('DELETE FROM is_emirleri WHERE org_id = ANY($1::int[]) OR arac_id = ANY($2::int[])', [demoOrgList, demoAracList]);
    await client.query('DELETE FROM parca_takip WHERE arac_id = ANY($1::int[])', [demoAracList]);
    await client.query('DELETE FROM bildirim_olaylari WHERE org_id = ANY($1::int[]) OR arac_id = ANY($2::int[])', [demoOrgList, demoAracList]);
    await client.query('DELETE FROM denetim_kayitlari WHERE org_id = ANY($1::int[]) OR user_id = ANY($2::int[])', [demoOrgList, demoUserList]);
    await client.query('DELETE FROM geri_bildirimler WHERE org_id = ANY($1::int[]) OR son_istek_id LIKE $2', [demoOrgList, `${DEMO_LEAD_PREFIX}%`]);

    let yakitCount = 0, bakimCount = 0, anomaliCount = 0;
    const latestBakimByVKey = {};
    for (const v of vehicles) {
      const { yakitlar, bakimlar } = buildVehicleSeries(v, today);
      const aracId = aracIds[v.key], orgId = orgIds[v.orgKey], creatorId = userIds[v.ownerKey];
      for (const y of yakitlar) {
        const yr = await client.query(
          `INSERT INTO yakitlar (arac_id, yakit_tipi, tarih, litre, tutar, km, fatura_no, notlar, olusturan_user_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING yakit_id`,
          [aracId, y.yakit_tipi, y.tarih, y.litre, y.tutar, y.km, y.fatura_no, y.notlar, creatorId]
        );
        yakitCount += 1;
        if (y.isSpike) {
          const birim = v.sayac_tipi === 'SMH' ? 'L/saat' : 'L/100km';
          await client.query(
            `INSERT INTO yakit_anomalileri (org_id, arac_id, yakit_id, tip, seviye, olculen_deger, beklenen_esik, aciklama, durum)
             VALUES ($1,$2,$3,'yuksek_tuketim','kritik',$4,$5,$6,'acik') ON CONFLICT (yakit_id, tip) DO NOTHING`,
            [orgId, aracId, yr.rows[0].yakit_id, y.olculenTuketim, y.beklenenEsik, `${v.plaka}: Tüketim (${y.olculenTuketim} ${birim}), hedef +2σ eşiğini (${y.beklenenEsik} ${birim}) aştı.`]
          );
          anomaliCount += 1;
        }
      }
      for (const b of bakimlar) {
        const br = await client.query(
          `INSERT INTO bakimlar (arac_id, bakim_tipi, tarih, km, maliyet, fatura_no, notlar, olusturan_user_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING bakim_id`,
          [aracId, b.bakim_tipi, b.tarih, b.km, b.maliyet, b.fatura_no, b.notlar, creatorId]
        );
        bakimCount += 1;
        latestBakimByVKey[v.key] = br.rows[0].bakim_id;
      }
    }

    for (const p of DEMO_PARTS) {
      await client.query(
        `INSERT INTO parca_takip (arac_id, parca_adi, son_degisim_km, degisim_araligi_km, son_degisim_tarihi, maliyet, notlar)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (arac_id, parca_adi) DO UPDATE SET
           son_degisim_km = EXCLUDED.son_degisim_km, degisim_araligi_km = EXCLUDED.degisim_araligi_km,
           son_degisim_tarihi = EXCLUDED.son_degisim_tarihi, maliyet = EXCLUDED.maliyet, notlar = EXCLUDED.notlar`,
        [aracIds[p.vKey], p.parca_adi, p.son_degisim_km, p.degisim_araligi_km, addDaysISO(today, p.dayOff), p.maliyet, p.notlar]
      );
    }

    const histA = await client.query(
      `INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, atanma_tarihi, teslim_tarihi, aktif)
       VALUES ($1,$2,$3::timestamptz,$4::timestamptz,FALSE), ($5,$6,$7::timestamptz,$8::timestamptz,FALSE) RETURNING atama_id`,
      [aracIds.A_TRK_2, userIds.DRV_IDLE_A, `${addDaysISO(today, -150)}T08:00:00+03:00`, `${addDaysISO(today, -45)}T17:30:00+03:00`,
       aracIds.A_DMP_1, userIds.DRV_DISABLED_A, `${addDaysISO(today, -240)}T08:00:00+03:00`, `${addDaysISO(today, -110)}T18:00:00+03:00`]
    );
    const actA = await client.query(
      `INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, atanma_tarihi, aktif)
       VALUES ($1,$2,$3::timestamptz,TRUE), ($4,$5,$6::timestamptz,TRUE), ($7,$8,$9::timestamptz,TRUE) RETURNING atama_id`,
      [aracIds.A_TRK_1, userIds.DRV_KM_A, `${addDaysISO(today, -40)}T08:30:00+03:00`,
       aracIds.A_EKS_1, userIds.DRV_SMH_A, `${addDaysISO(today, -32)}T07:45:00+03:00`,
       aracIds.B_TRK_1, userIds.DRV_B, `${addDaysISO(today, -25)}T09:00:00+03:00`]
    );
    const zmIns = await client.query(
      `INSERT INTO zimmet_muayeneleri (org_id, atama_id, arac_id, sofor_user_id, yapan_user_id, muayene_tipi, muayene_tarihi, sayac_degeri, genel_sonuc, fren_durumu, lastik_durumu, notlar)
       VALUES ($1,$2,$3,$4,$5,'TESLIM_ALMA',$6,176000,'TEMIZ','OK','OK','Gebze saha teslim muayenesi temiz'),
              ($1,$7,$8,$9,$5,'TESLIM_ALMA',$10,6180,'KUSURLU','OK','KUSURLU','Sağ palet gergi burcunda hafif boşluk'),
              ($1,$11,$12,$13,$5,'TESLIM_ETME',$14,238500,'TEMIZ','OK','OK','Vardiya sonu eksiksiz iade') RETURNING muayene_id`,
      [orgIds.ORG_A, actA.rows[0].atama_id, aracIds.A_TRK_1, userIds.DRV_KM_A, userIds.FM_FIN_A, addDaysISO(today, -40),
       actA.rows[1].atama_id, aracIds.A_EKS_1, userIds.DRV_SMH_A, addDaysISO(today, -32),
       histA.rows[0].atama_id, aracIds.A_TRK_2, userIds.DRV_IDLE_A, addDaysISO(today, -45)]
    );

    const mkHist = (entries) => JSON.stringify(entries);
    const wos = [
      [orgIds.ORG_A, aracIds.A_TRK_2, userIds.FM_FIN_A, null, 'Ön aks fren balatası ömür aşımı değişimi', 'ariza', 'kritik', 'acik', 246800, 'Mersin Ağır Vasıta Servisi', 22500, null, addDaysISO(today, 3), null, mkHist([{ durum: 'acik', tarih: `${addDaysISO(today, -1)}T09:15:00+03:00`, user_id: userIds.FM_FIN_A, ad_soyad: 'Selin Aksoy', aciklama: 'İş emri açıldı' }])],
      [orgIds.ORG_A, aracIds.A_KMY_1, userIds.FM_NOFIN_A, null, 'Şanzıman basınç sensörü ve periyodik revizyon', 'periyodik_bakim', 'yuksek', 'serviste', 96400, 'Gaziantep Yetkili Atölye', 34800, null, addDaysISO(today, 2), null, mkHist([{ durum: 'acik', tarih: `${addDaysISO(today, -2)}T10:00:00+03:00`, user_id: userIds.FM_NOFIN_A, ad_soyad: 'Deniz Yıldırım', aciklama: 'İş emri açıldı' }, { durum: 'serviste', tarih: `${addDaysISO(today, -1)}T14:30:00+03:00`, user_id: userIds.FM_NOFIN_A, ad_soyad: 'Deniz Yıldırım', aciklama: 'İş emri servise alındı' }])],
      [orgIds.ORG_A, aracIds.A_EKS_1, userIds.DRV_SMH_A, null, 'Hidrolik pompa filtresi basınç uyarısı (500 SMH)', 'periyodik_bakim', 'kritik', 'acik', 6420, 'Kazan Saha Atölyesi', 16400, null, addDaysISO(today, 4), null, mkHist([{ durum: 'acik', tarih: `${addDaysISO(today, -1)}T08:20:00+03:00`, user_id: userIds.DRV_SMH_A, ad_soyad: 'Hakan Demir', aciklama: 'İş emri açıldı' }])],
      [orgIds.ORG_A, aracIds.A_TRK_1, userIds.FM_FIN_A, latestBakimByVKey.A_TRK_1, '180.000 km ağır bakım ve yağ seti yenileme', 'periyodik_bakim', 'normal', 'tamamlandi', 180500, 'Gebze Merkez Servis', 24000, 24800, addDaysISO(today, -6), `${addDaysISO(today, -6)}T16:00:00+03:00`, mkHist([{ durum: 'acik', tarih: `${addDaysISO(today, -8)}T09:00:00+03:00`, user_id: userIds.FM_FIN_A, ad_soyad: 'Selin Aksoy', aciklama: 'İş emri açıldı' }, { durum: 'serviste', tarih: `${addDaysISO(today, -7)}T11:00:00+03:00`, user_id: userIds.FM_FIN_A, ad_soyad: 'Selin Aksoy', aciklama: 'İş emri servise alındı' }, { durum: 'tamamlandi', tarih: `${addDaysISO(today, -6)}T16:00:00+03:00`, user_id: userIds.FM_FIN_A, ad_soyad: 'Selin Aksoy', aciklama: 'Ağır bakım tamamlandı' }])],
      [orgIds.ORG_A, aracIds.A_TNK_1, userIds.FM_NOFIN_A, null, 'ADR vana sızdırmazlık kontrol talebi (mükerrer)', 'diger', 'dusuk', 'iptal', 310000, null, 4500, null, addDaysISO(today, -12), `${addDaysISO(today, -11)}T11:00:00+03:00`, mkHist([{ durum: 'acik', tarih: `${addDaysISO(today, -12)}T09:30:00+03:00`, user_id: userIds.FM_NOFIN_A, ad_soyad: 'Deniz Yıldırım', aciklama: 'İş emri açıldı' }, { durum: 'iptal', tarih: `${addDaysISO(today, -11)}T11:00:00+03:00`, user_id: userIds.FM_NOFIN_A, ad_soyad: 'Deniz Yıldırım', aciklama: 'Mükerrer kayıt kapatıldı' }])],
      [orgIds.ORG_B, aracIds.B_TRK_1, userIds.FM_B, null, 'ORG-B periyodik filtre kontrolü', 'periyodik_bakim', 'normal', 'acik', 152000, 'Bursa Servis', 12000, null, addDaysISO(today, 7), null, mkHist([{ durum: 'acik', tarih: `${addDaysISO(today, -1)}T10:10:00+03:00`, user_id: userIds.FM_B, ad_soyad: 'Kemal Özkan', aciklama: 'İş emri açıldı' }])],
    ];
    const woIds = [];
    for (const w of wos) {
      const wr = await client.query(
        `INSERT INTO is_emirleri (org_id, arac_id, acan_user_id, olusulan_bakim_id, baslik, kategori, oncelik, durum, bildirilen_sayac, servis_adi, tahmini_maliyet, gerceklesen_maliyet, planlanan_tarih, kapanis_tarihi, durum_gecmisi, red_iptal_nedeni)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::varchar,$9,$10,$11,$12,$13,$14::timestamptz,$15::jsonb, CASE WHEN $8::text='iptal' THEN 'Mükerrer kayıt kapatıldı' ELSE NULL END) RETURNING is_emri_id`,
        w
      );
      woIds.push(wr.rows[0].is_emri_id);
    }

    const { vaultKeys, ...extraCounts } = await seedDemoVaultAndNotifications(client, {
      orgIds, userIds, aracIds, woIds, muayeneIds: zmIns.rows.map((r) => r.muayene_id),
      latestBakimByVKey, today, writeLocalObjectFn: options.schema ? null : writeLocalObject,
    });
    if (!options.schema) await pruneOrphanLocalVaultFiles(vaultKeys);

    const mkMsg = (id, tip, ad, metin, dOff) => ({ id, gonderen_tip: tip, gonderen_ad: ad, metin, tarih: `${addDaysISO(today, dOff)}T10:15:00+03:00` });
    const fbs = [
      [orgIds.ORG_A, userIds.DRV_KM_A, 'DRIVER', 'HATA', '41 TRS 603 mobil vinç GPS konum kesintisi bildirimi', '41 TRS 603 plakalı mobil vincin saha telemetrisi koordinat göndermiyor, anten soketi kontrol edilmeli.', '/app/harita', `${DEMO_LEAD_PREFIX}01`, 'ACIK', null, null, null, [mkMsg('m1', 'USER', 'Murat Kaya', '41 TRS 603 plakalı mobil vincin saha telemetrisi koordinat göndermiyor.', -2)]],
      [orgIds.ORG_A, userIds.FM_NOFIN_A, 'FLEET_MANAGER', 'ONERI', 'Saha vardiya devirlerinde SMH saat uyarısı', 'Ekskavatör ve loder vardiya kapanışlarında 500 SMH hidrolik filtre eşiği için otomatik iş emri taslağı öneriyoruz.', '/app/parcalar', `${DEMO_LEAD_PREFIX}02`, 'INCELENIYOR', null, null, null, [mkMsg('m2', 'USER', 'Deniz Yıldırım', '500 SMH hidrolik filtre eşiği için otomatik taslak önerisi.', -5), mkMsg('m3', 'ADMIN', 'TRUSS Ürün Ekibi', 'Öneriniz Faz S3 iş emri otomasyonu kapsamına alındı.', -4)]],
      [null, null, 'VISITOR', 'DEMO', '[DEMO] Karadeniz Ağır Nakliyat A.Ş.', '48 çekici ve 19 iş makinesi filomuz için çok kiracılı TCO ve yakıt anomali demosu talep ediyoruz.', '/', `${DEMO_LEAD_PREFIX}03`, 'COZULDU', 'Cemil Karaca', 'Karadeniz Ağır Nakliyat A.Ş.', 'cemil.karaca@karadeniznakliyat.com.tr', [mkMsg('m4', 'USER', 'Cemil Karaca', '48 çekici ve 19 iş makinesi için canlı demo talebi.', -9), mkMsg('m5', 'ADMIN', 'TRUSS Kurumsal Satış', 'Demo oturumu tamamlandı, kurumsal teklif iletildi.', -7)]],
    ];
    for (const f of fbs) {
      await client.query(`INSERT INTO geri_bildirimler (org_id, user_id, rol, kategori, baslik, mesaj, sayfa_yolu, son_istek_id, durum, ziyaretci_ad, ziyaretci_firma, ziyaretci_iletisim, mesajlar) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)`, [...f.slice(0, 12), JSON.stringify(f[12])]);
    }
    await client.query('COMMIT');
    settled = true;
    return {
      ok: true, today, orgIds, userIds, aracIds,
      counts: { orgs: demoOrgList.length, users: demoUserList.length, vehicles: demoAracList.length, yakitlar: yakitCount, bakimlar: bakimCount, anomaliler: anomaliCount, parcalar: DEMO_PARTS.length, is_emirleri: wos.length, geri_bildirimler: fbs.length, ...extraCounts },
    };
  } catch (err) {
    if (client && !settled) await client.query('ROLLBACK').catch(() => null);
    throw err;
  } finally {
    if (client) client.release();
    if (ownsPool) await pool.end().catch(() => null);
  }
}

async function runCli() {
  try {
    const json = process.argv.slice(2).includes('--json');
    const fallbackEnv = fs.existsSync(DEFAULT_BACKEND_ENV) ? loadEnvFile(DEFAULT_BACKEND_ENV) : {};
    const result = await seedDemoEnvironment({ env: { ...fallbackEnv, ...process.env } });
    if (json) console.log(JSON.stringify(result, null, 2));
    else console.log(`[seed-demo] PASS | today=${result.today} | orgs=${result.counts.orgs} | users=${result.counts.users} | vehicles=${result.counts.vehicles} | yakit=${result.counts.yakitlar} | bakim=${result.counts.bakimlar} | anomali=${result.counts.anomaliler}`);
  } catch (err) {
    console.error(`[seed-demo] FAIL [${err.code || 'ERROR'}]: ${err.message}`);
    process.exit(1);
  }
}
if (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename) runCli();
