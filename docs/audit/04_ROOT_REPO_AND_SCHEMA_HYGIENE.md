# TRUSS V3 — AŞAMA R0: KÖK DİZİN, PAKET, ÖLÜ KOD VE ŞEMA HİJYEN DENETİMİ (`04_ROOT_REPO_AND_SCHEMA_HYGIENE.md`)

## 0. Mekanik Tamsayım ve Hedef Mutabakat Sayacı (`Atlanan = 0`)

| Varlık / Katman | Mekanik Tamsayım | İncelenen | Atlanan | Kanıt Kaynağı |
| :--- | :---: | :---: | :---: | :--- |
| PostgreSQL 16 Tabloları (`public`) | `20` | `20` | `0` | [database.sql](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Backend/database.sql), [migrations.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Backend/scripts/migrations.js), canlı `information_schema.tables` |
| PostgreSQL 16 Sütunları (`public`) | `234` | `234` | `0` | Canlı `information_schema.columns` (`6+28+10+12+15+12+17+20+8+8+12+2+5+6+7+3+17+14+11+21 = 234`) |
| Şema Kısıtları & İndeksler | `251` kısıt + `67` indeks | `318` | `0` | `20 PK`, `43 FK`, `14 UNIQUE`, `33 CHECK`, `141 NOT NULL`, `67` indeks (`8` kısmi), `0` Trigger |
| Express Mount Edilmiş HTTP Uçları | `98` | `98` | `0` | [server.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Backend/server.js) (`91` kanonik + `2` kök/sağlık + `5` ikiz `/api/parca-takip`) |
| `Backend/` Dosyaları (`node_modules` hariç) | `139` | `139` | `0` | `21` controller, `26` service, `18` route/handler, `6` middleware, `12` util, `9` script, `21` test, `15` `.local-vault`, `11` üst dosya |
| Orijinal Opus `~/IdeaProjects/truss-atelier` | `94` | `94` | `0` | `39 IDENTICAL`, `48 MODIFIED`, `7 ONLY_ATELIER` |
| Mevcut `Frontend/` (`Frontend/src` dahil) | `144` (`126` `src`) | `144` | `0` | `29` `showcase`, `58` `dashboard`, `4` `pages`, `4` `components`, `3` `store`, `14` `services`, `9` `utils`, `3` `lib`, `2` giriş, `18` `public`/konfig |
| Kök Dizin, `scripts/**`, `docs/**`, `package.json`, `.env.example` | `14` kök dosya + `11` kök klasör + `14` script + `2` doc + `3` pkg + `2` env | `100%` | `0` | Disk bayt sayımı + Git indeks (`git ls-files`) + statik import ağacı |

---

## 1. Kök Dizin, `scripts/**` ve `docs/**` Tam Dosya Envanteri (Adım 1.5 Mutabakatı)

### 1.1 Kök Dizin Üst Seviye Girdileri (`14` Dosya + `11` Klasör)

