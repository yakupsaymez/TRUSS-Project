# TRUSS — Mühendislik Korkulukları (`ENGINEERING_GUARDRAILS.md`)

## 1. V3 Sodyum-Çelik Tek Tema & Birleşik WebGL Sahne (`ADR-44` / `ADR-45` — Açık/Ozalit Mod YOKTUR)
- **Kanonik Tek Sistem (`/` vitrin, `/login`, `/app/*` komuta):**
  - Zemin: `#0b0b0a` + canlı WebGL `Stage` (`/` ve `/app/*` ortak; `.db-shell`/`.db-main`/`.db-view` `transparent`); Blok Yüzeyleri: Homepage `.fig` (`rgba(12,12,11,0.8)`, `blur(14px) saturate(0.8)`, `1px rgba(233,228,216,0.13)`, `#ff5b14` köşe L-kancaları) ve `.ck` (`rgba(10,10,9,0.88)`, `blur(18px)`, `1px rgba(233,228,216,0.24)`); Ana Metin / Aktif Sekme: `#e9e4d8` kemik; Birincil Aksiyon / Sinyal: `#ff5b14` sodyum (`<= %15`).
  - **Palet & Token Kilidi:** Mor/indigo/camgöbeği (`purple`, `violet`, `fuchsia`, `indigo`, `cyan`, `teal`, `sky`) AI klişesi paletler ve `zinc/slate/emerald/amber/rose/truss-*`/`blur-3xl` yasaktır. Ham `#hex`/`rgb()`/`hsl()` YALNIZ kanonik token/stil dosyalarında (`Frontend/src/**/tokens.css`, `Frontend/src/index.css`, `Frontend/src/dashboard/**`) ve mühürlü vitrin diliminde (`Frontend/src/showcase/**`) izinlidir.
- **Font Hiyerarşisi & Logo:** `Big Shoulders Display` (sayfa başlığı ve ana KPI), `Instrument Serif` (italik alt başlık), `Instrument Sans` (menü, tablo metni, form ve gövde), `JetBrains Mono` (`tabular-nums`: plaka, `KM/SMH` sayaç, tutar, tarih ve `TRS-00001` kodları).

## 2. Paket İzolasyonu, `SHA-256` Vitrin Mührü & Tarih Standardı
- **Yasaklar:** `recharts` (`Frontend/package.json` ve `Frontend/src/**` genelinde kesin yasak; grafiklerde saf yerel SVG kullanılır), `"use client"`, `next/*`, `sonner` (`react-hot-toast` kullan), `components/ui/calendar` (`<TrussDatePicker />`), `window.confirm/alert/prompt` (`<ConfirmDialog />`/`<AppSheet />`).
- **Ortak WebGL & Vitrin Mührü (`ADR-45`):** `three`, `gsap` ve `showcase/gl/**` yalnız `Frontend/src/showcase/**` (`Login.jsx` hariç) ve `Frontend/src/dashboard/**` içinde import edilebilir; `lenis` YALNIZ `Frontend/src/showcase/**` içinde kalır (`/app/*` yerel 120fps kaydırma kullanır, `/login` 3D-sizdir). `.ai/homepage-seal.json` (`29/29` `SHA-256`, `"sealed": true`) %100 dokunulmazdır (`HOMEPAGE_SEAL_BROKEN`).
- **Tarih (`ADR-01/02`):** `pg` `DATE` (`OID 1082`) saf `YYYY-MM-DD`; gelecek tarih kontrolü `Backend/utils/dateUtils.js` (`tarihStr` + `ileriTarihMi`) ile yapılır.

## 3. RBAC, `a.org_id` İzolasyonu & Hata Kodları
- **FE RBAC (`ADR-08/15`):** `<ChannelGuard />` + `channelAccess.js` (`canAccessChannel`, `isFleetManager`), `403` double-toast yasak.
- **BE RBAC & Kiracı (`ADR-13/17`):** Korumalı uçlarda `authMiddleware` + `rbacMiddleware`; tüm `pg` sorguları parametreli (`$1, $2`) ve doğrudan indeksli **`a.org_id = $N`** (`SYSTEM_ADMIN` `org_id` varsa `a.org_id = $N`, yalnız `NULL` iken `'1=1'`).
- **`422 SAYAC_KRONOLOJI_IHLALI` & `409 VEHICLE_ARCHIVED` (`ADR-03/23`):** Sayaç ihlalinde `422` + `<SayacFieldError />`; arşivli araca mutasyon `409` (`VEHICLE_ARCHIVED`) döner.

## 4. Fonksiyonel Çekirdek, UI Ayrımı & Dosya/Bundle Tavanı
- **BE Çekirdek / Kabuk:** Controller `<= 90`L hedef; iş mantığı `req/res`-bağımsız `*WriteService` / `*Rules` `fn(client, actor, input)` + `AppError`; `pool.connect()` `try/finally client.release()`, yazmada `FOR UPDATE`, cron/bootstrap `pg_advisory_lock`.
- **FE Görünüm İzolasyonu:** Yaprak görünümde API importu yasak (yalnız props+callback); çapraz event yalnız `utils/dataEvents.js` (`DATA_SCOPES` + `truss:data-changed`).
- **Birleşik Satır & Bundle Tavanı (`ADR-44`):** Tüm kaynak dosyalarda sert üst sınır **`<= 300` satır** ve `.ai/gate-baseline.json` `"files": {}` (**`0` ratchet**); chunk tavanı `maxChunkKb: 228 KB` (hedef `<= 450 KB`).
