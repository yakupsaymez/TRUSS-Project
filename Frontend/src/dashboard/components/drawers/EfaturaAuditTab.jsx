import { useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Tag } from '../../shell/ui.jsx';
import { fmtDate, nf, signed } from '../../data/format.js';
import { runEfaturaReconcile } from './efaturaErpClient.js';

const MAX_RAW_XML_BYTES = 10 * 1024 * 1024;
const MAX_BATCH_FILES = 20;

const VERDICT_META = {
  TAM_MUTABAKAT_KDV_DAHIL: ['ok', 'Tam Mutabakat (KDV Dahil)'],
  TAM_MUTABAKAT_KDV_HARIC: ['ok', 'Tam Mutabakat (KDV Hariç)'],
  FAZLA_FATURA_SAPMASI: ['sig', 'Fazla Fatura Sapması'],
  EKSIK_FATURA_SAPMASI: ['amb', 'Eksik Tutar Sapması'],
  KAYITSIZ_HARCAMA: ['sig', 'TRUSS Kaydı Bulunamadı'],
  YABANCI_PLAKA: ['err', 'Envanter Dışı Yabancı Plaka'],
  MUKERRER_FATURA: ['amb', 'Mükerrer Fatura'],
  DOVIZLI_FATURA: ['mute', 'Dövizli Fatura (Kur Çevrilmedi)'],
  PLAKA_BULUNAMADI: ['amb', 'Plaka Tespit Edilemedi'],
};

const SOURCE_LABEL = { bakim: 'Bakım Kaydı', is_emri: 'İş Emri' };

