import { useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Panel, Tag, Forbidden } from '../../shell/ui.jsx';
import { can } from '../../data/rbac.js';
import { importLedger } from '../../data/api.js';
import { validateLedger, HOSTILE_SAMPLE, LEDGER_HEADERS } from '../../data/csv.js';
import { addDays } from '../../data/format.js';

const statusTone = { OK: 'ok', NOTR: 'amb', RED: 'sig' };

/** Saldırgan örnek: yer tutucular bugünün UTC+3 tarihine ve sicildeki gerçek sayaçlara bağlanır. */
function hostile(assets, today) {
  const byKod = new Map(assets.map((a) => [a.kod, a]));
  const meter = (kod, add) => String((byKod.get(kod)?.guncel_sayac ?? 1000) + add);
  return HOSTILE_SAMPLE.replace(/__D1__/g, addDays(today, -1))
    .replace(/__D2__/g, addDays(today, -2))
    .replace(/__D3__/g, addDays(today, -3))
    .replace('__S1__', meter('DMP-01', 140))
    .replace('__S2__', meter('EKS-02', 6))
    .replace('__S3__', meter('HFT-04', 90));
}

/**
 * OWASP CSV Injection korumalı içe aktarım: = + - @ TAB CR ile başlayan metin hücreleri ' ile nötrlenir,
 * sayısal/anahtar alanda formül yükü 422 ile reddedilir, arşivli araca yazma 409 VEHICLE_ARCHIVED.
 */
export default function LedgerImport({ assets, today }) {
  const { role, toast } = useDash();
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  if (!can(role, 'hareket.ice_aktar')) {
    return (
      <Panel code="LDG.02" title="CSV İçe Aktarım" sub="POST /api/hareketler/ice-aktar">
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
  const commit = () => {
    const r = importLedger(role, result.accepted);
    toast(r);
    if (r.ok) {
      setResult(null);
      setText('');
    }
  };
  const n = (s) => result?.report.filter((x) => x.status === s).length ?? 0;

  return (
    <Panel code="LDG.02" title="CSV İçe Aktarım · OWASP" sub={`POST /api/hareketler/ice-aktar · başlık: ${LEDGER_HEADERS.join(';')}`}>
      <div className="dx-imp">
        <div className="dx-imp__in">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} spellCheck={false} placeholder={`${LEDGER_HEADERS.join(';')}\n2026-11-26;DMP-01;YAKIT;Opet · Çatalca;312,4;214882;16494,72;FİŞ-88120`} aria-label="CSV içeriği" />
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
            <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" disabled={!result?.accepted.length} onClick={commit}>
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
