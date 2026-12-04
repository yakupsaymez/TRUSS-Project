import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Switch, Tag } from '../../shell/ui.jsx';
import {
  TEAM_PERM_ITEMS,
  actorAllowsPermKey,
  createTeamUserLive,
  normalizeEmailPreview,
} from './teamAdminClient.js';

function buildInitialPerms(role) {
  return {
    yakit: actorAllowsPermKey(role, 'yakit'),
    bakim: actorAllowsPermKey(role, 'bakim'),
    finans: false,
    zimmet: actorAllowsPermKey(role, 'zimmet'),
    envanter: actorAllowsPermKey(role, 'envanter'),
    ekip: actorAllowsPermKey(role, 'ekip'),
  };
}

export default function TeamUserCreateDrawer({ open, onClose, onCreated }) {
  const { role, toast } = useDash();
  const isSysAdmin = role?.rol === 'SYSTEM_ADMIN';
  const [form, setForm] = useState(() => ({
    ad_soyad: '',
    email: '',
    sifre: '',
    telefon: '',
    role: 'DRIVER',
    yetkiler: buildInitialPerms(role),
  }));
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const panelRef = useRef(null);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [open]);

  const roleLabelMap = {
    DRIVER: 'Sürücü / Operatör',
    FLEET_MANAGER: 'Filo Yöneticisi',
    SYSTEM_ADMIN: 'Sistem Yöneticisi',
  };
  const roleOptions = useMemo(
    () =>
      isSysAdmin
        ? [
            ['DRIVER', 'Sürücü / Operatör (Zimmet Kapsamı)'],
            ['FLEET_MANAGER', 'Filo Yöneticisi (6 Yetki Anahtarı)'],
            ['SYSTEM_ADMIN', 'Sistem Yöneticisi (Tam Yetki)'],
          ]
        : [
            ['DRIVER', 'Sürücü / Operatör (Zimmet Kapsamı)'],
            ['FLEET_MANAGER', 'Filo Yöneticisi (6 Yetki Anahtarı)'],
          ],
    [isSysAdmin]
  );

  const onPatch = (patch) => {
    setErrBanner(null);
    setForm((f) => ({ ...f, ...patch }));
  };

  const onTogglePerm = (key, val) => {
    setErrBanner(null);
    setForm((f) => ({ ...f, yetkiler: { ...f.yetkiler, [key]: Boolean(val) } }));
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErrBanner(null);
    try {
      const r = await createTeamUserLive(form);
      if (!r.ok) {
        setErrBanner(r);
        toast(r);
        return;
      }
      toast(r);
      onCreated?.({ user: r.user, plainPassword: form.sifre, email: form.email, fullName: form.ad_soyad, role: form.role });
      onClose?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;
  const emailPreview = normalizeEmailPreview(form.email);

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 58 }} data-testid="drawer-user-create">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label="Yeni sürücü veya kullanıcı oluştur" tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">EKİP YÖNETİMİ · YENİ KULLANICI HESABI</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>YENİ SÜRÜCÜ / KULLANICI</h2>
            <Tag tone={form.role === 'SYSTEM_ADMIN' ? 'sig' : form.role === 'FLEET_MANAGER' ? 'ok' : 'mute'}>{roleLabelMap[form.role] || form.role}</Tag>
          </div>
          <p className="dx-dos__sub">Kurumsal e-posta doğrulaması · Güvenli parola koruması · Kurum bazlı hesap izolasyonu</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="user-create-error">
              <div className="dx-pb">
                <p className="dx-verdict is-err">
                  <b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}
                </p>
              </div>
            </div>
          )}
          <div className="dx-grid2">
            <Field label="Ad Soyad">
              <input value={form.ad_soyad} disabled={busy} placeholder="Ad ve soyad" onChange={(e) => onPatch({ ad_soyad: e.target.value })} data-testid="input-user-fullname" />
            </Field>
            <Field label={emailPreview ? `E-posta (kayıt: ${emailPreview})` : 'Kurumsal E-posta'}>
              <input type="email" value={form.email} disabled={busy} placeholder="kullanici@kurum-alan-adi.tr" onChange={(e) => onPatch({ email: e.target.value })} data-testid="input-user-email" />
            </Field>
            <Field label="Başlangıç Parolası (en az 8 kr · B/k harf + rakam)">
              <input type="password" value={form.sifre} disabled={busy} autoComplete="new-password" placeholder="En az 8 karakter (B/k harf + rakam)" onChange={(e) => onPatch({ sifre: e.target.value })} data-testid="input-user-password" />
            </Field>
            <Field label="Telefon (isteğe bağlı)">
              <input value={form.telefon} disabled={busy} placeholder="+90 5xx xxx xx xx" onChange={(e) => onPatch({ telefon: e.target.value })} data-testid="input-user-phone" />
            </Field>
          </div>
          <Field label="Rol & Yetki Seviyesi">
            <select value={form.role} disabled={busy} onChange={(e) => onPatch({ role: e.target.value })} data-testid="select-user-role">
              {roleOptions.map(([val, lbl]) => (
                <option key={val} value={val}>{lbl}</option>
              ))}
            </select>
          </Field>
          {form.role === 'FLEET_MANAGER' && (
            <section className="dx-sub" data-testid="user-create-perms-box">
              <h3 className="dx-h3"><span>BAŞLANGIÇ YETKİLERİ (6)</span> Filo Yöneticisi modül erişim anahtarları</h3>
              <div className="dx-stack">
                {TEAM_PERM_ITEMS.map((it) => {
                  const allowedByActor = actorAllowsPermKey(role, it.key);
                  return (
                    <div key={it.key} className="dx-verdict" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                      <span>
                        <b>{it.short} · {it.label}</b> — {it.desc}
                      </span>
                      <span data-testid={`create-perm-${it.key}`}>
                        <Switch on={Boolean(form.yetkiler[it.key])} disabled={busy || !allowedByActor} label={`Başlangıç ${it.label}`} onChange={(v) => onTogglePerm(it.key, v)} />
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-user-create">
              {busy ? 'KAYDEDİLİYOR…' : 'KULLANICIYI OLUŞTUR ↵'}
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
