import { useEffect, useMemo, useRef, useState } from 'react';
import useOverlayStack from '@/hooks/useOverlayStack';
import Mark from '../../components/Mark.jsx';
import { useDash, VIEWS } from './context.js';
import { can, canManageFuel, scopeAssets } from '../data/rbac.js';
import { useStore } from '../data/store.js';
import { assetLabel } from '../data/derive.js';
import { scopeTickets } from '../data/requests.js';
import { markNotificationReadLive, markAllNotificationsReadLive } from '../data/useCommandMutations.js';
import { fold } from '../../lib/rand.js';

/** Sol mekanik ray (mobilde alt sekme şeridi). */
export function Rail({ openTickets }) {
  const { view, go, navigate, user, role, openDevFeedback } = useDash();
  const isDriver = user?.rol === 'DRIVER' || role?.rol === 'DRIVER';
  const visibleViews = isDriver ? VIEWS.filter((v) => v.key !== 'ekip') : VIEWS;
  useEffect(() => { if (isDriver && (view.key === 'ekip' || view.key === 'team')) go(''); }, [isDriver, view.key, go]);
  return (
    <nav className="dx-rail db-rail" aria-label="Komuta görünümleri">
      <a
        href="/app"
        className="dx-rail__brand brand"
        aria-label="TRUSS komuta paneli"
        onClick={(e) => {
          e.preventDefault();
          go('');
        }}
      >
        <Mark size={20} />
        <span className="dx-rail__word">TRUSS</span>
      </a>
      <ul className="dx-rail__list">
        {visibleViews.map((v) => (
          <li key={v.idx}>
            <a
              href={v.key ? `/app/${v.key}` : '/app'}
              className={`dx-rail__i ${view.key === v.key ? 'is-on' : ''}`}
              aria-current={view.key === v.key ? 'page' : undefined}
              title={v.ad}
              onClick={(e) => {
                e.preventDefault();
                go(v.key);
              }}
            >
              <b>{v.idx}</b>
              <span>{v.kisa}</span>
              {v.key === 'talepler' && openTickets > 0 && <em aria-label={`${openTickets} açık talep`}>{openTickets}</em>}
            </a>
          </li>
        ))}
      </ul>
      <div className="dx-rail__foot">
        <button
          type="button"
          className="dx-rail__x"
          style={{ height: 32, fontSize: '9px' }}
          onClick={() => openDevFeedback?.()}
          data-testid="btn-rail-dev-feedback"
        >
          <span>Geliştiriciye Bildir</span>
        </button>
        <a
          href="/kvkk"
          className="dx-rail__x"
          style={{ height: 30, fontSize: '9px' }}
          onClick={(e) => {
            e.preventDefault();
            navigate('/kvkk');
          }}
        >
          <span>6698 KVKK</span>
        </a>
        <a
          href="/"
          className="dx-rail__x"
          style={{ height: 32 }}
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
        >
          <b>←</b>
          <span>VİTRİN</span>
        </a>
      </div>
    </nav>
  );
}

/** ⌘K komut paleti: LIFO Escape yığınına kayıtlıdır (alttaki açık çekmeceyi kapatmaz). */
export function CommandPalette({ open, onClose }) {
  useOverlayStack(open, onClose, { lockScroll: true });
  return open ? <PaletteBox onClose={onClose} /> : null;
}

const OPS_TR = {
  depo_asimi: 'Depo Kapasite Aşımı', tuketim_sapmasi: 'Tüketim Sapması', yakit_anomali: 'Yakıt Anomalisi',
  ariza: 'Arıza', bakim: 'Bakım', belge: 'Yasal Belge', parca: 'Parça Ömrü', is_emri: 'İş Emri',
  maliyet_ozeti: 'Maliyet Özeti', sistem: 'Sistem', yuksek: 'Yüksek', kritik: 'Kritik', orta: 'Orta',
  normal: 'Normal', dusuk: 'Düşük', uyari: 'Uyarı', bilgi: 'Bilgi', acik: 'Açık', inceleniyor: 'İnceleniyor',
  cozuldu: 'Çözüldü', hata: 'Hata', oneri: 'Öneri', destek: 'Destek', demo: 'Demo', iletisim: 'İletişim',
};
const trOps = (k) => OPS_TR[String(k || '').toLowerCase()] || k;
const cleanOpsTitle = (s) => String(s || '').replace(/\b(depo_asimi|tuketim_sapmasi|yakit_anomali|inceleniyor|yuksek|dusuk|ariza)\b/gi, trOps);

