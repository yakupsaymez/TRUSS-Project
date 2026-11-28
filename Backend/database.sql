-- TRUSS Kurumsal Filo, İş Makinesi & Varlık Yönetimi SaaS
-- Kanonik Saf PostgreSQL 16 Şeması (21 Tablo — 000..013 ile %100 Katalog Eşitliği, 0 Tohum INSERT)

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type WHERE typname = 'user_role_type' AND typnamespace = current_schema()::regnamespace
  ) THEN
    CREATE TYPE user_role_type AS ENUM ('SYSTEM_ADMIN', 'FLEET_MANAGER', 'DRIVER');
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(80) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  checksum VARCHAR(64) NOT NULL,
  CONSTRAINT chk_schema_migrations_version CHECK (BTRIM(version) <> '' AND BTRIM(checksum) <> '')
);

CREATE TABLE IF NOT EXISTS organizations (
  org_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unvan VARCHAR(200) NOT NULL,
  vergi_no VARCHAR(20) UNIQUE,
  plan_tipi VARCHAR(30) NOT NULL DEFAULT 'ENTERPRISE',
  aktif BOOLEAN NOT NULL DEFAULT TRUE,
  olusturulma_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  aylik_yakit_butcesi NUMERIC(12, 2) NOT NULL DEFAULT 50000,
  aylik_bakim_butcesi NUMERIC(12, 2) NOT NULL DEFAULT 25000,
  CONSTRAINT chk_organizations_unvan_dolu CHECK (BTRIM(unvan) <> ''),
  CONSTRAINT chk_organizations_yakit_butcesi CHECK (aylik_yakit_butcesi >= 0),
  CONSTRAINT chk_organizations_bakim_butcesi CHECK (aylik_bakim_butcesi >= 0),
  CONSTRAINT chk_organizations_vergi_no CHECK (vergi_no IS NULL OR BTRIM(vergi_no) <> '')
);

CREATE TABLE IF NOT EXISTS users (
  user_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ad_soyad VARCHAR(150) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  sifre VARCHAR(255) NOT NULL,
  kayit_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  telefon VARCHAR(20),
  email_bildirim_aktif BOOLEAN NOT NULL DEFAULT TRUE,
  sms_bildirim_aktif BOOLEAN NOT NULL DEFAULT TRUE,
  dil VARCHAR(10) NOT NULL DEFAULT 'TR',
  para_birimi VARCHAR(10) NOT NULL DEFAULT 'TRY',
  olcu_birimi VARCHAR(10) NOT NULL DEFAULT 'KM',
  org_id INT NOT NULL,
  role user_role_type NOT NULL DEFAULT 'FLEET_MANAGER',
  yetkiler JSONB NOT NULL DEFAULT '{}'::jsonb,
  bildirim_tercihleri JSONB NOT NULL DEFAULT '{"belge_vadesi":{"email":true,"sms":true},"periyodik_bakim":{"email":true,"sms":true},"parca_omru":{"email":true,"sms":false},"maliyet_ozeti":{"email":true,"sms":false}}'::jsonb,
  token_version INTEGER NOT NULL DEFAULT 0,
  aktif_mi BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT users_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(org_id) ON DELETE RESTRICT,
  CONSTRAINT chk_users_ad_soyad_dolu CHECK (BTRIM(ad_soyad) <> ''),
  CONSTRAINT chk_users_email_normalized CHECK (email = LOWER(BTRIM(email)) AND BTRIM(email) <> ''),
  CONSTRAINT chk_users_token_version CHECK (token_version >= 0)
);

CREATE INDEX IF NOT EXISTS idx_users_org_role ON users (org_id, role);

CREATE TABLE IF NOT EXISTS ref_kategoriler (
  kategori_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ad VARCHAR(100) NOT NULL UNIQUE,
  slug VARCHAR(100) NOT NULL UNIQUE,
  sira_no SMALLINT NOT NULL DEFAULT 1,
  aktif BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT chk_ref_kategoriler_ad_dolu CHECK (BTRIM(ad) <> '' AND BTRIM(slug) <> '')
);

