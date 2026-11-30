# TRUSS — V3.1-OPS Üretim İşletim Kılavuzu (`PRODUCTION_RUNBOOK.md`)

## 1. Üretim Konteyner Topolojisi (`OPS-P2` & `OPS-P3`)
- **İmaj (`Dockerfile`):** 3 aşamalı `node:22-alpine` (`frontend-build` -> `backend-deps` -> `runtime`), `UID 1000` (`USER node` non-root), `/sbin/tini` (`PID 1` `SIGTERM -> gracefulShutdown.js`).
- **Kanonik Dizinler (`U1`):** `/app/Backend/server.js`, `/app/Backend/{controllers,services,routes,middlewares,utils,scripts}`, `/app/Backend/database.sql`, `/app/Frontend/dist` (`Backend/src/` yoktur).
- **Ağ İzolasyonu (`docker-compose.prod.yml`):**
  - `truss_internal`: `postgres` (`postgres:16-alpine`, `5432` dış dünyaya **asla** açılmaz), `truss-migrate`, `truss-app`, `pg-backup`.
  - `truss_edge`: `nginx` (`nginx:1.27-alpine`) -> `truss-app:3000` + `files.truss-*` çerezsiz izole belge kasası.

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

### 3.2 `GHCR` Yayınlama (`release.yml`), Paralel CI (`ci.yml`) ve Dağıtım (`deploy.yml`)
1. Her PR'da `core-and-seals` ve `live-browser-and-stress` (Buildx GHA önbellekli) `t=0` anında paralel başlar.
2. `v*` etiketi itildiğinde `.github/workflows/release.yml` güvenlik, tasarım mührü, şema paritesi, `UID 1000` ve canlı `/api/health === 200` kapılarını doğrulamadan `ghcr.io` kaydına imaj **itmez**.
3. `.github/workflows/deploy.yml` (`workflow_dispatch`, `cancel-in-progress: false`): Önce `staging` ortamına dağıtır; `staging-then-production` seçildiyse GitHub `production` **Required Reviewers** onay kapısından geçer.

### 3.3 Sağlık Kontrollü Dağıtım ve Otomatik Geri Alma (`deploy-with-rollback.sh`)
```bash
HEALTH_PORT=80 bash ops/deploy/deploy-with-rollback.sh v3.1.2
```
- **Otomatik Geri Alma (`DİKİŞ-1`):** `000..014` şema kilidi sayesinde tüm `v3.1+` imajlar arasında `0` DDL farkı vardır. `/api/health` başarısız olursa betik `/tmp/truss-deploy-blackbox` loglarını toplar, önceki mühürlü imaja geri döner ve `ROLLED_BACK_TO=<tag>` (`exit 1`) üretir.

---

## 4. Felaket Kurtarma: Günlük `pg_dump` ve Saniye Bazlı `pgBackRest` PITR (`DIŞ-KALKAN-1`)
- **Günlük Doğrulanmış Yedek (`pg-backup.sh`):**
  ```bash
  docker compose -f docker-compose.prod.yml exec -T pg-backup /bin/sh /ops/backup/pg-backup.sh --once
  ```
- **Sürekli WAL Arşivleme & `RPO <= 1 sn` PITR (`ops/backup/pgbackrest.conf.example`):**
  1. Şablonu `/etc/pgbackrest/pgbackrest.conf` (`chmod 600`) konumuna kopyalayın; S3/R2/MinIO hedefinde `aes-256-cbc` şifreleme, `archive-async=y` ve `repo1-retention-full=14` etkinleştirin.
  2. Belge kasası (`VAULT_S3_BUCKET`) ve PITR kovasında **S3 Object Versioning + Object Lock (Compliance/Governance)** kurallarını zorunlu olarak açın.
  3. Saniye hassasiyetli kurtarma komutu:
     ```bash
     pgbackrest --stanza=truss-prod --delta --type=time "--target=2026-11-30 14:30:00+03" --target-action=promote restore
     ```

---

