const AppError = require('../utils/AppError');
const { tarihStr } = require('../utils/dateUtils');
const { normalizePlakaTR } = require('./parcaSablonService');

const MAX_UBL_LINES = 500;
const UNSAFE_XML_ENTITY_RE = /<!\s*(?:DOCTYPE|ENTITY)\b/i;
const HEADER_SPLIT_RE = /<(?:[A-Za-z0-9_-]+:)?(?:OrderReference|BillingReference|DespatchDocumentReference|ReceiptDocumentReference|OriginatorDocumentReference|ContractDocumentReference|AdditionalDocumentReference|ProjectReference|AccountingSupplierParty|AccountingCustomerParty|PayeeParty|BuyerCustomerParty|SellerSupplierParty|TaxRepresentativeParty|Delivery|DeliveryTerms|PaymentMeans|PaymentTerms|AllowanceCharge|TaxExchangeRate|PricingExchangeRate|PaymentExchangeRate|PaymentAlternativeExchangeRate|TaxTotal|WithholdingTaxTotal|LegalMonetaryTotal|InvoiceLine)\b/;
const FUEL_KEYWORD_RE = /(?:MOTORIN|BENZIN|KURSUNSUZ|OTOGAZ|ADBLUE|AKARYAKIT|UTTS)/;
const TR_PLATE_RE = /(?<![A-Za-z0-9ÇĞİÖŞÜçğıöşü]|[0-9A-Za-z]-)(0[1-9]|[1-7]\d|8[01])[\s-]?([A-Z]{1,3})[\s-]?(\d{2,5})(?![A-Za-z0-9ÇĞİÖŞÜçğıöşü]|-[0-9A-Za-z])/g;

function stripHeavyUblBlocs(xml) {
  return String(xml ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(?:[A-Za-z0-9_-]+:)?UBLExtensions\b[\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?UBLExtensions>/g, '')
    .replace(/<(?:[A-Za-z0-9_-]+:)?Signature\b[\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?Signature>/g, '')
    .replace(/<(?:[A-Za-z0-9_-]+:)?EmbeddedDocumentBinaryObject\b[^>]*?(?:\/>|>[\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?EmbeddedDocumentBinaryObject>)/g, '');
}

function decodeXmlEntities(raw) {
  if (raw == null) return '';
  const safeChar = (cp) => (cp >= 32 || cp === 9 || cp === 10 || cp === 13 ? String.fromCodePoint(cp) : '');
  return String(raw)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]{1,6});/g, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d{1,7});/g, (_, d) => safeChar(parseInt(d, 10)))
    .replace(/&amp;/gi, '&');
}

function parseAmountToKurus(raw) {
  if (raw === null || raw === undefined) return 0;
  let s = typeof raw === 'number' ? (Number.isFinite(raw) ? raw.toFixed(4) : '') : String(raw).trim();
  if (!s) return 0;
  let sign = 1;
  if (s.startsWith('-')) { sign = -1; s = s.slice(1).trim(); }
  else if (s.startsWith('+')) s = s.slice(1).trim();
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let intPart = s;
  let fracPart = '';
  if (lastDot >= 0 && lastComma >= 0) {
    const clean = lastComma > lastDot ? s.replace(/\./g, '') : s.replace(/,/g, '');
    const sep = lastComma > lastDot ? ',' : '.';
    const idx = clean.lastIndexOf(sep);
    intPart = clean.slice(0, idx);
    fracPart = clean.slice(idx + 1);
  } else if (lastComma >= 0 || lastDot >= 0) {
    const sep = lastComma >= 0 ? ',' : '.';
    const parts = s.split(sep);
    if (parts.length === 2) [intPart, fracPart] = parts;
    else intPart = parts.join('');
  }
  intPart = intPart.replace(/\s+/g, '') || '0';
  fracPart = fracPart.replace(/\s+/g, '');
  if (!/^\d+$/.test(intPart) || !/^\d*$/.test(fracPart)) return 0;
  let kurus = BigInt(intPart) * 100n + BigInt(fracPart.padEnd(2, '0').slice(0, 2));
  if (fracPart.length > 2 && Number(fracPart[2]) >= 5) kurus += 1n;
  return sign * Number(kurus);
}

const optKurus = (raw) => (raw === null || raw === undefined || String(raw).trim() === '' ? null : parseAmountToKurus(raw));
const kurusToTl = (kurus) => +(Number(kurus || 0) / 100).toFixed(2);
const foldAsciiUpper = (t) => String(t || '').toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ş/g, 'S').replace(/Ö/g, 'O').replace(/Ç/g, 'C');