CREATE TABLE IF NOT EXISTS ref_markalar (
  marka_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kategori_id INT REFERENCES ref_kategoriler(kategori_id) ON DELETE SET NULL,
  ad VARCHAR(100) NOT NULL UNIQUE,
  slug VARCHAR(100) NOT NULL UNIQUE,
  logo_url TEXT,
  aktif BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT chk_ref_markalar_ad_dolu CHECK (BTRIM(ad) <> '' AND BTRIM(slug) <> '')
);

CREATE TABLE IF NOT EXISTS ref_kategori_marka (
  kategori_id INT NOT NULL REFERENCES ref_kategoriler(kategori_id) ON DELETE CASCADE,
  marka_id INT NOT NULL REFERENCES ref_markalar(marka_id) ON DELETE CASCADE,
  PRIMARY KEY (kategori_id, marka_id),
  CONSTRAINT chk_ref_kategori_marka_pozitif CHECK (kategori_id > 0 AND marka_id > 0)
);

CREATE INDEX IF NOT EXISTS idx_ref_kategori_marka_marka ON ref_kategori_marka (marka_id);

CREATE TABLE IF NOT EXISTS ref_modeller (
  model_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  marka_id INT NOT NULL REFERENCES ref_markalar(marka_id) ON DELETE CASCADE,
  kategori_id INT REFERENCES ref_kategoriler(kategori_id) ON DELETE SET NULL,
  ad VARCHAR(120) NOT NULL,
  arac_sinifi VARCHAR(50) DEFAULT 'Binek',
  baslangic_yili SMALLINT NOT NULL DEFAULT 1990,
  bitis_yili SMALLINT,
  CONSTRAINT uq_marka_model UNIQUE (marka_id, ad),
  CONSTRAINT chk_ref_modeller_ad_dolu CHECK (BTRIM(ad) <> ''),
  CONSTRAINT chk_ref_modeller_yil_sirasi CHECK (bitis_yili IS NULL OR bitis_yili >= baslangic_yili)
);

CREATE INDEX IF NOT EXISTS idx_ref_modeller_kategori_marka ON ref_modeller (kategori_id, marka_id);

CREATE TABLE IF NOT EXISTS ref_arac_varyantlari (
  varyant_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  model_id INT NOT NULL REFERENCES ref_modeller(model_id) ON DELETE CASCADE,
  uretim_yili_baslangic SMALLINT NOT NULL DEFAULT 2015,
  uretim_yili_bitis SMALLINT,
  kasa_tipi VARCHAR(80) NOT NULL,
  motor_adi VARCHAR(120) NOT NULL,
  yakit_tipi VARCHAR(50) NOT NULL,
  sanziman_tipi VARCHAR(50) NOT NULL,
  beygir_gucu_hp SMALLINT,
  onerilen_bakim_km INT DEFAULT 15000,
  triger_degisim_km INT DEFAULT 90000,
  calisma_saati_bakim INT,
  CONSTRAINT uq_model_varyant UNIQUE (model_id, kasa_tipi, motor_adi, sanziman_tipi),
  CONSTRAINT chk_ref_varyantlar_degerler CHECK ((beygir_gucu_hp IS NULL OR beygir_gucu_hp > 0) AND (onerilen_bakim_km IS NULL OR onerilen_bakim_km > 0) AND (calisma_saati_bakim IS NULL OR calisma_saati_bakim > 0))
);