| # | Yol | Tür | Boyut (Bayt) | Git Durumu | Hijyen Kararı |
| :---: | :--- | :---: | :---: | :---: | :--- |
| 1 | `.DS_Store` | Dosya | `8.196` | İzlenmiyor (`ignored`) | **SİL (`[PRUNE-01]`):** macOS Finder meta çöpü. |
| 2 | `TRUSS.iml` | Dosya | `300` | İzlenmiyor (`ignored`) | **SİL (`[PRUNE-02]`):** IntelliJ IDEA modül tanım çöpü. |
| 3 | `.idea/` | Klasör (`14` dosya) | `4.181.652` | **`5` dosya Git'te izleniyor!** | **TEMİZLE & `git rm --cached` (`[PRUNE-03]`):** Ayrıntı Bölüm 2.1'de. |
| 4 | `.aiignore` | Dosya | `693` | İzleniyor | **GÜNCELLE (`[PRUNE-05, PRUNE-22]`):** `.env*` istisnası ve `.idea/` / `*.jsonl` eksik. |
| 5 | `.cursorignore` | Dosya | `693` | İzleniyor | `.aiignore` ikizi; senkron tutulmalı. |
| 6 | `.gptignore` | Dosya | `693` | İzleniyor | `.aiignore` ikizi; senkron tutulmalı. |
| 7 | `.gitignore` | Dosya | `547` | İzleniyor | **GÜNCELLE (`[PRUNE-05, PRUNE-22]`):** `!**/.env.example` ve `*.jsonl` / `transcript*.jsonl` eksik. |
| 8 | `AGENTS.md` | Dosya | `2.594` | İzleniyor | Kanonik işletim dosyası (`KORU`). |
| 9 | `CLAUDE.md` | Dosya | `350` | İzleniyor | `AGENTS.md` yönlendiricisi (`KORU`). |
| 10 | `.cursorrules` | Dosya | `350` | İzleniyor | `AGENTS.md` yönlendiricisi (`KORU`). |
| 11 | `.windsurfrules` | Dosya | `350` | İzleniyor | `AGENTS.md` yönlendiricisi (`KORU`). |
| 12 | `package.json` | Dosya | `987` | İzleniyor | Kök orkestrasyon betikleri (`KORU`). |
| 13 | `package-lock.json` | Dosya | `125` | İzleniyor | Kök kilit dosyası (`KORU`). |
| 14 | `repomix.config.json` | Dosya | `404` | İzleniyor | `context:pack` yapılandırması (`KORU`). |
| 15 | `README.md` | Dosya | `1.873` | İzleniyor | **YENİLE (`[PRUNE-13]`):** V1 `Shadcn/UI`, `Recharts`, `Zod`, `React Hook Form` iddiaları bayat. |
| 16 | `.agent/` | Klasör | — | İzleniyor | `10-frontend-luma.md` içinde silinmiş V2 dosya referansları var (`[PRUNE-13]`). |
| 17 | `.ai/` | Klasör | — | İzleniyor | Kanonik 6 hafıza dosyası + `.ai/archive/UI_V2_BLUEPRINT.md` (`29.767 B` bayat arşiv `[PRUNE-13]`). |
| 18 | `.githooks/` | Klasör | — | İzleniyor | `pre-commit` (`KORU`). |
| 19 | `.github/` | Klasör | — | İzleniyor | `.github/copilot-instructions.md` (`369 B`) var olmayan 4 eski `.ai/00..04` dosyasına işaret ediyor (`[PRUNE-13]`). |
| 20 | `Backend/` | Klasör | — | İzleniyor | Express + PG16 katmanı. |
| 21 | `Frontend/` | Klasör | — | İzleniyor | React 19 + Vite 7 katmanı. |
| 22 | `scripts/` | Klasör | — | İzleniyor | `14` kök betik dosyası (aşağıda tam liste). |
| 23 | `docs/` | Klasör | — | İzleniyor | `LAUNCH_RUNBOOK.md` (`3.862 B`), `TEST_ENV_ACCOUNTS.md` (`5.290 B`) + `docs/audit/` R0 belgeleri. |
| 24 | `node_modules/` | Klasör | — | İzlenmiyor | Kök çalışma alanı dizini. |
| 25 | `.git/` | Klasör | — | Git deposu | — |

### 1.2 `scripts/**` Altındaki Tüm Dosyalar (`14` Dosya — Atlanan `0`)
1. [ai-gate.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/ai-gate.mjs) (`21.840 B`) — Birleşik kalite kapısı, mühür doğrulayıcı ve `<= 300` satır bekçisi (`AKTİF`).
2. [bootstrap-admin.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/bootstrap-admin.mjs) (`7.859 B`) — İlk üretim `SYSTEM_ADMIN` kurulum betiği (`AKTİF`).
3. [context-audit.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/context-audit.mjs) (`10.621 B`) — `.ai/*` satır bütçesi ve kanonik referans denetçisi (`AKTİF`).
4. [context-pack.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/context-pack.mjs) (`2.313 B`) — Tek komutluk bağlam paketleyici (`AKTİF`).
5. [forge-meter.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/forge-meter.mjs) (`11.302 B`) — Token/maliyet telemetri ölçeri (`AKTİF`).
6. [generate-brand-icons.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/generate-brand-icons.mjs) (`10.140 B`) — `Frontend/public` ikon üreticisi (`AKTİF`).
7. [live-e2e-s2-checks.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/live-e2e-s2-checks.mjs) (`8.914 B`) — `live-e2e-smoke.mjs` alt modülü (`AKTİF`).
8. [live-e2e-s3-checks.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/live-e2e-s3-checks.mjs) (`18.948 B`) — `live-e2e-smoke.mjs` alt modülü (`AKTİF`).
9. [live-e2e-smoke.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/live-e2e-smoke.mjs) (`21.964 B`) — Canlı E2E duman testi (`AKTİF`).
10. [preflight-prod.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/preflight-prod.mjs) (`12.185 B`) — Üretim öncesi ortam/şema/mühür kontrolü (`AKTİF`).
11. [seal-command-theme.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/seal-command-theme.mjs) (`8.113 B`) — `HOMEPAGE_SEAL` + `COMMAND_THEME_SEAL` doğrulayıcısı (`AKTİF`).
12. [seal-homepage.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/seal-homepage.mjs) (`6.957 B`) — Vitrin SHA-256 mühür betiği (`AKTİF`).
13. [demoBlueprint.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/seed-data/demoBlueprint.mjs) (`17.291 B`) — Demo veri şablonu (`AKTİF`).
14. [seed-demo-env.mjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/scripts/seed-demo-env.mjs) (`19.822 B`) — Demo ortam kurucu (`AKTİF` — yetim kasa PDF temizliği ve `ORG-B` `SYSTEM_ADMIN` eksiği `[BUG-27]`).

