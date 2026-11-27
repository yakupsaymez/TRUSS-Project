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
  FLEET_MANAGER: ['arac.oku', 'arac.yaz', 'zimmet.devret', 'sayac.yaz', 'belge.imzala', 'is_emri.ac', 'is_emri.yonet', 'hareket.ice_aktar', 'hareket.disa_aktar', 'talep.ac', 'talep.yonet', 'ekip.oku'],
  DRIVER: ['arac.oku', 'sayac.yaz', 'belge.imzala', 'is_emri.ac', 'hareket.disa_aktar', 'talep.ac'],
};

export const can = (role, perm) => {
  const p = PERMS[role.rol] || [];
  return p.includes('*') || p.includes(perm);
};

/** Simülatör oturumu: kanonik rol + bağımsız hasFinanceAccess bayrağı. */
export function makeRole(rol, finans) {
  const base = ROLES.find((r) => r.rol === rol) || ROLES[1];
  const f = !!finans;
  return { ...base, id: base.rol, finans: f, hasFinanceAccess: f };
}

/** DRIVER yalnız kendisine zimmetli varlıkları görür. */
export const scopeAssets = (role, assets) => (role.rol === 'DRIVER' ? assets.filter((a) => a.zimmetli_surucu?.id === role.surucu_id) : assets);
