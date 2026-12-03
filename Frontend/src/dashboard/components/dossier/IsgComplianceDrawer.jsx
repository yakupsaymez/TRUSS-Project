import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Tag } from '../../shell/ui.jsx';
import { downloadVehicleIsgHtml, fetchVehicleIsgDossier } from '../drawers/custodyIsgClient.js';

const VERDICT_META = {
  SAHA_GIRIS_UYGUN: { tone: 'ok', label: 'Saha Girişine Uygun' },
  SARTLI_UYARI: { tone: 'amb', label: 'Şartlı Uyarı' },
  SAHA_GIRIS_ENGELLI: { tone: 'sig', label: 'Saha Girişi Engelli' },
};

const DATE_TONE = { GECERLI: 'ok', YAKLASIYOR_30G: 'amb', SURESI_DOLMUS: 'sig', TANIMSIZ: 'mute' };
const DATE_TEXT = { GECERLI: 'Geçerli', YAKLASIYOR_30G: 'Yaklaşıyor (≤30g)', SURESI_DOLMUS: 'Süresi Dolmuş', TANIMSIZ: 'Tanımsız' };
const INSP_TEXT = { TEMIZ: 'TEMİZ', SAGLAM: 'SAĞLAM', KUSURLU: 'KUSURLU', KRITIK: 'KRİTİK', TESLIM_ALMA: 'Teslim Alma', TESLIM_ETME: 'Teslim Etme' };

const DATE_ROWS = [
  ['muayene', 'Zorunlu Araç Muayenesi'],
  ['sigorta', 'Zorunlu Trafik Sigortası'],
  ['kasko', 'Kasko Poliçesi'],
];

