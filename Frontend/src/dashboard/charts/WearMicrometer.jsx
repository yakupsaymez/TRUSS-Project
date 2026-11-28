import { useMemo, useRef, useState } from 'react';
import { useDash } from '../shell/context.js';
import { useStore } from '../data/store.js';
import { can } from '../data/rbac.js';
import { clamp } from './geom.js';
import { assetLabel, WO_LIVE, WO_LABEL } from '../data/derive.js';
import { prefillFromPart } from '../data/prefill.js';
import { nf } from '../data/format.js';

const MIN = -0.25;
const MAX = 1;
const pos = (r) => ((clamp(r, MIN, MAX) - MIN) / (MAX - MIN)) * 100;
const SCALE = [-0.25, 0, 0.25, 0.5, 0.75, 1];

/**
 * ENSTRÜMAN 03B — Parça Aşınma Mikrometresi (parca_takip.kalan_km | kalan_smh).
 * Açık iş emri bulunan parça F5 sonrasında da kilitli olarak işaretlenir.
 */
export default function WearMicrometer({ parts, limit = 9, showAsset = true }) {
  const { role, openVehicle, compose, go } = useDash();
  const isEmirleri = useStore((s) => s.is_emirleri);
  const stackRef = useRef(null);
  const [scan, setScan] = useState(null);
  const list = parts.slice(0, limit);
  const exceeded = parts.filter((p) => p.kalan <= 0).length;
  const warn = parts.filter((p) => p.kalan > 0 && p.ratio < 0.1).length;
  const canOpenWo = can(role, 'is_emri.ac');

  const openByPart = useMemo(
    () => new Map(isEmirleri.filter((w) => w.parca_id && WO_LIVE(w)).map((w) => [w.parca_id, w])),
    [isEmirleri]
  );

  const onMove = (e) => {
    const g = stackRef.current?.querySelector('.dx-mic__g');
    if (!g) return;
    const r = g.getBoundingClientRect();
    const sr = stackRef.current.getBoundingClientRect();
    const f = (e.clientX - r.left) / r.width;
    if (f < 0 || f > 1) {
      setScan(null);
      return;
    }
    setScan({ ratio: MIN + f * (MAX - MIN), left: r.left - sr.left + f * r.width });
  };
  const below = scan ? parts.filter((p) => p.ratio < scan.ratio).length : 0;

  const handleRowClick = (p, wo) => {
    if (!showAsset) {
      if (wo) return go('is-emirleri');
      if (canOpenWo) return compose(prefillFromPart(p));
    }
    return openVehicle(p.asset.id, { tab: 'parca' });
  };

  return (
    <div className="dx-mic">
      <div className="dx-mic__head" aria-hidden="true">
        <span>{showAsset ? 'PARÇA · VARLIK' : 'PARÇA'}</span>
        <span className="dx-mic__scale">
          {SCALE.map((s) => (
            <i key={s} style={{ left: `${pos(s)}%` }}>
              {s === 0 ? '0' : `${Math.round(s * 100)}`}
            </i>
          ))}
        </span>
        <span>KALAN</span>
      </div>
      <ol className="dx-mic__list" ref={stackRef} onPointerMove={onMove} onPointerLeave={() => setScan(null)}>
        {list.map((p) => {
          const u = p.asset.sayac_turu;
          const wo = openByPart.get(p.id);
          const tone = p.kalan <= 0 ? 'sig' : p.ratio < 0.1 ? 'amb' : p.ratio < 0.25 ? 'amb2' : 'mute';
          return (
            <li key={p.id}>
              <button
                type="button"
                className={`dx-mic__row is-${tone}`}
                onClick={() => handleRowClick(p, wo)}
                title={wo ? `Açık iş emri kilitli: ${wo.id} · ${WO_LABEL[wo.durum]}` : undefined}
              >
                <span className="dx-mic__l">
                  <b>{p.parca_adi}</b>
                  <small>
                    {showAsset ? `${p.asset.kod} · ${assetLabel(p.asset)}` : `${nf(p.omur)} ${u} ömür`}
                    {wo ? ` · 🔒 ${wo.id}` : ''}
                  </small>
                </span>
                <span className="dx-mic__g">
                  <i className="dx-mic__neg" style={{ width: `${pos(0)}%` }} />
                  <i className="dx-mic__fill" style={{ left: `${pos(0)}%`, width: `${Math.max(0, pos(p.ratio) - pos(0))}%` }} />
                  <i className="dx-mic__mk" style={{ left: `${pos(p.ratio)}%` }} />
                </span>
                <span className="dx-mic__v">
                  <b>{wo ? wo.id : (p.kalan <= 0 ? 'AŞILDI' : nf(p.kalan))}</b>
                  <small>{p.kalan <= 0 ? `${nf(p.kalan)} ${u}` : `kalan_${u.toLowerCase()} · %${nf(p.ratio * 100)}`}</small>
                </span>
              </button>
            </li>
          );
        })}
        {scan && <span className="dx-mic__scan" style={{ left: scan.left }} aria-hidden="true" />}
        {!list.length && <li className="dx-empty">İzlenen parça yok.</li>}
      </ol>
      <p className="dx-mic__foot">
        {scan ? (
          <>
            Eşik <b>%{nf(scan.ratio * 100)}</b> altında: <b>{below}</b> parça
          </>
        ) : (
          <>
            {parts.length} izlenen parça · <b className={exceeded ? 'is-sig' : ''}>{exceeded} aşıldı</b> · {warn} &lt; %10 · açık emirli <b>{openByPart.size}</b>
          </>
        )}
      </p>
    </div>
  );
}
