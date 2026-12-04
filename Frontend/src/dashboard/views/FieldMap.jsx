import { lazy, Suspense, useMemo, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Seg, Tag } from '../shell/ui.jsx';
import { Drawer } from '../shell/Shell.jsx';
import { useStore } from '../data/store.js';
import { canUpdateVehicleLocation, scopeAssets } from '../data/rbac.js';
import { assetAlerts, assetLabel, complianceDocs, STATUS_LABEL } from '../data/derive.js';
import { coordStatus, COORD_REASON } from '../data/geo.js';
import { relTime } from '../data/format.js';
import { buildTenantSiteModel } from '../lib/tenantSites.js';
import { projector, MAP_W, MAP_H } from '../charts/topo.js';
import TopoMap from '../charts/TopoMap.jsx';

const LazyLocationUpdateDrawer = lazy(() => import('../components/drawers/LocationUpdateDrawer.jsx'));
const rawCoord = (a) => (a.enlem == null || a.boylam == null ? 'null, null' : `${a.enlem}, ${a.boylam}`);

export default function FieldMap() {
  const { role, openVehicle } = useDash();
  const S = useStore((s) => s);
  const assets = useMemo(() => scopeAssets(role, S.assets).filter((a) => a.durum !== 'ARSIV'), [role, S.assets]);
  const docs = useMemo(() => complianceDocs(S.belgeler, assets, S.drivers, S.today), [S.belgeler, assets, S.drivers, S.today]);
  const alerts = useMemo(() => new Map(assets.map((a) => [a.id, assetAlerts(a, docs).level])), [assets, docs]);
  const siteModel = useMemo(() => buildTenantSiteModel(assets, { alertsMap: alerts }), [assets, alerts]);
  const { sites, bounds } = siteModel;
  const proj = useMemo(() => projector(bounds), [bounds]);

  const [tip, setTip] = useState('ALL');
  const [focus, setFocus] = useState('ALL');
  const [orphanDrawer, setOrphanDrawer] = useState(false);
  const [locDrawerOpen, setLocDrawerOpen] = useState(false);
  const [locTargetId, setLocTargetId] = useState('');
  const [pickMode, setPickMode] = useState(false);
  const [pickedCoord, setPickedCoord] = useState(null);

  const canUpdateAny = useMemo(() => assets.some((a) => canUpdateVehicleLocation(role, a)), [assets, role]);

  const { points, orphans, outside } = useMemo(() => {
    const pts = [], orph = [];
    let out = 0;
    for (const a of assets) {
      if (tip !== 'ALL' && a.sayac_turu !== tip) continue;
      const cs = coordStatus(a.enlem, a.boylam);
      if (cs !== 'OK') { orph.push({ a, cs }); continue; }
      const [x, y] = proj(a.enlem, a.boylam);
      if (x < 0 || y < 0 || x > MAP_W || y > MAP_H) out++;
      else pts.push({ a, x, y, siteId: siteModel.siteByVehicleId.get(a.id)?.id || a.saha?.id });
    }
    return { points: pts, orphans: orph, outside: out };
  }, [assets, tip, proj, siteModel.siteByVehicleId]);

  const bySite = (id) => points.filter((p) => p.siteId === id);
  const activeFocus = focus !== 'ALL' && focus !== 'UNLOCATED' && !sites.some((s) => s.id === focus) ? 'ALL' : focus;
  const selectedSiteLabel = activeFocus !== 'ALL' && activeFocus !== 'UNLOCATED' ? sites.find((s) => s.id === activeFocus)?.ad || '' : '';
  const canOpsIsg = role?.rol === 'SYSTEM_ADMIN' || (role?.rol === 'FLEET_MANAGER' && !(role?.yetkiler?.envanter === false && role?.yetkiler?.zimmet === false));

  const openLocFor = (assetId = '', presetCoord = null) => {
    setOrphanDrawer(false);
    setPickMode(false);
    if (assetId) setLocTargetId(assetId);
    if (presetCoord) setPickedCoord(presetCoord);
    setLocDrawerOpen(true);
  };

  return (
    <div className="dx-view">
      <ViewHead
        idx="02"
        kicker="SAHA · KOORDİNAT"
        title="Topografik Saha Haritası"
        serif="Haritada yalnız doğrulanmış konum durur; şüpheli koordinat çekmeceye iner."
        meta={
          <>
            <span>HARİTADA <b>{points.length}</b></span>
            <span>KOORDİNATSIZ <b className={orphans.length ? 'is-sig' : ''}>{orphans.length}</b></span>
            <span>DİNAMİK SAHA <b>{sites.length}</b></span>
            <span>ÇERÇEVE DIŞI <b>{outside}</b></span>
          </>
        }
      />
      <Panel
        code="MAP.01"
        title="Saha Topografyası"
        sub="Dinamik kiracı saha kümeleri (≤ 15 km) · araç (●) / iş makinesi (■) · etkileşimli koordinat atama"
        bodyClass="dx-pb--flush"
        actions={
          <>
            {canOpsIsg && (
              <button type="button" className="dx-btn dx-btn--xs dx-btn--line" data-testid="btn-open-site-isg-manifesto" onClick={() => window.dispatchEvent(new CustomEvent('truss:open-predictive-isg', { detail: { tab: 'isg', site: selectedSiteLabel || '' } }))}>
                ŞANTİYE İSG MANİFESTOSU
              </button>
            )}
            {canUpdateAny && (
              <button type="button" className={`dx-btn dx-btn--xs ${pickMode ? 'dx-btn--sig' : 'dx-btn--line'}`} onClick={() => setPickMode((v) => !v)} data-testid="btn-pick-map-point">
                {pickMode ? 'SEÇİMİ İPTAL ET' : 'HARİTADAN NOKTA SEÇ'}
              </button>
            )}
            {canUpdateAny && (
              <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" onClick={() => openLocFor(locTargetId)} data-testid="btn-open-location-drawer">
                KONUM ATA / GÜNCELLE
              </button>
            )}
            <button type="button" className={`dx-btn dx-btn--xs ${orphans.length ? 'dx-btn--sig' : 'dx-btn--line'}`} onClick={() => setOrphanDrawer(true)}>
              Koordinatsız Araçlar ({orphans.length})
            </button>
          </>
        }
      >
        <div className="dx-filters">
          <Seg label="Odak" value={activeFocus === 'UNLOCATED' ? '' : activeFocus} onChange={setFocus} options={[['ALL', 'TÜM SAHALAR'], ...sites.map((s) => [s.id, `${s.id} · ${bySite(s.id).length}`])]} />
          <button
            type="button"
            className={`dx-btn dx-btn--xs ${activeFocus === 'UNLOCATED' ? 'dx-btn--solid' : orphans.length ? 'dx-btn--sig' : 'dx-btn--line'}`}
            onClick={() => setFocus(activeFocus === 'UNLOCATED' ? 'ALL' : 'UNLOCATED')}
            data-testid="filter-unlocated-assets"
          >
            KONUMSUZ ({orphans.length})
          </button>
          <Seg label="Sayaç türü" value={tip} onChange={setTip} options={[['ALL', 'TÜMÜ'], ['KM', '● ARAÇ'], ['SMH', '■ İŞ MAK.']]} />
          <ul className="dx-legend">
            <li><i className="lg-st is-aktif" />Aktif</li>
            <li><i className="lg-st is-bosta" />Boşta</li>
            <li><i className="lg-st is-bakimda" />Bakımda</li>
            <li><i className="lg-anom" />Kritik uyarı</li>
          </ul>
        </div>
        {pickMode && (
          <div className="dx-pb" data-testid="map-pick-banner">
            <p className="dx-verdict"><b>HARİTADAN NOKTA SEÇİMİ AKTİF</b> — Harita üzerinde hedef noktaya tıklayarak koordinatı çekmeceye aktarın.</p>
          </div>
        )}
        {activeFocus === 'UNLOCATED' && (
          <div className="dx-pb" data-testid="unlocated-assets-panel">
            <ul className="dx-orphans">
              {orphans.map(({ a, cs }) => (
                <li key={a.id}>
                  <span className="dx-cell-id"><b>{a.kod}</b><small>{assetLabel(a)} · {a.marka_model} · {STATUS_LABEL[a.durum]}</small></span>
                  <div className="dx-flow__a">
                    <Tag tone={cs === 'GECERSIZ_0_0' ? 'sig' : 'amb'}>{cs}</Tag>
                    {canUpdateVehicleLocation(role, a) && (
                      <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" onClick={() => openLocFor(a.id)} data-testid="btn-assign-orphan-location">KONUM ATA</button>
                    )}
                    <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => openVehicle(a.id)}>DOSYA →</button>
                  </div>
                </li>
              ))}
              {!orphans.length && <li className="dx-empty">Konumsuz araç bulunmuyor.</li>}
            </ul>
          </div>
        )}
        <TopoMap
          bounds={bounds} sites={sites} points={points}
          focus={activeFocus === 'UNLOCATED' ? 'ALL' : activeFocus}
          alerts={alerts} pickMode={pickMode} pickedCoord={pickedCoord}
          onMapPickCoord={(coord) => { setPickedCoord(coord); setPickMode(false); setLocDrawerOpen(true); }}
          onPick={(a) => openVehicle(a.id)}
        />
      </Panel>
      <div className="dx-sitegrid">
        {sites.map((s) => (
          <button type="button" key={s.id} className={`dx-site ${activeFocus === s.id ? 'is-on' : ''}`} onClick={() => setFocus(activeFocus === s.id ? 'ALL' : s.id)}>
            <span className="dx-code">{s.id} · HAZIRLIK %{s.readinessPct}</span>
            <b>{s.ad}</b>
            <small>{s.vehicleCount} varlık · aktif {s.activeCount} · bakımda {s.maintCount} · uyarı {s.alertCount}</small>
          </button>
        ))}
      </div>
      <Drawer open={orphanDrawer} onClose={() => setOrphanDrawer(false)} label="Koordinatsız araçlar">
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">KONUM DOĞRULAMA KALKANI · GEÇERSİZ VEYA EKSİK KOORDİNAT</span>
            <button type="button" className="dx-iconbtn" onClick={() => setOrphanDrawer(false)} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title"><h2>Koordinatsız Araçlar ({orphans.length})</h2></div>
          <p className="dx-dos__sub">Bu varlıklar haritaya sahte nokta olarak basılmadı. Doğrulanmış saha konumu atanana kadar ayrı tutulur.</p>
        </header>
        <div className="dx-dos__body">
          <ul className="dx-orphans">
            {orphans.map(({ a, cs }) => (
              <li key={a.id}>
                <span className="dx-cell-id"><b>{a.kod}</b><small>{assetLabel(a)} · {a.saha.ad} · {STATUS_LABEL[a.durum]}</small></span>
                <Tag tone={cs === 'GECERSIZ_0_0' ? 'sig' : 'amb'}>{cs}</Tag>
                <code className="dx-orphans__raw">{rawCoord(a)}</code>
                <p>{COORD_REASON[cs]} · son bildirim {a.konum_zamani ? relTime(a.konum_zamani) : 'Bildirim yok'}</p>
                <div className="dx-flow__a">
                  {canUpdateVehicleLocation(role, a) && <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" onClick={() => openLocFor(a.id)}>KONUM ATA</button>}
                  <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => { setOrphanDrawer(false); openVehicle(a.id); }}>DOSYA →</button>
                </div>
              </li>
            ))}
            {!orphans.length && <li className="dx-empty">Tüm varlıkların koordinatı doğrulandı.</li>}
          </ul>
        </div>
      </Drawer>
      {locDrawerOpen && (
        <Suspense fallback={null}>
          <LazyLocationUpdateDrawer
            open={locDrawerOpen} initialAssetId={locTargetId} pickedCoord={pickedCoord}
            onRequestMapPick={(curId) => { if (curId) setLocTargetId(curId); setLocDrawerOpen(false); setPickMode(true); }}
            onClose={() => { setLocDrawerOpen(false); setPickedCoord(null); }}
          />
        </Suspense>
      )}
    </div>
  );
}
