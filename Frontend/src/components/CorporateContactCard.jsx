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
      <div className="v3-kunye" data-testid="corporate-contact-neutral">
        <p className="v3-copy">
          Kurumsal destek ve iletişim kanalları sistem yöneticisi tarafından yapılandırıldığında bu künye alanında gösterilir.
        </p>
      </div>
    );
  }

  return (
    <dl className="v3-kunye" data-testid="corporate-contact-card">
      {config.companyLegalName && (
        <div className="v3-kunye__row">
          <dt>veri_sorumlusu</dt>
          <dd>
            <strong>{config.companyLegalName}</strong>
          </dd>
        </div>
      )}
      {config.email && (
        <div className="v3-kunye__row">
          <dt>destek_eposta</dt>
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
          <dt>destek_telefon</dt>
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
          <dt>calisma_saatleri</dt>
          <dd>{config.hours}</dd>
        </div>
      )}
      {config.companyAddress && (
        <div className="v3-kunye__row">
          <dt>merkez_adres</dt>
          <dd>{config.companyAddress}</dd>
        </div>
      )}
    </dl>
  );
}
