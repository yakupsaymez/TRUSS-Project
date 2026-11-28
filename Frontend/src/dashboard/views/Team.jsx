import { useRef, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Tag, Switch, Forbidden } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { can, ROLES, ROLE_IDS, PERM_CATALOG, scopeAssets } from '../data/rbac.js';
import { updateUser } from '../data/api.js';
import { fmtDate } from '../data/format.js';

const roleTone = { SYSTEM_ADMIN: 'sig', FLEET_MANAGER: 'ok', DRIVER: 'mute' };
const mark = (rol, perm) => can({ rol }, perm);

/**
 * /app/ekip — Ekip & Yetki Matrisi. Kanonik roller: SYSTEM_ADMIN · FLEET_MANAGER · DRIVER + hasFinanceAccess.
 * aktif_mi=false → sonraki istekte 403 ACCOUNT_DISABLED · son aktif SYSTEM_ADMIN → 409 LAST_SYSTEM_ADMIN.
 */
export default function Team() {
  const { role, toast, user: me, openVehicle } = useDash();
  const ekip = useStore((s) => s.ekip);
  const assets = useStore((s) => s.assets);
  const [busyIds, setBusyIds] = useState(() => new Set());
  const inFlightRef = useRef(new Set());
  const admin = can(role, 'ekip.yonet');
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
          meta={
            <span>
              AKTİF ZİMMET <b>{myAssets.length ? myAssets.map((a) => a.kod).join(', ') : 'BOŞTA'}</b>
            </span>
          }
        />
        <Forbidden perm="ekip.oku">
          DRIVER rolü organizasyon ekip listesini göremez (`/api/admin/users` çağrılmaz). Aktif oturum: {me ? `${me.ad} (${me.eposta})` : '—'} · Zimmetli varlık:{' '}
          {myAssets.length ? myAssets.map((a) => a.kod).join(', ') : 'Atanmadı'}.
        </Forbidden>
      </div>
    );
  }

  const patch = async (u, p) => {
    if (inFlightRef.current.has(u.id)) return;
    inFlightRef.current.add(u.id);
    setBusyIds((prev) => new Set(prev).add(u.id));
    try {
      const r = await updateUser(role, u, p);
      toast(r);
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
        serif="Üç rol, bir finans bayrağı — fazlası saldırı yüzeyidir."
        meta={
          <>
            <span>
              KULLANICI <b>{ekip.length}</b>
            </span>
            <span>
              AKTİF SYSTEM_ADMIN <b className={admins <= 1 ? 'is-sig' : ''}>{admins}</b>
            </span>
            <span>
              DONDURULMUŞ <b>{frozen}</b>
            </span>
            <span>
              MOD <b>{admin ? 'YÖNETİM' : 'SALT-OKUNUR'}</b>
            </span>
          </>
        }
      />
      <Panel code="TEAM.01" title="Hesaplar" sub="PUT /api/admin/users/:id/role · permissions · PATCH status · token_version++" bodyClass="dx-pb--flush">
        {!admin && <p className="dx-lockline">ekip.yonet yetkisi kapalı · tablo salt-okunur modda</p>}
        <div className="dx-tablewrap">
          <table className="dx-table">
            <thead>
              <tr>
                <th>Kullanıcı</th>
                <th>Rol</th>
                <th>Finans</th>
                <th>aktif_mi</th>
                <th className="c-num c-h1">token_v</th>
                <th className="c-h2">Kayıt tarihi</th>
                <th className="c-act">
                  <span className="dx-sr">Zimmet</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {ekip.map((u) => {
                const last = u.rol === 'SYSTEM_ADMIN' && u.aktif_mi && admins <= 1;
                const rowBusy = busyIds.has(u.id);
                const lockedTarget = !admin || (role.rol !== 'SYSTEM_ADMIN' && u.rol === 'SYSTEM_ADMIN');
                const assignableRoles = role.rol === 'SYSTEM_ADMIN' ? ROLE_IDS : ROLE_IDS.filter((r) => r !== 'SYSTEM_ADMIN');
                return (
                  <tr key={u.id} className={`${u.aktif_mi ? '' : 'is-arch'} ${me?.id === u.id ? 'is-me' : ''}`}>
                    <td>
                      <span className="dx-cell-id">
                        <b>
                          {u.ad} {me?.id === u.id && <Tag tone="ok">SİZ</Tag>}
                        </b>
                        <small>
                          {u.id} · {u.eposta}
                          {u.rol === 'DRIVER' ? ` · ${u.zimmet_plaka ? `${u.zimmet_plaka} zimmetinde` : 'BOŞTA'}` : ''}
                        </small>
                      </span>
                    </td>
                    <td>
                      {!lockedTarget && me?.id !== u.id ? (
                        <label className="dx-select dx-select--xs">
                          <span className="dx-sr">{u.ad} rolü</span>
                          <select value={u.rol} disabled={rowBusy} onChange={(e) => patch(u, { rol: e.target.value })}>
                            {assignableRoles.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <Tag tone={roleTone[u.rol]}>{u.rol}</Tag>
                      )}
                      {last && <small className="dx-sub is-sig">409 LAST_SYSTEM_ADMIN korumalı</small>}
                    </td>
                    <td>
                      <Switch on={u.finans} label={`${u.ad} hasFinanceAccess`} disabled={rowBusy || lockedTarget || u.rol === 'SYSTEM_ADMIN' || me?.id === u.id} onChange={(v) => patch(u, { finans: v })} />
                    </td>
                    <td>
                      <Switch on={u.aktif_mi} hot={!u.aktif_mi} label={`${u.ad} aktif_mi`} disabled={rowBusy || lockedTarget} onChange={(v) => patch(u, { aktif_mi: v })} />
                      <small className="dx-sub">{u.aktif_mi ? 'AKTİF' : '403 ACCOUNT_DISABLED'}</small>
                    </td>
                    <td className="c-num c-h1 c-mono">{u.token_version}</td>
                    <td className="c-h2">{u.kayit_tarihi ? fmtDate(u.kayit_tarihi) : '—'}</td>
                    <td className="c-act">
                      {u.zimmet_plaka ? (
                        <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => openDriverAsset(u.zimmet_plaka)}>
                          {u.zimmet_plaka} →
                        </button>
                      ) : (
                        <span className="dx-dim">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!ekip.length && (
                <tr>
                  <td colSpan={7} className="dx-empty">
                    Organizasyonda kayıtlı kullanıcı yok.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel code="TEAM.02" title="Yetki Matrisi" sub="Rol → izin · finans rolden bağımsız bayraktır (hasFinanceAccess)" bodyClass="dx-pb--flush">
        <div className="dx-tablewrap">
          <table className="dx-table dx-matrix">
            <thead>
              <tr>
                <th>İzin</th>
                {ROLES.map((r) => (
                  <th key={r.rol} className={`c-ctr ${role.rol === r.rol ? 'is-on' : ''}`}>
                    {r.etiket}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERM_CATALOG.map(([p, l]) => (
                <tr key={p}>
                  <td>
                    <span className="dx-cell-id">
                      <b>{l}</b>
                      <small className="c-mono">{p}</small>
                    </span>
                  </td>
                  {ROLES.map((r) => (
                    <td key={r.rol} className={`c-ctr ${role.rol === r.rol ? 'is-on' : ''}`}>
                      <i className={`dx-perm ${mark(r.rol, p) ? 'is-yes' : ''}`}>{mark(r.rol, p) ? '■' : '·'}</i>
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td>
                  <span className="dx-cell-id">
                    <b>Maliyet alanları (TL)</b>
                    <small className="c-mono">hasFinanceAccess</small>
                  </span>
                </td>
                {ROLES.map((r) => (
                  <td key={r.rol} className={`c-ctr ${role.rol === r.rol ? 'is-on' : ''}`}>
                    <i className="dx-perm is-flag">BAYRAK</i>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
