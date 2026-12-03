import { useEffect, useRef, useState } from 'react';
import { DATA_SCOPES, subscribeDataChanged } from '@/utils/dataEvents';
import { useDash } from '../../shell/context.js';
import { Panel, Field, Tag, Money } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { nf } from '../../data/format.js';
import { parseTrDecimal } from '../../lib/parseMeter.js';
import {
  fetchOrgBudget,
  getCachedOrgBudget,
  isReportAbortError,
  updateOrgBudget,
} from '../../data/reportsClient.js';

/**
 * ADD-17 — 09 AYAR (SET.06) Kurumsal Filo Bütçesi Formu (React.lazy, <= 135L).
 * Yalnız finans yetkili SYSTEM_ADMIN / FLEET_MANAGER için bağlanır; organizations.aylik_yakit_butcesi + aylik_bakim_butcesi günceller.
 */
export default function SettingsBudgetSection() {
  const { toast } = useDash();
  const storeBudget = useStore((s) => s.butceOzeti);
  const liveReady = useStore((s) => s.liveReady);
  const initial = getCachedOrgBudget() || storeBudget;
  const [summary, setSummary] = useState(initial);
  const [loaded, setLoaded] = useState(Boolean(initial?.butce));
  const [yakitInput, setYakitInput] = useState(
    initial?.butce?.aylik_yakit_butcesi != null ? String(initial.butce.aylik_yakit_butcesi) : ''
  );
  const [bakimInput, setBakimInput] = useState(
    initial?.butce?.aylik_bakim_butcesi != null ? String(initial.butce.aylik_bakim_butcesi) : ''
  );
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const dirtyRef = useRef(false);

  useEffect(() => {
    const hydrated = getCachedOrgBudget() || storeBudget;
    if (!hydrated?.butce) return;
    setSummary(hydrated);
    setLoaded(true);
    if (!dirtyRef.current) {
      setYakitInput(String(hydrated.butce.aylik_yakit_butcesi ?? 0));
      setBakimInput(String(hydrated.butce.aylik_bakim_butcesi ?? 0));
    }
  }, [storeBudget]);

  useEffect(
    () => subscribeDataChanged([DATA_SCOPES.ALL, DATA_SCOPES.BUDGET, DATA_SCOPES.MOVEMENT], () => setReloadSeq((n) => n + 1), { ignoreSource: 'settings-budget' }),
    []
  );

  useEffect(() => {
    if (reloadSeq === 0 && (getCachedOrgBudget()?.butce || storeBudget?.butce || !liveReady)) return undefined;
    const ctrl = new AbortController();
    fetchOrgBudget(ctrl.signal)
      .then((d) => {
        setSummary(d);
        setLoaded(true);
        if (d?.butce && !dirtyRef.current) {
          setYakitInput(String(d.butce.aylik_yakit_butcesi ?? 0));
          setBakimInput(String(d.butce.aylik_bakim_butcesi ?? 0));
        }
      })
      .catch((err) => {
        if (!isReportAbortError(err)) {
          setLoaded(true);
          setBanner({ ok: false, status: err?.response?.status || 500, code: 'BUDGET_LOAD_ERROR', message: 'Bütçe verisi alınamadı.' });
        }
      });
    return () => ctrl.abort();
  }, [reloadSeq, storeBudget, liveReady]);

  const parsedYakit = parseTrDecimal(yakitInput);
  const parsedBakim = parseTrDecimal(bakimInput);
  const previewTotal = (parsedYakit != null && parsedYakit >= 0 ? parsedYakit : 0) + (parsedBakim != null && parsedBakim >= 0 ? parsedBakim : 0);
  const mtd = summary?.mevcut_ay || {};
  const spent = Number(mtd.toplam_gerceklesen || 0);
  const remaining = Math.round((previewTotal - spent) * 100) / 100;
  const pct = previewTotal > 0 ? Math.round((spent / previewTotal) * 1000) / 10 : 0;

  const onSave = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (parsedYakit === null || parsedYakit < 0 || parsedBakim === null || parsedBakim < 0) {
      const bad = { ok: false, status: 422, code: 'INVALID_BUDGET_AMOUNT', message: 'Yakıt ve bakım bütçesi 0 veya pozitif geçerli bir sayı olmalıdır.' };
      setBanner(bad);
      toast(bad);
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      const r = await updateOrgBudget({ aylik_yakit_butcesi: parsedYakit, aylik_bakim_butcesi: parsedBakim });
      setBanner(r);
      toast(r);
      if (r.ok && r.data) {
        dirtyRef.current = false;
        setSummary(r.data);
        setYakitInput(String(r.data.butce.aylik_yakit_butcesi));
        setBakimInput(String(r.data.butce.aylik_bakim_butcesi));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      code="SET.06"
      title="Kurumsal Filo Bütçesi"
      sub="GET · PUT /api/raporlar/butce · SQL NUMERIC cari ay takibi · BUTCE_GUNCELLENDI denetim izi"
      actions={<Tag tone={remaining < 0 && previewTotal > 0 ? 'sig' : 'ok'}>DOLULUK %{nf(pct, 1)}</Tag>}
    >
      {banner && (
        <div className="dx-panel fig" role="status" style={{ marginBottom: 12 }} data-testid="org-budget-banner">
          <div className="dx-pb">
            <p className={`dx-verdict ${banner.ok ? 'is-ok' : 'is-err'}`}>
              <b>{banner.status} · {banner.code}</b> {banner.message}
            </p>
          </div>
        </div>
      )}
      <dl className="dx-kunye">
        <div><dt>toplam_aylik_butce</dt><dd data-testid="org-budget-total-preview"><Money v={previewTotal} /></dd></div>
        <div><dt>cari_ay_gerceklesen ({mtd.ay || 'UTC+3'})</dt><dd><Money v={spent} /></dd></div>
        <div><dt>kalan_butce</dt><dd><span style={remaining < 0 && previewTotal > 0 ? { color: 'var(--sig)', fontWeight: 700 } : undefined}><Money v={remaining} /></span></dd></div>
      </dl>
      <form className="dx-woform" onSubmit={onSave} noValidate data-testid="form-org-budget" data-loaded={loaded ? '1' : '0'}>
        <Field label="aylik_yakit_butcesi (₺)">
          <input name="aylik_yakit_butcesi" inputMode="decimal" disabled={busy} value={yakitInput} onChange={(e) => { dirtyRef.current = true; setYakitInput(e.target.value); }} data-testid="input-org-monthly-budget" />
        </Field>
        <Field label="aylik_bakim_butcesi (₺)">
          <input name="aylik_bakim_butcesi" inputMode="decimal" disabled={busy} value={bakimInput} onChange={(e) => { dirtyRef.current = true; setBakimInput(e.target.value); }} data-testid="input-org-maint-budget" />
        </Field>
        <div className="dx-woform__a is-span">
          <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-save-org-budget">
            {busy ? 'KAYDEDİLİYOR…' : 'BÜTÇEYİ KAYDET'}
          </button>
        </div>
      </form>
    </Panel>
  );
}
