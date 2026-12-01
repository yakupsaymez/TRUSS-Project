# TRUSS — TR Egemen Canlı Ateşleme & Kesintisiz Geçiş Kılavuzu (`TR_SOVEREIGN_CUTOVER_GUIDE.md`)

Bu kılavuz, **KVKK Madde 9 `Yol A` (`KVKK_RESIDENCY_MODE=TR_STRICT`, `0` sınır ötesi veri aktarımı)** mimarisi altında dört Türkiye içi düğümün tedarik, sertleştirme, PITR doğrulama ve ilk canlı ateşleme (`T-0 Cutover`) prosedürünü tanımlar.

---

## 1. Dört Düğümlü Türkiye Egemen Topolojisi

| Düğüm | Konum & Donanım | Rol & Kritik Servisler | Dış Ağ Yüzeyi |
| :--- | :--- | :--- | :--- |
| **1. Birincil Üretim (`production`)** | İstanbul TIER-III+ (`4 vCPU / 8 GB RAM / NVMe`) | `docker-compose.prod.yml` (`postgres:16-alpine`, `truss-app`, `nginx`, `pg-backup`) | Yalnız `443/tcp` (WAF CIDR kilitli) + `SSH_PORT` |
| **2. Ön-Üretim (`staging`)** | İstanbul TIER-III+ (`2 vCPU / 4 GB RAM`) | Dağıtım ve PITR tatbikat kapısı (`deploy.yml -> staging`) | Yalnız `443/tcp` (IP kısıtlı) + `SSH_PORT` |
| **3. WORM Nesne Kasası (`ankara-s3`)** | Ankara TIER-III+ (MinIO / Ceph RGW S3 SigV4) | `truss-prod-vault` (belge kasası) + `truss-prod-pitr-worm` (`COMPLIANCE 30g`) | `s3-ankara.trussfleet.com` & `files.trussfleet.com` (TLS) |
| **4. Gözlem Düğümü (`ankara-obs`)** | Ankara TIER-III+ (`2 vCPU / 4 GB RAM`) | `ops/observability/docker-compose.observability.yml` (GlitchTip v4.1 + Uptime Kuma) | `127.0.0.1:8000` & `127.0.0.1:3001` -> TLS Ters Vekil |

---

## 2. Adım 1 — Ankara WORM S3 Kasası & PITR Havuzu Tedariki

1. Ankara S3 kümesinde **Object Lock** etkin iki ayrı kova oluşturun:
   ```bash
   # 1) Uygulama belge kasası (S3 SigV4 + sürümleme + sunucu tarafı şifreleme)
   mc mb --with-lock ankara/truss-prod-vault
   mc version enable ankara/truss-prod-vault

   # 2) PG16 PITR WAL & tam yedek kovası (30 gün değiştirilemez COMPLIANCE WORM kilidi)
   mc mb --with-lock ankara/truss-prod-pitr-worm
   mc retention set --default COMPLIANCE 30d ankara/truss-prod-pitr-worm
   ```
2. En az ayrıcalıklı iki ayrı erişim anahtarı üretin:
   - `truss-app-vault-rw`: Yalnız `truss-prod-vault` üzerinde `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket`.
   - `truss-pgbackrest-worm`: Yalnız `truss-prod-pitr-worm` üzerinde yazma/okuma (`COMPLIANCE` kilidi altında root dahil hiçbir anahtar `30` gün dolmadan WAL segmentlerini silemez).
3. Çerezsiz belge indirme kenarını `https://files.trussfleet.com` (`VAULT_PUBLIC_ORIGIN` / `S3_PUBLIC_BASE_URL`) olarak yönlendirin.

---

## 3. Adım 2 — Ankara Gözlem Düğümü (`GlitchTip` + `Uptime Kuma`) Kurulumu

1. Ankara `2 vCPU / 4 GB RAM` Ubuntu 24.04 sunucusunu sertleştirin:
   ```bash
   bash ops/security/bootstrap-tr-host.sh --dry-run
   sudo SSH_PORT=22 bash ops/security/bootstrap-tr-host.sh --apply
   ```
2. Gözlem ortam dosyasını repo dışına yerleştirin ve yığını başlatın:
   ```bash
   sudo install -m 600 ops/observability/.env.observability.example /etc/truss/observability.env
   # OBS_DB_PASSWORD, GLITCHTIP_SECRET_KEY ve GLITCHTIP_EMAIL_URL sırlarını doldurun
   docker compose -f ops/observability/docker-compose.observability.yml \
     --env-file /etc/truss/observability.env config -q
   docker compose -f ops/observability/docker-compose.observability.yml \
     --env-file /etc/truss/observability.env up -d
   ```
3. İlk yönetici hesabını oluşturun (`ENABLE_USER_REGISTRATION=false` olduğundan dış kayıt kapalıdır):
   ```bash
   docker compose -f ops/observability/docker-compose.observability.yml \
     --env-file /etc/truss/observability.env exec glitchtip-web ./manage.py createsuperuser
   ```
