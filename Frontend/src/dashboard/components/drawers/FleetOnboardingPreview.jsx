import { Tag } from '../../shell/ui.jsx';
import { fmtDate, nf } from '../../data/format.js';

const STATUS_TONE = {
  KABUL: 'ok',
  ATLANDI_MUKERRER: 'amb',
  HATALI: 'sig',
};

const STATUS_LABEL = {
  KABUL: 'Aktarıma Hazır',
  ATLANDI_MUKERRER: 'Mükerrer (Atlandı)',
  HATALI: 'Hatalı Satır',
};

const OWNERSHIP_LABEL = {
  OZMAL: 'Özmal',
  KIRALIK: 'Kiralık',
  TASERON: 'Taşeron',
  ALT_YUKLENICI: 'Alt Yüklenici',
};

const ROW_ERROR_STATUS = 'HATALI';

function formatComplianceDates(row) {
  const parts = [];
  if (row.muayeneTarihi) parts.push(`Muayene: ${fmtDate(row.muayeneTarihi)}`);
  if (row.sigortaTarihi) parts.push(`Sigorta: ${fmtDate(row.sigortaTarihi)}`);
  if (row.kaskoTarihi) parts.push(`Kasko: ${fmtDate(row.kaskoTarihi)}`);
  return parts.length > 0 ? parts.join(' · ') : 'Belirtilmedi';
}

export default function FleetOnboardingPreview({ preview }) {
  if (!preview) {
    return (
      <p className="dx-hint">
        <b>Adım 1 (Doğrulama Önizlemesi):</b> Boş CSV şablonunu indirip plaka, marka, model, yıl, başlangıç sayacı ve yasal vade tarihlerini doldurduktan sonra önizlemeyi çalıştırın.
        Formül enjeksiyonu içeren hücreler güvenlik kalkanıyla engellenir; mükerrer plakalar otomatik atlanır.
      </p>
    );
  }

  const summary = preview.summary || {};
  const rows = Array.isArray(preview.rows) ? preview.rows : [];

  return (
    <div className="dx-panel" data-testid="fleet-import-preview-panel">
      <div className="dx-pb dx-stack">
        <p className="dx-imp__sum">
          <span>
            TOPLAM SATIR <b className="c-mono">{summary.totalRows ?? 0}</b>
          </span>
          <span>
            AKTARILACAK <b className="c-mono">{summary.validCount ?? 0}</b>
          </span>
          <span>
            MÜKERRER ATLANAN <b className="c-mono is-amb">{summary.duplicateCount ?? 0}</b>
          </span>
          <span>
            HATALI <b className="c-mono is-sig">{summary.errorCount ?? 0}</b>
          </span>
        </p>

        <div className="dx-tablewrap">
          <table className="dx-table dx-table--dense" data-testid="fleet-import-preview-table">
            <thead>
              <tr>
                <th>Satır</th>
                <th>Plaka</th>
                <th>Marka / Model</th>
                <th className="c-num">Yıl</th>
                <th className="c-num">Sayaç</th>
                <th>Yasal Vadeler</th>
                <th>Saha / Mülkiyet</th>
                <th>Durum &amp; Açıklama</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, idx) => {
                const isErr = r.status === ROW_ERROR_STATUS;
                const unit = r.sayacTipi === 'SMH' ? 'SMH' : 'KM';
                const meterText = r.sayacTipi ? `${nf(r.baslangicSayac ?? 0)} ${unit}` : '—';
                const brandModel = [r.marka, r.model].filter(Boolean).join(' ') || '—';
                const ownershipText = OWNERSHIP_LABEL[r.mulkiyetTipi] || 'Özmal';
                const statusText = STATUS_LABEL[r.status] || 'Kontrol Bekliyor';
                return (
                  <tr key={`${r.rowNo ?? idx}-${r.plaka || idx}`} className={isErr ? 'is-sig' : ''}>
                    <td className="c-mono">#{String(r.rowNo ?? idx + 1).padStart(2, '0')}</td>
                    <td className="c-mono"><b>{r.plaka || '—'}</b></td>
                    <td>
                      <span className="dx-cell-id">
                        <span>{brandModel}</span>
                        <small>
                          {r.kategori || 'Genel Varlık'} · {r.catalogMatched ? 'Katalog Eşleşti' : 'Özel Tanım'}
                        </small>
                      </span>
                    </td>
                    <td className="c-num c-mono">{r.yil ?? '—'}</td>
                    <td className="c-num c-mono">{meterText}</td>
                    <td className="c-wrap"><small className="dx-sub">{formatComplianceDates(r)}</small></td>
                    <td>
                      <span className="dx-cell-id">
                        <span>{r.sahaAdi || 'Merkez / Tanımsız'}</span>
                        <small><Tag tone="line">{ownershipText}</Tag></small>
                      </span>
                    </td>
                    <td className="c-wrap">
                      <Tag tone={STATUS_TONE[r.status] || 'mute'}>{statusText}</Tag>
                      {r.reason ? <small className="dx-sub"> {r.reason}</small> : null}
                    </td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={8} className="dx-empty">Önizlenecek araç satırı bulunamadı.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
