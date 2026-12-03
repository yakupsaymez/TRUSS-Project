import { useEffect, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Money, Field, Tag } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { WO_LABEL, WO_TONE, woTotal } from '../../data/derive.js';
import { fmtDate, nf, todayIso } from '../../data/format.js';
import { postMeterReading, validateMeter, fetchVehicleMeterHistory, METER_LIMIT } from '../../data/api.js';
import { parseMeterValue, compareTr } from '../../lib/parseMeter.js';
import MeterChrono from '../../charts/MeterChrono.jsx';

export { FuelTab } from '../../components/dossier/DossierFuelSection.jsx';

const PAGE_STEP = 15;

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
  const [svcLimit, setSvcLimit] = useState(PAGE_STEP);
  const [meterLimit, setMeterLimit] = useState(PAGE_STEP);

  const lim = METER_LIMIT[a.sayac_turu];
  const parsedDraft = f.deger !== '' ? parseMeterValue(f.deger, a.sayac_turu) : null;
  const dry = f.deger !== '' ? validateMeter(a, f, readings) : null;
  const highRateWarn = Boolean(dry?.ok && dry?.data?.rate > lim);
  const preview = dry && parsedDraft !== null && Number.isFinite(parsedDraft) ? { tarih: f.tarih, v: parsedDraft, ok: dry.ok } : null;
  const rejectedList = Array.isArray(a.reddedilen) ? a.reddedilen : [];

  useEffect(() => {
    setLiveReadings(null);
    setOut(null);
    setSvcLimit(PAGE_STEP);
    setMeterLimit(PAGE_STEP);
    if (onHistorySaved || !a.arac_id) return undefined;
    const ctrl = new AbortController();
    fetchVehicleMeterHistory(a.arac_id, ctrl.signal)
      .then((pts) => { if (!ctrl.signal.aborted) setLiveReadings(pts); })
      .catch(() => null);
    return () => ctrl.abort();
  }, [a.arac_id, a.guncel_sayac, onHistorySaved]);

  const assetWos = isEmirleri.filter((w) => w.arac_id === a.id).sort((x, y) => compareTr(y.olusturma, x.olusturma));
  const assetBakims = (a.bakim_gecmisi || []).slice().sort((x, y) => compareTr(y.tarih, x.tarih));
  const svcTotal = assetWos.length + assetBakims.length;
  const shownWos = assetWos.slice(0, svcLimit);
  const shownBakims = assetBakims.slice(0, Math.max(0, svcLimit - shownWos.length));

  const assetZimmets = zimmetDevirleri.filter((z) => z.arac_id === a.id);
  const orderedReadings = readings.slice().reverse();
  const combinedMeterEvents = [
    ...assetZimmets.map((z) => ({ key: z.id, tarih: z.tarih, col2: z.yeni, kaynak: z.kaynak })),
    ...orderedReadings.map((o, i) => ({ key: o.id || `${o.tarih}-${i}`, tarih: o.tarih, col2: `${nf(o.deger)} ${a.sayac_turu}`, kaynak: o.kaynak })),
  ].sort((x, y) => compareTr(y.tarih, x.tarih));
  const shownMeterEvents = combinedMeterEvents.slice(0, meterLimit);
  const hasMoreMeterEvents = combinedMeterEvents.length > shownMeterEvents.length || Boolean(a._totals?.meterHasMore);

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
      if (!r.queuedOffline) {
        if (onHistorySaved) onHistorySaved();
        else fetchVehicleMeterHistory(a.arac_id).then(setLiveReadings).catch(() => null);
      }
    }
  };

  return (
    <div className="dx-stack">
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>KRONOLOJİ</span> Doğrulanmış okumalar · reddedilen denemeler · günlük artış uyarı konisi
        </h3>
        <MeterChrono asset={a} preview={preview} readings={readings} />
      </section>
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>SAYAÇ</span> Kronolojik sayaç doğrulama ve kayıt
        </h3>
        <form className="dx-mform" onSubmit={submit} noValidate>
          <Field label="Okuma Tarihi (UTC+3)">
            <input type="date" name="okuma_tarihi" value={f.tarih} max={todayIso()} onChange={(e) => setF((x) => ({ ...x, tarih: e.target.value }))} />
          </Field>
          <Field label={`Sayaç Değeri (${a.sayac_turu})`}>
            <input name="sayac_degeri" inputMode="decimal" value={f.deger} placeholder={`> ${nf(last.deger)}`} onChange={(e) => setF((x) => ({ ...x, deger: e.target.value }))} />
          </Field>
          <button type="submit" className="dx-btn dx-btn--solid" disabled={busy || !f.deger}>
            DOĞRULA + YAZ ↵
          </button>
        </form>
        {highRateWarn && (
          <p className="dx-verdict" role="status" data-testid="meter-high-rate-warning" style={{ borderColor: 'var(--sig)', color: 'var(--ink)' }}>
            <b>YÜKSEK GÜNLÜK ARTIŞ UYARI KONİSİ</b> Günlük artış hızı (<b>{nf(dry.data.rate, 1)} {a.sayac_turu}/gün</b>), önerilen <b>{lim} {a.sayac_turu}/gün</b> uyarı konisini aşıyor · kronolojik geriye gidiş olmadığı için kayıt engellenmez; lütfen değeri kontrol edin.
          </p>
        )}
        <p className={`dx-verdict ${out || dry ? ((out || dry).ok ? 'is-ok' : 'is-err') : ''}`} aria-live="polite">
          {out ? (
            <><b>{out.status} {out.code}</b> {out.message}</>
          ) : dry ? (
            <><b>ÖNİZLEME · {dry.status} {dry.code}</b> {dry.message}</>
          ) : (
            <>
              Kurallar: geriye gidiş sert sunucu reddidir (<b>422 SAYAC_KRONOLOJI_IHLALI</b>) · gelecek tarih → <b>422</b> · &gt; {lim} {a.sayac_turu}/gün yüksek günlük artış uyarı konisidir · arşiv → <b>409</b>
            </>
          )}
        </p>
        {rejectedList.length > 0 && (
          <div style={{ marginTop: 8 }} data-testid="meter-session-rejected-list">
            <span className="dx-code">BU OTURUMDA REDDEDİLEN DENEMELER ({rejectedList.length})</span>
            <ul className="dx-vault">
              {rejectedList.map((r, idx) => (
                <li key={`${r.tarih}-${r.deger}-${idx}`}>
                  <span className="dx-vault__t">
                    <b>{fmtDate(r.tarih)} · {nf(r.deger)} {a.sayac_turu}</b>
                    <small>{r.status} {r.kod}</small>
                  </span>
                  <Tag tone="sig">422 RET</Tag>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>BAKIM &amp; İŞ EMRİ</span> Gösterilen {shownWos.length + shownBakims.length} / Toplam {svcTotal} · finans maskeli
        </h3>
        <table className="dx-mini">
          <thead>
            <tr><th>Tarih</th><th>Tür / Başlık</th><th className="c-num">Sayaç</th><th className="c-num">Maliyet</th></tr>
          </thead>
          <tbody>
            {shownWos.map((w) => (
              <tr key={w.id}>
                <td>{fmtDate(w.olusturma)}</td>
                <td><b>{w.id}</b> · {w.baslik} <Tag tone={WO_TONE[w.durum]}>{WO_LABEL[w.durum]}</Tag></td>
                <td className="c-num">{w.bildirilen_sayac ? `${nf(w.bildirilen_sayac)} ${a.sayac_turu}` : '—'}</td>
                <td className="c-num"><Money v={woTotal(w)} compact /></td>
              </tr>
            ))}
            {shownBakims.map((b) => (
              <tr key={b.id}>
                <td>{fmtDate(b.tarih)}</td>
                <td><b>{b.fatura_no}</b> · {b.bakim_tipi}</td>
                <td className="c-num">{nf(b.sayac)} {a.sayac_turu}</td>
                <td className="c-num"><Money v={b.tutar} compact /></td>
              </tr>
            ))}
            {!svcTotal && <tr><td colSpan={4} className="dx-empty">Bu varlık için bakım veya iş emri kaydı yok.</td></tr>}
          </tbody>
        </table>
        {svcTotal > shownWos.length + shownBakims.length && (
          <div className="dx-more">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setSvcLimit((n) => n + PAGE_STEP)} data-testid="btn-dossier-svc-load-more">
              DAHA FAZLA YÜKLE ({shownWos.length + shownBakims.length} / {svcTotal})
            </button>
          </div>
        )}
      </section>
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>ZİMMET &amp; OKUMA</span> Gösterilen {shownMeterEvents.length} / Toplam {combinedMeterEvents.length}
        </h3>
        <table className="dx-mini">
          <thead>
            <tr><th>Tarih</th><th className="c-num">Değer / Sürücü</th><th>Kaynak</th></tr>
          </thead>
          <tbody>
            {shownMeterEvents.map((ev) => (
              <tr key={ev.key}>
                <td>{fmtDate(ev.tarih)}</td>
                <td className="c-num">{ev.col2}</td>
                <td>{{ manuel: 'Manuel Giriş', yakit: 'Yakıt Fişi', bakim: 'Bakım Kaydı', zimmet: 'Zimmet Muayenesi', baslangic: 'Başlangıç Kaydı', telematik: 'Telematik' }[ev.kaynak] || ev.kaynak}</td>
              </tr>
            ))}
            {!shownMeterEvents.length && <tr><td colSpan={3} className="dx-empty">Zimmet veya sayaç geçmişi kaydı bulunmuyor.</td></tr>}
          </tbody>
        </table>
        {hasMoreMeterEvents && (
          <div className="dx-more">
            <button
              type="button"
              className="dx-btn dx-btn--xs dx-btn--line"
              onClick={() => {
                setMeterLimit((n) => n + PAGE_STEP);
                if (shownMeterEvents.length + PAGE_STEP >= combinedMeterEvents.length && a._totals?.meterHasMore) a._loadMore?.('meters');
              }}
              data-testid="btn-dossier-meter-load-more"
            >
              DAHA FAZLA YÜKLE ({shownMeterEvents.length} / {combinedMeterEvents.length}{a._totals?.meterHasMore ? '+' : ''})
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
