# TRUSS — Canlı İlerleme & Durum (`PROGRESS.md`)

## 1. Aktif Durum (`main` — `V3-M2 DOKUNULMAZ VİTRİN & LOGIN TAŞIMASI, CANLI API & SHA-256 MÜHRÜ`)
- **`V2.1..V2.5.1` (`ADR-01..43`) — TAMAMLANDI:** `000..012` PG16 `20` tablo şeması, `*WriteService` çekirdeği, `belge_kasasi` SigV4, `zimmet_muayeneleri`, `is_emirleri`, `geri_bildirimler` sohbet/gelen kutusu ve `preflight:prod`.
- **`V3-M1` (`ADR-44`) — TAMAMLANDI:** V3 Sodyum-Çelik Tek Tema Anayasası, `ai-gate` birleşik `<= 300`L + token kilidi + `recharts` mezartaşı + `showcase` 3D izolasyonu + `SHA-256` `HOMEPAGE_SEAL_BROKEN` motoru ve `bootstrap-admin.mjs`.
- **`V3-M2` — TAMAMLANDI:** `truss-atelier` Homepage (`/`) ve `/login` birebir taşıması (`Frontend/src/showcase/**`), canlı `POST /api/geri-bildirim/vitrin` (`TRS-00001` PG ref + bot koruması) ve `useAuthStore` (`/api/users/login`, `?reason=expired|disabled`, `401/403/429`) kabloları, `vendor-3d` lazy izolasyonu (`op <= 228 KB`, `lazy3d <= 850 KB`, `/login`+`/app/*` `0` 3D sızıntısı) ve `"sealed": true` `SHA-256` mührü.

## 2. Yol Haritası & Ratchet
- **`V3-M1` [TAMAM] -> `V3-M2` [TAMAM] -> `V3-M3` (10 `/app/*` Komuta Rotası Sodyum-Çelik Uyarlaması):** Gate 1 **`0` ratchet** (`"files": {}`, `<= 300`L sert sınır, mühürlü vitrin `SHA-256` korumalı), PG 16 CI aktif.
