const { V013_EVRE1_CONSTRAINTS_SQL } = require('./v013Evre1ConstraintsSql');

const V013_EVRE1_CORE_SQL = `
  DO $$
  DECLARE
    v_fallback_org_id INT;
  BEGIN
    IF EXISTS (SELECT 1 FROM users WHERE org_id IS NULL)
       OR EXISTS (SELECT 1 FROM araclar WHERE org_id IS NULL)
       OR EXISTS (SELECT 1 FROM yakit_anomalileri WHERE org_id IS NULL)
    THEN
      UPDATE yakit_anomalileri ya
      SET org_id = a.org_id
      FROM araclar a
      WHERE ya.arac_id = a.arac_id AND ya.org_id IS NULL AND a.org_id IS NOT NULL;

      UPDATE araclar a
      SET org_id = u.org_id
      FROM users u
      WHERE a.kullanici_id = u.user_id AND a.org_id IS NULL AND u.org_id IS NOT NULL;

      IF EXISTS (SELECT 1 FROM users WHERE org_id IS NULL)
         OR EXISTS (SELECT 1 FROM araclar WHERE org_id IS NULL)
         OR EXISTS (SELECT 1 FROM yakit_anomalileri WHERE org_id IS NULL)
      THEN
        SELECT org_id INTO v_fallback_org_id FROM organizations ORDER BY org_id ASC LIMIT 1;
        IF v_fallback_org_id IS NULL THEN
          INSERT INTO organizations (unvan, plan_tipi, aktif)
          VALUES ('TRUSS Varsayılan Kurum', 'ENTERPRISE', TRUE)
          RETURNING org_id INTO v_fallback_org_id;
        END IF;
        UPDATE users SET org_id = v_fallback_org_id WHERE org_id IS NULL;
        UPDATE araclar SET org_id = v_fallback_org_id WHERE org_id IS NULL;
        UPDATE yakit_anomalileri SET org_id = v_fallback_org_id WHERE org_id IS NULL;
      END IF;
    END IF;
  END$$;

  UPDATE organizations
  SET unvan = COALESCE(NULLIF(BTRIM(unvan), ''), 'Kurum #' || org_id),
      vergi_no = NULLIF(BTRIM(vergi_no), ''),
      aylik_yakit_butcesi = GREATEST(COALESCE(aylik_yakit_butcesi, 0), 0),
      aylik_bakim_butcesi = GREATEST(COALESCE(aylik_bakim_butcesi, 0), 0);

  UPDATE users
  SET email = LOWER(BTRIM(email)),
      ad_soyad = COALESCE(NULLIF(BTRIM(ad_soyad), ''), 'Kullanıcı #' || user_id),
      token_version = GREATEST(COALESCE(token_version, 0), 0);

  UPDATE araclar
  SET plaka = REGEXP_REPLACE(UPPER(TRANSLATE(BTRIM(plaka), 'iıçğöşü', 'İIÇĞÖŞÜ')), '\\s+', ' ', 'g'),
      marka = COALESCE(NULLIF(BTRIM(marka), ''), 'Bilinmiyor'),
      model = COALESCE(NULLIF(BTRIM(model), ''), 'Bilinmiyor'),
      yil = LEAST(GREATEST(yil, 1950), 2100),
      sayac_tipi = CASE WHEN sayac_tipi IN ('KM', 'SMH') THEN sayac_tipi ELSE 'KM' END,
      guncel_km = GREATEST(COALESCE(guncel_km, 0), 0),
      guncel_calisma_saati = GREATEST(COALESCE(guncel_calisma_saati, 0), 0),
      onerilen_bakim_km = CASE WHEN onerilen_bakim_km IS NOT NULL AND onerilen_bakim_km <= 0 THEN NULL ELSE onerilen_bakim_km END,
      calisma_saati_bakim = CASE WHEN calisma_saati_bakim IS NOT NULL AND calisma_saati_bakim <= 0 THEN NULL ELSE calisma_saati_bakim END;

  UPDATE araclar
  SET son_enlem = NULL, son_boylam = NULL
  WHERE (son_enlem IS NULL) <> (son_boylam IS NULL)
     OR (son_enlem = 0 AND son_boylam = 0)
     OR son_enlem < -90 OR son_enlem > 90
     OR son_boylam < -180 OR son_boylam > 180;

  DELETE FROM parca_takip pt
  USING araclar a
  WHERE pt.arac_id = a.arac_id
    AND a.sayac_tipi = 'SMH'
    AND pt.parca_adi IN ('Bujiler', 'Triger Kayışı');

  UPDATE parca_takip
  SET parca_adi = COALESCE(NULLIF(BTRIM(parca_adi), ''), 'Parça #' || parca_id),
      maliyet = GREATEST(COALESCE(maliyet, 0), 0),
      son_degisim_km = CASE WHEN son_degisim_km IS NOT NULL AND son_degisim_km < 0 THEN 0 ELSE son_degisim_km END,
      degisim_araligi_km = CASE WHEN degisim_araligi_km IS NOT NULL AND degisim_araligi_km <= 0 THEN NULL ELSE degisim_araligi_km END;

  UPDATE bakimlar
  SET bakim_tipi = COALESCE(NULLIF(BTRIM(bakim_tipi), ''), 'Genel Bakım'),
      km = GREATEST(COALESCE(km, 0), 0),
      maliyet = GREATEST(COALESCE(maliyet, 0), 0);

  UPDATE yakitlar
  SET litre = CASE WHEN litre <= 0 THEN 0.01 ELSE litre END,
      tutar = CASE WHEN tutar <= 0 THEN 0.01 ELSE tutar END,
      km = CASE WHEN km IS NOT NULL AND km < 0 THEN 0 ELSE km END;

  UPDATE arac_sofor_atamalari
  SET teslim_tarihi = atanma_tarihi
  WHERE teslim_tarihi IS NOT NULL AND teslim_tarihi < atanma_tarihi;

  DO $$
  DECLARE
    rec RECORD;
    v_attidentity CHAR(1);
    v_max BIGINT;
    v_seq TEXT;
  BEGIN
    FOR rec IN
      SELECT * FROM (VALUES
        ('yakit_anomalileri', 'anomali_id', 'yakit_anomalileri_anomali_id_seq'),
        ('denetim_kayitlari', 'denetim_id', 'denetim_kayitlari_denetim_id_seq'),
        ('is_emirleri', 'is_emri_id', 'is_emirleri_is_emri_id_seq'),
        ('belge_kasasi', 'belge_id', 'belge_kasasi_belge_id_seq'),
        ('zimmet_muayeneleri', 'muayene_id', 'zimmet_muayeneleri_muayene_id_seq')
      ) AS t(tbl, col, seq_name)
    LOOP
      SELECT a.attidentity INTO v_attidentity
      FROM pg_attribute a
      WHERE a.attrelid = to_regclass(current_schema() || '.' || rec.tbl)
        AND a.attname = rec.col;

      IF v_attidentity IS DISTINCT FROM 'a' THEN
        EXECUTE format('SELECT COALESCE(MAX(%I), 0) FROM %I', rec.col, rec.tbl) INTO v_max;
        EXECUTE format('ALTER TABLE %I ALTER COLUMN %I DROP DEFAULT', rec.tbl, rec.col);
        EXECUTE format('DROP SEQUENCE IF EXISTS %I', rec.seq_name);
        EXECUTE format('ALTER TABLE %I ALTER COLUMN %I ADD GENERATED ALWAYS AS IDENTITY', rec.tbl, rec.col);
        v_seq := pg_get_serial_sequence(quote_ident(current_schema()) || '.' || quote_ident(rec.tbl), rec.col);
        IF v_seq IS NOT NULL AND v_max > 0 THEN
          PERFORM setval(v_seq, v_max, true);
        END IF;
      END IF;
    END LOOP;
  END$$;

  ALTER TABLE users
    ALTER COLUMN kayit_tarihi DROP DEFAULT,
    ALTER COLUMN kayit_tarihi TYPE TIMESTAMPTZ USING (kayit_tarihi AT TIME ZONE 'Europe/Istanbul'),
    ALTER COLUMN kayit_tarihi SET DEFAULT NOW(),
    ALTER COLUMN org_id SET NOT NULL;

  DROP INDEX IF EXISTS idx_yakitlar_arac_tarih_km;
  DROP INDEX IF EXISTS idx_bakimlar_arac_tarih_km;

  ALTER TABLE araclar
    ALTER COLUMN org_id SET NOT NULL,
    ALTER COLUMN sayac_tipi SET DEFAULT 'KM',
    ALTER COLUMN sayac_tipi SET NOT NULL,
    ALTER COLUMN guncel_km DROP DEFAULT,
    ALTER COLUMN guncel_km TYPE NUMERIC(12, 1) USING guncel_km::numeric(12, 1),
    ALTER COLUMN guncel_km SET DEFAULT 0,
    ALTER COLUMN guncel_km SET NOT NULL,
    ALTER COLUMN guncel_calisma_saati DROP DEFAULT,
    ALTER COLUMN guncel_calisma_saati TYPE NUMERIC(12, 1) USING guncel_calisma_saati::numeric(12, 1),
    ALTER COLUMN guncel_calisma_saati SET DEFAULT 0,
    ALTER COLUMN guncel_calisma_saati SET NOT NULL,
    ALTER COLUMN onerilen_bakim_km TYPE NUMERIC(12, 1) USING onerilen_bakim_km::numeric(12, 1),
    ALTER COLUMN calisma_saati_bakim TYPE NUMERIC(12, 1) USING calisma_saati_bakim::numeric(12, 1);

  ALTER TABLE yakitlar ALTER COLUMN km TYPE NUMERIC(12, 1) USING km::numeric(12, 1);
  ALTER TABLE bakimlar ALTER COLUMN km TYPE NUMERIC(12, 1) USING km::numeric(12, 1);

  ALTER TABLE parca_takip
    ALTER COLUMN son_degisim_km TYPE NUMERIC(12, 1) USING son_degisim_km::numeric(12, 1),
    ALTER COLUMN degisim_araligi_km TYPE NUMERIC(12, 1) USING degisim_araligi_km::numeric(12, 1);

  ALTER TABLE yakit_anomalileri ALTER COLUMN org_id SET NOT NULL;

  ALTER TABLE is_emirleri
    ADD COLUMN IF NOT EXISTS kalemler JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS durum_gecmisi JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS parca_id INTEGER,
    ADD COLUMN IF NOT EXISTS kaynak_belge_anahtari VARCHAR(120);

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
`;

const V013_EVRE1_SCHEMA_SQL = `${V013_EVRE1_CORE_SQL}\n${V013_EVRE1_CONSTRAINTS_SQL}`;

module.exports = { V013_EVRE1_SCHEMA_SQL };
