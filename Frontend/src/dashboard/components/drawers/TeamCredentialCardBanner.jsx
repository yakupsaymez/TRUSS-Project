import { useEffect } from 'react';
import { useDash } from '../../shell/context.js';
import { Tag } from '../../shell/ui.jsx';

const ROLE_TR = {
  SYSTEM_ADMIN: 'Sistem Yöneticisi',
  FLEET_MANAGER: 'Filo Yöneticisi',
  DRIVER: 'Sürücü / Operatör',
};

function escapeHtml(raw) {
  return String(raw ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function buildPrintableCredentialCardHtml({ fullName, email, plainPassword, roleLabel, orgName, loginUrl } = {}) {
  const org = escapeHtml(orgName || 'TRUSS Kurumsal Çalışma Alanı');
  const name = escapeHtml(fullName || 'Yetkili Kullanıcı');
  const role = escapeHtml(roleLabel || 'Sürücü / Operatör');
  const mail = escapeHtml(email || '');
  const pass = escapeHtml(plainPassword || '');
  const url = escapeHtml(loginUrl || '/login');
  return [
    '<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8">',
    `<title>TRUSS Saha Operatörü ve Ekip Giriş Kartı — ${name}</title>`,
    '<style>',
    '@page { size: 105mm 74mm; margin: 5mm; }',
    '* { box-sizing: border-box; }',
    'body { margin: 0; padding: 12px; font-family: system-ui, -apple-system, sans-serif; background: #0b0b0a; color: #e9e4d8; }',
    '.card { max-width: 95mm; border: 1.5px solid #ff5b14; border-radius: 6px; padding: 10px 12px; background: #111110; }',
    '.head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #2c2b28; padding-bottom: 6px; margin-bottom: 8px; }',
    '.brand { font-weight: 700; letter-spacing: 0.08em; color: #ff5b14; font-size: 11px; }',
    '.org { font-size: 10px; opacity: 0.85; }',
    '.row { margin: 5px 0; font-size: 11px; line-height: 1.35; }',
    '.lbl { display: block; font-size: 9px; text-transform: uppercase; letter-spacing: 0.06em; opacity: 0.72; }',
    '.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 700; font-size: 12px; }',
    '.warn { margin-top: 8px; padding-top: 6px; border-top: 1px dashed #3a3834; font-size: 9px; line-height: 1.3; opacity: 0.88; }',
    '@media print { body { padding: 0; background: #ffffff; color: #111110; } .card { background: #ffffff; color: #111110; border-color: #111110; } .brand { color: #111110; } }',
    '</style></head><body><section class="card">',
    `<div class="head"><span class="brand">TRUSS · SAHA VE EKİP GİRİŞ KARTI</span><span class="org">${org}</span></div>`,
    `<div class="row"><span class="lbl">Ad Soyad · Görev Rolü</span><strong>${name}</strong> · ${role}</div>`,
    `<div class="row"><span class="lbl">Giriş Adresi</span><span class="mono">${url}</span></div>`,
    `<div class="row"><span class="lbl">Kurumsal E-posta</span><span class="mono">${mail}</span></div>`,
    `<div class="row"><span class="lbl">Tek Seferlik Başlangıç Parolası</span><span class="mono">${pass}</span></div>`,
    '<div class="warn">GÜVENLİK UYARISI: Bu kart tek seferlik üretilmiştir. İlk girişten sonra Ayarlar ekranından parolanızı değiştiriniz ve kartı üçüncü kişilerle paylaşmayınız.</div>',
    '</section></body></html>',
  ].join('\n');
}

export default function TeamCredentialCardBanner({ credential, orgName, onDismiss }) {
  const { toast } = useDash();

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const clear = () => onDismiss?.();
    window.addEventListener('truss:session-cleared', clear);
    window.addEventListener('truss:auth-invalidated', clear);
    return () => {
      window.removeEventListener('truss:session-cleared', clear);
      window.removeEventListener('truss:auth-invalidated', clear);
    };
  }, [onDismiss]);

  if (!credential?.plainPassword) return null;

  const fullName = String(credential.fullName || credential.user?.ad_soyad || credential.user?.ad || 'Yeni Kullanıcı').trim();
  const email = String(credential.email || credential.user?.email || credential.user?.eposta || '').trim().toLowerCase();
  const rawRole = credential.role || credential.user?.role || credential.user?.rol || 'DRIVER';
  const roleLabel = ROLE_TR[rawRole] || 'Sürücü / Operatör';
  const resolvedOrg = orgName || 'TRUSS Kurumsal Çalışma Alanı';
  const loginUrl = typeof window !== 'undefined' ? `${window.location.origin}/login` : '/login';

  const copyCard = async () => {
    const text = `TRUSS Giriş Bilgileri (${resolvedOrg})\nAd Soyad: ${fullName} (${roleLabel})\nGiriş Adresi: ${loginUrl}\nE-posta: ${email}\nTek Seferlik Parola: ${credential.plainPassword}`;
    try {
      await navigator.clipboard.writeText(text);
      toast({ ok: true, status: 200, code: 'GIRIS_KARTI_KOPYALANDI', message: 'Saha ve ekip giriş bilgileri panoya kopyalandı.' });
    } catch {
      toast({ ok: false, status: 0, code: 'PANO_ERISIMI_YOK', message: 'Tarayıcı pano erişimine izin vermedi.' });
    }
  };

  const downloadPrintable = () => {
    const html = buildPrintableCredentialCardHtml({ fullName, email, plainPassword: credential.plainPassword, roleLabel, orgName: resolvedOrg, loginUrl });
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `truss-giris-karti-${(email.split('@')[0] || 'kullanici').replace(/[^a-z0-9_-]/gi, '-')}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="dx-panel fig" role="region" aria-label="Tek seferlik kullanıcı giriş kartı" data-testid="team-credential-card-banner">
      <div className="dx-pb dx-stack">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div className="dx-chips" style={{ alignItems: 'center' }}>
            <Tag tone="sig">TEK SEFERLİK GİRİŞ KARTI</Tag>
            <b>{fullName}</b>
            <Tag tone="ok">{roleLabel}</Tag>
          </div>
          <span className="dx-chips">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={copyCard} data-testid="btn-copy-credential-card">Bilgileri Kopyala</button>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" onClick={downloadPrintable} data-testid="btn-print-credential-card">A6 Giriş Kartı İndir / Yazdır</button>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => onDismiss?.()} data-testid="btn-dismiss-credential-card">Kapat</button>
          </span>
        </div>
        <p className="dx-verdict">
          Giriş adresi: <code>{loginUrl}</code> · E-posta: <code>{email}</code> · Tek seferlik parola: <code>{credential.plainPassword}</code> (oturum kapandığında bellekten silinir).
        </p>
      </div>
    </section>
  );
}
