import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Tag } from '../../shell/ui.jsx';

const SCOPE_LABELS = Object.freeze({
  'admin.user.role': 'Kullanıcı Rol Değişikliği',
  'admin.user.status': 'Kullanıcı Aktif/Pasif Durumu',
  'admin.user.password': 'Yönetici Parola Sıfırlama',
  'admin.user.permissions': '6-Anahtarlı RBAC Yetki Matrisi',
  'admin.organization.update': 'Kurumsal Fatura & Organizasyon Profili',
  'account.kvkk.delete': 'KVKK 6698 Hesap Kapatma',
  'manual.elevate': 'Gönüllü 2FA Oturum Yükseltme',
  TELEMATICS_CONFIG: 'Telematik Webhook & HMAC Anahtarı',
});

export default function StepUpOtpDrawer({ open, scope = 'critical_action', onVerified, onClose }) {
  const { toast } = useDash();
  const [challenge, setChallenge] = useState(null);
  const [statusInfo, setStatusInfo] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const busyRef = useRef(false);
  const inputRef = useRef(null);

  const safeCancel = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);
  useOverlayStack(open, safeCancel, { lockScroll: true });

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setCode('');
    setBanner(null);
    setChallenge(null);
    import('../../../services/stepUpClient.js')
      .then((m) => m.getStepUpStatus())
      .then((st) => { if (alive) setStatusInfo(st); })
      .catch(() => null);
    return () => { alive = false; };
  }, [open]);

  const handleRequestCode = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setBanner(null);
    try {
      const client = await import('../../../services/stepUpClient.js');
      const out = await client.requestStepUpOtp(scope);
      setChallenge(out);
      setCode('');
      setBanner({
        ok: true,
        status: 200,
        code: 'STEP_UP_CHALLENGE_SENT',
        message: `6 haneli güvenlik kodu ${out.maskedEmail || 'kurumsal e-posta adresinize'} gönderildi (${out.expiresInSeconds || 300} sn geçerli).`,
      });
      setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 40);
    } catch (err) {
      const status = err?.response?.status || 500;
      const errCode = err?.response?.data?.code || 'STEP_UP_CHALLENGE_FAILED';
      const message = err?.response?.data?.message || err?.response?.data?.error || 'Doğrulama kodu gönderilemedi.';
      setBanner({ ok: false, status, code: errCode, message });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    const trimmed = code.replace(/\D/g, '').slice(0, 6);
    if (busyRef.current || !challenge?.challengeId || trimmed.length !== 6) return;
    busyRef.current = true;
    setBusy(true);
    setBanner(null);
    try {
      const client = await import('../../../services/stepUpClient.js');
      const out = await client.verifyStepUpOtp({ challengeId: challenge.challengeId, code: trimmed });
      const okMsg = {
        ok: true,
        status: 200,
        code: 'STEP_UP_VERIFIED',
        message: `2FA oturum yükseltmesi doğrulandı (${Math.round((out.expiresInSeconds || 900) / 60)} dk geçerli).`,
      };
      toast(okMsg);
      onVerified?.(out.stepUpToken);
    } catch (err) {
      const status = err?.response?.status || 401;
      const errCode = err?.response?.data?.code || 'STEP_UP_INVALID_CODE';
      const message = err?.response?.data?.message || err?.response?.data?.error || 'Doğrulama kodu doğrulanamadı.';
      if (errCode === 'STEP_UP_MAX_ATTEMPTS') setChallenge(null);
      setBanner({ ok: false, status, code: errCode, message });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;
  const scopeTitle = SCOPE_LABELS[scope] || scope;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 62 }} data-testid="drawer-stepup-otp">
      <div className="dx-drawer__scrim" onClick={safeCancel} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label="2FA Güvenlik Doğrulaması" tabIndex={-1}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">İKİ AŞAMALI GÜVENLİK DOĞRULAMASI · TEK KULLANIMLIK KOD</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeCancel} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>2FA OTURUM YÜKSELTME</h2>
            <Tag tone={statusInfo?.verified ? 'ok' : 'sig'}>{statusInfo?.verified ? 'YÜKSELTİLMİŞ' : 'DOĞRULAMA GEREKLİ'}</Tag>
          </div>
          <p className="dx-dos__sub">Kapsam: {scopeTitle} · Tek kullanımlık 6 haneli kod · Oturuma bağlı 15 dakikalık güvenlik onayı</p>
        </header>

        <div className="dx-dos__body dx-stack">
          {banner && (
            <div className="dx-panel fig" role="status" data-testid="stepup-banner">
              <div className="dx-pb">
                <p className={`dx-verdict ${banner.ok ? 'is-ok' : 'is-err'}`}>
                  <b>{banner.status} · {banner.code}</b> {banner.message}
                </p>
              </div>
            </div>
          )}

          <div className="dx-panel">
            <div className="dx-pb dx-stack">
              <div className="dx-flow__a">
                <button
                  type="button"
                  className="dx-btn dx-btn--line"
                  disabled={busy}
                  onClick={handleRequestCode}
                  data-testid="stepup-request-btn"
                >
                  {busy && !challenge ? 'GÖNDERİLİYOR…' : challenge ? 'YENİ KOD GÖNDER' : 'DOĞRULAMA KODU GÖNDER'}
                </button>
                <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeCancel}>İPTAL (ESC)</button>
              </div>

              <form className="dx-mform" onSubmit={handleVerify} noValidate>
                <Field label="6 haneli 2FA doğrulama kodu">
                  <input
                    ref={inputRef}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    disabled={busy || !challenge?.challengeId}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    data-testid="stepup-otp-input"
                  />
                </Field>
                <div className="dx-flow__a">
                  <button
                    type="submit"
                    className="dx-btn dx-btn--solid"
                    disabled={busy || !challenge?.challengeId || code.length !== 6}
                    data-testid="stepup-verify-btn"
                  >
                    {busy && challenge ? 'DOĞRULANIYOR…' : 'DOĞRULA & OTURUMU YÜKSELT ↵'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </aside>
    </div>,
    host
  );
}
