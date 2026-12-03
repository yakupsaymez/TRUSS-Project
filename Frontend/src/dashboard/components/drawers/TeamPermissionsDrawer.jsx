import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Tag } from '../../shell/ui.jsx';
import {
  TEAM_PERM_ITEMS,
  actorAllowsPermKey,
  normalizeManagerPerms,
  saveTeamUserPermissionsLive,
} from './teamAdminClient.js';

export default function TeamPermissionsDrawer({ targetUser, open, onClose, onSaved }) {
  const { role, toast } = useDash();
  const isSysAdmin = role?.rol === 'SYSTEM_ADMIN';
  const [perms, setPerms] = useState(() => normalizeManagerPerms(targetUser?.yetkiler));
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const dirtyRef = useRef(false);
  const uidRef = useRef(targetUser?.user_id);
  const panelRef = useRef(null);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) { dirtyRef.current = false; return undefined; }
    if (uidRef.current !== targetUser?.user_id) {
      uidRef.current = targetUser?.user_id;
      dirtyRef.current = false;
      setErrBanner(null);
    }
    if (!dirtyRef.current) setPerms(normalizeManagerPerms(targetUser?.yetkiler));
    const t = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [open, targetUser]);

  const toggleKey = (key) => {
    if (busyRef.current || (!isSysAdmin && !actorAllowsPermKey(role, key))) return;
    dirtyRef.current = true;
    setErrBanner(null);
    setPerms((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current || !targetUser?.user_id) return;
    const payloadPerms = isSysAdmin
      ? perms
      : Object.fromEntries(TEAM_PERM_ITEMS.filter((it) => actorAllowsPermKey(role, it.key)).map((it) => [it.key, Boolean(perms[it.key])]));
    busyRef.current = true;
    setBusy(true);
    setErrBanner(null);
    try {
      const r = await saveTeamUserPermissionsLive(targetUser.user_id, payloadPerms);
      toast(r);
      if (!r.ok) {
        setErrBanner(r);
        return;
      }
      dirtyRef.current = false;
      onSaved?.(r.user);
      onClose?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!open || !targetUser || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;
  const activeCount = TEAM_PERM_ITEMS.filter((it) => perms[it.key]).length;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 59 }} data-testid="drawer-user-permissions">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={`Yetki matrisi: ${targetUser.ad}`} tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">PUT /api/admin/users/{targetUser.user_id}/permissions · 6 KANONİK ANAHTAR</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{targetUser.ad}</h2>
            <Tag tone="ok">FLEET_MANAGER · {activeCount}/6 AKTİF</Tag>
          </div>
          <p className="dx-dos__sub">{targetUser.eposta} · değişiklikler veritabanından canlı okunarak anında yürürlüğe girer</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="permissions-drawer-error">
              <div className="dx-pb">
                <p className="dx-verdict is-err">
                  <b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}
                </p>
              </div>
            </div>
          )}
          <div className="dx-stack">
            {TEAM_PERM_ITEMS.map((it) => {
              const on = Boolean(perms[it.key]);
              const keyAllowed = isSysAdmin || actorAllowsPermKey(role, it.key);
              return (
                <div key={it.key} className="dx-panel fig" style={{ padding: '12px 14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <div className="dx-cell-id">
                      <b>
                        {it.short} · {it.label}{' '}
                        <Tag tone={on ? 'ok' : 'line'}>{on ? 'AÇIK' : 'KAPALI'}</Tag>
                      </b>
                      <small>{it.desc}</small>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      aria-label={`${targetUser.ad} ${it.label}`}
                      disabled={busy || !keyAllowed}
                      className={`dx-switch ${on ? 'is-on' : ''}`}
                      onClick={() => toggleKey(it.key)}
                      data-testid={`toggle-perm-${it.key}`}
                    >
                      <i aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-user-permissions">
              {busy ? 'KAYDEDİLİYOR…' : 'YETKİ MATRİSİNİ KAYDET ↵'}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>
              VAZGEÇ (ESC)
            </button>
          </div>
        </form>
      </aside>
    </div>,
    host
  );
}
