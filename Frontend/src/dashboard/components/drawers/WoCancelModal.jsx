import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Tag } from '../../shell/ui.jsx';
import { transitionWorkOrder } from '../../data/api.js';

export default function WoCancelModal({ wo, asset, open, onClose }) {
  const { role, toast } = useDash();
  const [reason, setReason] = useState('');
  const [errMsg, setErrMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  if (!open || !wo || typeof document === 'undefined') return null;

  const onConfirmCancel = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      const localErr = {
        ok: false,
        status: 422,
        code: 'IPTAL_NEDENI_ZORUNLU',
        message: 'İş emri iptali için en az 3 karakterlik geçerli bir iptal nedeni girilmelidir.',
      };
      setErrMsg(localErr);
      toast(localErr);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setErrMsg(null);
    try {
      const r = await transitionWorkOrder(role, wo, 'IPTAL', { red_iptal_nedeni: trimmed });
      toast(r);
      if (r.ok) {
        onClose?.();
        return;
      }
      setErrMsg(r);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div
      className="dx-pal"
      style={{ zIndex: 64 }}
      role="dialog"
      aria-modal="true"
      aria-label={`İş emri iptal onayı ${wo.id}`}
      onMouseDown={(e) => e.target === e.currentTarget && safeClose()}
      data-testid="modal-wo-cancel"
    >
      <div className="dx-pal__box dx-panel fig">
        <header className="dx-ph">
          <div className="dx-ph__t">
            <span className="dx-code">POST /api/is-emirleri/{wo.is_emri_id}/iptal · ZORUNLU NEDEN</span>
            <h2 className="dx-ph__h">{wo.id} · İŞ EMRİ İPTALİ</h2>
          </div>
          <div className="dx-ph__a">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={safeClose}>
              KAPAT (ESC)
            </button>
          </div>
        </header>
        <div className="dx-ruler" aria-hidden="true" />
        <form className="dx-pb dx-stack" onSubmit={onConfirmCancel} noValidate>
          <p className="dx-hint">
            <b>{asset?.kod || wo.id}</b> varlığına ait <Tag tone="amb">{wo.baslik}</Tag> iş emrini iptal etmek üzeresiniz. İptal sonrasında parça veya belge üzerindeki açık emir kilidi serbest bırakılır.
          </p>
          <Field label="red_iptal_nedeni (zorunlu · en az 3 karakter)">
            <textarea
              rows={3}
              value={reason}
              disabled={busy}
              placeholder="Örn. Yedek parça tedarik planı revize edildi, araç saha görevinde kalacak…"
              onChange={(e) => { setErrMsg(null); setReason(e.target.value); }}
              data-testid="input-wo-cancel-reason"
            />
          </Field>
          {errMsg && (
            <div className="dx-panel fig" role="alert" data-testid="wo-cancel-error">
              <div className="dx-pb">
                <p className="dx-verdict is-err">
                  <b>{errMsg.status} · {errMsg.code}</b> {errMsg.message}
                </p>
              </div>
            </div>
          )}
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--sig" disabled={busy} data-testid="btn-confirm-wo-cancel">
              {busy ? 'İPTAL EDİLİYOR…' : 'İŞ EMRİNİ İPTAL ET'}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>
              VAZGEÇ (ESC)
            </button>
          </div>
        </form>
      </div>
    </div>,
    host
  );
}
