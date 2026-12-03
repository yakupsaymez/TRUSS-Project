const AppError = require('../utils/AppError');

function canActorManageAllVehicleLocations(actor) {
  if (!actor?.org_id || !actor?.user_id) return false;
  if (actor.role === 'SYSTEM_ADMIN') return true;
  if (actor.role === 'FLEET_MANAGER') {
    const y = actor.yetkiler && typeof actor.yetkiler === 'object' && !Array.isArray(actor.yetkiler) ? actor.yetkiler : {};
    return !(y.envanter === false && y.zimmet === false);
  }
  return false;
}

function canActorClearVehicleLocation(actor) {
  return actor?.role !== 'DRIVER' && canActorManageAllVehicleLocations(actor);
}

function parseFiniteCoord(raw) {
  if (raw === null || raw === undefined || typeof raw === 'boolean' || typeof raw === 'object') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || !/^-?\d+(?:[.,]\d+)?$/.test(trimmed)) return null;
    const n = Number(trimmed.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseLocationPayload(input = {}) {
  const rawLat = input.enlem !== undefined ? input.enlem : input.son_enlem;
  const rawLng = input.boylam !== undefined ? input.boylam : input.son_boylam;
  if (input.temizle === true || (rawLat === null && rawLng === null)) {
    return { clear: true, enlem: null, boylam: null, konumAdi: null };
  }

  const lat = parseFiniteCoord(rawLat);
  const lng = parseFiniteCoord(rawLng);
  if (lat === null || lng === null) {
    throw new AppError(422, 'INVALID_COORDINATES', 'Enlem ve boylam birlikte geçerli sonlu sayı olarak gönderilmelidir.');
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new AppError(422, 'INVALID_COORDINATES', 'Koordinatlar geçerli coğrafi aralık [-90..90, -180..180] dışındadır.');
  }
  const enlem = Math.round(lat * 1e6) / 1e6;
  const boylam = Math.round(lng * 1e6) / 1e6;
  if ((Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) || (Math.abs(enlem) < 0.0001 && Math.abs(boylam) < 0.0001)) {
    throw new AppError(422, 'NULL_ISLAND_FORBIDDEN', '(0, 0) başlangıç koordinatı geçerli bir saha konumu olarak kaydedilemez.');
  }

  const rawLabel = input.konum_adi !== undefined ? input.konum_adi : input.son_konum_adi;
  let konumAdi = null;
  if (rawLabel !== undefined && rawLabel !== null) {
    if (typeof rawLabel !== 'string') throw new AppError(400, 'INVALID_LOCATION_LABEL', 'Konum etiketi metin olmalıdır.');
    const clean = rawLabel.trim();
    if (clean.length > 160) throw new AppError(422, 'LOCATION_LABEL_TOO_LONG', 'Konum adı en fazla 160 karakter olabilir.');
    konumAdi = clean || null;
  }
  return { clear: false, enlem, boylam, konumAdi };
}

async function updateVehicleLocationTx(client, actor, input = {}) {
  const aracId = Number(input.arac_id ?? input.aracId ?? input.id);
  if (!Number.isInteger(aracId) || aracId <= 0) throw new AppError(400, 'INVALID_VEHICLE_ID', 'Geçersiz araç kimliği.');
  if (!actor?.org_id || !actor?.user_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi doğrulanamadı.');
  if (!['SYSTEM_ADMIN', 'FLEET_MANAGER', 'DRIVER'].includes(actor.role)) {
    throw new AppError(403, 'FORBIDDEN_INSUFFICIENT_ROLE', 'Bu işlem için yetkiniz bulunmamaktadır.');
  }
  if (actor.role === 'FLEET_MANAGER' && !canActorManageAllVehicleLocations(actor)) {
    throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Araç konumu güncelleme yetkiniz bulunmamaktadır.');
  }

  const vehRes = await client.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.arsivlendi_mi, a.son_enlem, a.son_boylam, a.son_konum_adi, a.son_konum_zamani
     FROM araclar a WHERE a.arac_id = $1 AND a.org_id = $2 FOR UPDATE OF a`,
    [aracId, actor.org_id]
  );
  if (vehRes.rowCount === 0) throw new AppError(404, 'VEHICLE_NOT_FOUND', 'Araç bulunamadı.');
  const mevcut = vehRes.rows[0];

  if (actor.role === 'DRIVER') {
    const asgRes = await client.query(
      'SELECT atama_id FROM arac_sofor_atamalari WHERE arac_id = $1 AND sofor_user_id = $2 AND aktif = TRUE LIMIT 1',
      [aracId, actor.user_id]
    );
    if (asgRes.rowCount === 0) {
      throw new AppError(403, 'FORBIDDEN_VEHICLE_ACCESS', 'Yalnız aktif zimmetinizdeki aracın konumunu güncelleyebilirsiniz.');
    }
  }
  if (mevcut.arsivlendi_mi) throw new AppError(409, 'VEHICLE_ARCHIVED', 'Arşivlenmiş aracın konumu güncellenemez.');

  const parsed = parseLocationPayload(input);
  if (parsed.clear && !canActorClearVehicleLocation(actor)) {
    throw new AppError(403, 'FORBIDDEN_CLEAR_LOCATION', 'Sürücü rolü araç konumunu sıfırlayamaz.');
  }

  const updRes = parsed.clear
    ? await client.query(
        `UPDATE araclar SET son_enlem = NULL, son_boylam = NULL, son_konum_adi = NULL, son_konum_zamani = NULL
         WHERE arac_id = $1 AND org_id = $2 AND arsivlendi_mi = FALSE
         RETURNING arac_id, org_id, plaka, son_enlem, son_boylam, son_konum_adi, son_konum_zamani`,
        [aracId, actor.org_id]
      )
    : await client.query(
        `UPDATE araclar SET son_enlem = $1, son_boylam = $2, son_konum_adi = $3, son_konum_zamani = NOW()
         WHERE arac_id = $4 AND org_id = $5 AND arsivlendi_mi = FALSE
         RETURNING arac_id, org_id, plaka, son_enlem, son_boylam, son_konum_adi, son_konum_zamani`,
        [parsed.enlem, parsed.boylam, parsed.konumAdi, aracId, actor.org_id]
      );
  if (updRes.rowCount === 0) throw new AppError(409, 'VEHICLE_ARCHIVED', 'Arşivlenmiş aracın konumu güncellenemez.');
  const updated = updRes.rows[0];

  const ozet = parsed.clear
    ? `${updated.plaka} plakalı aracın saha konumu sıfırlandı.`
    : `${updated.plaka} plakalı aracın konumu (${parsed.enlem}, ${parsed.boylam}) güncellendi.`;
  const detay = {
    plaka: updated.plaka,
    temizlendi: parsed.clear,
    onceki_enlem: mevcut.son_enlem != null ? Number(mevcut.son_enlem) : null,
    onceki_boylam: mevcut.son_boylam != null ? Number(mevcut.son_boylam) : null,
    yeni_enlem: updated.son_enlem != null ? Number(updated.son_enlem) : null,
    yeni_boylam: updated.son_boylam != null ? Number(updated.son_boylam) : null,
    son_konum_adi: updated.son_konum_adi || null,
  };
  await client.query(
    `INSERT INTO denetim_kayitlari (org_id, user_id, kullanici_eposta, kullanici_rol, eylem, varlik_tipi, varlik_id, ozet, detay_json, ip_adresi)
     VALUES ($1, $2, $3, $4, 'ARAC_KONUM_GUNCELLENDI', 'arac', $5, $6, $7::jsonb, $8)`,
    [
      mevcut.org_id, actor.user_id,
      actor.email ? String(actor.email).trim().slice(0, 160) : null,
      actor.role ? String(actor.role).trim().slice(0, 40) : null,
      aracId, ozet, JSON.stringify(detay),
      input.ipAdresi ? String(input.ipAdresi).trim().slice(0, 64) : null,
    ]
  );

  return { message: parsed.clear ? 'Araç konumu temizlendi.' : 'Araç konumu güncellendi.', temizlendi: parsed.clear, arac: updated };
}

module.exports = { canActorManageAllVehicleLocations, canActorClearVehicleLocation, parseLocationPayload, updateVehicleLocationTx };
