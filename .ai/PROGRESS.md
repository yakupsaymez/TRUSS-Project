# TRUSS — Canlı İlerleme & Durum (`PROGRESS.md`)

## 1. Aktif Durum (`main` — `EVRE 1A TAMAMLANDI: M0..M5 ÖLÜ KATMAN İMHASI + 7 YAPISAL MODELİN 3-KATMANLI ISLAHI`)
- **`V2.1..V3-S3` (`ADR-01..48`) — TAMAMLANDI:** V3 Sodyum-Çelik Tek Tema, `29/29 HOMEPAGE_SEAL` + `18/18 COMMAND_THEME_SEAL`, birleşik WebGL `CommandStage`, S3 SigV4 `belge_kasasi` ve `00..09` canlı PG16 komuta köprüsü.
- **`EVRE 1A` (`M0 -> M5`) — TAMAMLANDI & KANITLANDI:**
  - **`M0` Budama:** `37` ölü dosya/betik, `9` mükerrer Express rotası ve `6` ölü paket (`373` alt paket) silindi; `op` giriş paketi `225.2 KB -> ~191.6 KB` daraltıldı.
  - **`M1` Şema & `013`:** Saf DDL `Backend/database.sql` ile `000..013` migrasyonları `0` farkla eşitlendi (`21` tablo, `sayac_okumalari` eklendi, `TRUNCATE` -> `0`).
  - **`M2` Kiracı Duvarı & Kilit Sırası:** `SYSTEM_ADMIN` katı `org_id` duvarına alındı (`org_id IS NULL` vitrin izolasyonu), kanonik `organizations -> users -> araclar -> alt_tablo` kilit sırası (`0` deadlock) ve `!hasFinanceAccess` maliyet koruması mühürlendi.
  - **`M3` Yaşam Döngüsü & PG Eşleme:** `409 VEHICLE_HAS_HISTORY`, `organizations FOR UPDATE` ile `LAST_SYSTEM_ADMIN` yarış kilidi, KVKK PII anonimleştirme (`@anon.truss.local` + `401 TOKEN_REVOKED`) ve sızıntısız `mapPgErrorToAppError` devrede.
  - **`M4` Çift Sayaç & `NUMERIC` TCO:** `POST /api/araclar/:id/sayac` + `GET /api/araclar/:id/sayac-gecmisi`, `OID 1700/20` sayısal parse, `NUMERIC(12,1)` `SMH` hassasiyeti (`6420.4`), `parseMeter.js` ve `0` SVG `NaN` zırhı tamamlandı.
  - **`M5` Sayfalama & Saf UI:** `GET /api/{yakitlar,bakimlar}` sayfalama (`X-Total-Count` + `?with_meta=1`), `12` ay SQL `NUMERIC` TCO, `liveScopeFetchers.js` (`AbortController` + `.fig` `loadError` / `YENİDEN DENE`), sahte adaptör verileri ve `RoleSim`/`OTURUM DENE`/`SET.03`/prosedürel kutular temizlendi.

## 2. Mühür & Bütçe Durumu (`EVRE 1A SEALED`)
- **Kapılar:** Gate 1 **`0` ratchet** (`<= 300`L sert tavan, `op <= 228 KB`), `HOMEPAGE_SEAL` `29/29` + `COMMAND_THEME_SEAL` `18/18` (`0` bayt fark), `.ai/* <= 7800 tok` (`0` ihlal).
