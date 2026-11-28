# TRUSS Frontend (React 19 + Vite 7)

TRUSS V3 Sodyum-Çelik Komuta Paneli (`/app/*`) ve izole WebGL Vitrin (`/`) istemci uygulaması.

## Komutlar (`Frontend/` dizininde)

- `npm run dev` — Vite geliştirme sunucusunu başlatır (`http://localhost:5173`).
- `npm run build` — Üretim paketini `Frontend/dist/` altına derler.
- `npm run preview` — Derlenmiş paketi yerel `/api` vekiliyle doğrular.

## Mimari Sınırlar

- Giriş noktası: `index.html` -> `src/index.js` -> `src/App.js`.
- Vitrin (`src/showcase/**`) `HOMEPAGE_SEAL` (`29/29 SHA-256`), komuta stilleri (`src/dashboard/**/*.css`, `CommandStage.jsx`) `COMMAND_THEME_SEAL` (`18/18 SHA-256`) ile korunur.
