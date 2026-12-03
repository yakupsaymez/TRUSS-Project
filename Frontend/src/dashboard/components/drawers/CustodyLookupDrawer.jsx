import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Seg, Tag } from '../../shell/ui.jsx';
import { exportCustodyResultsCsv, queryCustodyLookup } from './custodyIsgClient.js';
import { CUSTODY_CSV_TEMPLATE_HEADER, buildCustodyTemplateCsv, downloadTemplateFile } from './csvTemplateHelper.js';

const MODES = [['SINGLE', 'TEKİL PLAKA + TARİH/SAAT'], ['BULK', 'TOPLU CEZA / HGS CSV (<=500)']];
const STATUS_TONE = { MATCHED: 'ok', UNASSIGNED_AT_TIMESTAMP: 'amb', VEHICLE_NOT_FOUND: 'sig', INVALID_TIMESTAMP: 'sig', INVALID_PLATE: 'sig' };

export default function CustodyLookupDrawer({ open, onClose }) {
  const { finance, toast } = useDash();
  const [mode, setMode] = useState('SINGLE');
  const [plaka, setPlaka] = useState('');
  const [ihlalTarihSaat, setIhlalTarihSaat] = useState('');
  const [referansNo, setReferansNo] = useState('');
  const [tutar, setTutar] = useState('');
  const [csvText, setCsvText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [response, setResponse] = useState(null);
  const panelRef = useRef(null);

  const safeClose = useCallback(() => { if (!busy) onClose?.(); }, [busy, onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  const handleFilePick = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setCsvText(String(reader.result || ''));
    reader.readAsText(file, 'utf-8');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    const payload = mode === 'BULK' ? { csvText } : { plaka, ihlalTarihSaat, referansNo, ...(finance && tutar ? { tutar } : {}) };
    const res = await queryCustodyLookup(payload);
    setBusy(false);
    if (!res.ok) { setErr(res); toast(res); return; }
    setResponse(res.data);
  };

  const results = Array.isArray(response?.results) ? response.results : [];
  const handleExportCsv = () => { if (results.length) toast(exportCustodyResultsCsv(results, finance)); };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;
  const statusLabel = { MATCHED: 'Eşleşti', UNASSIGNED_AT_TIMESTAMP: 'Zimmet Boşluğu', VEHICLE_NOT_FOUND: 'Araç Bulunamadı', INVALID_TIMESTAMP: 'Geçersiz Tarih/Saat', INVALID_PLATE: 'Geçersiz Plaka' };

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 60 }} data-testid="drawer-custody-lookup">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label="Trafik Cezası ve HGS Tarih-Saat Şoför Zimmet Sorgulayıcı" tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">TARİH VE SAAT BAZLI ZİMMET EŞLEŞTİRİCİ (TRT)</span>
            <button type="button" className="dx-iconbtn" onClick={safeClose} aria-label="Sorgu çekmecesini kapat">×</button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '6px 0' }}>
            <strong style={{ fontSize: 18 }}>CEZA / HGS ŞOFÖR ZİMMET SORGULAYICI</strong>
            <Tag tone="mute">UTC+3 KESİN KRONOLOJİ</Tag>
          </div>
          <div style={{ paddingBottom: 8 }}>
            <Seg label="Sorgu kipi" value={mode} onChange={(m) => { setMode(m); setErr(null); }} options={MODES} />
          </div>
        </header>

        <div className="dx-dos__body dx-stack">
          {err && (
            <div className="dx-panel fig" role="alert" data-testid="custody-lookup-error">
              <div className="dx-pb"><p className="dx-verdict is-err"><b>{err.status} · {err.code}</b> {err.message}</p></div>
            </div>
          )}
          <form className="dx-mform" onSubmit={handleSubmit}>
            {mode === 'SINGLE' ? (
              <div className="dx-grid2">
                <label>
                  <span>ARAÇ PLAKASI *</span>
                  <input value={plaka} onChange={(e) => setPlaka(e.target.value)} placeholder="İl kodu + harf + rakam" required data-testid="custody-input-plate" />
                </label>
                <label>
                  <span>İHLAL TARİH &amp; SAATİ (TRT) *</span>
                  <input value={ihlalTarihSaat} onChange={(e) => setIhlalTarihSaat(e.target.value)} placeholder="GG.AA.YYYY SS:DD veya YYYY-AA-GGTHH:MM" required data-testid="custody-input-ts" />
                </label>
                <label>
                  <span>TUTANAK / HGS REFERANS NO</span>
                  <input value={referansNo} onChange={(e) => setReferansNo(e.target.value)} placeholder="Resmi tutanak / geçiş referans no" data-testid="custody-input-ref" />
                </label>
                {finance && (
                  <label>
                    <span>CEZA / GEÇİŞ TUTARI</span>
                    <input value={tutar} onChange={(e) => setTutar(e.target.value)} placeholder="0,00" data-testid="custody-input-amount" />
                  </label>
                )}
              </div>
            ) : (
              <div className="dx-stack">
                <div className="dx-tools">
                  <span className="dx-code">ŞABLON: {CUSTODY_CSV_TEMPLATE_HEADER} (Maks. 500 satır)</span>
                  <button
                    type="button"
                    className="dx-btn dx-btn--xs dx-btn--ghost"
                    onClick={() => downloadTemplateFile('zimmet-sorgu', buildCustodyTemplateCsv(), 'csv')}
                    data-testid="custody-template-btn"
                  >
                    BOŞ ŞABLON İNDİR (.CSV)
                  </button>
                  <input type="file" accept=".csv,.txt" onChange={handleFilePick} aria-label="Ceza CSV dosyası seç" style={{ fontSize: 11 }} />
                </div>
                <textarea
                  rows={5}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder={`${CUSTODY_CSV_TEMPLATE_HEADER}\n<PLAKA>;<GG.AA.YYYY>;<SS:DD>;<TUTANAK_NO>`}
                  required
                  data-testid="custody-input-csv"
                  style={{ width: '100%', padding: 8, background: 'var(--well)', border: '1px solid var(--well-border)', color: 'var(--ink)', fontFamily: 'var(--font-mono)', fontSize: 12 }}
                />
              </div>
            )}
            <div className="dx-tools" style={{ marginTop: 10 }}>
              <button type="submit" className="dx-btn dx-btn--xs dx-btn--solid" disabled={busy} data-testid="custody-submit-btn">
                {busy ? 'SORGULANIYOR…' : 'ZİMMET EŞLEŞTİR →'}
              </button>
              {results.length > 0 && (
                <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={handleExportCsv} data-testid="custody-export-csv">
                  SONUÇLARI İNDİR (.CSV · {results.length})
                </button>
              )}
            </div>
          </form>

          {results.length > 0 && (
            <div className="dx-tscroll">
              <table className="dx-table" data-testid="custody-results-table">
                <thead>
                  <tr><th>PLAKA</th><th>İHLAL ZAMANI (TRT)</th><th>DURUM</th><th>SORUMLU ŞOFÖR / KOMŞU ZİMMET</th><th>REFERANS</th></tr>
                </thead>
                <tbody>
                  {results.map((r, idx) => (
                    <tr key={`${r.rowNo}-${idx}`}>
                      <td><b>{r.plaka || r.plakaInput || '—'}</b></td>
                      <td>{r.violationDisplayTr || r.violationTimestamp || '—'}</td>
                      <td><Tag tone={STATUS_TONE[r.matchStatus] || 'mute'}>{statusLabel[r.matchStatus] || r.matchStatus}</Tag></td>
                      <td>
                        {r.matchStatus === 'MATCHED' ? <b>{r.driverName}</b> : r.matchStatus === 'UNASSIGNED_AT_TIMESTAMP' ? (
                          <small className="dx-dim">
                            Atanmamış
                            {r.nearestPriorCustody ? ` · Önceki: ${r.nearestPriorCustody.driverName}` : ''}
                            {r.nearestNextCustody ? ` · Sonraki: ${r.nearestNextCustody.driverName}` : ''}
                          </small>
                        ) : <span className="dx-dim">—</span>}
                      </td>
                      <td>{r.referansNo || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </aside>
    </div>,
    host
  );
}
