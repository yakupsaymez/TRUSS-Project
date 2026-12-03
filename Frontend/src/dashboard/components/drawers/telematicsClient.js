import api from '@/services/api';

export const TELEMATICS_PROVIDER_OPTIONS = Object.freeze([
  ['AUTO', 'OTOMATİK'],
  ['ARVENTO', 'ARVENTO'],
  ['TRIO_MOBIL', 'TRIO MOBİL'],
  ['MOBILIZ', 'MOBİLİZ'],
  ['TRUSS_JSON', 'TRUSS JSON'],
]);

export const TELEMATICS_SAMPLE_BY_PROVIDER = Object.freeze({
  AUTO: 'Plaka;ToplamKm;CalismaSaati;Enlem;Boylam;Adres\n34 TRS 101;142850;;41.015137;28.979530;İstanbul Kuzey Saha',
  ARVENTO: JSON.stringify([
    { CihazNo: 'ARV-9001', Plaka: '34 TRS 101', ToplamKm: 142850, Enlem: 41.015137, Boylam: 28.97953, Adres: 'İkitelli OSB' },
  ], null, 2),
  TRIO_MOBIL: JSON.stringify({
    vehicles: [
      { vehiclePlate: '34 TRS 101', odometerKm: 142850, latitude: 40.8021, longitude: 29.4307, geofence: 'Gebze Lojistik Üssü' },
    ],
  }, null, 2),
  MOBILIZ: JSON.stringify({
    records: [
      { plaka: '06 TRS 302', motorSaati: 1842.5, koordinatLat: 39.9255, koordinatLon: 32.8662, konumAdi: 'Ankara Şantiye' },
    ],
  }, null, 2),
  TRUSS_JSON: JSON.stringify({
    records: [
      { plaka: '34 TRS 101', km: 142850, lat: 41.015137, lng: 28.97953, konum_adi: 'Merkez Garaj' },
    ],
  }, null, 2),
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