CREATE TABLE IF NOT EXISTS araclar (
  arac_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plaka VARCHAR(20) NOT NULL,
  marka VARCHAR(100) NOT NULL,
  model VARCHAR(100) NOT NULL,
  yil INT NOT NULL,
  kullanici_id INT,
  muayene_tarihi DATE,
  kasko_tarihi DATE,
  sigorta_tarihi DATE,
  kategori_id INT REFERENCES ref_kategoriler(kategori_id) ON DELETE SET NULL,
  kategori VARCHAR(100) DEFAULT 'Otomobil',
  guncel_km NUMERIC(12, 1) NOT NULL DEFAULT 0,
  guncel_calisma_saati NUMERIC(12, 1) NOT NULL DEFAULT 0,
  sayac_tipi VARCHAR(10) NOT NULL DEFAULT 'KM',
  varyant_id INT REFERENCES ref_arac_varyantlari(varyant_id) ON DELETE SET NULL,
  onerilen_bakim_km NUMERIC(12, 1),
  triger_degisim_km INT,
  calisma_saati_bakim NUMERIC(12, 1),
  son_enlem NUMERIC(9, 6),
  son_boylam NUMERIC(9, 6),
  son_konum_adi VARCHAR(160),
  son_konum_zamani TIMESTAMPTZ,
  org_id INTEGER NOT NULL,
  depo_kapasitesi_l NUMERIC(6, 1),
  hedef_tuketim NUMERIC(6, 2),
  arsivlendi_mi BOOLEAN NOT NULL DEFAULT FALSE,
  arsiv_tarihi TIMESTAMPTZ,
  arsiv_nedeni VARCHAR(240),
  CONSTRAINT fk_araclar_kullanici FOREIGN KEY (kullanici_id) REFERENCES users(user_id) ON DELETE SET NULL,
  CONSTRAINT araclar_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(org_id) ON DELETE RESTRICT,
  CONSTRAINT uq_araclar_org_plaka UNIQUE (org_id, plaka),
  CONSTRAINT chk_araclar_sayac_tipi CHECK (sayac_tipi IN ('KM', 'SMH')),
  CONSTRAINT chk_araclar_depo_kapasitesi_pozitif CHECK (depo_kapasitesi_l IS NULL OR depo_kapasitesi_l > 0),
  CONSTRAINT chk_araclar_hedef_tuketim_pozitif CHECK (hedef_tuketim IS NULL OR hedef_tuketim > 0),
  CONSTRAINT chk_araclar_plaka_dolu CHECK (BTRIM(plaka) <> ''),
  CONSTRAINT chk_araclar_marka_dolu CHECK (BTRIM(marka) <> ''),
  CONSTRAINT chk_araclar_model_dolu CHECK (BTRIM(model) <> ''),
  CONSTRAINT chk_araclar_yil_aralik CHECK (yil BETWEEN 1950 AND 2100),
  CONSTRAINT chk_araclar_guncel_km_pozitif CHECK (guncel_km >= 0),
  CONSTRAINT chk_araclar_guncel_saat_pozitif CHECK (guncel_calisma_saati >= 0),
  CONSTRAINT chk_araclar_bakim_km_pozitif CHECK (onerilen_bakim_km IS NULL OR onerilen_bakim_km > 0),
  CONSTRAINT chk_araclar_bakim_saat_pozitif CHECK (calisma_saati_bakim IS NULL OR calisma_saati_bakim > 0),
  CONSTRAINT chk_araclar_koordinat_butunlugu CHECK ((son_enlem IS NULL) = (son_boylam IS NULL) AND (son_enlem IS NULL OR (son_enlem BETWEEN -90 AND 90 AND son_boylam BETWEEN -180 AND 180 AND NOT (son_enlem = 0 AND son_boylam = 0))))
);

CREATE INDEX IF NOT EXISTS idx_araclar_org_aktif ON araclar (org_id, arsivlendi_mi);

CREATE TABLE IF NOT EXISTS parca_takip (
  parca_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  arac_id INT NOT NULL,
  parca_adi VARCHAR(120) NOT NULL,
  son_degisim_km NUMERIC(12, 1),
  degisim_araligi_km NUMERIC(12, 1),
  son_degisim_tarihi DATE,
  maliyet NUMERIC(12, 2) NOT NULL DEFAULT 0,
  notlar TEXT,
  CONSTRAINT fk_parca_takip_arac FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT,
  CONSTRAINT uq_parca_takip_arac_parca UNIQUE (arac_id, parca_adi),
  CONSTRAINT chk_parca_maliyet_pozitif CHECK (maliyet >= 0),
  CONSTRAINT chk_parca_adi_dolu CHECK (BTRIM(parca_adi) <> ''),
  CONSTRAINT chk_parca_son_degisim_km CHECK (son_degisim_km IS NULL OR son_degisim_km >= 0),
  CONSTRAINT chk_parca_degisim_araligi CHECK (degisim_araligi_km IS NULL OR degisim_araligi_km > 0)
);

