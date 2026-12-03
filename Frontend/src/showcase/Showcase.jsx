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

const SHUTTER = { login: 'KURUMSAL OTURUM MERKEZİ', home: 'TRUSS VİTRİN', app: 'KOMUTA PANELİ' };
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
          code="ÇOK KİRACILI KURUMSAL İZOLASYON"
          lines={['SIFIR', 'SIZINTI.']}
          variant="split"
          serif="Her organizasyon kendi modülünde; aralarında yük aktaran tek bir bulon bile yok."
          body={
            <>
              Her kayıt kurum kimliğine kilitlenir; sorgu katmanı başka bir kurumun satırını asla döndürmez (0 satır / 404). Parola sıfırlama, rol değişimi veya
              hesap pasife alma anında ilgili kullanıcının oturum sürümü yükseltilir ve açık oturumları derhal düşürülür.
            </>
          }
          specs={['Her sorguda zorunlu kurum kapsamı izolasyonu', 'Kullanıcı bazlı anlık oturum sürümü iptali', 'Çapraz kiracı erişimi → 0 satır / 404 izolasyonu']}
          figCode="FIG.01 — KURUM HÜCRELERİ / OTURUM KESİCİ"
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
              Geriye dönük sayaç okumaları (422 SAYAC_KRONOLOJİ İHLALİ) reddedilir; olağan dışı günlük sıçramalar (1500 KM / 24 SMH) yüksek artış uyarısıyla
              işaretlenir. Geçerli okumalar parça ömrünü ve yakıt/maliyet eğrisini besler; TCO anomali motoru sapmayı fatura gelmeden işaretler.
            </>
          }
          specs={['Monoton kronoloji kilidi (KM · SMH)', 'Yüksek günlük artış uyarısı (1500 KM / 24 SMH)', 'Parça ömrü + yakıt sapması tespiti']}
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
              Teslim alma veya teslim etme anındaki 8 maddeli saha muayenesinde işaretlenen kusur; kasa fotoğrafı kanıtı ve otomatik arıza iş emriyle tek
              veritabanı işleminde kaydedilir. Ya zincirin tamamı yazılır ya hiçbiri — yarım iş emri, sahipsiz arıza kalmaz.
            </>
          }
          specs={['8 maddeli muayene + kasa fotoğrafı + otomatik arıza iş emri', 'Kusur → muayene kaydı → iş emri: tek atomik işlem', 'Kesintide tam geri alma (veritabanı bütünlüğü)']}
          figCode="FIG.03 — 8 MADDELİ MUAYENE / İŞLEM ZİNCİRİ"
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
              Muayene, Trafik Sigortası ve Kasko vadeleri takvim günü kesinliğiyle izlenir; kasa belgeleri 5 dakikalık (300 sn) kriptografik imzalı bağlantılarla
              sunulur. Saat dilimi farkı hiçbir yasal vadeyi bir gün erken veya geç düşürmez.
            </>
          }
          specs={['5 dk (300 sn) süreli kriptografik kasa erişimi', 'Muayene · Trafik Sigortası · Kasko vade takibi', 'Saat dilimi kaymasız takvim günü kesinliği']}
          figCode="FIG.04 — KASA İMZA ZİNCİRİ / TAKVİM GÜNÜ"
          fig={<VaultSigner />}
        />
        <OsSection />
        <Finale openTerminal={openTerminal} navigate={go} />
      </main>
      <Terminal term={term} setTerm={setTerm} navigate={go} />
      <div className="shutter" ref={shutterRef} aria-hidden="true">
        <span className="shutter__mark">TRUSS</span>
        <span className="shutter__path mono">GİRİŞ</span>
      </div>
    </>
  );
}
