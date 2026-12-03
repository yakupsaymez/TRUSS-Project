const isSmsGatewayReady = (env = process.env) => {
  const provider = String(env?.SMS_PROVIDER || '').trim().toLowerCase();
  return Boolean(provider && provider !== 'noop');
};

const sendSMS = async (phoneNumber, message, env = process.env) => {
  if (!phoneNumber) {
    throw new Error('Telefon numarası zorunludur.');
  }
  if (!isSmsGatewayReady(env)) {
    return {
      success: false,
      skipped: true,
      reason: 'SMS_PROVIDER_NOT_CONFIGURED',
    };
  }
  const safeMessage = message || 'Bildirim içeriği yok.';
  return {
    success: true,
    skipped: false,
    provider: String(env.SMS_PROVIDER).trim().toLowerCase(),
    phoneNumber,
    message: safeMessage,
  };
};

module.exports = {
  isSmsGatewayReady,
  sendSMS,
};
