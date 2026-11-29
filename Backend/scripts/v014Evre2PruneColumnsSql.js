const V014_EVRE2_PRUNE_COLUMNS_SQL = `
  DO $$
  DECLARE
    rec RECORD;
  BEGIN
    FOR rec IN
      SELECT DISTINCT c.conname, cl.relname AS tbl
      FROM pg_constraint c
      JOIN pg_class cl ON cl.oid = c.conrelid
      JOIN pg_attribute a ON a.attrelid = cl.oid AND a.attnum = ANY(c.conkey)
      WHERE cl.relnamespace = current_schema()::regnamespace
        AND c.contype IN ('f', 'c', 'u')
        AND (cl.relname, a.attname) IN (
          ('araclar', 'kullanici_id'),
          ('araclar', 'triger_degisim_km'),
          ('ref_markalar', 'kategori_id'),
          ('ref_markalar', 'logo_url'),
          ('ref_arac_varyantlari', 'uretim_yili_baslangic'),
          ('ref_arac_varyantlari', 'uretim_yili_bitis'),
          ('bakimlar', 'belge_url'),
          ('yakitlar', 'belge_url')
        )
    LOOP
      EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT IF EXISTS %I', current_schema(), rec.tbl, rec.conname);
    END LOOP;

    FOR rec IN
      SELECT DISTINCT ic.relname AS idx_name
      FROM pg_index ix
      JOIN pg_class tc ON tc.oid = ix.indrelid
      JOIN pg_class ic ON ic.oid = ix.indexrelid
      JOIN pg_attribute a ON a.attrelid = tc.oid AND a.attnum = ANY(ix.indkey)
      WHERE tc.relnamespace = current_schema()::regnamespace
        AND NOT ix.indisprimary
        AND (tc.relname, a.attname) IN (
          ('araclar', 'kullanici_id'),
          ('araclar', 'triger_degisim_km'),
          ('ref_markalar', 'kategori_id'),
          ('ref_markalar', 'logo_url'),
          ('ref_arac_varyantlari', 'uretim_yili_baslangic'),
          ('ref_arac_varyantlari', 'uretim_yili_bitis'),
          ('bakimlar', 'belge_url'),
          ('yakitlar', 'belge_url')
        )
    LOOP
      EXECUTE format('DROP INDEX IF EXISTS %I.%I', current_schema(), rec.idx_name);
    END LOOP;
  END$$;

  DROP INDEX IF EXISTS idx_araclar_kullanici_id;
  DROP INDEX IF EXISTS idx_ref_markalar_kategori_id;
  ALTER TABLE araclar DROP CONSTRAINT IF EXISTS fk_araclar_kullanici, DROP CONSTRAINT IF EXISTS araclar_kullanici_id_fkey;
  ALTER TABLE ref_markalar DROP CONSTRAINT IF EXISTS ref_markalar_kategori_id_fkey;

  ALTER TABLE araclar DROP COLUMN IF EXISTS kullanici_id, DROP COLUMN IF EXISTS triger_degisim_km;
  ALTER TABLE ref_markalar DROP COLUMN IF EXISTS kategori_id, DROP COLUMN IF EXISTS logo_url;
  ALTER TABLE ref_arac_varyantlari DROP COLUMN IF EXISTS uretim_yili_baslangic, DROP COLUMN IF EXISTS uretim_yili_bitis;
  ALTER TABLE bakimlar DROP COLUMN IF EXISTS belge_url;
  ALTER TABLE yakitlar DROP COLUMN IF EXISTS belge_url;
`;

module.exports = { V014_EVRE2_PRUNE_COLUMNS_SQL };
