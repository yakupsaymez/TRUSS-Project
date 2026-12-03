const express = require('express');
const authMiddleware = require('../middlewares/authMiddleware.js');
const { authorizeRoles, requirePermission } = require('../middlewares/rbacMiddleware.js');
const {
  createArac,
  listAraclar,
  getAracEkBilgi,
  updateAracKonum,
  updateArac,
} = require('./arac/aracHandlers');
const { deleteArac, archiveArac, restoreArac } = require('./arac/aracArchiveHandlers');
const { createAracSayacOkuma, getAracSayacGecmisi } = require('../controllers/aracSayacController');
const { getVehicleIsgDossier } = require('../controllers/isgCustodyController');
const { previewAracImport, commitAracImport } = require('../controllers/aracImportController');

const router = express.Router();
const requireEnvanterMgr = [authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requirePermission('envanter')];

const bulkJsonParser = (req, res, next) => {
  if (req.body !== undefined) return next();
  return express.json({ limit: '2mb' })(req, res, (err) => {
    if (!err) return next();
    if (err.type === 'entity.too.large' || err.status === 413) {
      return res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', code: 'PAYLOAD_TOO_LARGE', message: 'CSV verisi 2 MB sınırını aşıyor.' });
    }
    return res.status(400).json({ error: 'INVALID_JSON', code: 'INVALID_JSON', message: 'Geçersiz JSON gövdesi.' });
  });
};

// ARAÇ EKLE & TOPLU FİLO KURULUMU (Sadece SYSTEM_ADMIN ve envanter yetkili FLEET_MANAGER)
router.post('/ekle', ...requireEnvanterMgr, createArac);
router.post('/toplu-onizleme', ...requireEnvanterMgr, bulkJsonParser, previewAracImport);
router.post('/toplu', ...requireEnvanterMgr, bulkJsonParser, commitAracImport);

// ARAÇLARI LİSTELE (RBAC Filtreli: SYSTEM_ADMIN, FLEET_MANAGER, DRIVER)
router.get('/', authMiddleware, listAraclar);

// ARAÇ SAYAÇ OKUMASI, SAYAÇ TARİHÇESİ & ŞANTİYE İSG UYGUNLUK DOSYASI
router.get('/:id/ek-bilgi', authMiddleware, getAracEkBilgi);
router.get('/:id/isg-dosyasi', authMiddleware, getVehicleIsgDossier);
router.post('/:id/sayac', authMiddleware, createAracSayacOkuma);
router.get('/:id/sayac-gecmisi', authMiddleware, getAracSayacGecmisi);

// ARAÇ CANLI KONUM / SÜRÜCÜ CHECK-IN GÜNCELLE (SYSTEM_ADMIN, FLEET_MANAGER ve zimmetli DRIVER)
router.put('/:id/konum', authMiddleware, updateAracKonum);

// ARAÇ ARŞİVLE / GERİ YÜKLE (Sadece SYSTEM_ADMIN ve envanter yetkili FLEET_MANAGER)
router.patch('/:arac_id/arsiv', ...requireEnvanterMgr, archiveArac);
router.patch('/:arac_id/geri-yukle', ...requireEnvanterMgr, restoreArac);

// ARAÇ SİL / SOFT-ARCHIVE (Sadece SYSTEM_ADMIN ve envanter yetkili FLEET_MANAGER)
router.delete('/:arac_id', ...requireEnvanterMgr, deleteArac);

// ARAÇ GÜNCELLE (Sadece SYSTEM_ADMIN ve envanter yetkili FLEET_MANAGER)
router.put('/:arac_id', ...requireEnvanterMgr, updateArac);

module.exports = router;