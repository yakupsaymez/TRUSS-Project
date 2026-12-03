import React, { useEffect, useRef, useState } from 'react';
import { getSupportConfig } from '@/utils/supportConfig';

export default function CorporateContactCard() {
  const config = getSupportConfig();
  const [copiedKey, setCopiedKey] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const handleCopy = async (key, value) => {
    if (!value) return;
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedKey(key);
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setCopiedKey(null);
    }
  };

  if (!config.hasAnyContact) {
    return (
      <dl className="v3-kunye" data-testid="corporate-contact-neutral">
        <div className="v3-kunye__row">
          <dt>Veri Sorumlusu</dt>
          <dd>İlgili kurumsal organizasyonun <strong>Ayarlar → Kurumsal Profil</strong> kaydındaki tüzel kişilik esas alınır.</dd>
        </div>
        <div className="v3-kunye__row">
          <dt>Erişim ve Parola</dt>
          <dd>Parola sıfırlama tek kullanımlık doğrulama kodu veya kurum içi Sistem Yöneticisi doğrulamasıyla yürütülür.</dd>
        </div>
        <div className="v3-kunye__row">
          <dt>Destek Kanalı</dt>
          <dd>{config.inAppChannel} üzerinden kimlik doğrulamalı kurumsal destek kaydı iletilebilir.</dd>
        </div>
      </dl>
    );
  }

  return (
    <dl className="v3-kunye" data-testid="corporate-contact-card">
      {config.companyLegalName && (
        <div className="v3-kunye__row">
          <dt>Veri Sorumlusu</dt>
          <dd>
            <strong>{config.companyLegalName}</strong>
          </dd>
        </div>
      )}
      {config.email && (
        <div className="v3-kunye__row">
          <dt>Destek E-Postası</dt>
          <dd>
            <span>{config.email}</span>
            <button type="button" className="v3-btn v3-btn--xs" onClick={() => handleCopy('email', config.email)}>
              {copiedKey === 'email' ? 'KOPYALANDI' : 'KOPYALA'}
            </button>
          </dd>
        </div>
      )}
      {config.phone && (
        <div className="v3-kunye__row">
          <dt>Destek Telefonu</dt>
          <dd>
            <span>{config.phone}</span>
            <button type="button" className="v3-btn v3-btn--xs" onClick={() => handleCopy('phone', config.phone)}>
              {copiedKey === 'phone' ? 'KOPYALANDI' : 'KOPYALA'}
            </button>
          </dd>
        </div>
      )}
      {config.hours && (
        <div className="v3-kunye__row">
          <dt>Çalışma Saatleri</dt>
          <dd>{config.hours}</dd>
        </div>
      )}
      {config.companyAddress && (
        <div className="v3-kunye__row">
          <dt>Merkez Adres</dt>
          <dd>{config.companyAddress}</dd>
        </div>
      )}
    </dl>
  );
}
