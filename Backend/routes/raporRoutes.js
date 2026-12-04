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
const {
  reconcileEfaturaXmlBatch,
  getMuhasebePlani,
  updateMuhasebePlani,
  exportMuhasebeMahsupCsv,
} = require('../controllers/efaturaErpController');
const {
  getKestirimciTakvim,
  exportKestirimciTakvimCsv,
  getSantiyeIsgManifesto,
} = require('../controllers/predictiveSiteIsgController');
const {
  getOperatorKarnesi,
  exportOperatorKarnesiCsv,
} = require('../controllers/operatorScorecardController');

const router = express.Router();
const requireFinans = requirePermission('finans');
const requireOpsMgr = [authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER')];
const requireFinansMgr = [authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requireFinans];

const bulkJsonParser = (req, res, next) => {
  if (req.body !== undefined) return next();
  return express.json({ limit: '2mb' })(req, res, (err) => {
    if (!err) return next();
    if (err.type === 'entity.too.large' || err.status === 413) {
      return res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', code: 'PAYLOAD_TOO_LARGE', message: 'e-Fatura XML verisi 2 MB sınırını aşıyor.' });
    }
    return res.status(400).json({ error: 'INVALID_JSON', code: 'INVALID_JSON', message: 'Geçersiz JSON gövdesi.' });
  });
};

router.get('/genel-ozet', authMiddleware, requireFinans, getGenelOzet);
router.get('/aylik-trend', authMiddleware, requireFinans, getAylikHarcamaTrendi);
router.get('/arac-maliyet', authMiddleware, requireFinans, getAracMaliyetDagilimi);
router.get('/butce', authMiddleware, requireFinans, getButceAnalizi);
router.put('/butce', authMiddleware, authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'), requireFinans, updateButceHedefi);
router.get('/tco-analizi', authMiddleware, requireFinans, getTcoAnalizi);
router.post('/efatura-mutabakat', ...requireFinansMgr, bulkJsonParser, reconcileEfaturaXmlBatch);
router.get('/muhasebe-plani', ...requireFinansMgr, getMuhasebePlani);
router.put('/muhasebe-plani', ...requireFinansMgr, updateMuhasebePlani);

router.get('/export/filo-maliyet', authMiddleware, requireFinans, exportFiloMaliyet);
router.get('/export/hareketler', authMiddleware, requireFinans, exportHareketler);
router.get('/export/is-emirleri', authMiddleware, requireFinans, exportIsEmirleri);
router.get('/export/muhasebe-mahsup', ...requireFinansMgr, exportMuhasebeMahsupCsv);
router.get('/isg-uygunluk.csv', ...requireOpsMgr, exportFleetIsgCsv);
router.post('/zimmet-sorgu', ...requireOpsMgr, queryCustodyLookup);
router.get('/kestirimci-takvim', ...requireOpsMgr, getKestirimciTakvim);
router.get('/export/kestirimci-takvim.csv', ...requireOpsMgr, exportKestirimciTakvimCsv);
router.get('/santiye-isg-manifesto', ...requireOpsMgr, getSantiyeIsgManifesto);
router.get('/operator-karnesi', authMiddleware, getOperatorKarnesi);
router.get('/export/operator-karnesi.csv', ...requireOpsMgr, exportOperatorKarnesiCsv);

module.exports = router;
