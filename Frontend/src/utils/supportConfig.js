const SYNTHETIC_CONTACT_RE = /(?:000\s*00\s*00|\.example\.com|hs01\.kep\.tr)/i;

function cleanEnv(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || SYNTHETIC_CONTACT_RE.test(trimmed)) return null;
  return trimmed;
}

export function getSupportConfig() {
  const env = import.meta.env || {};
  const email = cleanEnv(env.VITE_SUPPORT_EMAIL);
  const phone = cleanEnv(env.VITE_SUPPORT_PHONE);
  const hours = cleanEnv(env.VITE_SUPPORT_HOURS);
  const companyLegalName = cleanEnv(env.VITE_COMPANY_LEGAL_NAME);
  const companyAddress = cleanEnv(env.VITE_COMPANY_ADDRESS);

  return {
    email,
    phone,
    hours,
    companyLegalName,
    companyAddress,
    inAppChannel: 'Komuta Paneli → 08 Talepler Konsolu',
    hasAnyContact: Boolean(
      email || phone || hours || companyLegalName || companyAddress
    ),
  };
}
