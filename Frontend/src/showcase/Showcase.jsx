import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Lenis from 'lenis';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import useAuthStore from '@/store/useAuthStore';
import './styles.css';
import { createStage } from './gl/Stage.js';
import { state, measureSections } from './lib/store.js';
import Hud from './components/Hud.jsx';
import Masthead from './components/Masthead.jsx';
import Hero from './components/Hero.jsx';
import Chapter from './components/Chapter.jsx';
import TenantCells from './components/chapters/TenantCells.jsx';
import ChronoChart from './components/chapters/ChronoChart.jsx';
import Inspection from './components/chapters/Inspection.jsx';
import VaultSigner from './components/chapters/VaultSigner.jsx';
import OsSection from './components/OsSection.jsx';
import Finale from './components/Finale.jsx';
import Terminal from './components/Terminal.jsx';

gsap.registerPlugin(ScrollTrigger);

const SHUTTER = { login: '/login · OTURUM ÇEKİRDEĞİ', home: '/ · VİTRİN', app: '/app · KOMUTA PANELİ' };
const targetOf = (to) => {
  const p = String(to || '/').split('?')[0].replace(/\/+$/, '') || '/';
  return p === '/login' ? 'login' : p === '/app' || p.startsWith('/app/') ? 'app' : 'home';
};

/**
 * `/` vitrin kabuğu: WebGL Stage + Lenis + GSAP yalnız bu lazy chunk içinde yaşar.
 * `/login` veya `/app/*` rotasına geçişte bileşen sökülür → RAF iptal, GPU kaynakları dispose,
 * lenis.destroy(), ScrollTrigger örnekleri ve html/body kaydırma kilitleri sıfırlanır.
 */