export default function EfaturaAuditTab() {
  const { toast } = useDash();
  const [files, setFiles] = useState([]);
  const [xmlText, setXmlText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [report, setReport] = useState(null);

  const handleFilesChange = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;
    if (picked.length > MAX_BATCH_FILES) {
      setError({ status: 422, message: 'Tek seferde en fazla 20 adet GİB e-Fatura XML dosyası seçilebilir.' });
      return;
    }
    const oversize = picked.find((f) => f.size > MAX_RAW_XML_BYTES);
    if (oversize) {
      setError({ status: 413, message: `${oversize.name} dosyası 10 MB üst sınırını aşıyor.` });
      return;
    }
    try {
      const loaded = await Promise.all(picked.map(async (f) => ({ dosya_adi: f.name, xml_metni: await f.text() })));
      setFiles(loaded);
      setError(null);
    } catch {
      setError({ status: 400, message: 'Seçilen XML dosyaları okunamadı. Lütfen UTF-8 kodlamalı dosyalar seçin.' });
    }
  };

  const handleRunAudit = async () => {
    if (busy) return;
    const batch = [...files, ...(xmlText.trim() ? [{ dosya_adi: 'manuel-efatura.xml', xml_metni: xmlText }] : [])];
    if (!batch.length) return;
    setBusy(true);
    setError(null);
    const r = await runEfaturaReconcile(batch);
    setBusy(false);
    toast?.(r);
    if (r.ok && r.data) setReport(r.data);
    else setError(r);
  };

  const summary = report?.summary || null;
  const results = Array.isArray(report?.results) ? report.results : [];
  const hasInput = files.length > 0 || Boolean(xmlText.trim());

  return (
    <div className="dx-stack">
      {error && (
        <div className="dx-panel fig" role="alert" data-testid="efatura-audit-error">
          <div className="dx-pb"><p className="dx-verdict is-err"><b>Denetim Uyarısı ({error.status || 400}):</b> {error.message}</p></div>
        </div>
      )}

      <div className="dx-panel">
        <div className="dx-pb dx-mform dx-stack">
          <div className="dx-imp__a" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <label className="dx-btn dx-btn--xs dx-btn--line dx-file">
              GİB UBL-TR XML Seç (En Fazla 20)
              <input type="file" multiple accept=".xml,text/xml,application/xml" data-testid="input-efatura-xml-files" disabled={busy} onChange={handleFilesChange} />
            </label>
            {files.length > 0 && (
              <>
                <Tag tone="ok">{files.length} XML Dosyası Hazır</Tag>
                <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={() => setFiles([])}>Dosyaları Temizle</button>
              </>
            )}
            <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" data-testid="btn-run-efatura-audit" disabled={busy || !hasInput} onClick={handleRunAudit} style={{ marginLeft: 'auto' }}>
              {busy ? 'Denetleniyor…' : 'Mutabakat Denetimini Çalıştır'}
            </button>
          </div>
          <textarea
            data-testid="textarea-efatura-xml"
            value={xmlText}
            onChange={(e) => { setXmlText(e.target.value); setError(null); }}
            rows={5}
            spellCheck={false}
            placeholder="<Invoice xmlns=&quot;urn:oasis:names:specification:ubl:schema:xsd:Invoice-2&quot;>... Tekil GİB UBL-TR 2.1 XML belgesini buraya yapıştırabilir veya yukarıdan çoklu dosya seçebilirsiniz.</Invoice>"
            aria-label="Tekil e-Fatura UBL-TR XML içeriği"
          />
        </div>
      </div>

      {summary && (
        <div className="dx-panel" data-testid="efatura-audit-summary">
          <div className="dx-pb">
            <p className="dx-imp__sum" style={{ flexWrap: 'wrap' }}>
              <span>İNCELENEN FATURA <b className="c-mono">{summary.invoiceCount ?? 0}</b></span>
              <span>TAM MUTABIK <b className="c-mono">{summary.matchedCount ?? 0}</b></span>
              <span>SAPMA / KAÇAK <b className="c-mono is-amb">{(summary.discrepancyCount ?? 0) + (summary.unregisteredCount ?? 0)}</b></span>
              <span>YABANCI PLAKA <b className="c-mono is-sig">{summary.foreignPlateCount ?? 0}</b></span>
              <span>TOPLAM FATURA <b className="c-mono">{nf(summary.totalInvoicedTl ?? 0, 2)} ₺</b></span>
              <span>NET FAZLA / KAÇAK <b className="c-mono is-sig">{nf(summary.netOverchargeTl ?? 0, 2)} ₺</b></span>
            </p>
          </div>
        </div>
      )}

      {report && (
        <div className="dx-panel">
          <div className="dx-tablewrap">
            <table className="dx-table dx-table--dense" data-testid="efatura-audit-table">
              <thead>
                <tr>
                  <th>Fatura No &amp; Tarih</th>
                  <th>Satıcı Ünvan / VKN</th>
                  <th>Plaka(lar)</th>
                  <th className="c-num">Fatura Tutarı</th>
                  <th className="c-num">TRUSS Karşılığı</th>
                  <th className="c-num">Fark</th>
                  <th>Denetim Kararı &amp; Bulgular</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r, idx) => {
                  const [tone, label] = VERDICT_META[r.verdict] || ['mute', r.verdict || 'İncelendi'];
                  const unapproved = Array.isArray(r.unapprovedLines) ? r.unapprovedLines : [];
                  const foreign = Array.isArray(r.foreignPlates) ? r.foreignPlates : [];
                  return (
                    <tr key={`${r.ettn || r.faturaNo || idx}-${idx}`} className={tone === 'sig' || tone === 'err' ? 'is-sig' : ''}>
                      <td className="c-mono"><b>{r.faturaNo || r.fileName || '—'}</b><div><small className="dx-sub">{fmtDate(r.faturaTarihi)}</small></div></td>
                      <td>
                        <span className="dx-cell-id">
                          <span>{r.satici?.unvan || 'Ünvan Belirtilmedi'}</span>
                          <small className="c-mono">VKN: {r.satici?.vknTckn || '—'}{r.aliciVknUyari ? ' · Alıcı VKN Farklı' : ''}</small>
                        </span>
                      </td>
                      <td className="c-mono">{r.plakalar?.length ? r.plakalar.join(', ') : '—'}</td>
                      <td className="c-num c-mono"><b>{nf(r.odenecekTl ?? 0, 2)} ₺</b><div><small className="dx-sub">Net: {nf(r.kdvHaricTl ?? 0, 2)} ₺</small></div></td>
                      <td className="c-num c-mono">
                        {nf(r.trussEslesenTl ?? 0, 2)} ₺
                        {r.matchedRecord && <div><small className="dx-sub">{SOURCE_LABEL[r.matchedRecord.kaynak] || 'Kayıt'} #{r.matchedRecord.id}</small></div>}
                      </td>
                      <td className="c-num c-mono">{signed(r.farkTl ?? 0, 2)} ₺</td>
                      <td className="c-wrap">
                        <Tag tone={tone}>{label}</Tag>
                        {foreign.length > 0 && <div><small className="dx-sub">Yabancı plaka: {foreign.join(', ')}</small></div>}
                        {unapproved.map((u) => <div key={`${u.satirNo}-${u.ad}`}><small className="dx-sub">Onay dışı kalem: {u.ad} ({nf(u.satirNetTl ?? 0, 2)} ₺)</small></div>)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
