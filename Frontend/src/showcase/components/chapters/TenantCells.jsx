import { useEffect, useRef, useState } from 'react';
import { bus } from '../../lib/store.js';

const TENANTS = [
  { name: 'ORG·A', sessions: 14, v: 14, color: 'var(--sodium)' },
  { name: 'ORG·B', sessions: 18, v: 9, color: 'var(--bone)' },
  { name: 'ORG·C', sessions: 9, v: 22, color: 'var(--steel)' },
  { name: 'ORG·D', sessions: 16, v: 5, color: 'var(--ember)' },
];

const clock = () => {
  const d = new Date();
  return `${d.toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`;
};

/** FIG.01 — Kurum hücreleri + kullanıcı bazlı oturum sürümü kesici. */
export default function TenantCells() {
  const [sel, setSel] = useState(1);
  const [ver, setVer] = useState(() => TENANTS.map((t) => t.v));
  const [phase, setPhase] = useState([0, 0, 0, 0]);
  const [log, setLog] = useState(['[hazır] 4 bağımsız kurum · her sorgu kurum sınırında izole · çapraz erişim → 0 satır (404)']);
  const timers = useRef([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const seal = () => {
    const g = sel;
    if (phase[g] === 1) return;
    const old = ver[g];
    const t = TENANTS[g];
    setVer((v) => v.map((x, i) => (i === g ? x + 1 : x)));
    setPhase((p) => p.map((x, i) => (i === g ? 1 : x)));
    bus.emit('seal', { group: g });
    setLog((l) =>
      [`[${clock()}] ${t.name} oturum sürümü v${old} → v${old + 1} · hedef kullanıcı oturumları anında düşürüldü · diğer kurumlar etkilenmedi`, ...l].slice(0, 3),
    );
    timers.current.push(setTimeout(() => setPhase((p) => p.map((x, i) => (i === g ? 2 : x))), 2600));
    timers.current.push(
      setTimeout(() => {
        setPhase((p) => p.map((x, i) => (i === g ? 0 : x)));
        setLog((l) => [`[${clock()}] ${t.name} yeniden kimlik doğrulama tamamlandı · aktif sürüm v${old + 1}`, ...l].slice(0, 3));
      }, 4400),
    );
  };

  return (
    <div className="tc">
      <svg className="tc__svg" viewBox="0 0 560 262" role="img" aria-label="Dört kiracı hücresi, aralarında yalıtım duvarları ve oturum göstergeleri">
        <defs>
          <pattern id="tc-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="currentColor" strokeWidth="1.6" />
          </pattern>
        </defs>
        {TENANTS.map((t, g) => {
          const x0 = 8 + g * 138;
          const w = 124;
          const y = 22;
          const h = 214;
          const active = g === sel;
          return (
            <g key={t.name} className={`tc__cell ${active ? 'is-sel' : ''}`} onClick={() => setSel(g)} style={{ cursor: 'pointer' }}>
              <rect x={x0} y={y} width={w} height={h} className="tc__frame" />
              <line x1={x0} y1={y} x2={x0 + w} y2={y + h} className="tc__diag" />
              <line x1={x0 + w} y1={y} x2={x0} y2={y + h} className="tc__diag" />
              <rect x={x0 + 8} y={y + 9} width="7" height="7" fill={t.color} />
              <text x={x0 + 21} y={y + 16} className="tc__label">
                {t.name}
              </text>
              <rect x={x0 + 6} y={y + 28} width={w - 12} height={h - 62} className="tc__plate" />
              {Array.from({ length: t.sessions }, (_, i) => {
                const sx = x0 + 16 + (i % 4) * 26;
                const sy = y + 40 + Math.floor(i / 4) * 26;
                const p = phase[g];
                return (
                  <g key={i} className={`tc__s tc__s--${p}`} style={{ transitionDelay: `${i * 28}ms` }}>
                    <rect x={sx} y={sy} width="11" height="11" />
                    {p === 1 && (
                      <g className="tc__x">
                        <line x1={sx - 2} y1={sy - 2} x2={sx + 13} y2={sy + 13} />
                        <line x1={sx + 13} y1={sy - 2} x2={sx - 2} y2={sy + 13} />
                      </g>
                    )}
                  </g>
                );
              })}
              <text x={x0 + 8} y={y + h - 12} className="tc__tv">
                OTURUM SÜRÜMÜ
              </text>
              <text x={x0 + w - 8} y={y + h - 12} className="tc__tvn" textAnchor="end">
                v{ver[g]}
              </text>
              {g < 3 && <rect x={x0 + w + 2} y={y} width="10" height={h} className="tc__wall" fill="url(#tc-hatch)" />}
            </g>
          );
        })}
        <g className="tc__probe">
          <circle cx="70" cy="250" r="3.5" />
          <line x1="70" y1="250" x2="58" y2="250" />
        </g>
        <text x="146" y="256" className="tc__deny" textAnchor="end">
          404
        </text>
      </svg>

      <div className="tc__controls">
        <div className="seg" role="radiogroup" aria-label="Kurum seç">
          {TENANTS.map((t, g) => (
            <button key={t.name} type="button" role="radio" aria-checked={sel === g} className={sel === g ? 'is-on' : ''} onClick={() => setSel(g)}>
              {t.name.slice(-1)}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn--sodium" onClick={seal} disabled={phase[sel] === 1}>
          OTURUMU YENİLE <span className="btn__sub">anlık iptal</span>
        </button>
      </div>
      <ol className="fig__log mono" aria-live="polite">
        {log.map((l, i) => (
          <li key={l + i}>{l}</li>
        ))}
      </ol>
    </div>
  );
}
