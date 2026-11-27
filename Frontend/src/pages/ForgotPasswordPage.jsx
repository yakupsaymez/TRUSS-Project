import React from 'react';
import { Link } from 'react-router-dom';
import Mark from '@/components/Mark';
import CorporateContactCard from '@/components/CorporateContactCard';

export default function ForgotPasswordPage() {
  return (
    <main className="v3-sys">
      <section className="v3-card">
        <header className="v3-cap">
          <Link to="/" className="v3-brand">
            <Mark size={18} />
            <span className="v3-brand__word">TRUSS</span>
          </Link>
          <span className="v3-badge">AUTH // PAROLA YENİLEME</span>
        </header>

        <div>
          <h1 className="v3-title">Yetkili Doğrulamalı Yenileme</h1>
          <p className="v3-serif">Kurumsal güvenlik politikası gereği parola sıfırlama yönetici denetimlidir.</p>
        </div>

        <p className="v3-copy">
          Sürücü veya saha operatörüyseniz parola yenileme işleminiz organizasyonunuzdaki{' '}
          <code>FLEET_MANAGER</code> tarafından; filo yöneticisiyseniz <code>SYSTEM_ADMIN</code> tarafından
          gerçekleştirilir ve önceki oturum sürümü (<code>token_version++</code>) anında düşürülür.
        </p>

        <CorporateContactCard />

        <div className="v3-actions">
          <Link to="/login" className="v3-btn v3-btn--sodium">
            ← SİSTEME GİRİŞ (/login)
          </Link>
          <Link to="/kvkk" className="v3-btn">
            KVKK 6698 &amp; GÜVENLİK
          </Link>
        </div>
      </section>
    </main>
  );
}
