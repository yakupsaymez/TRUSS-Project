# TRUSS — Canlı İlerleme & Durum (`PROGRESS.md`)

## 1. Aktif Durum (`main` — `V3-R1-WEBGL (ADR-45): HOMEPAGE WEBGL SAHNE, BLOK VE FONT 1:1 KOMUTA EŞİTLİĞİ`)
- **`V2.1..V2.5.1` (`ADR-01..43`) — TAMAMLANDI:** `000..012` PG16 `20` tablo şeması, `*WriteService` çekirdeği, `belge_kasasi` SigV4, `zimmet_muayeneleri`, `is_emirleri`, `geri_bildirimler` sohbet/gelen kutusu ve `preflight:prod`.
- **`V3-M1` (`ADR-44`) — TAMAMLANDI:** V3 Sodyum-Çelik Tek Tema Anayasası, `ai-gate` birleşik `<= 300`L + token kilidi + `recharts` mezartaşı + `SHA-256` `HOMEPAGE_SEAL_BROKEN` motoru ve `bootstrap-admin.mjs`.
- **`V3-M2` — TAMAMLANDI:** `truss-atelier` Homepage (`/`) ve `/login` birebir taşıması (`Frontend/src/showcase/**`), canlı `POST /api/geri-bildirim/vitrin` (`TRS-00001` PG ref + bot koruması) ve `useAuthStore` (`/api/users/login`, `?reason=expired|disabled`, `401/403/429`) kabloları ve `"sealed": true` (`29/29`) `SHA-256` mührü.
- **`V3-R1-WEBGL` (`ADR-45`) — TAMAMLANDI:** `/app/*` komuta katmanı mühürlü `showcase/gl/Stage.js` WebGL motoruna (`CommandStage.jsx` salt-okunur import, `0` Lenis, unmount `stage.dispose()`), `.grain`/`.vignette` katmanlarına, şeffaf yerleşime ve Homepage `.fig`/`.ck` blok + font kurallarına 1:1 eşitlendi (`/login` 3D-siz, `op <= 228 KB`, `vendor-3d <= 850 KB`, canlı WebGL CDP E2E aktif).
- **`V3-R1.2` — TAMAMLANDI:** Komuta sol üst `TRUSS` markası Homepage `Masthead` ile 1:1 eşitlendi (`Mark size={20}`, `#e9e4d8`, `27px`), CRA atom ikonları gerçek TRUSS kafes `favicon.svg` + ikili `favicon.ico`/`logo192.png`/`logo512.png` ile değiştirildi ve `.db-topbar`/`.db-rail` şeffaf geçişli cam + birleşik kaydırma kabuğuna alındı.

## 2. Yol Haritası & Ratchet
- **`V3-M1` [TAMAM] -> `V3-M2` [TAMAM] -> `V3-R1` [TAMAM] -> Canlı Backend Veri Bağlantısı:** Gate 1 **`0` ratchet** (`"files": {}`, `<= 300`L sert sınır, mühürlü vitrin `29/29` `SHA-256` korumalı), PG 16 CI aktif.