export default function IsgComplianceDrawer({ asset, open, onClose }) {
  const { toast } = useDash();
  const [dossier, setDossier] = useState(null);
  const [loading, setLoading] = useState(false);
  const [dlBusy, setDlBusy] = useState(false);
  const [err, setErr] = useState(null);
  const panelRef = useRef(null);

  const aracNumId = Number(asset?.arac_id || String(asset?.id || '').replace(/\D+/g, ''));

  const safeClose = useCallback(() => {
    if (!dlBusy) onClose?.();
  }, [dlBusy, onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open || !aracNumId) return undefined;
    const ctrl = new AbortController();
    const focusTimer = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    setLoading(true);
    setErr(null);
    fetchVehicleIsgDossier(aracNumId, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) {
          setDossier(data);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (ctrl.signal.aborted || e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED') return;
        setLoading(false);
        setErr({
          status: e?.response?.status || 500,
          code: e?.response?.data?.code || 'ISG_LOAD_ERROR',
          message: e?.response?.data?.message || 'İSG uygunluk dosyası alınamadı.',
        });
      });
    return () => {
      clearTimeout(focusTimer);
      ctrl.abort();
    };
  }, [open, aracNumId]);

  const handleDownloadHtml = async () => {
    if (dlBusy || !aracNumId) return;
    setDlBusy(true);
    try {
      const r = await downloadVehicleIsgHtml(aracNumId, asset?.kod || 'arac');
      toast(r);
    } catch (e) {
      const errObj = { status: e?.status || 500, code: e?.code || 'ISG_EXPORT_ERROR', message: e?.message || 'İSG belgesi indirilemedi.' };
      setErr(errObj);
      toast(errObj);
    } finally {
      setDlBusy(false);
    };
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;
  const vm = VERDICT_META[dossier?.gateVerdict] || { tone: 'mute', label: 'Yükleniyor…' };

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 60 }} data-testid="drawer-isg-compliance">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside
        className="dx-drawer__panel"
        role="dialog"
        aria-modal="true"
        aria-label={`Şantiye İSG uygunluk dosyası ${asset?.kod || ''}`}
        tabIndex={-1}
        ref={panelRef}
      >
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">ŞANTİYE İSG &amp; KAPI UYGUNLUK KONTROLÜ</span>
            <button type="button" className="dx-iconbtn" onClick={safeClose} aria-label="İSG çekmecesini kapat">×</button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '6px 0' }}>
            <strong style={{ fontSize: 18, letterSpacing: '0.02em' }}>{asset?.kod} · İSG UYGUNLUK DOSYASI</strong>
            <Tag tone={vm.tone} data-testid="isg-gate-verdict">{vm.label}</Tag>
            <button
              type="button"
              className="dx-btn dx-btn--xs dx-btn--solid"
              style={{ marginLeft: 'auto' }}
              disabled={dlBusy || loading}
              onClick={handleDownloadHtml}
              data-testid="isg-download-html"
            >
              {dlBusy ? 'HAZIRLANIYOR…' : 'RESMİ İSG BELGESİ İNDİR (.HTML)'}
            </button>
          </div>
        </header>

        <div className="dx-dos__body dx-stack">
          {err && (
            <div className="dx-panel fig" role="alert">
              <div className="dx-pb"><p className="dx-verdict is-err"><b>{err.status} · {err.code}</b> {err.message}</p></div>
            </div>
          )}
          {loading && !dossier && <p className="dx-code">ŞANTİYE İSG UYGUNLUK VERİSİ HESAPLANIYOR…</p>}
          {dossier && (
            <>
              <div className="dx-panel">
                <div className="dx-pb">
                  <p className={`dx-verdict ${dossier.gateVerdict === 'SAHA_GIRIS_UYGUN' ? 'is-ok' : dossier.gateVerdict === 'SAHA_GIRIS_ENGELLI' ? 'is-err' : ''}`}>
                    <b>{vm.label}</b> · Tarih (TRT): {dossier.todayTr} · Saha: {dossier.vehicle.sahaAdi}
                  </p>
                  {(dossier.blockingReasons.length > 0 || dossier.warnings.length > 0) && (
                    <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12 }}>
                      {dossier.blockingReasons.map((r) => <li key={r} style={{ color: 'var(--sig)' }}><b>[ENGEL]</b> {r}</li>)}
                      {dossier.warnings.map((w) => <li key={w} style={{ color: 'var(--amb)' }}>[UYARI] {w}</li>)}
                    </ul>
                  )}
                </div>
              </div>

              <dl className="dx-facts dx-facts--3">
                <div><dt>Aktif Zimmet</dt><dd>{dossier.activeCustody ? dossier.activeCustody.driverName : 'Havuzda'}</dd></div>
                <div><dt>Son 8-Madde Muayene</dt><dd>{dossier.lastInspection ? `${dossier.lastInspection.muayeneTarihi} · ${INSP_TEXT[dossier.lastInspection.genelSonuc] || dossier.lastInspection.genelSonuc}` : 'Kayıt yok'}</dd></div>
                <div><dt>Belge Kasası Kanıtı</dt><dd data-testid="isg-vault-count">{dossier.vaultSummary.totalCount} aktif belge</dd></div>
              </dl>

              <div className="dx-tscroll">
                <table className="dx-table" data-testid="isg-legal-dates-table">
                  <thead>
                    <tr><th>YASAL VADE KALEMİ</th><th>BİTİŞ TARİHİ</th><th>KALAN GÜN</th><th>DURUM</th></tr>
                  </thead>
                  <tbody>
                    {DATE_ROWS.map(([key, label]) => {
                      const d = dossier.legalDates[key] || { date: null, daysRemaining: null, status: 'TANIMSIZ' };
                      return (
                        <tr key={key}>
                          <td><b>{label}</b></td>
                          <td>{d.date || '—'}</td>
                          <td>{d.daysRemaining === null ? '—' : `${d.daysRemaining} g`}</td>
                          <td><Tag tone={DATE_TONE[d.status] || 'mute'}>{DATE_TEXT[d.status] || d.status}</Tag></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="dx-panel">
                <div className="dx-pb" style={{ fontSize: 11 }}>
                  <span className="dx-code">SHA-256 DOĞRULAMA ÖZETİ: {dossier.verificationHash}</span>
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
