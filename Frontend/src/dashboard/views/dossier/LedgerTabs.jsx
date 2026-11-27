import { useEffect, useRef, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Money, Field } from '../../shell/ui.jsx';
import { consUnit, zLabel } from '../../data/derive.js';
import { dayDiff, fmtDate, nf, parseNum, todayISO, addDays } from '../../data/format.js';
import { postMeterReading, validateMeter, METER_LIMIT } from '../../data/api.js';
import MeterChrono from '../../charts/MeterChrono.jsx';

/** Teknik Araç Dosyası defter sekmeleri: kronolojik sayaç testi + yakıt dolum defteri. */
export function MeterTab({ a }) {
  const { role, toast } = useDash();
  const today = todayISO();
  const last = a.okumalar[a.okumalar.length - 1];
  const [f, setF] = useState({ tarih: today, deger: '' });
  const [out, setOut] = useState(null);
  const lim = METER_LIMIT[a.sayac_turu];
  const days = Math.max(1, dayDiff(last.tarih, f.tarih || today));
  const dry = f.deger !== '' ? validateMeter(a, f) : null;
  const preview = dry && Number.isFinite(parseNum(f.deger)) ? { tarih: f.tarih, v: parseNum(f.deger), ok: dry.ok } : null;

  const submit = (e) => {
    e.preventDefault();
    const r = postMeterReading(role, a.id, f);
    setOut(r);
    toast(r);
    if (r.ok) setF({ tarih: today, deger: '' });
  };
  const preset = (v, t = today) => {
    setOut(null);
    setF({ tarih: t, deger: String(Math.round(v)) });
  };

  return (
    <div className="dx-stack">
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>KRONOLOJİ</span> Doğrulanmış okumalar · reddedilen denemeler · izinli pencere
        </h3>
        <MeterChrono asset={a} preview={preview} />
      </section>
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>TEST</span> Kronolojik sayaç doğrulama · POST /api/araclar/{a.id}/sayac-okumalari
        </h3>
        <form className="dx-mform" onSubmit={submit} noValidate>
          <Field label="okuma_tarihi (UTC+3)">
            <input type="date" value={f.tarih} max={addDays(today, 30)} onChange={(e) => setF((x) => ({ ...x, tarih: e.target.value }))} />
          </Field>
          <Field label={`deger (${a.sayac_turu})`}>
            <input inputMode="decimal" value={f.deger} placeholder={`> ${nf(last.deger)}`} onChange={(e) => setF((x) => ({ ...x, deger: e.target.value }))} />
          </Field>
          <button type="submit" className="dx-btn dx-btn--solid" disabled={!f.deger}>
            DOĞRULA + YAZ ↵
          </button>
        </form>
        <div className="dx-presets">
          <span>Hızlı test:</span>
          <button type="button" className="dx-chip" onClick={() => preset(last.deger + a.gunluk_ort * days)}>
            Geçerli artış
          </button>
          <button type="button" className="dx-chip" onClick={() => preset(last.deger - (a.sayac_turu === 'KM' ? 1200 : 40))}>
            Geri akma
          </button>
          <button type="button" className="dx-chip" onClick={() => preset(last.deger + lim * days * 2.4)}>
            Fiziksel sınır aşımı
          </button>
          <button type="button" className="dx-chip" onClick={() => preset(last.deger + 10, addDays(last.tarih, -3))}>
            Geçmiş tarihli
          </button>
        </div>
        <p className={`dx-verdict ${(out || dry) ? ((out || dry).ok ? 'is-ok' : `is-${(out || dry).status === 409 ? 'err' : 'err'}`) : ''}`} aria-live="polite">
          {out ? (
            <>
              <b>
                {out.status} {out.code}
              </b>{' '}
              {out.message}
            </>
          ) : dry ? (
            <>
              <b>ÖNİZLEME · {dry.status} {dry.code}</b> {dry.message}
            </>
          ) : (
            <>
              Kurallar: monoton kronoloji (geri akma → <b>422</b>) · geçmiş/gelecek tarih → <b>422</b> · günlük artış ≤ {lim} {a.sayac_turu} → aşım <b>422</b> · arşiv → <b>409</b>
            </>
          )}
        </p>
      </section>
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>DEFTER</span> Son okumalar
        </h3>
        <table className="dx-mini">
          <thead>
            <tr>
              <th>Tarih</th>
              <th className="c-num">Değer</th>
              <th className="c-num">Δ / gün</th>
              <th>Kaynak</th>
            </tr>
          </thead>
          <tbody>
            {a.okumalar
              .slice(-7)
              .reverse()
              .map((o, i, arr) => {
                const p = arr[i + 1];
                const dd = p ? Math.max(1, dayDiff(p.tarih, o.tarih)) : 0;
                return (
                  <tr key={o.tarih + i}>
                    <td>{fmtDate(o.tarih)}</td>
                    <td className="c-num">
                      {nf(o.deger)} {a.sayac_turu}
                    </td>
                    <td className="c-num">{p ? nf((o.deger - p.deger) / dd) : '—'}</td>
                    <td>{o.kaynak}</td>
                  </tr>
                );
              })}
            {a.reddedilen.map((r, i) => (
              <tr key={`r${i}`} className="is-rej">
                <td>{fmtDate(r.tarih)}</td>
                <td className="c-num">
                  {nf(r.deger)} {a.sayac_turu}
                </td>
                <td className="c-num">REDDEDİLDİ</td>
                <td>
                  {r.status} {r.kod}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

export function FuelTab({ a, focus }) {
  const ref = useRef(null);
  useEffect(() => {
    if (focus) ref.current?.querySelector(`[data-fill="${focus}"]`)?.scrollIntoView({ block: 'center' });
  }, [focus]);
  const rows = a.dolumlar.slice().reverse();
  return (
    <div className="dx-stack" ref={ref}>
      <p className="dx-axcap">
        Sınıf normu <b>{nf(a.sinif.baz, 1)}</b> {consUnit(a)} · σ {nf(a.sinif.sigma, 2)} · tolerans ±2σ
      </p>
      <table className="dx-mini">
        <thead>
          <tr>
            <th>Tarih</th>
            <th className="c-num">Litre</th>
            <th className="c-num">{consUnit(a)}</th>
            <th>Sapma</th>
            <th className="c-num">Tutar</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.id} data-fill={f.id} className={`${f.id === focus ? 'is-focus' : ''} ${f.z > 2 ? 'is-hi' : f.z < -2 ? 'is-lo' : ''}`}>
              <td>
                {fmtDate(f.tarih)}
                <small className="dx-sub">{f.istasyon}</small>
              </td>
              <td className="c-num">{nf(f.litre, 1)}</td>
              <td className="c-num">{nf(f.tuketim, 1)}</td>
              <td>
                <span className="dx-zbar" aria-label={zLabel(f.z)}>
                  <i className="dx-zbar__band" />
                  <i className="dx-zbar__mk" style={{ left: `${((Math.max(-3.5, Math.min(4.5, f.z)) + 3.5) / 8) * 100}%` }} />
                </span>
                <small className="dx-sub">{zLabel(f.z)}</small>
              </td>
              <td className="c-num">
                <Money v={f.tutar} digits={0} />
              </td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={5} className="dx-empty">
                Son 90 günde dolum yok.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
