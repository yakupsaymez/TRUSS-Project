import { useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Panel, Tag, Forbidden } from '../../shell/ui.jsx';
import { can } from '../../data/rbac.js';
import { importLedger } from '../../data/api.js';
import { validateLedger, HOSTILE_SAMPLE, LEDGER_HEADERS } from '../../data/csv.js';
import { addDays } from '../../data/format.js';

const statusTone = { OK: 'ok', NOTR: 'amb', RED: 'sig' };

function hostile(assets, today) {
  const active = assets.filter((a) => a.durum !== 'ARSIV');
  const k1 = active[0]?.kod || '34 TRS 101';
  const k2 = active[1]?.kod || k1;
  const k3 = active[2]?.kod || k1;
  const archKod = assets.find((a) => a.durum === 'ARSIV')?.kod || '34 TRS 999';
  const byKod = new Map(assets.map((a) => [a.kod, a]));
  const meter = (kod, add) => String((byKod.get(kod)?.guncel_sayac ?? 1000) + add);
  return HOSTILE_SAMPLE.replace(/DMP-01/g, k1)
    .replace(/EKS-02/g, k2)
    .replace(/HFT-04/g, k3)
    .replace(/HFT-12/g, archKod)
    .replace(/__D1__/g, addDays(today, -1))
    .replace(/__D2__/g, addDays(today, -2))
    .replace(/__D3__/g, addDays(today, -3))
    .replace('__S1__', meter(k1, 140))
    .replace('__S2__', meter(k2, 6))
    .replace('__S3__', meter(k3, 90));
}

export default function LedgerImport({ assets, today }) {
  const { role, toast } = useDash();
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  if (!can(role, 'hareket.ice_aktar')) {
    return (
      <Panel code="LDG.02" title="CSV İçe Aktarım" sub="POST /api/yakitlar/toplu-aktar">
        <Forbidden perm="hareket.ice_aktar">{role.etiket} rolü deftere toplu yazamaz. Dışa aktarım yalnız kendi zimmet kapsamınızla sınırlıdır.</Forbidden>
      </Panel>
    );
  }
  const run = (t = text) => setResult(validateLedger(t, assets, today));
  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const t = await file.text();
    setText(t);
    run(t);
    e.target.value = '';
  };
  const commit = async () => {
    if (busy || !result?.accepted.length) return;
    setBusy(true);
    const r = await importLedger(role, result.accepted);
    setBusy(false);
    toast(r);
    if (r.ok) {
      setResult(null);
      setText('');
    }
  };
  const n = (s) => result?.report.filter((x) => x.status === s).length ?? 0;

  return (
    <Panel code="LDG.02" title="CSV İçe Aktarım · OWASP" sub={`POST /api/yakitlar/toplu-aktar · başlık: ${LEDGER_HEADERS.join(';')}`}>
      <div className="dx-imp">
        <div className="dx-imp__in">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} spellCheck={false} placeholder={`${LEDGER_HEADERS.join(';')}\n${today};34 TRS 101;YAKIT;Opet · Gebze;312,4;184500;16494,72;FİŞ-88120`} aria-label="CSV içeriği" />
          <div className="dx-imp__a">
            <label className="dx-btn dx-btn--xs dx-btn--ghost dx-file">
              DOSYA SEÇ (.csv)
              <input type="file" accept=".csv,text/csv" onChange={onFile} />
            </label>
            <button
              type="button"
              className="dx-btn dx-btn--xs dx-btn--ghost"
              onClick={() => {
                const t = hostile(assets, today);
                setText(t);
                run(t);
              }}
            >
              SALDIRGAN ÖRNEK YÜKLE
            </button>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={!text.trim()} onClick={() => run()}>
              DOĞRULA
            </button>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" disabled={busy || !result?.accepted.length} onClick={commit}>
              DEFTERE YAZ · {result?.accepted.length ?? 0} KABUL
            </button>
          </div>
        </div>
        <div className="dx-imp__out" aria-live="polite">
          {result ? (
            <>
              <p className="dx-imp__sum">
                <span>
                  KABUL <b>{n('OK')}</b>
                </span>
                <span>
                  NÖTRLENDİ <b className="is-amb">{n('NOTR')}</b>
                </span>
                <span>
                  RED <b className="is-sig">{n('RED')}</b>
                </span>
              </p>
              <ol className="dx-imp__rep">
                {result.report.map((x) => (
                  <li key={`${x.line}-${x.code}`}>
                    <i>L{String(x.line).padStart(2, '0')}</i>
                    <Tag tone={statusTone[x.status]}>{x.code}</Tag>
                    <span>{x.msg}</span>
                  </li>
                ))}
                {!result.report.length && <li className="dx-empty">Boş dosya.</li>}
              </ol>
            </>
          ) : (
            <p className="dx-hint">
              Hücre <code>=</code> <code>+</code> <code>-</code> <code>@</code> <code>TAB</code> <code>CR</code> ile başlıyorsa tablo yazılımında formül olarak yürütülmesin diye başına <code>&apos;</code> eklenir. Dışa aktarım UTF-8 BOM ile yazılır; Excel Türkçe karakterleri bozmaz.
            </p>
          )}
        </div>
      </div>
    </Panel>
  );
}
