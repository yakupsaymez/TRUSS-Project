import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Seg, Tag } from '../../shell/ui.jsx';
import {
  DEV_FEEDBACK_CATEGORIES,
  submitDeveloperFeedback,
  validateDeveloperFeedback,
} from './developerFeedbackClient.js';

export default function DeveloperFeedbackDrawer({ open, onClose }) {
  const { toast } = useDash();
  const [kategori, setKategori] = useState('HATA');
  const [baslik, setBaslik] = useState('');
  const [mesaj, setMesaj] = useState('');
  const [touched, setTouched] = useState({});
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const busyRef = useRef(false);
  const titleRef = useRef(null);

  const sayfaYolu = typeof window !== 'undefined' ? window.location.pathname : '/app';

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) return undefined;
    setBanner(null);
    setTouched({});
    const id = setTimeout(() => titleRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(id);
  }, [open]);

  const errors = validateDeveloperFeedback({ kategori, baslik, mesaj });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    setTouched({ baslik: true, mesaj: true });
    if (Object.keys(errors).length > 0) {
      setBanner({ ok: false, status: 422, code: 'DOGRULAMA_HATASI', message: Object.values(errors)[0] });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setBanner(null);
    try {
      const out = await submitDeveloperFeedback({ kategori, baslik, mesaj, sayfa_yolu: sayfaYolu });
      if (out.ok) {
        toast(out);
        setBaslik('');
        setMesaj('');
        setTouched({});
        onClose?.();
      } else {
        setBanner(out);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 63 }} data-testid="drawer-developer-feedback">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label="TRUSS Geliştiriciye Bildir" tabIndex={-1}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">FND-P1 · İZOLE GELİŞTİRİCİ HATTI ([DEV_DIRECT])</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>TRUSS GELİŞTİRİCİYE BİLDİR</h2>
            <Tag tone="sig">DOĞRUDAN KURUCU HATTI</Tag>
          </div>
          <p className="dx-dos__sub">POST /api/geri-bildirim/gelistirici · 3 noktalı RBAC sızıntı duvarı aktif</p>
        </header>

        <div className="dx-dos__body dx-stack">
          <div className="dx-panel fig" data-testid="dev-feedback-privacy-note">
            <div className="dx-pb">
              <p className="dx-verdict">
                <b>GİZLİLİK GARANTİSİ</b> Bu bildirim kurum yöneticilerinize düşmez; doğrudan TRUSS geliştirici ekibine iletilir.
              </p>
            </div>
          </div>

          {banner && (
            <div className="dx-panel fig" role="alert" data-testid="dev-feedback-banner">
              <div className="dx-pb">
                <p className={`dx-verdict ${banner.ok ? 'is-ok' : 'is-err'}`}>
                  <b>{banner.status} · {banner.code}</b> {banner.message}
                </p>
              </div>
            </div>
          )}

          <div className="dx-panel">
            <div className="dx-pb">
              <form className="dx-mform dx-stack" onSubmit={handleSubmit} noValidate>
                <div className="dx-field">
                  <span className="dx-field__l">kategori</span>
                  <Seg label="Bildirim kategorisi" value={kategori} onChange={setKategori} options={DEV_FEEDBACK_CATEGORIES} />
                </div>

                <Field label="sayfa_yolu (otomatik)">
                  <input type="text" value={sayfaYolu} readOnly aria-label="Sayfa yolu" />
                </Field>

                <Field label="baslik (3..125 krk)" error={touched.baslik ? errors.baslik : undefined}>
                  <input
                    ref={titleRef}
                    type="text"
                    maxLength={125}
                    disabled={busy}
                    value={baslik}
                    onChange={(e) => setBaslik(e.target.value)}
                    onBlur={() => setTouched((t) => ({ ...t, baslik: true }))}
                    placeholder="Örn: Saha haritasında KM filtre yenileme gecikmesi"
                    data-testid="input-dev-feedback-title"
                  />
                </Field>

                <Field label="mesaj (10..2000 krk)" error={touched.mesaj ? errors.mesaj : undefined}>
                  <textarea
                    rows={5}
                    maxLength={2000}
                    disabled={busy}
                    value={mesaj}
                    onChange={(e) => setMesaj(e.target.value)}
                    onBlur={() => setTouched((t) => ({ ...t, mesaj: true }))}
                    placeholder="Karşılaştığınız teknik hatayı, adımları veya ürün geliştirme önerinizi detaylıca yazın…"
                    data-testid="input-dev-feedback-message"
                  />
                </Field>

                <div className="dx-flow__a">
                  <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>
                    VAZGEÇ (ESC)
                  </button>
                  <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-dev-feedback">
                    {busy ? 'GÖNDERİLİYOR…' : 'GELİŞTİRİCİYE GÖNDER ↵'}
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
