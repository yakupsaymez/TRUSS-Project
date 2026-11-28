import { useEffect, useState } from 'react';
import api from '@/services/api';
import { useDash, VIEWS } from '../shell/context.js';
import { Panel, ViewHead, Copy, Field, Switch } from '../shell/ui.jsx';
import { RoleSim } from '../shell/TopBar.jsx';
import { useStore } from '../data/store.js';
import { can, PERM_CATALOG } from '../data/rbac.js';
import { updateOrg } from '../data/api.js';
import { updateMyProfileLive, changeMyPasswordLive } from '../data/useCommandMutations.js';

const TOKENS = [
  ['--bg', '#0b0b0a', 'WebGL şasi zemini'],
  ['--fig-bg', 'rgba(12, 12, 11, 0.8)', 'FIG.02 panel malzemesi'],
  ['--ck-bg', 'rgba(10, 10, 9, 0.88)', 'Cockpit üst/ray yüzeyi'],
  ['--line', 'rgba(233, 228, 216, 0.13)', '1px kemik hairline'],
  ['--ink', '#e9e4d8', 'kemik tipografi'],
  ['--sig', '#ff5b14', 'sodyum sinyal · %15'],
];
const SCOPE = {
  SYSTEM_ADMIN: 'Tüm ekranlar · yazma + ekip/org yönetimi',
  FLEET_MANAGER: 'Tüm filo · ekip salt-okunur · org kilitli',
  DRIVER: 'Yalnız zimmet/hareket/talep kapsamı · ekip 403',
};

