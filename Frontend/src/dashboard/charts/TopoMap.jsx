import { memo, useMemo, useState } from 'react';
import { MAP_W, MAP_H, projector, heightField, contours } from './topo.js';
import { fmtCoord } from '../data/geo.js';
import { assetLabel, STATUS_LABEL } from '../data/derive.js';
import { nf, relTime } from '../data/format.js';

const LEVELS = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95, 1.1, 1.25, 1.4];
const fin = (v, fb = 0) => (Number.isFinite(Number(v)) ? Number(v) : fb);

function extractSvgCoord(svg, clientX, clientY, proj, view) {
  if (!svg) return null;
  if (typeof svg.getScreenCTM === 'function' && typeof svg.createSVGPoint === 'function') {
    try {
      const ctm = svg.getScreenCTM();
      const det = ctm ? ctm.a * ctm.d - ctm.b * ctm.c : 0;
      if (ctm && Number.isFinite(det) && Math.abs(det) >= 1e-12) {
        const pt = svg.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const p = pt.matrixTransform(ctm.inverse());
        if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
          const [la, lo] = proj.inv(p.x, p.y);
          if (Number.isFinite(la) && Number.isFinite(lo)) return [+(la.toFixed(6)), +(lo.toFixed(6))];
        }
      }
    } catch {
      /* Tersinmez CTM durumunda dikdörtgen yedeğine geç */
    }
  }
  if (typeof svg.getBoundingClientRect === 'function') {
    const r = svg.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      const px = view.x + ((clientX - r.left) / r.width) * view.w;
      const py = view.y + ((clientY - r.top) / r.height) * view.h;
      const [la, lo] = proj.inv(px, py);
      if (Number.isFinite(la) && Number.isFinite(lo)) return [+(la.toFixed(6)), +(lo.toFixed(6))];
    }
  }
  return null;
}

const Terrain = memo(function Terrain({ bounds, sites, proj }) {
  const iso = useMemo(() => contours(heightField(sites, proj), LEVELS), [sites, proj]);
  const latStep = bounds.latMax - bounds.latMin > 2 ? 1 : 0.1;
  const lonStep = bounds.lonMax - bounds.lonMin > 3 ? 2 : 0.1;
  const lats = [], lons = [];
  for (let v = Math.ceil(bounds.latMin / latStep) * latStep; v <= bounds.latMax + 1e-9; v += latStep) lats.push(+v.toFixed(1));
  for (let v = Math.ceil(bounds.lonMin / lonStep) * lonStep; v <= bounds.lonMax + 1e-9; v += lonStep) lons.push(+v.toFixed(1));
  return (
    <g className="m-terrain">
      <rect width={MAP_W} height={MAP_H} className="m-bg" />
      {iso.map((c, i) => (
        <path key={c.level} d={c.d} className={i % 5 === 4 ? 'm-iso is-index' : i === 0 ? 'm-iso is-shore' : 'm-iso'} />
      ))}
      {lats.map((v) => {
        const y = fin(proj(v, bounds.lonMin)[1]);
        return (
          <g key={`la${v}`}>
            <line x1="0" x2={MAP_W} y1={y} y2={y} className="m-grat" />
            <text x="6" y={fin(y - 4)} className="m-gt">{v.toFixed(1)}°K</text>
          </g>
        );
      })}
      {lons.map((v) => {
        const x = fin(proj(bounds.latMax, v)[0]);
        return (
          <g key={`lo${v}`}>
            <line x1={x} x2={x} y1="0" y2={MAP_H} className="m-grat" />
            <text x={fin(x + 4)} y={MAP_H - 6} className="m-gt">{v.toFixed(1)}°D</text>
          </g>
        );
      })}
    </g>
  );
});

