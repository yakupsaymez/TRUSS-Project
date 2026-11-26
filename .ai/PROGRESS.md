# TRUSS — Canlı İlerleme & Durum (`PROGRESS.md`)

## 1. Aktif Durum (`main` — `FORGE-E5 / V2.5.1 VITRIN + CANLI DESTEK`)
- **`V2.1..V2.5-SEAL` (`ADR-01..42`) — TAMAMLANDI:** `radix-luma`, `a.org_id`+`SYSTEM_ADMIN`, `*WriteService`+`schema_migrations`+`token_version`+`is_emirleri`, prod zırhı+PG16 CI, `belge_kasasi`, `zimmet_muayeneleri`, `parca` çekirdeği, `is_emirleri` finans maskeleme, `preflight:prod`, `LandingV2` & `SupportFeedbackSheet`.
- **`FORGE-E5 / V2.5.1` (`ADR-43`) — UYGULANIYOR (ADIM 2a BE TAMAM):** `012_v251_support_chat_and_leads` (`mesajlar` JSONB + `ziyaretci_*`), `POST /vitrin` (honeypot/2500ms/`5/30dk`), `POST /:id/mesaj` (`FOR UPDATE`, `<=30`), `acik_sayisi` & `VITRIN` izolasyonu, `preflight:prod` `000..012`.

## 2. Yol Haritası & Ratchet
- **`FORGE-C0..E4` [TAMAM]; `FORGE-E5` [ADIM 2a BE TAMAM -> ADIM 2b FE]:** Gate 1 **`0` ratchet** (`"files": {}`, `0` BE/FE/uyarı), PG 16 CI aktif.
