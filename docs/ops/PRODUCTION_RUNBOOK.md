# TRUSS — V3.1-OPS Üretim İşletim Kılavuzu (`PRODUCTION_RUNBOOK.md`)

## 1. Üretim Konteyner Topolojisi (`OPS-P2`)
- **İmaj (`Dockerfile`):** 3 aşamalı `node:22-alpine` (`frontend-build` -> `backend-deps` -> `runtime`), `UID 1000` (`USER node` non-root), `/sbin/tini` (`PID 1` `SIGTERM -> gracefulShutdown.js`).
- **Kanonik Dizinler (`U1`):** `/app/Backend/server.js`, `/app/Backend/{controllers,services,routes,middlewares,utils,scripts}`, `/app/Backend/database.sql`, `/app/Frontend/dist` (`Backend/src/` yoktur).
- **Ağ İzolasyonu (`docker-compose.prod.yml`):**
  - `truss_internal`: `postgres` (`postgres:16-alpine`, `5432` dış dünyaya **asla** açılmaz), `truss-migrate`, `truss-app`, `pg-backup`.
  - `truss_edge`: `nginx` (`nginx:1.27-alpine`) -> `truss-app:3000`.

---

## 2. `DAY-2 OPS #1..3` Değişmez İşletim Kuralları
| Kural | Zorunlu Üretim Ayarı | Yasak / Hata Kipi |
| :--- | :--- | :--- |
| **`DAY-2 OPS #1`** | `PgBouncer` devreye alınırsa **`pool_mode=session`** zorunludur. | `pool_mode=transaction` **YASAKTIR** (`pg_advisory_lock` cron liderliği ve oturum durumunu bozar). |
| **`DAY-2 OPS #2`** | `TRUST_PROXY=1` + Nginx `limit_req_zone` (`429` hız sınırı: `/api/auth/` `10r/m`, `/api/iletisim` `5r/m`, `/api/` `120r/m`). | `TRUST_PROXY=true` üretimde reddedilir; XFF sahteciliğine karşı yalnız tek-sıçrama vekil kabul edilir. |
| **`DAY-2 OPS #3`** | `CLUSTER_MODE=multi` (`REPLICA_COUNT>1`) ise **`VAULT_DRIVER=s3`** zorunludur; DB ve `pg-backup` birebir **`postgres:16-alpine`** koşar. | `VAULT_DRIVER=local` çoklu kopyada `SHARED_VAULT_REQUIRED_FOR_MULTI_INSTANCE` fırlatır; PG17/PG15 istemci uyumsuzluğu reddedilir. |

---

## 3. İlk Kurulum, `GHCR` İmaj Mührü ve Otomatik Geri Alma (`staging -> production`)

### 3.1 Sunucu Ortam Hazırlığı
1. Repo dışına üretim sırlarını yerleştirin (`Backend/.env.production.example` şablonundan):
   ```bash
   install -m 600 Backend/.env.production.example /etc/truss/prod.env
   # /etc/truss/prod.env içindeki tüm REPLACE_* yer tutucularını gerçek sırlarla doldurun
   ```
2. Ön-uçuş doğrulaması (`15/15 PASS` olmadan trafiği açmayın):
   ```bash
   npm run preflight:prod -- --env-file /etc/truss/prod.env
   ```

### 3.2 `GHCR` Yayınlama (`release.yml`) ve Dağıtım (`deploy.yml`)
1. `v*` etiketi itildiğinde `.github/workflows/release.yml`:
   - `verify-release-gates` işinde güvenlik (`sec:secrets`, `sec:audit`), çift tasarım mührü, şema paritesi ve `test:core` kapılarını doğrular.
   - `publish-ghcr-image` işinde imajı derler, `UID 1000` ve canlı `/api/health === 200` duman testini geçmeden `ghcr.io` kaydına **itmez**; geçince `:vX.Y.Z` ve `:sha-XXXXXXX` etiketleriyle mühürler.
