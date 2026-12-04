import { lazy, Suspense, useRef, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Tag, Switch, Forbidden } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { can, ROLES, ROLE_IDS, PERM_CATALOG, scopeAssets } from '../data/rbac.js';
import { updateUser } from '../data/api.js';
import { fmtDate } from '../data/format.js';

const LazyTeamUserCreateDrawer = lazy(() => import('../components/drawers/TeamUserCreateDrawer.jsx'));
const LazyTeamPasswordResetModal = lazy(() => import('../components/drawers/TeamPasswordResetModal.jsx'));
const LazyTeamPermissionsDrawer = lazy(() => import('../components/drawers/TeamPermissionsDrawer.jsx'));
const LazyTeamCredentialCardBanner = lazy(() => import('../components/drawers/TeamCredentialCardBanner.jsx'));

const roleTone = { SYSTEM_ADMIN: 'sig', FLEET_MANAGER: 'ok', DRIVER: 'mute' };
const PERM_BADGES = [['yakit', 'YKT'], ['bakim', 'BKM'], ['finans', 'FİN'], ['zimmet', 'ZİM'], ['envanter', 'ENV'], ['ekip', 'EKP']];
const mark = (rol, perm) => can({ rol }, perm);
const hasUserPerm = (u, k) => (k === 'finans' ? Boolean(u.finans || u.yetkiler?.finans) : u.yetkiler?.[k] !== false);

