import { useRef, useState } from 'react';
import { useDash } from '../shell/context.js';
import { clamp } from './geom.js';
import { assetLabel } from '../data/derive.js';
import { nf } from '../data/format.js';

const MIN = -0.25;
const MAX = 1;
const pos = (r) => ((clamp(r, MIN, MAX) - MIN) / (MAX - MIN)) * 100;
const SCALE = [-0.25, 0, 0.25, 0.5, 0.75, 1];

/**
 * ENSTRÜMAN 03B — Parça Aşınma Mikrometresi (parca_takip.kalan_km | kalan_smh).
 * Araç ÜZERİNDEKİ parça ömrü — depo stoğu değil. Sıfırın solu = ömür aşımı.
 * İmleç tüm mikrometre yığınını tek bir eşik çizgisiyle tarar.
 */
export default function WearMicrometer({ parts, limit = 9, showAsset = true }) {
  const { openVehicle } = useDash();
  const stackRef = useRef(null);
  const [scan, setScan] = useState(null);
  const list = parts.slice(0, limit);
  const exceeded = parts.filter((p) => p.kalan <= 0).length;
  const warn = parts.filter((p) => p.kalan > 0 && p.ratio < 0.1).length;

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
          const tone = p.kalan <= 0 ? 'sig' : p.ratio < 0.1 ? 'amb' : p.ratio < 0.25 ? 'amb2' : 'mute';
          return (
            <li key={p.id}>
              <button type="button" className={`dx-mic__row is-${tone}`} onClick={() => openVehicle(p.asset.id, { tab: 'parca' })}>
                <span className="dx-mic__l">
                  <b>{p.parca_adi}</b>
                  {showAsset && (
                    <small>
                      {p.asset.kod} · {assetLabel(p.asset)}
                    </small>
                  )}
                </span>
                <span className="dx-mic__g">
                  <i className="dx-mic__neg" style={{ width: `${pos(0)}%` }} />
                  <i className="dx-mic__fill" style={{ left: `${pos(0)}%`, width: `${Math.max(0, pos(p.ratio) - pos(0))}%` }} />
                  <i className="dx-mic__mk" style={{ left: `${pos(p.ratio)}%` }} />
                </span>
                <span className="dx-mic__v">
                  <b>{p.kalan <= 0 ? 'AŞILDI' : nf(p.kalan)}</b>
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
            {parts.length} izlenen parça · <b className={exceeded ? 'is-sig' : ''}>{exceeded} aşıldı</b> · {warn} &lt; %10 · imleçle eşik tarayın
          </>
        )}
      </p>
    </div>
  );
}
