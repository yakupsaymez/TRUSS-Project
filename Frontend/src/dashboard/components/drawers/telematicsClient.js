import api from '@/services/api';

export const TELEMATICS_PROVIDER_OPTIONS = Object.freeze([
  ['AUTO', 'OTOMATİK'],
  ['ARVENTO', 'ARVENTO'],
  ['TRIO_MOBIL', 'TRIO MOBİL'],
  ['MOBILIZ', 'MOBİLİZ'],
  ['TRUSS_JSON', 'TRUSS JSON'],
]);

export const TELEMATICS_SAMPLE_BY_PROVIDER = Object.freeze({
  AUTO: 'Plaka;ToplamKm;CalismaSaati;Enlem;Boylam;TarihSaat;Adres',
  ARVENTO: 'CihazNo;Plaka;ToplamKm;CalismaSaati;Enlem;Boylam;TarihSaat;Adres',
  TRIO_MOBIL: '{ "vehicles": [{ "vehiclePlate": "", "odometerKm": null, "latitude": null, "longitude": null, "geofence": "" }] }',
  MOBILIZ: '{ "records": [{ "plaka": "", "motorSaati": null, "koordinatLat": null, "koordinatLon": null, "konumAdi": "" }] }',
  TRUSS_JSON: '{ "records": [{ "plaka": "", "km": null, "lat": null, "lng": null, "konum_adi": "" }] }',
});

export async function fetchTelematicsWebhookConfig(signal) {
  const { data } = await api.get('/telematik/config', { signal, silent403: true });
  return data;
}

export async function submitTelematicsIngest({ provider = 'AUTO', rawText = '' } = {}) {
  const trimmed = String(rawText ?? '').trim();
  if (!trimmed) {
    return { ok: false, status: 400, code: 'EMPTY_TELEMATICS_PAYLOAD', message: 'Lütfen JSON veya CSV telematik verisi girin.' };
  }

  let body;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      body = Array.isArray(parsed)
        ? { provider, records: parsed }
        : { ...parsed, provider: provider === 'AUTO' && parsed.provider ? parsed.provider : provider };
    } catch {
      return { ok: false, status: 400, code: 'INVALID_TELEMATICS_JSON', message: 'Geçersiz JSON sözdizimi. Köşeli parantez veya virgülleri kontrol edin.' };
    }
  } else {
    body = { provider, csvText: trimmed };
  }

  try {
    const { data, status } = await api.post('/telematik/ingest', body, { silent403: true });
    return {
      ok: true,
      status: status || 200,
      code: 'TELEMATICS_INGEST_OK',
      message: `${data.detectedProvider} paketi işlendi: ${data.updatedCount} sayaç, ${data.coordsOnlyCount} konum güncellendi (${data.skippedCount} atlandı).`,
      data,
    };
  } catch (err) {
    const status = err?.response?.status || 503;
    const code = err?.response?.data?.code || 'TELEMATICS_INGEST_FAILED';
    const message = err?.response?.data?.message || err?.response?.data?.error || 'Telematik paketi işlenemedi.';
    return { ok: false, status, code, message, data: null };
  }
}
