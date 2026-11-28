# TRUSS — Mimari Harita (`ARCHITECTURE_MAP.md`)

## 1. Frontend Rotaları & Modülleri (`Frontend/src/`)
| Rota | Modül | Koruma | Açıklama |
|:---|:---|:---:|:---|
|`/`|`showcase/Showcase.jsx`|Açık|Mühürlü WebGL vitrin (`29/29 HOMEPAGE_SEAL`), canlı `POST /api/geri-bildirim/vitrin`|
|`/login`|`showcase/Login.jsx`|Açık|3D-siz sodyum-çelik oturum açma (`useAuthStore`, `?reason=expired\|disabled`)|
|`/register`, `/forgot-password`|`pages/{Register,ForgotPassword}Page.jsx`|Açık|Saf V3 kurucu `SYSTEM_ADMIN` organizasyon kaydı (`unvan` zorunlu) ve parola yenileme|
|`/kvkk` (`/yasal`)|`pages/LegalPage.jsx`|Açık|6698 KVKK aydınlatma, gizlilik/SLA sekmeleri (`LegalDocsModal`, `CorporateContactCard`)|
|`/app/*` (`00..09`)|`dashboard/Dashboard.jsx`|`ProtectedRoute` + `GET/PATCH /users/me`|WebGL `CommandStage` + `00..09` canlı PG16 (`data/{liveAdapter,liveOpsAdapter,liveScopeFetchers,useLiveCommandData,useCommandMutations,vaultClient}.js`, `lib/parseMeter.js`) + `.fig loadError` + `⌘K` + `VehicleDossier`|
|`*`|`pages/NotFoundPage.jsx`|Açık|Saf V3 cam-çelik `404` yönlendirici (`ErrorBoundary` korumalı)|
- **Paylaşılan Çekirdek (`Frontend/src/`):** `components/{Mark,ErrorBoundary,LegalDocsModal,CorporateContactCard}.jsx`, `store/{useAuthStore,useVehicleStore}.js`, `services/{api,authService}.js`, `utils/{dataEvents,supportConfig}.js`.

## 2. Backend (`Backend/`)
- **Giriş/DB:** `server.js` (`/api/health`, `/api/auth` alias, `X-Total-Count`), `db.js` (`OID 1082, 1700, 20`), `database.sql` (saf DDL, `21` tablo), `scripts/{baseSchemaSql,handoverSchemaSql,v25FortressSchemaSql,v251SupportChatSchemaSql,v013Evre1SchemaSql,v013Evre1ConstraintsSql,migrate,migrations,seedKatalog}.js` (`000..013`).
- **Routes:** `{user,admin,arac,yakit,bakim,parca,rapor,katalog,bildirim,denetim,isEmri,belge,zimmet,geriBildirim}Routes.js`, `arac/{aracHelpers,aracHandlers,aracMutationHandlers,aracArchiveHandlers}.js`.
- **Controllers:** `{user,userSettings,admin,aracSayac,yakit,yakitAnomaly,yakitImport,bakim,parca,rapor,tco,katalog,bildirim,denetim,isEmri,belge,zimmet,geriBildirim}Controller.js`, `admin/{adminHelpers,adminUserController,adminUserStatusController,adminOrgAssignmentController}.js`.
- **Middlewares/Utils:** `middlewares/{authMiddleware,rbacMiddleware,securityHeaders,rateLimiter,requestIdMiddleware,errorHandler}.js` (`mapPgErrorToAppError`), `utils/{validateEnv,gracefulShutdown,odometerGuard,dateUtils,csvFuelParser,csvSerializer,jwtSecret,AppError,withTransaction,s3Presigner,localVaultDriver,docVaultSchema}.js`.
- **Services/Tests:** `services/{meterSync,parcaSablon,userSettings,adminUserStatus,yakitWrite,bakimWrite,parcaQuery,parcaWrite,workOrderWrite,workOrderQuery,handoverWrite,handoverQuery,raporQuery,docVault,geriBildirim,notification,predictive,tco,fuelAnomaly,fuelImport,audit,email,sms}*.js`; `tests/*.test.js` (`evre1a-models.test.js` dahil).

## 3. PostgreSQL (`21` Tablo) & Kritik İndeksler
- **Ana & Hareket (`8`):** `organizations`, `users` (`token_version`, `aktif_mi`), `araclar` (`org_id NOT NULL`, `arsivlendi_mi`, `chk_araclar_koordinat_butunlugu`), `arac_sofor_atamalari` (`uq_arac_tek_aktif_zimmet`, `uq_sofor_tek_aktif_zimmet`, `chk_atamalar_tarih_sirasi`), `yakitlar` (`km NUMERIC(12,1)`), `bakimlar` (`km NUMERIC(12,1)`), `parca_takip` (`NUMERIC(12,1)`), `sayac_okumalari` (`NUMERIC(12,1)` birleşik KM/SMH sayaç defteri).
- **Katalog (`5`) & Yönetişim (`8`):** `ref_{kategoriler,markalar,kategori_marka,modeller,arac_varyantlari}`, `bildirim_olaylari`, `yakit_anomalileri`, `denetim_kayitlari`, `schema_migrations`, `is_emirleri` (`4` kanonik durum, `uq_is_emirleri_bakim`), `belge_kasasi`, `zimmet_muayeneleri`, `geri_bildirimler`.

## 4. Çift Tasarım Mührü, Kapılar & CI (`.ai/`, `scripts/`, `docs/`)
- **Çift Mühür & Denetim (`EVRE 1A SEALED`):** `.ai/homepage-seal.json` (`29/29`) + `.ai/command-theme-seal.json` (`18/18`); `scripts/{seed-demo-env,bootstrap-admin,seal-homepage,seal-command-theme,generate-brand-icons,ai-gate,preflight-prod,live-e2e-smoke,live-e2e-s2-checks,live-e2e-s3-checks,live-e2e-evre1a-checks,context-audit}.mjs`, `docs/audit/00..07_*.md`.
