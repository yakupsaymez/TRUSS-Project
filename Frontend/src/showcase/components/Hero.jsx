import { useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { KTitle } from './kinetic.jsx';
import { state, scrollToId } from '../lib/store.js';
import { TRUSS } from '../gl/truss.js';

gsap.registerPlugin(ScrollTrigger);

export default function Hero({ openTerminal, navigate }) {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    const ctx = gsap.context(() => {
      if (state.reducedMotion) return;
      const chars = root.querySelectorAll('.k-ch');
      gsap
        .timeline({ delay: 0.5 })
        .from(chars, { yPercent: 118, rotate: 4, duration: 1.3, stagger: 0.045, ease: 'power4.out' })
        .from(root.querySelectorAll('[data-h="in"]'), { opacity: 0, y: 24, duration: 0.9, stagger: 0.09, ease: 'power3.out' }, 0.7)
        .from(root.querySelector('.hero__rule'), { scaleX: 0, transformOrigin: '0 50%', duration: 1.6, ease: 'power3.inOut' }, 0.3);

      gsap
        .timeline({ scrollTrigger: { trigger: root, start: 'top top', end: 'bottom top', scrub: 0.7 } })
        .to(root.querySelector('.hero__title'), { yPercent: -28, letterSpacing: '0.04em', ease: 'none' }, 0)
        .to(root.querySelector('.hero__inner'), { opacity: 0, ease: 'none' }, 0.25);
    }, root);
    return () => ctx.revert();
  }, []);

  return (
    <section className="hero" id="yapi" data-story="0" ref={ref} aria-labelledby="hero-t">
      <div className="hero__pin">
        <div className="hero__inner">
          <div className="hero__top">
            <p className="hero__kicker mono" data-h="in">
              <span className="dot" /> TRUSS / B2B FİLO · İŞ MAKİNESİ · VARLIK KOMUTA PLATFORMU
            </p>
            <dl className="hero__spec mono" data-h="in">
              <div>
                <dt>AÇIKLIK</dt>
                <dd>{TRUSS.LEN.toFixed(1)} m</dd>
              </div>
              <div>
                <dt>GÖZ</dt>
                <dd>{TRUSS.BAYS}</dd>
              </div>
              <div>
                <dt>MODÜL</dt>
                <dd>04</dd>
              </div>
              <div>
                <dt>KORDON</dt>
                <dd>03</dd>
              </div>
            </dl>
          </div>

          <div className="hero__main">
            <div id="hero-t">
              <KTitle as="h1" lines={['TÜM FİLO,', 'TEK KAFES.']} variant="hero" className="hero__title" />
            </div>
            <div className="hero__rule" />
            <div className="hero__aside">
              <p className="hero__serif serif" data-h="in">
                Yüzlerce araç ve iş makinesi, <em>yük taşıyan</em> tek bir mühendislik omurgasında.
              </p>
              <p className="hero__lead" data-h="in">
                TRUSS; filonuzu, iş makinelerinizi ve sahadaki her varlığı tek merkezden yönetir. Kiracı izolasyonunu, sayaç fiziğini, zimmet zincirini ve belge
                mühürlerini birbirine kaynaklı tutar.
              </p>
              <div className="hero__cta" data-h="in">
                <button type="button" className="btn btn--sodium btn--lg" onClick={() => openTerminal('DEMO')}>
                  Teknik demo talep et <span aria-hidden="true">→</span>
                </button>
                <a
                  href="/login"
                  className="btn btn--ghost btn--lg"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/login');
                  }}
                >
                  Sisteme giriş <span className="mono">/login</span>
                </a>
              </div>
            </div>
          </div>

          <div className="hero__foot mono" data-h="in">
            <button type="button" className="hero__scroll" onClick={() => scrollToId('izolasyon')}>
              <span className="hero__scroll-bar" /> KAYDIR — YAPIYI YÜKLE
            </button>
            <span className="hero__hint">İMLEÇ = YÜK KONUMU · BASILI TUT = TEKİL YÜK · KAYDIRMA HIZI = DİNAMİK YÜK</span>
          </div>
        </div>
      </div>
    </section>
  );
}
