# TRUSS — Mimari Harita (`ARCHITECTURE_MAP.md`)

## 1. Frontend Rotaları & Modülleri (`Frontend/src/`)
| Rota | Modül | Koruma | Açıklama |
|:---|:---|:---:|:---|
|`/`|`showcase/Showcase.jsx`|Açık|Mühürlü WebGL vitrin (`29/29 HOMEPAGE_SEAL`), canlı `POST /api/geri-bildirim/vitrin`|
|`/login`|`showcase/Login.jsx`|Açık|3D-siz sodyum-çelik oturum açma (`useAuthStore`, `?reason=expired\|disabled`)|
|`/register`, `/forgot-password`|`pages/{Register,ForgotPassword}Page.jsx`|Açık|Saf V3 cam-çelik organizasyon kaydı ve yönetici parola yenileme prosedürü|
|`/kvkk` (`/yasal`)|`pages/LegalPage.jsx`|Açık|6698 KVKK aydınlatma, gizlilik/SLA sekmeleri (`LegalDocsModal`, `CorporateContactCard`)|
|`/app/*` (`00..09`)|`dashboard/Dashboard.jsx`|`ProtectedRoute` + `GET/PATCH /users/me`|WebGL `CommandStage` + `00..09` tam canlı PG16 (`data/{liveAdapter,liveOpsAdapter,useLiveCommandData,useCommandMutations,vaultClient}.js`, `0` statik mock) + `⌘K` + `VehicleDossier` (`VaultTab` SigV4)|
|`*`|`pages/NotFoundPage.jsx`|Açık|Saf V3 cam-çelik `404` yönlendirici (`ErrorBoundary` korumalı)|
- **Paylaşılan Çekirdek (`Frontend/src/`):** `components/{Mark,ErrorBoundary,LegalDocsModal,CorporateContactCard}.jsx`, `store/{useAuthStore,useVehicleStore,useAppStore}.js`, `services/{api,auth,arac,yakit,bakim,parca,isEmri,belge,zimmet,rapor,katalog,admin,bildirim,denetim}Service.js`, `utils/{apiError,aracDurum,complianceUtils,dataEvents,dateUtils,formatters,sayacHatasi,supportConfig}.js`.

## 2. Backend (`Backend/`)
- **Giriş/DB:** `index.js`, `server.js` (`/api/health`), `db.js` (`OID 1082`), `database.sql`, `scripts/{baseSchemaSql,handoverSchemaSql,v25FortressSchemaSql,v251SupportChatSchemaSql,migrate,migrations,qaSeed}.js` (`000..012`, `pg_advisory_lock`).
- **Routes:** `{user,admin,arac,yakit,bakim,parca,rapor,katalog,bildirim,denetim,isEmri,belge,zimmet,geriBildirim}Routes.js`, `arac/{aracHelpers,aracHandlers,aracMutationHandlers,aracArchiveHandlers}.js`.
- **Controllers:** `{user,userSettings,admin,yakit,yakitAnomaly,yakitImport,bakim,parca,rapor,tco,katalog,bildirim,denetim,isEmri,belge,zimmet,geriBildirim}Controller.js`, `admin/{adminHelpers,adminUserController,adminUserStatusController,adminOrgAssignmentController}.js`.
- **Middlewares/Utils:** `middlewares/{authMiddleware,rbacMiddleware,securityHeaders,rateLimiter,requestIdMiddleware,errorHandler}.js`, `utils/{validateEnv,gracefulShutdown,odometerGuard,dateUtils,csvFuelParser,csvSerializer,jwtSecret,AppError,withTransaction,s3Presigner,localVaultDriver,docVaultSchema}.js`.
- **Services/Tests:** `services/{userSettings,adminUserStatus,yakitWrite,bakimWrite,parcaQuery,parcaWrite,workOrderWrite,workOrderQuery,handoverWrite,handoverQuery,raporQuery,docVault,geriBildirim,notification,predictive,tco,fuelAnomaly,fuelImport,audit,email,sms}*.js`; `tests/*.test.js`.

## 3. PostgreSQL (`20` Tablo) & Kritik İndeksler
- **Ana & Hareket:** `organizations`, `users` (`token_version`, `aktif_mi`), `araclar` (`org_id`, `arsivlendi_mi`), `arac_sofor_atamalari` (`uq_arac_tek_aktif_zimmet`, `uq_sofor_tek_aktif_zimmet`), `yakitlar`, `bakimlar`, `parca_takip` (`uq_parca_takip_arac_parca`).
- **Katalog (`5`) & Yönetişim (`8`):** `ref_{kategoriler,markalar,kategori_marka,modeller,arac_varyantlari}`, `bildirim_olaylari`, `yakit_anomalileri`, `denetim_kayitlari`, `schema_migrations`, `is_emirleri` (`uq_is_emirleri_bakim`), `belge_kasasi`, `zimmet_muayeneleri`, `geri_bildirimler`.

## 4. Çift Tasarım Mührü, Kapılar & CI (`.ai/`, `scripts/`, `docs/`)
- **Çift Mühür & Tohumlama (`ADR-46..48` — `TRUSS V3.0 SEALED`):** `.ai/homepage-seal.json` (`29/29`) + `.ai/command-theme-seal.json` (`18/18`); `scripts/{seed-demo-env,bootstrap-admin,seal-homepage,seal-command-theme,generate-brand-icons,ai-gate,preflight-prod,live-e2e-smoke,live-e2e-s2-checks,live-e2e-s3-checks,context-audit}.mjs`, `docs/TEST_ENV_ACCOUNTS.md`.
