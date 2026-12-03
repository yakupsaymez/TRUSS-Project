const AppError = require('../utils/AppError');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { fetchPredictiveCandidates, computePredictiveSummaryFromRow } = require('./predictiveService');
const { NOTIFY_DAY_THRESHOLD, PREDICTIVE_NOTIFY_DAY_THRESHOLD, evaluateEvrakAlerts, evaluateParcaAlerts } = require('./alertEvaluators');
const { hasFinanceAccess } = require('./notificationService');

const SEVIYE_SIRASI = { kritik: 0, uyari: 1, bilgi: 2 };
const ANOMALI_LABELS = { depo_asimi: 'Depo Kapasitesi Aşımı', ardisik_dolum: 'Ardışık Dolum', birim_fiyat_sapma: 'Birim Fiyat Sapması', yuksek_tuketim: 'Yüksek Tüketim' };
const WO_ONCELIK_LABELS = { dusuk: 'Düşük', normal: 'Normal', yuksek: 'Yüksek', kritik: 'Kritik' };
const WO_KATEGORI_LABELS = { ariza: 'Arıza', periyodik_bakim: 'Periyodik Bakım', lastik: 'Lastik', hasar: 'Hasar', diger: 'Diğer' };
const VISIBLE_COND = "COALESCE((meta_json->>'uygulama_gizli')::boolean, FALSE) = FALSE";

async function queryBudgetAlerts(db, orgId, bugun) {
  const ayBaslangic = `${bugun.slice(0, 7)}-01`;
  const [orgRes, spendRes] = await Promise.all([
    db.query('SELECT aylik_yakit_butcesi, aylik_bakim_butcesi FROM organizations WHERE org_id = $1 LIMIT 1', [orgId]),
    db.query(
      `SELECT COALESCE(SUM(ya.s), 0)::numeric AS ay_yakit, COALESCE(SUM(ba.s), 0)::numeric AS ay_bakim
       FROM araclar a
       LEFT JOIN LATERAL (SELECT SUM(y.tutar) AS s FROM yakitlar y WHERE y.arac_id = a.arac_id AND y.tarih >= $2::date AND y.tarih <= $3::date) ya ON TRUE
       LEFT JOIN LATERAL (SELECT SUM(b.maliyet) AS s FROM bakimlar b WHERE b.arac_id = a.arac_id AND b.tarih >= $2::date AND b.tarih <= $3::date) ba ON TRUE
       WHERE a.org_id = $1`,
      [orgId, ayBaslangic, bugun]
    ),
  ]);
  if (orgRes.rowCount === 0) return { butce: [], items: [] };

  const toplamButce = Number(orgRes.rows[0].aylik_yakit_butcesi ?? 50000) + Number(orgRes.rows[0].aylik_bakim_butcesi ?? 25000);
  const ayYakit = Number(spendRes.rows[0]?.ay_yakit || 0);
  const ayBakim = Number(spendRes.rows[0]?.ay_bakim || 0);
  const ayToplam = Math.round((ayYakit + ayBakim) * 100) / 100;
  const yuzde = toplamButce > 0 ? Math.round((ayToplam / toplamButce) * 100) : 0;
  const durum = toplamButce <= 0 ? 'TANIMSIZ' : (ayToplam > toplamButce ? 'ASIM' : (yuzde >= 80 ? 'RISK' : 'NORMAL'));

  const butce = [{
    ay: bugun.slice(0, 7), toplam_butce: toplamButce, toplam_gerceklesen: ayToplam,
    yakit_gerceklesen: ayYakit, bakim_gerceklesen: ayBakim, kullanim_yuzdesi: yuzde, durum,
  }];
  const items = (durum === 'ASIM' || durum === 'RISK') ? [{
    id: `butce:${orgId}:${bugun.slice(0, 7)}`, kategori: 'maliyet_ozeti',
    seviye: durum === 'ASIM' ? 'kritik' : 'uyari', arac_id: null, plaka: null,
    baslik: durum === 'ASIM' ? `Aylık filo bütçesi aşıldı (%${yuzde})` : `Aylık filo bütçesi risk sınırında (%${yuzde})`,
    detay: `Bu ay toplam ${ayToplam.toLocaleString('tr-TR')} ₺ harcandı (Hedef: ${toplamButce.toLocaleString('tr-TR')} ₺).`,
    link_url: '/app', meta: butce[0],
  }] : [];
  return { butce, items };
}

