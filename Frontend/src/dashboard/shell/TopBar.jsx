import { useEffect, useState } from 'react';
import Mark from '../../components/Mark.jsx';
import { useDash } from './context.js';
import { ThemeIcon } from './Shell.jsx';
import { ROLES } from '../data/rbac.js';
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

/** Canlı simülatör: kanonik rol (SYSTEM_ADMIN / FLEET_MANAGER / DRIVER) + bağımsız hasFinanceAccess anahtarı. */
export function RoleSim({ wide = false }) {
  const { roleId, setRoleId, finance, setFinance } = useDash();
  return (
    <div className={`dx-sim ${wide ? 'is-wide' : ''}`}>
      <span className="dx-sim__l">
        ROL · YETKİ
        <br />
        SİMÜLATÖRÜ
      </span>
      <div className="dx-sim__track" role="radiogroup" aria-label="Rol simülatörü">
        {ROLES.map((r) => (
          <button key={r.rol} type="button" role="radio" aria-checked={roleId === r.rol} className={`dx-sim__b ${roleId === r.rol ? 'is-on' : ''}`} onClick={() => setRoleId(r.rol)}>
            <b>{wide ? r.etiket : r.kisa}</b>
            <small>{r.alt}</small>
          </button>
        ))}
      </div>
      <button type="button" role="switch" aria-checked={finance} className={`dx-sim__fin ${finance ? 'is-on' : 'is-lock'}`} onClick={() => setFinance(!finance)} title="hasFinanceAccess">
        <i aria-hidden="true" />
        <span>
          <b>finans</b>
          <small>{finance ? 'hasFinanceAccess' : 'KİLİTLİ'}</small>
        </span>
      </button>
    </div>
  );
}

/** Üst enstrüman çubuğu: konum, canlı rol/finans simülatörü, finans kilidi, token_version, UTC+3 saat. */
export default function TopBar() {
  const { view, finance, openPalette, toggleTheme, theme, user } = useDash();
  const tokenVersion = useStore((s) => s.tokenVersion);
  const org = useStore((s) => s.org);
  return (
    <header className="dx-top">
      <div className="dx-top__crumb">
        <span className="dx-top__mark" aria-hidden="true">
          <Mark size={12} />
        </span>
        <span className="dx-top__path">
          {org.kod} <i>/</i> app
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
      <RoleSim />
      <div className="dx-top__r">
        <span className={`dx-fin ${finance ? '' : 'is-lock'}`} title={`hasFinanceAccess = ${finance}`}>
          <i aria-hidden="true" />
          <span>{finance ? 'FİNANS AÇIK' : 'FİNANS KİLİTLİ'}</span>
        </span>
        <span className="dx-top__tv" title={user ? `${user.ad} · ${user.eposta}` : 'Rol değişimi oturumu yeniden imzalar'}>
          {user ? user.id : '—'} · token_v <b>{tokenVersion}</b>
        </span>
        <Clock />
        <button type="button" className="dx-kbtn" onClick={openPalette} aria-label="Komut paletini aç">
          <span>KOMUT</span>
          <kbd>⌘K</kbd>
        </button>
        <button type="button" className="dx-iconbtn" onClick={toggleTheme} aria-label={theme === 'night' ? 'Teknik ozalit gündüz moduna geç' : 'Gece şantiyesi moduna geç'} title={theme === 'night' ? 'Ozalit (gündüz)' : 'Gece şantiyesi'}>
          <ThemeIcon theme={theme} />
        </button>
      </div>
    </header>
  );
}
