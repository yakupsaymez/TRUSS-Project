import { useEffect, useMemo, useRef, useState } from 'react';
import Mark from '../../components/Mark.jsx';
import { useDash, VIEWS } from './context.js';
import { ROLES, scopeAssets } from '../data/rbac.js';
import { useStore } from '../data/store.js';
import { assetLabel } from '../data/derive.js';
import { scopeTickets } from '../data/requests.js';
import { markNotificationReadLive, markAllNotificationsReadLive } from '../data/useCommandMutations.js';
import { fold } from '../../lib/rand.js';

/** Sol mekanik ray (mobilde alt sekme şeridi). */
export function Rail({ openTickets }) {
  const { view, go, navigate } = useDash();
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
        {VIEWS.map((v) => (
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
        <a
          href="/"
          className="dx-rail__x"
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

/** ⌘K komut paleti: canlı görünümler, plakalar, talepler, bildirimler ve hızlı aksiyonlar. */
export function CommandPalette({ open, onClose }) {
  return open ? <PaletteBox onClose={onClose} /> : null;
}

function PaletteBox({ onClose }) {
  const { go, setRoleId, openVehicle, compose, navigate, role, finance, setFinance, logout, toast } = useDash();
  const assets = useStore((s) => s.assets);
  const bildirimler = useStore((s) => s.bildirimler);
  const talepler = useStore((s) => s.talepler);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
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
    const base = [
      ...VIEWS.map((v) => ({ grp: 'GÖRÜNÜM', id: `v-${v.idx}`, t: `${v.idx} · ${v.ad}`, hint: v.key ? `/app/${v.key}` : '/app', run: () => go(v.key) })),
      { grp: 'EYLEM', id: 'a-wo', t: 'Yeni iş emri aç', hint: 'POST /api/is-emirleri', run: () => compose({}) },
      { grp: 'EYLEM', id: 'a-req', t: 'Yeni destek talebi aç', hint: 'POST /api/geri-bildirim', run: openNewTicket },
      ...(unread.length > 0
        ? [{ grp: 'EYLEM', id: 'a-notif-all', t: `Tüm bildirimleri okundu işaretle (${unread.length})`, hint: 'PATCH /api/bildirimler/tumunu-oku', run: async () => toast(await markAllNotificationsReadLive()) }]
        : []),
      { grp: 'EYLEM', id: 'a-kvkk', t: '6698 KVKK & Yasal Aydınlatma', hint: '/kvkk', run: () => navigate('/kvkk') },
      { grp: 'EYLEM', id: 'a-home', t: 'Vitrine dön (3D sahne)', hint: '/', run: () => navigate('/') },
      ...(logout ? [{ grp: 'EYLEM', id: 'a-logout', t: 'Güvenli çıkış yap', hint: 'POST /api/users/logout', run: () => logout() }] : []),
      ...ROLES.map((r) => ({ grp: 'ROL', id: `r-${r.rol}`, t: `${r.etiket} · ${r.alt}`, hint: 'JWT kilitli', run: () => setRoleId(r.rol) })),
      { grp: 'ROL', id: 'r-fin', t: `hasFinanceAccess → ${!finance}`, hint: finance ? 'FİNANS AÇIK' : 'FİNANS KİLİTLİ', run: () => setFinance(!finance) },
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
      t: b.baslik,
      hint: b.okundu_mu ? 'OKUNDU' : `OKUNMADI · ${b.seviye.toUpperCase()}`,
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
      hint: `${t.tur} · ${t.durum}`,
      run: () => go('talepler'),
    }));

    const f = fold(q.trim());
    if (!f) return [...veh.slice(0, 5), ...notifs.slice(0, 3), ...base.slice(0, 12)];
    return [...veh, ...reqs, ...notifs, ...base].filter((x) => fold(`${x.t} ${x.hint} ${x.grp}`).includes(f)).slice(0, 18);
  }, [q, assets, bildirimler, talepler, role, go, compose, navigate, setRoleId, openVehicle, finance, setFinance, logout, toast]);

  useEffect(() => {
    listRef.current?.querySelector('.is-sel')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const run = (it) => {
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
    } else if (e.key === 'Enter' && items[sel]) {
      e.preventDefault();
      run(items[sel]);
    }
  };
  let lastGrp = '';
  return (
    <div className="dx-pal" role="dialog" aria-modal="true" aria-label="Komut paleti" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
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
            placeholder="Plaka (34 TRS 101), görünüm, talep (TRS-), bildirim veya eylem…"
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
            return (
              <li key={it.id} role="presentation">
                {head && <p className="dx-pal__g">{it.grp}</p>}
                <button type="button" id={`pal-${it.id}`} role="option" aria-selected={i === sel} className={i === sel ? 'is-sel' : ''} onMouseEnter={() => setSel(i)} onClick={() => run(it)}>
                  <span>{it.t}</span>
                  <small>{it.hint}</small>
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

/** Sağdan mekanik olarak açılan çekmece. */
export function Drawer({ open, onClose, label, children }) {
  const ref = useRef(null);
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