export default function Showcase({ navigate: navigateProp }) {
  const routerNavigate = useNavigate();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token);
  const canvasRef = useRef(null);
  const shutterRef = useRef(null);
  const route = 'home';
  const [term, setTerm] = useState({ open: false, tab: 'DEMO' });

  const nav = navigateProp || routerNavigate;

  useEffect(() => {
    const stage = createStage(canvasRef.current);
    return () => {
      stage?.dispose();
    };
  }, []);

  useEffect(() => {
    const lenis = new Lenis({ lerp: 0.085, wheelMultiplier: 0.95, touchMultiplier: 1.15 });
    state.lenis = lenis;
    lenis.on('scroll', (e) => {
      state.velocity = e.velocity;
      ScrollTrigger.update();
    });
    const tick = (t) => lenis.raf(t * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
      state.lenis = null;
    };
  }, []);

  useLayoutEffect(() => {
    state.route = route;
    window.scrollTo(0, 0);
    state.lenis?.scrollTo(0, { immediate: true, force: true });
    const remeasure = () => {
      measureSections();
      ScrollTrigger.refresh();
    };
    const ro = new ResizeObserver(() => measureSections());
    ro.observe(document.body);
    const rafId = requestAnimationFrame(remeasure);
    document.fonts?.ready?.then(remeasure);
    window.addEventListener('resize', measureSections);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', measureSections);
    };
  }, [route]);

  useEffect(() => {
    const shutterEl = shutterRef.current;
    return () => {
      if (shutterEl) gsap.killTweensOf(shutterEl);
      ScrollTrigger.getAll().forEach((t) => t.kill());
      const html = document.documentElement;
      html.classList.remove('lenis', 'lenis-smooth', 'lenis-stopped', 'lenis-scrolling', 'no-webgl');
      [html, document.body].forEach((el) => {
        el.style.removeProperty('overflow');
        el.style.removeProperty('overflow-x');
        el.style.removeProperty('overflow-y');
        el.style.removeProperty('height');
      });
      state.velocity = 0;
      state.tops = [];
      state.hud = null;
    };
  }, []);

  const go = useCallback(
    (to) => {
      const hasSession = Boolean(isAuthenticated || token || localStorage.getItem('token'));
      const rawNext = targetOf(to);
      const resolvedTo = rawNext === 'login' && hasSession ? '/app' : to;
      const next = targetOf(resolvedTo);
      if (next === route && !String(resolvedTo).includes('?')) return;
      const el = shutterRef.current;
      setTerm((t) => ({ ...t, open: false }));
      const swap = () => nav(resolvedTo);
      if (!el || state.reducedMotion) {
        swap();
        return;
      }
      const pathEl = el.querySelector('.shutter__path');
      if (pathEl) pathEl.textContent = SHUTTER[next];
      const tl = gsap
        .timeline()
        .set(el, { display: 'flex', transformOrigin: '50% 100%' })
        .fromTo(el, { scaleY: 0 }, { scaleY: 1, duration: 0.55, ease: 'power4.inOut' })
        .add(swap);
      if (next !== 'home') return;
      tl.set(el, { transformOrigin: '50% 0%' }, '+=0.15')
        .to(el, { scaleY: 0, duration: 0.6, ease: 'power4.inOut' })
        .set(el, { display: 'none' });
    },
    [route, nav, isAuthenticated, token],
  );

  const openTerminal = useCallback((tab = 'DEMO') => setTerm({ open: true, tab }), []);

  return (
    <>
      <canvas ref={canvasRef} className="gl" aria-hidden="true" />
      <div className="gl-fallback" aria-hidden="true" />
      <Hud route={route} />
      <Masthead route={route} navigate={go} openTerminal={openTerminal} />
      <main className="page">
        <Hero openTerminal={openTerminal} navigate={go} />
        <Chapter
          id="izolasyon"
          story={1}
          index="01"
          code="ÇOKLU-KİRACI KRİPTOGRAFİK İZOLASYON"
          lines={['SIFIR', 'SIZINTI.']}
          variant="split"
          serif="Her organizasyon kendi modülünde; aralarında yük aktaran tek bir bulon bile yok."
          body={
            <>
              Her kayıt organizasyon kimliğine bağlanır; sorgu katmanı başka bir kiracının satırını göremez, tahmin edemez, birleştiremez. Bir anahtar şüpheli
              hale geldiğinde tek darbe yeter: <code>token_version</code> artar ve o organizasyondaki bütün oturumlar ile yetkiler aynı anda mühürlenir.
            </>
          }
          specs={['org_id kapsamı her sorguda zorunlu', 'token_version ile anlık oturum + yetki iptali', 'Çapraz kiracı erişimi → 403, iz kaydıyla']}
          figCode="FIG.01 — KİRACI HÜCRELERİ / YETKİ KESİCİ"
          fig={<TenantCells />}
        />
        <Chapter
          id="kronoloji"
          story={2}
          index="02"
          code="KRONOLOJİK SAYAÇ FİZİĞİ + TCO ANOMALİ MOTORU"
          side="right"
          lines={['ZAMAN', 'GERİ AKMAZ.']}
          variant="odometer"
          serif="KM ve SMH sayaçları fizik kurallarına tabidir — tabloya değil."
          body={
            <>
              Geriye dönük, geçmiş tarihli ya da fiziksel olarak imkânsız artış gösteren her okuma reddedilir. Geçerli okumalar parça ömrünü ve yakıt/maliyet
              eğrisini besler; TCO anomali motoru sapmayı fatura gelmeden işaretler.
            </>
          }
          specs={['Monoton kronoloji kilidi (KM · SMH)', 'Günlük fiziksel artış sınırı', 'Parça ömrü + yakıt sapması tespiti']}
          figCode="FIG.02 — SAYAÇ KRONOLOJİSİ / TCO"
          fig={<ChronoChart />}
        />
        <Chapter
          id="zimmet"
          story={3}
          index="03"
          code="DİJİTAL ZİMMET MUAYENESİ → ATOMİK İŞ EMRİ"
          lines={['KUSUR', 'BEKLEMEZ.']}
          variant="scan"
          serif="Sahada işaretlenen kusur, atölyeye aynı işlemde ulaşır."
          body={
            <>
              Teslim ya da iade muayenesinde işaretlenen kusur; arıza kaydına, iş emrine ve varlık durumuna tek bir veritabanı işleminde dönüşür. Ya zincirin
              tamamı yazılır ya hiçbiri — yarım iş emri, sahipsiz arıza kalmaz.
            </>
          }
          specs={['Teslim / iade muayenesi, fotoğraf + imza', 'Kusur → arıza → iş emri: tek işlem', 'Kesintide tam geri alma (ROLLBACK)']}
          figCode="FIG.03 — MUAYENE / İŞLEM ZİNCİRİ"
          fig={<Inspection />}
        />
        <Chapter
          id="kasa"
          story={4}
          index="04"
          code="İMZALI BELGE KASASI + PROAKTİF UYUMLULUK"
          side="right"
          lines={['MÜHÜRLÜ.', 'SÜRELİ.']}
          variant="decrypt"
          serif="Belgeye erişim bir imzadır; imza bozulursa kapı açılmaz."
          body={
            <>
              Ruhsat, muayene, sigorta ve operatör belgeleri S3 SigV4 / HMAC imzalı, süreli bağlantılarla sunulur. Bitiş tarihleri takvim günü olarak
              tutulur — saat dilimi kayması hiçbir belgeyi bir gün erken ya da geç düşürmez.
            </>
          }
          specs={['SigV4 ön-imzalı, süreli erişim', 'Kurcalanan istek → 403', 'Saat dilimi kaymasız bitiş takibi']}
          figCode="FIG.04 — SIGV4 ZİNCİRİ / SAAT DİLİMİ"
          fig={<VaultSigner />}
        />
        <OsSection />
        <Finale openTerminal={openTerminal} navigate={go} />
      </main>
      <Terminal term={term} setTerm={setTerm} navigate={go} />
      <div className="shutter" ref={shutterRef} aria-hidden="true">
        <span className="shutter__mark">TRUSS</span>
        <span className="shutter__path mono">/login</span>
      </div>
    </>
  );
}