async function queryOpenAnomalyItems(db, orgId, accessFilter) {
  const orgIdx = accessFilter.params.length + 1;
  const res = await db.query(
    `SELECT ya.anomali_id, ya.arac_id, ya.yakit_id, ya.tip, ya.seviye, ya.olculen_deger, ya.beklenen_esik, ya.aciklama, ya.olusturma_tarihi, a.plaka
     FROM yakit_anomalileri ya INNER JOIN araclar a ON a.arac_id = ya.arac_id
     WHERE (${accessFilter.clause}) AND ya.org_id = $${orgIdx} AND ya.durum = 'acik' AND a.arsivlendi_mi = FALSE
     ORDER BY ya.olusturma_tarihi DESC, ya.anomali_id DESC LIMIT 50`,
    [...accessFilter.params, orgId]
  );
  return res.rows.map((r) => ({
    id: `anomali:${r.anomali_id}`, kategori: 'yakit_anomali', seviye: r.seviye === 'kritik' ? 'kritik' : 'uyari',
    arac_id: r.arac_id, plaka: r.plaka, baslik: `${r.plaka} — Yakıt anomalisi (${ANOMALI_LABELS[r.tip] || r.tip})`, detay: r.aciklama, link_url: '/app/hareketler',
    meta: { anomali_id: r.anomali_id, yakit_id: r.yakit_id, tip: r.tip, olculen_deger: r.olculen_deger, beklenen_esik: r.beklenen_esik, olusturma_tarihi: r.olusturma_tarihi },
  }));
}

async function queryOpenWorkOrderItems(db, orgId, accessFilter) {
  const orgIdx = accessFilter.params.length + 1;
  const res = await db.query(
    `SELECT ie.is_emri_id, ie.arac_id, ie.baslik, ie.aciklama, ie.oncelik, ie.kategori, ie.olusturma_tarihi, a.plaka
     FROM is_emirleri ie INNER JOIN araclar a ON a.arac_id = ie.arac_id
     WHERE (${accessFilter.clause}) AND ie.org_id = $${orgIdx} AND a.arsivlendi_mi = FALSE AND ie.durum = 'acik'
     ORDER BY CASE ie.oncelik WHEN 'kritik' THEN 0 WHEN 'yuksek' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, ie.olusturma_tarihi ASC`,
    [...accessFilter.params, orgId]
  );
  return res.rows.map((row) => ({
    id: `is_emri:${row.is_emri_id}`, kategori: 'is_emri', seviye: row.oncelik === 'kritik' ? 'kritik' : 'uyari',
    arac_id: row.arac_id, plaka: row.plaka, baslik: `${row.plaka} — ${row.baslik}`,
    detay: row.aciklama || `Öncelik: ${WO_ONCELIK_LABELS[row.oncelik] || row.oncelik} · Kategori: ${WO_KATEGORI_LABELS[row.kategori] || row.kategori}`, link_url: '/app/is-emirleri',
    meta: { is_emri_id: row.is_emri_id, oncelik: row.oncelik, kategori: row.kategori, olusturma_tarihi: row.olusturma_tarihi },
  }));
}