export default function TopoMap({ bounds, sites = [], points = [], focus, onPick, alerts, pickMode = false, pickedCoord = null, onMapPickCoord = null }) {
  const proj = useMemo(() => projector(bounds), [bounds]);
  const safeBounds = proj.bounds;
  const validSites = useMemo(
    () => (Array.isArray(sites) ? sites.filter((s) => Number.isFinite(Number(s?.enlem)) && Number.isFinite(Number(s?.boylam))) : []),
    [sites]
  );
  const [hov, setHov] = useState(null);
  const [cur, setCur] = useState(null);
  const view = useMemo(() => {
    const s = validSites.find((x) => x.id === focus);
    if (!s) return { x: 0, y: 0, w: MAP_W, h: MAP_H, k: 1 };
    const [cx, cy] = proj(s.enlem, s.boylam);
    const radius = Math.max(0.08, Number(s.r) || 0.24);
    const w = Math.max(240, fin(radius * 111.32 * proj.kmPx * 5.2, MAP_W));
    const h = (w * MAP_H) / MAP_W;
    return { x: fin(cx - w / 2), y: fin(cy - h / 2), w: fin(w, MAP_W), h: fin(h, MAP_H), k: fin(MAP_W / w, 1) };
  }, [focus, validSites, proj]);
  const scaleKm = safeBounds.lonMax - safeBounds.lonMin > 3 ? 100 : 10;
  const kmBar = Math.max(12, fin(proj.kmPx * scaleKm, 60));

  const onMove = (e) => {
    const c = extractSvgCoord(e.currentTarget, e.clientX, e.clientY, proj, view);
    if (c) setCur(c);
  };
  const onSvgClick = (e) => {
    if (!pickMode || typeof onMapPickCoord !== 'function') return;
    const c = extractSvgCoord(e.currentTarget, e.clientX, e.clientY, proj, view);
    if (c) onMapPickCoord({ enlem: c[0], boylam: c[1] });
  };
  const hp = hov && !pickMode ? points.find((p) => p.a.id === hov) : null;
  const sz = fin(1 / Math.sqrt(Math.max(0.01, view.k)), 1);
  const pickedXY = pickedCoord && Number.isFinite(Number(pickedCoord.enlem)) && Number.isFinite(Number(pickedCoord.boylam))
    ? proj(Number(pickedCoord.enlem), Number(pickedCoord.boylam))
    : null;

  return (
    <div className="dx-map">
      <svg
        data-testid="topo-map-svg"
        data-pick-mode={pickMode ? '1' : '0'}
        viewBox={`${fin(view.x)} ${fin(view.y)} ${fin(view.w, MAP_W)} ${fin(view.h, MAP_H)}`}
        className="dx-map__svg"
        style={pickMode ? { cursor: 'crosshair' } : undefined}
        role="img"
        aria-label="Topografik saha haritası"
        onPointerMove={onMove}
        onPointerLeave={() => (setCur(null), setHov(null))}
        onClick={onSvgClick}
      >
        <Terrain bounds={safeBounds} sites={validSites} proj={proj} />
        {validSites.map((s) => {
          const [rawX, rawY] = proj(s.enlem, s.boylam);
          const x = fin(rawX), y = fin(rawY);
          const rr = Math.max(14 * sz, fin(Math.max(0.08, Number(s.r) || 0.24) * 111.32 * proj.kmPx, 36));
          const cnt = Number.isFinite(Number(s.vehicleCount)) ? ` · ${s.vehicleCount}` : '';
          return (
            <g key={s.id} data-testid="map-site-zone" data-site-id={s.id} className={`m-site ${focus === s.id ? 'is-on' : ''}`}>
              <circle cx={x} cy={y} r={rr} style={{ stroke: focus === s.id ? 'var(--sig)' : 'var(--sig-2)' }} />
              <circle cx={x} cy={y} r={fin(Math.max(3 * sz, rr * 0.18), 6)} style={{ fill: 'none', stroke: 'var(--sig)', strokeDasharray: '2 3', opacity: 0.6 }} />
              <text x={fin(x + rr * 0.68)} y={fin(y - rr * 0.68)} style={{ fontSize: fin(11.5 * sz, 11.5) }}>
                {s.id} · {s.ad}{cnt}
              </text>
            </g>
          );
        })}
        {points.map(({ a, x, y }) => {
          const px = fin(x), py = fin(y);
          const cls = `m-pt is-${a.durum.toLowerCase()} ${alerts?.get(a.id) ? `is-${alerts.get(a.id)}` : ''} ${hov === a.id ? 'is-hov' : ''}`;
          const r = fin(5.5 * sz, 5.5);
          const rot = fin(a.rota, 0);
          return (
            <g key={a.id} className={cls} transform={`translate(${px} ${py})`} onPointerEnter={() => setHov(a.id)} onPointerLeave={() => setHov(null)} onClick={(e) => { if (pickMode) return; e.stopPropagation(); onPick(a); }} tabIndex={0} role="button" aria-label={`${a.kod} ${assetLabel(a)}`} onKeyDown={(e) => !pickMode && e.key === 'Enter' && onPick(a)}>
              {alerts?.get(a.id) === 'sig' && <circle r={fin(r * 2.4, 13)} className="m-ring" />}
              {a.sayac_turu === 'KM' ? <circle r={r} /> : <rect x={fin(-r)} y={fin(-r)} width={fin(r * 2, 11)} height={fin(r * 2, 11)} />}
              <path d={`M0 ${fin(-r - 2 * sz)} L0 ${fin(-r - 9 * sz)}`} transform={`rotate(${rot})`} className="m-hdg" />
              {view.k > 1.5 && <text x={fin(r + 4 * sz)} y={fin(3.5 * sz)} style={{ fontSize: fin(10 * sz, 10) }}>{a.kod}</text>}
            </g>
          );
        })}
        {pickedXY && Number.isFinite(pickedXY[0]) && Number.isFinite(pickedXY[1]) && (
          <g data-testid="map-picked-reticle" transform={`translate(${fin(pickedXY[0])} ${fin(pickedXY[1])})`} style={{ pointerEvents: 'none' }}>
            <circle r={fin(11 * sz, 11)} style={{ fill: 'none', stroke: 'var(--sig)', strokeWidth: 1.6, strokeDasharray: '3 2' }} />
            <line x1={fin(-15 * sz)} x2={fin(15 * sz)} y1="0" y2="0" style={{ stroke: 'var(--sig)', strokeWidth: 1.2 }} />
            <line x1="0" x2="0" y1={fin(-15 * sz)} y2={fin(15 * sz)} style={{ stroke: 'var(--sig)', strokeWidth: 1.2 }} />
          </g>
        )}
        <g className="m-scale" transform={`translate(${fin(view.x + view.w - 24 - kmBar)} ${fin(view.y + view.h - 22 * sz)})`}>
          <path d={`M0 -5 V0 H${fin(kmBar, 60)} V-5 M${fin(kmBar / 2, 30)} 0 V-3`} />
          <text x={fin(kmBar / 2, 30)} y={fin(-8 * sz, -8)} textAnchor="middle" style={{ fontSize: fin(10 * sz, 10) }}>{scaleKm} km</text>
        </g>
      </svg>
      <div className="dx-map__hud" aria-live="polite">
        <span>{cur ? `${fmtCoord(cur[0], 'K', 'G')} ${fmtCoord(cur[1], 'D', 'B')}` : 'İMLEÇ · KOORDİNAT'}</span>
        <span>{pickMode ? 'NOKTA SEÇİMİ · HARİTAYA TIKLA' : view.k > 1 ? `ODAK · ×${nf(view.k, 1)}` : 'TÜM SAHALAR · ×1'}</span>
      </div>
      {hp && (
        <div className="dx-tip dx-map__tip">
          <p className="dx-tip__h"><b>{hp.a.kod}</b> {assetLabel(hp.a)}</p>
          <p>{hp.a.sinif.ad} · {STATUS_LABEL[hp.a.durum]} · {nf(hp.a.guncel_sayac)} {hp.a.sayac_turu}</p>
          <p>{fmtCoord(hp.a.enlem, 'K', 'G')} {fmtCoord(hp.a.boylam, 'D', 'B')} · {relTime(hp.a.konum_zamani)}</p>
          <p className="dx-tip__k">TIKLA → TEKNİK ARAÇ DOSYASI</p>
        </div>
      )}
    </div>
  );
}
