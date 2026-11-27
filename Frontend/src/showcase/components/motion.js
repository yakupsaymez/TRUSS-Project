import { useLayoutEffect } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { mulberry32 } from '../lib/rand.js';
import { state } from '../lib/store.js';

gsap.registerPlugin(ScrollTrigger);

const GLYPHS = '0123456789ABCDEF#%/<>=+';

/**
 * Bölüm koreografisi. Masaüstünde bölüm sabitlenir (sticky) ve zaman çizelgesi
 * kaydırmaya scrub edilir: 0–3 giriş · 3–8.8 tutma + varyant hareketi · 8.8–10 çıkış.
 */
export function useChapterMotion(ref, variant) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || state.reducedMotion) return undefined;
    const ctx = gsap.context(() => {
      const mm = gsap.matchMedia();
      mm.add({ desk: '(min-width: 861px)', mob: '(max-width: 860px)' }, (c) => {
        const desk = c.conditions.desk;
        const tl = gsap.timeline({
          defaults: { ease: 'none' },
          scrollTrigger: desk
            ? { trigger: root, start: 'top 75%', end: 'bottom bottom', scrub: 0.8 }
            : { trigger: root, start: 'top 88%', end: 'top 20%', scrub: 0.6 },
        });
        const title = root.querySelector('.k-title');
        const chars = [...root.querySelectorAll('.k-title .k-ch')];

        if (variant === 'split') {
          tl.from(chars, { yPercent: 115, rotate: 6, duration: 1.4, stagger: 0.06, ease: 'power3.out' }, 0.2);
        } else if (variant === 'odometer') {
          tl.fromTo(
            root.querySelectorAll('.k-strip'),
            { yPercent: 0 },
            { yPercent: (-100 * 6) / 7, duration: 1.8, stagger: 0.07, ease: 'power2.out' },
            0.1,
          );
        } else if (variant === 'scan') {
          tl.fromTo(title, { clipPath: 'inset(0% 0% 100% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 2.2 }, 0.2);
          tl.fromTo(root.querySelector('.k-scanline'), { top: '0%', opacity: 1 }, { top: '100%', duration: 2.2 }, 0.2);
          tl.to(root.querySelector('.k-scanline'), { opacity: 0, duration: 0.3 }, 2.4);
        } else if (variant === 'decrypt') {
          const proxy = { p: 0 };
          const n = chars.length;
          const r = mulberry32(5);
          const noise = chars.map(() => GLYPHS[Math.floor(r() * GLYPHS.length)]);
          const paint = () => {
            chars.forEach((el, i) => {
              const th = (i / n) * 0.8;
              const out = proxy.p > th + 0.2 ? el.dataset.ch : proxy.p > th ? noise[(i + Math.floor(proxy.p * 40)) % n] : '·';
              if (el.textContent !== out) el.textContent = out;
            });
          };
          paint();
          tl.to(proxy, { p: 1, duration: 2.4, onUpdate: paint }, 0.1);
        } else if (variant === 'wipe') {
          tl.from(root.querySelectorAll('.k-ln'), { yPercent: 120, skewY: 7, duration: 1.6, stagger: 0.25, ease: 'power3.out' }, 0.1);
        }

        tl.from(root.querySelectorAll('[data-k="meta"]'), { opacity: 0, x: -24, duration: 0.8, stagger: 0.1 }, 0);
        tl.from(root.querySelectorAll('[data-k="body"] > *'), { opacity: 0, y: 28, duration: 1, stagger: 0.18 }, 1.0);
        const fig = root.querySelector('[data-k="fig"]');
        if (fig) {
          tl.fromTo(
            fig,
            { opacity: 0, y: 50, clipPath: 'inset(0% 0% 100% 0%)' },
            { opacity: 1, y: 0, clipPath: 'inset(0% 0% 0% 0%)', duration: 1.6, ease: 'power2.out' },
            0.8,
          );
        }

        if (desk) {
          const ghost = root.querySelector('.chapter__ghost');
          if (ghost) tl.fromTo(ghost, { yPercent: 35 }, { yPercent: -35, duration: 10 }, 0);
          if (variant === 'split') {
            const lines = [...root.querySelectorAll('.k-ln')];
            const fs = parseFloat(getComputedStyle(title).fontSize) || 100;
            lines.forEach((ln) => {
              const cs = [...ln.querySelectorAll('.k-ch')];
              cs.forEach((el, i) => {
                const g = Math.floor((i * 4) / cs.length);
                tl.to(el, { x: (g - 1.5) * fs * 0.1, duration: 1.6, ease: 'power2.inOut' }, 3.6);
              });
            });
          }
          const inner = root.querySelector('.chapter__inner');
          if (inner) tl.to(inner, { opacity: 0, y: -50, duration: 1.1 }, 8.9);
          tl.set({}, {}, 10);
        }
      });
    }, root);
    return () => ctx.revert();
  }, [ref, variant]);
}
