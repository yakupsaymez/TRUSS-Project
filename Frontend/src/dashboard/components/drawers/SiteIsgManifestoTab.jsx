import { useEffect, useMemo, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Seg, Tag } from '../../shell/ui.jsx';
import { downloadSiteIsgManifestoHtml, fetchSiteIsgManifesto } from './predictiveSiteIsgClient.js';

const VERDICT_OPTIONS = [
  ['ALL', 'Tümü'],
  ['ENGEL', 'Saha Girişi Engeli'],
  ['UYARI', 'Şartlı Uyarı'],
  ['UYGUN', 'Saha Girişine Uygun'],
];

const classifyGateText = (text) => {
  const s = String(text || '').toLocaleLowerCase('tr-TR');
  if (s.includes('engel')) return { key: 'ENGEL', tone: 'sig' };
  if (s.includes('şartlı') || s.includes('uyarı')) return { key: 'UYARI', tone: 'amb' };
  return { key: 'UYGUN', tone: 'ok' };
};

export default function SiteIsgManifestoTab({ initialSite = '' }) {
  const { toast } = useDash();
  const [saha, setSaha] = useState(initialSite || '');
  const [verdict, setVerdict] = useState('ALL');
  const [manifesto, setManifesto] = useState(null);
  const [knownSites, setKnownSites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [htmlBusy, setHtmlBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setSaha(initialSite || '');
  }, [initialSite]);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetchSiteIsgManifesto(saha ? { saha } : {}, ctrl.signal).then((r) => {
      if (ctrl.signal.aborted) return;
      setLoading(false);
      if (r.ok && r.data) {
        setManifesto(r.data);
        if (!saha && Array.isArray(r.data.sites)) {
          setKnownSites(r.data.sites.map((st) => st.sahaAdi).filter(Boolean));
        }
      } else {
        setError(r);
      }
    });
    return () => ctrl.abort();
  }, [saha]);

  const handleDownloadHtml = async () => {
    if (htmlBusy) return;
    setHtmlBusy(true);
    const r = await downloadSiteIsgManifestoHtml(saha ? { saha } : {});
    setHtmlBusy(false);
    toast?.(r);
    if (!r.ok) setError(r);
  };

  const sites = useMemo(() => (Array.isArray(manifesto?.sites) ? manifesto.sites : []), [manifesto]);
  const siteOptions = useMemo(
    () => Array.from(new Set([saha, ...knownSites, ...sites.map((st) => st.sahaAdi)].filter(Boolean))),
    [saha, knownSites, sites]
  );
  const allRows = useMemo(() => (Array.isArray(manifesto?.rows) ? manifesto.rows : []), [manifesto]);
  const filteredRows = useMemo(
    () => (verdict === 'ALL' ? allRows : allRows.filter((r) => classifyGateText(r.kapi_karari).key === verdict)),
    [allRows, verdict]
  );

  const sum = manifesto?.summary || {};
  const pulse = manifesto?.executivePulse || {};
  const rawHash = String(manifesto?.manifestoHash || '');
  const shortHash = rawHash.length >= 16 ? `${rawHash.slice(0, 12)}…${rawHash.slice(-6)}` : '—';

  return (
    <div className="dx-stack">
      {error && (
        <div className="dx-panel fig" role="alert">
          <div className="dx-pb"><p className="dx-verdict is-err"><b>İSG Manifestosu Uyarısı ({error.status || 400}):</b> {error.message}</p></div>
        </div>
      )}

      <div className="dx-panel">
        <div className="dx-pb dx-mform" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <select data-testid="select-manifesto-site" value={saha} onChange={(e) => setSaha(e.target.value)} aria-label="Şantiye seçimi">
            <option value="">Tüm Şantiyeler</option>
            {siteOptions.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <Seg label="Kapı kararı filtresi" value={verdict} onChange={setVerdict} options={VERDICT_OPTIONS} />
          <button
            type="button"
            className="dx-btn dx-btn--xs dx-btn--solid"
            data-testid="btn-download-site-manifesto-html"
            disabled={htmlBusy || loading}
            onClick={handleDownloadHtml}
            style={{ marginLeft: 'auto' }}
          >
            {htmlBusy ? 'Hazırlanıyor…' : 'Toplu A4 İSG Manifestosu İndir (.HTML)'}
          </button>
        </div>
      </div>

      <div className="dx-panel" data-testid="site-manifesto-summary">
        <div className="dx-pb">
          <p className="dx-imp__sum" style={{ flexWrap: 'wrap' }}>
            <span>AKTİF VARLIK <b className="c-mono">{sum.totalCount ?? 0}</b></span>
            <span>SAHA GİRİŞİNE UYGUN <b className="c-mono">{sum.readyCount ?? 0} (%{sum.readinessPct ?? 0})</b></span>
            <span>ŞARTLI UYARI <b className="c-mono is-amb">{sum.warningCount ?? 0}</b></span>
            <span>KAPI ENGELİ <b className="c-mono is-sig">{sum.blockedCount ?? 0}</b></span>
            <span>7G MUAYENE / İŞ EMRİ <b className="c-mono">{pulse.completedInspections7d ?? 0} / {pulse.openWorkOrdersCount ?? 0}</b></span>
            <span title={rawHash}>SHA-256 MÜHÜR <b className="c-mono">{shortHash}</b></span>
          </p>
        </div>
      </div>

      <div className="dx-panel" data-testid="site-readiness-grid">
        <div className="dx-pb">
          <span className="dx-code">ŞANTİYE HAZIRLIK KARTLARI ({sites.length})</span>
          <div className="dx-sitegrid" style={{ marginTop: 8 }}>
            {sites.map((st) => (
              <button type="button" key={st.sahaAdi} className={`dx-site ${saha === st.sahaAdi ? 'is-on' : ''}`} onClick={() => setSaha(saha === st.sahaAdi ? '' : st.sahaAdi)}>
                <span className="dx-code">HAZIRLIK %{st.readinessPct} · {st.totalCount} VARLIK</span>
                <b>{st.sahaAdi}</b>
                <small>Uygun: {st.readyCount} · Uyarı: {st.warningCount} · Engel: {st.blockedCount}</small>
              </button>
            ))}
            {!sites.length && !loading && <p className="dx-sub">Kayıtlı aktif şantiye varlığı bulunmuyor.</p>}
          </div>
        </div>
      </div>

      <div className="dx-panel">
        <div className="dx-tablewrap">
          <table className="dx-table dx-table--dense" data-testid="site-manifesto-table">
            <thead>
              <tr>
                <th>Plaka &amp; Model</th>
                <th>Şantiye</th>
                <th>Kapı Kararı</th>
                <th>Muayene / Sigorta / Kasko</th>
                <th>Aktif Sürücü</th>
                <th>Engelleme ve Uyarı Açıklaması</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((r) => {
                const meta = classifyGateText(r.kapi_karari);
                return (
                  <tr key={r.plaka} className={meta.tone === 'sig' ? 'is-sig' : ''}>
                    <td><span className="dx-cell-id"><b className="c-mono">{r.plaka}</b><small>{r.marka_model} · {r.guncel_sayac} {r.sayac_tipi}</small></span></td>
                    <td>{r.saha}</td>
                    <td><Tag tone={meta.tone}>{r.kapi_karari}</Tag></td>
                    <td className="c-wrap">
                      <small>M: {r.muayene_durum} · S: {r.sigorta_durum} · K: {r.kasko_durum}</small>
                    </td>
                    <td><span className="dx-cell-id"><span>{r.aktif_sofor || 'Havuzda'}</span><small>{r.son_saha_muayenesi}</small></span></td>
                    <td className="c-wrap"><small>{r.aciklama || 'Tam uyumlu'}</small></td>
                  </tr>
                );
              })}
              {!filteredRows.length && (
                <tr><td colSpan={6} className="dx-empty">{loading ? 'Şantiye İSG manifestosu yükleniyor…' : 'Seçili filtreye uygun varlık bulunmuyor.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