4. İki üretim çıktısını kaydedin (`DİKİŞ-8` — `SENTRY_DSN` kullanılmaz!):
   - GlitchTip proje anahtarı -> `ERROR_TRACKER_DSN=https://<key>@obs-ankara.trussfleet.com/1`
   - Uptime Kuma (`127.0.0.1:3001` -> `status-ankara.trussfleet.com`) Push Monitor -> `CRON_HEARTBEAT_URL=https://status-ankara.trussfleet.com/api/push/<token>` ve `/api/health` (`60 sn` HTTPS izleyicisi).

---

## 4. Adım 3 — İstanbul `staging` Doğrulaması & Gerçek PG16 PITR Tatbikatı

Canlı üretime geçmeden önce İstanbul `staging` sunucusunda sertleştirme ve saniye-bazlı kurtarma tatbikatı zorunludur:

```bash
# 1) Ubuntu 24.04 çekirdek, SSH, unattended-upgrades ve UFW Origin Lock sertleştirmesi
sudo SSH_PORT=22 bash ops/security/bootstrap-tr-host.sh --apply

# 2) Gerçek postgres:16-alpine sürekli WAL + recovery_target_time PITR tatbikatı
bash ops/backup/pitr-drill.sh --run-local-docker-drill
# Beklenen kanıt satırı: PITR_DRILL_OK | target=... | tables=21 | vehicles=2 | gold_km=77777

# 3) Kurumsal e-posta SPF (-all) + 2048-bit DKIM + sıkı DMARC (adkim=s; aspf=s) canlı DNS kontrolü
node scripts/ops-verify-email-dns.mjs --domain bildirim.trussfleet.com --selector truss2026
```

---

## 5. Adım 4 — İstanbul Birincil (`production`) Tedariki & `T-0` İlk Ateşleme

### 5.1 Sunucu Sertleştirme, Sırlar ve `pgBackRest` WORM Bağlantısı
1. Sunucuyu sertleştirin:
   ```bash
   sudo SSH_PORT=22 bash ops/security/bootstrap-tr-host.sh --apply
   ```
2. `/etc/truss/prod.env` (`chmod 600`) dosyasını `Backend/.env.production.example` şablonundan oluşturun ve zorunlu üretim kilitlerini doğrulayın:
   - `NODE_ENV=production`, `CLUSTER_MODE=single`, `REPLICA_COUNT=1`, `TRUST_PROXY=1`
   - `KVKK_RESIDENCY_MODE=TR_STRICT`, `VAULT_DRIVER=s3`, `STEP_UP_OTP_MODE=enforced`, `EMAIL_PROVIDER=smtp`
   - Birbirinden **farklı** ve yüksek entropili (`>= 32` karakter, `>= 10` benzersiz karakter) `JWT_SECRET` ve `TELEMATICS_WEBHOOK_SECRET`
   - Ankara `S3_ENDPOINT=https://s3-ankara.trussfleet.com`, `ERROR_TRACKER_DSN` ve `CRON_HEARTBEAT_URL`
3. `/etc/pgbackrest/pgbackrest.conf` (`chmod 600`) içinde `repo1-s3-bucket=truss-prod-pitr-worm`, `repo1-s3-endpoint=s3-ankara.trussfleet.com` ve `repo1-cipher-type=aes-256-cbc` ayarlarını tanımlayıp `stanza-create` + ilk `backup --type=full` yedeğini alın.

### 5.2 Sıfır-Hata Ateşleme Kapısı (`T-0` Kesim Sırası)
Aşağıdaki komutların tamamı `0` hata üretmeden DNS/WAF trafiği açılmaz:

```bash
# 1) GHCR imaj dağıtımı ve /api/health === 200 mühürlemesi (hata halinde otomatik rollback)
HEALTH_PORT=80 bash ops/deploy/deploy-with-rollback.sh v3.4.0

# 2) İlk gerçek kurumsal kiracı ve SYSTEM_ADMIN açılışı (MODEL 3 kabuk izolasyonu)
npm run ops:tenant -- create \
  --org-name "TRUSS Filo Teknolojileri A.Ş." \
  --slug "truss-filo" \
  --admin-name "Sistem Yöneticisi" \
  --admin-email "admin@trussfleet.com" \
  --generate-password

# 3) Üretim ön-uçuş (15/15 PASS) ve Egemen Canlı Ateşleme Doğrulayıcısı (KVKK + Sıfır-Demo DB + Canlı Uçlar)
npm run preflight:prod -- --env-file /etc/truss/prod.env
npm run ops:golive-verify -- --env-file /etc/truss/prod.env --check-db --check-live-endpoints
```

### 5.3 Trafik Açılışı ve Fiziksel Kesim Sonrası Sürüm Etiketi
1. WAF DNS `A/AAAA` kayıtlarını İstanbul `production` düğümüne yönlendirin (`/api/iletisim` ve `/api/geri-bildirim/vitrin` için WAF Managed Challenge / Turnstile kuralı aktif; vitrin kodu `HOMEPAGE_SEAL 29/29` dokunulmaz).
2. Uptime Kuma'da `/api/health === 200` ve ilk zamanlayıcı turunda `CRON_HEARTBEAT_URL` yeşil sinyalini doğrulayın.
3. Fiziksel kesim doğrulandıktan sonra `main` dalında `v3.4.1` etiketini basarak `release.yml` GHCR imaj mührünü tamamlayın.
