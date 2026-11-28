import { Money, Seg, Delta, Locked } from '../shell/ui.jsx';
import { assetLabel } from '../data/derive.js';
import { monthLabel, monthLong, nf, pctDelta } from '../data/format.js';

/** TCO spektrumu kontrol şeridi: kapsam (filo ↔ tekil), birim (HEPSİ ↔ ₺/KM ↔ ₺/Saat), lejant, finans kilidi notu. */
export function TcoToolbar({ single, pool, assets, setScope, meter, setUnit, finance }) {
  const unitLegend = meter === 'HEPSI' ? '₺/KM (eğri)' : meter === 'SMH' ? '₺/Saat' : '₺/KM';
  return (
    <>
      <div className="dx-tools">
        <Seg
          label="Kapsam"
          value={single ? 'TEKIL' : 'FILO'}
          onChange={(v) => {
            if (v === 'FILO' || !assets.length) setScope('FILO');
            else setScope((pool[0] || assets[0]).id);
          }}
          options={[
            ['FILO', 'TÜM FİLO'],
            ['TEKIL', 'TEKİL ARAÇ', !assets.length],
          ]}
        />
        {single && (
          <label className="dx-select">
            <span className="dx-sr">Tekil varlık</span>
            <select value={single.id} onChange={(e) => setScope(e.target.value)}>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.kod} · {assetLabel(a)} · {a.sayac_turu}
                </option>
              ))}
            </select>
          </label>
        )}
        <Seg
          label="Birim maliyet"
          value={meter}
          onChange={setUnit}
          options={[
            ['HEPSI', 'HEPSİ · FİLO', !!single],
            ['KM', '₺/KM · ARAÇ', !!single],
            ['SMH', '₺/Saat · İŞ MAK.', !!single],
          ]}
        />
        <ul className="dx-legend" aria-label="Lejant">
          <li>
            <i className="lg-fuel" />
            Yakıt
          </li>
          <li>
            <i className="lg-maint" />
            Bakım / Onarım
          </li>
          <li>
            <i className="lg-line" />
            {unitLegend}
          </li>
          {single && (
            <li>
              <i className="lg-ghost" />
              Filo ort. / varlık
            </li>
          )}
          <li>
            <i className="lg-anom" />
            Anomali
          </li>
        </ul>
      </div>
      {!finance && (
        <p className="dx-lockline">
          <b>hasFinanceAccess = false</b> · API maliyet alanlarını <code>null</code> döndürür — enstrüman normalize oran moduna geçti (aylık {meter === 'HEPSI' ? 'yakıt' : meter} hacmi / zirve ay = %100).
        </p>
      )}
    </>
  );
}

/** Osiloskop okuması: HEPSİ modunda KM ve SMH birim maliyetlerini paydaları karıştırmadan ayrı gösterir. */
export function TcoReadout({ hover, cur, prev, finance, stats, active, share, single, meter, isHepsi, fleet, fa, pool }) {
  const unitLabel = meter === 'SMH' ? '₺/Saat' : '₺/KM';
  return (
    <aside className="dx-osc" aria-live="polite">
      <header className="dx-osc__h">
        <span>{hover != null ? 'TARAMA' : 'KİLİTLİ OKUMA'}</span>
        <b>{monthLong(cur.ym)}</b>
      </header>
      <dl className="dx-osc__rows">
        <div>
          <dt>Yakıt</dt>
          <dd>
            <Money v={cur.yakit} />
          </dd>
          <dd>{finance ? <Delta v={pctDelta(cur.yakit, prev?.yakit)} /> : <span className="dx-delta">•••</span>}</dd>
        </div>
        <div>
          <dt>Bakım / Onarım</dt>
          <dd>
            <Money v={cur.bakim} />
          </dd>
          <dd>{finance ? <Delta v={pctDelta(cur.bakim, prev?.bakim)} /> : <span className="dx-delta">•••</span>}</dd>
        </div>
        <div className={`is-strong ${finance && stats.anom[active] ? 'is-anom' : ''}`}>
          <dt>Toplam TCO</dt>
          <dd>
            <Money v={cur.toplam} />
          </dd>
          <dd>{finance ? <Delta v={pctDelta(cur.toplam, prev?.toplam)} warnAt={12} /> : <span className="dx-delta">•••</span>}</dd>
        </div>
        {isHepsi ? (
          <>
            <div>
              <dt>₺/KM · Araç</dt>
              <dd>{finance ? nf(cur.kmBirim, 2) : <Locked />}</dd>
              <dd>{nf(cur.kmKullanim)} KM</dd>
            </div>
            <div>
              <dt>₺/Saat · İş Mak.</dt>
              <dd>{finance ? nf(cur.smhBirim, 2) : <Locked />}</dd>
              <dd>{nf(cur.smhKullanim)} SMH</dd>
            </div>
          </>
        ) : (
          <>
            <div>
              <dt>{unitLabel}</dt>
              <dd>{finance ? nf(cur.birim, 2) : <Locked />}</dd>
              <dd>{finance ? <Delta v={pctDelta(cur.birim, prev?.birim)} /> : <span className="dx-delta">•••</span>}</dd>
            </div>
            <div>
              <dt>Kullanım</dt>
              <dd>
                {nf(cur.kullanim)} {meter}
              </dd>
              <dd>
                <Delta v={pctDelta(cur.kullanim, prev?.kullanim)} />
              </dd>
            </div>
          </>
        )}
        <div>
          <dt>Yakıt hacmi</dt>
          <dd>{nf(cur.litre)} L</dd>
          <dd />
        </div>
      </dl>
      <div className="dx-split" aria-label="Kırılım">
        {finance ? (
          <>
            <i style={{ width: `${(share * 100).toFixed(1)}%` }} />
            <span>
              YAKIT %{nf(share * 100, 0)} · BAKIM %{nf((1 - share) * 100, 0)}
            </span>
          </>
        ) : (
          <span>KIRILIM · YETKİ KİLİTLİ</span>
        )}
      </div>
      <div className="dx-osc__cmp">
        {single ? (
          <>
            <p className="dx-osc__k">TEKİL ↔ FİLO · {monthLabel(cur.ym)}</p>
            <p>
              <b>{single.kod}</b> {unitLabel} {finance ? nf(cur.birim, 2) : '•••'} <i>vs</i> filo {finance ? nf(fleet[active].birim, 2) : '•••'}
            </p>
            <p className="dx-osc__big">
              {finance ? <Delta v={pctDelta(cur.birim, fleet[active].birim)} warnAt={10} /> : <Locked />}
              <small>TCO / varlık: {finance ? <Money v={fa.toplam} compact /> : '•••'} filo ortalaması</small>
            </p>
          </>
        ) : (
          <>
            <p className="dx-osc__k">KAPSAM</p>
            <p>
              <b>{pool.length}</b> varlık · {isHepsi ? 'KM + SMH ayrı havuz' : `sayaç ${meter}`} · aktif {fleet[active].n}
            </p>
            <p className="dx-osc__note">Nişangahı sürükleyin · tıklayınca kilitlenir · ← → ile adımlayın</p>
          </>
        )}
      </div>
    </aside>
  );
}
