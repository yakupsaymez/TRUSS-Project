# TRUSS V3 — Yerel Test Ortamı Hesapları ve Senaryo Matrisi (`ADR-47`)

> **Güvenlik Notu:** Bu belge yalnızca yerel geliştirme ve `npm run seed:demo` test ortamı içindir. `scripts/seed-demo-env.mjs`, `NODE_ENV=production` veya yerel olmayan (`localhost` / `127.0.0.1` dışı) veritabanı hedeflerinde `process.exit(1)` ile çalışmayı reddeder.

## 1. Hızlı Kurulum ve Yeniden Tohumlama

```bash
npm run seed:demo
```

- Tekil PostgreSQL işlemi (`BEGIN ... COMMIT` + `pg_advisory_xact_lock`) içinde çalışır.
- Arka arkaya istenildiği kadar çalıştırılabilir (**idempotent**); mevcut `bootstrap:admin` (`SYSTEM_ADMIN`) hesaplarına dokunmaz.

---

## 2. Test Kullanıcı Hesapları (`users`)

Tüm demo hesapları Backend `bcrypt` özeti ile oluşturulur ve yerel test şifresi ortaktır: **`TrussDemo!2026#S2`**

| Kurum (Kiracı) | Ad Soyad | E-posta | Şifre | Rol (`user_role_type`) | `yetkiler.finans` (`hasFinanceAccess`) | `aktif_mi` | Test Senaryosu & Beklenen Davranış |
| :--- | :--- | :--- | :--- | :--- | :---: | :---: | :--- |
| **Kiracı A** (`TRUSS Ağır Nakliyat & İnşaat A.Ş.`) | Aylin Demir | `aylin.demir@trussdemo.com.tr` | `TrussDemo!2026#S2` | `SYSTEM_ADMIN` | `true` | `true` | Ana kurum yöneticisi; tüm `00..09` sekmeleri, tam TCO/TL maliyetler, vitrin + uygulama talepleri açık; `ORG-B` araçlarını görmez (`ADR-13`). |
| **Kiracı A** (`TRUSS Ağır Nakliyat & İnşaat A.Ş.`) | Selin Aksoy | `selin.aksoy@trussdemo.com.tr` | `TrussDemo!2026#S2` | `FLEET_MANAGER` | `true` | `true` | Finans yetkili filo yöneticisi; 12 aylık TCO, `₺/KM` - `₺/SMH`, yakıt/bakım/parça tutarları açık, CSV dışa aktarım aktif. |
| **Kiracı A** (`TRUSS Ağır Nakliyat & İnşaat A.Ş.`) | Deniz Yıldırım | `deniz.yildirim@trussdemo.com.tr` | `TrussDemo!2026#S2` | `FLEET_MANAGER` | `false` | `true` | **Finans maskeleme kanıtı:** Tüm operasyonel filo/saha/anomali/parça ömrü açık; API maliyet alanları `null`, UI `₺ ••••·•• // FİNANS KİLİTLİ` ve TCO normalize oran (`%`) modunda. |
| **Kiracı A** (`TRUSS Ağır Nakliyat & İnşaat A.Ş.`) | Murat Kaya | `murat.kaya@trussdemo.com.tr` | `TrussDemo!2026#S2` | `DRIVER` | `false` | `true` | Aktif çekici zimmetli şoför (`34 TRS 101` · `KM`); yalnız kendi zimmetli aracını, hareketlerini ve parçalarını görür, maliyetler maskelidir. |
| **Kiracı A** (`TRUSS Ağır Nakliyat & İnşaat A.Ş.`) | Hakan Demir | `hakan.demir@trussdemo.com.tr` | `TrussDemo!2026#S2` | `DRIVER` | `false` | `true` | Aktif iş makinesi zimmetli operatör (`06 TRS 601` · CAT 336 `SMH`); yalnız kendi iş makinesini ve `SMH` sayaç/parça verisini görür. |
| **Kiracı A** (`TRUSS Ağır Nakliyat & İnşaat A.Ş.`) | Gökhan Ateş | `gokhan.ates@trussdemo.com.tr` | `TrussDemo!2026#S2` | `DRIVER` | `false` | `true` | Aktif zimmet bekleyen boşta şoför (`uq_sofor_tek_aktif_zimmet` uyumlu yeni zimmet devri testi). |
| **Kiracı A** (`TRUSS Ağır Nakliyat & İnşaat A.Ş.`) | Burak Şahin | `burak.sahin@trussdemo.com.tr` | `TrussDemo!2026#S2` | `DRIVER` | `false` | `false` | **Dondurulmuş hesap kanıtı:** `/login` ve korumalı API isteklerinde `403 ACCOUNT_DISABLED` ile reddedilir. |
| **Kiracı B** (`ORG-B Marmara Lojistik A.Ş.`) | Kemal Özkan | `kemal.ozkan@orgb-demo.com.tr` | `TrussDemo!2026#S2` | `FLEET_MANAGER` | `true` | `true` | **Çapraz-kiracı izolasyon kanıtı:** Yalnız `16 ORB 801` ve `16 ORB 802` plakalarını görür; Kiracı A plakaları sızmaz. |
| **Kiracı B** (`ORG-B Marmara Lojistik A.Ş.`) | Tarık Acar | `tarik.acar@orgb-demo.com.tr` | `TrussDemo!2026#S2` | `DRIVER` | `false` | `true` | `ORG-B` zimmetli şoför (`16 ORB 801`). |

