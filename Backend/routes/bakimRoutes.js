const express = require('express');
const authMiddleware = require('../middlewares/authMiddleware.js');
const { authorizeRoles, requirePermission } = require('../middlewares/rbacMiddleware.js');
const {
  getAllBakimlar,
  getBakimlarByArac,
  createBakim,
  updateBakim,
  deleteBakim,
} = require('../controllers/bakimController');
const { previewBakimImport, commitBakimImport } = require('../controllers/bakimImportController');

const router = express.Router();

const bulkJsonParser = (req, res, next) => {
  express.json({ limit: '6mb' })(req, res, (err) => {
    if (!err) return next();
    if (err.type === 'entity.too.large' || err.status === 413) {
      return res.status(413).json({ code: 'PAYLOAD_TOO_LARGE', message: 'CSV verisi 6 MB sınırını aşıyor.' });
    }
    return res.status(400).json({ code: 'INVALID_JSON', message: 'Geçersiz JSON gövdesi.' });
  });
};

router.get('/', authMiddleware, getAllBakimlar);
router.post('/toplu-onizleme', authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requirePermission('bakim'), bulkJsonParser, previewBakimImport);
router.post('/toplu', authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requirePermission('bakim'), bulkJsonParser, commitBakimImport);
router.post('/toplu-aktar', authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requirePermission('bakim'), bulkJsonParser, commitBakimImport);
router.get('/arac/:arac_id', authMiddleware, getBakimlarByArac);
router.post('/', authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requirePermission('bakim'), createBakim);
router.put('/:bakim_id', authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requirePermission('bakim'), updateBakim);
router.delete('/:bakim_id', authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requirePermission('bakim'), deleteBakim);

module.exports = router;
