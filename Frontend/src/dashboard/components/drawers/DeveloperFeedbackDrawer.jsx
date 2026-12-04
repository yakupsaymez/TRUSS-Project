import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Seg, Tag } from '../../shell/ui.jsx';
import DeveloperFeedbackHistoryTab from './DeveloperFeedbackHistoryTab.jsx';
import { ACILIYET_OPTIONS, DEV_FEEDBACK_CATEGORIES, buildClientDiagEnvelope, submitDeveloperFeedbackV2, validateDeveloperFeedback } from './developerFeedbackV2Client.js';

export default function DeveloperFeedbackDrawer({ open, onClose }) {
  const { toast } = useDash();
  const [tab, setTab] = useState('compose');
  const [kategori, setKategori] = useState('HATA');
  const [aciliyet, setAciliyet] = useState('NORMAL_HATA');
  const [baslik, setBaslik] = useState('');
  const [mesaj, setMesaj] = useState('');
  const [shotFile, setShotFile] = useState(null);
  const [touched, setTouched] = useState({});
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const busyRef = useRef(false);
  const titleRef = useRef(null);
  const fileRef = useRef(null);

  const sayfaYolu = typeof window !== 'undefined' ? window.location.pathname : '/app';
  const diag = buildClientDiagEnvelope(sayfaYolu);
  const safeClose = useCallback(() => { if (!busyRef.current) onClose?.(); }, [onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) return undefined;
    setTab('compose');
    setBanner(null);
    setTouched({});
    const id = setTimeout(() => titleRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(id);
  }, [open]);

  const errors = validateDeveloperFeedback({ kategori, baslik, mesaj });

  const onCategoryChange = (nextKat) => {
    setKategori(nextKat);
    if (nextKat === 'ONERI' && aciliyet === 'NORMAL_HATA') setAciliyet('URUN_ONERISI');
    else if (nextKat === 'HATA' && aciliyet === 'URUN_ONERISI') setAciliyet('NORMAL_HATA');
  };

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
      const out = await submitDeveloperFeedbackV2({ kategori, aciliyet, baslik, mesaj, sayfa_yolu: sayfaYolu, screenshotFile: shotFile });
      if (out.ok) {
        toast(out);
        setBaslik(''); setMesaj(''); setShotFile(null); setTouched({});
        if (fileRef.current) fileRef.current.value = '';
        onClose?.();
      } else setBanner(out);
    } finally {
      busyRef.current = false; setBusy(false);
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
            <span className="dx-code">İZOLE GELİŞTİRİCİ HATTI · ÜRÜN VE MÜHENDİSLİK</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>TRUSS GELİŞTİRİCİYE BİLDİR</h2>
            <Tag tone="sig">DOĞRUDAN KURUCU HATTI</Tag>
          </div>
          <p className="dx-dos__sub">Kurum içi destek listesinden izole · Çift yönlü geliştirici yanıtı ve teknik tanı zarfı</p>
        </header>

        <div className="dx-dos__body dx-stack">
          <div className="dx-seg" role="tablist" aria-label="Geliştirici bildirimi sekmesi">
            <button type="button" role="tab" aria-selected={tab === 'compose'} className={tab === 'compose' ? 'is-on' : ''} onClick={() => setTab('compose')} data-testid="tab-dev-feedback-compose">Yeni Bildirim</button>
            <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'is-on' : ''} onClick={() => setTab('history')} data-testid="tab-dev-feedback-history">Gönderdiğim Bildirimler</button>
          </div>

          <div className="dx-panel fig" data-testid="dev-feedback-privacy-note">
            <div className="dx-pb">
              <p className="dx-verdict">
                <b>GİZLİLİK GARANTİSİ</b> Bu bildirim kurum yöneticilerinize düşmez; doğrudan TRUSS geliştirici ekibine iletilir.
              </p>
            </div>
          </div>

          {tab === 'history' ? (
            <DeveloperFeedbackHistoryTab />
          ) : (
            <>
              {banner && (
                <div className="dx-panel fig" role="alert" data-testid="dev-feedback-banner">
                  <div className="dx-pb">
                    <p className={`dx-verdict ${banner.ok ? 'is-ok' : 'is-err'}`}><b>{banner.status} · {banner.code}</b> {banner.message}</p>
                  </div>
                </div>
              )}

              <div className="dx-panel">
                <div className="dx-pb">
                  <form className="dx-mform dx-stack" onSubmit={handleSubmit} noValidate>
                    <div className="dx-grid2">
                      <div className="dx-field">
                        <span className="dx-field__l">Bildirim Kategorisi</span>
                        <Seg label="Bildirim kategorisi" value={kategori} onChange={onCategoryChange} options={DEV_FEEDBACK_CATEGORIES} />
                      </div>
                      <Field label="Aciliyet Seviyesi">
                        <select value={aciliyet} disabled={busy} onChange={(e) => setAciliyet(e.target.value)} data-testid="select-dev-feedback-urgency">
                          {ACILIYET_OPTIONS.map(([val, lbl]) => <option key={val} value={val}>{lbl}</option>)}
                        </select>
                      </Field>
                    </div>

                    <Field label="Başlık (3..120 karakter)" error={touched.baslik ? errors.baslik : undefined}>
                      <input ref={titleRef} type="text" maxLength={120} disabled={busy} value={baslik} onChange={(e) => setBaslik(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, baslik: true }))} placeholder="Örn: Saha haritasında KM filtre yenileme gecikmesi" data-testid="input-dev-feedback-title" />
                    </Field>

                    <Field label="Teknik Açıklama veya Öneri (10..2000 karakter)" error={touched.mesaj ? errors.mesaj : undefined}>
                      <textarea rows={4} maxLength={2000} disabled={busy} value={mesaj} onChange={(e) => setMesaj(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, mesaj: true }))} placeholder="Karşılaştığınız teknik hatayı, adımları veya ürün geliştirme önerinizi detaylıca yazın…" data-testid="input-dev-feedback-message" />
                    </Field>

                    <Field label={shotFile ? `Ekran Görüntüsü (${shotFile.name})` : 'Ekran Görüntüsü (isteğe bağlı · JPEG / PNG / WebP)'}>
                      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => setShotFile(e.target.files?.[0] || null)} data-testid="input-dev-feedback-screenshot" />
                    </Field>

                    <p className="dx-hint">Aktif ekran ve son istek kimliği otomatik eklenir ({diag.sayfa_yolu}{diag.son_istek_id ? ` · ${diag.son_istek_id}` : ''} · {diag.uygulama_surumu}).</p>

                    <div className="dx-flow__a">
                      <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>VAZGEÇ (ESC)</button>
                      <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-dev-feedback">
                        {busy ? 'GÖNDERİLİYOR…' : 'GELİŞTİRİCİYE GÖNDER ↵'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </>
          )}
        </div>
      </aside>
    </div>,
    host
  );
}
