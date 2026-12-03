import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import useAuthStore from '@/store/useAuthStore';
import { useDash, VIEWS } from '../shell/context.js';
import { Panel, ViewHead, Copy, Field, Switch, Tag } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { can, PERM_CATALOG } from '../data/rbac.js';
import { updateOrg } from '../data/api.js';
import { updateMyProfileLive, changeMyPasswordLive } from '../data/useCommandMutations.js';

const LazySettingsBudgetSection = lazy(() => import('./settings/SettingsBudgetSection.jsx'));
const LazySettingsNotifMatrix = lazy(() => import('./settings/SettingsNotifMatrix.jsx'));
const LazySettingsAuditTrailSection = lazy(() => import('./settings/SettingsAuditTrailSection.jsx'));
const LazySettingsKvkkDeleteCard = lazy(() => import('./settings/SettingsKvkkDeleteCard.jsx'));

const TOKENS = [
  ['--bg', '#0b0b0a', 'WebGL şasi zemini'],
  ['--fig-bg', 'rgba(12, 12, 11, 0.8)', 'FIG.02 panel malzemesi'],
  ['--ck-bg', 'rgba(10, 10, 9, 0.88)', 'Cockpit üst/ray yüzeyi'],
  ['--sig', '#ff5b14', 'sodyum sinyal · %15'],
];
const SCOPE = {
  SYSTEM_ADMIN: 'Tüm ekranlar · yazma + ekip/organizasyon/denetim yönetimi',
  FLEET_MANAGER: 'Filo, sürücü, arşiv ve iş emri yönetimi · kurum profili salt-okunur',
  DRIVER: 'Yalnız zimmetli varlıklar, sayaç, iş emri bildirimi ve destek talepleri',
};

