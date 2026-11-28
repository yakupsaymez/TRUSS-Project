import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Tag, Switch, Forbidden } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { can, ROLES, ROLE_IDS, PERM_CATALOG, scopeAssets } from '../data/rbac.js';
import { updateUser } from '../data/api.js';
import { relTime } from '../data/format.js';

const roleTone = { SYSTEM_ADMIN: 'sig', FLEET_MANAGER: 'ok', DRIVER: 'mute' };
const mark = (rol, perm) => can({ rol }, perm);

/**
 * /app/ekip — Ekip & Yetki Matrisi. Kanonik roller: SYSTEM_ADMIN · FLEET_MANAGER · DRIVER + hasFinanceAccess.
 * aktif_mi=false → sonraki istekte 403 ACCOUNT_DISABLED · son aktif SYSTEM_ADMIN → 409 LAST_SYSTEM_ADMIN.
 */
export default function Team() {
  const { role, toast, navigate, user: me, openVehicle } = useDash();
  const ekip = useStore((s) => s.ekip);
  const assets = useStore((s) => s.assets);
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
    const r = await updateUser(role, u, p);
    toast(r);
  };

  const tryLogin = (u) => {
    if (!u.aktif_mi) {
      toast({ status: 403, code: 'ACCOUNT_DISABLED', message: `${u.ad} · aktif_mi = false · oturum reddedildi` });
      if (me?.user_id && u.user_id === me.user_id) navigate('/login?reason=disabled');
    } else {
      toast({ status: 200, code: 'OTURUM_GECERLI', message: `${u.ad} · token_version ${u.token_version} · ${u.rol}${u.finans ? ' · finans' : ''}` });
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
        {!admin && <p className="dx-lockline">FLEET_MANAGER salt-okunur görür · mutasyon → 403 · ekip.yonet yalnız SYSTEM_ADMIN</p>}
        <div className="dx-tablewrap">
          <table className="dx-table">
            <thead>
              <tr>
                <th>Kullanıcı</th>
                <th>Rol</th>
                <th>Finans</th>
                <th>aktif_mi</th>
                <th className="c-num c-h1">token_v</th>
                <th className="c-h2">Son giriş</th>
                <th className="c-act">
                  <span className="dx-sr">Eylem</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {ekip.map((u) => {
                const last = u.rol === 'SYSTEM_ADMIN' && u.aktif_mi && admins <= 1;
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
                      {admin ? (
                        <label className="dx-select dx-select--xs">
                          <span className="dx-sr">{u.ad} rolü</span>
                          <select value={u.rol} onChange={(e) => patch(u, { rol: e.target.value })}>
                            {ROLE_IDS.map((r) => (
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
                      <Switch on={u.finans} label={`${u.ad} hasFinanceAccess`} disabled={!admin || u.rol === 'SYSTEM_ADMIN'} onChange={(v) => patch(u, { finans: v })} />
                    </td>
                    <td>
                      <Switch on={u.aktif_mi} hot={!u.aktif_mi} label={`${u.ad} aktif_mi`} disabled={!admin} onChange={(v) => patch(u, { aktif_mi: v })} />
                      <small className="dx-sub">{u.aktif_mi ? 'AKTİF' : '403 ACCOUNT_DISABLED'}</small>
                    </td>
                    <td className="c-num c-h1 c-mono">{u.token_version}</td>
                    <td className="c-h2">{relTime(u.son_giris)}</td>
                    <td className="c-act">
                      {u.zimmet_plaka ? (
                        <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => openDriverAsset(u.zimmet_plaka)}>
                          {u.zimmet_plaka} →
                        </button>
                      ) : (
                        <button type="button" className={`dx-btn dx-btn--xs ${u.aktif_mi ? 'dx-btn--ghost' : 'dx-btn--sig'}`} onClick={() => tryLogin(u)}>
                          OTURUM DENE
                        </button>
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
