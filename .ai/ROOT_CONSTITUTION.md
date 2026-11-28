# TRUSS — Kök Anayasa (`v3.0.9-root-sealed`)

1. **Şema (`KARAR-5`):** `21` tablo (`000..013`); `database.sql` `0 INSERT`, `seedKatalog` `0 TRUNCATE`, `__seal_ddl === __seal_mig` (`014`: `KARAR-4`).
2. **Kiracı Duvarı:** Her rol `actor.org_id` kilitli; SQL `1=1` yasak; kiracı tabloları `org_id NOT NULL`.
3. **FOR UPDATE:** `organizations -> users -> araclar(ASC) -> arac_sofor_atamalari -> is_emirleri -> zimmet_muayeneleri -> bakimlar -> yakitlar -> parca_takip -> belge_kasasi`.
4. **RESTRICT & KVKK:** Yasal/finansal FK `RESTRICT` (`0 CASCADE`); sicilli araç `409 VEHICLE_HAS_HISTORY`, son admin `409 LAST_SYSTEM_ADMIN`, PII anonim + `token_version++`.
5. **Sayaç, TRT & Finans:** `NUMERIC(12,1)` + `sayac_okumalari` + `odometerGuard` (`422`); `CURRENT_DATE` yasak (`Europe/Istanbul`); `!hasFinanceAccess` maskeler, `0` ezmez.
6. **UI & SVG:** Sahte `201`, `useVehicleStore`/`useAppStore` yasak; `parseMeterValue`, `Number.isFinite`, `0.08°`, `loadError`, `X-Total-Count`, `OPEN_WORK_ORDER_EXISTS`.
7. **Kapı:** `HOMEPAGE_SEAL 29/29` + `COMMAND_THEME_SEAL 18/18`, `<=300L` (`0` ratchet), `op<=228KB`, `.ai/*<=7800tok`, `60/60` `bug-ledger.json` (`npm run seal:invariants`).