function parseAttrs(attrStr) {
  const attrs = {};
  if (!attrStr) return attrs;
  for (const m of attrStr.matchAll(/([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

const extractBlock = (xml, name) => (xml ? (xml.match(new RegExp(`<(?:[A-Za-z0-9_-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${name}>`))?.[1] ?? null) : null);
const extractAllBlocks = (xml, name) => (!xml ? [] : Array.from(xml.matchAll(new RegExp(`<(?:[A-Za-z0-9_-]+:)?${name}(\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${name}>`, 'g')), (m) => ({ attrs: parseAttrs(m[1]), inner: m[2] })));

function extractTagWithAttrs(xml, name) {
  if (!xml) return { text: null, attrs: {} };
  const m = xml.match(new RegExp(`<(?:[A-Za-z0-9_-]+:)?${name}(\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${name}>`));
  if (!m) return { text: null, attrs: {} };
  const text = decodeXmlEntities(m[2]).trim();
  return { text: text === '' ? null : text, attrs: parseAttrs(m[1]) };
}

const extractTagText = (xml, name) => extractTagWithAttrs(xml, name).text;
const extractAllTagTexts = (xml, name) => extractAllBlocks(xml, name).map((b) => decodeXmlEntities(b.inner).trim()).filter(Boolean);

function extractPlatesFromText(text) {
  if (!text) return [];
  const seen = new Set();
  for (const m of String(text).toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').matchAll(TR_PLATE_RE)) {
    seen.add(normalizePlakaTR(`${m[1]} ${m[2]} ${m[3]}`));
  }
  return Array.from(seen);
}

function parsePartyBlock(partyWrapXml) {
  if (!partyWrapXml) return { vknTckn: null, unvan: null };
  const partyXml = extractBlock(partyWrapXml, 'Party') || partyWrapXml;
  let vknTckn = null;
  for (const pid of extractAllBlocks(partyXml, 'PartyIdentification')) {
    for (const idTag of extractAllBlocks(pid.inner, 'ID')) {
      const scheme = String(idTag.attrs.schemeID || '').trim().toUpperCase();
      const val = decodeXmlEntities(idTag.inner).replace(/\s+/g, '');
      if ((scheme === 'VKN' || scheme === 'TCKN') && val) { vknTckn = val; break; }
      if (!vknTckn && /^\d{10,11}$/.test(val)) vknTckn = val;
    }
    if (vknTckn) break;
  }
  const personXml = extractBlock(partyXml, 'Person');
  const unvan = extractTagText(extractBlock(partyXml, 'PartyName'), 'Name')
    || [extractTagText(personXml, 'FirstName'), extractTagText(personXml, 'FamilyName')].filter(Boolean).join(' ')
    || null;
  return { vknTckn, unvan };
}

function parseUblTrInvoiceXml(xmlText) {
  const raw = typeof xmlText === 'string' ? xmlText : '';
  if (UNSAFE_XML_ENTITY_RE.test(raw)) {
    throw new AppError(422, 'UBL_XML_UNSAFE_ENTITY', 'Güvenli olmayan XML varlık tanımı (DOCTYPE/XXE) reddedildi.');
  }
  const cleanXml = stripHeavyUblBlocs(raw);
  const rootMatch = cleanXml.match(/<(?:([A-Za-z0-9_-]+):)?Invoice(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\1:)?Invoice>)/);
  if (!rootMatch) {
    throw new AppError(422, 'UBL_XML_INVALID_ROOT', 'Geçerli bir GİB UBL-TR Invoice XML belgesi bulunamadı.');
  }
  const invoiceBody = rootMatch[2] || '';
  const splitMatch = invoiceBody.match(HEADER_SPLIT_RE);
  const headerXml = splitMatch ? invoiceBody.slice(0, splitMatch.index) : invoiceBody;

  const faturaNo = extractTagText(headerXml, 'ID') || '';
  const ettn = (extractTagText(headerXml, 'UUID') || '').toLowerCase() || null;
  const rawDate = extractTagText(headerXml, 'IssueDate');
  const faturaTarihi = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? tarihStr(rawDate) : null;
  if (!faturaTarihi) {
    throw new AppError(422, 'UBL_INVALID_ISSUE_DATE', 'Fatura tarihi (IssueDate) geçerli YYYY-MM-DD biçiminde olmalıdır.');
  }
  const faturaTipi = (extractTagText(headerXml, 'InvoiceTypeCode') || 'SATIS').toUpperCase();
  const profilId = extractTagText(headerXml, 'ProfileID') || null;
  const notlar = extractAllTagTexts(headerXml, 'Note');

  const lineBlocks = extractAllBlocks(invoiceBody, 'InvoiceLine');
  if (lineBlocks.length > MAX_UBL_LINES) {
    throw new AppError(422, 'UBL_LINE_LIMIT_EXCEEDED', 'Fatura kalem sınırı (500 satır) aşıldı.');
  }

  const bodyWithoutLines = invoiceBody.replace(/<(?:[A-Za-z0-9_-]+:)?InvoiceLine\b[\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?InvoiceLine>/g, '');
  const monetaryXml = extractBlock(bodyWithoutLines, 'LegalMonetaryTotal') || '';
  const topTaxXml = extractBlock(bodyWithoutLines, 'TaxTotal') || '';
  const payableTag = extractTagWithAttrs(monetaryXml, 'PayableAmount');
  const paraBirimi = (extractTagText(headerXml, 'DocumentCurrencyCode') || payableTag.attrs.currencyID || 'TRY').toUpperCase();

  const kdvHaricKurus = optKurus(extractTagText(monetaryXml, 'TaxExclusiveAmount')) ?? optKurus(extractTagText(monetaryXml, 'LineExtensionAmount')) ?? 0;
  const rawTopTax = optKurus(extractTagText(topTaxXml, 'TaxAmount'));
  const rawIncl = optKurus(extractTagText(monetaryXml, 'TaxInclusiveAmount'));
  const rawPayable = optKurus(payableTag.text);
  const kdvDahilKurus = rawIncl ?? rawPayable ?? (kdvHaricKurus + (rawTopTax ?? 0));
  const odenecekKurus = rawPayable ?? rawIncl ?? kdvDahilKurus;
  const kdvKurus = rawTopTax ?? Math.max(0, kdvDahilKurus - kdvHaricKurus);

  const kalemler = lineBlocks.map((b, idx) => {
    const lineXml = b.inner;
    const itemXml = extractBlock(lineXml, 'Item') || '';
    const itemName = extractTagText(itemXml, 'Name');
    const itemDesc = extractTagText(itemXml, 'Description');
    const lineNotes = extractAllTagTexts(lineXml.replace(/<(?:[A-Za-z0-9_-]+:)?Item\b[\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?Item>/g, ''), 'Note');
    const ad = [itemName, itemDesc].filter(Boolean).join(' - ') || lineNotes[0] || `Kalem #${idx + 1}`;
    const fullText = [itemName, itemDesc, ...lineNotes].filter(Boolean).join(' ');
    const qtyTag = extractTagWithAttrs(lineXml, 'InvoicedQuantity');
    const rawQty = qtyTag.text !== null ? Number(qtyTag.text.replace(',', '.')) : 1;
    const miktar = Number.isFinite(rawQty) ? rawQty : 1;
    const birimKodu = String(qtyTag.attrs.unitCode || 'C62').trim().toUpperCase();
    const satirNetKurus = parseAmountToKurus(extractTagText(lineXml, 'LineExtensionAmount'));
    const rawPrice = extractTagText(extractBlock(lineXml, 'Price'), 'PriceAmount');
    const birimFiyatKurus = rawPrice !== null ? parseAmountToKurus(rawPrice) : (miktar > 0 ? Math.round(satirNetKurus / miktar) : satirNetKurus);
    const lineTaxXml = extractBlock(lineXml, 'TaxTotal') || '';
    const rawPct = extractTagText(lineTaxXml, 'Percent');
    const satirKdvOrani = rawPct !== null && Number.isFinite(Number(rawPct.replace(',', '.'))) ? Number(rawPct.replace(',', '.')) : null;
    const satirKdvKurus = optKurus(extractTagText(lineTaxXml, 'TaxAmount')) ?? (satirKdvOrani !== null ? Math.round((satirNetKurus * satirKdvOrani) / 100) : 0);
    return {
      satirNo: extractTagText(lineXml, 'ID') || String(idx + 1),
      ad, miktar, birimKodu, birimFiyatKurus, satirNetKurus, satirKdvOrani, satirKdvKurus,
      plaka: extractPlatesFromText(fullText)[0] || null,
      yakitKalemiMi: birimKodu === 'LTR' || FUEL_KEYWORD_RE.test(foldAsciiUpper(fullText)),
    };
  });

  const plakalar = Array.from(new Set([...extractPlatesFromText(notlar.join(' ')), ...kalemler.map((k) => k.plaka).filter(Boolean)]));
  return {
    faturaNo, ettn, faturaTarihi, faturaTipi, profilId, paraBirimi, notlar,
    satici: parsePartyBlock(extractBlock(invoiceBody, 'AccountingSupplierParty')),
    alici: parsePartyBlock(extractBlock(invoiceBody, 'AccountingCustomerParty')),
    kdvHaricKurus, kdvKurus, kdvDahilKurus, odenecekKurus, plakalar, kalemler,
  };
}

module.exports = { stripHeavyUblBlocs, decodeXmlEntities, parseAmountToKurus, kurusToTl, extractPlatesFromText, parseUblTrInvoiceXml };
