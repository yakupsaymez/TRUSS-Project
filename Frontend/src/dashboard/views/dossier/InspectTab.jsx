import { useState } from 'react';
import { useDash } from '../../shell/context.js';
import { fmtDate } from '../../data/format.js';
import { defaultTermin } from '../../data/api.js';

const sevTone = { AĞIR: 'sig', ORTA: 'amb', HAFİF: 'mute' };

function Blueprint({ machine, defects }) {
  return (
    <svg viewBox="0 0 200 300" className="dx-bp" role="img" aria-label="Üstten teknik görünüş ve kusur işaretleri">
      <defs>
        <pattern id="bpgrid" width="10" height="10" patternUnits="userSpaceOnUse">
          <path d="M10 0 H0 V10" className="bp-grid" />
        </pattern>
      </defs>
      <rect width="200" height="300" fill="url(#bpgrid)" />
      {machine ? (
        <g className="bp-body">
          <rect x="22" y="120" width="34" height="150" />
          <rect x="144" y="120" width="34" height="150" />
          <rect x="52" y="130" width="96" height="120" />
          <rect x="60" y="138" width="44" height="50" />
          <rect x="80" y="252" width="40" height="26" />
          <path d="M100 130 L100 60 M92 130 L92 64 M108 130 L108 64" />
          <path d="M80 18 H120 L114 52 H86 Z" />
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <line key={i} x1="22" x2="56" y1={130 + i * 20} y2={130 + i * 20} />
          ))}
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <line key={`r${i}`} x1="144" x2="178" y1={130 + i * 20} y2={130 + i * 20} />
          ))}
        </g>
      ) : (
        <g className="bp-body">
          <path d="M48 14 H152 L160 34 V88 H40 V34 Z" />
          <rect x="56" y="40" width="88" height="34" />
          <rect x="36" y="94" width="128" height="196" />
          <line x1="36" x2="164" y1="140" y2="140" />
          <line x1="36" x2="164" y1="190" y2="190" />
          <line x1="36" x2="164" y1="240" y2="240" />
          {[
            [24, 48],
            [164, 48],
            [24, 200],
            [164, 200],
            [24, 240],
            [164, 240],
          ].map(([x, y]) => (
            <rect key={`${x}${y}`} x={x} y={y} width="12" height="30" />
          ))}
        </g>
      )}
      <text x="6" y="294" className="bp-t">
        ÜST GÖRÜNÜŞ · ÖLÇEKSİZ
      </text>
      {defects.map((d, i) => (
        <g key={i} className={`bp-mk is-${sevTone[d.seviye]}`} transform={`translate(${d.x * 200} ${d.y * 300})`}>
          <circle r="9" />
          <text y="3.5" textAnchor="middle">
            {i + 1}
          </text>
        </g>
      ))}
    </svg>
  );
}

export default function InspectTab({ a }) {
  const { compose } = useDash();
  const list = a.zimmet_muayeneleri;
  const [sel, setSel] = useState(list[list.length - 1]?.id || null);
  const ins = list.find((m) => m.id === sel) || list[0];
  if (!ins) return <p className="dx-empty">Bu varlık için kayıtlı zimmet muayenesi bulunmuyor.</p>;
  return (
    <div className="dx-stack">
      <div className="dx-insp__tabs" role="tablist" aria-label="Muayeneler">
        {list
          .slice()
          .reverse()
          .map((m) => (
            <button key={m.id} type="button" role="tab" aria-selected={sel === m.id} className={sel === m.id ? 'is-on' : ''} onClick={() => setSel(m.id)}>
              <b>{m.tur === 'TESLIM' ? 'TESLİM' : 'İADE'}</b>
              <span>
                {m.id} · {fmtDate(m.tarih)}
              </span>
              <small>
                {m.kusurlar.length} kusur · {m.foto_sayisi} foto
              </small>
            </button>
          ))}
      </div>
      <div className="dx-insp">
        <Blueprint machine={a.tip !== 'ARAC'} defects={ins.kusurlar} />
        <div className="dx-insp__r">
          <dl className="dx-facts dx-facts--2">
            <div>
              <dt>Sürücü</dt>
              <dd>{ins.surucu}</dd>
            </div>
            <div>
              <dt>İmza özeti</dt>
              <dd className="mono-s">sha256:{ins.imza_ozeti}…</dd>
            </div>
          </dl>
          <ol className="dx-defects">
            {ins.kusurlar.map((d, i) => (
              <li key={i}>
                <i className={`dx-num is-${sevTone[d.seviye]}`}>{i + 1}</i>
                <span>
                  <b>{d.bolge}</b>
                  <small>
                    {d.not} · {d.seviye}
                  </small>
                </span>
                <button
                  type="button"
                  className="dx-btn dx-btn--xs dx-btn--line"
                  onClick={() =>
                    compose({
                      arac_id: a.id,
                      baslik: `${d.bolge} — ${d.not.toLowerCase()} (zimmet muayenesi)`,
                      kategori: 'MUAYENE_KUSURU',
                      oncelik: d.seviye === 'AĞIR' ? 'YUKSEK' : 'NORMAL',
                      termin: defaultTermin(d.seviye === 'AĞIR' ? 3 : 10),
                      kaynak: `Zimmet muayenesi ${ins.id}`,
                      aciklama: `${ins.tur} muayenesinde işaretlendi (${fmtDate(ins.tarih)}, ${ins.surucu}). Seviye: ${d.seviye}.`,
                    })
                  }
                >
                  İŞ EMRİ →
                </button>
              </li>
            ))}
            {!ins.kusurlar.length && <li className="dx-empty">Kusur işaretlenmedi · temiz teslim.</li>}
          </ol>
        </div>
      </div>
      <div className="dx-photos" aria-label="Muayene fotoğrafları">
        {Array.from({ length: ins.foto_sayisi }, (_, k) => {
          const d = ins.kusurlar[k];
          return (
            <figure key={k} className={`dx-photo ${d ? 'is-def' : ''}`}>
              <span className="dx-photo__img" style={{ '--a': `${(k * 47) % 360}deg` }} aria-hidden="true" />
              <figcaption>
                <b>F-{String(k + 1).padStart(2, '0')}</b>
                {d ? `KUSUR #${k + 1}` : ['ön', 'sol', 'sağ', 'arka', 'kabin', 'sayaç', 'iç', 'şasi'][k % 8]}
              </figcaption>
            </figure>
          );
        })}
      </div>
      <p className="dx-axcap">Fotoğraflar S3 kasasında SigV4 imzalı tutulur; önizleme küçük resimleri prosedüreldir.</p>
    </div>
  );
}