---

## 2. Unutulmuş Çöp / İz Dosyaları, `transcript_full.jsonl` Kontrolü ve `.gitignore` / `.aiignore` Açıkları

### 2.1 Çalışma Ağacındaki Tüm Çöp, IDE İzi ve Yetim Kasa Dosyaları (`32` Dosya — Tam Yol & Bayt Boyutu)

| # | Tam Dosya Yolu | Boyut (Bayt) | Git İzleme | Kök Neden & Aksiyon |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `.DS_Store` | `8.196` | Hayır | macOS Finder izi (`[PRUNE-01]`). |
| 2 | `TRUSS.iml` | `300` | Hayır | IntelliJ modül dosyası (`[PRUNE-02]`). |
| 3 | `.idea/.gitignore` | `228` | **EVET (`tracked`)** | `.gitignore` kuralından önce commit edilmiş (`[PRUNE-03]`). |
| 4 | `.idea/dataSources.xml` | `912` | **EVET (`tracked`)** | Yerel `truss_db` JDBC bağlantı kimliğini Git geçmişinde sızdırıyor (`[PRUNE-03]`). |
| 5 | `.idea/misc.xml` | `184` | **EVET (`tracked`)** | IDE ayar izi (`[PRUNE-03]`). |
| 6 | `.idea/modules.xml` | `250` | **EVET (`tracked`)** | Silinecek `TRUSS.iml` dosyasına referans veriyor (`[PRUNE-03]`). |
| 7 | `.idea/vcs.xml` | `180` | **EVET (`tracked`)** | IDE VCS izi (`[PRUNE-03]`). |
| 8 | `.idea/dataSources/01314de9-dd3a-45d5-b864-ff359b9e8d75.xml` | `4.168.234` | Hayır | **4,17 MB** yerel veritabanı şema önbellek dökümü (`[PRUNE-03]`). |
| 9 | `.idea/workspace.xml` | `7.337` | Hayır | Yerel IDE oturum geçmişi (`[PRUNE-03]`). |
| 10 | `.idea/dataSources/data_sources_history.xml` | `2.933` | Hayır | Yerel DB sorgu/şema geçmişi (`[PRUNE-03]`). |
| 11 | `.idea/dataSources.local.xml` | `915` | Hayır | Yerel DB kullanıcı bilgisi (`[PRUNE-03]`). |
| 12 | `.idea/inspectionProfiles/Project_Default.xml` | `261` | Hayır | IDE profil izi (`[PRUNE-03]`). |
| 13 | `.idea/dataSources/01314de9-dd3a-45d5-b864-ff359b9e8d75/storage_v2/_src_/database/truss_db.Zv-_bg/schema/information_schema.FNRwLQ.meta` | `76` | Hayır | IDE DB meta önbelleği (`[PRUNE-03]`). |
| 14 | `.idea/dataSources/01314de9-dd3a-45d5-b864-ff359b9e8d75/storage_v2/_src_/database/truss_db.Zv-_bg/schema/pg_catalog.0S1ZNQ.meta` | `68` | Hayır | IDE DB meta önbelleği (`[PRUNE-03]`). |
| 15 | `.idea/dataSources/01314de9-dd3a-45d5-b864-ff359b9e8d75/storage_v2/_src_/database/truss_db.Zv-_bg/schema/public.abK9xQ.meta` | `63` | Hayır | IDE DB meta önbelleği (`[PRUNE-03]`). |
| 16 | `.idea/dataSources/01314de9-dd3a-45d5-b864-ff359b9e8d75/storage_v2/_src_/database/truss_db.Zv-_bg.meta` | `11` | Hayır | IDE DB meta önbelleği (`[PRUNE-03]`). |
| 17 | `Frontend/.env.local` | `77` | Hayır | `EMAIL` ve `LICENSE_KEY` gibi TRUSS'ta hiç okunmayan (`VITE_` öneksiz) yabancı anahtarlar içeriyor (`[PRUNE-04]`). |
| 18 | `Backend/.local-vault/org_1099/bakim/2026-11/38aeff0d-1493-48bd-8a8d-f81d433929b1.pdf` | `35` | Hayır | Yetim test PDF (`belge_kasasi` tablosunda karşılığı yok — `[PRUNE-05]`). |
| 19 | `Backend/.local-vault/org_1099/bakim/2026-11/47c7283b-86f2-4238-bd91-43c64594fb99.pdf` | `35` | Hayır | Yetim test PDF (`[PRUNE-05]`). |
| 20 | `Backend/.local-vault/org_1099/bakim/2026-11/5f9540bf-3d22-4f6c-b6d2-514ec90d3de4.pdf` | `35` | Hayır | Yetim test PDF (`[PRUNE-05]`). |
| 21 | `Backend/.local-vault/org_1099/bakim/2026-11/7298adc1-b379-4002-82b9-fb8d97a8c5fc.pdf` | `35` | Hayır | Yetim test PDF (`[PRUNE-05]`). |
| 22 | `Backend/.local-vault/org_1099/bakim/2026-11/8127d3a0-42d6-4f91-a8b8-2bcdba9fc55a.pdf` | `35` | Hayır | Yetim test PDF (`[PRUNE-05]`). |
| 23 | `Backend/.local-vault/org_1099/bakim/2026-11/9151f0eb-f8dd-4d44-8710-d318c7817299.pdf` | `35` | Hayır | Yetim test PDF (`[PRUNE-05]`). |
| 24 | `Backend/.local-vault/org_1099/bakim/2026-11/99aed936-7de9-434c-876c-065c53f80309.pdf` | `35` | Hayır | Yetim test PDF (`[PRUNE-05]`). |
| 25 | `Backend/.local-vault/org_1099/bakim/2026-11/a34b0e69-5d77-4e44-ab81-26f9b4df6d53.pdf` | `35` | Hayır | Yetim test PDF (`[PRUNE-05]`). |
| 26 | `Backend/.local-vault/org_1099/bakim/2026-11/ae16745b-69f5-4a9c-93e8-9cef80ed6737.pdf` | `34` | Hayır | Yetim test PDF (`[PRUNE-05]`). |
| 27 | `Backend/.local-vault/org_1099/bakim/2026-11/eb36df06-988f-4ad3-b265-798d710b8415.pdf` | `35` | Hayır | Yetim test PDF (`[PRUNE-05]`). |
| 28 | `Backend/.local-vault/org_1099/bakim/2026-11/ff72c829-ce9c-415e-a5d7-b545bfc4ff99.pdf` | `35` | Hayır | Yetim test PDF (`[PRUNE-05]`). |
| 29 | `Backend/.local-vault/org_1099/bakim/2026-11/00000000-0000-4000-8000-000000000101.pdf` | `63` | Hayır | `seed-demo-env.mjs` tarafından üretilen meşru demo kasa nesnesi (`KORU`). |
| 30 | `Backend/.local-vault/org_1099/is_emri/2026-11/00000000-0000-4000-8000-000000000102.pdf` | `63` | Hayır | `seed-demo-env.mjs` tarafından üretilen meşru demo kasa nesnesi (`KORU`). |
| 31 | `Backend/.local-vault/org_1099/zimmet/2026-11/00000000-0000-4000-8000-000000000103.jpg` | `14` | Hayır | `seed-demo-env.mjs` tarafından üretilen meşru demo kasa nesnesi (`KORU`). |
| 32 | `Backend/.local-vault/org_1100/is_emri/2026-11/00000000-0000-4000-8000-000000000201.pdf` | `63` | Hayır | `seed-demo-env.mjs` tarafından üretilen meşru demo kasa nesnesi (`KORU`). |

