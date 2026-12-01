# TRUSS — Kurumsal Bilgi Güvenliği & 6698 KVKK Teknik Denetim Dosyası (`ENTERPRISE_SECURITY_KVKK_DOSSIER.md`)

> **Belge Kapsamı:** B2B Kurumsal Müşteri CISO, İç Denetim, Hukuk ve KVKK Uyum Komiteleri için teknik mimari kanıt dosyası (`Sürüm: v3.3.0 / SEC-P3`).

---

## 1. Veri Egemenliği, `KVKK Madde 9` Yol A ve Saniye Bazlı `WORM` PITR (`RPO <= 1 sn`)

| Denetim Boyutu | TRUSS Üretim Standardı | Teknik Kanıt & Doğrulama |
| :--- | :--- | :--- |
| **Veri İkameti (`KVKK Md. 9 Yol A`)** | `%100` Türkiye sınırları içi TIER-III+ birincil veri merkezi (İstanbul) + coğrafi yedekli felaket kurtarma kasası (Ankara). | Yurt dışına kişisel veri aktarımı **`0 B`**; sınır ötesi üçüncü taraf SDK/analitik betiği bulunmaz (`ai-gate` + `CSP`). |
| **Sürekli WAL & PITR (`RPO <= 1 sn`)** | PostgreSQL 16 `wal_level=replica` + `pgBackRest` (`archive-async=y`, `aes-256-cbc` şifreleme, `14` gün tam yedek saklama). | `ops/backup/pgbackrest.conf.example` ve `ops/backup/pg-backup.sh` ile saniye hassasiyetli geri dönüş (`--type=time`). |
| **Değiştirilemez Depolama (`WORM S3`)** | Belge kasası (`VAULT_S3_BUCKET`) ve Ankara yedek kovasında **S3 Object Versioning + Object Lock (Compliance/Governance)**. | Fidye yazılımı veya yetkili anahtar sızıntısında dahi geçmiş yedek ve fatura/ruhsat nesneleri silinemez veya üzerine yazılamaz. |
| **İzole Belge Kasası (`VAULT_PUBLIC_ORIGIN`)** | İmzalı S3/MinIO indirmeleri çerezsiz `files.truss-*` alt alan adından (`nosniff`, `attachment`, `proxy_hide_header Set-Cookie`) sunulur. | Ana uygulama oturum jetonu veya çerez bağlamı belge indirme kökenine sızmaz (`DIŞ-KALKAN-3`). |

---

## 2. `MODEL 3` Sorgu-Seviyesi Kiracı İzolasyonu, `DİKİŞ-4` Kilit Sırası ve `403` Askı Kalkanı

1. **`MODEL 3` Paylaşımlı Şema / Mutlak `org_id` Duvarı:**
   - Tüm kiracı varlık sorguları (`araclar`, `yakitlar`, `bakimlar`, `parca_takip`, `is_emirleri`, `belge_kasasi`, `zimmet_muayeneleri`, `sayac_okumalari`, `denetim_kayitlari`) parametreli SQL (`$1, $2`) ve `org_id` filtresiyle kilitlidir.
   - Uygulamada tüm kiracıları listeleyen veya kiracılar arası veri okuyan **hiçbir Süper-Admin HTTP ucu veya arayüzü yoktur** (`/api/admin/tenants` mevcut değildir -> `404`).
   - Vitrin kaynaklı (`org_id IS NULL`) iletişim/demo kayıtları kiracı uçlarından okunamaz ve güncellenemez.
2. **`DİKİŞ-4` Kanonik Kilit Sırası (`0 Deadlock`):**
   - Eşzamanlı işlemlerde kilit sırası değişmez olarak `organizations FOR UPDATE -> araclar / users FOR UPDATE -> alt hareket tabloları` düzenini izler; son `SYSTEM_ADMIN` düşürme/silme yarışları `409 LAST_SYSTEM_ADMIN` ile atomik engellenir.
