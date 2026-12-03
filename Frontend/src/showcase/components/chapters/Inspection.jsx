import { useEffect, useRef, useState } from 'react';
import { bus } from '../../lib/store.js';

const POINTS = [
  { id: 'lastik', label: 'Lastikler', x: 120, y: 214 },
  { id: 'fren', label: 'Fren Sistemi', x: 185, y: 214 },
  { id: 'aydinlatma', label: 'Aydınlatma', x: 266, y: 82 },
  { id: 'sivi', label: 'Sıvı / Sızıntı', x: 352, y: 92 },
  { id: 'kaporta', label: 'Kaporta / Cam', x: 236, y: 112 },
  { id: 'guvenlik', label: 'Güvenlik Ekipmanları', x: 120, y: 152 },
  { id: 'evrak', label: 'Evrak / Ruhsat', x: 205, y: 152 },
  { id: 'kabin', label: 'Kabin / Temizlik', x: 262, y: 176 },
];

let seq = 412;

/** FIG.03 — 8 maddeli dijital saha muayenesi → kasa fotoğrafı + otomatik arıza iş emri. */
export default function Inspection() {
  const [defects, setDefects] = useState(() => new Set(['sivi']));
  const [inject, setInject] = useState(false);
  const [steps, setSteps] = useState([]);
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const timers = useRef([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const toggle = (id) => {
    if (running) return;
    setDefects((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
    setResult(null);
    setSteps([]);
  };

  const run = () => {
    if (running) return;
    timers.current.forEach(clearTimeout);
    timers.current = [];
    const list = POINTS.filter((p) => defects.has(p.id));
    const wo = `İE-2026-${String(++seq).padStart(4, '0')}`;
    const plan = [
      { sql: '1/4 · Atomik veritabanı işlemi başlatıldı', kind: 'tx' },
      { sql: '2/4 · 8 maddeli muayene ve kasa fotoğrafı doğrulandı' },
      list.length
        ? { sql: `3/4 · Otomatik arıza iş emri (${wo}) oluşturuldu (${list.map((p) => p.label).join(', ')})`, fail: inject }
        : { sql: '3/4 · Kusursuz teslim muayenesi ve sayaç kronolojisi işlendi', fail: inject },
      { sql: '4/4 · İşlem bütünlüğü doğrulandı ve kalıcı olarak mühürlendi', kind: 'tx' },
    ];

    setRunning(true);
    setResult(null);
    setSteps([]);
    let failed = false;
    plan.forEach((st, i) => {
      timers.current.push(
        setTimeout(() => {
          if (failed) return;
          if (st.fail) {
            failed = true;
            setSteps((s) => [...s, { ...st, state: 'err', sql: `${st.sql}  ✕ bağlantı kesintisi` }]);
            timers.current.push(
              setTimeout(() => {
                setSteps((s) => [
                  ...s.map((x) => ({ ...x, state: x.state === 'err' ? 'err' : 'void' })),
                  { sql: 'GERİ ALINDI · Tüm adımlar atomik olarak iptal edildi', kind: 'tx', state: 'rb' },
                ]);
                setResult({ ok: false, text: 'Hiçbir kayıt yazılmadı · varlık durumu: AKTİF · yarım iş emri kalmadı' });
                setRunning(false);
              }, 420),
            );
            return;
          }
          setSteps((s) => [...s, { ...st, state: 'ok' }]);
          if (i === plan.length - 1) {
            setResult({
              ok: true,
              text: list.length ? `${wo} açıldı · ${list.length} kusur + kasa fotoğrafı · varlık: BAKIMDA` : 'Kusursuz 8 maddeli muayene · teslim kaydı tamamlandı',
            });
            if (list.length) bus.emit('defect', { x: -14 + Math.random() * 28 });
            setRunning(false);
          }
        }, 160 * (i + 1)),
      );
    });
  };

  return (
    <div className="ins">
      <svg className="ins__svg" viewBox="0 0 560 250" role="img" aria-label="Ekskavatör muayene noktaları şeması">
        <defs>
          <pattern id="ins-grid" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M20 0H0V20" fill="none" stroke="rgba(233,228,216,0.06)" />
          </pattern>
        </defs>
        <rect width="560" height="250" fill="url(#ins-grid)" />
        <g className="ins__draw">
          <rect x="58" y="196" width="262" height="40" rx="20" />
          {[82, 128, 174, 220, 266, 296].map((cx) => (
            <circle key={cx} cx={cx} cy="216" r={cx === 82 || cx === 296 ? 14 : 8} />
          ))}
          <path d="M84 196 V140 H118 V128 H200 V74 H272 L286 128 H300 L312 196" />
          <rect x="62" y="142" width="38" height="50" />
          <path d="M210 84 H262 L270 120 H210 Z" className="ins__glass" />
          <path d="M286 140 C320 112 350 70 392 52 L410 66 C368 88 336 128 306 162" />
          <path d="M392 52 L486 150 L470 162 L398 78" />
          <path d="M470 162 C468 186 486 212 520 212 L528 192 C508 194 494 178 488 156" />
          <line x1="306" y1="150" x2="380" y2="72" className="ins__cyl" />
          <line x1="404" y1="62" x2="476" y2="138" className="ins__cyl" />
          <line x1="40" y1="242" x2="540" y2="242" className="ins__ground" />
          <text x="40" y="22" className="ins__tag">EKS-07 · YAN GÖRÜNÜŞ · İADE MUAYENESİ</text>
          <text x="540" y="22" className="ins__tag" textAnchor="end">
            ÖLÇ. 1:120
          </text>
        </g>
        {POINTS.map((p, i) => {
          const on = defects.has(p.id);
          return (
            <g
              key={p.id}
              className={`ins__pt ${on ? 'is-def' : ''}`}
              onClick={() => toggle(p.id)}
              role="button"
              tabIndex={0}
              aria-pressed={on}
              aria-label={`${p.label}: ${on ? 'kusurlu' : 'uygun'}`}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle(p.id))}
            >
              <circle cx={p.x} cy={p.y} r="15" className="ins__hit" />
              <circle cx={p.x} cy={p.y} r="9" className="ins__ring" />
              <text x={p.x} y={p.y + 3.5} textAnchor="middle" className="ins__n">
                {i + 1}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="ins__grid">
        <ul className="ins__list mono">
          {POINTS.map((p, i) => (
            <li key={p.id} className={defects.has(p.id) ? 'is-def' : ''}>
              <button type="button" onClick={() => toggle(p.id)}>
                <span>{String(i + 1).padStart(2, '0')}</span>
                <span>{p.label}</span>
                <b>{defects.has(p.id) ? 'KUSUR' : 'UYGUN'}</b>
              </button>
            </li>
          ))}
        </ul>
        <div className="ins__tx">
          <ol className="ins__log mono" aria-live="polite">
            {steps.length === 0 && <li className="is-idle">Muayeneyi kapatınca işlem zinciri burada akar.</li>}
            {steps.map((s, i) => (
              <li key={i} className={`is-${s.state} ${s.kind === 'tx' ? 'is-tx' : ''}`}>
                {s.sql}
              </li>
            ))}
          </ol>
          {result && <div className={`ins__res mono ${result.ok ? 'is-ok' : 'is-bad'}`}>{result.text}</div>}
        </div>
      </div>
      <div className="ins__controls">
        <label className="chk mono">
          <input type="checkbox" checked={inject} onChange={(e) => setInject(e.target.checked)} />
          <span className="chk__box" aria-hidden="true" />
          Kesinti enjekte et (atomiklik testi)
        </label>
        <button type="button" className="btn btn--sodium" onClick={run} disabled={running}>
          MUAYENEYİ KAPAT →
        </button>
      </div>
    </div>
  );
}
