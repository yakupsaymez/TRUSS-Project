# TRUSS — Canlı İlerleme & Durum (`PROGRESS.md`)

## 1. Aktif Durum (`main` — `EVRE 1B-P1 TAMAMLANDI: W1 İŞ EMRİ JSONB/KİLİTLER + W2 ATOMİK LEDGERIMPORT`)
- **`V2.1..V3-S3` (`ADR-01..48`) — TAMAMLANDI:** V3 Sodyum-Çelik Tek Tema, `29/29 HOMEPAGE_SEAL` + `18/18 COMMAND_THEME_SEAL`, WebGL `CommandStage`, S3 SigV4 `belge_kasasi` ve `00..09` canlı PG16 komuta köprüsü.
- **`EVRE 1A` (`M0..M5`) — MÜHÜRLENDİ:** `37` ölü dosya + `6` ölü paket budandı; `000..013` (`21` tablo, `sayac_okumalari`, `0 TRUNCATE`) eşitlendi; `SYSTEM_ADMIN` katı `org_id` duvarı + kanonik `FOR UPDATE` sırası + `!hasFinanceAccess` zırhı; `409 VEHICLE_HAS_HISTORY` + `LAST_SYSTEM_ADMIN` + KVKK PII anonimleştirme; `NUMERIC(12,1)` çift sayaç (`KM`/`SMH`), `X-Total-Count` sayfalama, `12` ay `NUMERIC` TCO ve `loadError` kurtarması tamamlandı.
- **`EVRE 1B — PAKET 1` (`W1 + W2`) — TAMAMLANDI & KANITLANDI:**
  - **`W1` İş Emri JSONB & F5 Kilitleri:** `is_emirleri.{kalemler,durum_gecmisi}` gerçek PG16 kalıcılığı (`servis_adi` korunumu), `!hasFinanceAccess` okuma maskeleme + yazmada/tamamlamada maliyet ezmeme (`BUG-05`), `parca_id` ve `kaynak_belge_anahtari` (`MUAYENE|SIGORTA|KASKO:<arac_id>`) için atomik `409 OPEN_WORK_ORDER_EXISTS` + F5 kilit kalıcılığı ve `DRIVER` `oncelik` hizalaması (`BUG-21`) mühürlendi.
  - **`W2` Atomik `LedgerImport` (`KARAR-3`):** `tr-TR` + `NFC` CSV başlık normalizasyonu (`TARİH`/`İSTASYON`/`FİŞ NO`), OWASP formül nötrleme, karşı-tür `TUR_UYUSMAZLIGI` koruması, `7` sütunlu `YAKIT` (`istasyon`+`fatura_no`+`syncVehicleMeterTx`) ve yeni kalıcı toplu `BAKIM` (`/api/bakimlar/toplu-onizleme` & `/toplu`) 2-adımlı sunucu önizleme/onay çekmecesiyle devreye alındı.

## 2. Mühür & Bütçe Durumu (`EVRE 1B-P1 SEALED`)
- **Kapılar:** Gate 1 **`0` ratchet** (`<= 300`L sert tavan, `op <= 228 KB`), `HOMEPAGE_SEAL` `29/29` + `COMMAND_THEME_SEAL` `18/18` (`0` bayt fark), `.ai/* <= 7420 / 7800 tok` (`0` ihlal).