- **`transcript_full.jsonl` Adli Kontrolü:** Repo çalışma dizini (`~/IdeaProjects/TRUSS Project`) altında `find . -name "*transcript*" -o -name "*.jsonl"` taraması sonucu **`0` adet `.jsonl` / `transcript_full.jsonl` dosyası** bulunduğu doğrulandı (oturum transkripti repo dışında `/Users/yakupsaymez/.gemini/antigravity/brain/ddcffb16-552f-4c33-ab6c-e82088f5018f/.system_generated/logs/transcript_full.jsonl` konumunda `2.991.908 B` boyutundadır). Ancak bir geliştiricinin veya aracın yanlışlıkla repo içine transkript kopyalamasını önlemek üzere `.gitignore` ve `.aiignore` içinde `*.jsonl` ve `transcript*.jsonl` kuralları **eksiktir** (`[PRUNE-05]`).

### 2.2 `.gitignore` ve `.aiignore` Eksikleri (`[PRUNE-05, PRUNE-22]`)
1. **[.gitignore](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/.gitignore) (`547 B`):**
   - 2. satırdaki `**/.env*` kuralının altında `!**/.env.example` istisnası yoktur; `Backend/.env.example` veya `Frontend/.env.example` güncellendiğinde veya yeni bir şablon eklendiğinde Git tarafından sessizce yoksayılma riski taşır.
   - `*.jsonl`, `transcript*.jsonl`, `.system_generated/` kuralları eksiktir.
   - `.idea/` kuralı mevcut olmasına rağmen daha önce indekse girmiş 5 `.idea/*` dosyası `git rm --cached -r .idea` yapılmadığı için izlenmeye devam etmektedir.
2. **[.aiignore](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/.aiignore) (`693 B`) + `.cursorignore` + `.gptignore`:**
   - `.env*` kuralı yüzünden yapay zeka bağlam paketleyicisi (`repomix` / `context:pack`) meşru `Backend/.env.example` ve `Frontend/.env.example` şablonlarını görememektedir (`!**/.env.example` eklenmeli).
   - `.idea/`, `*.iml`, `Backend/.local-vault/`, `*.jsonl`, `transcript*.jsonl` dışlamaları eksiktir (`repomix` çalıştığında `4,17 MB` `.idea/dataSources/*.xml` dosyasını tarama riski yaratır!).