3. **Sıfır-Şema Yaşam Döngüsü ve `403 TENANT_READ_ONLY_SUSPENDED` (`OPS-P4B`):**
   - Kurum açılışı ve abonelik askıya alma/açma işlemleri yalnızca sunucu kabuğundan (`npm run ops:tenant`) yürütülür.
   - Askıdaki kurumda veri görüntüleme, CSV dışa aktarma ve bireysel **KVKK hesap kapatma** (`DELETE /api/users/settings/account`) açık kalır; tüm mutasyonlar `403 TENANT_READ_ONLY_SUSPENDED` ile reddedilir.

---

## 3. Kimlik Doğrulama, `token_version` Anlık İptal, `Step-Up OTP 2FA` ve 6-Anahtarlı RBAC

- **Parola & Oturum Zırhı:** Parolalar `bcrypt` ile özetlenir; düz metin parola veya özet değeri hiçbir API yanıtında ya da denetim izinde (`SENSITIVE_KEY_RE -> [MASKED]`) yer almaz.
- **`token_version` Anlık İptal (`401 TOKEN_REVOKED`):** Her istekte `authMiddleware` veritabanındaki güncel `aktif_mi`, `yetkiler` ve `token_version` alanlarını doğrular. Parola değişimi, yönetici parola sıfırlaması, rol değişimi veya KVKK hesap kapatma anında `token_version = token_version + 1` uygulanarak eski JWT oturumları milisaniye içinde düşürülür.
- **Sıfır-Şema Kriptografik `Step-Up OTP 2FA` (`SEC-P3`):**
  - **Ayrık İmza Anahtarı:** `HMAC-SHA256(JWT_SECRET, "truss-stepup-v1")` ile oturum JWT anahtarından kriptografik olarak ayrıştırılmış imza anahtarı türetilir; standart oturum JWT'si `X-Step-Up-Token` yerine kullanılamaz.
  - **Challenge & Brute-Force Kalkanı:** `crypto.randomInt(100000, 1000000)` ile 6 haneli tek kullanımlık kod üretilir, bellekte yalnız `SHA-256 HMAC` özeti (`MAX=10.000`, `TTL=5 dk`) tutulur; düz metin kod loglanmaz. `(org_id, user_id)` başına `10 dk / 5` istek hız sınırı (`429 STEP_UP_RATE_LIMITED`) ve `5` hatalı denemede anında imha (`403 STEP_UP_MAX_ATTEMPTS`) uygulanır.
  - **Kısa Ömürlü Mühür (`st1.<payload>.<sig>`):** `crypto.timingSafeEqual` doğrulaması sonrası challenge kaydı tek kullanımlık silinir; `{ sub, org, role, tv: token_version, jti, exp }` yüklü `15 dk` (`STEP_UP_TTL_SECONDS=900`) geçerli `X-Step-Up-Token` üretilir. `token_version` arttığı anda mevcut `X-Step-Up-Token` otomatik geçersiz olur.
  - **Korunan Kritik Uçlar (`auth -> tenantReadOnlyGuard -> requireStepUpAuth -> idempotencyGuard`):**
    1. `PUT /api/admin/users/:id/role` (`admin.user.role`)
    2. `PATCH /api/admin/users/:id/status` (`admin.user.status`)
    3. `PUT /api/admin/users/:id/password` (`admin.user.password`)
    4. `PUT /api/admin/users/:id/permissions` (`admin.user.permissions`)
    5. `PUT /api/admin/organization` (`admin.organization.update`)
    6. `DELETE /api/users/settings/account` (`account.kvkk.delete`)
  - **İstemci İzolasyonu:** `X-Step-Up-Token` yalnızca sekme ömürlü `sessionStorage` içinde tutulur; `truss:session-cleared` / çıkış / kiracı değişimi anında silinir ve `StepUpOtpDrawer` bileşeni `React.lazy` ile yalnız ihtiyaç anında yüklenir.
- **3 Rol + 6 Granüler Yetki Matrisi (`ADR-24`):**
  - Roller: `SYSTEM_ADMIN`, `FLEET_MANAGER`, `DRIVER` (sürücü yalnız aktif zimmetli varlıklarını görür).
  - `FLEET_MANAGER` 6-toggle matrisi: `yakit`, `bakim`, `finans`, `zimmet`, `envanter`, `ekip`. `!hasFinanceAccess` durumunda maliyet sütunları, TCO/bütçe uçları ve CSV finans alanları sunucu katmanında maskelenir (`null`) veya `403` ile engellenir; yetki yükseltme (`FORBIDDEN_PERMISSION_ESCALATION`) kilitlidir.

