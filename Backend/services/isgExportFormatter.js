const { serializeCsv } = require('../utils/csvSerializer');

const HTML_ESCAPE_MAP = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
const escapeHtml = (val) => String(val ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);

const VERDICT_LABELS = Object.freeze({
  SAHA_GIRIS_UYGUN: 'SAHA GİRİŞİNE UYGUN',
  SARTLI_UYARI: 'ŞARTLI UYARI — KONTROLLÜ GİRİŞ',
  SAHA_GIRIS_ENGELLI: 'SAHA GİRİŞİ ENGELLİ',
});

const DATE_STATUS_LABELS = Object.freeze({
  GECERLI: 'GEÇERLİ',
  YAKLASIYOR_30G: '30 GÜN İÇİNDE DOLUYOR',
  SURESI_DOLMUS: 'SÜRESİ DOLMUŞ',
  TANIMSIZ: 'TANIMSIZ',
});
const MUAYENE_TIP_TR = Object.freeze({ TESLIM_ALMA: 'Teslim Alma', TESLIM_ETME: 'Teslim Etme' });
const SONUC_TR = Object.freeze({ TEMIZ: 'TEMİZ', KUSURLU: 'KUSURLU', KRITIK: 'KRİTİK', OK: 'SAĞLAM' });
const VARLIK_TIP_TR = Object.freeze({ arac: 'Araç', is_emri: 'İş Emri', zimmet: 'Zimmet', yakit: 'Yakıt', bakim: 'Bakım' });
const WO_DURUM_TR = Object.freeze({ acik: 'Açık', serviste: 'Serviste', tamamlandi: 'Tamamlandı', iptal: 'İptal' });

const ISG_MATRIX_COLUMNS = Object.freeze([
  { key: 'plaka', header: 'Plaka', type: 'string' },
  { key: 'marka_model', header: 'Marka / Model', type: 'string' },
  { key: 'kategori', header: 'Kategori', type: 'string' },
  { key: 'saha', header: 'Saha / Konum', type: 'string' },
  { key: 'durum', header: 'Varlık Durumu', type: 'string' },
  { key: 'sayac_tipi', header: 'Sayaç Tipi', type: 'string' },
  { key: 'guncel_sayac', header: 'Güncel Sayaç', type: 'number' },
  { key: 'kapi_karari', header: 'İSG Kapı Kararı', type: 'string' },
  { key: 'muayene_tarihi', header: 'Muayene Vadesi', type: 'string' },
  { key: 'muayene_durum', header: 'Muayene Durumu', type: 'string' },
  { key: 'sigorta_tarihi', header: 'Trafik Sigortası Vadesi', type: 'string' },
  { key: 'sigorta_durum', header: 'Sigorta Durumu', type: 'string' },
  { key: 'kasko_tarihi', header: 'Kasko Vadesi', type: 'string' },
  { key: 'kasko_durum', header: 'Kasko Durumu', type: 'string' },
  { key: 'son_saha_muayenesi', header: 'Son 8-Madde Muayene', type: 'string' },
  { key: 'aktif_sofor', header: 'Aktif Şoför Zimmeti', type: 'string' },
  { key: 'aktif_belge_sayisi', header: 'Kasa Belge Sayısı', type: 'number' },
  { key: 'aciklama', header: 'Engel / Uyarı Detayı', type: 'string' },
]);

const formatBytes = (bytes) => {
  const n = Number(bytes) || 0;
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;
};

const renderDateRow = (label, item) => {
  const daysTxt = item.daysRemaining === null ? '—' : `${item.daysRemaining} gün`;
  return `<tr><td>${escapeHtml(label)}</td><td>${escapeHtml(item.date || 'Tanımsız')}</td><td>${escapeHtml(daysTxt)}</td><td><strong>${escapeHtml(DATE_STATUS_LABELS[item.status] || item.status)}</strong></td></tr>`;
};

