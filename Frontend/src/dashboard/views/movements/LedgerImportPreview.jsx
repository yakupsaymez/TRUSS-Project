import { Tag, Money } from '../../shell/ui.jsx';
import { fmtDate, nf } from '../../data/format.js';

const ROW_TONE = {
  gecerli: 'ok',
  mukerrer: 'amb',
  hatali: 'sig',
};

const ROW_LABEL = {
  gecerli: 'GEÇERLİ',
  mukerrer: 'MÜKERRER',
  hatali: 'HATALI',
};

const PROFILE_LABELS = {
  UTTS_GIB: 'UTTS (GİB / TTB)',
  OPET_OTOBIL: 'OPET OTOBİL',
  PO_AUTOMATIC: 'PETROL OFİSİ AUTOMATIC',
  SHELL_TTS: 'SHELL TTS',
  TRUSS_CANONICAL: 'TRUSS STANDART CSV',
};

/**
 * KARAR-3 & B2B-P1 Sunucu Önizleme Tablosu (.fig / dx-table--dense).
 * Hem YAKIT (UTTS / 4 Dağıtıcı / 7 Sütun) hem BAKIM (toplu) sunucu doğrulama yanıtını çizer.
 */
export default function LedgerImportPreview({ mode, preview, errorOut }) {
  if (errorOut && !preview) {
    return (
      <p className="dx-verdict is-err" data-testid="ledger-preview-error">
        <b>
          {errorOut.status} {errorOut.code}
        </b>{' '}
        {errorOut.message}
      </p>
    );
  }

  if (!preview) {
    return (
      <p className="dx-hint">
        <b>Adım 1 (Sunucu Önizleme):</b> <code>YAKIT</code> modunda <code>UTTS</code>, <code>Opet Otobil</code>, <code>Petrol Ofisi AutoMatic</code>, <code>Shell TTS</code> veya standart CSV yükleyin.
        Hücre <code>=</code> <code>+</code> <code>-</code> <code>@</code> <code>TAB</code> <code>CR</code> ile başlıyorsa OWASP kalkanıyla nötrlenir; mükerrer ikmaller (<code>ALREADY_IMPORTED</code> / <code>DUPLICATE_IN_BATCH</code>) güvenle atlanır.
      </p>
    );
  }

  const ozet = preview.ozet || {};
  const rows = Array.isArray(preview.satirlar) ? preview.satirlar : [];
  const gecerliCount = ozet.gecerli ?? ozet.eklenen ?? 0;
  const skippedCount = preview.skippedDuplicates ?? ozet.skippedDuplicates ?? ozet.mukerrer ?? 0;
  const detectedProfile = mode === 'YAKIT' ? (preview.detectedProfile || ozet.detectedProfile || null) : null;

  return (
    <div className="dx-stack" data-testid="ledger-preview-panel">
      <p className="dx-imp__sum">
        {detectedProfile && (
          <span data-testid="ledger-detected-profile" data-profile={detectedProfile}>
            PROFİL <Tag tone="ok">{PROFILE_LABELS[detectedProfile] || detectedProfile}</Tag>
          </span>
        )}
        <span>
          GEÇERLİ <b>{gecerliCount}</b>
        </span>
        <span data-testid="ledger-skipped-duplicates">
          ATLANACAK MÜKERRER <b className="is-amb">{skippedCount}</b>
        </span>
        <span>
          HATALI <b className="is-sig">{ozet.hatali ?? 0}</b>
        </span>
        <span>
          TOPLAM TUTAR <b><Money v={ozet.toplam_tutar} compact /></b>
        </span>
      </p>
      {errorOut && (
        <p className="dx-verdict is-err">
          <b>
            {errorOut.status} {errorOut.code}
          </b>{' '}
          {errorOut.message}
        </p>
      )}
      <div className="dx-tablewrap">
        <table className="dx-table dx-table--dense" data-testid="ledger-preview-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Plaka</th>
              <th>Tarih</th>
              <th>{mode === 'BAKIM' ? 'Bakım / Servis' : 'İstasyon · UTTS'}</th>
              <th className="c-num">{mode === 'BAKIM' ? 'Sayaç' : 'Litre · Sayaç'}</th>
              <th className="c-num">Tutar</th>
              <th>Fatura / Fiş</th>
              <th>Durum</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isValid = r.durum === 'gecerli';
              const hasFormulaWarn = Array.isArray(r.formul_notrlendi) && r.formul_notrlendi.length > 0;
              const detail = mode === 'BAKIM'
                ? [r.bakim_turu, r.servis_adi].filter(Boolean).join(' · ') || '—'
                : r.istasyon || r.yakit_tipi || '—';
              const qtyMeter = mode === 'BAKIM'
                ? (r.sayac != null ? nf(r.sayac) : '—')
                : `${r.litre != null ? `${nf(r.litre, 2)} L` : '—'}${r.km != null ? ` · ${nf(r.km)}` : ''}`;
              return (
                <tr key={`${r.satir_no}-${r.plaka_ham || r.plaka}`} className={r.durum === 'hatali' ? 'is-sig' : ''}>
                  <td className="c-mono">L{String(r.satir_no).padStart(2, '0')}</td>
                  <td className="c-mono"><b>{r.plaka_ham || r.plaka || '—'}</b></td>
                  <td className="c-mono">{r.tarih ? fmtDate(r.tarih) : '—'}</td>
                  <td className="c-wrap">{detail}</td>
                  <td className="c-num">{qtyMeter}</td>
                  <td className="c-num">
                    {r.tutar != null || !isValid ? <Money v={r.tutar} compact /> : <Money v={null} compact />}
                  </td>
                  <td className="c-mono">{r.fatura_no || '—'}</td>
                  <td>
                    <Tag tone={ROW_TONE[r.durum] || 'mute'} title={r.neden_mesaj || undefined}>
                      {r.neden_kodu || ROW_LABEL[r.durum] || r.durum}
                    </Tag>
                    {hasFormulaWarn && <small className="dx-sub"> · OWASP &apos; nötrlendi</small>}
                    {r.neden_mesaj && <small className="dx-sub"> {r.neden_mesaj}</small>}
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={8} className="dx-empty">Önizlenecek veri satırı bulunamadı.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
