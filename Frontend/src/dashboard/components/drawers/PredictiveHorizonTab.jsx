import { useEffect, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Locked, Money, Tag } from '../../shell/ui.jsx';
import { can } from '../../data/rbac.js';
import { fmtDate, nf } from '../../data/format.js';
import { downloadPredictiveHorizonCsv, fetchPredictiveHorizon } from './predictiveSiteIsgClient.js';

const COST_SRC_LABEL = {
  ACIK_IS_EMRI: 'Açık İş Emri',
  PARCA_KAYDI: 'Parça Kaydı',
  GECMIS_MEDYAN: 'Havuz Medyanı',
  BELIRSIZ_MALIYET: 'Belirsiz',
};

const bucketMeta = (days) => (days <= 30 ? ['sig', '0–30 Gün Acil'] : days <= 60 ? ['amb', '31–60 Gün'] : ['mute', '61–90 Gün']);

export default function PredictiveHorizonTab({ onClose }) {
  const { role, finance, compose, toast } = useDash();
  const [ufuk, setUfuk] = useState(90);
  const [havuz, setHavuz] = useState('TUMU');
  const [saha, setSaha] = useState('');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [csvBusy, setCsvBusy] = useState(false);
  const [error, setError] = useState(null);

  const canPlanWo = can(role, 'is_emri.ac');
  const trimmedSaha = saha.trim();

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetchPredictiveHorizon({ ufuk, havuz, saha: trimmedSaha }, ctrl.signal).then((r) => {
      if (ctrl.signal.aborted) return;
      setLoading(false);
      if (r.ok && r.data) setReport(r.data);
      else setError(r);
    });
    return () => ctrl.abort();
  }, [ufuk, havuz, trimmedSaha]);

  const handleDownloadCsv = async () => {
    if (csvBusy) return;
    setCsvBusy(true);
    const r = await downloadPredictiveHorizonCsv({ ufuk, havuz, saha: trimmedSaha });
    setCsvBusy(false);
    toast?.(r);
    if (!r.ok) setError(r);
  };

  const planWorkOrder = (ev) => {
    const isLegal = String(ev.vadeTarihi || '') !== '';
    const rawKey = String(ev.eventKey || '');
    const parcaId = !isLegal && rawKey.startsWith('PARCA:') ? `PRC-${rawKey.slice(6)}` : null;
    onClose?.();
    compose({
      arac_id: `ARAC-${ev.aracId}`,
      ...(parcaId ? { parca_id: parcaId } : { belge_id: rawKey, kaynak_belge_anahtari: rawKey }),
      baslik: `${ev.kalemAdi} ${isLegal ? 'yenileme' : 'değişimi'} — ${ev.plaka}`,
      kategori: isLegal ? 'BELGE' : 'BAKIM',
      oncelik: ev.kalanGun <= 15 ? 'YUKSEK' : 'NORMAL',
      termin: ev.tahminiTarih,
      aciklama: `${ev.plaka} (${ev.sahaAdi}) — ${ev.kalemAdi}, tahmini duruş tarihi ${fmtDate(ev.tahminiTarih)}.`,
    });
  };

  const showFinance = Boolean(finance) && Boolean(report?.canFinance) && !report?.financeMasked;
  const summary = report?.summary || {};
  const totalCash = summary.totalEstimatedCashTl ?? summary.estimatedCashTl ?? 0;
  const siteDowntime = Array.isArray(report?.siteDowntime) ? report.siteDowntime : [];
  const events = Array.isArray(report?.events) ? report.events : [];
  const unprojected = Array.isArray(report?.unprojectedVehicles) ? report.unprojectedVehicles : [];

  return (
    <div className="dx-stack">
      {error && (
        <div className="dx-panel fig" role="alert">
          <div className="dx-pb"><p className="dx-verdict is-err"><b>Kestirimci Takvim Uyarısı ({error.status || 400}):</b> {error.message}</p></div>
        </div>
      )}

      <div className="dx-panel">
        <div className="dx-pb dx-mform" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <select data-testid="select-pred-horizon" value={ufuk} onChange={(e) => setUfuk(Number(e.target.value))} aria-label="Projeksiyon ufku">
            <option value={30}>30 Gün</option>
            <option value={60}>60 Gün</option>
            <option value={90}>90 Gün</option>
          </select>
          <select data-testid="select-pred-pool" value={havuz} onChange={(e) => setHavuz(e.target.value)} aria-label="Sayaç havuzu">
            <option value="TUMU">Tüm Havuzlar (KM + SMH)</option>
            <option value="KM">KM · Karayolu Araçları</option>
            <option value="SMH">SMH · İş Makineleri</option>
          </select>
          <input type="search" data-testid="input-pred-site" value={saha} onChange={(e) => setSaha(e.target.value)} placeholder="Şantiye / saha ara…" aria-label="Şantiye veya saha filtresi" style={{ minWidth: 180, flex: '1 1 180px' }} />
          <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" data-testid="btn-download-predictive-csv" disabled={csvBusy || loading} onClick={handleDownloadCsv}>
            {csvBusy ? 'İndiriliyor…' : 'Takvim CSV İndir'}
          </button>
        </div>
      </div>

      <div className="dx-panel" data-testid="predictive-summary-strip">
        <div className="dx-pb">
          <p className="dx-imp__sum" style={{ flexWrap: 'wrap' }}>
            <span>0–30 GÜN ACİL DURUŞ <b className="c-mono is-sig">{summary.urgent30dCount ?? 0}</b></span>
            <span>31–60 GÜN ORTA VADE <b className="c-mono is-amb">{summary.medium31to60dCount ?? 0}</b></span>
            <span>61–90 GÜN PLANLI <b className="c-mono">{summary.planned61to90dCount ?? 0}</b></span>
            <span>TAHMİNİ NAKİT ÇIKIŞI {showFinance ? <Money v={totalCash} compact /> : <Locked />}</span>
          </p>
        </div>
      </div>

      <div className="dx-panel" data-testid="predictive-site-matrix">
        <div className="dx-pb">
          <span className="dx-code">ŞANTİYE DURUŞ MATRİSİ ({siteDowntime.length})</span>
          <div className="dx-sitegrid" style={{ marginTop: 8 }}>
            {siteDowntime.map((st) => (
              <button type="button" key={st.sahaAdi} className={`dx-site ${trimmedSaha === st.sahaAdi ? 'is-on' : ''}`} onClick={() => setSaha(trimmedSaha === st.sahaAdi ? '' : st.sahaAdi)}>
                <span className="dx-code">{st.eventCount} DURUŞ · {st.urgent30dCount} ACİL</span>
                <b>{st.sahaAdi}</b>
                <small>{st.kmVehicleCount} KM araç · {st.smhMachineCount} SMH iş makinesi</small>
                <div style={{ marginTop: 4 }}>{showFinance ? <Money v={st.estimatedCashTl ?? 0} compact /> : <Locked />}</div>
              </button>
            ))}
            {!siteDowntime.length && !loading && <p className="dx-sub">Seçili ufukta beklenen şantiye duruşu bulunmuyor.</p>}
          </div>
        </div>
      </div>

      <div className="dx-panel">
        <div className="dx-tablewrap">
          <table className="dx-table dx-table--dense" data-testid="predictive-events-table">
            <thead>
              <tr>
                <th>Dilim</th><th>Plaka &amp; Sınıf</th><th>Şantiye</th><th>Kalem / Yasal Vade</th>
                <th className="c-num">Kalan Ömür &amp; Hız</th><th>Tahmini Tarih</th><th className="c-num">Tahmini Maliyet</th>
                {canPlanWo && <th className="c-act">Eylem</th>}
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => {
                const [tone, label] = bucketMeta(ev.kalanGun);
                return (
                  <tr key={ev.eventKey} className={tone === 'sig' ? 'is-sig' : ''}>
                    <td><Tag tone={tone}>{label}</Tag></td>
                    <td><span className="dx-cell-id"><b className="c-mono">{ev.plaka}</b><small>{ev.markaModel} · {ev.kategori}</small></span></td>
                    <td>{ev.sahaAdi}</td>
                    <td><span className="dx-cell-id"><b>{ev.kalemAdi}</b><small>{ev.vadeTarihi ? 'Yasal Vade' : 'Parça Bakımı'}</small></span></td>
                    <td className="c-num c-mono">
                      {ev.kalanSayac != null ? `${nf(ev.kalanSayac)} ${ev.sayacTipi}` : `${ev.kalanGun} gün`}
                      <div><small className="dx-sub">{ev.gunlukHiz != null ? `${nf(ev.gunlukHiz, 1)} ${ev.sayacTipi}/gün` : 'Takvim vadesi'}</small></div>
                    </td>
                    <td className="c-mono">{fmtDate(ev.tahminiTarih)}<div><small className="dx-sub">{ev.kalanGun <= 0 ? `${ev.kalanGun}g` : `+${ev.kalanGun}g`}</small></div></td>
                    <td className="c-num">
                      {!showFinance ? <Locked /> : ev.tahminiMaliyetTl != null ? <><Money v={ev.tahminiMaliyetTl} compact /><div><small className="dx-sub">{COST_SRC_LABEL[ev.maliyetKaynagi] || 'Belirsiz'}</small></div></> : <span className="dx-sub">Belirsiz</span>}
                    </td>
                    {canPlanWo && (
                      <td className="c-act">
                        {ev.acikIsEmriId ? <Tag tone="ok">İş Emri #{ev.acikIsEmriId}</Tag> : <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => planWorkOrder(ev)}>İş Emri Planla</button>}
                      </td>
                    )}
                  </tr>
                );
              })}
              {!events.length && <tr><td colSpan={canPlanWo ? 8 : 7} className="dx-empty">{loading ? 'Projeksiyon hesaplanıyor…' : 'Seçili filtre ve ufukta duruş olayı bulunmuyor.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {unprojected.length > 0 && (
        <div className="dx-panel" data-testid="predictive-unprojected-panel">
          <div className="dx-pb">
            <span className="dx-code">SAYAÇ GEÇMİŞİ YETERSİZ VARLIKLAR ({unprojected.length})</span>
            <p className="dx-sub" style={{ marginTop: 4 }}>Yeterli kronolojik sayaç geçmişi oluşmadığından tahmini tarih üretilmedi.</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {unprojected.map((u) => <Tag key={u.aracId} tone="mute">{u.plaka} · {u.sahaAdi} ({u.eksikParcaSayisi} parça)</Tag>)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
