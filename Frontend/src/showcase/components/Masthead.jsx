import { useEffect, useState } from 'react';
import { bus, scrollToId, state } from '../lib/store.js';
import Mark from './Mark.jsx';

const NAV = [
  ['izolasyon', '01', 'İzolasyon'],
  ['kronoloji', '02', 'Kronoloji'],
  ['zimmet', '03', 'Zimmet'],
  ['kasa', '04', 'Kasa'],
  ['os', '05', 'TRUSS OS'],
];

export default function Masthead({ route, navigate, openTerminal }) {
  const [active, setActive] = useState(state.chapter);
  useEffect(() => bus.on('chapter', setActive), []);

  return (
    <header className="mast">
      <a
        href="/"
        className="mast__brand"
        onClick={(e) => {
          e.preventDefault();
          if (route !== 'home') navigate('/');
          else state.lenis?.scrollTo(0, { duration: 1.8 });
        }}
        aria-label="TRUSS ana sayfa"
      >
        <Mark size={20} />
        <span className="mast__word">TRUSS</span>
        <span className="mast__tag mono">Filo · İş Makinesi · Varlık Komuta</span>
      </a>
      {route === 'home' && (
        <nav className="mast__nav" aria-label="Bölümler">
          {NAV.map(([id, n, label], i) => (
            <a
              key={id}
              href={`#${id}`}
              className={active === i + 1 ? 'is-on' : ''}
              onClick={(e) => {
                e.preventDefault();
                scrollToId(id);
              }}
            >
              <span className="mono">{n}</span>
              {label}
            </a>
          ))}
        </nav>
      )}
      <div className="mast__act">
        <button type="button" className="btn btn--ghost mast__demo" onClick={() => openTerminal('DEMO')}>
          Demo talebi
        </button>
        <a
          href="/app"
          className="btn btn--ghost mast__app"
          onClick={(e) => {
            e.preventDefault();
            navigate('/app');
          }}
        >
          Komuta <span className="mono">/app</span>
        </a>
        <a
          href={route === 'login' ? '/' : '/login'}
          className="btn btn--bone mast__login"
          onClick={(e) => {
            e.preventDefault();
            navigate(route === 'login' ? '/' : '/login');
          }}
        >
          {route === 'login' ? '← Vitrin' : 'Sisteme giriş'}
          <span className="mono">{route === 'login' ? '/' : '/login'}</span>
        </a>
      </div>
    </header>
  );
}
