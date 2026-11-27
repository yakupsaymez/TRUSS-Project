# TRUSS — Canlı İlerleme & Durum (`PROGRESS.md`)

## 1. Aktif Durum (`main` — `V3-R1 OPUS KOMUTA PANELİ & HOMEPAGE CAMSI-GRADYAN TEMA UYUMU`)
- **`V2.1..V2.5.1` (`ADR-01..43`) — TAMAMLANDI:** `000..012` PG16 `20` tablo şeması, `*WriteService` çekirdeği, `belge_kasasi` SigV4, `zimmet_muayeneleri`, `is_emirleri`, `geri_bildirimler` sohbet/gelen kutusu ve `preflight:prod`.
- **`V3-M1` (`ADR-44`) — TAMAMLANDI:** V3 Sodyum-Çelik Tek Tema Anayasası, `ai-gate` birleşik `<= 300`L + token kilidi + `recharts` mezartaşı + `showcase` 3D izolasyonu + `SHA-256` `HOMEPAGE_SEAL_BROKEN` motoru ve `bootstrap-admin.mjs`.
- **`V3-M2` — TAMAMLANDI:** `truss-atelier` Homepage (`/`) ve `/login` birebir taşıması (`Frontend/src/showcase/**`), canlı `POST /api/geri-bildirim/vitrin` (`TRS-00001` PG ref + bot koruması) ve `useAuthStore` (`/api/users/login`, `?reason=expired|disabled`, `401/403/429`) kabloları, `vendor-3d` lazy izolasyonu (`op <= 228 KB`, `lazy3d <= 850 KB`, `/login`+`/app/*` `0` 3D sızıntısı) ve `"sealed": true` `SHA-256` mührü.
- **`V3-R1` — TAMAMLANDI:** Opus `truss-atelier` `/app/*` komuta yapısı (`Frontend/src/dashboard/**`, `00 GENEL .. 09 AYAR`) birebir taşındı; yalnız CSS katmanında Homepage dumanlı atmosferik zemin + yarı saydam camsı-gradyan (`blur(16px) saturate(118%)`) blok/oyuk malzemesi ve font eşitlemesi uygulandı (`test:live` CDP E2E aktif).

## 2. Yol Haritası & Ratchet
- **`V3-M1` [TAMAM] -> `V3-M2` [TAMAM] -> `V3-R1` [TAMAM] -> Canlı Backend Veri Bağlantısı:** Gate 1 **`0` ratchet** (`"files": {}`, `<= 300`L sert sınır, mühürlü vitrin `29/29` `SHA-256` korumalı), PG 16 CI aktif.