## 5. `KVKK Madde 9` Yurt Dışı Veri Aktarımı Uyum Rejimi (`DIŞ-KALKAN-2`)
| Mimari Seçenek | Altyapı Yerleşimi | Hukuki Yükümlülük |
| :--- | :--- | :--- |
| **Yol A (Önerilen — Yurt İçi Egemen)** | Türkiye sınırları içi TIER-III+ sunucu + yerel/TR MinIO S3 + öz-barındırmalı GlitchTip. | Yurt dışına kişisel veri aktarımı **yoktur** (`0` sınır ötesi akış); standart VERBİS ve aydınlatma yükümlülüğü yeterlidir. |
| **Yol B (Küresel Bulut / AB Bölgesi)** | AB bölgesi bulut PG16 / Cloudflare R2 / harici telemetri. | `KVKK Md. 9/4-c` uyarınca Kurul onaylı **Türkçe Standart Sözleşme** imzalanmalı ve imza tarihinden itibaren **5 iş günü** içinde **Kişisel Verileri Koruma Kurumu'na** bildirilmelidir. |

---

## 6. Kenar Zırhı: `Origin IP Lock`, İzole Kasa & WAF Turnstile (`DIŞ-KALKAN-3`)
1. **UFW Origin Lock (`ops/security/ufw-origin-lock.sh`):**
   ```bash
   bash ops/security/ufw-origin-lock.sh --dry-run          # Yerel/önizleme (varsayılan, exit 0)
   sudo SSH_PORT=22 bash ops/security/ufw-origin-lock.sh --apply  # Yalnız Linux root sunucuda
   ```
   `SSH_PORT` açık tutulur; `80/tcp`, `3000/tcp`, `5432/tcp` dış erişime kapatılır; `443/tcp` yalnız WAF IPv4/IPv6 CIDR listesine açılır. WAF arkasında `ops/nginx/nginx.conf` içindeki `real_ip_header CF-Connecting-IP;` + `set_real_ip_from` bloğu aktifleştirilir.
2. **İzole Belge Kasası (`VAULT_PUBLIC_ORIGIN`):** İmzalı belge indirmeleri `files.truss-*` alt alan adından (`proxy_hide_header Set-Cookie;`, `X-Content-Type-Options "nosniff"`, `Content-Disposition "attachment"`) sunulur; oturum çerezi sızmaz.
3. **Kenar Turnstile (`HOMEPAGE_SEAL` Koruması):** `/api/iletisim` ve `/api/geri-bildirim/vitrin` uçlarına bot koruması, `Frontend/src/showcase/**` vitrin koduna dokunmadan (`HOMEPAGE_SEAL 29/29` sabit) doğrudan Cloudflare WAF **Managed Challenge / Turnstile** kuralıyla uygulanır.

---

## 7. PII-Maskeli `5xx` Telemetri, Cron Nabzı ve `ops:pg-diag` (`DIŞ-KALKAN-4`)
- **Sıfır-SDK `5xx` Hata İzleme (`Backend/services/opsTelemetryService.js`):** Yalnız `statusCode >= 500` hataları yakalanır (`4xx` `AppError` yanıtları dış izleyiciye gönderilmez); e-posta, JWT, `Bearer`, DB URI, plaka, şifre/sır ve GPS koordinatları (`enlem`/`boylam`/`lat`/`lng`) maskelenerek `ERROR_TRACKER_DSN` (GlitchTip/Sentry v7 envelope) veya `ERROR_WEBHOOK_URL` hedefinde dakikada en fazla `30` olay hız tavanıyla iletilir.
- **Danışma Kilitli Cron Nabzı:** `CRON_HEARTBEAT_URL` tanımlandığında, yalnız `pg_try_advisory_lock` kilidini kazanan aktif kopya çalışma süresini ölçüp başarıda `CRON_HEARTBEAT_URL`, hatada `/fail` (`CRON_HEARTBEAT_FAIL_URL`) ucuna sinyal gönderir.
- **`pg_stat_statements` Tanılama CLI (`scripts/ops-pg-diagnostics.mjs`):**
  ```bash
  npm run ops:pg-diag                                                               # Salt-okunur (seal:schema güvenli)
  ALLOW_PROD_EXTENSION_CREATE=1 node scripts/ops-pg-diagnostics.mjs --enable-extension  # Yalnız üretimde tek seferlik kurulum
  ```

