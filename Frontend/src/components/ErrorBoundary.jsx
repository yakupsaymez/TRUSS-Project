import React from 'react';
import Mark from '@/components/Mark';
import { getLastRequestId } from '@/services/api';
import { getSupportConfig } from '@/utils/supportConfig';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, copied: false };
    this.copyTimer = null;
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    // Hassas stack trace kullanıcıya sızdırılmaz.
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, copied: false });
    }
  }

  componentWillUnmount() {
    clearTimeout(this.copyTimer);
  }

  handleCopyRequestId = async (requestId) => {
    if (!requestId) return;
    try {
      await navigator.clipboard?.writeText(requestId);
      this.setState({ copied: true });
      clearTimeout(this.copyTimer);
      this.copyTimer = setTimeout(() => this.setState({ copied: false }), 2000);
    } catch {
      this.setState({ copied: false });
    }
  };

  handleRecover = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const requestId = getLastRequestId();
    const { email, phone } = getSupportConfig();

    return (
      <main className="v3-sys" role="alert">
        <section className="v3-card">
          <header className="v3-cap">
            <span className="v3-brand">
              <Mark size={18} />
              <span className="v3-brand__word">TRUSS</span>
            </span>
            <span className="v3-badge">ERR // KABUK KORUMASI</span>
          </header>

          <div>
            <h1 className="v3-title">Görünüm Kurtarma Modu</h1>
            <p className="v3-serif">Oturum ve operasyon kayıtlarınız güvende.</p>
          </div>

          <p className="v3-copy">
            Beklenmeyen bir arayüz istisnası yakalandı. Görünümü yeniden yükleyebilir veya doğrudan komuta çekirdeğine dönebilirsiniz.
          </p>

          {requestId && (
            <dl className="v3-kunye">
              <div className="v3-kunye__row">
                <dt>X-Request-Id</dt>
                <dd>
                  <code>{requestId}</code>
                  <button
                    type="button"
                    className="v3-btn v3-btn--xs"
                    onClick={() => this.handleCopyRequestId(requestId)}
                  >
                    {this.state.copied ? 'KOPYALANDI' : 'KOPYALA'}
                  </button>
                </dd>
              </div>
            </dl>
          )}

          {(email || phone) && (
            <p className="v3-copy">
              Kurumsal teknik destek: <strong>{[email, phone].filter(Boolean).join(' · ')}</strong>
            </p>
          )}

          <div className="v3-actions">
            <button type="button" className="v3-btn v3-btn--sodium" onClick={this.handleRecover}>
              GÖRÜNÜMÜ KURTAR ↵
            </button>
            <button type="button" className="v3-btn" onClick={() => window.location.assign('/app')}>
              KOMUTA PANELİ (/app) →
            </button>
          </div>

          <footer className="v3-foot">
            <span>TRUSS · SODYUM-ÇELİK KORUMA KABUĞU</span>
            <a className="v3-link" href="/kvkk">
              KVKK 6698 &amp; Yasal
            </a>
          </footer>
        </section>
      </main>
    );
  }
}
