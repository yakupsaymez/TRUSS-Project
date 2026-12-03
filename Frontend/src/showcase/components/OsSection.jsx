import { useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { KTitle } from './kinetic.jsx';
import Cockpit from './os/Cockpit.jsx';
import { state } from '../lib/store.js';

gsap.registerPlugin(ScrollTrigger);

export default function OsSection() {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || state.reducedMotion) return undefined;
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ scrollTrigger: { trigger: root, start: 'top 80%', end: 'top 10%', scrub: 0.7 } });
      tl.from(root.querySelectorAll('.k-ln'), { yPercent: 120, skewY: 7, stagger: 0.2, ease: 'power3.out' }, 0)
        .from(root.querySelectorAll('[data-k="meta"]'), { opacity: 0, x: -30, stagger: 0.1 }, 0.1)
        .fromTo(root.querySelector('.ck'), { opacity: 0, y: 80, clipPath: 'inset(0% 0% 100% 0%)' }, { opacity: 1, y: 0, clipPath: 'inset(0% 0% 0% 0%)', ease: 'power2.out' }, 0.25);
    }, root);
    return () => ctx.revert();
  }, []);

  return (
    <section className="os" id="os" data-story="5" ref={ref} aria-labelledby="os-t">
      <div className="os__head">
        <div className="chapter__index mono" data-k="meta">
          <span className="chapter__idx">05</span>
          <span className="chapter__of">// 05</span>
          <span className="chapter__rule" />
          <span>TRUSS OS — YENİ NESİL KOMUTA ARAYÜZÜ VİZYONU</span>
        </div>
        <div className="os__titlewrap" id="os-t">
          <KTitle lines={['TRUSS', 'OS']} variant="wipe" className="os__title" />
          <div className="os__copy" data-k="meta">
            <p className="serif os__serif">Sıradan bir yönetim paneli değil; canlı bir yük haritası.</p>
            <p>
              Varlıklar düğüm, sahalar modül, iş emirleri ileri akan bir zincir, belgeler bitişe yaklaşan yörüngeler. Fare ile ya da tamamen klavyeden —
              <kbd>1</kbd>–<kbd>4</kbd> mod, <kbd>/</kbd> komut satırı.
            </p>
          </div>
        </div>
      </div>
      <Cockpit />
    </section>
  );
}
