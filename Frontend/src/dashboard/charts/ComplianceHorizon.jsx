import { useMemo, useRef, useState, useEffect } from 'react';
import { useDash } from '../shell/context.js';
import { Tag } from '../shell/ui.jsx';
import { useSize, piecewise, px, clamp, localPoint } from './geom.js';
import { BUCKETS, DOC_LABEL, DOC_LANES, WO_LABEL, WO_LIVE } from '../data/derive.js';
import { addDays, fmtDate, fmtShort } from '../data/format.js';
import { prefillFromDoc } from '../data/prefill.js';

const DOM = [-30, 0, 15, 30, 120];
const FR = [0, 0.2, 0.45, 0.62, 1];
const AXIS = [-30, -15, 0, 7, 15, 22, 30, 60, 90, 120];
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const toneOf = { GECIKMIS: 'sig', KRITIK: 'amb', YAKLASAN: 'amb2', GUVENLI: 'mute' };
const dlabel = (d) => (d < 0 ? `${Math.abs(d)} g gecikti` : d === 0 ? 'bugün' : `${d} g kaldı`);

/**
 * ENSTRÜMAN 03A — UTC+3 Yasal Uyumluluk Ufku.
 * Parçalı zaman ekseni yakın vadeyi büyütür: Gecikmiş · Kritik · Yaklaşan · Güvenli.
 * Tek tık → ön-dolgulu iş emri.
 */
