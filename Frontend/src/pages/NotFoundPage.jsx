import React from 'react';
import { Link } from 'react-router-dom';
import Mark from '@/components/Mark';
import useAuthStore from '@/store/useAuthStore';

export default function NotFoundPage() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token) || localStorage.getItem('token');
  const hasSession = Boolean(isAuthenticated || token);
  const targetPath = hasSession ? '/app' : '/';
  const targetLabel = hasSession ? 'KOMUTA PANELİNE DÖN (/app) →' : 'VİTRİN SAHNESİNE DÖN (/) →';

  return (
    <main className="v3-sys" data-testid="v3-not-found">
      <section className="v3-card">
        <header className="v3-cap">
          <Link to="/" className="v3-brand">
            <Mark size={18} />
            <span className="v3-brand__word">TRUSS</span>
          </Link>
          <span className="v3-badge">404 // ROTA BULUNAMADI</span>
        </header>

        <div>
          <h1 className="v3-title">404 · Kayıt Dışı Koordinat</h1>
          <p className="v3-serif">İstediğiniz bağlantı taşınmış, kaldırılmış veya geçersiz.</p>
        </div>

        <p className="v3-copy">
          İzole organizasyon çekirdeğine veya ana vitrin sahnesine aşağıdaki güvenli bağlantılardan dönebilirsiniz.
        </p>

        <div className="v3-actions">
          <Link to={targetPath} className="v3-btn v3-btn--sodium">
            {targetLabel}
          </Link>
          {!hasSession && (
            <Link to="/login" className="v3-btn">
              SİSTEME GİRİŞ (/login)
            </Link>
          )}
        </div>

        <footer className="v3-foot">
          <span>HTTP 404 · SODYUM-ÇELİK YÖNLENDİRİCİ</span>
          <Link to="/kvkk" className="v3-link">
            KVKK 6698 &amp; Yasal Metinler
          </Link>
        </footer>
      </section>
    </main>
  );
}