export default function Settings() {
  const { role, finance, toast, go, navigate, user, openTelematics } = useDash();
  const authUser = useAuthStore((s) => s.user);
  const org = useStore((s) => s.org);
  const tokenVersion = useStore((s) => s.tokenVersion);
  const isSystemAdmin = (authUser?.role || user?.rol || role.rol) === 'SYSTEM_ADMIN';
  const canOrg = isSystemAdmin && can(role, 'org.yonet');
  const canBudget = can(role, 'finans') && (role.rol === 'SYSTEM_ADMIN' || role.rol === 'FLEET_MANAGER');
  const y = role.yetkiler && typeof role.yetkiler === 'object' ? role.yetkiler : {};
  const canTelematics = isSystemAdmin || (role.rol === 'FLEET_MANAGER' && (y.envanter !== false || y.bakim !== false || y.yakit !== false));

  const [prof, setProf] = useState({
    ad_soyad: authUser?.ad_soyad || user?.ad || '',
    telefon: authUser?.telefon || '',
    eposta: authUser?.email || user?.eposta || '',
    email_bildirim_aktif: authUser?.email_bildirim_aktif !== false,
    sms_bildirim_aktif: authUser?.sms_bildirim_aktif !== false,
  });
  const [pwd, setPwd] = useState({ mevcut_sifre: '', yeni_sifre: '' });
  const [orgForm, setOrgForm] = useState({
    unvan: org.unvan || '',
    vergi_no: org.vergi_no || '',
    fatura_eposta: org.fatura_eposta || '',
    adres: org.adres || '',
  });
  const [orgBanner, setOrgBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const profDirtyRef = useRef(false);
  const profUidRef = useRef(authUser?.user_id ?? null);
  const orgDirtyRef = useRef(false);
  const orgKodRef = useRef(org.kod);

  useEffect(() => {
    if (!authUser) return;
    if (profUidRef.current !== authUser.user_id) {
      profUidRef.current = authUser.user_id;
      profDirtyRef.current = false;
    }
    if (profDirtyRef.current) return;
    setProf({
      ad_soyad: authUser.ad_soyad || '',
      telefon: authUser.telefon || '',
      eposta: authUser.email || '',
      email_bildirim_aktif: authUser.email_bildirim_aktif !== false,
      sms_bildirim_aktif: authUser.sms_bildirim_aktif !== false,
    });
  }, [authUser?.user_id, authUser?.ad_soyad, authUser?.telefon, authUser?.email, authUser?.email_bildirim_aktif, authUser?.sms_bildirim_aktif]);

  useEffect(() => {
    if (orgKodRef.current !== org.kod) {
      orgKodRef.current = org.kod;
      orgDirtyRef.current = false;
    }
    if (orgDirtyRef.current) return;
    setOrgForm({
      unvan: org.unvan || '',
      vergi_no: org.vergi_no || '',
      fatura_eposta: org.fatura_eposta || '',
      adres: org.adres || '',
    });
  }, [org.kod, org.unvan, org.vergi_no, org.fatura_eposta, org.adres]);

  const setProfField = (key, val) => {
    profDirtyRef.current = true;
    setProf((x) => ({ ...x, [key]: val }));
  };

  const saveProfile = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const r = await updateMyProfileLive({
      ad_soyad: prof.ad_soyad,
      telefon: prof.telefon,
      email_bildirim_aktif: prof.email_bildirim_aktif,
      sms_bildirim_aktif: prof.sms_bildirim_aktif,
    });
    setBusy(false);
    if (r.ok) profDirtyRef.current = false;
    toast(r);
  };

  const savePassword = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const r = await changeMyPasswordLive(pwd);
    setBusy(false);
    toast(r);
    if (r.ok) setPwd({ mevcut_sifre: '', yeni_sifre: '' });
  };

  const saveOrg = async (e) => {
    e.preventDefault();
    if (!canOrg || busy) return;
    setBusy(true);
    setOrgBanner(null);
    const r = await updateOrg(role, orgForm);
    setBusy(false);
    if (r.ok) orgDirtyRef.current = false;
    setOrgBanner(r);
    toast(r);
  };

  const setOrgField = (key, val) => {
    orgDirtyRef.current = true;
    setOrgForm((x) => ({ ...x, [key]: val }));
  };

  const activeRoleLabel = {
    SYSTEM_ADMIN: 'Sistem Yöneticisi',
    FLEET_MANAGER: 'Filo Yöneticisi',
    DRIVER: 'Sürücü / Operatör',
  }[role.rol] || role.etiket;
  const planLabel = !org.plan_tipi || org.plan_tipi === 'ENTERPRISE' || org.plan_tipi === 'KURUMSAL' ? 'Kurumsal Paket' : org.plan_tipi;
  const tzLabel = !org.saat_dilimi || org.saat_dilimi === 'Europe/Istanbul' || String(org.saat_dilimi).includes('Istanbul') ? 'İstanbul · UTC+3' : org.saat_dilimi;

  return (
    <div className="dx-view db-view">
      <ViewHead
        idx="09"
        kicker="AYARLAR · DENETÇİ"
        title="Ayarlar & Yetki Denetçisi"
        serif="Kimlik, bildirim kanalları ve yetki — hepsi tek bir kaynak tablodan."
        meta={<><span>ORG <b>{org.kod}</b></span><span>OTURUM <b>{prof.eposta || user?.eposta || '—'} · Sürüm #{tokenVersion}</b></span></>}
      />
      <div className="dx-grid2">
        <Panel code="SET.01" title="Canlı Kullanıcı Profili & Bildirimler" sub="Kişisel iletişim bilgileri ve bildirim kanalları">
          <form className="dx-woform" onSubmit={saveProfile} noValidate>
            <Field label="Ad Soyad"><input name="ad_soyad" value={prof.ad_soyad} onChange={(e) => setProfField('ad_soyad', e.target.value)} /></Field>
            <Field label="Telefon"><input name="telefon" value={prof.telefon} placeholder="+90 5xx xxx xx xx" onChange={(e) => setProfField('telefon', e.target.value)} /></Field>
            <Field label="Kurumsal E-posta (Oturum Kilitli)" className="is-span"><input value={prof.eposta} readOnly /></Field>
            <div className="dx-field is-span">
              <span className="dx-field__l">Bildirim Kanalları (E-posta / SMS)</span>
              <div className="dx-chips" style={{ alignItems: 'center' }}>
                <Switch on={prof.email_bildirim_aktif} label="E-posta bildirimi" onChange={(v) => setProfField('email_bildirim_aktif', v)} />
                <Switch
                  on={Boolean(authUser?.sms_gateway_ready) && prof.sms_bildirim_aktif}
                  disabled={!authUser?.sms_gateway_ready}
                  label={authUser?.sms_gateway_ready ? 'SMS bildirimi' : 'SMS Ağ Geçidi Tanımlı Değil (Pasif)'}
                  onChange={(v) => authUser?.sms_gateway_ready && setProfField('sms_bildirim_aktif', v)}
                />
                {!authUser?.sms_gateway_ready && <Tag tone="mute">SMS Ağ Geçidi Tanımlı Değil (Pasif)</Tag>}
              </div>
            </div>
            <div className="dx-woform__a is-span"><button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="save-profile-btn">PROFİLİ KAYDET ↵</button></div>
          </form>
        </Panel>
        <div className="dx-stack">
          <Panel
            code="SET.02"
            title="Parola & Oturum Güvenliği"
            sub="Parola yenileme ve aktif oturum anahtarlarını geçersiz kılma"
            actions={isSystemAdmin ? <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => window.dispatchEvent(new CustomEvent('truss:step-up-open', { detail: { scope: 'manual.elevate' } }))} data-testid="stepup-open-trigger">2FA OTURUM YÜKSELT</button> : null}
          >
            <form className="dx-woform" onSubmit={savePassword} noValidate>
              <Field label="Mevcut Parola"><input type="password" value={pwd.mevcut_sifre} autoComplete="current-password" onChange={(e) => setPwd((x) => ({ ...x, mevcut_sifre: e.target.value }))} /></Field>
              <Field label="Yeni Parola (en az 6 karakter)"><input type="password" value={pwd.yeni_sifre} autoComplete="new-password" onChange={(e) => setPwd((x) => ({ ...x, yeni_sifre: e.target.value }))} /></Field>
              <div className="dx-woform__a is-span"><button type="submit" className="dx-btn dx-btn--line" disabled={busy || pwd.mevcut_sifre.length < 1 || pwd.yeni_sifre.length < 6}>PAROLAYI GÜNCELLE ↵</button></div>
            </form>
          </Panel>
          <Panel code="SET.02B" title="Atmosfer & Oturum Mührü" sub="Görsel arayüz katmanı ve rol tabanlı erişim özeti">
            <p className="dx-axcap">Aktif rol: <Tag tone="sig">{activeRoleLabel}</Tag> · Kapsam: <b>{SCOPE[role.rol]}</b> · Maliyet: <b>{finance ? 'açık' : '₺ ••••·•• // FİNANS KİLİTLİ'}</b></p>
            <ul className="dx-swatches">{TOKENS.map(([k, hex, l]) => (<li key={k}><i style={{ background: `var(${k})` }} /><code>{k}</code><b>{hex}</b><small>{l}</small></li>))}</ul>
          </Panel>
        </div>
      </div>

      <Suspense fallback={null}><LazySettingsNotifMatrix /></Suspense>

      <Panel code="SET.04" title="Yetki Denetçisi" sub={`${activeRoleLabel} · Finansal görünürlük: ${finance ? 'Açık' : 'Maskeli'}`} bodyClass="dx-pb--flush">
        <ul className="dx-audit">
          {PERM_CATALOG.map(([p, l]) => (<li key={p} className={can(role, p) ? 'is-yes' : 'is-no'}><i aria-hidden="true">{can(role, p) ? '■' : '□'}</i><b>{l}</b><code>{can(role, p) ? 'AÇIK' : 'KİLİTLİ'}</code><span>{can(role, p) ? '200' : '403'}</span></li>))}
          <li className={finance ? 'is-yes' : 'is-no'}><i aria-hidden="true">{finance ? '■' : '□'}</i><b>Maliyet alanları (grafik · tablo · CSV)</b><code>{finance ? 'AÇIK' : 'MASKE'}</code><span>{finance ? 'TL' : 'MASKE'}</span></li>
        </ul>
      </Panel>

      <div className="dx-grid2">
        <Panel code="SET.06" title="Organizasyon & Kurumsal Fatura Profili" sub={`Kurumsal fatura ve tebligat bilgileri · ${canOrg ? 'Düzenlenebilir' : 'Salt okunur (Sistem Yöneticisi)'}`}>
          {orgBanner && (
            <div className="dx-panel fig" role="status" style={{ marginBottom: 12 }} data-testid="org-profile-banner">
              <div className="dx-pb"><p className={`dx-verdict ${orgBanner.ok ? 'is-ok' : 'is-err'}`}><b>{orgBanner.status} · {orgBanner.code}</b> {orgBanner.message}</p></div>
            </div>
          )}
          <form className="dx-woform" onSubmit={saveOrg} noValidate>
            <Field label="Ticari Ünvan" className="is-span"><input name="org_unvan" value={orgForm.unvan} readOnly={!canOrg} disabled={!canOrg || busy} onChange={(e) => setOrgField('unvan', e.target.value)} /></Field>
            <Field label="Vergi Kimlik No (10–11 hane)"><input name="org_vergi_no" value={orgForm.vergi_no} readOnly={!canOrg} disabled={!canOrg || busy} onChange={(e) => setOrgField('vergi_no', e.target.value)} /></Field>
            <Field label="Kurumsal Fatura E-postası"><input name="org_fatura_eposta" type="email" value={orgForm.fatura_eposta} placeholder="fatura@kurum-alan-adi.tr" readOnly={!canOrg} disabled={!canOrg || busy} onChange={(e) => setOrgField('fatura_eposta', e.target.value)} data-testid="input-org-billing-email" /></Field>
            <Field label="Merkez ve Tebligat Adresi" className="is-span"><input name="org_adres" value={orgForm.adres} placeholder="İl / ilçe / açık kurumsal tebligat adresi…" readOnly={!canOrg} disabled={!canOrg || busy} onChange={(e) => setOrgField('adres', e.target.value)} data-testid="input-org-address" /></Field>
            <Field label="Hizmet Paketi"><input value={planLabel} readOnly disabled /></Field>
            <Field label="Saat Dilimi"><input value={tzLabel} readOnly disabled /></Field>
            {canOrg && (<div className="dx-woform__a is-span"><button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="save-org-btn">KURUMU KAYDET ↵</button></div>)}
          </form>
          <ul className="dx-routes">{VIEWS.slice(0, 5).map((v) => (<li key={v.idx}><button type="button" className="dx-linkbtn" onClick={() => go(v.key)}><b>{v.idx}</b> {v.kisa}</button></li>))}</ul>
        </Panel>
        <div className="dx-stack">
          <Panel code="SET.05" title="KVKK · 6698" sub="6698 KVKK Md. 7 / Md. 12 · Kurumsal Veri Sorumlusu Künyesi" actions={<button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => navigate('/kvkk')}>YASAL METİNLER →</button>}>
            <dl className="dx-kunye" data-testid="settings-kvkk-kunye">
              {[
                ['Veri Sorumlusu', org.unvan || 'Tanımlanmadı'],
                ['Vergi Kimlik No', org.vergi_no || 'Tanımlanmadı'],
                ['Kurumsal E-posta', org.fatura_eposta || 'Tanımlanmadı'],
                ['Tebligat Adresi', org.adres || 'Tanımlanmadı'],
                ['KVKK Uyum Durumu', '6698 KVKK Md. 7 Silme/Anonimleştirme & Md. 12 Kiracı İzolasyonu Aktif'],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>
                    <span>{v}</span>
                    {v !== 'Tanımlanmadı' && <Copy text={v} label={`${k} kopyala`} />}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="dx-axcap">6698 KVKK Md. 7 saklama/anonimleştirme, Md. 11 ilgili kişi başvuru hakları ve Md. 12 kiracı bazlı veri izolasyonu güvenliği uygulanır.</p>
          </Panel>
          {canBudget && (<Suspense fallback={null}><LazySettingsBudgetSection /></Suspense>)}
        </div>
      </div>

      {canTelematics && (
        <Panel
          code="SET.07"
          title="Salt-Yazılım Telematik & GPS Köprüsü"
          sub="Arvento · Trio Mobil · Mobiliz · İmzalı Webhook & Toplu JSON/CSV Senkronizasyonu"
          actions={<button type="button" className="dx-btn dx-btn--xs dx-btn--solid" onClick={openTelematics} data-testid="settings-telematics-btn">TELEMATİK &amp; GPS KÖPRÜSÜ</button>}
        >
          <p className="dx-axcap">Dış GPS sağlayıcılarından gelen KM / SMH sayaç ve saha koordinatı paketlerini atomik işlem izolasyonu ve geçersiz koordinat kalkanıyla envantere aktarır.</p>
        </Panel>
      )}
      {isSystemAdmin && (<Suspense fallback={null}><LazySettingsAuditTrailSection /></Suspense>)}
      <Suspense fallback={null}><LazySettingsKvkkDeleteCard /></Suspense>
    </div>
  );
}
