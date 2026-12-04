import { Locked, Money, Tag } from '../../shell/ui.jsx';
import { nf } from '../../data/format.js';

const GRADE_TONE = {
  UZMAN: 'ok',
  DENGELI: 'ok',
  GELISTIRILMELI: 'amb',
  RISKLI: 'sig',
  YETERSIZ_VERI: 'mute',
};

const fmtDev = (pct) => {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return '—';
  const n = Number(pct);
  return `${n > 0 ? '+' : ''}${nf(n, 1)}%`;
};

const fmtScore = (val) => (val !== null && val !== undefined ? `${val} / 100` : 'Veri Yok');

export default function OperatorScorecardTable({ operators = [], selectedOp = null, onSelectOp, selfOnly = false, showFinance = false, loading = false }) {
  const km = selectedOp?.kmPool || { fillCount: 0, intervalCount: 0, avgL100Km: null, avgDeviationPct: null };
  const smh = selectedOp?.smhPool || { fillCount: 0, intervalCount: 0, avgLPerHour: null, avgDeviationPct: null };

  return (
    <div className="dx-stack">
      {selectedOp && (
        <div className="dx-panel" data-testid="scorecard-detail-card">
          <div className="dx-pb dx-stack">
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
              <div>
                <span className="dx-code">4 BOYUTLU ADİL PUAN KIRILIMI</span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 4 }}>
                  <b style={{ fontSize: 15 }}>{selectedOp.name}</b>
                  {selectedOp.kvkkAnonymized && <Tag tone="line">KVKK ANONİM</Tag>}
                  <Tag tone={GRADE_TONE[selectedOp.grade] || 'mute'}>{selectedOp.gradeLabel}</Tag>
                  <span className="c-mono">
                    {selectedOp.overallScore !== null ? `Genel Puan: ${selectedOp.overallScore}` : 'Genel Puan: —'}
                  </span>
                </div>
                <small className="dx-sub">
                  Aktif Zimmet: {selectedOp.activePlates?.length ? selectedOp.activePlates.join(', ') : 'Boşta'} · Dönem Zimmet Kesişimi: {selectedOp.assignmentCount}
                </small>
              </div>
              <div>
                <span className="dx-code">DÖNEM YAKIT HARCAMASI</span>
                <div style={{ marginTop: 4 }}>
                  {showFinance ? <Money v={selectedOp.totalFuelSpendTl ?? 0} compact /> : <Locked />}
                </div>
              </div>
            </div>

            <dl className="dx-facts">
              <div>
                <dt>1. Yakıt Verimliliği (%35)</dt>
                <dd className="c-mono">{fmtScore(selectedOp.fuelEfficiencyScore)}</dd>
                <small className="dx-sub" data-testid="scorecard-pool-km">
                  KM Havuzu: {km.avgL100Km !== null ? `${nf(km.avgL100Km, 1)} L/100km (${fmtDev(km.avgDeviationPct)})` : `${km.fillCount} dolum · Aralık yok`}
                </small>
                <div style={{ marginTop: 2 }}>
                  <small className="dx-sub" data-testid="scorecard-pool-smh">
                    SMH Havuzu: {smh.avgLPerHour !== null ? `${nf(smh.avgLPerHour, 1)} L/Saat (${fmtDev(smh.avgDeviationPct)})` : `${smh.fillCount} dolum · Aralık yok`}
                  </small>
                </div>
              </div>
              <div>
                <dt>2. Anomali Disiplini (%25)</dt>
                <dd className="c-mono">{fmtScore(selectedOp.anomalyDisciplineScore)}</dd>
                <small className="dx-sub">
                  Aktif: {selectedOp.activeAnomalyCount} ({selectedOp.criticalAnomalyCount} kritik, {selectedOp.warningAnomalyCount} uyarı) · Muaf yanlış alarm: {selectedOp.ignoredAnomalyCount} (0 ceza)
                </small>
              </div>
              <div>
                <dt>3. Zimmet &amp; 8-Maddeli Muayene (%25)</dt>
                <dd className="c-mono">{fmtScore(selectedOp.custodyDisciplineScore)}</dd>
                <small className="dx-sub">
                  Tamamlanan: {selectedOp.completedInspections}/{selectedOp.expectedInspections} · Dürüst kusur bildirimi: {selectedOp.reportedDefectInspections} (puan kırmaz)
                </small>
              </div>
              <div>
                <dt>4. Hasarsız Operasyon (%15)</dt>
                <dd className="c-mono">{fmtScore(selectedOp.damageFreeScore)}</dd>
                <small className="dx-sub">
                  Hasar iş emri: {selectedOp.damageWoCount} · Rutin arıza/bakım bildirimi ({selectedOp.routineWoCount || 0}) cezadan muaftır
                </small>
              </div>
            </dl>
          </div>
        </div>
      )}

      {!selfOnly && (
        <div className="dx-panel">
          <div className="dx-tablewrap">
            <table className="dx-table dx-table--dense" data-testid="operator-scorecard-table">
              <thead>
                <tr>
                  <th>Operatör</th>
                  <th>Aktif Plaka</th>
                  <th className="c-num">KM Tüketim / Sapma</th>
                  <th className="c-num">SMH Tüketim / Sapma</th>
                  <th className="c-num">Muayene Uyumu</th>
                  <th className="c-num">Anomali / Hasar</th>
                  <th className="c-num">Genel Puan &amp; Seviye</th>
                </tr>
              </thead>
              <tbody>
                {operators.map((op) => {
                  const isSel = selectedOp?.userId === op.userId;
                  return (
                    <tr
                      key={op.userId}
                      className={`${isSel ? 'is-me' : ''} ${op.grade === 'RISKLI' ? 'is-sig' : ''}`}
                      style={{ cursor: 'pointer' }}
                      onClick={() => onSelectOp?.(op.userId)}
                    >
                      <td>
                        <span className="dx-cell-id">
                          <b>{op.name} {op.kvkkAnonymized && <Tag tone="line">KVKK ANONİM</Tag>}</b>
                          <small>#{op.userId} · {op.aktifMi ? 'Aktif' : 'Pasif'}</small>
                        </span>
                      </td>
                      <td className="c-mono">{op.activePlates?.length ? op.activePlates.join(', ') : 'Boşta'}</td>
                      <td className="c-num c-mono">
                        {op.kmPool?.avgL100Km !== null ? `${nf(op.kmPool.avgL100Km, 1)} L/100km (${fmtDev(op.kmPool.avgDeviationPct)})` : '—'}
                      </td>
                      <td className="c-num c-mono">
                        {op.smhPool?.avgLPerHour !== null ? `${nf(op.smhPool.avgLPerHour, 1)} L/Saat (${fmtDev(op.smhPool.avgDeviationPct)})` : '—'}
                      </td>
                      <td className="c-num c-mono">
                        {op.expectedInspections > 0 ? `${op.completedInspections}/${op.expectedInspections}` : '—'}
                        {op.reportedDefectInspections > 0 && <div><small className="dx-sub">{op.reportedDefectInspections} şeffaf bildirim</small></div>}
                      </td>
                      <td className="c-num c-mono">
                        {op.activeAnomalyCount} anomali · {op.damageWoCount} hasar
                        {op.ignoredAnomalyCount > 0 && <div><small className="dx-sub">{op.ignoredAnomalyCount} muaf</small></div>}
                      </td>
                      <td className="c-num">
                        <b className="c-mono" style={{ marginRight: 6 }}>{op.overallScore !== null ? op.overallScore : '—'}</b>
                        <Tag tone={GRADE_TONE[op.grade] || 'mute'}>{op.gradeLabel}</Tag>
                      </td>
                    </tr>
                  );
                })}
                {!operators.length && (
                  <tr>
                    <td colSpan={7} className="dx-empty">
                      {loading ? 'Operatör karneleri hesaplanıyor…' : 'Seçili dönemde operatör kaydı bulunmuyor.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
