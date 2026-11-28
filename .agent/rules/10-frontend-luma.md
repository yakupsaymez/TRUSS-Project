---
trigger: glob
globs: "**/Frontend/**"
description: TRUSS Frontend ADR-44 V3 Sodyum-Çelik Tek Tema, <=300L tavan, showcase SHA-256 mührü ve 422 kuralları
---

# TRUSS — Frontend V3 Sodyum-Çelik Kuralları (`10-frontend-luma`)

- **Kanonik Kaynaklar:** `AGENTS.md`, `.ai/PROGRESS.md`, `.ai/ENGINEERING_GUARDRAILS.md`, `.ai/DECISIONS.md`.

## 1. Dikey Dilim, `<= 300`L Tavan & Sıfır Tahmin (`ADR-24`, `ADR-44`)
- **Birleşik Tavan:** Tüm kaynak dosyalarda sert üst sınır **`<= 300`L** ve `.ai/gate-baseline.json` `"files": {}` (`0` ratchet).
- **Yaprak Görünüm İzolasyonu:** Yaprak görünüm bileşenlerinde doğrudan HTTP/service importu **YASAKTIR**; mutasyonlar `dashboard/data/*` katmanından geçer.
- **Merkezi Eventler (`ADR-20`):** Kapsam bazlı yenilemede yalnız `utils/dataEvents.js` (`DATA_SCOPES` + `truss:data-changed`) ve `SCOPE_FETCHERS` kullanılır.

## 2. V3 Sodyum-Çelik Tek Tema & Çift Mühür (`ADR-07`, `ADR-44`, `ADR-46`)
- **Tek Tema (Açık Mod YOKTUR):** Zemin `#0b0b0a`, Blok `#111110`, `.fig` cam `rgba(12,12,11,0.8)` + `blur(14px)`, Metin `#e9e4d8`, Vurgu `#ff5b14`.
- **Renk & Font Kilidi:** Ham `#hex`/`rgb()` yalnız `tokens.css`, `src/index.css`, `src/dashboard/**` ve `src/showcase/**` içinde izinlidir; dış sayfalarda `var(--...)` zorunludur. Fontlar: `Big Shoulders Display`, `Instrument Sans`, `JetBrains Mono` (`tabular-nums`), `Instrument Serif`.
- **Çift Mühür:** `recharts` kesin yasak; `src/showcase/**` `.ai/homepage-seal.json` (`29/29`), komuta CSS/marka dosyaları `.ai/command-theme-seal.json` (`18/18`) `SHA-256` mührüne tabidir.

## 3. `422` Sayaç, RBAC & SVG Zırhı (`ADR-03`, `ADR-08`, `ADR-47`, `ADR-48`)
- **`422 SAYAC_KRONOLOJI_IHLALI`:** Satır içi alan geri bildirimi gösterilir; `SMH` `0.1` ondalık (`parseMeterValue`), `KM` tam sayı kuralı uygulanır.
- **RBAC & Sıfır-`NaN`:** Rol/yetki kontrolleri `dashboard/data/rbac.js` üzerinden Backend ile birebir hizalanır; tüm SVG koordinatları `Number.isFinite` zırhlıdır.
