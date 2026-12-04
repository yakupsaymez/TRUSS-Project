const crypto = require('crypto');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { buildFleetIsgMatrix } = require('./isgComplianceService');
const { escapeHtml } = require('./isgExportFormatter');

const TSI_STAMP_FMT = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

const ENUM_TR_MAP = Object.freeze({
  SAHA_GIRIS_UYGUN: 'Saha Girişine Uygun', SAHA_GIRIS_ENGELLI: 'Saha Girişi Engelli', SARTLI_UYARI: 'Şartlı Uyarı',
  TESLIM_ALMA: 'Teslim Alma', TESLIM_ETME: 'Teslim Etme', YAKLASIYOR_30G: '30 Gün İçinde',
  SURESI_DOLMUS: 'Süresi Dolmuş', GECERLI: 'Geçerli', TANIMSIZ: 'Tanımsız',
});

const ENUM_TOKEN_RE = /\b(?:SAHA_GIRIS_UYGUN|SAHA_GIRIS_ENGELLI|SARTLI_UYARI|TESLIM_ALMA|TESLIM_ETME|YAKLASIYOR_30G|SURESI_DOLMUS|GECERLI|TANIMSIZ)\b/g;
const cleanTr = (val) => String(val ?? '').replace(ENUM_TOKEN_RE, (m) => ENUM_TR_MAP[m] || m);
const safe = (val) => escapeHtml(cleanTr(val));

const classifyVerdict = (kapiKarari) => {
  const s = cleanTr(kapiKarari).toLocaleLowerCase('tr-TR');
  if (s.includes('engelli')) return { rank: 0, kind: 'blocked' };
  if (s.includes('şartlı') || s.includes('uyarı')) return { rank: 1, kind: 'warning' };
  return { rank: 2, kind: 'ready' };
};

const buildSiteIsgManifesto = async (db, actor, filters = {}, now = new Date()) => {
  const matrix = await buildFleetIsgMatrix(db, actor, { saha: filters.saha, verdict: filters.verdict, arsiv_dahil: 'false' }, now);
  const orgId = Number(actor.org_id), todayTr = matrix.todayTr || bugunTR(now), sevenDaysAgoTr = gunEkleTR(todayTr, -7);
  const sahaFilter = filters.saha ? String(filters.saha).trim().toLocaleLowerCase('tr-TR') : '';

  const pulseRes = await db.query(
    `SELECT o.unvan,
            (SELECT COUNT(*)::int FROM zimmet_muayeneleri zm
             WHERE zm.org_id = $1 AND zm.muayene_tarihi >= $2::date AND zm.muayene_tarihi <= $3::date) AS son_7g_muayene,
            (SELECT COUNT(*)::int FROM is_emirleri ie INNER JOIN araclar a ON a.arac_id = ie.arac_id
             WHERE ie.org_id = $1 AND a.org_id = $1 AND a.arsivlendi_mi = FALSE AND ie.durum IN ('acik', 'serviste')) AS acik_is_emri
     FROM organizations o WHERE o.org_id = $1 LIMIT 1`,
    [orgId, sevenDaysAgoTr, todayTr]
  );
  const pulseRow = pulseRes.rows[0] || {};

  const sortedRows = [...matrix.rows].sort((a, b) => {
    const diff = classifyVerdict(a.kapi_karari).rank - classifyVerdict(b.kapi_karari).rank;
    return diff || String(a.plaka || '').localeCompare(String(b.plaka || ''), 'tr-TR');
  });

  const siteMap = new Map();
  let blockedCount = 0, warningCount = 0, readyCount = 0, expiring30dCount = 0;
  for (const r of sortedRows) {
    const sahaAdi = r.saha || 'Merkez Saha';
    if (!siteMap.has(sahaAdi)) siteMap.set(sahaAdi, { sahaAdi, totalCount: 0, blockedCount: 0, warningCount: 0, readyCount: 0 });
    const st = siteMap.get(sahaAdi);
    st.totalCount += 1;
    const { kind } = classifyVerdict(r.kapi_karari);
    if (kind === 'blocked') { st.blockedCount += 1; blockedCount += 1; }
    else if (kind === 'warning') { st.warningCount += 1; warningCount += 1; }
    else { st.readyCount += 1; readyCount += 1; }
    if ([r.muayene_durum, r.sigorta_durum, r.kasko_durum].some((d) => String(d).includes('30'))) expiring30dCount += 1;
  }

  const sites = Array.from(siteMap.values())
    .map((s) => ({ ...s, readinessPct: s.totalCount > 0 ? +((s.readyCount / s.totalCount) * 100).toFixed(1) : 0 }))
    .sort((a, b) => b.blockedCount - a.blockedCount || b.warningCount - a.warningCount || a.sahaAdi.localeCompare(b.sahaAdi, 'tr-TR'));

  const rowsSummary = sortedRows.map((r) => ({
    plaka: r.plaka, saha: r.saha, kapi_karari: cleanTr(r.kapi_karari), muayene_tarihi: r.muayene_tarihi,
    sigorta_tarihi: r.sigorta_tarihi, kasko_tarihi: r.kasko_tarihi, son_saha_muayenesi: cleanTr(r.son_saha_muayenesi), aktif_belge_sayisi: r.aktif_belge_sayisi,
  }));
  const manifestoHash = crypto.createHash('sha256').update(JSON.stringify({ orgId, todayTr, sahaFilter, rowsSummary })).digest('hex');
  const totalCount = sortedRows.length;

  return {
    orgId, orgUnvan: pulseRow.unvan || 'Kurumsal Filo', todayTr, generatedAt: TSI_STAMP_FMT.format(now),
    sahaFilter: filters.saha ? String(filters.saha).trim() : null, manifestoHash,
    executivePulse: { windowStart7d: sevenDaysAgoTr, completedInspections7d: Number(pulseRow.son_7g_muayene || 0), openWorkOrdersCount: Number(pulseRow.acik_is_emri || 0), expiring30dVehiclesCount: expiring30dCount },
    summary: { totalCount, blockedCount, warningCount, readyCount, readinessPct: totalCount > 0 ? +((readyCount / totalCount) * 100).toFixed(1) : 0, siteCount: sites.length },
    sites, rows: sortedRows,
  };
};

