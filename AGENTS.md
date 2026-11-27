# TRUSS — Universal AI Operating System (`AGENTS.md`)

## 1. Kimlik & Teknoloji Yığını
- **Ürün:** **TRUSS** — B2B Kurumsal Filo & Varlık Yönetimi SaaS (eski `ABTS` adı YASAKTIR).
- **Backend (`Backend/`):** Node.js, Express, PostgreSQL (`pg` pool + parametreli SQL), Joi, JWT, `bcrypt`, `nodemailer`, `node-cron`.
- **Frontend (`Frontend/`):** React 19, Vite 7, Tailwind CSS v4 (V3 Sodyum-Çelik Tek Tema `ADR-44`), Zustand, TanStack Table v8, Motion, `three`/`gsap`/`lenis` (`showcase` izole).
- **Mimari Standard (`FORGE` & `ADR-24` / `ADR-44`):**
  - **BE:** Fonksiyonel Çekirdek (`req/res`-bağımsız `fn(client, actor, input)` + `AppError`) + İnce Controller Kabuğu (`<= 300`L sert tavan).
  - **FE:** Yaprakta API importu yasak, birleşik `<= 300`L sert tavan (`0` ratchet) + V3 Sodyum-Çelik Tek Tema (`var(--...)` zorunlu) + `SHA-256` vitrin mührü.

## 2. Kontrat-Bazlı Boot & Tekil Gate
`Orchestrator` delege öncesi `0` dosya okur; tam `.ai/*` boot (`AGENTS.md` -> `.ai/PROGRESS.md` -> `.ai/SWARM_PLAYBOOK.md` -> `.ai/ENGINEERING_GUARDRAILS.md` -> `.ai/DECISIONS.md`) yalnız sıfırdan plan kuran `keystone` içindir (`FROZEN CONTRACT` uzmanları `.ai/*` tekrar okumaz). Uygulamada yalnız `npm run gate:fast` + ilgili tekil `node --test <dosya>` koşulur; tam `npm run gate` yalnız `sentinel` (`1x`) + `.githooks/pre-commit` (`1x`) içindedir (`/forge-seal` manuel `gate` koşmaz).

## 3. FORGE Topolojisi (5 Uzman — Rol Tablosu: `.agent/rules/00-truss-core.md`)
- `keystone` (Baş Mimar, `READ-ONLY`), `core-smith` (BE/Veri/Mühür), `shell-crafter` (FE/UI Kabuk), `sentinel` (Düşman QA, `READ-ONLY`), `radar` (Sistemik Röntgen, `READ-ONLY`).

## 4. `.ai/` Kanonik Haritası (6 Dosya)
| Dosya | Maks Satır | Amaç |
| :--- | :---: | :--- |
| `.ai/PROGRESS.md` | 120 | Canlı sprint, `Faz C / V2.3` yol haritası, riskler ve durum |
| `.ai/SWARM_PLAYBOOK.md` | 150 | `FORGE` işletim kılavuzu, Frozen Contract, ardışık/paralel akış, Caveman |
| `.ai/ENGINEERING_GUARDRAILS.md` | 140 | `ADR-44` V3 Sodyum-Çelik Tek Tema, RBAC, `422 SAYAC_KRONOLOJI_IHLALI`, `<= 300`L sınırları |
| `.ai/ARCHITECTURE_MAP.md` | 160 | Gerçek FE rotaları/modülleri, BE uçları, PostgreSQL şeması & indeksler |
| `.ai/DECISIONS.md` | 180 | Kalıcı mimari kararlar (`ADR-*` / `P0-to-Rule` hafızası) |
| `.ai/HANDOFF_TEMPLATE.md` | 60 | `FORGE` 5 uzman boot komutları ve Frozen Contract devir şablonu |
| `.ai/archive/` | — | Arşivlenmiş eski planlar (`.aiignore` ile hariç tutulur) |

## 5. Tek Komutluk Bağlam Paketi
```bash
npm run context:pack
```
