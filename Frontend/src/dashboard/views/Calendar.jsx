import { useMemo, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Tag } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { scopeAssets, can } from '../data/rbac.js';
import { complianceDocs, partsFlat, calendarEvents, WO_LABEL, WO_LIVE } from '../data/derive.js';
import { prefillFromEvent } from '../data/prefill.js';
import { addDays, dayDiff, fmtDate, MONTHS } from '../data/format.js';

const KINDS = [
  ['BELGE', 'Muayene · Sigorta · Kasko · Belge'],
  ['BAKIM', 'Periyodik bakım (parça ömrü)'],
  ['IS_EMRI', 'Planlı iş emri'],
];
const DOW = ['PZT', 'SAL', 'ÇAR', 'PER', 'CUM', 'CMT', 'PAZ'];
const toneOf = (ev) => (ev.days < 0 ? 'sig' : ev.days <= 7 ? 'amb' : ev.days <= 30 ? 'amb2' : 'mute');
const shiftMonth = (ym, k) => {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + k, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** Pazartesi başlangıçlı 6×7 takvim ızgarası (UTC string aritmetiği → saat dilimi kayması yok). */
function gridOf(ym) {
  const first = `${ym}-01`;
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const start = addDays(first, -lead);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/**
 * /app/takvim — Europe/Istanbul (UTC+3) sabitli uyumluluk & planlama takvimi.
 * Yaklaşan/geciken belge ve bakım olayından tek tık ön-dolgulu iş emri.
 */
export default function Calendar() {
  const { role, compose, go } = useDash();
  const S = useStore((s) => s);
  const assets = useMemo(() => scopeAssets(role, S.assets).filter((a) => a.durum !== 'ARSIV'), [role, S.assets]);
  const events = useMemo(() => {
    const ids = new Set(assets.map((a) => a.id));
    const docs = complianceDocs(S.belgeler, assets, S.drivers, S.today);
    const wos = S.is_emirleri.filter((w) => ids.has(w.arac_id));
    return calendarEvents(docs, partsFlat(assets), wos, new Map(assets.map((a) => [a.id, a])), S.today);
  }, [assets, S.belgeler, S.drivers, S.today, S.is_emirleri]);
  const [ym, setYm] = useState(S.today.slice(0, 7));
  const [kinds, setKinds] = useState(() => new Set(KINDS.map((k) => k[0])));
  const [day, setDay] = useState(null);
  const linked = useMemo(() => {
    const m = new Map();
    for (const w of S.is_emirleri) if (WO_LIVE(w)) [w.belge_id, w.parca_id].forEach((k) => k && m.set(k, w));
    return m;
  }, [S.is_emirleri]);

  const shown = events.filter((e) => kinds.has(e.kind));
  const byDay = new Map();
  for (const e of shown) byDay.set(e.tarih, [...(byDay.get(e.tarih) || []), e]);
  const cells = gridOf(ym);
  const agenda = day ? byDay.get(day) || [] : shown.filter((e) => e.days <= 30);
  const overdue = shown.filter((e) => e.days < 0).length;
  const week = shown.filter((e) => e.days >= 0 && e.days <= 7).length;
  const toggle = (k) =>
    setKinds((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n.size ? n : s;
    });
  const act = (e) => {
    if (e.kind === 'IS_EMRI') return go('is-emirleri');
    const w = linked.get(e.id);
    if (w) return go('is-emirleri');
    return compose(prefillFromEvent(e));
  };

  return (
    <div className="dx-view">
      <ViewHead
        idx="06"
        kicker="TAKVİM · UTC+3"
        title="Uyumluluk & Planlama Takvimi"
        serif="Takvim günü sabittir; hiçbir belge saat dilimi yüzünden bir gün erken düşmez."
        meta={
          <>
            <span>
              GECİKEN <b className={overdue ? 'is-sig' : ''}>{overdue}</b>
            </span>
            <span>
              7 GÜN <b>{week}</b>
            </span>
            <span>
              SAAT DİLİMİ <b>İstanbul · UTC+3</b>
            </span>
          </>
        }
      />
      <div className="dx-2col dx-2col--cal">
        <Panel
          code="CAL.01"
          title={`${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`}
          sub="Tık → gün ajandası"
          actions={
            <div className="dx-calnav">
              {(role?.rol === 'SYSTEM_ADMIN' || (role?.rol === 'FLEET_MANAGER' && !(role?.yetkiler?.envanter === false && role?.yetkiler?.zimmet === false && role?.yetkiler?.bakim === false))) && (
                <button type="button" className="dx-btn dx-btn--xs dx-btn--line" data-testid="btn-open-predictive-horizon" onClick={() => window.dispatchEvent(new CustomEvent('truss:open-predictive-isg', { detail: { tab: 'predictive' } }))}>
                  30/60/90G DURUŞ &amp; NAKİT
                </button>
              )}
              <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => setYm((m) => shiftMonth(m, -1))} aria-label="Önceki ay">
                ←
              </button>
              <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => (setYm(S.today.slice(0, 7)), setDay(null))}>
                BUGÜN
              </button>
              <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => setYm((m) => shiftMonth(m, 1))} aria-label="Sonraki ay">
                →
              </button>
            </div>
          }
        >
          <div className="dx-chips dx-chips--pad" role="group" aria-label="Olay türleri">
            {KINDS.map(([k, l]) => (
              <button key={k} type="button" className={`dx-chip ${kinds.has(k) ? 'is-on' : ''}`} aria-pressed={kinds.has(k)} onClick={() => toggle(k)}>
                <i className={`dx-kind is-${k.toLowerCase()}`} aria-hidden="true" /> {l}
              </button>
            ))}
          </div>
          <div className="dx-cal" role="grid" aria-label="Aylık takvim">
            {DOW.map((d) => (
              <span key={d} className="dx-cal__dow" role="columnheader">
                {d}
              </span>
            ))}
            {cells.map((d) => {
              const list = byDay.get(d) || [];
              const out = d.slice(0, 7) !== ym;
              const hot = list.some((e) => e.days < 0);
              return (
                <button type="button" key={d} role="gridcell" className={`dx-cal__d ${out ? 'is-out' : ''} ${d === S.today ? 'is-today' : ''} ${d === day ? 'is-sel' : ''} ${hot ? 'is-hot' : ''}`} onClick={() => setDay(d === day ? null : d)} aria-label={`${fmtDate(d)} · ${list.length} olay`}>
                  <b>{d.slice(8, 10)}</b>
                  <span className="dx-cal__ev">
                    {list.slice(0, 3).map((e) => (
                      <i key={e.id} className={`dx-kind is-${e.kind.toLowerCase()} is-${toneOf(e)}`} title={`${e.title} · ${e.hedef}`} />
                    ))}
                    {list.length > 3 && <small>+{list.length - 3}</small>}
                  </span>
                </button>
              );
            })}
          </div>
        </Panel>
        <Panel code="CAL.02" title={day ? `${fmtDate(day)} ajandası` : 'Geciken + 30 gün'} sub={day ? `${dayDiff(S.today, day)} g · UTC+3` : 'Takvim günü sırasıyla'} actions={day && <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => setDay(null)}>TÜMÜ</button>}>
          <ol className="dx-queue dx-queue--cal">
            {agenda.map((e) => {
              const w = e.kind === 'IS_EMRI' ? e.wo : linked.get(e.id);
              return (
                <li key={`${e.kind}-${e.id}`} className={`is-${toneOf(e)}`}>
                  <Tag tone={toneOf(e)}>{e.days < 0 ? `${e.days}g` : `+${e.days}g`}</Tag>
                  <span className="dx-queue__t">
                    <b>
                      <i className={`dx-kind is-${e.kind.toLowerCase()}`} aria-hidden="true" /> {e.title}
                    </b>
                    <small>
                      {e.hedef} · {fmtDate(e.tarih)}
                    </small>
                  </span>
                  <button type="button" className={`dx-btn dx-btn--xs ${w ? 'dx-btn--lock' : e.days < 0 ? 'dx-btn--sig' : 'dx-btn--line'}`} disabled={!w && !can(role, 'is_emri.ac')} onClick={() => act(e)} data-locked-wo={w?.id || undefined}>
                    {w ? `🔒 ${w.id} · ${WO_LABEL[w.durum]}` : 'İŞ EMRİ →'}
                  </button>
                </li>
              );
            })}
            {!agenda.length && <li className="dx-empty">Bu aralıkta olay yok.</li>}
          </ol>
        </Panel>
      </div>
    </div>
  );
}