---

## 8. Kurumsal E-Posta İtibarı (`SPF/DKIM/DMARC`) ve Dış Bildirim Kalkanı (`DIŞ-KALKAN-5`)
1. **İzole Gönderim Alt-Alan Adı (`bildirim.truss-...`):** Ana kurumsal alan adı itibarını korumak için işlemsel bildirimler ayrı alt-alan adından (`ops/dns/email-reputation-records.example.zone`) gönderilir:
   - **SPF:** `v=spf1 include:... -all` (`+all` ve `?all` kesin yasaktır).
   - **DKIM:** `2048-bit RSA` (`truss2026._domainkey.bildirim`, `v=DKIM1; k=rsa; p=...`).
   - **DMARC:** `_dmarc.bildirim` -> `v=DMARC1; p=quarantine; sp=reject; adkim=s; aspf=s; pct=100; rua=mailto:...` (sıkı `adkim=s` ve `aspf=s` hizalaması).
   - **Kurumsal Başlıklar:** Tüm otomatik iletilerde `Auto-Submitted: auto-generated`, `X-Auto-Response-Suppress: All` ve `List-Unsubscribe` başlıkları standart üretilir.
2. **Canlıya Çıkış DNS İtibar Doğrulaması (`ops:verify-email-dns`):**
   ```bash
   npm run ops:verify-email-dns                                                             # Çevrimdışı kanonik şablon kontrolü (exit 0)
   node scripts/ops-verify-email-dns.mjs --domain bildirim.trussfleet.com --selector truss2026  # Canlı DNS TXT doğrulaması
   ```
3. **Sıfır-Şema Tekillik, 7-Kategori Matris ve Kiracı/KVKK Kalkanı (`EMAIL_PROVIDER=noop|smtp|resend|webhook`):**
   - `notificationScheduler` yalnız `INSERT INTO bildirim_olaylari ... ON CONFLICT DO NOTHING RETURNING ...` ile yeni oluşan satırları `notificationEmailDispatchService` katmanına aktarır; konteyner yeniden başlasa dahi mükerrer e-posta üretilmez (`0` DDL farkı).
   - Alıcılar yalnız aynı `org_id`, `aktif_mi = TRUE`, KVKK anonim olmayan (`NOT LIKE '%@anon.truss.local'`) ve `SettingsNotifMatrix` 7-kategori tercihi açık kullanıcılardan seçilir; `@truss.local` / `@example.com` test adresleri `EMAIL_ALLOW_TEST_DOMAINS=1` olmadan üretimde dış ağa çıkmaz (`EMAIL_MAX_PER_RUN=100`).

---

## 9. Atomik Kiracı Yaşam Döngüsü CLI ve Salt-Okunur Askıya Alma Kalkanı (`DIŞ-KALKAN-6`)
- **`MODEL 3` İzolasyon İlkesi:** Uygulamada tüm kiracıları gören veya uzaktan askıya alan **hiçbir Süper-Admin UI ya da HTTP ucu yoktur**. Kiracı açılışı ve abonelik askıya alma/açma işlemleri yalnızca sunucu kabuğundan (`ops:tenant`) yürütülür.
- **Atomik Kurum + İlk `SYSTEM_ADMIN` Açılışı (`organizations -> users -> denetim_kayitlari`):**
  ```bash
  # 1) DB'ye yazmadan doğrulama ve plan önizleme (ROLLBACK)
  npm run ops:tenant -- create --org-name "Anadolu Lojistik A.Ş." --slug "anadolu-lojistik" --admin-name "Ayşe Demir" --admin-email "ayse@anadolulojistik.com.tr" --generate-password --dry-run

  # 2) Atomik gerçek kurum açılışı (JSON özet ve tek seferlik kriptografik parola üretir)
  npm run ops:tenant -- create --org-name "Anadolu Lojistik A.Ş." --slug "anadolu-lojistik" --admin-name "Ayşe Demir" --admin-email "ayse@anadolulojistik.com.tr" --generate-password --billing-email "finans@anadolulojistik.com.tr" --budget "75000"
  ```
