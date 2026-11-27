---
trigger: glob
globs: "**/Frontend/**"
description: TRUSS Frontend ADR-44 V3 Sodyum-Çelik Tek Tema, <=300L tavan, showcase SHA-256 mührü ve 422 kuralları
---

# TRUSS — Frontend V3 Sodyum-Çelik Kuralları (`10-frontend-luma`)

- **Kanonik Kaynaklar:** `AGENTS.md`, `.ai/PROGRESS.md`, `.ai/ENGINEERING_GUARDRAILS.md`, `.ai/DECISIONS.md`.

## 1. Dikey Dilim, `<= 300`L Tavan & Sıfır Tahmin (`ADR-24`, `ADR-44`)
- **Birleşik Tavan:** Tüm kaynak dosyalarda sert üst sınır **`<= 300`L** ve `.ai/gate-baseline.json` `"files": {}` (`0` ratchet).
- **Yaprak Görünüm İzolasyonu:** `*View` / `*Panel` / `*Row` / `*Table` yaprak bileşenlerde API/service importu **YASAKTIR** (yalnız props + callback).
- **Merkezi Eventler (`ADR-20`):** Çapraz bileşen yenilemede yalnız `utils/dataEvents.js` (`DATA_SCOPES` + `truss:data-changed`) kullanılır.

## 2. V3 Sodyum-Çelik Tek Tema & Paket Kilidi (`ADR-07`, `ADR-44`)
- **Tek Tema (Açık Mod YOKTUR):** Zemin `#0b0b0a`, Blok `#111110` (`0px` köşe, gölgesiz, `1px rgba(233,228,216,0.12)` hairline, iç içe kutu yok), Metin `#e9e4d8`, Vurgu `#ff5b14` (`<= %10-15`).
- **Renk & Font Kilidi:** Ham `#hex`/`rgb()` yalnız `Frontend/src/**/tokens.css`, kök `Frontend/src/index.css` ve `Frontend/src/showcase/**` içinde izinlidir; komutada `var(--...)` zorunludur. Mor/indigo/camgöbeği AI paletleri yasaktır. Fontlar: `Big Shoulders Display`, `Instrument Sans`, `JetBrains Mono` (`tabular-nums`), `Instrument Serif`.
- **Yasaklar & Vitrin Mührü:** `recharts` kesin yasak; `three`/`gsap`/`lenis` yalnız `Frontend/src/showcase/**` içinde izinlidir ve `.ai/homepage-seal.json` `SHA-256` mührüne (`HOMEPAGE_SEAL_BROKEN`) tabidir.

## 3. `422` Sayaç, RBAC & Form (`ADR-03`, `ADR-08`, `ADR-09`, `ADR-12`, `ADR-15`)
- **`422 SAYAC_KRONOLOJI_IHLALI`:** Global toast **gösterilmez**; alan altında `<SayacFieldError />` gösterilir.
- **RBAC & Hidrasyon:** `<ChannelGuard />` + `channelAccess.js`, `updateParca` `arac_id` sabit, `RequestIdRef` kademeli dropdown, `autoResetPageIndex: false`.
