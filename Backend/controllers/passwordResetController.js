const pool = require('../db');
const AppError = require('../utils/AppError');
const {
  requestPasswordResetOtp,
  confirmPasswordResetOtp,
} = require('../services/passwordResetOtpService');

function sendAppError(res, next, err) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      ...err.toBody(),
      error: err.message,
    });
  }
  return next(err);
}

const requestReset = async (req, res, next) => {
  try {
    const out = await requestPasswordResetOtp(pool, {
      email: req.body?.email,
    });
    return res.status(200).json(out);
  } catch (err) {
    return sendAppError(res, next, err);
  }
};

const confirmReset = async (req, res, next) => {
  try {
    const out = await confirmPasswordResetOtp(
      pool,
      {
        email: req.body?.email,
        otp: req.body?.otp ?? req.body?.code,
        yeni_sifre: req.body?.yeni_sifre ?? req.body?.password,
      },
      {
        ipAddress: req.ip || req.socket?.remoteAddress || null,
      }
    );
    return res.status(200).json(out);
  } catch (err) {
    return sendAppError(res, next, err);
  }
};

module.exports = {
  requestReset,
  confirmReset,
};
