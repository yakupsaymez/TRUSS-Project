const crypto = require('node:crypto');
const AppError = require('../utils/AppError');

const APP_KATEGORILER = Object.freeze(['HATA', 'ONERI', 'DESTEK']);
const VISITOR_KATEGORILER = Object.freeze(['DEMO', 'ILETISIM', 'DESTEK', 'HATA', 'ONERI']);
const VALID_KATEGORILER = Object.freeze(['HATA', 'ONERI', 'DESTEK', 'DEMO', 'ILETISIM']);
const VALID_DURUMLAR = Object.freeze(['ACIK', 'INCELENIYOR', 'COZULDU']);
const VALID_KAYNAKLAR = Object.freeze(['VITRIN', 'UYGULAMA']);
const DEV_DIRECT_ROLE = 'DEV_DIRECT';
const DEV_DIRECT_PREFIX = '[DEV_DIRECT] ';
const MAX_MESSAGES_PER_THREAD = 30;
const CTRL_CHAR_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

function sanitizeText(value) {
  return typeof value === 'string' ? value.replace(CTRL_CHAR_RE, '').trim() : '';
}

function assertActor(actor) {
  const userId = actor?.user_id ?? actor?.userId ?? actor?.id;
  const role = actor?.role ?? actor?.rol;
  if (!userId || !role) {
    throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  }
}

function requireTextRange(value, min, max, code, msg) {
  const clean = sanitizeText(value);
  if (clean.length < min || clean.length > max) {
    throw new AppError(422, code, msg);
  }
  return clean;
}

function buildVisitorTitle(kategori, firma, ad) {
  return `[${kategori}] ${firma || ad || 'Ziyaretçi'}`.slice(0, 140);
}

function buildChatMessage({ gonderen_tip, gonderen_ad, metin, tarih }) {
  const rand4 = crypto.randomBytes(2).toString('hex');
  return {
    id: `msg_${Date.now()}_${rand4}`,
    gonderen_tip: gonderen_tip === 'ADMIN' ? 'ADMIN' : 'USER',
    gonderen_ad: sanitizeText(gonderen_ad).slice(0, 100) || (gonderen_tip === 'ADMIN' ? 'TRUSS Destek' : 'Kullanıcı'),
    metin,
    tarih: tarih || new Date().toISOString(),
  };
}

function formatRefCode(id) {
  return `TRS-${String(id).padStart(5, '0')}`;
}

function buildListRbac(actor) {
  const orgId = actor?.org_id ?? actor?.orgId;
  const userId = actor?.user_id ?? actor?.userId ?? actor?.id;
  const role = actor?.role ?? actor?.rol;
  if (!orgId) {
    throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  }
  if (role === 'SYSTEM_ADMIN' || role === 'FLEET_MANAGER') {
    return {
      conditions: ["gb.org_id = $1 AND gb.user_id IS NOT NULL AND gb.rol <> 'DEV_DIRECT' AND gb.baslik NOT LIKE '[DEV_DIRECT]%'"],
      params: [orgId],
    };
  }
  if (role === 'DRIVER') {
    return {
      conditions: ["gb.org_id = $1 AND gb.user_id = $2 AND gb.rol <> 'DEV_DIRECT' AND gb.baslik NOT LIKE '[DEV_DIRECT]%'"],
      params: [orgId, userId],
    };
  }
  throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu kaynağa erişim yetkiniz yok.');
}

module.exports = {
  APP_KATEGORILER, VISITOR_KATEGORILER, VALID_KATEGORILER, VALID_DURUMLAR, VALID_KAYNAKLAR,
  DEV_DIRECT_ROLE, DEV_DIRECT_PREFIX, MAX_MESSAGES_PER_THREAD, sanitizeText, assertActor, requireTextRange,
  buildVisitorTitle, buildChatMessage, formatRefCode, buildListRbac,
};
