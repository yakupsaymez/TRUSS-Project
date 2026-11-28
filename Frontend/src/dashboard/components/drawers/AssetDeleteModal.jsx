import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Tag } from '../../shell/ui.jsx';
import { toggleArchive } from '../../data/api.js';
import { deleteAssetLive, normalizePlakaPreview } from './assetCatalogClient.js';

export default function AssetDeleteModal({ asset, open, onClose, onDeleted }) {
  const { role, toast } = useDash();
  const [confirmPlate, setConfirmPlate] = useState('');
  const [historyLock, setHistoryLock] = useState(null);
  const [errMsg, setErrMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  const targetPlate = normalizePlakaPreview(asset.plaka || asset.kod);
  const plateMatched = normalizePlakaPreview(confirmPlate) === targetPlate;

  const onConfirmDelete = async (e) => {
    e.preventDefault();
    if (busyRef.current || !plateMatched) return;
    busyRef.current = true;
    setBusy(true);
    setErrMsg(null);
    try {
      const r = await deleteAssetLive(asset.arac_id);
      if (r.ok) {
        toast(r);
        onClose?.();
        onDeleted?.();
        return;
      }
      if (r.status === 409 && (r.code === 'VEHICLE_HAS_HISTORY' || r.code === 'REFERENCED_RECORD_LOCKED')) {
        setHistoryLock(r);
        return;
      }
      setErrMsg(r);
      toast(r);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const onFallbackArchive = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await toggleArchive(role, asset.id);
      toast(r);
      if (r.ok) onClose?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div
      className="dx-pal"
      style={{ zIndex: 62 }}
      role="dialog"
      aria-modal="true"
      aria-label={`Varlık silme onayı ${asset.kod}`}
      onMouseDown={(e) => e.target === e.currentTarget && safeClose()}
      data-testid="modal-asset-delete"
    >
      <div className="dx-pal__box dx-panel fig">
        <header className="dx-ph">
          <div className="dx-ph__t">
            <span className="dx-code">DELETE /api/araclar/{asset.arac_id} · ON DELETE RESTRICT KORUMALI</span>
            <h2 className="dx-ph__h">{asset.kod} · VARLIK SİLME</h2>
          </div>
          <div className="dx-ph__a">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={safeClose}>
              KAPAT (ESC)
            </button>
          </div>
        </header>
        <div className="dx-ruler" aria-hidden="true" />
        <div className="dx-pb dx-stack">
          {historyLock ? (
            <div className="dx-stack" data-testid="asset-delete-history-fallback">
              <p className="dx-verdict is-err">
                <b>409 · {historyLock.code}</b>{' '}
                Bu varlığa ait yasal/operasyonel geçmiş bulunduğu için kalıcı olarak silinemez; veri bütünlüğünü koruyarak arşive alabilirsiniz.
              </p>
              <p className="dx-hint">
                Yakıt, bakım, iş emri, zimmet veya aktif kasa belgesi bulunan varlıklarda <b>ON DELETE RESTRICT</b> kilidi devrededir.
              </p>
              <div className="dx-flow__a">
                {asset.durum !== 'ARSIV' && (
                  <button
                    type="button"
                    className="dx-btn dx-btn--solid"
                    disabled={busy}
                    onClick={onFallbackArchive}
                    data-testid="btn-fallback-archive-asset"
                  >
                    {busy ? 'ARŞİVLENİYOR…' : 'ARŞİVE AL →'}
                  </button>
                )}
                <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>
                  VAZGEÇ (ESC)
                </button>
              </div>
            </div>
          ) : (
            <form className="dx-stack" onSubmit={onConfirmDelete} noValidate>
              <p className="dx-hint">
                <b>{asset.kod}</b> ({asset.marka_model}) kaydını kalıcı silmek üzeresiniz. Yalnız sıfır operasyonel geçmişli varlıklar silinebilir; onay için plakayı girin: <Tag tone="amb">{targetPlate}</Tag>
              </p>
              {errMsg && (
                <p className="dx-verdict is-err" role="alert">
                  <b>{errMsg.status} · {errMsg.code}</b> {errMsg.message}
                </p>
              )}
              <Field label={`Plaka doğrulaması (${targetPlate})`}>
                <input
                  value={confirmPlate}
                  disabled={busy}
                  placeholder={targetPlate}
                  onChange={(e) => setConfirmPlate(e.target.value)}
                  data-testid="input-confirm-delete-plate"
                />
              </Field>
              <div className="dx-flow__a">
                <button
                  type="submit"
                  className="dx-btn dx-btn--sig"
                  disabled={busy || !plateMatched}
                  data-testid="btn-confirm-asset-delete"
                >
                  {busy ? 'DENETLENİYOR…' : 'KALICI OLARAK SİL'}
                </button>
                <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>
                  İPTAL (ESC)
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>,
    host
  );
}