---

## 3. Tohumlanan Kritik Varlık ve Edge-Case Referansları

| Plaka | Kiracı | Sınıf / Sayaç | Saha / Konum Durumu | Özel Test Kancası |
| :--- | :--- | :--- | :--- | :--- |
| `34 TRS 101` | Kiracı A | Çekici · `KM` (`184.200`) | Gebze Lojistik Üssü (`40.8028, 29.4307`) | Aktif zimmet (`Murat Kaya`), **`+2σ` yüksek yakıt tüketim anomalisi**, kritik sigorta vadesi. |
| `33 TRS 202` | Kiracı A | Çekici · `KM` (`246.800`) | Mersin Liman Sahası (`36.8019, 34.6415`) | **`+2σ` yüksek yakıt tüketim anomalisi**, gecikmiş muayene (`-6g`), ömrü aşılmış ön fren balatası. |
| `06 TRS 601` | Kiracı A | Ekskavatör · `SMH` (`6.420`) | Ankara Kazan Şantiyesi (`40.2052, 32.6891`) | Aktif zimmet (`Hakan Demir`), **`+2σ` `L/SMH` tüketim anomalisi**, `%96` aşınmış hidrolik pompa filtresi. |
| `41 TRS 603` | Kiracı A | Mobil Vinç · `SMH` (`2.890`) | **`(0, 0)` Null-Island** (`GECERSIZ_0_0`) | Haritada sahte pin üretmez; `Koordinatsız Araçlar` çekmecesinde listelenir. |
| `34 TRS 701` | Kiracı A | Ekskavatör · `SMH` (`5.120`) | **`NULL` Koordinat** (`KOORDINAT_YOK`) | Haritada sahte pin üretmez; gecikmiş muayene (`-3g`) ve koordinatsız sayaç doğrulaması. |
| `34 TRS 999` | Kiracı A | Çekici · `KM` (`488.000`) | Gebze Lojistik Üssü (`arsivlendi_mi = true`) | **Arşiv kilidi:** Sayaç/yakıt/bakım/iş emri mutasyonlarında `409 VEHICLE_ARCHIVED`. |
| `16 ORB 801`, `16 ORB 802` | Kiracı B | `KM` + `SMH` | Bursa Nilüfer / Gemlik | Kiracı A oturumlarında **0 görünürlük** (`a.org_id` izolasyon kanıtı). |
