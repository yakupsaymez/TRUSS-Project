import { Field, Seg, Tag } from '../../shell/ui.jsx';

const OWNERSHIP_OPTIONS = [
  ['OZMAL', 'Özmal (Şirket Envanteri)'],
  ['KIRALIK', 'Operasyonel Kiralama'],
  ['ALT_YUKLENICI', 'Alt Yüklenici / Taşeron'],
];

const previewPlate = (raw) =>
  String(raw ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleUpperCase('tr-TR');

/**
 * Ortak Varlık Form Alanları (Saf sunum bileşeni — yaprakta 0 API importu).
 * 4 kademeli katalog (Kategori -> Marka -> Model -> Varyant), KM/SMH sayaç birimi,
 * tr-TR plaka önizlemesi ve 3 yasal vade (Muayene, Trafik Sigortası, Kasko) alanlarını sunar.
 */
export default function AssetFormFields({
  form, onPatch, catalog, onSelectKategori, onSelectMarka, onSelectModel, onSelectVaryant,
  lockMeterType = false, disabled = false,
}) {
  const platePreview = previewPlate(form.plaka);
  const isSmh = form.sayac_tipi === 'SMH';
  const kategoriler = catalog?.kategoriler || [];
  const markalar = catalog?.markalar || [];
  const modeller = catalog?.modeller || [];
  const varyantlar = catalog?.varyantlar || [];

  return (
    <div className="dx-stack">
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>KATALOG</span> 4 kademeli referans seçimi · Kategori → Marka → Model → Varyant
        </h3>
        <div className="dx-woform">
          <Field label="1 · Kategori">
            <select value={form.kategori_id || ''} disabled={disabled} onChange={(e) => onSelectKategori(e.target.value)} data-testid="select-asset-kategori">
              <option value="">Kategori seçin…</option>
              {kategoriler.map((k) => <option key={k.kategori_id} value={String(k.kategori_id)}>{k.ad}</option>)}
            </select>
          </Field>
          <Field label="2 · Marka (Katalog)">
            <select value={form.marka_id || ''} disabled={disabled || !markalar.length} onChange={(e) => onSelectMarka(e.target.value)} data-testid="select-asset-marka">
              <option value="">{markalar.length ? 'Marka seçin…' : 'Önce kategori seçin veya aşağıya yazın'}</option>
              {markalar.map((m) => <option key={m.marka_id} value={String(m.marka_id)}>{m.ad}</option>)}
            </select>
          </Field>
          <Field label="3 · Model (Katalog)">
            <select value={form.model_id || ''} disabled={disabled || !modeller.length} onChange={(e) => onSelectModel(e.target.value)} data-testid="select-asset-model">
              <option value="">{modeller.length ? 'Model seçin…' : 'Marka seçin veya aşağıya yazın'}</option>
              {modeller.map((md) => <option key={md.model_id} value={String(md.model_id)}>{md.ad}</option>)}
            </select>
          </Field>
          <Field label="4 · Varyant / Motor">
            <select value={form.varyant_id || ''} disabled={disabled || !varyantlar.length} onChange={(e) => onSelectVaryant(e.target.value)} data-testid="select-asset-varyant">
              <option value="">{varyantlar.length ? 'Varyant seçin (opsiyonel)…' : 'Varyant yok / serbest'}</option>
              {varyantlar.map((v) => <option key={v.varyant_id} value={String(v.varyant_id)}>{v.etiket}</option>)}
            </select>
          </Field>
          <Field label="Marka Adı *">
            <input name="marka" value={form.marka} disabled={disabled} placeholder="Üretici / marka adı" onChange={(e) => onPatch({ marka: e.target.value })} data-testid="input-asset-marka" />
          </Field>
          <Field label="Model Adı *">
            <input name="model" value={form.model} disabled={disabled} placeholder="Model / seri adı" onChange={(e) => onPatch({ model: e.target.value })} data-testid="input-asset-model" />
          </Field>
        </div>
      </section>

      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>KİMLİK & SAYAÇ</span> Plaka (tr-TR) · Mülkiyet · {isSmh ? 'NUMERIC(12,1) SMH' : 'Tam sayı KM'}
        </h3>
        <div className="dx-woform">
          <Field label={`Plaka * ${platePreview ? `→ ${platePreview}` : ''}`}>
            <input name="plaka" value={form.plaka} disabled={disabled} maxLength={20} placeholder="İl kodu + harf + rakam" onChange={(e) => onPatch({ plaka: e.target.value })} data-testid="input-asset-plaka" />
          </Field>
          <Field label="Model Yılı *">
            <input type="number" name="yil" min="1950" max="2100" value={form.yil} disabled={disabled} onChange={(e) => onPatch({ yil: e.target.value })} data-testid="input-asset-yil" />
          </Field>
          <Field label="Sayaç Birimi">
            <div>
              <Seg
                label="Sayaç birimi"
                value={form.sayac_tipi}
                onChange={(v) => !lockMeterType && onPatch({ sayac_tipi: v })}
                options={[['KM', 'ARAÇ · KM', disabled || lockMeterType], ['SMH', 'İŞ MAK. · SMH', disabled || lockMeterType]]}
              />
              {lockMeterType && <Tag tone="mute">KİLİTLİ</Tag>}
            </div>
          </Field>
          <Field label={`Sayaç Değeri (${isSmh ? 'SMH · 1 ondalık' : 'KM · tam sayı'})`}>
            <input name="sayac" inputMode="decimal" value={form.sayac} disabled={disabled} placeholder={isSmh ? '0,0' : '0'} onChange={(e) => onPatch({ sayac: e.target.value })} data-testid="input-asset-meter" />
          </Field>
          <Field label="Depo Kapasitesi · Litre (İsteğe Bağlı)">
            <input name="depo_kapasitesi_l" inputMode="decimal" value={form.depo_kapasitesi_l ?? ''} disabled={disabled} placeholder="İsteğe bağlı litre kapasitesi" onChange={(e) => onPatch({ depo_kapasitesi_l: e.target.value })} data-testid="input-asset-tank" />
          </Field>
          <Field label={`Hedef Tüketim · ${isSmh ? 'L/SMH' : 'L/100 KM'} (İsteğe Bağlı)`}>
            <input name="hedef_tuketim" inputMode="decimal" value={form.hedef_tuketim ?? ''} disabled={disabled} placeholder={isSmh ? 'Saatlik litre hedefi' : '100 KM litre hedefi'} onChange={(e) => onPatch({ hedef_tuketim: e.target.value })} data-testid="input-asset-target-cons" />
          </Field>
          <Field label="Mülkiyet Tipi">
            <select value={form.mulkiyet_tipi} disabled={disabled} onChange={(e) => onPatch({ mulkiyet_tipi: e.target.value })} data-testid="select-asset-mulkiyet">
              {OWNERSHIP_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Saha / Konum Adı">
            <input name="son_konum_adi" value={form.son_konum_adi} disabled={disabled} placeholder="Saha, depo veya şantiye adı…" onChange={(e) => onPatch({ son_konum_adi: e.target.value })} data-testid="input-asset-konum" />
          </Field>
        </div>
      </section>

      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>YASAL VADE</span> Muayene · Trafik Sigortası · Kasko (Europe/Istanbul · YYYY-AA-GG)
        </h3>
        <div className="dx-woform">
          <Field label="Muayene Bitiş Tarihi">
            <input type="date" name="muayene_tarihi" value={form.muayene_tarihi} disabled={disabled} onChange={(e) => onPatch({ muayene_tarihi: e.target.value })} data-testid="input-asset-muayene" />
          </Field>
          <Field label="Trafik Sigortası Bitiş">
            <input type="date" name="sigorta_tarihi" value={form.sigorta_tarihi} disabled={disabled} onChange={(e) => onPatch({ sigorta_tarihi: e.target.value })} data-testid="input-asset-sigorta" />
          </Field>
          <Field label="Kasko Bitiş Tarihi">
            <input type="date" name="kasko_tarihi" value={form.kasko_tarihi} disabled={disabled} onChange={(e) => onPatch({ kasko_tarihi: e.target.value })} data-testid="input-asset-kasko" />
          </Field>
          <Field label="Şasi / Operasyon Notu">
            <input name="notlar" value={form.notlar} disabled={disabled} placeholder="Şasi no veya operasyonel açıklama" onChange={(e) => onPatch({ notlar: e.target.value })} data-testid="input-asset-notlar" />
          </Field>
        </div>
      </section>
    </div>
  );
}
