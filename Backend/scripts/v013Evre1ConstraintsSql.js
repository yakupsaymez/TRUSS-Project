const V013_EVRE1_CONSTRAINTS_SQL = `
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS araclar_plaka_key;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS uq_araclar_org_plaka;
  ALTER TABLE araclar ADD CONSTRAINT uq_araclar_org_plaka UNIQUE (org_id, plaka);

  ALTER TABLE users DROP CONSTRAINT IF EXISTS users_org_id_fkey;
  ALTER TABLE users ADD CONSTRAINT users_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(org_id) ON DELETE RESTRICT;

  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS araclar_org_id_fkey;
  ALTER TABLE araclar ADD CONSTRAINT araclar_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(org_id) ON DELETE RESTRICT;

  ALTER TABLE parca_takip DROP CONSTRAINT IF EXISTS parca_takip_arac_id_fkey;
  ALTER TABLE parca_takip DROP CONSTRAINT IF EXISTS fk_parca_takip_arac;
  ALTER TABLE parca_takip ADD CONSTRAINT fk_parca_takip_arac FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT;

  ALTER TABLE bakimlar DROP CONSTRAINT IF EXISTS bakimlar_arac_id_fkey;
  ALTER TABLE bakimlar DROP CONSTRAINT IF EXISTS fk_bakimlar_arac;
  ALTER TABLE bakimlar ADD CONSTRAINT fk_bakimlar_arac FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT;

  ALTER TABLE yakitlar DROP CONSTRAINT IF EXISTS yakitlar_arac_id_fkey;
  ALTER TABLE yakitlar DROP CONSTRAINT IF EXISTS fk_yakitlar_arac;
  ALTER TABLE yakitlar ADD CONSTRAINT fk_yakitlar_arac FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT;

  ALTER TABLE arac_sofor_atamalari DROP CONSTRAINT IF EXISTS arac_sofor_atamalari_arac_id_fkey;
  ALTER TABLE arac_sofor_atamalari ADD CONSTRAINT arac_sofor_atamalari_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT;

  ALTER TABLE arac_sofor_atamalari DROP CONSTRAINT IF EXISTS arac_sofor_atamalari_sofor_user_id_fkey;
  ALTER TABLE arac_sofor_atamalari ADD CONSTRAINT arac_sofor_atamalari_sofor_user_id_fkey FOREIGN KEY (sofor_user_id) REFERENCES users(user_id) ON DELETE RESTRICT;

  ALTER TABLE zimmet_muayeneleri DROP CONSTRAINT IF EXISTS zimmet_muayeneleri_atama_id_fkey;
  ALTER TABLE zimmet_muayeneleri ADD CONSTRAINT zimmet_muayeneleri_atama_id_fkey FOREIGN KEY (atama_id) REFERENCES arac_sofor_atamalari(atama_id) ON DELETE RESTRICT;

  ALTER TABLE zimmet_muayeneleri DROP CONSTRAINT IF EXISTS zimmet_muayeneleri_arac_id_fkey;
  ALTER TABLE zimmet_muayeneleri ADD CONSTRAINT zimmet_muayeneleri_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT;

  ALTER TABLE is_emirleri DROP CONSTRAINT IF EXISTS is_emirleri_org_id_fkey;
  ALTER TABLE is_emirleri ADD CONSTRAINT is_emirleri_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(org_id) ON DELETE RESTRICT;

  ALTER TABLE is_emirleri DROP CONSTRAINT IF EXISTS is_emirleri_arac_id_fkey;
  ALTER TABLE is_emirleri ADD CONSTRAINT is_emirleri_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT;

  ALTER TABLE is_emirleri DROP CONSTRAINT IF EXISTS fk_is_emirleri_parca;
  ALTER TABLE is_emirleri ADD CONSTRAINT fk_is_emirleri_parca FOREIGN KEY (parca_id) REFERENCES parca_takip(parca_id) ON DELETE SET NULL;

  ALTER TABLE belge_kasasi DROP CONSTRAINT IF EXISTS belge_kasasi_arac_id_fkey;
  ALTER TABLE belge_kasasi ADD CONSTRAINT belge_kasasi_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT;

  ALTER TABLE yakit_anomalileri DROP CONSTRAINT IF EXISTS yakit_anomalileri_org_id_fkey;
  ALTER TABLE yakit_anomalileri ADD CONSTRAINT yakit_anomalileri_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(org_id) ON DELETE RESTRICT;

  ALTER TABLE yakit_anomalileri DROP CONSTRAINT IF EXISTS yakit_anomalileri_arac_id_fkey;
  ALTER TABLE yakit_anomalileri ADD CONSTRAINT yakit_anomalileri_arac_id_fkey FOREIGN KEY (arac_id) REFERENCES araclar(arac_id) ON DELETE RESTRICT;

  ALTER TABLE belge_kasasi DROP CONSTRAINT IF EXISTS belge_kasasi_varlik_tipi_check;
  ALTER TABLE belge_kasasi DROP CONSTRAINT IF EXISTS chk_belge_kasasi_varlik_tipi;
  ALTER TABLE belge_kasasi ADD CONSTRAINT chk_belge_kasasi_varlik_tipi CHECK (varlik_tipi IN ('yakit', 'bakim', 'is_emri', 'zimmet', 'arac'));

  ALTER TABLE organizations DROP CONSTRAINT IF EXISTS chk_organizations_unvan_dolu;
  ALTER TABLE organizations DROP CONSTRAINT IF EXISTS chk_organizations_yakit_butcesi;
  ALTER TABLE organizations DROP CONSTRAINT IF EXISTS chk_organizations_bakim_butcesi;
  ALTER TABLE organizations DROP CONSTRAINT IF EXISTS chk_organizations_vergi_no;
  ALTER TABLE organizations
    ADD CONSTRAINT chk_organizations_unvan_dolu CHECK (BTRIM(unvan) <> ''),
    ADD CONSTRAINT chk_organizations_yakit_butcesi CHECK (aylik_yakit_butcesi >= 0),
    ADD CONSTRAINT chk_organizations_bakim_butcesi CHECK (aylik_bakim_butcesi >= 0),
    ADD CONSTRAINT chk_organizations_vergi_no CHECK (vergi_no IS NULL OR BTRIM(vergi_no) <> '');

  ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_ad_soyad_dolu;
  ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_email_normalized;
  ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_token_version;
  ALTER TABLE users
    ADD CONSTRAINT chk_users_ad_soyad_dolu CHECK (BTRIM(ad_soyad) <> ''),
    ADD CONSTRAINT chk_users_email_normalized CHECK (email = LOWER(BTRIM(email)) AND BTRIM(email) <> ''),
    ADD CONSTRAINT chk_users_token_version CHECK (token_version >= 0);

  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_sayac_tipi;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_depo_kapasitesi_pozitif;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_hedef_tuketim_pozitif;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_plaka_dolu;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_marka_dolu;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_model_dolu;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_yil_aralik;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_guncel_km_pozitif;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_guncel_saat_pozitif;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_bakim_km_pozitif;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_bakim_saat_pozitif;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS chk_araclar_koordinat_butunlugu;
  ALTER TABLE araclar
    ADD CONSTRAINT chk_araclar_sayac_tipi CHECK (sayac_tipi IN ('KM', 'SMH')),
    ADD CONSTRAINT chk_araclar_depo_kapasitesi_pozitif CHECK (depo_kapasitesi_l IS NULL OR depo_kapasitesi_l > 0),
    ADD CONSTRAINT chk_araclar_hedef_tuketim_pozitif CHECK (hedef_tuketim IS NULL OR hedef_tuketim > 0),
    ADD CONSTRAINT chk_araclar_plaka_dolu CHECK (BTRIM(plaka) <> ''),
    ADD CONSTRAINT chk_araclar_marka_dolu CHECK (BTRIM(marka) <> ''),
    ADD CONSTRAINT chk_araclar_model_dolu CHECK (BTRIM(model) <> ''),
    ADD CONSTRAINT chk_araclar_yil_aralik CHECK (yil BETWEEN 1950 AND 2100),
    ADD CONSTRAINT chk_araclar_guncel_km_pozitif CHECK (guncel_km >= 0),
    ADD CONSTRAINT chk_araclar_guncel_saat_pozitif CHECK (guncel_calisma_saati >= 0),
    ADD CONSTRAINT chk_araclar_bakim_km_pozitif CHECK (onerilen_bakim_km IS NULL OR onerilen_bakim_km > 0),
    ADD CONSTRAINT chk_araclar_bakim_saat_pozitif CHECK (calisma_saati_bakim IS NULL OR calisma_saati_bakim > 0),
    ADD CONSTRAINT chk_araclar_koordinat_butunlugu CHECK ((son_enlem IS NULL) = (son_boylam IS NULL) AND (son_enlem IS NULL OR (son_enlem BETWEEN -90 AND 90 AND son_boylam BETWEEN -180 AND 180 AND NOT (son_enlem = 0 AND son_boylam = 0))));

  ALTER TABLE yakitlar DROP CONSTRAINT IF EXISTS chk_yakitlar_litre_pozitif;
  ALTER TABLE yakitlar DROP CONSTRAINT IF EXISTS chk_yakitlar_tutar_pozitif;
  ALTER TABLE yakitlar DROP CONSTRAINT IF EXISTS chk_yakitlar_km_pozitif;
  ALTER TABLE yakitlar
    ADD CONSTRAINT chk_yakitlar_litre_pozitif CHECK (litre > 0),
    ADD CONSTRAINT chk_yakitlar_tutar_pozitif CHECK (tutar > 0),
    ADD CONSTRAINT chk_yakitlar_km_pozitif CHECK (km IS NULL OR km >= 0);

  ALTER TABLE bakimlar DROP CONSTRAINT IF EXISTS chk_bakimlar_tip_dolu;
  ALTER TABLE bakimlar DROP CONSTRAINT IF EXISTS chk_bakimlar_km_pozitif;
  ALTER TABLE bakimlar DROP CONSTRAINT IF EXISTS chk_bakimlar_maliyet_pozitif;
  ALTER TABLE bakimlar
    ADD CONSTRAINT chk_bakimlar_tip_dolu CHECK (BTRIM(bakim_tipi) <> ''),
    ADD CONSTRAINT chk_bakimlar_km_pozitif CHECK (km >= 0),
    ADD CONSTRAINT chk_bakimlar_maliyet_pozitif CHECK (maliyet >= 0);

  ALTER TABLE parca_takip DROP CONSTRAINT IF EXISTS chk_parca_maliyet_pozitif;
  ALTER TABLE parca_takip DROP CONSTRAINT IF EXISTS chk_parca_adi_dolu;
  ALTER TABLE parca_takip DROP CONSTRAINT IF EXISTS chk_parca_son_degisim_km;
  ALTER TABLE parca_takip DROP CONSTRAINT IF EXISTS chk_parca_degisim_araligi;
  ALTER TABLE parca_takip
    ADD CONSTRAINT chk_parca_maliyet_pozitif CHECK (maliyet >= 0),
    ADD CONSTRAINT chk_parca_adi_dolu CHECK (BTRIM(parca_adi) <> ''),
    ADD CONSTRAINT chk_parca_son_degisim_km CHECK (son_degisim_km IS NULL OR son_degisim_km >= 0),
    ADD CONSTRAINT chk_parca_degisim_araligi CHECK (degisim_araligi_km IS NULL OR degisim_araligi_km > 0);

  ALTER TABLE arac_sofor_atamalari DROP CONSTRAINT IF EXISTS chk_atamalar_tarih_sirasi;
  ALTER TABLE arac_sofor_atamalari ADD CONSTRAINT chk_atamalar_tarih_sirasi CHECK (teslim_tarihi IS NULL OR teslim_tarihi >= atanma_tarihi);

  ALTER TABLE is_emirleri DROP CONSTRAINT IF EXISTS chk_is_emirleri_kalemler_array;
  ALTER TABLE is_emirleri DROP CONSTRAINT IF EXISTS chk_is_emirleri_durum_gecmisi_array;
  ALTER TABLE is_emirleri
    ADD CONSTRAINT chk_is_emirleri_kalemler_array CHECK (jsonb_typeof(kalemler) = 'array'),
    ADD CONSTRAINT chk_is_emirleri_durum_gecmisi_array CHECK (jsonb_typeof(durum_gecmisi) = 'array');

  ALTER TABLE denetim_kayitlari DROP CONSTRAINT IF EXISTS chk_denetim_eylem_dolu;
  ALTER TABLE denetim_kayitlari ADD CONSTRAINT chk_denetim_eylem_dolu CHECK (BTRIM(eylem) <> '' AND BTRIM(varlik_tipi) <> '');

  ALTER TABLE ref_kategoriler DROP CONSTRAINT IF EXISTS chk_ref_kategoriler_ad_dolu;
  ALTER TABLE ref_kategoriler ADD CONSTRAINT chk_ref_kategoriler_ad_dolu CHECK (BTRIM(ad) <> '' AND BTRIM(slug) <> '');

  ALTER TABLE ref_markalar DROP CONSTRAINT IF EXISTS chk_ref_markalar_ad_dolu;
  ALTER TABLE ref_markalar ADD CONSTRAINT chk_ref_markalar_ad_dolu CHECK (BTRIM(ad) <> '' AND BTRIM(slug) <> '');

  ALTER TABLE ref_kategori_marka DROP CONSTRAINT IF EXISTS chk_ref_kategori_marka_pozitif;
  ALTER TABLE ref_kategori_marka ADD CONSTRAINT chk_ref_kategori_marka_pozitif CHECK (kategori_id > 0 AND marka_id > 0);

  ALTER TABLE ref_modeller DROP CONSTRAINT IF EXISTS chk_ref_modeller_ad_dolu;
  ALTER TABLE ref_modeller DROP CONSTRAINT IF EXISTS chk_ref_modeller_yil_sirasi;
  ALTER TABLE ref_modeller
    ADD CONSTRAINT chk_ref_modeller_ad_dolu CHECK (BTRIM(ad) <> ''),
    ADD CONSTRAINT chk_ref_modeller_yil_sirasi CHECK (bitis_yili IS NULL OR bitis_yili >= baslangic_yili);

  ALTER TABLE ref_arac_varyantlari DROP CONSTRAINT IF EXISTS chk_ref_varyantlar_degerler;
  ALTER TABLE ref_arac_varyantlari ADD CONSTRAINT chk_ref_varyantlar_degerler CHECK ((beygir_gucu_hp IS NULL OR beygir_gucu_hp > 0) AND (onerilen_bakim_km IS NULL OR onerilen_bakim_km > 0) AND (calisma_saati_bakim IS NULL OR calisma_saati_bakim > 0));

  ALTER TABLE schema_migrations DROP CONSTRAINT IF EXISTS chk_schema_migrations_version;
  ALTER TABLE schema_migrations ADD CONSTRAINT chk_schema_migrations_version CHECK (BTRIM(version) <> '' AND BTRIM(checksum) <> '');

  DROP INDEX IF EXISTS idx_atamalar_aktif_arac;
  DROP INDEX IF EXISTS idx_atamalar_sofor_aktif;
  DROP INDEX IF EXISTS idx_araclar_org_id;
  DROP INDEX IF EXISTS idx_parca_takip_arac_id;
  DROP INDEX IF EXISTS idx_ref_varyantlar_model;
  DROP INDEX IF EXISTS idx_ref_kategori_marka_kat;
  DROP INDEX IF EXISTS idx_ref_modeller_marka;

  CREATE INDEX IF NOT EXISTS idx_bakimlar_arac_tarih_km ON bakimlar (arac_id, tarih DESC, km DESC);
  CREATE INDEX IF NOT EXISTS idx_yakitlar_arac_tarih_km ON yakitlar (arac_id, tarih DESC, km DESC) INCLUDE (tutar);

  DROP INDEX IF EXISTS idx_denetim_org_tarih;
  CREATE INDEX idx_denetim_org_tarih ON denetim_kayitlari (org_id, olusturma_tarihi DESC, denetim_id DESC);

  CREATE INDEX IF NOT EXISTS idx_is_emirleri_org_tarih_id ON is_emirleri (org_id, olusturma_tarihi DESC, is_emri_id DESC);

  CREATE INDEX IF NOT EXISTS idx_atamalar_arac_id ON arac_sofor_atamalari (arac_id);
  CREATE INDEX IF NOT EXISTS idx_atamalar_sofor_user_id ON arac_sofor_atamalari (sofor_user_id);
  CREATE INDEX IF NOT EXISTS idx_belge_kasasi_arac_id ON belge_kasasi (arac_id);
  CREATE INDEX IF NOT EXISTS idx_geri_bildirimler_user_id ON geri_bildirimler (user_id);
  CREATE INDEX IF NOT EXISTS idx_denetim_user_id ON denetim_kayitlari (user_id);
  CREATE INDEX IF NOT EXISTS idx_bildirim_arac_id ON bildirim_olaylari (arac_id);
  CREATE INDEX IF NOT EXISTS idx_bildirim_org_id ON bildirim_olaylari (org_id);
  CREATE INDEX IF NOT EXISTS idx_is_emirleri_acan_user_id ON is_emirleri (acan_user_id);
  CREATE INDEX IF NOT EXISTS idx_is_emirleri_parca ON is_emirleri (parca_id);
  CREATE INDEX IF NOT EXISTS idx_yakitlar_olusturan_user_id ON yakitlar (olusturan_user_id);

  CREATE INDEX IF NOT EXISTS idx_sayac_okumalari_arac_tarih ON sayac_okumalari (arac_id, okuma_tarihi DESC, okuma_id DESC);
  CREATE INDEX IF NOT EXISTS idx_sayac_okumalari_org_tarih ON sayac_okumalari (org_id, olusturma_tarihi DESC);
  CREATE INDEX IF NOT EXISTS idx_sayac_okumalari_okuyan_user ON sayac_okumalari (okuyan_user_id);
`;

module.exports = { V013_EVRE1_CONSTRAINTS_SQL };
