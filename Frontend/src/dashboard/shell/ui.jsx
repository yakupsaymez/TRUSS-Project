import { useEffect, useRef, useState } from 'react';
import { useDash } from './context.js';
import { money, FIN_MASK, FIN_LOCK } from '../data/format.js';

const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const GLYPHS = '0123456789ABCDEF#%&@$/';

/** Panel: Homepage .fig (FIG.02) malzemesi + sodyum köşe L-kancaları + mekanik cetvel şeridi. */
export function Panel({ code, title, sub, actions, children, className = '', bodyClass = '', id }) {
  return (
    <section className={`dx-panel panel ${className}`.trim()} id={id}>
      <header className="dx-ph">
        <div className="dx-ph__t">
          <span className="dx-code">{code}</span>
          <h2 className="dx-ph__h">{title}</h2>
          {sub && <p className="dx-ph__sub">{sub}</p>}
        </div>
        {actions && <div className="dx-ph__a">{actions}</div>}
      </header>
      <div className="dx-ruler" aria-hidden="true" />
      <div className={`dx-pb ${bodyClass}`}>{children}</div>
    </section>
  );
}

export function Seg({ value, onChange, options, label, className = '' }) {
  return (
    <div className={`dx-seg ${className}`} role="group" aria-label={label}>
      {options.map(([v, l, disabled]) => (
        <button key={v} type="button" className={value === v ? 'is-on' : ''} aria-pressed={value === v} disabled={disabled} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function Tag({ tone = 'mute', children, title }) {
  return (
    <span className={`dx-tag dx-tag--${tone}`} title={title}>
      {children}
    </span>
  );
}

/**
 * Para birimi okuması. hasFinanceAccess=false iken değer DOM'a hiç yazılmaz:
 * kısa bir kriptografik karıştırma darbesi → deterministik "₺ ••••·•• // FİNANS KİLİTLİ" mührü.
 */
export function Money({ v, compact = false, digits = 0, className = '' }) {
  const { finance } = useDash();
  const [scr, setScr] = useState(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    if (reduced) return undefined;
    let n = 0;
    const len = 7 + Math.floor(Math.random() * 3);
    const id = setInterval(() => {
      n++;
      if (n > 9) {
        clearInterval(id);
        setScr(null);
        return;
      }
      setScr(Array.from({ length: len }, () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)]).join(''));
    }, 34);
    return () => clearInterval(id);
  }, [finance]);
  if (scr) return <span className={`dx-money is-scr ${className}`} aria-hidden="true">{scr}</span>;
  if (!finance)
    return (
      <span className={`dx-money is-lock ${className}`} title={`Finansal maliyet görünümü kilitli · ${FIN_MASK} ${FIN_LOCK}`} aria-label="Finans kilitli">
        {FIN_MASK}
        {!compact && <small> {FIN_LOCK}</small>}
      </span>
    );
  return <span className={`dx-money ${className}`}>{money(v, { compact, digits })}</span>;
}

export function Delta({ v, invert = false, warnAt = null }) {
  if (v == null || !Number.isFinite(v)) return <span className="dx-delta">—</span>;
  const up = v > 0;
  const hot = warnAt != null && (invert ? -v : v) > warnAt;
  return (
    <span className={`dx-delta ${hot ? 'is-hot' : ''}`}>
      <i aria-hidden="true">{up ? '▲' : v < 0 ? '▼' : '■'}</i>
      {Math.abs(v).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
    </span>
  );
}

export function ViewHead({ idx, kicker, title, serif, meta }) {
  return (
    <header className="dx-vh">
      <div className="dx-vh__l">
        <p className="dx-vh__k">
          <b>{idx}</b>
          <span>{kicker}</span>
        </p>
        <h1 className="dx-vh__t">{title}</h1>
        {serif && <p className="dx-vh__s">{serif}</p>}
      </div>
      {meta && <div className="dx-vh__m">{meta}</div>}
    </header>
  );
}

export function Field({ label, error, children, className = '' }) {
  return (
    <label className={`dx-field ${error ? 'is-err' : ''} ${className}`}>
      <span className="dx-field__l">{label}</span>
      {children}
      {error && <em className="dx-field__e">{error}</em>}
    </label>
  );
}

export function Locked({ children = 'FİNANS KİLİTLİ' }) {
  return <span className="dx-locked">{children}</span>;
}

export function Switch({ on, onChange, label, disabled = false, hot = false }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`dx-switch ${on ? 'is-on' : ''} ${hot ? 'is-hot' : ''}`} onClick={() => onChange(!on)}>
      <i aria-hidden="true" />
    </button>
  );
}

/** Tek tık kopyalama (künye, iletişim, referans kodu). */
export function Copy({ text, label = 'Kopyala' }) {
  const { toast } = useDash();
  const run = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ status: 200, code: 'KOPYALANDI', message: text });
    } catch {
      toast({ status: 0, code: 'PANO_ERISIMI_YOK', message: 'Tarayıcı pano erişimine izin vermedi' });
    }
  };
  return (
    <button type="button" className="dx-copy" onClick={run} aria-label={`${label}: ${text}`} title={label}>
      ⧉
    </button>
  );
}

/** Yetki dışı yüzey mühürü (403). */
export function Forbidden({ perm, children }) {
  return (
    <div className="dx-forbid" role="alert">
      <b>403 · YETKI_YOK</b>
      <code>{perm}</code>
      <p>{children}</p>
    </div>
  );
}
