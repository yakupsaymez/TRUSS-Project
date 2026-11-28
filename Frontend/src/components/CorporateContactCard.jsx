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
          <dt>erisim_ve_parola</dt>
          <dd>Kurum içi filo operasyon sorumlunuz veya İK / kurumsal yöneticiniz üzerinden kimlik doğrulamasıyla yürütülür.</dd>
        </div>
        <div className="v3-kunye__row">
          <dt>destek_kanali</dt>
          <dd>Aktif oturumlarda Komuta Paneli içerisindeki Talep Konsolu üzerinden kurumsal destek kaydı iletilebilir.</dd>
        </div>
      </dl>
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