const renderSiteIsgManifestoHtml = (manifesto = {}) => {
  const sum = manifesto.summary || {}, pulse = manifesto.executivePulse || {};
  const siteRowsHtml = (manifesto.sites || []).length > 0
    ? manifesto.sites.map((s) => `<tr><td><strong>${safe(s.sahaAdi)}</strong></td><td>${safe(s.totalCount)}</td><td class="c-err">${safe(s.blockedCount)}</td><td class="c-warn">${safe(s.warningCount)}</td><td class="c-ok">${safe(s.readyCount)}</td><td>%${safe(s.readinessPct)}</td></tr>`).join('')
    : '<tr><td colspan="6">Kayıtlı aktif şantiye varlığı bulunmamaktadır.</td></tr>';

  const assetRowsHtml = (manifesto.rows || []).length > 0
    ? manifesto.rows.map((r) => {
      const { kind } = classifyVerdict(r.kapi_karari);
      const cls = kind === 'blocked' ? 'c-err' : kind === 'warning' ? 'c-warn' : 'c-ok';
      return `<tr><td><strong>${safe(r.plaka)}</strong><br><small>${safe(r.marka_model)}</small></td><td>${safe(r.saha)}</td><td>${safe(`${r.guncel_sayac} ${r.sayac_tipi}`)}</td><td class="${cls}"><strong>${safe(r.kapi_karari)}</strong></td><td>${safe(r.muayene_tarihi || '—')}<br><small>${safe(r.muayene_durum)}</small></td><td>${safe(r.sigorta_tarihi || '—')}<br><small>${safe(r.sigorta_durum)}</small></td><td>${safe(r.kasko_tarihi || '—')}<br><small>${safe(r.kasko_durum)}</small></td><td>${safe(r.son_saha_muayenesi)}</td><td>${safe(r.aktif_sofor)}<br><small>${safe(r.aktif_belge_sayisi)} belge</small></td><td>${safe(r.aciklama || 'Tam uyumlu')}</td></tr>`;
    }).join('')
    : '<tr><td colspan="10">Filtre kriterlerine uygun aktif varlık bulunmamaktadır.</td></tr>';

  return `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8">
<title>ŞANTİYE TOPLU İSG KAPI UYGUNLUK MANİFESTOSU VE YÖNETİCİ ÖZETİ — ${safe(manifesto.todayTr)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #111; background: #fff; margin: 0; padding: 14px; font-size: 11px; line-height: 1.4; }
  header { border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; gap: 12px; }
  h1 { font-size: 14px; margin: 0 0 4px; letter-spacing: 0.01em; }
  h2 { font-size: 11px; text-transform: uppercase; border-bottom: 1px solid #bbb; padding-bottom: 3px; margin: 12px 0 6px; }
  .meta { font-size: 10px; text-align: right; color: #333; }
  .kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-bottom: 10px; }
  .kpi { border: 1px solid #bbb; padding: 6px 7px; break-inside: avoid; page-break-inside: avoid; }
  .kpi small { display: block; font-size: 9px; color: #555; text-transform: uppercase; }
  .kpi strong { font-size: 13px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 10px; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  th, td { border: 1px solid #bbb; padding: 4px 6px; text-align: left; vertical-align: top; }
  th { background: #f3f3f2; font-weight: 700; }
  .c-err { color: #991b1b; background: #fef2f2; }
  .c-warn { color: #92400e; background: #fffbeb; }
  .c-ok { color: #14532d; background: #eef9f1; }
  footer { margin-top: 12px; padding-top: 6px; border-top: 1px solid #111; font-size: 9.5px; word-break: break-all; }
  @media print { body { padding: 0; } .asset-sec { break-before: auto; page-break-before: auto; } }
</style>
</head>
<body>
<header>
  <div><h1>ŞANTİYE TOPLU İSG KAPI UYGUNLUK MANİFESTOSU VE YÖNETİCİ ÖZETİ</h1><div><strong>Kurum:</strong> ${safe(manifesto.orgUnvan)} · <strong>Kapsam:</strong> ${safe(manifesto.sahaFilter || 'Tüm Aktif Şantiyeler')}</div></div>
  <div class="meta"><div><strong>Belge Tarihi (TSİ):</strong> ${safe(manifesto.todayTr)}</div><div><strong>Üretim Damgası (TSİ):</strong> ${safe(manifesto.generatedAt)}</div></div>
</header>
<h2>1. 7 / 30 Günlük Yönetici Hazırlık Özeti</h2>
<div class="kpis">
  <div class="kpi"><small>Aktif Varlık</small><strong>${safe(sum.totalCount ?? 0)}</strong></div>
  <div class="kpi c-err"><small>Kapı Engelli</small><strong>${safe(sum.blockedCount ?? 0)}</strong></div>
  <div class="kpi c-warn"><small>Şartlı Uyarı</small><strong>${safe(sum.warningCount ?? 0)}</strong></div>
  <div class="kpi c-ok"><small>Tam Hazır</small><strong>%${safe(sum.readinessPct ?? 0)}</strong></div>
  <div class="kpi"><small>Son 7G Muayene</small><strong>${safe(pulse.completedInspections7d ?? 0)}</strong></div>
  <div class="kpi"><small>30G Vade / İş Emri</small><strong>${safe(pulse.expiring30dVehiclesCount ?? 0)} / ${safe(pulse.openWorkOrdersCount ?? 0)}</strong></div>
</div>
<h2>2. Şantiye Bazlı Hazırlık Kırılımı</h2>
<table><thead><tr><th>Şantiye / Saha</th><th>Toplam</th><th>Kapı Engelli</th><th>Şartlı Uyarı</th><th>Girişe Uygun</th><th>Tam Hazırlık</th></tr></thead><tbody>${siteRowsHtml}</tbody></table>
<h2 class="asset-sec">3. Araç Bazlı İSG Kapı Uygunluk Tablosu (Engel-Öncelikli Sıralı)</h2>
<table><thead><tr><th>Plaka / Model</th><th>Saha</th><th>Sayaç</th><th>Kapı Kararı</th><th>Muayene</th><th>Trafik Sigortası</th><th>Kasko</th><th>Son 8-Madde</th><th>Zimmet / Kasa</th><th>Engel ve Uyarı Özeti</th></tr></thead><tbody>${assetRowsHtml}</tbody></table>
<footer><strong>SHA-256 Manifesto Doğrulama Mührü:</strong> <code>${safe(manifesto.manifestoHash)}</code></footer>
</body>
</html>`;
};

module.exports = { buildSiteIsgManifesto, renderSiteIsgManifestoHtml };
