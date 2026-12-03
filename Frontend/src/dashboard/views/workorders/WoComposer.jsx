import { useMemo, useRef, useState } from 'react';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Panel, Seg, Field } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { createWorkOrder, defaultTermin } from '../../data/api.js';
import { assetLabel, CAT_LABEL, WO_LIVE, WO_LABEL } from '../../data/derive.js';
import { todayISO } from '../../data/format.js';

const ATANAN = ['Atölye · Ekip A', 'Atölye · Ekip B', 'Yetkili servis', 'Saha mekanikeri'];
const PREFILLED = ['arac_id', 'baslik', 'kategori', 'oncelik', 'termin', 'aciklama'];

/** POST /api/is-emirleri formu. `prefill` gövdesiyle açılır; arşivli varlıkta 409 VEHICLE_ARCHIVED, açık emirde 409 OPEN_WORK_ORDER_EXISTS döner. */
export default function WoComposer({ prefill, assets, onDone, inOverlayDrawer = false }) {
  const { role, toast } = useDash();
  const isEmirleri = useStore((s) => s.is_emirleri);
  const isDriver = role.rol === 'DRIVER';
  const activeAssets = useMemo(() => assets.filter((x) => x.durum !== 'ARSIV'), [assets]);
  const archivedAssets = useMemo(() => assets.filter((x) => x.durum === 'ARSIV'), [assets]);
  const [f, setF] = useState(() => ({
    arac_id: prefill?.arac_id || '',
    surucu_id: prefill?.surucu_id || null,
    belge_id: prefill?.belge_id || null,
    kaynak_belge_anahtari: prefill?.kaynak_belge_anahtari || prefill?.belge_id || null,
    parca_id: prefill?.parca_id || null,
    baslik: prefill?.baslik || '',
    kategori: prefill?.kategori || 'ARIZA',
    oncelik: prefill?.oncelik || 'NORMAL',
    termin: prefill?.termin || defaultTermin(7),
    atanan: prefill?.atanan || '',
    aciklama: prefill?.aciklama || '',
    kaynak: prefill?.kaynak || '',
  }));
  const [errs, setErrs] = useState({});
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  useOverlayStack(!inOverlayDrawer, () => {
    if (!busy) onDone(null);
  });
  const fRef = useRef(f);
  fRef.current = f;
  const a = assets.find((x) => x.id === f.arac_id);
  const set = (k) => (e) => {
    const val = e?.target ? e.target.value : e;
    setF((x) => {
      const next = { ...x, [k]: val };
      fRef.current = next;
      return next;
    });
  };
  const pre = (k) => (prefill && prefill[k] != null && prefill[k] !== '' ? 'is-pre' : '');

  const openLockWo = useMemo(() => {
    const docKey = f.kaynak_belge_anahtari || f.belge_id;
    return isEmirleri.find(
      (w) =>
        WO_LIVE(w) &&
        ((f.parca_id && w.parca_id === f.parca_id) ||
          (docKey && (w.kaynak_belge_anahtari === docKey || w.belge_id === docKey)))
    ) || null;
  }, [isEmirleri, f.parca_id, f.kaynak_belge_anahtari, f.belge_id]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy || openLockWo) return;
    setBusy(true);
    const r = await createWorkOrder(role, fRef.current);
    setBusy(false);
    setOut(r);
    toast(r);
    if (r.ok) onDone(r.data);
    else setErrs(r.data?.errs || {});
  };

  return (
    <Panel
      code={prefill ? 'WO.PREFILL' : 'WO.NEW'}
      title={prefill ? 'Ön-dolgulu iş emri' : 'Yeni iş emri'}
      sub={f.kaynak ? `Kaynak: ${f.kaynak}` : 'Arıza, bakım veya uyumluluk kaydı oluşturun'}
      actions={
        <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => onDone(null)}>
          VAZGEÇ ×
        </button>
      }
    >
      {prefill && (
        <p className="dx-prefill">
          <b>ÖN DOLGU</b> {PREFILLED.filter((k) => prefill[k]).length} alan otomatik dolduruldu · kontrol edip onaylayın
        </p>
      )}
      {a?.durum === 'ARSIV' && (
        <p className="dx-verdict is-err">
          <b>409 VEHICLE_ARCHIVED</b> {a.kod} arşivde · bu varlığa iş emri açılamaz (salt-okunur mühür)
        </p>
      )}
      {openLockWo && (
        <p className="dx-verdict is-err" data-testid="wo-open-lock-banner">
          <b>409 OPEN_WORK_ORDER_EXISTS</b> Bu kayıt için açık iş emri (<b>{openLockWo.id}</b> · {WO_LABEL[openLockWo.durum]}) zaten mevcut · mükerrer emir kilitli.{' '}
          <button type="button" className="dx-linkbtn" onClick={() => onDone({ id: openLockWo.id })}>
            {openLockWo.id} detayına git →
          </button>
        </p>
      )}
      <form className="dx-woform" onSubmit={submit} noValidate>
        <Field label="Hedef Varlık" error={errs.arac_id} className={pre('arac_id')}>
          <select value={f.arac_id} onChange={set('arac_id')} aria-label="İş emri varlık seçimi">
            <option value="">{f.surucu_id ? 'Sürücü belgesi (varlıksız)' : 'Varlık seçin…'}</option>
            {activeAssets.length > 0 && (
              <optgroup label="Aktif Varlıklar">
                {activeAssets.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.kod} · {assetLabel(x)} · {x.sayac_turu}
                  </option>
                ))}
              </optgroup>
            )}
            {archivedAssets.length > 0 && (
              <optgroup label="Arşivdeki Varlıklar (Salt Okunur — İş Emri Açılamaz)">
                {archivedAssets.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.kod} — [ARŞİV] · {assetLabel(x)} · {x.sayac_turu}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </Field>
        <Field label="İş Emri Başlığı" error={errs.baslik} className={`is-span ${pre('baslik')}`}>
          <input value={f.baslik} onChange={set('baslik')} placeholder="ör. Hidrolik hortum sızıntısı" />
        </Field>
        <div className={`dx-field ${pre('kategori')}`}>
          <span className="dx-field__l">Kategori</span>
          <Seg label="Kategori" value={f.kategori} onChange={set('kategori')} options={Object.entries(CAT_LABEL)} />
        </div>
        <div className={`dx-field ${pre('oncelik')}`}>
          <span className="dx-field__l">Öncelik</span>
          <Seg
            label="Öncelik"
            value={f.oncelik}
            onChange={set('oncelik')}
            options={[
              ['KRITIK', 'KRİTİK'],
              ['YUKSEK', 'YÜKSEK'],
              ['NORMAL', 'NORMAL'],
              ['DUSUK', 'DÜŞÜK'],
            ]}
          />
        </div>
        {!isDriver && (
          <Field label="Termin Tarihi (UTC+3)" error={errs.termin} className={pre('termin')}>
            <input type="date" value={f.termin} min={todayISO()} onChange={set('termin')} />
          </Field>
        )}
        {!isDriver && (
          <Field label="Atanan Servis / Ekip">
            <input
              list="wo-atanan-presets"
              value={f.atanan}
              onChange={set('atanan')}
              placeholder="Servis, atölye veya saha ekibi adı…"
              data-testid="input-wo-atanan"
            />
            <datalist id="wo-atanan-presets">
              {ATANAN.map((x) => (
                <option key={x} value={x} />
              ))}
            </datalist>
          </Field>
        )}
        <Field label="Açıklama ve Bulgular" className={`is-span ${pre('aciklama')}`}>
          <textarea rows={4} value={f.aciklama} onChange={set('aciklama')} placeholder="Bulgu, ölçüm, yapılacak iş…" />
        </Field>
        <div className="dx-woform__a is-span">
          {out && !out.ok && (
            <p className="dx-verdict is-err">
              <b>
                {out.status} {out.code}
              </b>{' '}
              {out.message}
            </p>
          )}
          <button type="submit" className="dx-btn dx-btn--solid" disabled={busy || Boolean(openLockWo)}>
            {busy ? 'KAYDEDİLİYOR…' : openLockWo ? `KİLİTLİ · ${openLockWo.id}` : 'İŞ EMRİNİ AÇ ↵'}
          </button>
        </div>
      </form>
    </Panel>
  );
}