---

## 3. Üç `package.json` Denetimi ve Kullanılmayan NPM Paketleri (`[PRUNE-12]`)

### 3.1 `Backend/package.json` (`10` Paket — `0` Gereksiz Paket, `1` Giriş Dosyası İkiliği)
- `bcrypt`, `cors`, `dotenv`, `express`, `joi`, `jsonwebtoken`, `node-cron`, `nodemailer`, `pg` ve `nodemon` paketlerinin tamamı aktif kullanımdadır (`0` ölü paket).
- **Yapısal Kusur (`[PRUNE-06]`):** `"main": "index.js"`, `"start": "node index.js"`, `"dev": "nodemon index.js"` tanımlıdır; oysa gerçek uygulama ve tüm testler [server.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Backend/server.js) dosyasını yükler ve `server.js` zaten `if (require.main === module) startServer()` bloğuna sahiptir. `Backend/index.js` (`1.182 B`) gereksiz ikinci giriş noktasıdır.

### 3.2 `Frontend/package.json` (`19` Paket — `6` Kullanılmayan Paket + CRA Kalıntıları)

| Paket Adı | Konum | Sürüm | `Frontend/src/**` Import Sayısı | Karar |
| :--- | :---: | :---: | :---: | :--- |
| `@tanstack/react-table` | `dependencies` | `^8.21.3` | **`0`** (`Fleet`, `Movements`, `Parts`, `Team` yerel `<table>` kullanıyor) | **KALDIR (`[PRUNE-12]`)** + `vite.config.js` `vendor-table` chunk'ını sil |
| `motion` | `dependencies` | `^14.14.0` | **`0`** (`Showcase` `gsap` + `three`, `Dashboard` CSS geçişi kullanıyor) | **KALDIR (`[PRUNE-12]`)** + `vite.config.js` `vendor-motion` chunk'ını sil |
| `@testing-library/dom` | `dependencies` | `^10.4.1` | **`0`** (`Frontend` altında `0` test dosyası var; üstelik `dependencies` içinde!) | **KALDIR (`[PRUNE-12]`)** |
| `@testing-library/jest-dom` | `dependencies` | `^6.9.1` | **`0`** | **KALDIR (`[PRUNE-12]`)** |
| `@testing-library/react` | `dependencies` | `^16.3.2` | **`0`** | **KALDIR (`[PRUNE-12]`)** |
| `@testing-library/user-event` | `dependencies` | `^13.5.0` | **`0`** | **KALDIR (`[PRUNE-12]`)** |
| `axios`, `gsap`, `lenis`, `react`, `react-dom`, `react-hot-toast`, `react-router-dom`, `three`, `zustand` | `dependencies` | — | Aktif (`9` paket) | **KORU** |
| `@tailwindcss/vite`, `@vitejs/plugin-react`, `tailwindcss`, `vite` | `devDependencies` | — | Aktif (`4` paket) | **KORU** |

- **CRA Kalıntıları (`[PRUNE-12]`):** `Frontend/package.json` içindeki `"eslintConfig": { "extends": ["react-app", "react-app/jest"] }`, `"browserslist"` bloğu ve [Frontend/.eslintrc.cjs](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/.eslintrc.cjs) (`529 B`, kurulu olmayan `eslint` paketini bekliyor) Create-React-App döneminden kalma ölü yapılandırmalardır.

---

## 4. Yetim Betikler, Ölü Kaynak Dosyalar, Ölü Fonksiyonlar ve Bayat Belgeler

### 4.1 `Backend/` Yetim Dosyaları (`5` Dosya — `[PRUNE-06, PRUNE-07, PRUNE-08]`)
1. [Backend/index.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Backend/index.js) (`1.182 B`) — `Backend/server.js` ile mükerrer sunucu başlatıcı (`[PRUNE-06]`).
2. [Backend/api-testleri.http](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Backend/api-testleri.http) (`1.955 B`) — V1 döneminden kalma, `org_id` ve güncel JWT yapısı içermeyen manuel REST dosyası (`[PRUNE-07]`).
3. [Backend/test.http](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Backend/test.http) (`1.430 B`) — V1 döneminden kalma manuel REST dosyası (`[PRUNE-07]`).
4. [Backend/scripts/qaSeed.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Backend/scripts/qaSeed.js) (`6.869 B`) — Hiçbir `package.json` betiğinden çağrılmayan eski V2 QA tohumlama betiği (`kanonik betik: scripts/seed-demo-env.mjs`) (`[PRUNE-08]`).
5. [Backend/scripts/qaSeedHelpers.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Backend/scripts/qaSeedHelpers.js) (`7.287 B`) — Yalnız `qaSeed.js` tarafından çağrılan yetim yardımcı dosya (`[PRUNE-08]`).