- **Sıfır-Şema `SALT-OKUNUR` Askıya Alma / Yeniden Açma (`403 TENANT_READ_ONLY_SUSPENDED`):**
  ```bash
  npm run ops:tenant -- status  --org-id 14
  npm run ops:tenant -- suspend --org-id 14 --reason "Fatura vadesi +15 gün aşıldı"
  npm run ops:tenant -- resume  --org-id 14 --reason "Ödeme tahsil edildi"
  ```
  - Askıdaki kurumda oturum (`POST /api/auth/login`, `/api/auth/logout`), tüm okuma/kasa/OWASP CSV dışa aktarma uçları (`GET`/`HEAD`/`OPTIONS`) ve yasal **KVKK bireysel hesap kapatma hakkı** (`DELETE /api/users/settings/account`) kesintisiz açıktır; diğer tüm yazma istekleri `403 TENANT_READ_ONLY_SUSPENDED` ile reddedilir (`5 sn` bellek önbelleği + acil durum `SUSPENDED_READ_ONLY_ORG_IDS` env anahtarı).

---

## 10. Zayıf Mobil `3G/4G` Saha Ağı İçin Sıfır-Şema `Idempotency-Key` Kalkanı (`DIŞ-KALKAN-7`)
- **Sunucu Durum Makinesi (`Backend/middlewares/idempotencyGuard.js`):** Kimliği doğrulanmış mutasyonlarda (`POST`/`PUT`/`PATCH`/`DELETE`) `org_id:user_id:method:canonicalPath:key` kapsamıyla çalışır; `0` DB şema farkı ve `0` açık `pg` bağlantısı tutar (`tenantReadOnlyGuard` `403` duvarından **sonra** devreye girer).
  - **Bellek & Süre Sınırları:** `MAX_IDEMPOTENCY_KEYS=25000` (FIFO tahliye), `IDEMPOTENCY_TTL_MS=900000` (`15 dk`), `IN_FLIGHT_STALE_MS=60000` (`60 sn` asılı kalma emniyeti) ve `MAX_CACHED_BODY_BYTES=65536` (`64 KB`).
  - **Yanıt Garanti Kodu:** İlk başarılı `2xx` yanıtta `X-Idempotent-Replayed: false`, tekrar oynatmada DB'ye girmeden `X-Idempotent-Replayed: true` döner; uçuş sırasındaki eşzamanlı tekrara `409 IDEMPOTENCY_KEY_IN_PROGRESS` (`Retry-After: 1`), farklı gövdeye `422 IDEMPOTENCY_KEY_PAYLOAD_MISMATCH`, hatalı anahtar biçimine `400 INVALID_IDEMPOTENCY_KEY` üretir (`4xx`/`5xx` hatalar anahtarı kilitlemez).
- **İstemci `3G/4G` Kurtarma (`Frontend/src/services/idempotencyClient.js` & `api.js`):** İptal edilmemiş (`AbortError`/`ERR_CANCELED` hariç) ağ kopması ve `502`/`503`/`504` hatalarında aynı `Idempotency-Key` `8 sn` korunur ve `220 ms` sonra `1` kez otomatik yeniden denenir; oturum kapanışında (`truss:session-cleared`) önbellek sıfırlanır.
- **Çoklu Kopya (`CLUSTER_MODE=multi`) Topoloji Notu:** Bellek-içi `Idempotency-Key` deposu kopya-yereldir (`instance-local`); `REPLICA_COUNT>1` üretim kurulumlarında tekrar denemelerin aynı uygulama kopyasına düşmesi için Nginx `upstream` bloğunda `ip_hash;` (veya WAF yapışkan oturum) etkinleştirilmelidir.
