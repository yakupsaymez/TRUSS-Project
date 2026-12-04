import { useEffect, useMemo, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Drawer } from '../../shell/Shell.jsx';
import { Locked, Money, Tag } from '../../shell/ui.jsx';
import OperatorScorecardTable from './OperatorScorecardTable.jsx';
import { downloadOperatorScorecardCsv, fetchOperatorScorecard } from './operatorScorecardClient.js';

export default function OperatorScorecardDrawer({ open, initialUserId = null, onClose }) {
  const { role, finance, toast } = useDash();
  const [gun, setGun] = useState(90);
  const [havuz, setHavuz] = useState('TUMU');
  const [selectedUserId, setSelectedUserId] = useState(initialUserId ? Number(initialUserId) : null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [error, setError] = useState(null);

  const isDriver = role?.rol === 'DRIVER';
  const canView =
    isDriver ||
    role?.rol === 'SYSTEM_ADMIN' ||
    (role?.rol === 'FLEET_MANAGER' &&
      !(
        role?.yetkiler?.ekip === false &&
        role?.yetkiler?.zimmet === false &&
        role?.yetkiler?.envanter === false &&
        role?.yetkiler?.yakit === false &&
        role?.yetkiler?.bakim === false
      ));

  useEffect(() => {
    if (open) {
      setSelectedUserId(initialUserId ? Number(initialUserId) : null);
    }
  }, [open, initialUserId]);

  useEffect(() => {
    if (!open || !canView) return undefined;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetchOperatorScorecard({ gun, havuz }, ctrl.signal).then((r) => {
      if (ctrl.signal.aborted) return;
      setLoading(false);
      if (r.ok && r.data) setReport(r.data);
      else setError(r);
    });
    return () => ctrl.abort();
  }, [open, canView, gun, havuz]);

  const operators = useMemo(() => (Array.isArray(report?.operators) ? report.operators : []), [report]);

  const selectedOp = useMemo(() => {
    if (!operators.length) return null;
    if (selectedUserId !== null) {
      const found = operators.find((o) => Number(o.userId) === Number(selectedUserId));
      if (found) return found;
    }
    return operators[0];
  }, [operators, selectedUserId]);

  if (!open || !canView) return null;

  const handleDownloadCsv = async () => {
    if (csvBusy || isDriver) return;
    setCsvBusy(true);
    const r = await downloadOperatorScorecardCsv({ gun, havuz });
    setCsvBusy(false);
    toast?.(r);
    if (!r.ok) setError(r);
  };

  const showFinance = Boolean(finance) && Boolean(report?.canFinance) && !report?.financeMasked;
  const summary = report?.summary || {};
  const drawerLabel = isDriver
    ? 'Kişisel Verimlilik ve Zimmet Karnem'
    : 'Operatör Verimlilik ve Zimmet Disiplin Karnesi';

  return (
    <Drawer open={open} onClose={onClose} label={drawerLabel}>
      <div data-testid="drawer-operator-scorecard" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <div className="dx-dos__h" style={{ paddingBottom: 12 }}>
          <div className="dx-dos__top">
            <span className="dx-code">OPS.V36 · NORMALİZE TÜKETİM SAPMASI &amp; ZİMMET DİSİPLİN KARNESİ</span>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={onClose}>KAPAT ×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{drawerLabel}</h2>
            <Tag tone="ok">{gun} GÜN</Tag>
            <Tag tone="mute">KM &amp; SMH AYRIK HAVUZ</Tag>
          </div>
        </div>

        <div className="dx-dos__body dx-stack">
          {error && (
            <div className="dx-panel fig" role="alert">
              <div className="dx-pb">
                <p className="dx-verdict is-err">
                  <b>Operatör Karnesi Uyarısı ({error.status || 400}):</b> {error.message}
                </p>
              </div>
            </div>
          )}

          <div className="dx-panel">
            <div className="dx-pb dx-mform" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <select
                data-testid="select-scorecard-days"
                value={gun}
                onChange={(e) => setGun(Number(e.target.value))}
                aria-label="Değerlendirme dönemi"
              >
                <option value={30}>30 Gün</option>
                <option value={90}>90 Gün</option>
                <option value={180}>180 Gün</option>
                <option value={365}>365 Gün</option>
              </select>
              <select
                data-testid="select-scorecard-pool"
                value={havuz}
                onChange={(e) => setHavuz(e.target.value)}
                aria-label="Sayaç havuzu filtresi"
              >
                <option value="TUMU">Tüm Havuzlar (KM + SMH)</option>
                <option value="KM">KM · Karayolu Araçları</option>
                <option value="SMH">SMH · İş Makineleri</option>
              </select>
              {!isDriver && (
                <button
                  type="button"
                  className="dx-btn dx-btn--xs dx-btn--solid"
                  data-testid="btn-download-scorecard-csv"
                  disabled={csvBusy || loading}
                  onClick={handleDownloadCsv}
                >
                  {csvBusy ? 'İndiriliyor…' : 'Karne CSV İndir'}
                </button>
              )}
            </div>
          </div>

          <div className="dx-panel" data-testid="scorecard-summary-strip">
            <div className="dx-pb">
              <p className="dx-imp__sum" style={{ flexWrap: 'wrap' }}>
                <span>DEĞERLENDİRİLEN OPERATÖR <b className="c-mono">{summary.scoredOperators ?? 0} / {summary.totalOperators ?? 0}</b></span>
                <span>{isDriver ? 'GENEL PUANIM' : 'FİLO ORTALAMA PUANI'} <b className="c-mono">{summary.averageScore ?? '—'}</b></span>
                <span>UZMAN OPERATÖR <b className="c-mono">{summary.expertCount ?? 0}</b></span>
                <span>AKTİF ANOMALİ <b className={`c-mono ${(summary.totalActiveAnomalies || 0) > 0 ? 'is-sig' : ''}`}>{summary.totalActiveAnomalies ?? 0}</b></span>
                {!isDriver && (
                  <span>DÖNEM YAKIT TUTARI {showFinance ? <Money v={summary.totalFuelSpendTl ?? 0} compact /> : <Locked />}</span>
                )}
              </p>
            </div>
          </div>

          <OperatorScorecardTable
            operators={operators}
            selectedOp={selectedOp}
            onSelectOp={(uid) => setSelectedUserId(uid)}
            selfOnly={Boolean(report?.selfOnly || isDriver)}
            showFinance={showFinance}
            loading={loading}
          />
        </div>
      </div>
    </Drawer>
  );
}
