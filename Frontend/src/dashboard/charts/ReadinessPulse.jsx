import { useDash } from '../shell/context.js';
import { useStore } from '../data/store.js';
import { SITES } from '../data/liveAdapter.js';
import { STATUS_LABEL } from '../data/derive.js';
import { nf } from '../data/format.js';

const ORDER = ['AKTIF', 'BOSTA', 'BAKIMDA', 'ARSIV'];
const pad = (n) => String(n).padStart(2, '0');

function Row({ label, list }) {
  return (
    <div className="dx-pulse__row">
      <span>{label}</span>
      <span className="dx-pulse__track" aria-label={`${label}: ${ORDER.map((s) => `${STATUS_LABEL[s]} ${list.filter((a) => a.durum === s).length}`).join(', ')}`}>
        {ORDER.map((s) => {
          const c = list.filter((a) => a.durum === s).length;
          return c ? <i key={s} className={`is-${s.toLowerCase()}`} style={{ flexGrow: c }} title={`${STATUS_LABEL[s]} · ${c}`} /> : null;
        })}
      </span>
      <b>{list.length}</b>
    </div>
  );
}

/**
 * ENSTRÜMAN 00 — Filo Hazırlık / Aktiflik Nabzı.
 * Hazırlık = (AKTİF + BOŞTA) / arşiv dışı varlık · aktiflik = AKTİF / arşiv dışı. Saha kırılımı + kritik sinyaller.
 */
export default function ReadinessPulse({ assets, parts, openTickets }) {
  const { go } = useDash();
  const live = assets.filter((a) => a.durum !== 'ARSIV');
  const cnt = (s) => assets.filter((a) => a.durum === s).length;
  const ready = live.length ? (cnt('AKTIF') + cnt('BOSTA')) / live.length : 0;
  const util = live.length ? cnt('AKTIF') / live.length : 0;
  const crit = parts.filter((p) => p.kalan <= 0 || p.ratio < 0.1);
  const siteCatalog = useStore((s) => s.sites) || SITES;
  const sites = siteCatalog.filter((s) => assets.some((a) => a.saha.id === s.id));
  return (
    <div className="dx-pulse">
      <div className="dx-pulse__big">
        <span>HAZIRLIK</span>
        <b>%{nf(ready * 100)}</b>
        <small>
          aktiflik %{nf(util * 100)} · bakımda {cnt('BAKIMDA')} · arşiv {cnt('ARSIV')}
        </small>
      </div>
      <div className="dx-pulse__bars">
        <Row label="TÜM KAPSAM" list={assets} />
        {sites.map((s) => (
          <Row key={s.id} label={s.ad} list={assets.filter((a) => a.saha.id === s.id)} />
        ))}
        <ul className="dx-legend">
          {ORDER.map((s) => (
            <li key={s}>
              <i className={`lg-st is-${s.toLowerCase()}`} />
              {STATUS_LABEL[s]}
            </li>
          ))}
        </ul>
      </div>
      <div className="dx-pulse__sig">
        <button type="button" className={crit.length ? 'is-sig' : ''} onClick={() => go('parcalar')}>
          <span>KRİTİK PARÇA</span>
          <b>{pad(crit.length)}</b>
          <small>parca_takip · eşik altı →</small>
        </button>
        <button type="button" className={openTickets ? 'is-amb' : ''} onClick={() => go('talepler')}>
          <span>AÇIK TALEP</span>
          <b>{pad(openTickets)}</b>
          <small>acik_sayisi · konsol →</small>
        </button>
      </div>
    </div>
  );
}
