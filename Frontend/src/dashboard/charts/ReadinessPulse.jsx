import { useMemo } from 'react';
import { useDash } from '../shell/context.js';
import { STATUS_LABEL } from '../data/derive.js';
import { nf } from '../data/format.js';
import { buildTenantSiteModel } from '../lib/tenantSites.js';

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
 * ENSTRÜMAN 00 — Filo Hazırlık / Aktiflik Nabzı (OPUS-12).
 * Kiracının gerçek konumlu araçlarından dinamik saha kümelerini (tenantSites) üretir; uydurma saha göstermez.
 */
export default function ReadinessPulse({ assets, parts, openTickets }) {
  const { go } = useDash();
  const live = useMemo(() => assets.filter((a) => a.durum !== 'ARSIV'), [assets]);
  const { sites, unlocatedVehicles, siteByVehicleId } = useMemo(() => buildTenantSiteModel(live), [live]);
  const cnt = (s) => assets.filter((a) => a.durum === s).length;
  const ready = live.length ? (cnt('AKTIF') + cnt('BOSTA')) / live.length : 0;
  const util = live.length ? cnt('AKTIF') / live.length : 0;
  const crit = parts.filter((p) => p.kalan <= 0 || p.ratio < 0.1);

  return (
    <div className="dx-pulse">
      <div className="dx-pulse__big">
        <span>HAZIRLIK</span>
        <b>{live.length ? `%${nf(ready * 100)}` : '—'}</b>
        <small>
          {live.length
            ? `aktiflik %${nf(util * 100)} · bakımda ${cnt('BAKIMDA')} · arşiv ${cnt('ARSIV')}`
            : 'kayıtlı aktif varlık yok'}
        </small>
      </div>
      <div className="dx-pulse__bars">
        {assets.length > 0 && <Row label="TÜM KAPSAM" list={assets} />}
        {sites.map((s) => (
          <Row key={s.id} label={s.ad} list={live.filter((a) => siteByVehicleId.get(a.id)?.id === s.id)} />
        ))}
        {unlocatedVehicles.length > 0 && <Row label="Konumsuz varlıklar" list={unlocatedVehicles} />}
        {sites.length === 0 && (
          <p className="dx-empty" data-testid="pulse-empty-sites">
            Aktif saha konumu yok
          </p>
        )}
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
          <small>Parça ömrü · eşik altı →</small>
        </button>
        <button type="button" className={openTickets ? 'is-amb' : ''} onClick={() => go('talepler')}>
          <span>AÇIK TALEP</span>
          <b>{pad(openTickets)}</b>
          <small>Açık talepler · konsol →</small>
        </button>
      </div>
    </div>
  );
}