2. `.github/workflows/deploy.yml` (`workflow_dispatch`, `cancel-in-progress: false`):
   - Önce `staging` ortamına dağıtır; `target_env=staging-then-production` seçildiyse GitHub `production` **Required Reviewers** onay kapısından geçerek üretime çıkar.

### 3.3 Sağlık Kontrollü Dağıtım ve Otomatik Geri Alma (`deploy-with-rollback.sh`)
```bash
HEALTH_PORT=80 bash ops/deploy/deploy-with-rollback.sh v3.1.2
```
- **Akış:** Mevcut sağlıklı etiketi (`.last_good_image_tag`, yoksa `v3.1.1`) kaydeder -> yeni imajı çeker -> `truss-migrate` (`migrate.js` + `seedKatalog.js` `ON CONFLICT DO UPDATE`, `0 TRUNCATE`) koşturur -> `truss-app` günceller -> `/api/health === 200` bekler.
- **Otomatik Geri Alma (`DİKİŞ-1`):** `000..014` şema kilidi sayesinde tüm `v3.1+` imajlar arasında `0` DDL farkı vardır. Migrasyon veya `/api/health` başarısız olursa betik `/tmp/truss-deploy-blackbox` altına tanılama loglarını yazar, `truss-app` servisini önceki mühürlü imaja geri alır, `/api/health === 200` doğrular ve CI'ı uyarmak için `ROLLED_BACK_TO=<tag>` (`exit 1`) döner.

---

## 4. Günlük `pg_dump` Yedekleme ve Felaket Kurtarma (`pg-backup.sh`)
- **Anlık Doğrulanmış Yedek:**
  ```bash
  docker compose -f docker-compose.prod.yml exec -T pg-backup /bin/sh /ops/backup/pg-backup.sh --once
  ```
  Her yedek `--format=custom --no-owner --no-acl` ile alınır, `pg_restore --list` ile doğrulanır, `.sha256` özeti üretilir, `BACKUP_KEEP_DAYS=14` üstü temizlenir ve `BACKUP_S3_URI` tanımlıysa S3 kasasına aktarılır.
- **İzole Geri Yükleme Testi / Kurtarma:**
  ```bash
  sha256sum -c /backups/truss_truss_prod_<TS>.dump.sha256
  pg_restore --clean --if-exists --no-owner --no-acl -U "$POSTGRES_USER" -d "$POSTGRES_DB" /backups/truss_truss_prod_<TS>.dump
  ```

---

## 5. Faz 3 — Canlıya Çıkış Dış Kalkan Kontrol Listesi (`DIŞ-KALKAN-1..4`)
- [ ] **`DIŞ-KALKAN-1` (Sürekli PITR & S3 Sürümleme):** PostgreSQL `wal_level=replica` + `max_wal_senders=5` aktiftir; WAL arşivleyici (`pgBackRest`/`WAL-G`) ve S3/R2 belge kasası **Bucket Versioning + Object Lock** kuralları bulut hesabında açılmalıdır.
- [ ] **`DIŞ-KALKAN-2` (KVKK Madde 9 Veri Yerleşimi):** PostgreSQL sunucusu ve S3 kasası için **Yol A** (Türkiye içi veri merkezi) veya **Yol B** (AB bölgesi + KVKK Md. 9 standart sözleşme/açık rıza metni) hukuki onayı tamamlanmalıdır.
- [ ] **`DIŞ-KALKAN-3` (WAF Origin Lock & İzole Belge Alan Adı):** Cloudflare/ALB WAF arkasında sunucu güvenlik duvarı yalnız WAF IP aralıklarına kilitlenmeli (Origin Lock), tek-sıçrama `X-Forwarded-For` doğrulanmalı ve imzalı belge indirmeleri `files.truss-...` ayrı alt alan adına izole edilmelidir.
- [ ] **`DIŞ-KALKAN-4` (Gözlemlenebilirlik & Telemetri):** Harici 1-dk `/api/health` Uptime izleyicisi, GlitchTip/Sentry hata toplama kancası ve PostgreSQL `CREATE EXTENSION IF NOT EXISTS pg_stat_statements;` yavaş sorgu izlemesi devreye alınmalıdır.
