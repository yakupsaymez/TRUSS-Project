/**
 * Rol & yetki modeli — ana TRUSS backend'indeki kanonik sözleşmenin istemci yansıması.
 * Yalnız üç rol vardır: SYSTEM_ADMIN · FLEET_MANAGER · DRIVER (ADMIN / ORG_ADMIN YOKTUR).
 * Finans, rolden bağımsız `hasFinanceAccess` bayrağıdır: false iken API maliyet alanlarını null döndürür,
 * arayüz bunları deterministik maskeye (₺ ••••·•• // FİNANS KİLİTLİ) çevirir.
 */
export const ROLES = [
  { rol: 'SYSTEM_ADMIN', etiket: 'SYSTEM_ADMIN', alt: 'TAM YETKİ', kisa: 'ADMIN', kullanici: 'USR-01' },
  { rol: 'FLEET_MANAGER', etiket: 'FLEET_MANAGER', alt: 'FİLO YÖNETİMİ', kisa: 'FM', kullanici: 'USR-03' },
  { rol: 'DRIVER', etiket: 'DRIVER', alt: 'ZİMMET KAPSAMI', kisa: 'SÜRÜCÜ', kullanici: 'USR-07', surucu_id: 'DRV-03' },
];
export const ROLE_IDS = ROLES.map((r) => r.rol);

export const PERM_CATALOG = [
  ['arac.oku', 'Filo sicili & teknik araç dosyası'],
  ['arac.yaz', 'Varlık kaydı düzenleme'],
  ['zimmet.devret', 'Sürücü zimmet devri'],
  ['arac.arsiv', 'Arşiv kilidi (409 VEHICLE_ARCHIVED)'],
  ['sayac.yaz', 'KM / SMH sayaç okuması'],
  ['belge.imzala', 'S3 SigV4 imzalı belge bağlantısı'],
  ['is_emri.ac', 'İş emri açma / arıza bildirimi'],
  ['is_emri.yonet', 'İş emri durum geçişi & maliyet kalemi'],
  ['hareket.ice_aktar', 'CSV içe aktarım (OWASP)'],
  ['hareket.disa_aktar', 'CSV dışa aktarım'],
  ['talep.ac', 'Talep açma & yanıt'],
  ['talep.yonet', 'Talep durum yönetimi'],
  ['ekip.oku', 'Ekip & yetki matrisi görüntüleme'],
  ['ekip.yonet', 'Hesap dondurma / rol atama'],
  ['org.yonet', 'Organizasyon profili düzenleme'],
];

const PERMS = {
  SYSTEM_ADMIN: ['*'],
  FLEET_MANAGER: [
    'arac.oku', 'arac.yaz', 'envanter', 'zimmet.devret', 'arac.arsiv', 'sayac.yaz', 'belge.imzala',
    'yakit.ekle', 'yakit.yonet', 'bakim', 'finans',
    'is_emri.ac', 'is_emri.yonet', 'hareket.ice_aktar', 'hareket.disa_aktar',
    'talep.ac', 'ekip.oku', 'ekip.yonet', 'ekip',
  ],
  DRIVER: ['arac.oku', 'sayac.yaz', 'belge.imzala', 'yakit.ekle', 'is_emri.ac', 'hareket.disa_aktar', 'talep.ac'],
};

const PERM_FLAG_GUARD = {
  'arac.yaz': 'envanter',
  envanter: 'envanter',
  'arac.arsiv': 'envanter',
  'zimmet.devret': 'zimmet',
  'ekip.yonet': 'ekip',
  ekip: 'ekip',
  'yakit.ekle': 'yakit',
  'yakit.yonet': 'yakit',
  bakim: 'bakim',
  'is_emri.yonet': 'bakim',
};

export const can = (role, perm) => {
  if (!role?.rol) return false;
  if (perm === 'finans') {
    if (role.rol === 'SYSTEM_ADMIN') return true;
    if (role.rol === 'DRIVER') return false;
    return Boolean(role.finans || role.hasFinanceAccess);
  }
  if (role.rol === 'SYSTEM_ADMIN') return true;
  const p = PERMS[role.rol] || [];
  if (!p.includes('*') && !p.includes(perm)) return false;
  const flagKey = PERM_FLAG_GUARD[perm];
  if (flagKey && role.yetkiler && typeof role.yetkiler === 'object') {
    if (role.yetkiler[flagKey] === false) return false;
    if (role.rol === 'DRIVER' && flagKey === 'yakit' && role.yetkiler.yakit !== true) return false;
  }
  if (perm === 'hareket.ice_aktar' && role.yetkiler && typeof role.yetkiler === 'object') {
    if (role.yetkiler.yakit === false && role.yetkiler.bakim === false) return false;
  }
  return true;
};

export const canCreateFuel = (role) => can(role, 'yakit.ekle');
export const canManageFuel = (role) => can(role, 'yakit.yonet');
export const canManageBakim = (role) => can(role, 'bakim');

export function canUpdateVehicleLocation(role, asset = null) {
  if (!role?.rol || (asset && asset.durum === 'ARSIV')) return false;
  if (role.rol === 'SYSTEM_ADMIN') return true;
  if (role.rol === 'FLEET_MANAGER') {
    const y = role.yetkiler;
    return !(y && typeof y === 'object' && y.envanter === false && y.zimmet === false);
  }
  if (role.rol === 'DRIVER') {
    if (!role.surucu_id) return false;
    return asset ? asset.zimmetli_surucu?.id === role.surucu_id : true;
  }
  return false;
}

export function canClearVehicleLocation(role) {
  if (!role?.rol || role.rol === 'DRIVER') return false;
  if (role.rol === 'SYSTEM_ADMIN') return true;
  if (role.rol === 'FLEET_MANAGER') {
    const y = role.yetkiler;
    return !(y && typeof y === 'object' && y.envanter === false && y.zimmet === false);
  }
  return false;
}

/** Canlı oturum: kanonik rol + bağımsız hasFinanceAccess bayrağı + granüler yetkiler. */
export function makeRole(rol, finans, yetkiler = null) {
  const base = ROLES.find((r) => r.rol === rol) || ROLES[1];
  const f = !!finans;
  return { ...base, id: base.rol, finans: f, hasFinanceAccess: f, yetkiler: yetkiler && typeof yetkiler === 'object' ? yetkiler : null };
}

/** DRIVER yalnız kendisine zimmetli varlıkları görür. */
export const scopeAssets = (role, assets) => (role.rol === 'DRIVER' ? assets.filter((a) => a.zimmetli_surucu?.id === role.surucu_id) : assets);
