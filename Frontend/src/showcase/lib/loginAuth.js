export const LOGIN_REASONS = {
  expired: {
    code: '401 TOKEN_EXPIRED',
    s: 'Oturum süresi doldu ya da token_version yükseltildi. Devam etmek için yeniden giriş yapın.',
  },
  disabled: {
    code: '403 ACCOUNT_DISABLED',
    s: 'Hesabınız organizasyon yöneticisi tarafından donduruldu (aktif_mi = false). Erişim için SYSTEM_ADMIN ile iletişime geçin.',
  },
};

export function resolveRedirectTarget(from) {
  if (typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/login')) {
    return from;
  }
  if (from && typeof from === 'object' && typeof from.pathname === 'string') {
    const p = from.pathname;
    if (p.startsWith('/') && !p.startsWith('//') && !p.startsWith('/login')) {
      return `${p}${from.search || ''}`;
    }
  }
  return '/app';
}

export function formatLoginError(err) {
  const status = err?.response?.status;
  const data = err?.response?.data;
  const code = data?.code;

  if (status === 401) {
    return '401 · Hatalı e-posta veya parola. Bilgilerinizi kontrol edip tekrar deneyin.';
  }
  if (status === 403 && code === 'ACCOUNT_DISABLED') {
    return `403 ACCOUNT_DISABLED · ${data?.message || 'Hesabınız dondurulmuştur. Erişim için organizasyon yöneticinizle iletişime geçin.'}`;
  }
  if (status === 429) {
    const retrySec = err?.response?.headers?.['retry-after'];
    const fallback = retrySec
      ? `Çok fazla başarısız giriş denemesi yapıldı. Lütfen ${retrySec} saniye sonra tekrar deneyin.`
      : 'Çok fazla başarısız giriş denemesi yapıldı. Lütfen biraz bekleyip tekrar deneyin.';
    return `429 HIZ SINIRI · ${data?.message || fallback}`;
  }
  return data?.message || err?.message || 'Kimlik doğrulama sunucusuna ulaşılamadı. Lütfen tekrar deneyin.';
}