CREATE TABLE IF NOT EXISTS bakimlar (
  bakim_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  arac_id INT NOT NULL,
  bakim_tipi VARCHAR(150) NOT NULL,
  tarih DATE NOT NULL,
  km NUMERIC(12, 1) NOT NULL,
  maliyet NUMERIC(12, 2) NOT NULL DEFAULT 0,
  notlar TEXT,
  fatura_no VARCHAR(80),
  belge_url TEXT,
  olusturan_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  CONSTRAINT fk_bakimlar_arac FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT,
  CONSTRAINT chk_bakimlar_tip_dolu CHECK (BTRIM(bakim_tipi) <> ''),
  CONSTRAINT chk_bakimlar_km_pozitif CHECK (km >= 0),
  CONSTRAINT chk_bakimlar_maliyet_pozitif CHECK (maliyet >= 0)
);

CREATE INDEX IF NOT EXISTS idx_bakimlar_arac_tarih_km ON bakimlar (arac_id, tarih DESC, km DESC);

CREATE TABLE IF NOT EXISTS yakitlar (
  yakit_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  arac_id INT NOT NULL,
  yakit_tipi VARCHAR(50),
  tarih DATE NOT NULL,
  litre NUMERIC(10, 2) NOT NULL,
  tutar NUMERIC(12, 2) NOT NULL,
  km NUMERIC(12, 1),
  notlar TEXT,
  fatura_no VARCHAR(80),
  belge_url TEXT,
  olusturan_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  CONSTRAINT fk_yakitlar_arac FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT,
  CONSTRAINT chk_yakitlar_litre_pozitif CHECK (litre > 0),
  CONSTRAINT chk_yakitlar_tutar_pozitif CHECK (tutar > 0),
  CONSTRAINT chk_yakitlar_km_pozitif CHECK (km IS NULL OR km >= 0)
);

CREATE INDEX IF NOT EXISTS idx_yakitlar_arac_tarih_km ON yakitlar (arac_id, tarih DESC, km DESC) INCLUDE (tutar);
CREATE INDEX IF NOT EXISTS idx_yakitlar_olusturan_user_id ON yakitlar (olusturan_user_id);

