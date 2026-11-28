import { useMemo, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Seg, Tag } from '../shell/ui.jsx';
import { Drawer } from '../shell/Shell.jsx';
import { useStore } from '../data/store.js';
import { scopeAssets } from '../data/rbac.js';
import { SITES } from '../data/liveAdapter.js';
import { assetAlerts, assetLabel, complianceDocs, STATUS_LABEL } from '../data/derive.js';
import { coordStatus, COORD_REASON, MAP_BOUNDS } from '../data/geo.js';
import { relTime } from '../data/format.js';
import { projector, MAP_W, MAP_H } from '../charts/topo.js';
import TopoMap from '../charts/TopoMap.jsx';

const rawCoord = (a) => (a.enlem == null || a.boylam == null ? 'null, null' : `${a.enlem}, ${a.boylam}`);

/**
 * /app/harita — Saha Haritası. (0,0) Null-Island, null ve operasyon bölgesi dışı koordinatlar
 * haritaya sahte nokta olarak basılmaz; "Koordinatsız Araçlar (N)" çekmecesinde gerekçesiyle ayrılır.
 */
export default function FieldMap() {
  const { role, openVehicle } = useDash();
  const S = useStore((s) => s);
  const assets = useMemo(() => scopeAssets(role, S.assets).filter((a) => a.durum !== 'ARSIV'), [role, S.assets]);
  const docs = useMemo(() => complianceDocs(S.belgeler, assets, S.drivers, S.today), [S.belgeler, assets, S.drivers, S.today]);
  const [tip, setTip] = useState('ALL');
  const [focus, setFocus] = useState('ALL');
  const [drawer, setDrawer] = useState(false);
  const bounds = S.mapBounds || MAP_BOUNDS;
  const proj = useMemo(() => projector(bounds), [bounds]);

  const { points, orphans, outside } = useMemo(() => {
    const pts = [];
    const orph = [];
    let out = 0;
    for (const a of assets) {
      if (tip !== 'ALL' && a.sayac_turu !== tip) continue;
      const cs = coordStatus(a.enlem, a.boylam);
      if (cs !== 'OK') {
        orph.push({ a, cs });
        continue;
      }
      const [x, y] = proj(a.enlem, a.boylam);
      if (x < 0 || y < 0 || x > MAP_W || y > MAP_H) out++;
      else pts.push({ a, x, y });
    }
    return { points: pts, orphans: orph, outside: out };
  }, [assets, tip, proj]);
  const alerts = useMemo(() => new Map(assets.map((a) => [a.id, assetAlerts(a, docs).level])), [assets, docs]);
  const sites = S.sites || SITES;
  const bySite = (id) => points.filter((p) => p.a.saha.id === id);

  return (
    <div className="dx-view">
      <ViewHead
        idx="02"
        kicker="SAHA · KOORDİNAT"
        title="Topografik Saha Haritası"
        serif="Haritada yalnız doğrulanmış konum durur; şüpheli koordinat çekmeceye iner."
        meta={
          <>
            <span>
              HARİTADA <b>{points.length}</b>
            </span>
            <span>
              KOORDİNATSIZ <b className={orphans.length ? 'is-sig' : ''}>{orphans.length}</b>
            </span>
            <span>
              ÇERÇEVE DIŞI <b>{outside}</b>
            </span>
            <span>
              PROJEKSİYON <b>EŞDİKDÖRTGEN · cos 41°</b>
            </span>
          </>
        }
      />
      <Panel
        code="MAP.01"
        title="Saha Topografyası"
        sub="Eş yükselti eğrileri · saha sınırları · araç (●) / iş makinesi (■) · yön çubuğu"
        bodyClass="dx-pb--flush"
        actions={
          <button type="button" className={`dx-btn dx-btn--xs ${orphans.length ? 'dx-btn--sig' : 'dx-btn--line'}`} onClick={() => setDrawer(true)}>
            Koordinatsız Araçlar ({orphans.length})
          </button>
        }
      >
        <div className="dx-filters">
          <Seg label="Odak" value={focus} onChange={setFocus} options={[['ALL', 'TÜM SAHALAR'], ...sites.map((s) => [s.id, `${s.id} · ${bySite(s.id).length}`])]} />
          <Seg
            label="Sayaç türü"
            value={tip}
            onChange={setTip}
            options={[
              ['ALL', 'TÜMÜ'],
              ['KM', '● ARAÇ'],
              ['SMH', '■ İŞ MAK.'],
            ]}
          />
          <ul className="dx-legend">
            <li>
              <i className="lg-st is-aktif" />
              Aktif
            </li>
            <li>
              <i className="lg-st is-bosta" />
              Boşta
            </li>
            <li>
              <i className="lg-st is-bakimda" />
              Bakımda
            </li>
            <li>
              <i className="lg-anom" />
              Kritik uyarı
            </li>
          </ul>
        </div>
        <TopoMap bounds={bounds} sites={sites} points={points} focus={focus} alerts={alerts} onPick={(a) => openVehicle(a.id)} />
      </Panel>
      <div className="dx-sitegrid">
        {sites.map((s) => {
          const list = bySite(s.id);
          return (
            <button type="button" key={s.id} className={`dx-site ${focus === s.id ? 'is-on' : ''}`} onClick={() => setFocus(focus === s.id ? 'ALL' : s.id)}>
              <span className="dx-code">{s.id}</span>
              <b>{s.ad}</b>
              <small>
                {list.length} varlık · aktif {list.filter((p) => p.a.durum === 'AKTIF').length} · uyarı {list.filter((p) => alerts.get(p.a.id) === 'sig').length}
              </small>
            </button>
          );
        })}
      </div>
      <Drawer open={drawer} onClose={() => setDrawer(false)} label="Koordinatsız araçlar">
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">COORD GUARD · (0,0) · null · ARALIK_DISI</span>
            <button type="button" className="dx-iconbtn" onClick={() => setDrawer(false)} aria-label="Çekmeceyi kapat">
              ×
            </button>
          </div>
          <div className="dx-dos__title">
            <h2>Koordinatsız Araçlar ({orphans.length})</h2>
          </div>
          <p className="dx-dos__sub">Bu varlıklar haritaya sahte nokta olarak basılmadı. Cihaz/yapılandırma düzeltilene kadar konum alanı reddedilir.</p>
        </header>
        <div className="dx-dos__body">
          <ul className="dx-orphans">
            {orphans.map(({ a, cs }) => (
              <li key={a.id}>
                <span className="dx-cell-id">
                  <b>{a.kod}</b>
                  <small>
                    {assetLabel(a)} · {a.saha.ad} · {STATUS_LABEL[a.durum]}
                  </small>
                </span>
                <Tag tone={cs === 'GECERSIZ_0_0' ? 'sig' : 'amb'}>{cs}</Tag>
                <code className="dx-orphans__raw">{rawCoord(a)}</code>
                <p>
                  {COORD_REASON[cs]} · son bildirim {a.konum_zamani ? relTime(a.konum_zamani) : 'Bildirim yok'}
                </p>
                <button
                  type="button"
                  className="dx-btn dx-btn--xs dx-btn--line"
                  onClick={() => {
                    setDrawer(false);
                    openVehicle(a.id);
                  }}
                >
                  DOSYA →
                </button>
              </li>
            ))}
            {!orphans.length && <li className="dx-empty">Tüm varlıkların koordinatı doğrulandı.</li>}
          </ul>
        </div>
      </Drawer>
    </div>
  );
}