/** /app/ekip — Ekip & 6'lı Granüler Yetki Matrisi (ADD-14 · ADD-15 · ADD-16). */
export default function Team() {
  const { role, toast, user: me, openVehicle } = useDash();
  const ekip = useStore((s) => s.ekip);
  const assets = useStore((s) => s.assets);
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [createOpen, setCreateOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState(null);
  const [permTarget, setPermTarget] = useState(null);
  const [credCard, setCredCard] = useState(null);
  const inFlightRef = useRef(new Set());
  const admin = can(role, 'ekip.yonet');
  const isSysAdmin = role.rol === 'SYSTEM_ADMIN';
  const admins = ekip.filter((u) => u.rol === 'SYSTEM_ADMIN' && u.aktif_mi).length;
  const frozen = ekip.filter((u) => !u.aktif_mi).length;

  if (!can(role, 'ekip.oku')) {
    const myAssets = scopeAssets(role, assets);
    return (
      <div className="dx-view">
        <ViewHead
          idx="07"
          kicker="EKİP · ZİMMET KAPSAMI"
          title="Ekip & Yetki Matrisi"
          serif="Yetki matrisi yalnız yönetim rollerine açıktır; sürücü oturumu kendi zimmet kapsamıyla sınırlıdır."
          meta={<span>AKTİF ZİMMET <b>{myAssets.length ? myAssets.map((a) => a.kod).join(', ') : 'BOŞTA'}</b></span>}
        />
        <Forbidden perm="ekip.oku">
          Sürücü / Operatör rolü organizasyon ekip listesini görüntüleyemez. Aktif oturum: {me ? `${me.ad} (${me.eposta})` : '—'} · Zimmetli varlık:{' '}
          {myAssets.length ? myAssets.map((a) => a.kod).join(', ') : 'Atanmadı'}.
        </Forbidden>
      </div>
    );
  }

  const ROLE_LABEL = {
    SYSTEM_ADMIN: 'Sistem Yöneticisi',
    FLEET_MANAGER: 'Filo Yöneticisi',
    DRIVER: 'Sürücü / Operatör',
  };

  const patch = async (u, p) => {
    if (inFlightRef.current.has(u.id)) return;
    inFlightRef.current.add(u.id);
    setBusyIds((prev) => new Set(prev).add(u.id));
    try {
      toast(await updateUser(role, u, p));
    } finally {
      inFlightRef.current.delete(u.id);
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(u.id);
        return next;
      });
    }
  };

  const openDriverAsset = (plaka) => {
    const found = assets.find((a) => a.kod === plaka || a.plaka === plaka);
    if (found) openVehicle(found.id, { tab: 'zimmet' });
  };

  return (
    <div className="dx-view">
      <ViewHead
        idx="07"
        kicker="EKİP · YETKİ"
        title="Ekip & Yetki Matrisi"
        serif="Üç rol, altı granüler yetki bayrağı — fazlası saldırı yüzeyidir."
        meta={
          <>
            <span>KULLANICI <b>{ekip.length}</b></span>
            <span>AKTİF SİSTEM YÖNETİCİSİ <b className={admins <= 1 ? 'is-sig' : ''}>{admins}</b></span>
            <span>DONDURULMUŞ <b>{frozen}</b></span>
            <span>MOD <b>{admin ? 'YÖNETİM' : 'SALT-OKUNUR'}</b></span>
          </>
        }
      />
      {credCard && <Suspense fallback={null}><LazyTeamCredentialCardBanner credential={credCard} orgName={me?.org_unvan} onDismiss={() => setCredCard(null)} /></Suspense>}
      <Panel
        code="TEAM.01"
        title="Hesaplar"
        sub="Kurumsal kullanıcı hesapları, rol atamaları, modül izinleri ve oturum güvenliği"
        bodyClass="dx-pb--flush"
        actions={
          <span className="dx-chips">
            <button type="button" className="dx-btn" data-testid="btn-open-operator-scorecard" onClick={() => window.dispatchEvent(new CustomEvent('truss:open-operator-scorecard', { detail: {} }))}>OPERATÖR KARNELERİ</button>
            {admin ? (
              <button type="button" className="dx-btn dx-btn--solid dx-btn--xs" onClick={() => setCreateOpen(true)} data-testid="btn-open-user-create">
                + YENİ SÜRÜCÜ / KULLANICI
              </button>
            ) : null}
          </span>
        }
      >
        {!admin && <p className="dx-lockline">Ekip yönetim yetkisi kapalı · tablo salt-okunur modda</p>}
        <div className="dx-tablewrap">
          <table className="dx-table">
            <thead>
              <tr>
                <th>Kullanıcı</th>
                <th>Rol</th>
                <th>Yetkiler (6)</th>
                <th>Hesap Durumu</th>
                <th className="c-num c-h1">Oturum Sürümü</th>
                <th className="c-h2">Kayıt tarihi</th>
                <th className="c-act"><span className="dx-sr">Eylem</span></th>
              </tr>
            </thead>
            <tbody>
              {ekip.map((u) => {
                const last = u.rol === 'SYSTEM_ADMIN' && u.aktif_mi && admins <= 1;
                const rowBusy = busyIds.has(u.id);
                const isSelf = me?.id === u.id;
                const isAnon = Boolean(u.eposta?.endsWith('@anon.truss.local'));
                const lockedTarget = !admin || (!isSysAdmin && u.rol === 'SYSTEM_ADMIN');
                const assignableRoles = isSysAdmin ? ROLE_IDS : ROLE_IDS.filter((r) => r !== 'SYSTEM_ADMIN');
                const canResetPwd = !lockedTarget && !isSelf && u.aktif_mi && !isAnon;
                const canEditPerms = admin && u.rol === 'FLEET_MANAGER' && !isSelf && u.aktif_mi && !isAnon;
                const statusDisabled = rowBusy || lockedTarget || isAnon || (isSelf && !last);
                return (
                  <tr key={u.id} className={`${u.aktif_mi ? '' : 'is-arch'} ${isSelf ? 'is-me' : ''}`}>
                    <td>
                      <span className="dx-cell-id">
                        <b>{u.ad} {isSelf && <Tag tone="ok">SİZ</Tag>} {isAnon && <Tag tone="line">KVKK ANONİM</Tag>}</b>
                        <small>
                          {u.id} · {u.eposta}
                          {u.rol === 'DRIVER' ? ` · ${u.zimmet_plaka ? `${u.zimmet_plaka} zimmetinde` : 'BOŞTA'}` : ''}
                        </small>
                      </span>
                    </td>
                    <td>
                      {!lockedTarget && !isSelf ? (
                        <label className="dx-select dx-select--xs">
                          <span className="dx-sr">{u.ad} rolü</span>
                          <select value={u.rol} disabled={rowBusy || isAnon} onChange={(e) => patch(u, { rol: e.target.value })}>
                            {assignableRoles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r] || r}</option>)}
                          </select>
                        </label>
                      ) : (
                        <Tag tone={roleTone[u.rol]}>{ROLE_LABEL[u.rol] || u.rol}</Tag>
                      )}
                      {last && <small className="dx-sub is-sig">409 LAST_SYSTEM_ADMIN korumalı</small>}
                    </td>
                    <td>
                      {u.rol === 'SYSTEM_ADMIN' ? (
                        <Tag tone="sig">TAM YETKİ · 6/6</Tag>
                      ) : u.rol === 'DRIVER' ? (
                        <Tag tone="mute">ZİMMET KAPSAMI</Tag>
                      ) : (
                        <span className="dx-chips" style={{ alignItems: 'center' }}>
                          {PERM_BADGES.map(([k, lbl]) => (
                            <Tag key={k} tone={hasUserPerm(u, k) ? 'ok' : 'line'}>{lbl}</Tag>
                          ))}
                          {canEditPerms && (
                            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={rowBusy || isAnon} onClick={() => setPermTarget(u)} data-testid="btn-open-user-permissions">
                              YETKİLER (6)
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                    <td>
                      <Switch on={u.aktif_mi} hot={!u.aktif_mi} label={`${u.ad} aktif_mi`} disabled={statusDisabled} onChange={(v) => patch(u, { aktif_mi: v })} />
                      <small className="dx-sub">{isAnon ? '409 ACCOUNT_ANONYMIZED' : u.aktif_mi ? 'AKTİF' : '403 ACCOUNT_DISABLED'}</small>
                    </td>
                    <td className="c-num c-h1 c-mono">{u.token_version}</td>
                    <td className="c-h2">{u.kayit_tarihi ? fmtDate(u.kayit_tarihi) : '—'}</td>
                    <td className="c-act">
                      <span className="dx-chips" style={{ justifyContent: 'flex-end' }}>
                        {u.rol === 'DRIVER' && (
                          <button type="button" className="dx-btn dx-btn--xs dx-btn--line" data-testid="btn-row-operator-scorecard" onClick={() => window.dispatchEvent(new CustomEvent('truss:open-operator-scorecard', { detail: { userId: u.user_id } }))}>
                            KARNE
                          </button>
                        )}
                        {u.zimmet_plaka && (
                          <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => openDriverAsset(u.zimmet_plaka)}>
                            {u.zimmet_plaka} →
                          </button>
                        )}
                        {canResetPwd && (
                          <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={rowBusy} onClick={() => setResetTarget(u)} data-testid="btn-open-password-reset">
                            PAROLA SIFIRLA
                          </button>
                        )}
                        {u.rol !== 'DRIVER' && !u.zimmet_plaka && !canResetPwd && <span className="dx-dim">—</span>}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {!ekip.length && <tr><td colSpan={7} className="dx-empty">Organizasyonda kayıtlı kullanıcı yok.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel code="TEAM.02" title="Yetki Matrisi" sub="Rol bazlı erişim matrisi · Finans erişimi rolden bağımsız yetki bayrağıdır" bodyClass="dx-pb--flush">
        <div className="dx-tablewrap">
          <table className="dx-table dx-matrix">
            <thead>
              <tr>
                <th>İzin</th>
                {ROLES.map((r) => <th key={r.rol} className={`c-ctr ${role.rol === r.rol ? 'is-on' : ''}`}>{ROLE_LABEL[r.rol] || r.etiket}</th>)}
              </tr>
            </thead>
            <tbody>
              {PERM_CATALOG.map(([p, l]) => (
                <tr key={p}>
                  <td><span className="dx-cell-id"><b>{l}</b></span></td>
                  {ROLES.map((r) => (
                    <td key={r.rol} className={`c-ctr ${role.rol === r.rol ? 'is-on' : ''}`}>
                      <i className={`dx-perm ${mark(r.rol, p) ? 'is-yes' : ''}`}>{mark(r.rol, p) ? '■' : '·'}</i>
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td><span className="dx-cell-id"><b>Maliyet alanları (TL)</b><small>Finansal görünürlük yetkisi</small></span></td>
                {ROLES.map((r) => <td key={r.rol} className={`c-ctr ${role.rol === r.rol ? 'is-on' : ''}`}><i className="dx-perm is-flag">BAYRAK</i></td>)}
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>
      {createOpen && <Suspense fallback={null}><LazyTeamUserCreateDrawer open={createOpen} onCreated={setCredCard} onClose={() => setCreateOpen(false)} /></Suspense>}
      {resetTarget && <Suspense fallback={null}><LazyTeamPasswordResetModal targetUser={resetTarget} open={Boolean(resetTarget)} onReset={setCredCard} onClose={() => setResetTarget(null)} /></Suspense>}
      {permTarget && <Suspense fallback={null}><LazyTeamPermissionsDrawer targetUser={permTarget} open={Boolean(permTarget)} onClose={() => setPermTarget(null)} /></Suspense>}
    </div>
  );
}
