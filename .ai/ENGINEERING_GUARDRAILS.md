# TRUSS — Mühendislik Korkulukları (`ENGINEERING_GUARDRAILS.md`)

## 1. V3 Sodyum-Çelik Tek Tema & Birleşik WebGL Sahne (`ADR-44` / `ADR-45` / `ADR-46` — Açık Mod YOKTUR)
- **Kanonik Tek Sistem (`/` vitrin, `/login`, `/app/*` komuta, `/kvkk`, `404`, `ErrorBoundary`):**
  - Zemin: `#0b0b0a` + canlı WebGL `Stage` (`/` ve `/app/*` ortak; `.db-shell`/`.db-main`/`.db-view` `transparent`); Blok Yüzeyleri: Homepage `.fig` / `.v3-card` (`rgba(12,12,11,0.8)`, `blur(14px) saturate(0.8)`, `1px rgba(233,228,216,0.13)`, `#ff5b14` köşe L-kancaları) ve `.ck` (`rgba(10,10,9,0.88)`, `blur(18px)`); Ana Metin: `#e9e4d8` kemik; Birincil Sinyal: `#ff5b14` sodyum (`<= %15`).
  - **Palet & Luma İmha Kilidi (`ADR-46`):** Mor/indigo/camgöbeği (`purple`, `violet`, `fuchsia`, `indigo`, `cyan`, `teal`, `sky`), `zinc/slate/emerald/amber/rose/truss-*`/`blur-3xl` ve eski Luma sınıfları (`bg-background`, `text-foreground`, `bg-card`, `text-muted-foreground`, `vite-ui-theme`) kesin yasaktır (`ai-gate` Gate 2 `FAIL`). Ham renk yalnız `Frontend/src/**/tokens.css`, `Frontend/src/index.css`, `Frontend/src/dashboard/**` ve `Frontend/src/showcase/**` içinde izinlidir.
- **Font Hiyerarşisi & Sekme Logosu (`ADR-46`):** `Big Shoulders Display` (başlık/KPI), `Instrument Serif` (italik alt başlık), `Instrument Sans` (gövde/tablo/form), `JetBrains Mono` (`tabular-nums`: plaka, `KM/SMH` sayaç, tutar, tarih, `TRS-00001`). `<head>` ikon sırası: `/truss-mark-32.png` -> `/truss-mark-16.png` -> `/truss-mark.svg` -> `apple-touch-icon` `/truss-mark-180.png` -> şeffaf `#000000` siluetli `mask-icon` `/truss-mask.svg` (`#ff5b14`) + ikili `/favicon.ico`.

## 2. V2/Shadcn Geri-Dönüş Kilidi, Çift `SHA-256` Mühür & Tarih Standardı
- **Geri-Dönüş Yasakları (`ADR-46`):** `Frontend/src/pages/v2`, `Frontend/src/components/v2`, `Frontend/src/components/ui`, `theme-provider`, `components.json`, `@radix-ui/*`, `radix-ui`, `shadcn`, `tw-animate-css`, `recharts`, `"use client"`, `next/*`, `sonner` ve `window.confirm/alert` repoya tekrar giremez (`ai-gate` Gate 3 `FAIL`).
- **Çift `SHA-256` Tasarım Mührü (`HOMEPAGE_SEAL` + `COMMAND_THEME_SEAL`):** `.ai/homepage-seal.json` (`29/29` `Frontend/src/showcase/**`) ve `.ai/command-theme-seal.json` (`18/18` saf görsel çekirdek: `dashboard/**/*.css`, `CommandStage.jsx`, `Mark.jsx`, `index.css`, `index.html`, `public/truss-*`, `public/favicon.ico`) `verify:command-seal`, `ai-gate` ve `preflight:prod` ile doğrulanır (`Dashboard.jsx`, `TopBar.jsx`, `Shell.jsx`, `views/**` Faz S2 API bağlantısı için mühür dışıdır).
- **Ortak WebGL İzolasyonu (`ADR-45`):** `three`, `gsap` ve `showcase/gl/**` yalnız `showcase/**` (`Login.jsx` hariç) ve `dashboard/**` içinde import edilir; `lenis` yalnız `showcase/**` içindedir (`/login`, `/kvkk`, `404` 3D-sizdir).
- **Tarih (`ADR-01/02`):** `pg` `DATE` (`OID 1082`) saf `YYYY-MM-DD`; gelecek tarih kontrolü `Backend/utils/dateUtils.js` (`tarihStr` + `ileriTarihMi`) ile yapılır.

## 3. RBAC, `a.org_id` İzolasyonu & Hata Kodları
- **FE & BE RBAC (`ADR-08/13/15/17`):** `SYSTEM_ADMIN` / `FLEET_MANAGER` / `DRIVER` + `hasFinanceAccess` (`!hasFinanceAccess` maliyet/belge maskeler); BE korumalı uçlarda `authMiddleware` + `rbacMiddleware`; tüm `pg` sorguları parametreli (`$1, $2`) ve doğrudan indeksli **`a.org_id = $N`** (`SYSTEM_ADMIN` `org_id` varsa `a.org_id = $N`, yalnız `NULL` iken `'1=1'`).
- **`422 SAYAC_KRONOLOJI_IHLALI` & `409 VEHICLE_ARCHIVED` (`ADR-03/23`):** Sayaç ihlalinde `422`; arşivli araca mutasyon `409` (`VEHICLE_ARCHIVED`) döner.

## 4. Fonksiyonel Çekirdek, UI Ayrımı & Dosya/Bundle Tavanı
- **BE Çekirdek / Kabuk:** Controller `<= 90`L hedef; iş mantığı `req/res`-bağımsız `*WriteService` / `*Rules` `fn(client, actor, input)` + `AppError`; `pool.connect()` `try/finally client.release()`, yazmada `FOR UPDATE`, cron/bootstrap `pg_advisory_lock`.
- **FE Görünüm İzolasyonu:** Yaprak görünümde API importu yasak (yalnız props+callback); çapraz event yalnız `utils/dataEvents.js` (`DATA_SCOPES` + `truss:data-changed`).
- **Birleşik Satır & Bundle Tavanı (`ADR-44`):** Tüm kaynak dosyalarda sert üst sınır **`<= 300` satır** ve `.ai/gate-baseline.json` `"files": {}` (**`0` ratchet**); operasyonel chunk `<= 228 KB`, lazy-3D `<= 850 KB`.