---

## 4. Saha Dayanıklılığı: `Idempotency-Key`, `3G` Medya Sıkıştırma ve `IndexedDB` Kuyruğu

| Katman | Mekanizma | Güvenlik & Veri Bütünlüğü Garantisi |
| :--- | :--- | :--- |
| **`OPS-P4C` İdempotensi** | `Idempotency-Key` (`org:user:method:path:key`, `TTL=15 dk`, `MAX=25.000`). | Zayıf mobil ağda çift tıklama ve `502/503/504` tekrarlarında çift yakıt/bakım/zimmet yazımını sıfırlar; farklı gövdeyi `422 IDEMPOTENCY_KEY_PAYLOAD_MISMATCH` ile reddeder. |
| **`SEC-P1` 3G Medya Kalkanı** | İstemci tarafı `OffscreenCanvas` / `Canvas` JPEG sıkıştırma (`<= 1920px`, hedef `<= 380 KB`, `Never-Inflate`). | PDF/SVG belgelere dokunmaz; saha fotoğraflarını EXIF/boyut şişkinliğinden arındırarak imzalı S3 kasasına (`<= 10 MB`, MIME beyaz listeli) aktarır. |
| **`SEC-P2` Çevrimdışı Kuyruk** | Şantiye/maden saha mutasyonları için `IndexedDB` (`truss_field_outbox_v1`, `50` öğe / `10 MB` kota, FIFO). | Kalıcı `Idempotency-Key` ile kronolojik eşitlenir; `422 SAYAC_KRONOLOJI_IHLALI` yalnız ilgili aracı durdurur, `truss:session-cleared` olayında veritabanı tamamen silinir (paylaşımlı tablet PII koruması). |

---

## 5. `KVKK Md. 7/11` İmha, PII-Maskeli Telemetri, E-Posta İtibarı ve Tedarik Zinciri

1. **KVKK Md. 7 & VUK Saklama Dengesi (Atomik PII Anonimleştirme):**
   - Hareket geçmişi bulunmayan hesaplar tam silinir; yakıt/bakım/zimmet yasal defter izi bulunan hesaplarda kimlik alanları (`ad_soyad`, `email -> deleted.<id>@anon.truss.local`, `telefon -> NULL`, `yetkiler -> {}`, `aktif_mi -> FALSE`, `token_version++`) tek PG16 işleminde geri döndürülemez biçimde anonimleştirilir.
2. **PII-Maskeli `5xx` Telemetri (`opsTelemetryService.js`):**
   - Yalnız `5xx` sunucu hataları raporlanır; dış telemetriye (`ERROR_TRACKER_DSN` / `ERROR_WEBHOOK_URL`) çıkmadan önce e-posta, plaka, JWT/Bearer, DB URI ve GPS koordinatları `[REDACTED_*]` ile maskelenir.
3. **Kurumsal E-Posta İtibarı (`SPF / DKIM / DMARC`):**
   - `bildirim.truss-*` alt alan adında sıkı `-all` SPF, `2048-bit` RSA DKIM ve `p=quarantine; sp=reject; adkim=s; aspf=s` DMARC politikası (`npm run ops:verify-email-dns`) zorunludur; `@anon.truss.local` adreslerine gönderim çekirdek katmanda engellenir.
4. **Tedarik Zinciri, Konteyner ve CI Mühürleri:**
   - Üretim imajı (`node:22-alpine`, `UID 1000` non-root, `/sbin/tini`) `sec:secrets`, `sec:audit` (`0` yüksek/kritik üretim CVE), `seal:schema` (`21` tablo / `241` sütun / `309` kısıt / `75` indeks), `HOMEPAGE_SEAL` (`29/29`), `COMMAND_THEME_SEAL` (`18/18`) ve canlı `/api/health === 200` kapılarından geçmeden `GHCR` kaydına basılmaz ve `sha256` özetiyle mühürlenir.
