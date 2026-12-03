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

const router = express.Router();
const requireEnvanterMgr = [authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requirePermission('envanter')];

// ARAÇ EKLE (Sadece SYSTEM_ADMIN ve envanter yetkili FLEET_MANAGER)
router.post('/ekle', ...requireEnvanterMgr, createArac);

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