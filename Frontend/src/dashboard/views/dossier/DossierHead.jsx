import { useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Money, Tag } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { can } from '../../data/rbac.js';
import { assetLabel, consUnit, STATUS_LABEL } from '../../data/derive.js';
import { nf } from '../../data/format.js';
import { toggleArchive, assignDriver } from '../../data/api.js';
import { fmtCoord, coordStatus, COORD_REASON } from '../../data/geo.js';

const TABS = [
  ['sayac', 'Sayaç kronolojisi'],
  ['zimmet', 'Zimmet / Hasar'],
  ['kasa', 'Belge kasası'],
  ['parca', 'Parça ömrü'],
  ['yakit', 'Yakıt kayıtları'],
];
const statusTone = { AKTIF: 'ok', BOSTA: 'mute', BAKIMDA: 'amb', ARSIV: 'line' };

export default function DossierHead({ a, onClose, tab, setTab }) {
  const { role, toast, finance } = useDash();
  const [busy, setBusy] = useState(false);
  const arch = a.durum === 'ARSIV';
  const tco = a.tco.reduce((s, m) => s + m.yakit + m.bakim, 0);
  const use = a.tco.reduce((s, m) => s + m.kullanim, 0);
  const avgCons = a.dolumlar.length ? a.dolumlar.reduce((s, f) => s + f.tuketim, 0) / a.dolumlar.length : null;
  const cs = coordStatus(a.enlem, a.boylam);

  const onToggleArchive = async () => {
    if (busy) return;
    setBusy(true);
    const r = await toggleArchive(role, a.id);
    setBusy(false);
    toast(r);
  };

  return (
    <header className="dx-dos__h">
      <div className="dx-dos__top">
        <span className="dx-code">TEKNİK ARAÇ DOSYASI · {a.id}</span>
        <button type="button" className="dx-iconbtn" onClick={onClose} aria-label="Dosyayı kapat">
          ×
        </button>
      </div>
      <div className="dx-dos__title">
        <h2>{a.kod}</h2>
        <Tag tone={statusTone[a.durum]}>{STATUS_LABEL[a.durum]}</Tag>
        {arch && <Tag tone="err">409 · VEHICLE_ARCHIVED · SALT-OKUNUR</Tag>}
        {can(role, 'arac.arsiv') && (
          <button
            type="button"
            className="dx-btn dx-btn--xs dx-btn--ghost dx-dos__arch"
            disabled={busy}
            onClick={onToggleArchive}
          >
            {arch ? 'ARŞİVDEN ÇIKAR' : 'ARŞİVE AL'}
          </button>
        )}
      </div>
      <p className="dx-dos__sub">
        {assetLabel(a)} · {a.marka_model} · {a.model_yili} · {a.sinif.ad} · {a.tip === 'ARAC' ? 'ARAÇ' : 'İŞ MAKİNESİ'}
      </p>
      <dl className="dx-facts">
        <div>
          <dt>Sayaç</dt>
          <dd>
            {nf(a.guncel_sayac)} <i>{a.sayac_turu}</i>
          </dd>
        </div>
        <div>
          <dt>Zimmet</dt>
          <dd>{a.zimmetli_surucu.ad}</dd>
        </div>
        <div>
          <dt>Saha</dt>
          <dd>{a.saha.ad}</dd>
        </div>
        <div>
          <dt>TCO · 12a</dt>
          <dd>
            <Money v={tco} compact />
          </dd>
        </div>
        <div>
          <dt>₺/{a.sayac_turu}</dt>
          <dd>{finance ? nf(use ? tco / use : 0, 2) : <span className="dx-money is-lock">•••</span>}</dd>
        </div>
        <div>
          <dt>Ort. tüketim</dt>
          <dd>
            {avgCons ? nf(avgCons, 1) : '—'} <i>{consUnit(a)}</i>
          </dd>
        </div>
        <div>
          <dt>Konum</dt>
          <dd className={cs !== 'OK' ? 'is-amb' : ''} title={cs !== 'OK' ? COORD_REASON[cs] : undefined}>
            {cs === 'OK' ? `${fmtCoord(a.enlem, 'K', 'G')} ${fmtCoord(a.boylam, 'D', 'B')}` : cs}
          </dd>
        </div>
      </dl>
      {can(role, 'zimmet.devret') && !arch && <ZimmetRow a={a} />}
      <div className="dx-tabs" role="tablist" aria-label="Dosya bölümleri">
        {TABS.map(([k, l], i) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-on' : ''} onClick={() => setTab(k)}>
            <i>{String(i + 1).padStart(2, '0')}</i> {l}
          </button>
        ))}
      </div>
    </header>
  );
}

/** Zimmet devri: sürücü başka aktif varlıkta → 409 DRIVER_ALREADY_ASSIGNED · arşivli araç → 409 VEHICLE_ARCHIVED. */
function ZimmetRow({ a }) {
  const { role, toast } = useDash();
  const drivers = useStore((s) => s.drivers);
  const assets = useStore((s) => s.assets);
  const [to, setTo] = useState('');
  const [busyReq, setBusyReq] = useState(false);
  const busy = new Map(assets.filter((x) => x.durum !== 'ARSIV' && x.zimmetli_surucu?.user_id).map((x) => [x.zimmetli_surucu.id, x.kod]));

  const submit = async (e) => {
    e.preventDefault();
    if (!to || busyReq) return;
    setBusyReq(true);
    const r = await assignDriver(role, a.id, to);
    setBusyReq(false);
    toast(r);
    if (r.ok) setTo('');
  };

  return (
    <form className="dx-assign" onSubmit={submit}>
      <span className="dx-code">ZİMMET DEVRİ · POST /api/admin/assign</span>
      <label className="dx-select">
        <span className="dx-sr">Yeni zimmet sürücüsü</span>
        <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Yeni zimmet sürücüsü">
          <option value="">Sürücü seç…</option>
          {a.zimmetli_surucu?.user_id && <option value="__UNASSIGN__">Zimmeti kaldır (Havuza al)</option>}
          {drivers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.ad} · {busy.has(d.id) ? `${busy.get(d.id)} zimmetinde` : 'BOŞTA'}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="dx-btn dx-btn--xs dx-btn--line" disabled={!to || busyReq}>
        DEVRET →
      </button>
    </form>
  );
}
