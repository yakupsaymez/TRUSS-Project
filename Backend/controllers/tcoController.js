const AppError = require('../utils/AppError');
const { computeTcoAnalysis } = require('../services/tcoService');

const getTcoAnalizi = async (req, res) => {
  try {
    const data = await computeTcoAnalysis(req.user, req.query || {});
    return res.status(200).json(data);
  } catch (err) {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json(err.toBody());
    }
    console.error('RAPOR TCO-ANALIZI HATASI:', err);
    return res.status(500).json({ message: 'Sunucu hatası' });
  }
};

module.exports = { getTcoAnalizi };
