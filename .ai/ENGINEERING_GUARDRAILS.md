# TRUSS — Mühendislik Korkulukları (`ENGINEERING_GUARDRAILS.md`)

## 1. V3 Sodyum-Çelik Tek Tema Anayasası (`ADR-44` — Açık/Ozalit Mod YOKTUR)
- **Kanonik Tek Tema (`/` vitrin, `/login`, `/app/*` komuta):**
  - Zemin: `#0b0b0a` (gece şantiyesi grafit); Düz Blok Yüzeyi: `#111110` (`0px` keskin köşe, gölgesiz, `1px` `rgba(233,228,216,0.12)` hairline kenarlık, iç içe kutu yasağı); Ana Metin: `#e9e4d8` (kemik); Vurgu Sinyali: `#ff5b14` (sodyum buharı, yalnız birincil aksiyon/aktif odak/kritik anomalide `<= %10-15`).
  - **Palet & Token Kilidi:** Mor/indigo/camgöbeği (`purple`, `violet`, `fuchsia`, `indigo`, `cyan`, `teal`, `sky`) AI klişesi paletler ve `zinc/slate/emerald/amber/rose/truss-*`/`blur-3xl` yasaktır. Ham `#hex`/`rgb()`/`hsl()` YALNIZ kanonik token dosyalarında (`Frontend/src/**/tokens.css`, kök `Frontend/src/index.css`) ve mühürlü vitrin diliminde (`Frontend/src/showcase/**`) izinlidir; komuta bileşenlerinde (`Frontend/src/command/**` vb.) `var(--...)` zorunludur.
- **Font Hiyerarşisi & Logo:** `Big Shoulders Display` (yalnız sayfa başlığı ve ana KPI değeri), `Instrument Sans` (menü, tablo metni, form ve gövde), `JetBrains Mono` (`tabular-nums`: yalnız plaka, `KM/SMH` sayaç, tutar, tarih ve `TRS-00001` kodları), `Instrument Serif` (vitrin italik vurgusu). İkonsuz tipografik `TRU` + `SS` logo.

## 2. Paket İzolasyonu, `SHA-256` Vitrin Mührü & Tarih Standardı
- **Yasaklar:** `recharts` (`Frontend/package.json` ve `Frontend/src/**` genelinde kesin yasak; grafiklerde saf yerel SVG kullanılır), `"use client"`, `next/*`, `sonner` (`react-hot-toast` kullan), `components/ui/calendar` (`<TrussDatePicker />`), `window.confirm/alert/prompt` (`<ConfirmDialog />`/`<AppSheet />`).
- **3D & Vitrin Mührü:** `three`, `gsap` ve `lenis` yalnız `Frontend/src/showcase/**` içinde import edilebilir. `Frontend/src/showcase` mevcutsa `.ai/homepage-seal.json` (`node scripts/seal-homepage.mjs`) içinde `"sealed": true` ve her dosyanın canlı `SHA-256` özeti birebir eşleşmek zorundadır (`HOMEPAGE_SEAL_BROKEN`).
- **Tarih (`ADR-01/02`):** `pg` `DATE` (`OID 1082`) saf `YYYY-MM-DD`; gelecek tarih kontrolü `Backend/utils/dateUtils.js` (`tarihStr` + `ileriTarihMi`) ile yapılır.

## 3. RBAC, `a.org_id` İzolasyonu & Hata Kodları
- **FE RBAC (`ADR-08/15`):** `<ChannelGuard />` + `channelAccess.js` (`canAccessChannel`, `isFleetManager`), `403` double-toast yasak.
- **BE RBAC & Kiracı (`ADR-13/17`):** Korumalı uçlarda `authMiddleware` + `rbacMiddleware`; tüm `pg` sorguları parametreli (`$1, $2`) ve doğrudan indeksli **`a.org_id = $N`** (`SYSTEM_ADMIN` `org_id` varsa `a.org_id = $N`, yalnız `NULL` iken `'1=1'`).
- **`422 SAYAC_KRONOLOJI_IHLALI` & `409 VEHICLE_ARCHIVED` (`ADR-03/23`):** Sayaç ihlalinde `422` + `<SayacFieldError />`; arşivli araca mutasyon `409` (`VEHICLE_ARCHIVED`) döner.

## 4. Fonksiyonel Çekirdek, UI Ayrımı & Dosya/Bundle Tavanı
- **BE Çekirdek / Kabuk:** Controller `<= 90`L hedef; iş mantığı `req/res`-bağımsız `*WriteService` / `*Rules` `fn(client, actor, input)` + `AppError`; `pool.connect()` `try/finally client.release()`, yazmada `FOR UPDATE`, cron/bootstrap `pg_advisory_lock`.
- **FE Görünüm İzolasyonu:** Yaprak görünümde API importu yasak (yalnız props+callback); çapraz event yalnız `utils/dataEvents.js` (`DATA_SCOPES` + `truss:data-changed`).
- **Birleşik Satır & Bundle Tavanı (`ADR-44`):** Tüm kaynak dosyalarda sert üst sınır **`<= 300` satır** ve `.ai/gate-baseline.json` `"files": {}` (**`0` ratchet**); chunk tavanı `maxChunkKb: 228 KB` (hedef `<= 450 KB`).
