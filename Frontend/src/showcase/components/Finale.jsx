import Mark from './Mark.jsx';

export default function Finale({ openTerminal, navigate }) {
  return (
    <section className="finale" id="terminal" data-story="6" aria-labelledby="fin-t">
      <div className="finale__inner">
        <div className="chapter__index mono">
          <span className="chapter__idx">06</span>
          <span className="chapter__rule" />
          <span>KURULUM · TALEP TERMİNALİ</span>
        </div>
        <h2 className="finale__title" id="fin-t">
          <span>KAFESİ</span>
          <span>
            BİRLİKTE <em className="serif">kuralım.</em>
          </span>
        </h2>
        <p className="finale__lead">Filonuzun yapısına, sahalarınıza ve mevcut süreçlerinize göre şekillenen teknik bir demo planlayalım.</p>
        <div className="finale__grid">
          {[
            ['DEMO', 'Teknik demo', 'Filo yapınız üzerinden canlı akış'],
            ['ILETISIM', 'İletişim', 'Satın alma, entegrasyon, sözleşme'],
            ['DESTEK', 'Destek', 'Mevcut müşteriler için teknik hat'],
          ].map(([k, t, s], i) => (
            <button key={k} type="button" className="finale__cell" onClick={() => openTerminal(k)}>
              <span className="mono">{String(i + 1).padStart(2, '0')} / {k}</span>
              <b>{t}</b>
              <small>{s}</small>
              <i aria-hidden="true">→</i>
            </button>
          ))}
          <a
            href="/login"
            className="finale__cell finale__cell--login"
            onClick={(e) => {
              e.preventDefault();
              navigate('/login');
            }}
          >
            <span className="mono">04 / LOGIN</span>
            <b>Sisteme giriş</b>
            <small>Organizasyonunuzun izole çekirdeği</small>
            <i aria-hidden="true">→</i>
          </a>
        </div>
      </div>
      <footer className="colophon mono">
        <span className="colophon__brand">
          <Mark size={14} /> TRUSS © 2026
        </span>
        <span>Bu sayfadaki tüm 3D geometri, doku ve ışık tarayıcıda prosedürel olarak üretilir — harici model, HDR veya görsel yüklenmez.</span>
        <span>Kokpit ve figürlerdeki veriler örnek simülasyondur.</span>
      </footer>
    </section>
  );
}