CREATE TABLE IF NOT EXISTS arac_sofor_atamalari (
  atama_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  arac_id INT NOT NULL,
  sofor_user_id INT NOT NULL,
  atanma_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  teslim_tarihi TIMESTAMPTZ,
  aktif BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT arac_sofor_atamalari_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT,
  CONSTRAINT arac_sofor_atamalari_sofor_user_id_fkey FOREIGN KEY (sofor_user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT chk_atamalar_tarih_sirasi CHECK (teslim_tarihi IS NULL OR teslim_tarihi >= atanma_tarihi)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_arac_tek_aktif_zimmet ON arac_sofor_atamalari (arac_id) WHERE aktif = TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sofor_tek_aktif_zimmet ON arac_sofor_atamalari (sofor_user_id) WHERE aktif = TRUE;
CREATE INDEX IF NOT EXISTS idx_atamalar_arac_id ON arac_sofor_atamalari (arac_id);
CREATE INDEX IF NOT EXISTS idx_atamalar_sofor_user_id ON arac_sofor_atamalari (sofor_user_id);

CREATE TABLE IF NOT EXISTS bildirim_olaylari (
  bildirim_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id INT REFERENCES organizations(org_id) ON DELETE SET NULL,
  user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  arac_id INT REFERENCES araclar(arac_id) ON DELETE CASCADE,
  kategori VARCHAR(30) NOT NULL CHECK (kategori IN ('belge', 'bakim', 'parca', 'maliyet_ozeti', 'sistem')),
  seviye VARCHAR(20) NOT NULL CHECK (seviye IN ('kritik', 'uyari', 'bilgi')),
  referans_anahtar VARCHAR(120) NOT NULL,
  baslik VARCHAR(200) NOT NULL,
  mesaj TEXT NOT NULL,
  link_url VARCHAR(255),
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  okundu_mu BOOLEAN NOT NULL DEFAULT FALSE,
  eposta_gonderildi BOOLEAN NOT NULL DEFAULT FALSE,
  olusturma_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  okunma_tarihi TIMESTAMPTZ,
  CONSTRAINT uq_bildirim_user_kat_ref UNIQUE (user_id, kategori, referans_anahtar)
);

CREATE INDEX IF NOT EXISTS idx_bildirim_user_okundu ON bildirim_olaylari (user_id, okundu_mu, olusturma_tarihi DESC);
CREATE INDEX IF NOT EXISTS idx_bildirim_arac_id ON bildirim_olaylari (arac_id);
CREATE INDEX IF NOT EXISTS idx_bildirim_org_id ON bildirim_olaylari (org_id);

CREATE TABLE IF NOT EXISTS yakit_anomalileri (
  anomali_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id INTEGER NOT NULL,
  arac_id INTEGER NOT NULL,
  yakit_id INTEGER NOT NULL REFERENCES yakitlar(yakit_id) ON DELETE CASCADE,
  tip VARCHAR(40) NOT NULL CHECK (tip IN ('depo_asimi', 'ardisik_dolum', 'birim_fiyat_sapma', 'yuksek_tuketim')),
  seviye VARCHAR(20) NOT NULL CHECK (seviye IN ('kritik', 'uyari')),
  olculen_deger NUMERIC(12, 2),
  beklenen_esik NUMERIC(12, 2),
  aciklama TEXT NOT NULL,
  durum VARCHAR(20) NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'incelendi', 'yoksayildi')),
  inceleyen_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  inceleme_notu VARCHAR(500),
  olusturma_tarihi TIMESTAMPTZ DEFAULT NOW(),
  inceleme_tarihi TIMESTAMPTZ,
  CONSTRAINT yakit_anomalileri_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(org_id) ON DELETE RESTRICT,
  CONSTRAINT yakit_anomalileri_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT,
  CONSTRAINT uq_yakit_anomali_kayit_tip UNIQUE (yakit_id, tip)
);

CREATE INDEX IF NOT EXISTS idx_yakit_anomalileri_org_durum ON yakit_anomalileri (org_id, durum, olusturma_tarihi DESC);
CREATE INDEX IF NOT EXISTS idx_yakit_anomalileri_arac ON yakit_anomalileri (arac_id);

CREATE TABLE IF NOT EXISTS denetim_kayitlari (
  denetim_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id INTEGER,
  user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  kullanici_eposta VARCHAR(160),
  kullanici_rol VARCHAR(40),
  eylem VARCHAR(60) NOT NULL,
  varlik_tipi VARCHAR(40) NOT NULL,
  varlik_id INTEGER,
  ozet TEXT NOT NULL,
  detay_json JSONB,
  ip_adresi VARCHAR(64),
  olusturma_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_denetim_kayitlari_org FOREIGN KEY (org_id) REFERENCES organizations(org_id) ON DELETE SET NULL,
  CONSTRAINT chk_denetim_eylem_dolu CHECK (BTRIM(eylem) <> '' AND BTRIM(varlik_tipi) <> '')
);

CREATE INDEX IF NOT EXISTS idx_denetim_org_tarih ON denetim_kayitlari (org_id, olusturma_tarihi DESC, denetim_id DESC);
CREATE INDEX IF NOT EXISTS idx_denetim_varlik ON denetim_kayitlari (varlik_tipi, varlik_id);
CREATE INDEX IF NOT EXISTS idx_denetim_user_id ON denetim_kayitlari (user_id);

