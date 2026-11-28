import { memo, useMemo, useState } from 'react';
import { MAP_W, MAP_H, projector, heightField, contours } from './topo.js';
import { fmtCoord } from '../data/geo.js';
import { assetLabel, STATUS_LABEL } from '../data/derive.js';
import { nf, relTime } from '../data/format.js';

const LEVELS = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95, 1.1, 1.25, 1.4];

const Terrain = memo(function Terrain({ bounds, sites, proj }) {
  const iso = useMemo(() => contours(heightField(sites, proj), LEVELS), [sites, proj]);
  const latStep = bounds.latMax - bounds.latMin > 2 ? 1 : 0.1;
  const lonStep = bounds.lonMax - bounds.lonMin > 3 ? 2 : 0.1;
  const lats = [];
  const lons = [];
  for (let v = Math.ceil(bounds.latMin / latStep) * latStep; v <= bounds.latMax + 1e-9; v += latStep) lats.push(+v.toFixed(1));
  for (let v = Math.ceil(bounds.lonMin / lonStep) * lonStep; v <= bounds.lonMax + 1e-9; v += lonStep) lons.push(+v.toFixed(1));
  return (
    <g className="m-terrain">
      <rect width={MAP_W} height={MAP_H} className="m-bg" />
      {iso.map((c, i) => (
        <path key={c.level} d={c.d} className={i % 5 === 4 ? 'm-iso is-index' : i === 0 ? 'm-iso is-shore' : 'm-iso'} />
      ))}
      {lats.map((v) => {
        const y = proj(v, bounds.lonMin)[1];
        return (
          <g key={`la${v}`}>
            <line x1="0" x2={MAP_W} y1={y} y2={y} className="m-grat" />
            <text x="6" y={y - 4} className="m-gt">
              {v.toFixed(1)}°K
            </text>
          </g>
        );
      })}
      {lons.map((v) => {
        const x = proj(bounds.latMax, v)[0];
        return (
          <g key={`lo${v}`}>
            <line x1={x} x2={x} y1="0" y2={MAP_H} className="m-grat" />
            <text x={x + 4} y={MAP_H - 6} className="m-gt">
              {v.toFixed(1)}°D
            </text>
          </g>
        );
      })}
    </g>
  );
});

/**
 * ENSTRÜMAN 04 — Topografik saha haritası (özel SVG, harici kütüphane yok).
 * FE-BUG-16: getScreenCTM() null / tersinmez matris koruması + 0.08° sınır tamponu ile sıfır NaN garantisi.
 */
export default function TopoMap({ bounds, sites = [], points = [], focus, onPick, alerts }) {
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
    const w = Math.max(240, radius * 111.32 * proj.kmPx * 5.2);
    const h = (w * MAP_H) / MAP_W;
    return { x: cx - w / 2, y: cy - h / 2, w, h, k: MAP_W / w };
  }, [focus, validSites, proj]);
  const scaleKm = safeBounds.lonMax - safeBounds.lonMin > 3 ? 100 : 10;
  const kmBar = proj.kmPx * scaleKm;

  const onMove = (e) => {
    const svg = e.currentTarget;
    if (!svg || typeof svg.getScreenCTM !== 'function' || typeof svg.createSVGPoint !== 'function') return;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const det = ctm.a * ctm.d - ctm.b * ctm.c;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return;
    try {
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const p = pt.matrixTransform(ctm.inverse());
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
        setCur(proj.inv(p.x, p.y));
      }
    } catch {
      /* Tersinmez CTM geçiş durumu */
    }
  };
  const hp = hov ? points.find((p) => p.a.id === hov) : null;
  const sz = 1 / Math.sqrt(Math.max(0.01, view.k));

  return (
    <div className="dx-map">
      <svg viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} className="dx-map__svg" role="img" aria-label="Topografik saha haritası" onPointerMove={onMove} onPointerLeave={() => (setCur(null), setHov(null))}>
        <Terrain bounds={safeBounds} sites={validSites} proj={proj} />
        {validSites.map((s) => {
          const [x, y] = proj(s.enlem, s.boylam);
          const rr = Math.max(0.08, Number(s.r) || 0.24) * 111.32 * proj.kmPx;
          return (
            <g key={s.id} className={`m-site ${focus === s.id ? 'is-on' : ''}`}>
              <circle cx={x} cy={y} r={rr} />
              <text x={x + rr * 0.72} y={y - rr * 0.72} style={{ fontSize: 12 * sz }}>
                {s.id} · {s.ad}
              </text>
            </g>
          );
        })}
        {points.map(({ a, x, y }) => {
          const cls = `m-pt is-${a.durum.toLowerCase()} ${alerts.get(a.id) ? `is-${alerts.get(a.id)}` : ''} ${hov === a.id ? 'is-hov' : ''}`;
          const r = 5.5 * sz;
          const rot = Number.isFinite(Number(a.rota)) ? Number(a.rota) : 0;
          return (
            <g key={a.id} className={cls} transform={`translate(${x} ${y})`} onPointerEnter={() => setHov(a.id)} onPointerLeave={() => setHov(null)} onClick={() => onPick(a)} tabIndex={0} role="button" aria-label={`${a.kod} ${assetLabel(a)}`} onKeyDown={(e) => e.key === 'Enter' && onPick(a)}>
              {alerts.get(a.id) === 'sig' && <circle r={r * 2.4} className="m-ring" />}
              {a.sayac_turu === 'KM' ? <circle r={r} /> : <rect x={-r} y={-r} width={r * 2} height={r * 2} />}
              <path d={`M0 ${-r - 2 * sz} L0 ${-r - 9 * sz}`} transform={`rotate(${rot})`} className="m-hdg" />
              {view.k > 1.5 && (
                <text x={r + 4 * sz} y={3.5 * sz} style={{ fontSize: 10 * sz }}>
                  {a.kod}
                </text>
              )}
            </g>
          );
        })}
        <g className="m-scale" transform={`translate(${view.x + view.w - 24 - kmBar} ${view.y + view.h - 22 * sz})`}>
          <path d={`M0 -5 V0 H${kmBar} V-5 M${kmBar / 2} 0 V-3`} />
          <text x={kmBar / 2} y={-8 * sz} textAnchor="middle" style={{ fontSize: 10 * sz }}>
            {scaleKm} km
          </text>
        </g>
      </svg>
      <div className="dx-map__hud" aria-live="polite">
        <span>{cur ? `${fmtCoord(cur[0], 'K', 'G')} ${fmtCoord(cur[1], 'D', 'B')}` : 'İMLEÇ · KOORDİNAT'}</span>
        <span>{view.k > 1 ? `ODAK · ×${nf(view.k, 1)}` : 'TÜM SAHALAR · ×1'}</span>
      </div>
      {hp && (
        <div className="dx-tip dx-map__tip">
          <p className="dx-tip__h">
            <b>{hp.a.kod}</b> {assetLabel(hp.a)}
          </p>
          <p>
            {hp.a.sinif.ad} · {STATUS_LABEL[hp.a.durum]} · {nf(hp.a.guncel_sayac)} {hp.a.sayac_turu}
          </p>
          <p>
            {fmtCoord(hp.a.enlem, 'K', 'G')} {fmtCoord(hp.a.boylam, 'D', 'B')} · {relTime(hp.a.konum_zamani)}
          </p>
          <p className="dx-tip__k">TIKLA → TEKNİK ARAÇ DOSYASI</p>
        </div>
      )}
    </div>
  );
}
