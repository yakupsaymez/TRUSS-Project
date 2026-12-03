import { useRef } from 'react';
import { KTitle } from './kinetic.jsx';
import { useChapterMotion } from './motion.js';

/** Ortak bölüm iskeleti: İsviçre ızgarası + teknik künye + kinetik başlık + canlı figür. */
export default function Chapter({ id, story, index, code, lines, variant, serif, body, specs, fig, figCode, side = 'left' }) {
  const ref = useRef(null);
  useChapterMotion(ref, variant);
  return (
    <section className={`chapter chapter--${side}`} id={id} data-story={story} ref={ref} aria-labelledby={`${id}-t`}>
      <div className="chapter__pin">
        <div className="chapter__ghost" aria-hidden="true">
          {index}
        </div>
        <div className="chapter__inner">
          <header className="chapter__head">
            <div className="chapter__index mono" data-k="meta">
              <span className="chapter__idx">{index}</span>
              <span className="chapter__of">// 05</span>
              <span className="chapter__rule" />
              <span>{code}</span>
            </div>
            <div id={`${id}-t`}>
              <KTitle lines={lines} variant={variant} />
            </div>
            <p className="chapter__serif serif" data-k="meta">
              {serif}
            </p>
          </header>
          <div className="chapter__body" data-k="body">
            <p>{body}</p>
            <ul className="chapter__specs mono">
              {specs.map((s, i) => (
                <li key={i}>
                  <span className="chapter__spec-n">{String(i + 1).padStart(2, '0')}</span>
                  {s}
                </li>
              ))}
            </ul>
          </div>
          <figure className="fig chapter__fig" data-k="fig">
            <figcaption className="fig__cap mono">
              <span>{figCode}</span>
              <span className="fig__live">
                <i /> İNTERAKTİF MİMARİ ÖNİZLEME
              </span>
            </figcaption>
            {fig}
          </figure>
        </div>
      </div>
    </section>
  );
}