### 4.2 `Frontend/src/**` Ölü ve Zombi Dosyalar (`21` Dosya, Toplam `38.689 B` — `[PRUNE-09, PRUNE-10, PRUNE-11]`)

| # | Dosya Yolu | Boyut (Bayt) | Canlı Import | Durum & Neden Ölü |
| :---: | :--- | :---: | :---: | :--- |
| 1 | [adminService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/adminService.js) | `1.222` | `0` | Eski V2 servis katmanı; V3 `dashboard/data/api.js` doğrudan `services/api.js` kullanıyor (`[PRUNE-09]`). |
| 2 | [bakimService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/bakimService.js) | `816` | `0` | Eski V2 servisi (`0` import — `[PRUNE-09]`). |
| 3 | [belgeService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/belgeService.js) | `1.919` | `0` | Eski V2 servisi; V3 `VaultTab` `dashboard/data/vaultApi.js` kullanıyor (`[PRUNE-09]`). |
| 4 | [bildirimService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/bildirimService.js) | `630` | `0` | Eski V2 servisi (`0` import — `[PRUNE-09]`). |
| 5 | [denetimService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/denetimService.js) | `589` | `0` | Eski V2 servisi (`0` import — `[PRUNE-09]`). |
| 6 | [isEmriService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/isEmriService.js) | `1.126` | `0` | Eski V2 servisi (`0` import — `[PRUNE-09]`). |
| 7 | [katalogService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/katalogService.js) | `941` | `0` | Eski V2 servisi (`0` import — `[PRUNE-09]`). |
| 8 | [parcaService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/parcaService.js) | `1.017` | `0` | Eski V2 servisi (`0` import — `[PRUNE-09]`). |
| 9 | [raporService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/raporService.js) | `3.706` | `0` | Eski V2 servisi (`0` import — `[PRUNE-09]`). |
| 10 | [yakitService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/yakitService.js) | `2.111` | `0` | Eski V2 servisi (`0` import — `[PRUNE-09]`). |
| 11 | [zimmetService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/zimmetService.js) | `1.017` | `0` | Eski V2 servisi (`0` import — `[PRUNE-09]`). |
| 12 | [useAppStore.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/store/useAppStore.js) | `1.325` | `0` | Eski V2 açık/koyu tema ve kenar çubuğu store'u (`0` import — `[PRUNE-10]`). |
| 13 | [useVehicleStore.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/store/useVehicleStore.js) | `8.294` | Zombi (`1` satır) | Yalnız `useAuthStore.js` içinde `clearAll()` çağrısıyla üretim paketine `5,62 KB` ölü chunk olarak sızıyor; içindeki `vehicles` dizisini hiçbir bileşen okumuyor (`[PRUNE-10]`). |
| 14 | [aracService.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/services/aracService.js) | `1.480` | Zombi | Yalnız zombi `useVehicleStore.js` tarafından import ediliyor (`[PRUNE-10]`). |
| 15 | [apiError.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/utils/apiError.js) | `555` | Zombi | Yalnız zombi `useVehicleStore.js` tarafından import ediliyor (`[PRUNE-10]`). |
| 16 | [formatters.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/utils/formatters.js) | `2.295` | Zombi | Yalnız zombi `useVehicleStore.js` tarafından import ediliyor (`[PRUNE-10]`). |
| 17 | [dateUtils.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/utils/dateUtils.js) | `724` | Zombi | Yalnız zombi `formatters.js` tarafından import ediliyor (`[PRUNE-10]`). |
| 18 | [sigv4.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/lib/sigv4.js) | `42` | `0` | `showcase/lib/sigv4.js` dosyasının hiç import edilmeyen tek satırlık re-export kopyası (`[PRUNE-11]`). |
| 19 | [aracDurum.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/utils/aracDurum.js) | `4.019` | `0` | Eski V2 araç durum yardımcısı (`0` import — `[PRUNE-11]`). |
| 20 | [complianceUtils.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/utils/complianceUtils.js) | `2.314` | `0` | Eski V2 uyumluluk yardımcısı (`0` import — `[PRUNE-11]`). |
| 21 | [sayacHatasi.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/utils/sayacHatasi.js) | `2.553` | `0` | Eski V2 sayaç hata yardımcısı (`0` import — `[PRUNE-11]`). |