CREATE TABLE IF NOT EXISTS is_emirleri (
  is_emri_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id INTEGER NOT NULL,
  arac_id INTEGER NOT NULL,
  acan_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  onaylayan_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  olusulan_bakim_id INTEGER REFERENCES bakimlar(bakim_id) ON DELETE SET NULL,
  baslik VARCHAR(160) NOT NULL,
  aciklama TEXT,
  kategori VARCHAR(40) NOT NULL DEFAULT 'ariza' CHECK (kategori IN ('ariza', 'periyodik_bakim', 'lastik', 'hasar', 'diger')),
  oncelik VARCHAR(20) NOT NULL DEFAULT 'normal' CHECK (oncelik IN ('dusuk', 'normal', 'yuksek', 'kritik')),
  durum VARCHAR(20) NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'serviste', 'tamamlandi', 'iptal')),
  bildirilen_sayac NUMERIC(12, 1) CHECK (bildirilen_sayac IS NULL OR bildirilen_sayac >= 0),
  servis_adi VARCHAR(120),
  tahmini_maliyet NUMERIC(12, 2) CHECK (tahmini_maliyet IS NULL OR (tahmini_maliyet >= 0 AND tahmini_maliyet <= 999999999.99)),
  gerceklesen_maliyet NUMERIC(12, 2) CHECK (gerceklesen_maliyet IS NULL OR (gerceklesen_maliyet >= 0 AND gerceklesen_maliyet <= 999999999.99)),
  planlanan_tarih DATE,
  red_iptal_nedeni VARCHAR(240),
  kapanis_tarihi TIMESTAMPTZ,
  olusturma_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  guncelleme_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  kalemler JSONB NOT NULL DEFAULT '[]'::jsonb,
  durum_gecmisi JSONB NOT NULL DEFAULT '[]'::jsonb,
  parca_id INTEGER,
  kaynak_belge_anahtari VARCHAR(120),
  CONSTRAINT is_emirleri_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(org_id) ON DELETE RESTRICT,
  CONSTRAINT is_emirleri_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT,
  CONSTRAINT fk_is_emirleri_parca FOREIGN KEY (parca_id) REFERENCES parca_takip(parca_id) ON DELETE SET NULL,
  CONSTRAINT chk_is_emirleri_kalemler_array CHECK (jsonb_typeof(kalemler) = 'array'),
  CONSTRAINT chk_is_emirleri_durum_gecmisi_array CHECK (jsonb_typeof(durum_gecmisi) = 'array')
);

