import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Tag } from '../../shell/ui.jsx';
import { resetTeamUserPasswordLive } from './teamAdminClient.js';

export default function TeamPasswordResetModal({ targetUser, open, onClose, onReset }) {
  const { toast } = useDash();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current || !targetUser?.user_id) return;
    busyRef.current = true;
    setBusy(true);
    setErrBanner(null);
    try {
      const r = await resetTeamUserPasswordLive(targetUser.user_id, {
        yeni_sifre: newPassword,
        yeni_sifre_tekrar: confirmPassword,
      });
      toast(r);
      if (!r.ok) {
        setErrBanner(r);
        return;
      }
      onReset?.({ user: r.user || targetUser, plainPassword: newPassword, email: targetUser?.eposta, fullName: targetUser?.ad, role: targetUser?.rol });
      onClose?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!open || !targetUser || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div
      className="dx-pal"
      style={{ zIndex: 62 }}
      role="dialog"
      aria-modal="true"
      aria-label={`Parola sıfırla: ${targetUser.ad}`}
      onMouseDown={(e) => e.target === e.currentTarget && safeClose()}
      data-testid="modal-password-reset"
    >
      <div className="dx-pal__box dx-panel fig">
        <header className="dx-ph">
          <div className="dx-ph__t">
            <span className="dx-code">KULLANICI PAROLA SIFIRLAMA · OTURUM GÜVENLİĞİ</span>
            <h2 className="dx-ph__h">PAROLA SIFIRLA · {targetUser.ad}</h2>
          </div>
          <div className="dx-ph__a">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={safeClose}>
              KAPAT (ESC)
            </button>
          </div>
        </header>
        <div className="dx-ruler" aria-hidden="true" />
        <div className="dx-pb dx-stack">
          <p className="dx-hint">
            Hedef hesap: <b>{targetUser.ad}</b> · <code>{targetUser.eposta}</code>{' '}
            <Tag tone="mute">{{ SYSTEM_ADMIN: 'Sistem Yöneticisi', FLEET_MANAGER: 'Filo Yöneticisi', DRIVER: 'Sürücü / Operatör' }[targetUser.rol] || targetUser.rol}</Tag>
          </p>
          <div className="dx-lockline" data-testid="password-reset-revocation-note">
            <b>GÜVENLİK UYARISI:</b> Parola sıfırlandığında kullanıcının tüm açık web ve mobil oturumları anında sonlandırılır.
          </div>
          {errBanner && (
            <p className="dx-verdict is-err" role="alert" data-testid="password-reset-error">
              <b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}
            </p>
          )}
          <form className="dx-stack" onSubmit={onSubmit} noValidate>
            <Field label="Yeni Parola (en az 8 karakter · büyük/küçük harf ve rakam)">
              <input
                type="password"
                value={newPassword}
                disabled={busy}
                autoComplete="new-password"
                placeholder="Örn. YeniSifre2026!"
                onChange={(e) => {
                  setErrBanner(null);
                  setNewPassword(e.target.value);
                }}
                data-testid="input-reset-new-password"
              />
            </Field>
            <Field label="Yeni Parola (Tekrar)">
              <input
                type="password"
                value={confirmPassword}
                disabled={busy}
                autoComplete="new-password"
                placeholder="Yeni parolayı tekrar girin"
                onChange={(e) => {
                  setErrBanner(null);
                  setConfirmPassword(e.target.value);
                }}
                data-testid="input-reset-confirm-password"
              />
            </Field>
            <div className="dx-flow__a">
              <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-password-reset">
                {busy ? 'SIFIRLANIYOR…' : 'PAROLAYI SIFIRLA & OTURUMLARI DÜŞÜR ↵'}
              </button>
              <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>
                VAZGEÇ (ESC)
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>,
    host
  );
}
