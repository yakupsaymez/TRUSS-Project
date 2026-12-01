import { useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Field } from '../../shell/ui.jsx';
import { uploadAndBindVaultDocument } from '../../data/vaultClient.js';

const VEHICLE_DOC_TAGS = [
  ['Ruhsat', 'Araç Ruhsatı'],
  ['Trafik Sigortası', 'Zorunlu Trafik Sigortası'],
  ['Kasko Poliçesi', 'Kasko Poliçesi'],
  ['Muayene Raporu', 'TÜVTÜRK Muayene Raporu'],
  ['Yasal Belge', 'Diğer Yasal Araç Belgesi'],
];

/**
 * OPUS-08: Doğrudan varlik_tipi = 'arac', varlik_id = arac.arac_id ile
 * ruhsat / sigorta / kasko / muayene belgesi yükleme modülü (React.lazy).
 */
export default function VaultAssetUploader({ aracNumId, plaka, onUploaded }) {
  const { toast } = useDash();
  const [docTag, setDocTag] = useState('Ruhsat');
  const [busy, setBusy] = useState(false);

  const onFileChange = async (e) => {
    const inputEl = e.currentTarget;
    const file = inputEl.files?.[0];
    if (!file || busy) return;
    setBusy(true);
    try {
      const { compressFieldImage } = await import('../../../utils/compressFieldImage.js');
      const readyFile = await compressFieldImage(file);
      const rawName = String(readyFile.name || file.name || 'belge.pdf').trim();
      const taggedName = rawName.startsWith('[') ? rawName.slice(0, 180) : `[${docTag}] ${rawName}`.slice(0, 180);
      const r = await uploadAndBindVaultDocument({
        aracNumId,
        varlikTipi: 'arac',
        varlikId: aracNumId,
        file: readyFile,
        orijinalAd: taggedName,
      });
      toast(r);
      if (r.ok) await onUploaded?.();
    } finally {
      inputEl.value = '';
      setBusy(false);
    }
  };

  return (
    <section className="dx-sub" data-testid="vault-vehicle-uploader">
      <h3 className="dx-h3">
        <span>ARAÇ BELGESİ</span> Doğrudan varlık kasası · varlik_tipi = arac · {plaka}
      </h3>
      <div className="dx-mform">
        <Field label="belge_etiketi">
          <select
            value={docTag}
            disabled={busy}
            onChange={(e) => setDocTag(e.target.value)}
            aria-label="Araç belge etiketi"
            data-testid="select-vehicle-doc-tag"
          >
            {VEHICLE_DOC_TAGS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="kapsam">
          <input value={`ARAC #${aracNumId} · PDF / JPG / PNG / WEBP`} readOnly />
        </Field>
        <label
          className={`dx-btn dx-btn--solid dx-file ${busy ? 'is-dis' : ''}`}
          data-testid="btn-upload-vehicle-doc"
        >
          {busy ? 'YÜKLENİYOR…' : 'ARAÇ BELGESİ YÜKLE ↑'}
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            disabled={busy}
            onChange={onFileChange}
            data-testid="input-upload-vehicle-doc"
          />
        </label>
      </div>
    </section>
  );
}