const renderVehicleIsgHtml = (dossier) => {
  const v = dossier.vehicle;
  const verdictLabel = VERDICT_LABELS[dossier.gateVerdict] || dossier.gateVerdict;
  const verdictClass = dossier.gateVerdict === 'SAHA_GIRIS_UYGUN' ? 'v-ok' : dossier.gateVerdict === 'SARTLI_UYARI' ? 'v-warn' : 'v-err';
  const findingsHtml = [
    ...dossier.blockingReasons.map((r) => `<li class="li-err">[ENGEL] ${escapeHtml(r)}</li>`),
    ...dossier.warnings.map((w) => `<li class="li-warn">[UYARI] ${escapeHtml(w)}</li>`),
  ].join('');
  const insp = dossier.lastInspection;
  const inspHtml = insp
    ? `<p><strong>Tarih:</strong> ${escapeHtml(insp.muayeneTarihi)} · <strong>Tür:</strong> ${escapeHtml(MUAYENE_TIP_TR[insp.muayeneTipi] || insp.muayeneTipi)} · <strong>Genel Sonuç:</strong> ${escapeHtml(SONUC_TR[insp.genelSonuc] || insp.genelSonuc)} · <strong>Kontrol Eden:</strong> ${escapeHtml(insp.inspectorName || '—')} · <strong>Kusur:</strong> ${escapeHtml(insp.defectCount)}</p>
       <table><thead><tr><th>Kontrol Kalemi</th><th>Durum</th></tr></thead><tbody>${insp.items.map((it) => `<tr><td>${escapeHtml(it.label)}</td><td>${escapeHtml(SONUC_TR[it.status] || it.status)}</td></tr>`).join('')}</tbody></table>`
    : '<p>Kayıtlı 8-maddeli saha/zimmet muayenesi bulunmamaktadır.</p>';
  const docsHtml = dossier.vaultDocuments.length > 0
    ? `<table><thead><tr><th>Tür</th><th>Dosya Adı</th><th>MIME</th><th>Boyut</th><th>Yüklenme</th></tr></thead><tbody>${dossier.vaultDocuments.map((d) => `<tr><td>${escapeHtml(VARLIK_TIP_TR[d.varlikTipi] || d.varlikTipi)}</td><td>${escapeHtml(d.orijinalAd)}</td><td>${escapeHtml(d.mimeTipi)}</td><td>${escapeHtml(formatBytes(d.boyutBayt))}</td><td>${escapeHtml((d.yuklenmeTarihi || '').slice(0, 10))}</td></tr>`).join('')}</tbody></table>`
    : '<p>Belge kasasında aktif kanıt kaydı bulunmamaktadır.</p>';
  const woHtml = dossier.openComplianceWorkOrders.length > 0
    ? `<ul>${dossier.openComplianceWorkOrders.map((w) => `<li>#${escapeHtml(w.isEmriId)} · ${escapeHtml(w.baslik)} (${escapeHtml(WO_DURUM_TR[w.durum] || w.durum)})</li>`).join('')}</ul>`
    : '<p>Açık yasal uyumluluk iş emri yok.</p>';

  return `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8">
<title>ŞANTİYE / İSG VARLIK UYGUNLUK BELGESİ — ${escapeHtml(v.plaka)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #111; background: #fff; margin: 0; padding: 16px; font-size: 12px; line-height: 1.45; }
  header { border-bottom: 2px solid #111; padding-bottom: 10px; margin-bottom: 14px; display: flex; justify-content: space-between; gap: 12px; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  h2 { font-size: 12px; text-transform: uppercase; border-bottom: 1px solid #ccc; padding-bottom: 4px; margin: 14px 0 8px; }
  .meta { font-size: 11px; color: #333; text-align: right; }
  .verdict { border: 2px solid #111; padding: 10px 12px; margin-bottom: 12px; font-weight: 700; font-size: 13px; }
  .v-ok { background: #eef9f1; border-color: #166534; color: #14532d; }
  .v-warn { background: #fffbeb; border-color: #b45309; color: #78350f; }
  .v-err { background: #fef2f2; border-color: #b91c1c; color: #7f1d1d; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 10px; }
  .cell { border: 1px solid #ccc; padding: 6px 8px; }
  .cell small { display: block; font-size: 10px; color: #555; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 11px; }
  th, td { border: 1px solid #bbb; padding: 5px 7px; text-align: left; }
  th { background: #f3f3f2; }
  .li-err { color: #991b1b; font-weight: 600; }
  .li-warn { color: #92400e; }
  footer { margin-top: 16px; padding-top: 8px; border-top: 1px solid #111; font-size: 10px; word-break: break-all; }
  @media print { body { padding: 0; } }
</style>
</head>
<body>
<header>
  <div><h1>ŞANTİYE / İSG VARLIK UYGUNLUK BELGESİ</h1><div><strong>Kurum:</strong> ${escapeHtml(dossier.orgUnvan)} · <strong>TRUSS Saha Güvenliği</strong></div></div>
  <div class="meta"><div><strong>Belge Tarihi (TSİ):</strong> ${escapeHtml(dossier.todayTr)}</div><div><strong>Üretim (TSİ):</strong> ${escapeHtml(dossier.generatedAt)}</div></div>
</header>
<div class="verdict ${verdictClass}">KAPI KARARI: ${escapeHtml(verdictLabel)}</div>
${findingsHtml ? `<ul>${findingsHtml}</ul>` : ''}
<h2>1. Varlık Kimlik, Sayaç ve Aktif Zimmet Bilgileri</h2>
<div class="grid">
  <div class="cell"><small>Plaka / Kod</small><strong>${escapeHtml(v.plaka)}</strong></div>
  <div class="cell"><small>Marka / Model / Yıl</small>${escapeHtml(`${v.marka} ${v.model} (${v.yil})`)}</div>
  <div class="cell"><small>Kategori &amp; Durum</small>${escapeHtml(v.kategori)} · ${escapeHtml(v.aktif ? 'AKTİF' : 'PASİF / ARŞİV')}</div>
  <div class="cell"><small>Güncel Sayaç</small>${escapeHtml(`${v.guncelSayac} ${v.sayacTipi}`)}</div>
  <div class="cell"><small>Saha / Konum</small>${escapeHtml(v.sahaAdi)}</div>
  <div class="cell"><small>Aktif Şoför Zimmeti</small>${escapeHtml(dossier.activeCustody ? dossier.activeCustody.driverName : 'Atanmamış (Havuzda)')}</div>
</div>
<h2>2. Yasal Vade Matrisi &amp; Açık Uyum İş Emirleri</h2>
<table><thead><tr><th>Yasal Belge</th><th>Bitiş Tarihi</th><th>Kalan Süre</th><th>Durum</th></tr></thead><tbody>
  ${renderDateRow('Zorunlu Araç Muayenesi', dossier.legalDates.muayene)}
  ${renderDateRow('Zorunlu Trafik Sigortası', dossier.legalDates.sigorta)}
  ${renderDateRow('Kasko Poliçesi', dossier.legalDates.kasko)}
</tbody></table>
${woHtml}
<h2>3. Son 8-Maddeli Saha / Zimmet Muayenesi</h2>
${inspHtml}
<h2>4. Belge Kasası Kanıt Envanteri (${escapeHtml(dossier.vaultSummary.totalCount)} Aktif Kayıt)</h2>
${docsHtml}
<footer><strong>SHA-256 Doğrulama Parmak İzi:</strong> <code>${escapeHtml(dossier.verificationHash)}</code></footer>
</body>
</html>`;
};

const serializeFleetIsgCsv = (rows = []) => serializeCsv(ISG_MATRIX_COLUMNS, rows);

module.exports = { escapeHtml, ISG_MATRIX_COLUMNS, renderVehicleIsgHtml, serializeFleetIsgCsv };
