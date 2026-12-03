import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Seg, Tag } from '../../shell/ui.jsx';
import { sapmaLabel } from '../../data/derive.js';
import { fmtDate, nf } from '../../data/format.js';
import { reviewFuelAnomalyLive } from './fuelClient.js';

const RULE_LABELS = Object.freeze({
  depo_asimi: 'Depo Kapasitesi Aşımı (+%5)',
  ardisik_dolum: 'Ardışık / Sıfır Sayaç Dolumu',
  birim_fiyat_sapma: '30G Medyan Birim Fiyat Sapması',
  yuksek_tuketim: 'Yüksek Tüketim Eşik Aşımı',
});

const UNIT_BY_RULE = (tip, sayacTipi) => {
  if (tip === 'depo_asimi') return 'L';
  if (tip === 'ardisik_dolum') return sayacTipi === 'SMH' ? 'saat' : 'km';
  if (tip === 'birim_fiyat_sapma') return '₺/L';
  return sayacTipi === 'SMH' ? 'L/SMH' : 'L/100km';
};

export default function AnomalyReviewDrawer({ anomaly, open, onClose, onSaved }) {
  const { toast } = useDash();
  const initialDecision = anomaly?.durum === 'yoksayildi' ? 'yoksayildi' : 'incelendi';
  const [durum, setDurum] = useState(initialDecision);
  const [note, setNote] = useState(anomaly?.inceleme_notu || '');
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const dirtyRef = useRef(false);
  const anomIdRef = useRef(anomaly?.anomali_id ? Number(anomaly.anomali_id) : null);
  const panelRef = useRef(null);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) { dirtyRef.current = false; return undefined; }
    const nextId = anomaly?.anomali_id ? Number(anomaly.anomali_id) : null;
    if (anomIdRef.current !== nextId) {
      anomIdRef.current = nextId;
      dirtyRef.current = false;
      setErrBanner(null);
    }
    if (!dirtyRef.current && anomaly) {
      setDurum(anomaly.durum === 'yoksayildi' ? 'yoksayildi' : 'incelendi');
      setNote(anomaly.inceleme_notu || '');
    }
    const id = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(id);
  }, [open, anomaly]);

  if (!open || !anomaly || typeof document === 'undefined') return null;

  const anomaliId = Number(anomaly.anomali_id);
  const unit = UNIT_BY_RULE(anomaly.tip, anomaly.sayac_tipi);
  const pct = anomaly.sapma_yuzdesi != null && Number.isFinite(Number(anomaly.sapma_yuzdesi))
    ? Number(anomaly.sapma_yuzdesi)
    : null;
  const options = anomaly.durum && anomaly.durum !== 'acik'
    ? [['incelendi', 'İNCELENDİ'], ['yoksayildi', 'YOKSAY'], ['acik', 'YENİDEN AÇ']]
    : [['incelendi', 'İNCELENDİ'], ['yoksayildi', 'YOKSAY']];

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current || !anomaliId) return;
    busyRef.current = true;
    setBusy(true);
    setErrBanner(null);
    try {
      const r = await reviewFuelAnomalyLive(anomaliId, { durum, inceleme_notu: note });
      if (!r.ok) {
        setErrBanner(r);
        toast(r);
        return;
      }
      dirtyRef.current = false;
      toast(r);
      onSaved?.(r.anomali);
      onClose?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 60 }} data-testid="drawer-anomaly-review">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={`Yakıt anomalisi incele ${anomaly.plaka}`} tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">YAKIT ANOMALİSİ DENETİM KARARI · KAYIT #{anomaliId}</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{anomaly.plaka} · ANOMALİ KARARI</h2>
            <Tag tone={anomaly.durum === 'acik' ? 'sig' : 'mute'}>{{ acik: 'AÇIK', incelendi: 'İNCELENDİ', yoksayildi: 'YOKSAYILDI' }[anomaly.durum] || 'AÇIK'}</Tag>
          </div>
          <p className="dx-dos__sub">{RULE_LABELS[anomaly.tip] || anomaly.tip} · {fmtDate(anomaly.yakit_tarih)}</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="anomaly-review-error">
              <div className="dx-pb">
                <p className="dx-verdict is-err">
                  <b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}
                </p>
              </div>
            </div>
          )}
          <dl className="dx-facts dx-facts--3">
            <div>
              <dt>Ölçülen değer</dt>
              <dd>{anomaly.olculen_deger != null ? `${nf(Number(anomaly.olculen_deger), 2)} ${unit}` : '—'}</dd>
            </div>
            <div>
              <dt>Beklenen eşik</dt>
              <dd>{anomaly.beklenen_esik != null ? `${nf(Number(anomaly.beklenen_esik), 2)} ${unit}` : '—'}</dd>
            </div>
            <div>
              <dt>Sapma yüzdesi</dt>
              <dd>{pct != null ? sapmaLabel(pct) : '—'}</dd>
            </div>
          </dl>
          {anomaly.aciklama && <p className="dx-note">{anomaly.aciklama}</p>}

          <Field label="Denetim Kararı">
            <div data-testid="seg-anomaly-decision">
              <Seg label="Denetim kararı" value={durum} onChange={(v) => { dirtyRef.current = true; setDurum(v); }} options={options} />
            </div>
          </Field>

          <Field label="İnceleme Notu (Maks. 500 karakter)">
            <textarea
              rows={3}
              maxLength={500}
              disabled={busy}
              value={note}
              placeholder="Örn. Saha rampa yükü doğrulandı, normal operasyonel sapma."
              onChange={(e) => { dirtyRef.current = true; setNote(e.target.value); }}
              data-testid="input-anomaly-note"
            />
          </Field>

          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-anomaly-review">
              {busy ? 'KAYDEDİLİYOR…' : 'KARARI KAYDET ↵'}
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
