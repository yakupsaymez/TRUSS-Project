const V251_SUPPORT_CHAT_SCHEMA_SQL = `
  ALTER TABLE geri_bildirimler
    ALTER COLUMN user_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS ziyaretci_ad VARCHAR(100),
    ADD COLUMN IF NOT EXISTS ziyaretci_firma VARCHAR(120),
    ADD COLUMN IF NOT EXISTS ziyaretci_iletisim VARCHAR(140),
    ADD COLUMN IF NOT EXISTS mesajlar JSONB NOT NULL DEFAULT '[]'::jsonb;

  DO $$
  DECLARE
    r RECORD;
  BEGIN
    FOR r IN
      SELECT c.conname
      FROM pg_constraint c
      WHERE c.conrelid = to_regclass(current_schema() || '.geri_bildirimler')
        AND c.connamespace = current_schema()::regnamespace
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ~* '\\mkategori\\M'
    LOOP
      EXECUTE format('ALTER TABLE geri_bildirimler DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;

    ALTER TABLE geri_bildirimler
      ADD CONSTRAINT chk_geri_bildirimler_kategori
      CHECK (kategori IN ('HATA', 'ONERI', 'DESTEK', 'DEMO', 'ILETISIM'));
  END$$;

  CREATE INDEX IF NOT EXISTS idx_geri_bildirimler_durum_org
    ON geri_bildirimler (durum, org_id);

  UPDATE geri_bildirimler gb
  SET mesajlar = jsonb_build_array(
    jsonb_build_object(
      'id', 'msg_init_' || gb.id,
      'gonderen_tip', 'USER',
      'gonderen_ad', COALESCE(
        (SELECT u.ad_soyad FROM users u WHERE u.user_id = gb.user_id),
        NULLIF(gb.ziyaretci_ad, ''),
        'Kullanıcı'
      ),
      'metin', gb.mesaj,
      'tarih', to_char(gb.olusturulma_tarihi AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
  )
  WHERE jsonb_array_length(gb.mesajlar) = 0;
`;

module.exports = { V251_SUPPORT_CHAT_SCHEMA_SQL };
