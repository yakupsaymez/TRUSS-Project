import { useEffect, useRef, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Money, Field, Tag } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { consUnit, sapmaLabel, WO_LABEL, WO_TONE, woTotal } from '../../data/derive.js';
import { fmtDate, nf, todayIso } from '../../data/format.js';
import { postMeterReading, validateMeter, fetchVehicleMeterHistory, METER_LIMIT } from '../../data/api.js';
import { parseMeterValue, compareTr } from '../../lib/parseMeter.js';
import MeterChrono from '../../charts/MeterChrono.jsx';

/** Teknik Araç Dosyası defter sekmeleri: kronolojik sayaç + canlı bakım/iş emri/zimmet + yakıt defteri (finans maskeli). */
export function MeterTab({ a, onHistorySaved }) {
  const { role, toast } = useDash();
  const isEmirleri = useStore((s) => s.is_emirleri);
  const zimmetDevirleri = useStore((s) => s.zimmet_devirleri);
  const today = todayIso();
  const [liveReadings, setLiveReadings] = useState(null);
  const readings = liveReadings ?? a.okumalar ?? [];
  const last = readings[readings.length - 1] || { tarih: today, deger: a.guncel_sayac };
  const [f, setF] = useState({ tarih: today, deger: '' });
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  const lim = METER_LIMIT[a.sayac_turu];
  const parsedDraft = f.deger !== '' ? parseMeterValue(f.deger, a.sayac_turu) : null;
  const dry = f.deger !== '' ? validateMeter(a, f, readings) : null;
  const preview = dry && parsedDraft !== null && Number.isFinite(parsedDraft) ? { tarih: f.tarih, v: parsedDraft, ok: dry.ok } : null;

  useEffect(() => {
    setLiveReadings(null);
    setOut(null);
    if (onHistorySaved || !a.arac_id) return undefined;
    const ctrl = new AbortController();
    fetchVehicleMeterHistory(a.arac_id, ctrl.signal)
      .then((pts) => { if (!ctrl.signal.aborted) setLiveReadings(pts); })
      .catch(() => null);
    return () => ctrl.abort();
  }, [a.arac_id, a.guncel_sayac, onHistorySaved]);

  const assetWos = isEmirleri.filter((w) => w.arac_id === a.id).sort((x, y) => compareTr(y.olusturma, x.olusturma));
  const assetBakims = (a.bakim_gecmisi || []).slice().sort((x, y) => compareTr(y.tarih, x.tarih));
  const assetZimmets = zimmetDevirleri.filter((z) => z.arac_id === a.id).slice(0, 10);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const r = await postMeterReading(role, a.id, f, readings);
    setBusy(false);
    setOut(r);
    toast(r);
    if (r.ok) {
      setF({ tarih: today, deger: '' });
      if (onHistorySaved) onHistorySaved();
      else fetchVehicleMeterHistory(a.arac_id).then(setLiveReadings).catch(() => null);
    }
  };

  return (
    <div className="dx-stack">
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>KRONOLOJİ</span> Doğrulanmış okumalar · reddedilen denemeler · izinli pencere
        </h3>
        <MeterChrono asset={a} preview={preview} readings={readings} />
      </section>
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>SAYAÇ</span> Kronolojik sayaç doğrulama · POST /api/araclar/{a.arac_id}/sayac
        </h3>
        <form className="dx-mform" onSubmit={submit} noValidate>
          <Field label="okuma_tarihi (UTC+3)">
            <input type="date" name="okuma_tarihi" value={f.tarih} max={todayIso()} onChange={(e) => setF((x) => ({ ...x, tarih: e.target.value }))} />
          </Field>
          <Field label={`deger (${a.sayac_turu})`}>
            <input name="sayac_degeri" inputMode="decimal" value={f.deger} placeholder={`> ${nf(last.deger)}`} onChange={(e) => setF((x) => ({ ...x, deger: e.target.value }))} />
          </Field>
          <button type="submit" className="dx-btn dx-btn--solid" disabled={busy || !f.deger}>
            DOĞRULA + YAZ ↵
          </button>
        </form>
        <p className={`dx-verdict ${out || dry ? ((out || dry).ok ? 'is-ok' : 'is-err') : ''}`} aria-live="polite">
          {out ? (
            <>
              <b>
                {out.status} {out.code}
              </b>{' '}
              {out.message}
            </>
          ) : dry ? (
            <>
              <b>
                ÖNİZLEME · {dry.status} {dry.code}
              </b>{' '}
              {dry.message}
            </>
          ) : (
            <>
              Kurallar: monoton kronoloji (geri akma → <b>422</b>) · geçmiş/gelecek tarih → <b>422</b> · günlük artış ≤ {lim} {a.sayac_turu} · arşiv → <b>409</b>
            </>
          )}
        </p>
      </section>
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>BAKIM & İŞ EMRİ</span> Canlı servis sicili · finans maskeli
        </h3>
        <table className="dx-mini">
          <thead>
            <tr>
              <th>Tarih</th>
              <th>Tür / Başlık</th>
              <th className="c-num">Sayaç</th>
              <th className="c-num">Maliyet</th>
            </tr>
          </thead>
          <tbody>
            {assetWos.map((w) => (
              <tr key={w.id}>
                <td>{fmtDate(w.olusturma)}</td>
                <td>
                  <b>{w.id}</b> · {w.baslik} <Tag tone={WO_TONE[w.durum]}>{WO_LABEL[w.durum]}</Tag>
                </td>
                <td className="c-num">{w.bildirilen_sayac ? `${nf(w.bildirilen_sayac)} ${a.sayac_turu}` : '—'}</td>
                <td className="c-num">
                  <Money v={woTotal(w)} compact />
                </td>
              </tr>
            ))}
            {assetBakims.map((b) => (
              <tr key={b.id}>
                <td>{fmtDate(b.tarih)}</td>
                <td>
                  <b>{b.fatura_no}</b> · {b.bakim_tipi}
                </td>
                <td className="c-num">
                  {nf(b.sayac)} {a.sayac_turu}
                </td>
                <td className="c-num">
                  <Money v={b.tutar} compact />
                </td>
              </tr>
            ))}
            {!assetWos.length && !assetBakims.length && (
              <tr>
                <td colSpan={4} className="dx-empty">
                  Bu varlık için bakım veya iş emri kaydı yok.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>ZİMMET & OKUMA</span> Son sayaç ve zimmet devirleri
        </h3>
        <table className="dx-mini">
          <thead>
            <tr>
              <th>Tarih</th>
              <th className="c-num">Değer / Sürücü</th>
              <th>Kaynak</th>
            </tr>
          </thead>
          <tbody>
            {assetZimmets.map((z) => (
              <tr key={z.id}>
                <td>{fmtDate(z.tarih)}</td>
                <td className="c-num">{z.yeni}</td>
                <td>{z.kaynak}</td>
              </tr>
            ))}
            {a.okumalar
              .slice(-5)
              .reverse()
              .map((o, i) => (
                <tr key={o.tarih + i}>
                  <td>{fmtDate(o.tarih)}</td>
                  <td className="c-num">
                    {nf(o.deger)} {a.sayac_turu}
                  </td>
                  <td>{o.kaynak}</td>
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
        Hedef tüketim <b>{a.sinif.baz != null ? `${nf(a.sinif.baz, 1)} ${consUnit(a)}` : 'tanımlanmadı'}</b> · beklenen eşik{' '}
        <b>{a.sinif.beklenen_esik != null ? `${nf(a.sinif.beklenen_esik, 1)} ${consUnit(a)}` : 'sunucu kuralı'}</b>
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
          {rows.map((f) => {
            const pct = Number.isFinite(Number(f.sapma_yuzdesi)) ? Number(f.sapma_yuzdesi) : null;
            return (
              <tr key={f.id} data-fill={f.id} className={`${f.id === focus ? 'is-focus' : ''} ${f.aktif_anomali ? 'is-hi' : ''}`}>
                <td>
                  {fmtDate(f.tarih)}
                  <small className="dx-sub">{f.istasyon}</small>
                </td>
                <td className="c-num">{nf(f.litre, 1)}</td>
                <td className="c-num">{f.tuketim != null ? nf(f.tuketim, 1) : '—'}</td>
                <td>
                  {pct != null ? (
                    <>
                      <span className="dx-zbar" aria-label={sapmaLabel(pct)}>
                        <i className="dx-zbar__band" />
                        <i className="dx-zbar__mk" style={{ left: `${((Math.max(-60, Math.min(80, pct)) + 60) / 140) * 100}%` }} />
                      </span>
                      <small className="dx-sub">{sapmaLabel(pct)}</small>
                    </>
                  ) : (
                    <small className="dx-sub">—</small>
                  )}
                </td>
                <td className="c-num">
                  <Money v={f.tutar} digits={0} />
                </td>
              </tr>
            );
          })}
          {!rows.length && (
            <tr>
              <td colSpan={5} className="dx-empty">
                Kayıtlı yakıt dolumu bulunmuyor.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
