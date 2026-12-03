import { useEffect, useState } from 'react';
import useAuthStore from '@/store/useAuthStore';
import Mark from '../../components/Mark.jsx';
import { useDash } from './context.js';
import { useStore } from '../data/store.js';
import { clockTR, fmtDate } from '../data/format.js';

function Clock() {
  const [t, setT] = useState(clockTR);
  useEffect(() => {
    const id = setInterval(() => setT(clockTR()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <span className="dx-clock" aria-label="Saat, UTC+3">
      <b>{t.time}</b>
      <small>{fmtDate(t.date)} · UTC+3</small>
    </span>
  );
}

/** Üst enstrüman çubuğu: kurum/konum, aktif kullanıcı/rol/finans mührü, token_version, UTC+3 saat ve güvenli çıkış. */
export default function TopBar() {
  const { view, finance, openPalette, openActionCenter, openOutbox, outboxCount, user, role, logout } = useDash();
  const authUser = useAuthStore((s) => s.user);
  const tokenVersion = useStore((s) => s.tokenVersion);
  const org = useStore((s) => s.org);
  const bildirimler = useStore((s) => s.bildirimler);
  const aksiyonMerkezi = useStore((s) => s.aksiyonMerkezi);
  const orgLabel = org.unvan || org.kod;
  const isSuspended = user?.org_aktif === false || authUser?.org_aktif === false;
  const unreadCount = (bildirimler || []).filter((b) => !b.okundu_mu && (finance || b.kategori !== 'maliyet_ozeti')).length;
  const actionCount = Number(aksiyonMerkezi?.ozet?.toplam || 0);
  const badgeCount = actionCount + unreadCount;
  return (
    <header className="dx-top db-topbar">
      <div className="dx-top__crumb">
        <span className="dx-top__mark" aria-hidden="true">
          <Mark size={12} />
        </span>
        <span className="dx-top__path" title={orgLabel}>
          {orgLabel} <i>/</i> app
          {view.key ? (
            <>
              <i>/</i>
              {view.key}
            </>
          ) : null}
        </span>
        <b className="dx-top__view">
          <em>{view.idx}</em> {view.ad}
        </b>
      </div>
      <div className="dx-top__r">
        {isSuspended && (
          <span className="dx-fin is-lock" data-testid="topbar-suspended-badge" style={{ color: 'var(--sig)', borderColor: 'var(--sig)' }}>
            <span>SALT OKUNUR · HESAP ASKIDA</span>
          </span>
        )}
        <span className={`dx-fin ${finance ? '' : 'is-lock'}`} title={finance ? 'Finansal maliyet görünümü açık' : 'Finansal maliyet görünümü kilitli'}>
          <i aria-hidden="true" />
          <span>{finance ? 'FİNANS AÇIK' : 'FİNANS KİLİTLİ'}</span>
        </span>
        <span className="dx-top__tv" data-testid="topbar-user" title={user ? `${user.ad} · ${user.eposta} · ${orgLabel}` : 'Aktif oturum'}>
          {user ? `${user.ad} · ${role.rol}` : '—'} · Oturum #<b>{tokenVersion}</b>
        </span>
        <Clock />
        {outboxCount > 0 && openOutbox && (
          <button
            type="button"
            className="dx-kbtn"
            onClick={openOutbox}
            aria-label={`Saha kuyruğunu aç (${outboxCount})`}
            data-testid="offline-outbox-trigger"
          >
            <span>SAHA KUYRUĞU ({outboxCount})</span>
          </button>
        )}
        {openActionCenter && (
          <button
            type="button"
            className="dx-kbtn"
            onClick={openActionCenter}
            aria-label="Aksiyon merkezini aç"
            data-testid="btn-open-action-center"
          >
            <span>AKSİYON MERKEZİ</span>
            <b data-testid="action-center-badge" style={badgeCount > 0 ? { color: 'var(--sig)' } : undefined}>
              {badgeCount}
            </b>
          </button>
        )}
        <button type="button" className="dx-kbtn" onClick={openPalette} aria-label="Komut paletini aç">
          <span>KOMUT</span>
          <kbd>⌘K</kbd>
        </button>
        {logout && (
          <button type="button" className="dx-kbtn" onClick={logout} aria-label="Güvenli çıkış" data-testid="topbar-logout">
            <span>ÇIKIŞ</span>
          </button>
        )}
      </div>
    </header>
  );
}