async function buildActionCenterData(db, actor, now = new Date()) {
  if (!actor?.user_id || !actor?.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  const orgId = Number(actor.org_id);
  const bugun = bugunTR(now);
  const sinirTarih = gunEkleTR(bugun, NOTIFY_DAY_THRESHOLD);
  const accessFilter = buildVehicleAccessFilter(actor);
  const finansYetkisi = hasFinanceAccess(actor);
  const financeFilter = finansYetkisi ? '' : " AND kategori <> 'maliyet_ozeti'";

  const [evrakRes, parcaRes, predictiveRows, budgetResult, workOrderItems, anomalyItems, unreadRes] = await Promise.all([
    db.query(
      `SELECT a.arac_id, a.plaka, a.muayene_tarihi, a.kasko_tarihi, a.sigorta_tarihi FROM araclar a
       WHERE (${accessFilter.clause}) AND a.arsivlendi_mi = FALSE AND (
         (a.muayene_tarihi IS NOT NULL AND a.muayene_tarihi <= $${accessFilter.params.length + 1}::date)
         OR (a.kasko_tarihi IS NOT NULL AND a.kasko_tarihi <= $${accessFilter.params.length + 1}::date)
         OR (a.sigorta_tarihi IS NOT NULL AND a.sigorta_tarihi <= $${accessFilter.params.length + 1}::date)
       )`,
      [...accessFilter.params, sinirTarih]
    ),
    db.query(
      `SELECT p.parca_id, p.parca_adi, p.son_degisim_km, p.degisim_araligi_km, p.son_degisim_tarihi, a.arac_id, a.plaka, a.sayac_tipi,
              GREATEST(
                COALESCE(CASE WHEN a.sayac_tipi = 'SMH' THEN a.guncel_calisma_saati ELSE a.guncel_km END, 0),
                COALESCE((SELECT MAX(y.km) FROM yakitlar y WHERE y.arac_id = a.arac_id), 0),
                COALESCE((SELECT MAX(b.km) FROM bakimlar b WHERE b.arac_id = a.arac_id), 0),
                COALESCE((SELECT MAX(so.sayac_degeri) FROM sayac_okumalari so WHERE so.arac_id = a.arac_id), 0)
              ) AS guncel_km
       FROM parca_takip p INNER JOIN araclar a ON a.arac_id = p.arac_id
       WHERE (${accessFilter.clause}) AND a.arsivlendi_mi = FALSE`,
      accessFilter.params
    ),
    fetchPredictiveCandidates({ accessFilter }),
    finansYetkisi ? queryBudgetAlerts(db, orgId, bugun) : Promise.resolve({ butce: [], items: [] }),
    queryOpenWorkOrderItems(db, orgId, accessFilter),
    finansYetkisi ? queryOpenAnomalyItems(db, orgId, accessFilter) : Promise.resolve([]),
    db.query(
      `SELECT COUNT(*)::int AS okunmamis FROM bildirim_olaylari WHERE user_id = $1 AND (org_id = $2 OR org_id IS NULL) AND okundu_mu = FALSE AND ${VISIBLE_COND}${financeFilter}`,
      [actor.user_id, orgId]
    ),
  ]);

  const ogeler = [];
  let belgeSayisi = 0, bakimSayisi = 0, parcaSayisi = 0;
  for (const arac of evrakRes.rows) {
    for (const al of evaluateEvrakAlerts(arac, bugun)) {
      belgeSayisi += 1;
      ogeler.push({ id: al.referans_anahtar, kategori: 'belge', seviye: al.seviye, arac_id: arac.arac_id, plaka: arac.plaka, baslik: al.baslik, detay: al.detay, link_url: '/app/takvim', meta: al.meta });
    }
  }
  for (const row of predictiveRows) {
    const pred = computePredictiveSummaryFromRow(row, now);
    if (!pred || (pred.kalanKm > 0 && pred.kalanGun > PREDICTIVE_NOTIFY_DAY_THRESHOLD)) continue;
    bakimSayisi += 1;
    ogeler.push({
      id: `bakim:${row.arac_id}`, kategori: 'bakim', seviye: pred.kalanKm <= 0 || pred.kalanGun <= 3 ? 'kritik' : 'uyari',
      arac_id: row.arac_id, plaka: row.plaka, baslik: `${row.plaka} tahmini bakım ${pred.kalanKm <= 0 ? 'aşıldı' : 'yaklaştı'}`,
      detay: pred.kalanKm <= 0 ? `Hedef sayaç (${pred.hedefKm.toLocaleString('tr-TR')} ${pred.birim}) ${Math.abs(pred.kalanKm).toLocaleString('tr-TR')} ${pred.birim} aşıldı.` : `Tahmini tarih ${pred.tahminiTarihTR} (${pred.kalanGun} gün, kalan ${Math.max(0, pred.kalanKm).toLocaleString('tr-TR')} ${pred.birim}).`,
      link_url: '/app/hareketler', meta: pred,
    });
  }
  for (const p of parcaRes.rows) {
    for (const al of evaluateParcaAlerts(p, bugun)) {
      parcaSayisi += 1;
      ogeler.push({ id: al.referans_anahtar, kategori: 'parca', seviye: al.seviye, arac_id: p.arac_id, plaka: p.plaka, baslik: al.baslik, detay: al.detay, link_url: '/app/parcalar', meta: al.meta });
    }
  }
  ogeler.push(...anomalyItems, ...budgetResult.items, ...workOrderItems);
  ogeler.sort((a, b) => (SEVIYE_SIRASI[a.seviye] ?? 9) - (SEVIYE_SIRASI[b.seviye] ?? 9));
  const okunmamisSayisi = Number(unreadRes.rows[0]?.okunmamis || 0);

  return {
    olusturma_zamani: now.toISOString(), finans_yetkisi: finansYetkisi, okunmamis_bildirim_sayisi: okunmamisSayisi,
    ozet: {
      toplam: ogeler.length, kritik: ogeler.filter((x) => x.seviye === 'kritik').length, uyari: ogeler.filter((x) => x.seviye === 'uyari').length,
      belge_sayisi: belgeSayisi, bakim_sayisi: bakimSayisi, parca_sayisi: parcaSayisi,
      is_emri_sayisi: workOrderItems.length, anomali_sayisi: anomalyItems.length, butce_sayisi: budgetResult.items.length,
      okunmamis_bildirim_sayisi: okunmamisSayisi,
    },
    ogeler, butce: budgetResult.butce,
  };
}

module.exports = { buildActionCenterData };
