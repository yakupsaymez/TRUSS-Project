import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Tag } from '../../shell/ui.jsx';
import { nf, todayIso } from '../../data/format.js';
import { resetPartWearLive, deletePartLive } from './maintPartsClient.js';

export default function PartActionModal({ part, mode = 'reset', open, onClose, onDone }) {
  const { toast } = useDash();
  const [errMsg, setErrMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  if (!open || !part || typeof document === 'undefined') return null;

  const isReset = mode === 'reset';
  const parcaId = Number(part.parca_id);
  const asset = part.asset;
  const u = asset?.sayac_turu || 'KM';
  const isHistoryConflict = errMsg?.code === 'PART_HAS_WORK_ORDER_HISTORY';

  const onConfirm = async (e) => {
    e.preventDefault();
    if (busyRef.current || !parcaId) return;
    busyRef.current = true;
    setBusy(true);
    setErrMsg(null);
    try {
      const r = isReset ? await resetPartWearLive(parcaId) : await deletePartLive(parcaId);
      toast(r);
      if (r.ok) {
        onDone?.(r);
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
      aria-label={isReset ? `Parça yenileme onayı ${part.parca_adi}` : `Parça silme onayı ${part.parca_adi}`}
      onMouseDown={(e) => e.target === e.currentTarget && safeClose()}
      data-testid={isReset ? 'modal-part-reset' : 'modal-part-delete'}
    >
      <div className="dx-pal__box dx-panel fig">
        <header className="dx-ph">
          <div className="dx-ph__t">
            <span className="dx-code">
              {isReset ? `PUT /api/parcalar/${parcaId} · SIFIRLA=TRUE` : `DELETE /api/parcalar/${parcaId} · İŞ EMRİ GEÇMİŞ KİLİDİ`}
            </span>
            <h2 className="dx-ph__h">
              {part.parca_adi} · {isReset ? 'ÖMÜR YENİLE (SIFIRLA)' : 'PARÇA TAKİBİ SİL'}
            </h2>
          </div>
          <div className="dx-ph__a">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={safeClose}>
              KAPAT (ESC)
            </button>
          </div>
        </header>
        <div className="dx-ruler" aria-hidden="true" />
        <form className="dx-pb dx-stack" onSubmit={onConfirm} noValidate>
          {isReset ? (
            <p className="dx-hint">
              <b>{asset?.kod || 'Seçili araç'}</b> üzerindeki <b>{part.parca_adi}</b> parçasının son değişim sayacı{' '}
              <Tag tone="ok">{nf(asset?.guncel_sayac || 0)} {u}</Tag> ve tarihi <b>{todayIso()}</b> olarak güncellenip aşınma oranı <b>%0</b> seviyesine sıfırlanacaktır.
            </p>
          ) : (
            <p className="dx-hint">
              <b>{asset?.kod || 'Seçili araç'}</b> üzerindeki <b>{part.parca_adi}</b> ({part.id}) parça takip kaydını kalıcı olarak silmek üzeresiniz.
            </p>
          )}
          {errMsg && (
            <div className="dx-panel fig" role="alert" data-testid="part-action-error">
              <div className="dx-pb dx-stack">
                <p className="dx-verdict is-err">
                  <b>{errMsg.status} · {errMsg.code}</b> {errMsg.message}
                </p>
                {isHistoryConflict && (
                  <p className="dx-hint">
                    Bu parça geçmiş veya açık bir iş emrine bağlı olduğundan denetim bütünlüğü gereği silinemez; parçayı değiştirdiyseniz <b>YENİLE (SIFIRLA)</b> aksiyonunu kullanın.
                  </p>
                )}
              </div>
            </div>
          )}
          <div className="dx-flow__a">
            <button
              type="submit"
              className={`dx-btn ${isReset ? 'dx-btn--solid' : 'dx-btn--sig'}`}
              disabled={busy}
              data-testid={isReset ? 'btn-confirm-part-reset' : 'btn-confirm-part-delete'}
            >
              {busy ? 'İŞLENİYOR…' : isReset ? 'ÖMRÜ %100 YENİLE (SIFIRLA) ↵' : 'PARÇAYI SİL'}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>
              İPTAL (ESC)
            </button>
          </div>
        </form>
      </div>
    </div>,
    host
  );
}
