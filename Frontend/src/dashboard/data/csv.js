import { parseNum } from './format.js';
import { normalizeTrHeader, normalizeTrPlate } from '../lib/parseMeter.js';

/**
 * OWASP "CSV Injection" korumalı içe/dışa aktarım.
 * = + - @ TAB CR ile başlayan hücreler, tablo yazılımında formül olarak yürütülmesin diye
 * başına tek tırnak (') eklenerek nötrlenir; tüm hücreler tırnaklanır ve iç tırnaklar ikilenir.
 */
const DANGER = /^(?:[\t\r]|[\s]*[=+\-@])/;
const TR_ASCII = { ı: 'i', ç: 'c', ğ: 'g', ö: 'o', ş: 's', ü: 'u' };

export const isFormula = (v) => DANGER.test(String(v ?? ''));
export const neutralize = (v) => {
  const s = v == null ? '' : String(v);
  return DANGER.test(s) ? `'${s.trim()}` : s;
};
export const csvCell = (v) => `"${neutralize(v).replace(/"/g, '""')}"`;

export function normalizeCsvHeaderKey(rawHeader) {
  return normalizeTrHeader(rawHeader)
    .replace(/[ıçğöşü]/g, (c) => TR_ASCII[c] || c)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function toCSV(headers, rows, sep = ';') {
  return '\uFEFF' + [headers.map(csvCell).join(sep), ...rows.map((r) => r.map(csvCell).join(sep))].join('\r\n');
}

export function downloadCSV(name, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** RFC-4180 uyumlu ayrıştırıcı; ; TAB veya , ayracını ilk satırdan algılar. */
export function parseCSV(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0] || '';
  const semi = (first.match(/;/g) || []).length;
  const tab = (first.match(/\t/g) || []).length;
  const comma = (first.match(/,/g) || []).length;
  const sep = semi >= tab && semi >= comma ? ';' : tab >= comma ? '\t' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return { sep, rows };
}

export const LEDGER_HEADERS = ['tarih', 'arac_kodu', 'tur', 'aciklama', 'miktar', 'sayac', 'tutar', 'belge_no'];
export const FUEL_CSV_HEADERS = ['PLAKA', 'TARİH', 'LİTRE', 'TUTAR', 'KM', 'İSTASYON', 'FATURA NO'];
export const BAKIM_CSV_HEADERS = ['PLAKA', 'TARİH', 'BAKIM TÜRÜ', 'MALİYET', 'SAYAÇ', 'SERVİS ADI', 'FATURA NO', 'AÇIKLAMA'];

function toISO(s) {
  const t = String(s ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{2})[./](\d{2})[./](\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

export function validateLedger(text, assets, today) {
  const { rows } = parseCSV(text);
  if (!rows.length) return { report: [], accepted: [] };
  const head = rows[0].map(normalizeCsvHeaderKey);
  const missing = LEDGER_HEADERS.filter((h) => !head.includes(h));
  if (missing.length) return { report: [{ line: 1, status: 'RED', code: '422 BASLIK_EKSIK', msg: `Eksik sütun: ${missing.join(', ')}` }], accepted: [] };
  const col = Object.fromEntries(LEDGER_HEADERS.map((h) => [h, head.indexOf(h)]));
  const byKod = new Map(assets.map((a) => [normalizeTrPlate(a.kod), a]));
  const report = [];
  const accepted = [];
  rows.slice(1).forEach((r, k) => {
    const line = k + 2;
    const get = (h) => (r[col[h]] ?? '').trim();
    const flags = [];
    const textOf = (h) => {
      const v = get(h);
      if (isFormula(v)) flags.push(h);
      return neutralize(v);
    };
    const tarih = toISO(get('tarih'));
    const rawKod = get('arac_kodu');
    const tur = normalizeCsvHeaderKey(get('tur')).toUpperCase();
    const numRaw = { miktar: get('miktar'), sayac: get('sayac'), tutar: get('tutar') };
    const formulaNum = Object.entries(numRaw).find(([, v]) => isFormula(v));
    const aciklama = textOf('aciklama');
    const belge_no = textOf('belge_no');
    const a = byKod.get(normalizeTrPlate(rawKod));
    let err = null;
    if (formulaNum) err = ['422 FORMUL_SAYISAL_ALAN', `"${formulaNum[0]}" alanında formül yükü`];
    else if (isFormula(rawKod)) err = ['422 FORMUL_ANAHTAR_ALAN', 'arac_kodu formül ile başlıyor'];
    else if (!tarih) err = ['422 TARIH_GECERSIZ', `"${get('tarih')}" → YYYY-AA-GG veya GG.AA.YYYY`];
    else if (tarih > today) err = ['422 GELECEK_TARIH', `${tarih} bugünden (${today}) ileri`];
    else if (!a) err = ['422 PLAKA_BULUNAMADI', `"${rawKod}" filo siciline kayıtlı değil`];
    else if (a.durum === 'ARSIV') err = ['409 VEHICLE_ARCHIVED', `${a.kod} arşivde · hareket yazılamaz`];
    else if (tur !== 'YAKIT' && tur !== 'BAKIM') err = ['422 TUR_UYUSMAZLIGI', `"${get('tur')}" → YAKIT | BAKIM`];
    else if (['miktar', 'sayac', 'tutar'].some((h) => !Number.isFinite(parseNum(numRaw[h])))) err = ['422 GECERSIZ_SAYI', 'miktar / sayac / tutar sayısal olmalı'];
    if (err) {
      report.push({ line, status: 'RED', code: err[0], msg: err[1] });
      return;
    }
    const rec = { id: `CSV-${Date.now().toString(36).toUpperCase()}-${line}`, tarih, arac_id: a.id, kod: a.kod, tur, aciklama, miktar: parseNum(numRaw.miktar), birim: tur === 'YAKIT' ? 'L' : 'iş', sayac: parseNum(numRaw.sayac), tutar: parseNum(numRaw.tutar), belge_no, kaynak: 'csv' };
    accepted.push(rec);
    report.push(flags.length ? { line, status: 'NOTR', code: '200 FORMUL_NOTRLENDI', msg: `${flags.join(', ')} nötrlendi` } : { line, status: 'OK', code: '200 KABUL', msg: `${a.kod} · ${tur} · ${rec.miktar}` });
  });
  return { report, accepted };
}