/** /app/ayarlar — Canlı kullanıcı profili (GET/PATCH /api/users/me), parola, bildirim/tercih, organizasyon ve KVKK 6698. */
export default function Settings() {
  const { role, finance, toast, go, navigate, user } = useDash();
  const org = useStore((s) => s.org);
  const tokenVersion = useStore((s) => s.tokenVersion);
  const canOrg = can(role, 'org.yonet');

  const [prof, setProf] = useState({
    ad_soyad: user?.ad || '', telefon: '', eposta: user?.eposta || '',
    dil: 'TR', para_birimi: 'TRY', olcu_birimi: 'KM', email_bildirim_aktif: true, sms_bildirim_aktif: true,
  });
  const [pwd, setPwd] = useState({ mevcut_sifre: '', yeni_sifre: '' });
  const [orgForm, setOrgForm] = useState({ unvan: org.unvan || '', vergi_no: org.vergi_no || '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => { setOrgForm({ unvan: org.unvan || '', vergi_no: org.vergi_no || '' }); }, [org.unvan, org.vergi_no]);

  useEffect(() => {
    const controller = new AbortController();
    api.get('/users/me', { signal: controller.signal, silent403: true }).then(({ data }) => {
      const u = data?.user;
      if (!u) return;
      setProf({
        ad_soyad: u.ad_soyad || '', telefon: u.telefon || '', eposta: u.email || '',
        dil: u.dil || 'TR', para_birimi: u.para_birimi || 'TRY', olcu_birimi: u.olcu_birimi || 'KM',
        email_bildirim_aktif: u.email_bildirim_aktif !== false, sms_bildirim_aktif: u.sms_bildirim_aktif !== false,
      });
    }).catch(() => null);
    return () => controller.abort();
  }, []);

  const saveProfile = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const r = await updateMyProfileLive({
      ad_soyad: prof.ad_soyad,
      telefon: prof.telefon,
      dil: prof.dil,
      para_birimi: prof.para_birimi,
      olcu_birimi: prof.olcu_birimi,
      email_bildirim_aktif: prof.email_bildirim_aktif,
      sms_bildirim_aktif: prof.sms_bildirim_aktif,
    });
    setBusy(false);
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
    if (busy) return;
    setBusy(true);
    const r = await updateOrg(role, orgForm);
    setBusy(false);
    toast(r);
  };

  return (
    <div className="dx-view db-view">
      <ViewHead
        idx="09"
        kicker="AYARLAR · DENETÇİ"
        title="Ayarlar & Yetki Denetçisi"
        serif="Atmosfer, kimlik ve yetki — hepsi tek bir kaynak tablodan."
        meta={
          <>
            <span>
              ORG <b>{org.kod}</b>
            </span>
            <span>
              OTURUM <b>{prof.eposta || user?.eposta || '—'} · token_v {tokenVersion}</b>
            </span>
          </>
        }
      />
      <div className="dx-grid2">
        <Panel code="SET.01" title="Canlı Kullanıcı Profili & Tercihler" sub="GET/PATCH /api/users/me · bildirim & birim tercihleri">
          <form className="dx-woform" onSubmit={saveProfile} noValidate>
            <Field label="ad_soyad">
              <input name="ad_soyad" value={prof.ad_soyad} onChange={(e) => setProf((x) => ({ ...x, ad_soyad: e.target.value }))} />
            </Field>
            <Field label="telefon">
              <input name="telefon" value={prof.telefon} placeholder="+90 5xx xxx xx xx" onChange={(e) => setProf((x) => ({ ...x, telefon: e.target.value }))} />
            </Field>
            <Field label="eposta (JWT kilitli)" className="is-span">
              <input value={prof.eposta} readOnly />
            </Field>
            <Field label="dil">
              <select value={prof.dil} onChange={(e) => setProf((x) => ({ ...x, dil: e.target.value }))}>
                <option value="TR">TR · Türkçe</option>
                <option value="EN">EN · English</option>
                <option value="RU">RU · Русский</option>
              </select>
            </Field>
            <Field label="para_birimi">
              <select value={prof.para_birimi} onChange={(e) => setProf((x) => ({ ...x, para_birimi: e.target.value }))}>
                <option value="TRY">TRY · ₺</option>
                <option value="EUR">EUR · €</option>
                <option value="USD">USD · $</option>
              </select>
            </Field>
            <Field label="olcu_birimi">
              <select value={prof.olcu_birimi} onChange={(e) => setProf((x) => ({ ...x, olcu_birimi: e.target.value }))}>
                <option value="KM">KM · Metrik</option>
                <option value="MI">MI · Mil</option>
              </select>
            </Field>
            <div className="dx-field">
              <span className="dx-field__l">bildirim_kanallari (E-posta / SMS)</span>
              <div className="dx-chips">
                <Switch on={prof.email_bildirim_aktif} label="E-posta bildirimi" onChange={(v) => setProf((x) => ({ ...x, email_bildirim_aktif: v }))} />
                <Switch on={prof.sms_bildirim_aktif} label="SMS bildirimi" onChange={(v) => setProf((x) => ({ ...x, sms_bildirim_aktif: v }))} />
              </div>
            </div>
            <div className="dx-woform__a is-span">
              <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="save-profile-btn">
                PROFİLİ KAYDET ↵
              </button>
            </div>
          </form>
        </Panel>
        <div className="dx-stack">
          <Panel code="SET.02" title="Parola & Oturum Güvenliği" sub="PUT /api/users/settings/password · token_version++">
            <form className="dx-woform" onSubmit={savePassword} noValidate>
              <Field label="mevcut_sifre">
                <input type="password" value={pwd.mevcut_sifre} autoComplete="current-password" onChange={(e) => setPwd((x) => ({ ...x, mevcut_sifre: e.target.value }))} />
              </Field>
              <Field label="yeni_sifre (en az 6 krk)">
                <input type="password" value={pwd.yeni_sifre} autoComplete="new-password" onChange={(e) => setPwd((x) => ({ ...x, yeni_sifre: e.target.value }))} />
              </Field>
              <div className="dx-woform__a is-span">
                <button type="submit" className="dx-btn dx-btn--line" disabled={busy || !pwd.mevcut_sifre || !pwd.yeni_sifre}>
                  PAROLAYI GÜNCELLE ↵
                </button>
              </div>
            </form>
          </Panel>
          <Panel code="SET.02B" title="Atmosfer & Oturum Mührü" sub="ADR-45 birleşik WebGL Stage · JWT RBAC kilidi">
            <RoleSim wide />
            <ul className="dx-swatches">
              {TOKENS.slice(0, 4).map(([k, hex, l]) => (
                <li key={k}>
                  <i style={{ background: `var(${k})` }} />
                  <code>{k}</code>
                  <b>{hex}</b>
                  <small>{l}</small>
                </li>
              ))}
            </ul>
            <p className="dx-axcap">
              Kapsam: <b>{SCOPE[role.rol]}</b> · maliyet: <b>{finance ? 'açık' : '₺ ••••·•• // FİNANS KİLİTLİ'}</b>
            </p>
          </Panel>
        </div>
      </div>
      <Panel code="SET.03" title="Yetki Denetçisi" sub={`${role.etiket} · hasFinanceAccess = ${finance}`} bodyClass="dx-pb--flush">
        <ul className="dx-audit">
          {PERM_CATALOG.map(([p, l]) => (
            <li key={p} className={can(role, p) ? 'is-yes' : 'is-no'}>
              <i aria-hidden="true">{can(role, p) ? '■' : '□'}</i>
              <b>{l}</b>
              <code>{p}</code>
              <span>{can(role, p) ? '200' : '403'}</span>
            </li>
          ))}
          <li className={finance ? 'is-yes' : 'is-no'}>
            <i aria-hidden="true">{finance ? '■' : '□'}</i>
            <b>Maliyet alanları (grafik · tablo · CSV)</b>
            <code>hasFinanceAccess</code>
            <span>{finance ? 'TL' : 'MASKE'}</span>
          </li>
        </ul>
      </Panel>
      <div className="dx-grid2">
        <Panel code="SET.04" title="Organizasyon Profili" sub={`PUT /api/admin/organization · ${canOrg ? 'düzenlenebilir' : 'salt-okunur (org.yonet)'}`}>
          <form className="dx-woform" onSubmit={saveOrg} noValidate>
            <Field label="unvan" className="is-span">
              <input value={orgForm.unvan} readOnly={!canOrg} onChange={(e) => setOrgForm((x) => ({ ...x, unvan: e.target.value }))} />
            </Field>
            <Field label="vergi_no (10-11 hane)">
              <input value={orgForm.vergi_no} readOnly={!canOrg} onChange={(e) => setOrgForm((x) => ({ ...x, vergi_no: e.target.value }))} />
            </Field>
            <Field label="plan_tipi">
              <input value={org.plan_tipi || 'ENTERPRISE'} readOnly />
            </Field>
            <Field label="saat_dilimi">
              <input value={org.saat_dilimi} readOnly />
            </Field>
            <Field label="para_birimi">
              <input value={`${prof.para_birimi} · ₺`} readOnly />
            </Field>
            <div className="dx-woform__a is-span">
              <button type="submit" className="dx-btn dx-btn--solid" disabled={busy}>
                KURUMU KAYDET ↵
              </button>
            </div>
          </form>
          <ul className="dx-routes">
            {VIEWS.slice(0, 5).map((v) => (
              <li key={v.idx}>
                <button type="button" className="dx-linkbtn" onClick={() => go(v.key)}>
                  <b>{v.idx}</b> {v.kisa}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
        <div className="dx-stack">
          <Panel
            code="SET.05"
            title="KVKK · 6698"
            sub={`Aydınlatma metni ${org.kvkk.metin_surumu}`}
            actions={
              <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => navigate('/kvkk')}>
                YASAL METİNLER →
              </button>
            }
          >
            <dl className="dx-kunye">
              {[
                ['veri_sorumlusu', org.unvan || org.kvkk.veri_sorumlusu],
                ['kvkk_irtibat', org.kvkk.irtibat],
                ['kep_adresi', org.kvkk.kep],
                ['saklama_suresi', org.kvkk.saklama],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>
                    <span>{v}</span>
                    <Copy text={v} label={`${k} kopyala`} />
                  </dd>
                </div>
              ))}
            </dl>
            <p className="dx-axcap">md. 11 hakları: bilgi talebi · düzeltme · silme · itiraz — başvurular 30 gün içinde yanıtlanır.</p>
          </Panel>
          <Panel code="SET.06" title="Kurumsal İletişim" sub={org.unvan}>
            <dl className="dx-kunye">
              {[
                ['oturum_eposta', prof.eposta || org.eposta],
                ['telefon', prof.telefon || org.telefon],
                ['truss_destek', 'destek@truss.com.tr'],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>
                    <span>{v}</span>
                    <Copy text={v} label={`${k} kopyala`} />
                  </dd>
                </div>
              ))}
            </dl>
          </Panel>
        </div>
      </div>
    </div>
  );
}
