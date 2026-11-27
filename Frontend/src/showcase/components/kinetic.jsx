import { mulberry32 } from '../lib/rand.js';


function Reel({ ch, seed }) {
  const r = mulberry32(seed + 11);
  const glyphs = Array.from({ length: 6 }, () => '0123456789'[Math.floor(r() * 10)]);
  return (
    <span className="k-reel">
      <span className="k-strip">
        {glyphs.map((g, i) => (
          <span key={i}>{g}</span>
        ))}
        <span>{ch}</span>
      </span>
    </span>
  );
}

/** Kinetik başlık: her harf ayrı katman; varyanta göre makara, tarama, şifre çözme vb. */
export function KTitle({ lines, variant, as: Tag = 'h2', className = '' }) {
  return (
    <Tag className={`k-title k-title--${variant} ${className}`} aria-label={lines.join(' ')}>
      {variant === 'scan' && <span className="k-scanline" aria-hidden="true" />}
      {lines.map((ln, li) => (
        <span className="k-ln" key={li} aria-hidden="true">
          {[...ln].map((ch, i) => {
            if (ch === ' ') return <span className="k-sp" key={i}> </span>;
            if (variant === 'odometer') return <Reel ch={ch} seed={li * 31 + i} key={i} />;
            return (
              <span className="k-ch" data-ch={ch} key={i}>
                {ch}
              </span>
            );
          })}
        </span>
      ))}
    </Tag>
  );
}

