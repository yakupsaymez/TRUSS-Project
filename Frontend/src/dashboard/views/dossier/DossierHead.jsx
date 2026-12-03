import { lazy, Suspense, useRef, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Money, Tag } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { can, canUpdateVehicleLocation } from '../../data/rbac.js';
import { assetLabel, consUnit, STATUS_LABEL } from '../../data/derive.js';
import { nf } from '../../data/format.js';
import { toggleArchive, assignDriver } from '../../data/api.js';
import { fmtCoord, coordStatus, COORD_REASON } from '../../data/geo.js';

const LazyAssetEditDrawer = lazy(() => import('../../components/drawers/AssetEditDrawer.jsx'));
const LazyAssetDeleteModal = lazy(() => import('../../components/drawers/AssetDeleteModal.jsx'));
const LazyLocationUpdateDrawer = lazy(() => import('../../components/drawers/LocationUpdateDrawer.jsx'));

const TABS = [
  ['sayac', 'Sayaç kronolojisi'],
  ['zimmet', 'Zimmet / Hasar'],
  ['kasa', 'Belge kasası'],
  ['parca', 'Parça ömrü'],
  ['yakit', 'Yakıt kayıtları'],
  ['bakim', 'Bakım kayıtları'],
];
const statusTone = { AKTIF: 'ok', BOSTA: 'mute', BAKIMDA: 'amb', ARSIV: 'line' };

export default function DossierHead({ a, onClose, tab, setTab, onOpenIsg }) {
  const { role, toast, finance } = useDash();
  const [busy, setBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [locOpen, setLocOpen] = useState(false);
  const busyLockRef = useRef(false);
  const arch = a.durum === 'ARSIV';
  const canWrite = can(role, 'arac.yaz');
  const canLoc = canUpdateVehicleLocation(role, a);
  const tco = a.tco.reduce((s, m) => s + m.yakit + m.bakim, 0);
  const use = a.tco.reduce((s, m) => s + m.kullanim, 0);
  const validFills = a.dolumlar.filter((f) => f.tuketim != null && Number.isFinite(f.tuketim));
  const avgCons = validFills.length ? validFills.reduce((s, f) => s + f.tuketim, 0) / validFills.length : null;
  const cs = coordStatus(a.enlem, a.boylam);

  const runExclusive = async (fn) => {
    if (busyLockRef.current) return;
    busyLockRef.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      busyLockRef.current = false;
      setBusy(false);
    }
  };

  const onToggleArchive = () =>
    runExclusive(async () => {
      const r = await toggleArchive(role, a.id);
      toast(r);
    });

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
        {onOpenIsg && (
          <button
            type="button"
            className="dx-btn dx-btn--xs dx-btn--solid"
            disabled={busy}
            onClick={onOpenIsg}
            data-testid="dossier-isg-trigger"
          >
            İSG DOSYASI
          </button>
        )}
        {role.rol !== 'DRIVER' && (
          <button
            type="button"
            className="dx-btn dx-btn--xs dx-btn--line"
            disabled={busy}
            data-testid="dossier-qr-trigger"
            onClick={() => window.dispatchEvent(new CustomEvent('truss:open-asset-qr', { detail: { assetId: a.id } }))}
          >
            QR ETİKET
          </button>
        )}
        {can(role, 'arac.arsiv') && (
          <button
            type="button"
            className="dx-btn dx-btn--xs dx-btn--ghost dx-dos__arch"
            disabled={busy}
            onClick={onToggleArchive}
          >
            {busy ? 'İŞLENİYOR…' : arch ? 'ARŞİVDEN ÇIKAR' : 'ARŞİVE AL'}
          </button>
        )}
        {canLoc && !arch && (
          <button
            type="button"
            className="dx-btn dx-btn--xs dx-btn--line"
            disabled={busy}
            onClick={() => setLocOpen(true)}
            data-testid="btn-dossier-location"
          >
            KONUM
          </button>
        )}
        {canWrite && !arch && (
          <button
            type="button"
            className="dx-btn dx-btn--xs dx-btn--line"
            disabled={busy}
            onClick={() => setEditOpen(true)}
            data-testid="btn-open-asset-edit"
          >
            DÜZENLE
          </button>
        )}
        {canWrite && (
          <button
            type="button"
            className="dx-btn dx-btn--xs dx-btn--ghost"
            disabled={busy}
            onClick={() => setDeleteOpen(true)}
            data-testid="btn-open-asset-delete"
          >
            SİL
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
            {cs === 'OK' ? `${fmtCoord(a.enlem, 'K', 'G')} ${fmtCoord(a.boylam, 'D', 'B')}` : 'Konum yok'}
          </dd>
        </div>
      </dl>
      {can(role, 'zimmet.devret') && !arch && <ZimmetRow a={a} busy={busy} runExclusive={runExclusive} />}
      <div className="dx-tabs" role="tablist" aria-label="Dosya bölümleri">
        {TABS.map(([k, l], i) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-on' : ''} onClick={() => setTab(k)}>
            <i>{String(i + 1).padStart(2, '0')}</i> {l}
          </button>
        ))}
      </div>
      {editOpen && (
        <Suspense fallback={null}>
          <LazyAssetEditDrawer asset={a} open={editOpen} onClose={() => setEditOpen(false)} />
        </Suspense>
      )}
      {deleteOpen && (
        <Suspense fallback={null}>
          <LazyAssetDeleteModal asset={a} open={deleteOpen} onClose={() => setDeleteOpen(false)} onDeleted={onClose} />
        </Suspense>
      )}
      {locOpen && (
        <Suspense fallback={null}>
          <LazyLocationUpdateDrawer open={locOpen} lockedAsset={a} onClose={() => setLocOpen(false)} />
        </Suspense>
      )}
    </header>
  );
}

function ZimmetRow({ a, busy, runExclusive }) {
  const { role, toast } = useDash();
  const drivers = useStore((s) => s.drivers);
  const assets = useStore((s) => s.assets);
  const [to, setTo] = useState('');
  const assignedMap = new Map(
    assets.filter((x) => x.durum !== 'ARSIV' && x.zimmetli_surucu?.user_id).map((x) => [x.zimmetli_surucu.id, x.kod])
  );

  const submit = (e) => {
    e.preventDefault();
    if (!to || busy) return;
    runExclusive(async () => {
      const r = await assignDriver(role, a.id, to);
      toast(r);
      if (r.ok) setTo('');
    });
  };

  return (
    <form className="dx-assign" onSubmit={submit}>
      <span className="dx-code">AKTİF SÜRÜCÜ ZİMMET DEVRİ</span>
      <label className="dx-select">
        <span className="dx-sr">Yeni zimmet sürücüsü</span>
        <select value={to} disabled={busy} onChange={(e) => setTo(e.target.value)} aria-label="Yeni zimmet sürücüsü">
          <option value="">Sürücü seç…</option>
          {a.zimmetli_surucu?.user_id && <option value="__UNASSIGN__">Zimmeti kaldır (Havuza al)</option>}
          {drivers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.ad} · {assignedMap.has(d.id) ? `${assignedMap.get(d.id)} zimmetinde` : 'BOŞTA'}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="dx-btn dx-btn--xs dx-btn--line" disabled={!to || busy}>
        {busy ? 'DEVREDİLİYOR…' : 'DEVRET →'}
      </button>
    </form>
  );
}