function PaletteBox({ onClose }) {
  const { go, openVehicle, openQuickCreate, openDevFeedback, navigate, role, logout, toast } = useDash();
  const assets = useStore((s) => s.assets);
  const bildirimler = useStore((s) => s.bildirimler);
  const talepler = useStore((s) => s.talepler);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [busyId, setBusyId] = useState(null);
  const busyRef = useRef(false);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  const items = useMemo(() => {
    const unread = (bildirimler || []).filter((b) => !b.okundu_mu);
    const openNewTicket = () => {
      go('talepler');
      setTimeout(() => window.dispatchEvent(new CustomEvent('truss:open-ticket-composer')), 60);
    };
    const quick = [
      ...(can(role, 'envanter') ? [{ grp: 'HIZLI OLUŞTUR', id: 'qc-asset', testId: 'cmd-quick-create-asset', t: '+ Yeni Varlık Ekle', hint: 'Filo envanterine araç veya iş makinesi kaydı', run: () => openQuickCreate('asset') }] : []),
      ...(canManageFuel(role) ? [{ grp: 'HIZLI OLUŞTUR', id: 'qc-fuel', testId: 'cmd-quick-create-fuel', t: '+ Yakıt Fişi Gir', hint: 'Yeni yakıt alımı ve sayaç dolum kaydı', run: () => openQuickCreate('fuel') }] : []),
      ...(can(role, 'is_emri.ac') ? [{ grp: 'HIZLI OLUŞTUR', id: 'qc-wo', testId: 'cmd-quick-create-wo', t: '+ Yeni İş Emri Aç', hint: 'Bakım, arıza veya uyumluluk iş emri kaydı', run: () => openQuickCreate('wo') }] : []),
      ...(can(role, 'ekip.yonet') ? [{ grp: 'HIZLI OLUŞTUR', id: 'qc-user', testId: 'cmd-quick-create-user', t: '+ Yeni Sürücü / Kullanıcı Ekle', hint: 'Kurumsal ekip üyesi ve yetki tanımlama', run: () => openQuickCreate('user') }] : []),
    ];
    const base = [
      ...(role.rol === 'DRIVER' ? VIEWS.filter((v) => v.key !== 'ekip') : VIEWS).map((v) => ({ grp: 'GÖRÜNÜM', id: `v-${v.idx}`, t: `${v.idx} · ${v.ad}`, hint: v.key ? `/app/${v.key}` : '/app', run: () => go(v.key) })),
      { grp: 'EYLEM', id: 'a-req', t: 'Yeni destek talebi aç', hint: 'Kurumsal destek ve talep kaydı oluştur', run: openNewTicket },
      { grp: 'EYLEM', id: 'a-dev-direct', testId: 'cmd-dev-direct-feedback', t: 'TRUSS Geliştiriciye Bildir', hint: 'Doğrudan teknik ekibe bildirim ilet', run: () => openDevFeedback?.() },
      ...(unread.length > 0
        ? [{ grp: 'EYLEM', id: 'a-notif-all', async: true, t: `Tüm bildirimleri okundu işaretle (${unread.length})`, hint: 'Bekleyen tüm bildirimleri okundu olarak kapat', run: async () => toast(await markAllNotificationsReadLive()) }]
        : []),
      { grp: 'EYLEM', id: 'a-kvkk', t: '6698 KVKK & Yasal Aydınlatma', hint: '/kvkk', run: () => navigate('/kvkk') },
      { grp: 'EYLEM', id: 'a-home', t: 'Vitrine dön (3D sahne)', hint: '/', run: () => navigate('/') },
      ...(logout ? [{ grp: 'EYLEM', id: 'a-logout', t: 'Güvenli çıkış yap', hint: 'Aktif oturumu güvenli biçimde sonlandır', run: () => logout() }] : []),
    ];
    const veh = scopeAssets(role, assets).map((a) => ({
      grp: 'VARLIK',
      id: a.id,
      t: `${a.kod} · ${a.marka_model}`,
      hint: `${a.sinif.ad} · ${a.saha.ad} · ${assetLabel(a)}`,
      run: () => openVehicle(a.id),
    }));
    const notifs = (bildirimler || []).slice(0, 6).map((b) => ({
      grp: 'BİLDİRİM',
      id: `ntf-${b.bildirim_id}`,
      async: !b.okundu_mu,
      t: cleanOpsTitle(b.baslik),
      hint: `${trOps(b.kategori)} · ${b.okundu_mu ? 'Okundu' : `Okunmadı · ${trOps(b.seviye)}`}`,
      run: async () => {
        if (!b.okundu_mu) await markNotificationReadLive(b.bildirim_id);
        if (b.arac_id) openVehicle(b.arac_id);
        else if (b.link_url) navigate(b.link_url);
      },
    }));
    const reqs = scopeTickets(role, talepler).slice(0, 6).map((t) => ({
      grp: 'TALEP',
      id: `req-${t.ref}`,
      t: `${t.ref} · ${t.ziyaretci_ad}`,
      hint: `${trOps(t.tur)} · ${trOps(t.durum)}`,
      run: () => go('talepler'),
    }));

    const f = fold(q.trim());
    if (!f) return [...quick, ...veh.slice(0, 5), ...notifs.slice(0, 2), ...base.slice(0, 12)];
    return [...quick, ...veh, ...reqs, ...notifs, ...base].filter((x) => fold(`${x.t} ${x.hint} ${x.grp}`).includes(f)).slice(0, 18);
  }, [q, assets, bildirimler, talepler, role, go, openQuickCreate, openDevFeedback, navigate, openVehicle, logout, toast]);

  useEffect(() => {
    listRef.current?.querySelector('.is-sel')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const run = async (it) => {
    if (busyRef.current) return;
    if (it.async) {
      busyRef.current = true;
      setBusyId(it.id);
      try {
        await it.run();
      } finally {
        busyRef.current = false;
        setBusyId(null);
      }
      onClose();
      return;
    }
    onClose();
    it.run();
  };

  const onKey = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((s) => Math.min(items.length - 1, s + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    } else if (e.key === 'Enter' && items[sel] && !busyRef.current) {
      e.preventDefault();
      run(items[sel]);
    }
  };
  let lastGrp = '';
  return (
    <div className="dx-pal" role="dialog" aria-modal="true" aria-label="Komut paleti" onMouseDown={(e) => e.target === e.currentTarget && !busyRef.current && onClose()}>
      <div className="dx-pal__box">
        <div className="dx-pal__in">
          <span aria-hidden="true">›</span>
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={onKey}
            placeholder="Plaka kodu, hızlı oluştur, görünüm, talep (TRS-) veya eylem…"
            aria-label="Komut ara"
            aria-activedescendant={items[sel] ? `pal-${items[sel].id}` : undefined}
            aria-controls="dx-pal-list"
          />
          <kbd>ESC</kbd>
        </div>
        <ul className="dx-pal__list" id="dx-pal-list" role="listbox" ref={listRef}>
          {items.map((it, i) => {
            const head = it.grp !== lastGrp;
            lastGrp = it.grp;
            const isItemBusy = busyId === it.id;
            return (
              <li key={it.id} role="presentation">
                {head && <p className="dx-pal__g">{it.grp}</p>}
                <button type="button" id={`pal-${it.id}`} role="option" aria-selected={i === sel} disabled={Boolean(busyId)} className={i === sel ? 'is-sel' : ''} data-testid={it.testId} onMouseEnter={() => setSel(i)} onClick={() => run(it)}>
                  <span>{it.t}</span>
                  <small>{isItemBusy ? 'İŞLENİYOR…' : it.hint}</small>
                </button>
              </li>
            );
          })}
          {!items.length && <li className="dx-pal__none">Eşleşme yok · 0 sonuç</li>}
        </ul>
        <p className="dx-pal__foot">
          <span>↑↓ seç</span>
          <span>↵ çalıştır</span>
          <span>⌘K aç/kapat</span>
        </p>
      </div>
    </div>
  );
}

/** Sağdan mekanik olarak açılan çekmece (LIFO Escape yığınına kayıtlı). */
export function Drawer({ open, onClose, label, children }) {
  const ref = useRef(null);
  useOverlayStack(open, onClose, { lockScroll: true });
  useEffect(() => {
    if (!open) return undefined;
    const id = setTimeout(() => ref.current?.focus({ preventScroll: true }), 80);
    return () => clearTimeout(id);
  }, [open]);
  return (
    <div className={`dx-drawer ${open ? 'is-open' : ''}`} inert={!open}>
      <div className="dx-drawer__scrim" onClick={onClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={ref}>
        {children}
      </aside>
    </div>
  );
}

const toneOf = (s) => (s < 300 ? 'ok' : s === 403 ? 'amb' : s === 409 || s === 422 ? 'err' : 'mute');

export function Toasts({ items, dismiss }) {
  return (
    <ol className="dx-toasts" aria-live="polite">
      {items.map((t) => (
        <li key={t.id} className={`dx-toast is-${toneOf(t.status)}`}>
          <b>{t.status}</b>
          <span className="dx-toast__c">{t.code}</span>
          <p>{t.message}</p>
          <button type="button" onClick={() => dismiss(t.id)} aria-label="Bildirimi kapat">
            ×
          </button>
        </li>
      ))}
    </ol>
  );
}
