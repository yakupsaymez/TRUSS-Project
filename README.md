# TRUSS — Kurumsal Filo, İş Makinesi & Varlık Komuta Platformu

**TRUSS**, çoklu-kiracı (multi-tenant) izolasyonu, `KM`/`SMH` çift sayaç kronolojisi, dijital zimmet muayenesi, imzalı belge kasası ve SQL `NUMERIC` TCO analitiği sunan B2B kurumsal filo ve iş makinesi yönetim platformudur.

## Teknoloji Yığını

| Katman | Teknoloji |
| :--- | :--- |
| **Frontend (`Frontend/`)** | React 19, Vite 7, Tailwind CSS v4 (V3 Sodyum-Çelik Tek Tema), React Router v7, Zustand, Three.js / GSAP / Lenis (izole vitrin) |
| **Backend (`Backend/`)** | Node.js, Express 5, PostgreSQL 16 (`pg` + parametreli SQL), Joi, JWT (`token_version` denetimli), `bcrypt`, `nodemailer`, `node-cron` |
| **Kalite & Mühürler** | `HOMEPAGE_SEAL` (`29/29 SHA-256`), `COMMAND_THEME_SEAL` (`18/18 SHA-256`), `<= 300` satır dosya tavanı |

## Hızlı Başlangıç

```bash
# 1. Ortam yapılandırması ve migrasyon
cp Backend/.env.example Backend/.env
npm run db:migrate
npm run seed:demo

# 2. Backend (varsayılan port: 5001)
npm --prefix Backend run dev

# 3. Frontend (varsayılan port: 5173)
npm --prefix Frontend run dev
```

## Doğrulama Komutları

```bash
npm run gate
npm run context:audit -- --strict
npm run test:core
```
