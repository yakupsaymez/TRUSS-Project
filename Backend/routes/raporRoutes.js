const express = require('express');
const authMiddleware = require('../middlewares/authMiddleware');
const { authorizeRoles, requirePermission } = require('../middlewares/rbacMiddleware');
const { getTcoAnalizi } = require('../controllers/tcoController');
const {
  exportFiloMaliyet,
  exportHareketler,
  exportIsEmirleri,
  getGenelOzet,
  getAylikHarcamaTrendi,
  getAracMaliyetDagilimi,
  getButceAnalizi,
  updateButceHedefi,
} = require('../controllers/raporController');
const { exportFleetIsgCsv, queryCustodyLookup } = require('../controllers/isgCustodyController');

const router = express.Router();
const requireFinans = requirePermission('finans');
const requireOpsMgr = [authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER')];

router.get('/genel-ozet', authMiddleware, requireFinans, getGenelOzet);
router.get('/aylik-trend', authMiddleware, requireFinans, getAylikHarcamaTrendi);
router.get('/arac-maliyet', authMiddleware, requireFinans, getAracMaliyetDagilimi);
router.get('/butce', authMiddleware, requireFinans, getButceAnalizi);
router.put('/butce', authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requireFinans, updateButceHedefi);
router.get('/tco-analizi', authMiddleware, requireFinans, getTcoAnalizi);

router.get('/export/filo-maliyet', authMiddleware, requireFinans, exportFiloMaliyet);
router.get('/export/hareketler', authMiddleware, requireFinans, exportHareketler);
router.get('/export/is-emirleri', authMiddleware, requireFinans, exportIsEmirleri);
router.get('/isg-uygunluk.csv', ...requireOpsMgr, exportFleetIsgCsv);
router.post('/zimmet-sorgu', ...requireOpsMgr, queryCustodyLookup);

module.exports = router;