- **Dosya İçi Ölü Fonksiyonlar (`[PRUNE-11]`):** [Frontend/src/lib/submitLead.js](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/src/lib/submitLead.js#L1-L55) (`1.426 B`) içindeki `readLedger`, `writeLedger` ve `allocRef` fonksiyonları `localStorage` tabanlı eski vitrin simülasyonundan kalmadır ve projede `0` çağrısı vardır (`Terminal.jsx` yalnız `submitShowcaseLead` fonksiyonunu çağırır).

### 4.3 Kırık ve Bayat Dokümantasyon Dosyaları (`[PRUNE-13]`)
1. [.github/copilot-instructions.md](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/.github/copilot-instructions.md) (`369 B`) — Silinmiş 4 eski dosyayı (`.ai/00_START_HERE.md`, `.ai/01_GUARDRAILS.md`, `.ai/02_ARCHITECTURE.md`, `.ai/04_ACTIVE_SPRINT.md`) okumayı emrediyor! `AGENTS.md` yönlendiricisiyle değiştirilmelidir.
2. [README.md](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/README.md) (`1.873 B`) — Projede hiç bulunmayan `Shadcn/UI`, `Recharts`, `React Hook Form`, `Zod` teknolojilerini listeliyor ve V1 mimarisini anlatıyor.
3. [Frontend/README.md](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/Frontend/README.md) (`504 B`) — Vite şablon varsayılan metni.
4. [.agent/rules/10-frontend-luma.md](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/.agent/rules/10-frontend-luma.md) (`2.055 B`) — Silinmiş V2 `AppShell.jsx`, `useAppStore` ve eski Radix Luma bileşenlerine referans taşıyor.
5. [.ai/archive/UI_V2_BLUEPRINT.md](file:///Users/yakupsaymez/IdeaProjects/TRUSS%20Project/.ai/archive/UI_V2_BLUEPRINT.md) (`29.767 B`) — V3 öncesi tamamen iptal edilmiş V2 tasarım planı.

---

## 5. Ortam Değişkenleri Tam Mutabakat Matrisi (`.env.example` <-> `validateEnv.js` <-> Kod)

| Değişken Adı | `Backend/.env.example` | `Frontend/.env.example` | `validateEnv.js` Kontrolü | Kodda Okuyan Dosyalar | Durum & Uyumsuzluk (`[PRUNE-22]`) |
| :--- | :---: | :---: | :---: | :--- | :--- |
| `NODE_ENV` | `VAR` (`production`) | — | `VAR` | `server.js`, `validateEnv.js`, `securityHeaders.js` | **UYUMLU.** |
| `PORT` | `VAR` (`5001`) | — | `VAR` (`1..65535`) | `validateEnv.js`, `server.js` | **UYUMLU.** |
| `TZ` | `VAR` (`Europe/Istanbul`) | — | `YOK` | Node çalışma zamanı (dolaylı) | **ÇELİŞKİLİ (`[PRUNE-22]`):** `notificationScheduler.js` `TZ` değil `CRON_TIMEZONE` okuyor! |
| `CRON_TIMEZONE` | **`EKSİK`** | — | `YOK` | `Backend/services/notificationScheduler.js` | **`Backend/.env.example` İÇİNE EKLENMELİ.** |
| `DATABASE_URL` | `VAR` | — | `VAR` (`postgres://`) | `Backend/db.js`, `validateEnv.js` | **UYUMLU.** |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | **`EKSİK` (5 anahtar)** | — | `VAR` (`DATABASE_URL` yoksa zorunlu) | `Backend/db.js`, `validateEnv.js`, `live-e2e-smoke.mjs` | **`Backend/.env.example` İÇİNDE YORUMLU ALTERNATİF OLARAK BELGELENMELİ.** |
| `JWT_SECRET` | `VAR` | — | `VAR` (`prod >= 32`) | `Backend/utils/jwtSecret.js`, `validateEnv.js` | **UYUMLU.** |
| `JWT_EXPIRES_IN` | **`EKSİK`** | — | `YOK` (varsayılan `7d`) | `userController.js`, `userSettingsService.js` | **`Backend/.env.example` İÇİNE EKLENMELİ (`JWT_EXPIRES_IN=7d`).** |
| `CORS_ORIGIN` | `VAR` | — | `VAR` (`prod` zorunlu, `*` yasak) | `server.js`, `validateEnv.js` | **UYUMLU.** |
| `TRUST_PROXY` | `VAR` (`1`) | — | `VAR` (`true` yasak) | `server.js`, `validateEnv.js` | **UYUMLU.** |
| `DOC_VAULT_DRIVER`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`, `DOC_VAULT_LOCAL_DIR` | `VAR` (7 anahtar) | — | `VAR` (`prod` içinde `local` yasak) | `validateEnv.js`, `docVaultService.js`, `localVaultDriver.js`, `s3Presign.js` | **UYUMLU.** |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_NAME` | `VAR` (3 anahtar) | — | `scripts/bootstrap-admin.mjs` doğrular | `scripts/bootstrap-admin.mjs` | **UYUMLU.** |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `NOTIFY_DRY_RUN` | **`EKSİK` (7 anahtar)** | — | **`EKSİK`** | `Backend/services/emailService.js` | **BELGELENMEMİŞ 7 ANAHTAR:** Üretimde e-posta bildirimlerinin sessizce devre dışı kalmaması için `.env.example` ve `preflight-prod.mjs` içine eklenmeli. |
| `VITE_API_URL` | — | `VAR` | `ai-gate.mjs` kontrol eder | `Frontend/src/services/api.js` | **UYUMLU.** |
| `VITE_SUPPORT_EMAIL`, `VITE_SUPPORT_PHONE`, `VITE_SUPPORT_HOURS`, `VITE_COMPANY_LEGAL_NAME`, `VITE_COMPANY_ADDRESS` | — | `VAR` (5 anahtar) | `YOK` | `Frontend/src/utils/corporateContact.js` | **UYUMLU** (boş bırakıldığında `CorporateContactCard` iç yönetici mesajı sızdırıyor `[BUG-15]`). |
| `EMAIL`, `LICENSE_KEY` | — | **`Frontend/.env.local` içinde var!** | `YOK` | **`0` dosya (hiçbir yerde okunmuyor)** | **`Frontend/.env.local` SİLİNMELİ (`[PRUNE-04]`).** |

---

## 6. Veritabanı ve Backend Fazlalıkları Etki Analizi (`[PRUNE-14]` — `[PRUNE-21]`)

| Kod | Hedef Tablo / İndeks / Uç | Neden Fazlalık / Sorunlu | Silme / Birleştirme Etki Analizi |
| :--- | :--- | :--- | :--- |
| **`PRUNE-14`** | `server.js:113` `/api/parca-takip` (5 ikiz uç) + `raporRoutes.js:35-36` (`/aylik-ozet`, `/arac-giderleri`) + `bildirimRoutes.js:14,16` (`PUT` ikizleri) | Kanonik `/api/parcalar`, `/aylik-trend`, `/arac-maliyet` ve `PATCH /bildirimler/*` ile birebir aynı işleyicileri bağlayan 9 mükerrer HTTP kaydı. | Frontend ve Backend testlerinde `0` çağrısı olduğu doğrulandı; kaldırılması API yüzeyini `98 -> 89` temiz kanonik uca indirir (`Düşük risk`). |
| **`PRUNE-17`** | `idx_atamalar_aktif_arac`, `idx_atamalar_sofor_aktif`, `idx_araclar_org_id` | İlk ikisi `uq_arac_tek_aktif_zimmet` ve `uq_sofor_tek_aktif_zimmet` kısmi tekil indeksleriyle birebir aynı B-Tree ağacını tutar; üçüncüsü `idx_araclar_org_aktif (org_id, arsivlendi_mi)` bileşik indeksinin sol önekidir. | Her `INSERT/UPDATE` işleminde gereksiz çift indeks yazma maliyeti yaratır; `DROP INDEX IF EXISTS` ile güvenle silinir (`Sıfır işlevsel risk`). |
| **`PRUNE-18`** | `araclar.kullanici_id` | V1 tek-kullanıcılı şemadan kalmadır; gerçek zimmet sahipliği `arac_sofor_atamalari` tablosunda tutulmaktadır ve iki alan senkronize değildir. | Backend sorguları `arac_sofor_atamalari` üzerinden çalıştığı doğrulandıktan sonra migrasyonla kaldırılmalı (`Orta risk — önce `aracHandlers.js` referans kontrolü`). |
| **`PRUNE-19`** | `ref_markalar.kategori_id` | Bir marka birden fazla kategoride (`Çekici`, `Kamyon`, `Minibüs`) yer aldığı için kanonik ilişki `ref_kategori_marka` çoka-çok tablosudur; tekil `kategori_id` yanıltıcıdır. | `katalogController.js` zaten `ref_kategori_marka` üzerinden sorgu yapıyor; `seedKatalog.js` sadeleştirilip sütun düşürülebilir (`Düşük risk`). |
| **`PRUNE-20`** | `ref_arac_varyantlari.uretim_yili_baslangic`, `uretim_yili_bitis`, `araclar.triger_degisim_km`, `ref_markalar.logo_url` | Üretim yılı aralıkları `ref_modeller` üzerinde tutuluyor (`varyant` üzerindeki 2 sütunu `0` servis okuyor); `triger_degisim_km` `parca_takip` tablosuyla mükerrer; `logo_url` tamamen `NULL`. | `triger_degisim_km` kaldırılmadan önce `aracMutationHandlers.js` ve Joi şemasından düşülür (`Düşük risk`). |
| **`PRUNE-21`** | `bakimlar.belge_url` ve `yakitlar.belge_url` | `belge_kasasi` (`varlik_tipi = 'bakim' | 'yakit'`) imzalı nesne mimarisi devreye girdikten sonra kalmış serbest metin URL alanlarıdır; V3 UI hiç okumaz. | Mevcut `belgeErisimAl` legacy testi kontrol edilerek kademeli kullanımdan kaldırılmalı (`Orta risk`). |
