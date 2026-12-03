import { todayIso } from '../../data/format.js';
import { FUEL_CSV_HEADERS, BAKIM_CSV_HEADERS } from '../../data/csv.js';

export const CUSTODY_CSV_TEMPLATE_HEADER = 'Plaka;İhlal Tarihi;Saat;Tutanak No';

export const FLEET_ONBOARDING_CSV_HEADER = 'plaka;kategori;marka;model;yil;sayac_tipi;baslangic_sayac;muayene_tarihi;sigorta_tarihi;kasko_tarihi;saha_adi;enlem;boylam;depo_kapasitesi_l;hedef_tuketim;mulkiyet_tipi;sasi_no;notlar';

export function buildFleetOnboardingTemplateCsv() {
  return `${FLEET_ONBOARDING_CSV_HEADER}\r\n`;
}

const FUEL_PROFILE_HEADERS = Object.freeze({
  UTTS_GIB: 'TTB No;UTTS Fiş No;Araç Plaka;İşlem Tarihi;Litre;Birim Fiyat;KDV Dahil Tutar;Kilometre;İstasyon Adı',
  OPET_OTOBIL: 'Plaka;İşlem Tarihi;Litre;KDV Dahil Tutar;Kilometre;Opet İstasyon;Opet Fiş No',
  PO_AUTOMATIC: 'Plaka;İşlem Tarihi;Litre;KDV Dahil Tutar;Kilometre;PO İstasyon;PO Fiş No',
  SHELL_TTS: 'Plaka;İşlem Tarihi;Litre;KDV Dahil Tutar;Kilometre;Shell İstasyon;Shell Fiş No',
});

const TELEMATICS_TEMPLATES = Object.freeze({
  AUTO: 'Plaka;ToplamKm;CalismaSaati;Enlem;Boylam;TarihSaat;Adres\n',
  ARVENTO: 'CihazNo;Plaka;ToplamKm;CalismaSaati;Enlem;Boylam;TarihSaat;Adres\n',
  TRIO_MOBIL: '{\n  "vehicles": [\n    { "vehiclePlate": "", "odometerKm": null, "latitude": null, "longitude": null, "geofence": "" }\n  ]\n}\n',
  MOBILIZ: '{\n  "records": [\n    { "plaka": "", "motorSaati": null, "koordinatLat": null, "koordinatLon": null, "konumAdi": "" }\n  ]\n}\n',
  TRUSS_JSON: '{\n  "records": [\n    { "plaka": "", "km": null, "lat": null, "lng": null, "konum_adi": "" }\n  ]\n}\n',
});

export function buildLedgerTemplateCsv(mode = 'YAKIT', profile = 'AUTO') {
  if (mode === 'BAKIM') return `${BAKIM_CSV_HEADERS.join(';')}\n`;
  const custom = FUEL_PROFILE_HEADERS[String(profile || 'AUTO').toUpperCase()];
  return `${custom || FUEL_CSV_HEADERS.join(';')}\n`;
}

export function buildCustodyTemplateCsv() {
  return `${CUSTODY_CSV_TEMPLATE_HEADER}\n`;
}

export function buildTelematicsSchemaTemplate(provider = 'AUTO') {
  const key = String(provider || 'AUTO').toUpperCase();
  return TELEMATICS_TEMPLATES[key] || TELEMATICS_TEMPLATES.AUTO;
}

export function downloadTemplateFile(prefix, content, ext = 'csv') {
  const cleanExt = ext === 'json' ? 'json' : 'csv';
  const filename = `${prefix}-sablon-${todayIso()}.${cleanExt}`;
  const body = cleanExt === 'csv' && !String(content).startsWith('\uFEFF') ? `\uFEFF${content}` : String(content);
  const mime = cleanExt === 'json' ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8';
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof Blob !== 'undefined') {
    const url = URL.createObjectURL(new Blob([body], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { filename, content: String(content) };
}
