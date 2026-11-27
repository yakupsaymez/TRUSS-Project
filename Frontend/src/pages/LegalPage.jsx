import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import LegalDocsModal from '@/components/LegalDocsModal';
import useAuthStore from '@/store/useAuthStore';

const ALLOWED_TABS = new Set(['kvkk', 'gizlilik', 'kosullar']);

export default function LegalPage() {
  const [searchParams] = useSearchParams();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token) || localStorage.getItem('token');
  const hasSession = Boolean(isAuthenticated || token);
  const requested = searchParams.get('tab') || 'kvkk';
  const activeTab = ALLOWED_TABS.has(requested) ? requested : 'kvkk';

  return (
    <main className="v3-sys" data-testid="v3-legal-page">
      <div className="grid w-full max-w-[720px] gap-3">
        <LegalDocsModal inline defaultTab={activeTab} />
        <nav className="v3-actions" aria-label="Yasal sayfa yönlendirmeleri">
          <Link to="/" className="v3-btn">
            ← VİTRİNE DÖN (/)
          </Link>
          <Link to={hasSession ? '/app' : '/login'} className="v3-btn v3-btn--sodium">
            {hasSession ? 'KOMUTA PANELİ (/app) →' : 'SİSTEME GİRİŞ (/login) →'}
          </Link>
        </nav>
      </div>
    </main>
  );
}
