const ENGLISH_JOI_RE = /\b(?:must be|is required|is not allowed|length must|contains an invalid|fails to match|cannot be|must contain|must have|does not match)\b/i;
const QUOTED_IDENT_RE = /"([a-zA-Z0-9_.[\]]+)"/g;

const FIELD_LABELS_TR = Object.freeze({
  email: 'E-posta adresi', eposta: 'E-posta adresi', kurumsal_eposta: 'E-posta adresi',
  sifre: 'Parola', password: 'Parola', mevcut_sifre: 'Parola', yeni_sifre: 'Parola', parola: 'Parola',
  plaka: 'Plaka', arac_id: 'Araç', id: 'Kayıt numarası', user_id: 'Kullanıcı', kullanici_id: 'Kullanıcı',
  ad: 'Ad Soyad', ad_soyad: 'Ad Soyad', isim: 'Ad Soyad',
  telefon: 'Telefon', iletisim: 'Telefon',
  kurum_unvani: 'Kurum ünvanı', firma: 'Kurum ünvanı', unvan: 'Kurum ünvanı', org_unvan: 'Kurum ünvanı',
  kategori: 'Kategori', durum: 'Durum', oncelik: 'Öncelik', rol: 'Rol', role: 'Rol',
  aktif_mi: 'Hesap durumu', yetkiler: 'Yetki ayarları', sofor_user_id: 'Sürücü / Operatör', vergi_no: 'Vergi numarası', fatura_eposta: 'Fatura e-posta adresi',
  sayac_degeri: 'Sayaç değeri', guncel_km: 'Sayaç değeri', km: 'Sayaç değeri', deger: 'Sayaç değeri', kilometre: 'Sayaç değeri', sayac: 'Sayaç değeri',
  litre: 'Miktar', miktar: 'Miktar',
  tutar: 'Tutar', maliyet: 'Tutar', toplam_maliyet: 'Tutar', birim_fiyat: 'Tutar',
  tarih: 'Tarih', islem_tarihi: 'Tarih', okuma_tarihi: 'Tarih', baslangic: 'Tarih', bitis: 'Tarih', planlanan_tarih: 'Tarih',
  aciklama: 'Açıklama', notlar: 'Açıklama', mesaj: 'Açıklama', neden: 'Açıklama', iptal_nedeni: 'Açıklama', arsiv_nedeni: 'Açıklama',
  baslik: 'Başlık', parca_kodu: 'Parça kodu', parca_adi: 'Parça adı', stok_adedi: 'Stok miktarı',
  yon: 'Zimmet yönü', csv_metni: 'CSV içeriği', csv_text: 'CSV içeriği', csvText: 'CSV içeriği', limit: 'Sayfa sınırı', sayfa: 'Sayfa numarası', offset: 'Başlangıç kaydı',
});

function humanizeFieldKey(rawKey, customLabels = {}) {
  const clean = String(rawKey || '').replace(/^"+|"+$/g, '').split('.').pop().replace(/\[\d+\]/g, '').trim();
  if (!clean) return 'İstek verisi';
  if (customLabels[clean]) return customLabels[clean];
  if (FIELD_LABELS_TR[clean]) return FIELD_LABELS_TR[clean];
  const spaced = clean.replace(/_/g, ' ').trim();
  return spaced.charAt(0).toLocaleUpperCase('tr-TR') + spaced.slice(1);
}

function formatJoiDetail(detail, customLabels = {}) {
  const rawMsg = String(detail?.message || '').trim();
  const hasQuotedField = /"[a-zA-Z0-9_.[\]]+"/.test(rawMsg);
  if (rawMsg && !ENGLISH_JOI_RE.test(rawMsg) && !hasQuotedField) {
    return rawMsg;
  }
  const key = detail?.context?.key ?? detail?.path?.[detail.path.length - 1] ?? detail?.context?.label ?? '';
  const label = humanizeFieldKey(key, customLabels);
  const ctx = detail?.context || {};

  switch (detail?.type) {
    case 'any.required': return `${label} alanı zorunludur.`;
    case 'string.empty': return `${label} alanı boş bırakılamaz.`;
    case 'string.base': return `${label} alanı metin biçiminde olmalıdır.`;
    case 'string.email': return `${label} geçerli bir e-posta biçiminde olmalıdır.`;
    case 'string.min': return `${label} en az ${ctx.limit} karakter olmalıdır.`;
    case 'string.max': return `${label} en fazla ${ctx.limit} karakter olabilir.`;
    case 'string.length': return `${label} tam ${ctx.limit} karakter olmalıdır.`;
    case 'string.pattern.base': return `${label} geçerli biçimde değildir.`;
    case 'number.base': return `${label} sayısal bir değer olmalıdır.`;
    case 'number.min': return `${label} en az ${ctx.limit} olmalıdır.`;
    case 'number.max': return `${label} en fazla ${ctx.limit} olabilir.`;
    case 'number.positive': return `${label} sıfırdan büyük bir değer olmalıdır.`;
    case 'number.integer': return `${label} tam sayı olmalıdır.`;
    case 'any.only': return `${label} için geçersiz bir seçim gönderildi.`;
    case 'date.base': case 'date.iso': case 'date.format': return `${label} geçerli bir tarih biçiminde olmalıdır.`;
    case 'boolean.base': return `${label} mantıksal (evet/hayır) bir değer olmalıdır.`;
    case 'object.unknown': return `${label} alanı bu işlemde kullanılamaz.`;
    case 'object.min': case 'object.missing': return 'İşlem için en az bir geçerli alan gönderilmelidir.';
    case 'array.base': return `${label} liste biçiminde olmalıdır.`;
    case 'array.min': return `${label} listesinde en az ${ctx.limit} kayıt bulunmalıdır.`;
    case 'array.max': return `${label} listesinde en fazla ${ctx.limit} kayıt bulunabilir.`;
    case 'alternatives.match': case 'alternatives.types': return `${label} beklenen veri biçimiyle eşleşmiyor.`;
    default:
      if (rawMsg && !ENGLISH_JOI_RE.test(rawMsg)) return rawMsg.replace(QUOTED_IDENT_RE, (_, k) => humanizeFieldKey(k, customLabels));
      return `${label} alanı geçersizdir.`;
  }
}

function formatJoiError(error, customLabels = {}) {
  if (!error) return 'Geçersiz istek verisi gönderildi.';
  if (Array.isArray(error.details) && error.details.length > 0) return formatJoiDetail(error.details[0], customLabels);
  const fallback = String(error.message || '').trim();
  if (!fallback || ENGLISH_JOI_RE.test(fallback)) return 'Geçersiz istek verisi gönderildi.';
  return fallback.replace(QUOTED_IDENT_RE, (_, k) => humanizeFieldKey(k, customLabels));
}

module.exports = { formatJoiError, FIELD_LABELS_TR };
