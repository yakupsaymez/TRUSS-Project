import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Tag } from '../../shell/ui.jsx';
import { fmtDate } from '../../data/format.js';
import { deleteLinkedVaultDocuments } from '../../data/vaultClient.js';
import { deleteMaintEntryLive } from './maintPartsClient.js';

export default function MaintDeleteModal({ entry, open, onClose, onDeleted }) {
  const { toast } = useDash();
  const [errMsg, setErrMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  if (!open || !entry || typeof document === 'undefined') return null;

  const bakimId = Number(entry.bakim_id);
  const canDetachDoc =
    errMsg?.code === 'MAINTENANCE_HAS_LINKED_RECORDS' &&
    Number(errMsg?.data?.aktif_belge_sayisi || 0) > 0 &&
    Number(errMsg?.data?.bagli_is_emri_sayisi || 0) === 0;

  const onConfirmDelete = async (e) => {
    e.preventDefault();
    if (busyRef.current || !bakimId) return;
    busyRef.current = true;
    setBusy(true);
    setErrMsg(null);
    try {
      const r = await deleteMaintEntryLive(bakimId);
      if (r.ok) {
        toast(r);
        onClose?.();
        onDeleted?.();
        return;
      }
      setErrMsg(r);
      toast(r);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const onRemoveLinkedInvoices = async () => {
    if (busyRef.current || !bakimId) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const delRes = await deleteLinkedVaultDocuments('bakim', bakimId);
      if (!delRes.ok) {
        setErrMsg(delRes);
        toast(delRes);
        return;
      }
      setErrMsg(null);
      toast({ status: 200, code: 'BELGE_SILINDI', message: 'Bağlı servis faturası kasadan kaldırıldı; şimdi bakım kaydını silebilirsiniz.' });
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
      aria-label={`Bakım kaydı silme onayı ${entry.kod}`}
      onMouseDown={(e) => e.target === e.currentTarget && safeClose()}
      data-testid="modal-maint-delete"
    >
      <div className="dx-pal__box dx-panel fig">
        <header className="dx-ph">
          <div className="dx-ph__t">
            <span className="dx-code">BAKIM KAYDI SİLME · SAYAÇ &amp; BELGE KASASI KORUMASI</span>
            <h2 className="dx-ph__h">{entry.kod} · BAKIM KAYDI SİLME</h2>
          </div>
          <div className="dx-ph__a">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={safeClose}>
              KAPAT (ESC)
            </button>
          </div>
        </header>
        <div className="dx-ruler" aria-hidden="true" />
        <form className="dx-pb dx-stack" onSubmit={onConfirmDelete} noValidate>
          <p className="dx-hint">
            <b>{entry.kod}</b> plakalı varlığın <b>{fmtDate(entry.tarih)}</b> tarihli{' '}
            <Tag tone="amb">{entry.bakim_tipi || 'Bakım'}</Tag> kaydını ({entry.fatura_no || entry.belge_no || `BKM-${bakimId}`}) kalıcı olarak silmek üzeresiniz.
          </p>
          {errMsg && (
            <div className="dx-panel fig" role="alert" data-testid="maint-delete-error">
              <div className="dx-pb dx-stack">
                <p className="dx-verdict is-err">
                  <b>{errMsg.status} · {errMsg.code}</b> {errMsg.message}
                </p>
                {canDetachDoc && (
                  <div className="dx-flow__a">
                    <button
                      type="button"
                      className="dx-btn dx-btn--xs dx-btn--line"
                      disabled={busy}
                      onClick={onRemoveLinkedInvoices}
                      data-testid="btn-remove-linked-maint-invoice"
                    >
                      {busy ? 'KALDIRILIYOR…' : 'BAĞLI KASA FATURASINI KALDIR'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--sig" disabled={busy} data-testid="btn-confirm-maint-delete">
              {busy ? 'SİLİNİYOR…' : 'BAKIM KAYDINI SİL'}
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
