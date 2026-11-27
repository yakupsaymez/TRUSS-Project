# TRUSS — Canlı İlerleme & Durum (`PROGRESS.md`)

## 1. Aktif Durum (`main` — `V3-S1 (ADR-46): SAFARI SEKME LOGOSU, V2/SHADCN İMHASI & COMMAND_THEME_SEAL ÇİFT MÜHÜR`)
- **`V2.1..V2.5.1` (`ADR-01..43`) — TAMAMLANDI:** `000..012` PG16 `20` tablo şeması, `*WriteService` çekirdeği, `belge_kasasi` SigV4, `zimmet_muayeneleri`, `is_emirleri`, `geri_bildirimler` sohbet/gelen kutusu ve `preflight:prod`.
- **`V3-M1..R1.2` (`ADR-44..45`) — TAMAMLANDI:** V3 Sodyum-Çelik Tek Tema, `29/29 HOMEPAGE_SEAL` vitrin + `/login` taşıması, `/app/*` birleşik WebGL `CommandStage` (`0` Lenis, `stage.dispose()`), `.fig`/`.ck` cam-çelik blok ve tipografi 1:1 eşitliği.
- **`V3-S1` (`ADR-46`) — TAMAMLANDI:** Safari `Favicon Cache` ve `alternate icon` sorununa karşı `/truss-mark-32.png` -> `/truss-mark-16.png` -> `/truss-mark.svg` -> `/truss-mark-180.png` -> şeffaf `#000000` siluetli `/truss-mask.svg` (`#ff5b14`) + ikili `/favicon.ico` üretildi; tüm eski `pages/v2`, `components/v2`, `components/ui`, `theme-provider` ve `@radix-ui/*`/Shadcn paketleri imha edilip `ai-gate` geri-dönüş kilidine alındı; `ErrorBoundary`, `404`, `KVKK 6698` (`/kvkk`) V3 cam-çelik kabuğa geçirildi ve `COMMAND_THEME_SEAL` (`18/18` saf görsel çekirdek) + `HOMEPAGE_SEAL` (`29/29`) çift mührü kuruldu.

## 2. Yol Haritası & Ratchet
- **`V3-S1` [TAMAM] -> `Faz S2` (Canlı Auth & PG16 Komuta Veri Kancaları) -> `Faz S3`:** Gate 1 **`0` ratchet** (`"files": {}`, `<= 300`L sert sınır, `HOMEPAGE_SEAL` `29/29` + `COMMAND_THEME_SEAL` `18/18` aktif; `Dashboard/TopBar/Shell/views` Faz S2 için mühür dışı).