export default function ComplianceHorizon({ docs, workOrders, today }) {
  const { compose, go } = useDash();
  const wrapRef = useRef(null);
  const queueRef = useRef(null);
  const { w } = useSize(wrapRef);
  const [hover, setHover] = useState(null);
  const [selId, setSelId] = useState(null);

  const counts = useMemo(() => Object.fromEntries(BUCKETS.map((b) => [b.id, docs.filter((d) => d.bucket === b.id).length])), [docs]);
  const queue = useMemo(() => docs.filter((d) => d.bucket !== 'GUVENLI'), [docs]);
  const woByDoc = useMemo(() => new Map(workOrders.filter((x) => x.belge_id && WO_LIVE(x)).map((x) => [x.belge_id, x])), [workOrders]);

  const mobile = w < 520;
  const laneCount = DOC_LANES.length;
  const laneH = 32;
  const m = { l: mobile ? 70 : 112, r: mobile ? 26 : 40, t: 30, b: 30 };
  const H = m.t + laneH * laneCount + m.b;
  const pw = Math.max(10, w - m.l - m.r);
  const x = piecewise(
    DOM,
    FR.map((f) => m.l + f * pw),
  );
  const laneY = (k) => m.t + k * laneH;
  const marks = useMemo(
    () => docs
      .filter((d) => Number.isFinite(d.days) && d.days <= 120 && DOC_LANES.includes(d.belge_turu))
      .map((d) => ({ ...d, lane: DOC_LANES.indexOf(d.belge_turu), mx: x(clamp(d.days, -30, 120)), jit: ((hash(d.id) % 5) - 2) * 2.5 })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [docs, w],
  );
  const over = DOC_LANES.map((l) => docs.filter((d) => d.belge_turu === l && d.days > 120).length);
  const hovDoc = hover?.doc ? marks.find((d) => d.id === hover.doc) : null;

  useEffect(() => {
    if (!selId) return;
    queueRef.current?.querySelector(`[data-doc="${selId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selId]);

  const onMove = (e) => {
    const p = localPoint(e, e.currentTarget);
    if (p.x < m.l || p.x > m.l + pw || p.y < m.t - 4 || p.y > m.t + laneH * laneCount) {
      setHover(null);
      return;
    }
    const lane = clamp(Math.floor((p.y - m.t) / laneH), 0, Math.max(0, laneCount - 1));
    let best = null;
    let bd = 8;
    for (const d of marks) {
      if (d.lane !== lane) continue;
      const dd = Math.abs(d.mx - p.x);
      if (dd < bd) {
        bd = dd;
        best = d;
      }
    }
    setHover({ x: best ? best.mx : p.x, days: best ? best.days : Math.round(x.inv(p.x)), doc: best?.id ?? null });
  };

  const act = (d) => {
    const wo = woByDoc.get(d.id);
    if (wo) go('is-emirleri');
    else compose(prefillFromDoc(d));
  };

  return (
    <div className="dx-ins">
      <div className="dx-buckets">
        {BUCKETS.map((b) => (
          <div key={b.id} className={`dx-bucket is-${b.tone} ${counts[b.id] ? '' : 'is-zero'}`}>
            <span>{b.ad}</span>
            <b>{String(counts[b.id]).padStart(2, '0')}</b>
            <small>{b.aralik}</small>
          </div>
        ))}
      </div>
      <div className="dx-plot" ref={wrapRef}>
        {w > 0 && (
          <svg width={w} height={H} className={`dx-svg ${hovDoc ? 'is-pointer' : ''}`} role="img" aria-label="Yasal uyumluluk ufku: belge bitiş tarihlerinin UTC+3 takvim günü dağılımı" onPointerMove={onMove} onPointerLeave={() => setHover(null)} onClick={() => setSelId(hovDoc ? hovDoc.id : null)}>
            <rect x={x(-30)} y={m.t} width={x(0) - x(-30)} height={laneH * laneCount} className="c-z-over" />
            <rect x={x(0)} y={m.t} width={x(15) - x(0)} height={laneH * laneCount} className="c-z-crit" />
            <rect x={x(15)} y={m.t} width={x(30) - x(15)} height={laneH * laneCount} className="c-z-up" />
            {[
              [-30, 0, 'GECİKMİŞ'],
              [0, 15, 'KRİTİK'],
              [15, 30, mobile ? 'YAKL.' : 'YAKLAŞAN'],
              [30, 120, 'GÜVENLİ →'],
            ].map(([a, b, t]) => (
              <text key={t} x={(x(a) + x(b)) / 2} y={m.t - 10} textAnchor="middle" className={`c-zl c-zl--${a < 0 ? 'over' : a < 15 ? 'crit' : a < 30 ? 'up' : 'safe'}`}>
                {t}
              </text>
            ))}
            {DOC_LANES.map((l, k) => (
              <g key={l}>
                <line x1={m.l} x2={m.l + pw} y1={px(laneY(k))} y2={px(laneY(k))} className="c-grid" />
                <text x={m.l - 8} y={laneY(k) + laneH / 2 + 3.5} textAnchor="end" className="c-lane">
                  {mobile ? DOC_LABEL[l].split(' ')[0] : DOC_LABEL[l]}
                </text>
                {over[k] > 0 && (
                  <text x={m.l + pw + 4} y={laneY(k) + laneH / 2 + 3.5} className="c-ax">
                    +{over[k]}
                  </text>
                )}
              </g>
            ))}
            <line x1={m.l} x2={m.l + pw} y1={px(laneY(laneCount))} y2={px(laneY(laneCount))} className="c-base" />
            {AXIS.map((d) => (
              <g key={d}>
                <line x1={px(x(d))} x2={px(x(d))} y1={laneY(laneCount)} y2={laneY(laneCount) + (d % 15 === 0 ? 6 : 3)} className="c-tick" />
                {(!mobile || d % 30 === 0 || d === 15) && (
                  <text x={x(d)} y={laneY(laneCount) + 18} textAnchor="middle" className="c-ax">
                    {d > 0 ? `+${d}` : d === 0 ? '0' : `−${Math.abs(d)}`}
                  </text>
                )}
              </g>
            ))}
            {marks.map((d) => (
              <rect key={d.id} x={d.mx - 1.5} y={laneY(d.lane) + laneH / 2 - 8 + d.jit} width="3" height="16" className={`c-doc c-doc--${toneOf[d.bucket]} ${selId === d.id ? 'is-sel' : ''} ${hover?.doc === d.id ? 'is-hov' : ''}`} />
            ))}
            <line x1={px(x(0))} x2={px(x(0))} y1={m.t - 4} y2={laneY(laneCount) + 6} className="c-today" />
            {hover && (
              <g className="c-cross" pointerEvents="none">
                <line x1={px(hover.x)} x2={px(hover.x)} y1={m.t} y2={laneY(laneCount)} className="c-hair" />
                <g transform={`translate(${clamp(hover.x, m.l + 46, m.l + pw - 46)} ${laneY(laneCount) + 4})`}>
                  <rect x="-46" width="92" height="16" className="c-tag" />
                  <text y="11.5" textAnchor="middle" className="c-tag-t">
                    {fmtShort(addDays(today, hover.days))} · {hover.days > 0 ? '+' : ''}
                    {hover.days}g
                  </text>
                </g>
              </g>
            )}
          </svg>
        )}
        {hovDoc && (
          <div className={`dx-tip is-${toneOf[hovDoc.bucket]}`} style={{ left: clamp(hovDoc.mx + 10, 4, Math.max(4, w - 230)), top: clamp(laneY(hovDoc.lane) - 70, 0, H - 100) }}>
            <p className="dx-tip__h">
              <b>{DOC_LABEL[hovDoc.belge_turu]}</b> {hovDoc.alt_tur || ''}
            </p>
            <p>{hovDoc.hedef}</p>
            <p>
              Bitiş <b>{fmtDate(hovDoc.bitis_tarihi)}</b> · {dlabel(hovDoc.days)}
            </p>
            <p className="dx-tip__k">TIKLA → SEÇ · İŞ EMRİ</p>
          </div>
        )}
      </div>
      <p className="dx-axcap">
        Takvim günü · bugün <b>{fmtDate(today)}</b> (Europe/Istanbul, UTC+3) · eksen yakın vadeyi büyütür
      </p>
      <ol className="dx-queue" ref={queueRef} aria-label="Uyumluluk eylem kuyruğu">
        {queue.map((d) => {
          const wo = woByDoc.get(d.id);
          return (
            <li key={d.id} data-doc={d.id} className={`${selId === d.id ? 'is-sel' : ''} is-${toneOf[d.bucket]}`}>
              <Tag tone={toneOf[d.bucket]}>{d.days < 0 ? `${d.days}g` : `${d.days}g`}</Tag>
              <span className="dx-queue__t">
                <b>{DOC_LABEL[d.belge_turu]}</b>
                {d.alt_tur ? ` · ${d.alt_tur}` : ''}
                <small>{d.hedef}</small>
              </span>
              <span className="dx-queue__d">{fmtDate(d.bitis_tarihi)}</span>
              <button type="button" className={`dx-btn ${wo ? 'dx-btn--lock' : d.bucket === 'GECIKMIS' ? 'dx-btn--sig' : 'dx-btn--line'}`} onClick={() => act(d)} data-locked-wo={wo?.id || undefined}>
                {wo ? `🔒 ${wo.id} · ${WO_LABEL[wo.durum]}` : 'İŞ EMRİ AÇ →'}
              </button>
            </li>
          );
        })}
        {!queue.length && <li className="dx-empty">30 gün içinde dolan belge yok.</li>}
      </ol>
    </div>
  );
}
