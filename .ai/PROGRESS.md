# TRUSS — Canlı İlerleme & Durum (`PROGRESS.md`)

## 1. Aktif Durum (`main` — `V3-S2 (ADR-47): İDEMPOTENT seed:demo, GERÇEK OTURUM/RBAC & 00..04 CANLI VERİ KÖPRÜSÜ`)
- **`V2.1..V2.5.1` (`ADR-01..43`) — TAMAMLANDI:** `000..012` PG16 `20` tablo şeması, `*WriteService` çekirdeği, `belge_kasasi` SigV4, `zimmet_muayeneleri`, `is_emirleri`, `geri_bildirimler` sohbet/gelen kutusu ve `preflight:prod`.
- **`V3-M1..S1` (`ADR-44..46`) — TAMAMLANDI:** V3 Sodyum-Çelik Tek Tema, `29/29 HOMEPAGE_SEAL` + `18/18 COMMAND_THEME_SEAL` çift mühür, birleşik WebGL `CommandStage`, Safari `truss-mark` ikon önceliği ve V2/Shadcn imhası.
- **`V3-S2` (`ADR-47`) — TAMAMLANDI:** Üretim/uzak-DB kilitli idempotent `npm run seed:demo` + `docs/TEST_ENV_ACCOUNTS.md` (Kiracı A/B izolasyonu, `SYSTEM_ADMIN` / `FLEET_MANAGER finans:true|false` / `DRIVER KM|SMH|boşta|pasif`, Türkiye sahaları, `(0,0)`/`NULL` Null-Island, `409 VEHICLE_ARCHIVED`, `+2σ` anomali) kuruldu; `/app/*` gerçek `/api/users/me` + `POST /api/users/logout` + `hasFinanceAccess` maskesiyle kilitlendi ve `00 GENEL`, `01 FİLO`, `02 HARİTA`, `03 HAREKET`, `04 PARÇA` sekmeleri `liveAdapter` + `useLiveCommandData` (`AbortController`) üzerinden canlı PG16 verisine bağlandı.

## 2. Yol Haritası & Ratchet
- **`V3-S2` [TAMAM] -> `Faz S3` (`05 İŞ EMRİ .. 09 AYAR` Canlı Mutasyon & Yönetim Kancaları):** Gate 1 **`0` ratchet** (`"files": {}`, `<= 300`L sert sınır, `HOMEPAGE_SEAL` `29/29` + `COMMAND_THEME_SEAL` `18/18` aktif).