CREATE INDEX IF NOT EXISTS idx_is_emirleri_org_durum ON is_emirleri (org_id, durum, olusturma_tarihi DESC);
CREATE INDEX IF NOT EXISTS idx_is_emirleri_org_tarih_id ON is_emirleri (org_id, olusturma_tarihi DESC, is_emri_id DESC);
CREATE INDEX IF NOT EXISTS idx_is_emirleri_arac_durum ON is_emirleri (arac_id, durum);
CREATE INDEX IF NOT EXISTS idx_is_emirleri_acan_user_id ON is_emirleri (acan_user_id);
CREATE INDEX IF NOT EXISTS idx_is_emirleri_parca ON is_emirleri (parca_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_is_emirleri_bakim ON is_emirleri (olusulan_bakim_id) WHERE olusulan_bakim_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS belge_kasasi (
  belge_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id INT NOT NULL REFERENCES organizations(org_id) ON DELETE RESTRICT,
  arac_id INT NOT NULL,
  varlik_tipi VARCHAR(24) NOT NULL,
  varlik_id INT NULL,
  nesne_anahtari VARCHAR(255) NOT NULL UNIQUE,
  orijinal_ad VARCHAR(180) NOT NULL,
  mime_tipi VARCHAR(64) NOT NULL CHECK (mime_tipi IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  boyut_bayt INT NOT NULL CHECK (boyut_bayt >= 1 AND boyut_bayt <= 10485760),
  durum VARCHAR(16) NOT NULL DEFAULT 'yukleniyor' CHECK (durum IN ('yukleniyor', 'aktif', 'silindi')),
  yukleyen_user_id INT NULL REFERENCES users(user_id) ON DELETE SET NULL,
  olusturma_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT belge_kasasi_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT,
  CONSTRAINT chk_belge_kasasi_varlik_tipi CHECK (varlik_tipi IN ('yakit', 'bakim', 'is_emri', 'zimmet', 'arac'))
);

CREATE INDEX IF NOT EXISTS idx_belge_kasasi_org_durum ON belge_kasasi (org_id, durum);
CREATE INDEX IF NOT EXISTS idx_belge_kasasi_varlik ON belge_kasasi (varlik_tipi, varlik_id) WHERE durum = 'aktif';
CREATE INDEX IF NOT EXISTS idx_belge_kasasi_arac ON belge_kasasi (arac_id) WHERE durum = 'aktif';
CREATE INDEX IF NOT EXISTS idx_belge_kasasi_arac_id ON belge_kasasi (arac_id);

CREATE TABLE IF NOT EXISTS zimmet_muayeneleri (
  muayene_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id INT NOT NULL REFERENCES organizations(org_id) ON DELETE RESTRICT,
  atama_id INT NOT NULL,
  arac_id INT NOT NULL,
  sofor_user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
  yapan_user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
  muayene_tipi VARCHAR(20) NOT NULL CHECK (muayene_tipi IN ('TESLIM_ALMA', 'TESLIM_ETME')),
  muayene_tarihi DATE NOT NULL,
  sayac_degeri NUMERIC(12, 1) NOT NULL CHECK (sayac_degeri >= 0),
  genel_sonuc VARCHAR(20) NOT NULL CHECK (genel_sonuc IN ('TEMIZ', 'KUSURLU', 'KRITIK')),
  lastik_durumu VARCHAR(16) NOT NULL DEFAULT 'OK' CHECK (lastik_durumu IN ('OK', 'KUSURLU', 'KRITIK')),
  fren_durumu VARCHAR(16) NOT NULL DEFAULT 'OK' CHECK (fren_durumu IN ('OK', 'KUSURLU', 'KRITIK')),
  aydinlatma_durumu VARCHAR(16) NOT NULL DEFAULT 'OK' CHECK (aydinlatma_durumu IN ('OK', 'KUSURLU', 'KRITIK')),
  sivi_sizinti_durumu VARCHAR(16) NOT NULL DEFAULT 'OK' CHECK (sivi_sizinti_durumu IN ('OK', 'KUSURLU', 'KRITIK')),
  kaporta_cam_durumu VARCHAR(16) NOT NULL DEFAULT 'OK' CHECK (kaporta_cam_durumu IN ('OK', 'KUSURLU', 'KRITIK')),
  guvenlik_ekipman_durumu VARCHAR(16) NOT NULL DEFAULT 'OK' CHECK (guvenlik_ekipman_durumu IN ('OK', 'KUSURLU', 'KRITIK')),
  evrak_ruhsat_durumu VARCHAR(16) NOT NULL DEFAULT 'OK' CHECK (evrak_ruhsat_durumu IN ('OK', 'KUSURLU', 'KRITIK')),
  kabin_temizlik_durumu VARCHAR(16) NOT NULL DEFAULT 'OK' CHECK (kabin_temizlik_durumu IN ('OK', 'KUSURLU', 'KRITIK')),
  notlar TEXT,
  olusmus_is_emri_id INT REFERENCES is_emirleri(is_emri_id) ON DELETE SET NULL,
  olusturma_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT zimmet_muayeneleri_atama_id_fkey FOREIGN KEY (atama_id) REFERENCES arac_sofor_atamalari(atama_id) ON DELETE RESTRICT,
  CONSTRAINT zimmet_muayeneleri_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT,
  CONSTRAINT uq_zimmet_muayene_atama_tip UNIQUE (atama_id, muayene_tipi)
);

CREATE INDEX IF NOT EXISTS idx_zimmet_muayeneleri_org_tarih ON zimmet_muayeneleri (org_id, muayene_tarihi DESC);
CREATE INDEX IF NOT EXISTS idx_zimmet_muayeneleri_arac ON zimmet_muayeneleri (arac_id);
CREATE INDEX IF NOT EXISTS idx_zimmet_muayeneleri_sofor ON zimmet_muayeneleri (sofor_user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_zimmet_muayeneleri_is_emri ON zimmet_muayeneleri (olusmus_is_emri_id) WHERE olusmus_is_emri_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS geri_bildirimler (
  id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id INT REFERENCES organizations(org_id) ON DELETE SET NULL,
  user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
  rol VARCHAR(32) NOT NULL,
  kategori VARCHAR(24) NOT NULL CONSTRAINT chk_geri_bildirimler_kategori CHECK (kategori IN ('HATA', 'ONERI', 'DESTEK', 'DEMO', 'ILETISIM')),
  baslik VARCHAR(140) NOT NULL,
  mesaj TEXT NOT NULL CHECK (char_length(mesaj) BETWEEN 10 AND 2000),
  sayfa_yolu VARCHAR(160),
  son_istek_id VARCHAR(64),
  durum VARCHAR(24) NOT NULL DEFAULT 'ACIK' CHECK (durum IN ('ACIK', 'INCELENIYOR', 'COZULDU')),
  yonetici_notu VARCHAR(500),
  olusturulma_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  guncellenme_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ziyaretci_ad VARCHAR(100),
  ziyaretci_firma VARCHAR(120),
  ziyaretci_iletisim VARCHAR(140),
  mesajlar JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_geri_bildirimler_org_tarih ON geri_bildirimler (org_id, olusturulma_tarihi DESC);
CREATE INDEX IF NOT EXISTS idx_geri_bildirimler_durum_tarih ON geri_bildirimler (durum, olusturulma_tarihi DESC);
CREATE INDEX IF NOT EXISTS idx_geri_bildirimler_durum_org ON geri_bildirimler (durum, org_id);
CREATE INDEX IF NOT EXISTS idx_geri_bildirimler_user_id ON geri_bildirimler (user_id);

CREATE TABLE IF NOT EXISTS sayac_okumalari (
  okuma_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id INTEGER NOT NULL,
  arac_id INTEGER NOT NULL,
  okuyan_user_id INTEGER,
  sayac_tipi VARCHAR(10) NOT NULL,
  sayac_degeri NUMERIC(12, 1) NOT NULL,
  onceki_deger NUMERIC(12, 1),
  kaynak VARCHAR(30) NOT NULL,
  okuma_tarihi DATE NOT NULL,
  notlar TEXT,
  olusturma_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_sayac_okumalari_org FOREIGN KEY (org_id) REFERENCES organizations(org_id) ON DELETE RESTRICT,
  CONSTRAINT fk_sayac_okumalari_arac FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT,
  CONSTRAINT fk_sayac_okumalari_okuyan_user FOREIGN KEY (okuyan_user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT chk_sayac_okumalari_tip CHECK (sayac_tipi IN ('KM', 'SMH')),
  CONSTRAINT chk_sayac_okumalari_deger CHECK (sayac_degeri >= 0 AND (sayac_tipi = 'SMH' OR sayac_degeri = TRUNC(sayac_degeri))),
  CONSTRAINT chk_sayac_okumalari_onceki CHECK (onceki_deger IS NULL OR onceki_deger >= 0),
  CONSTRAINT chk_sayac_okumalari_kaynak CHECK (kaynak IN ('MANUEL', 'YAKIT', 'BAKIM', 'MUAYENE', 'IS_EMRI'))
);

CREATE INDEX IF NOT EXISTS idx_sayac_okumalari_arac_tarih ON sayac_okumalari (arac_id, okuma_tarihi DESC, okuma_id DESC);
CREATE INDEX IF NOT EXISTS idx_sayac_okumalari_org_tarih ON sayac_okumalari (org_id, olusturma_tarihi DESC);
CREATE INDEX IF NOT EXISTS idx_sayac_okumalari_okuyan_user ON sayac_okumalari (okuyan_user_id);
