import { useState } from 'react';
import { useDash, VIEWS } from '../shell/context.js';
import { Panel, ViewHead, Seg, Copy, Field } from '../shell/ui.jsx';
import { RoleSim } from '../shell/TopBar.jsx';
import { useStore } from '../data/store.js';
import { can, PERM_CATALOG } from '../data/rbac.js';
import { updateOrg } from '../data/api.js';

const THEMES = {
  night: [
    ['--bg', '#0b0b0a', 'şasi zemini'],
    ['--plate', '#111110', 'çelik plaka'],
    ['--plate-2', '#161614', 'frezelenmiş yüzey'],
    ['--rule', '#262522', '1px cetvel'],
    ['--ink', '#e9e4d8', 'kemik tipografi'],
    ['--sig', '#ff5b14', 'sodyum sinyal · %15'],
  ],
  day: [
    ['--bg', '#f2efe8', 'ozalit kâğıt'],
    ['--plate', '#e8e4da', 'ozalit plaka'],
    ['--plate-2', '#f7f5ef', 'kâğıt yüzey'],
    ['--rule', '#c9c3b5', '1px cetvel'],
    ['--ink', '#111110', 'karbon mürekkep'],
    ['--sig', '#d94608', 'yanık sodyum · %15'],
  ],
};
const SCOPE = {
  SYSTEM_ADMIN: 'Tüm ekranlar · yazma + ekip/org yönetimi',
  FLEET_MANAGER: 'Tüm filo · ekip salt-okunur · org kilitli',
  DRIVER: 'Yalnız zimmet/hareket/talep kapsamı · ekip 403',
};
const ORG_FIELDS = [
  ['unvan', 'unvan'],
  ['vergi_dairesi', 'vergi_dairesi'],
  ['vergi_no', 'vergi_no (10 hane)'],
  ['mersis', 'mersis_no'],
  ['telefon', 'telefon'],
  ['eposta', 'eposta'],
  ['adres', 'adres'],
];

/** /app/ayarlar — Atmosfer, organizasyon profili, KVKK 6698 & iletişim kartı, canlı Rol + hasFinanceAccess denetçisi. */
export default function Settings() {
  const { theme, setTheme, role, finance, toast, go } = useDash();
  const org = useStore((s) => s.org);
  const [f, setF] = useState(() => Object.fromEntries(ORG_FIELDS.map(([k]) => [k, org[k] || ''])));
  const canOrg = can(role, 'org.yonet');
  const save = (e) => {
    e.preventDefault();
    toast(updateOrg(role, f));
  };

  return (
    <div className="dx-view">
      <ViewHead idx="09" kicker="AYARLAR · DENETÇİ" title="Ayarlar & Yetki Denetçisi" serif="Atmosfer, kimlik ve yetki — hepsi tek bir kaynak tablodan." meta={<span>ORG <b>{org.kod}</b></span>} />
      <div className="dx-grid2">
        <Panel code="SET.01" title="Atmosfer" sub="Merkezi CSS token'ları · %85 nötr / %15 sodyum">
          <Seg
            label="Tema"
            value={theme}
            onChange={setTheme}
            options={[
              ['night', 'GECE ŞANTİYESİ'],
              ['day', 'TEKNİK OZALİT'],
            ]}
          />
          <ul className="dx-swatches">
            {THEMES[theme].map(([k, hex, l]) => (
              <li key={k}>
                <i style={{ background: `var(${k})` }} />
                <code>{k}</code>
                <b>{hex}</b>
                <small>{l}</small>
              </li>
            ))}
          </ul>
          <p className="dx-axcap">Tipografi: Big Shoulders Display 900 · Instrument Serif (italik) · JetBrains Mono (tabular-nums) · Instrument Sans</p>
        </Panel>
        <Panel code="SET.02" title="Rol + Finans Simülatörü" sub="Değişim tüm /app/* ekranlarına anında uygulanır · token_version++">
          <RoleSim wide />
          <ul className="dx-routes">
            {VIEWS.map((v) => (
              <li key={v.idx}>
                <button type="button" className="dx-linkbtn" onClick={() => go(v.key)}>
                  <b>{v.idx}</b> {v.ad}
                </button>
              </li>
            ))}
          </ul>
          <p className="dx-axcap">
            Kapsam: <b>{SCOPE[role.rol]}</b> · maliyet: <b>{finance ? 'açık' : '₺ ••••·•• // FİNANS KİLİTLİ'}</b>
          </p>
        </Panel>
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
        <Panel code="SET.04" title="Organizasyon Profili" sub={`PATCH /api/organizasyon · ${canOrg ? 'düzenlenebilir' : 'salt-okunur (org.yonet)'}`}>
          <form className="dx-woform" onSubmit={save} noValidate>
            {ORG_FIELDS.map(([k, l]) => (
              <Field key={k} label={l} className={k === 'adres' || k === 'unvan' ? 'is-span' : ''}>
                <input value={f[k]} readOnly={!canOrg} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} />
              </Field>
            ))}
            <Field label="saat_dilimi">
              <input value={org.saat_dilimi} readOnly />
            </Field>
            <Field label="para_birimi">
              <input value={org.para_birimi} readOnly />
            </Field>
            <div className="dx-woform__a is-span">
              <button type="submit" className="dx-btn dx-btn--solid">
                KAYDET ↵
              </button>
            </div>
          </form>
        </Panel>
        <div className="dx-stack">
          <Panel code="SET.05" title="KVKK · 6698" sub={`Aydınlatma metni ${org.kvkk.metin_surumu}`}>
            <dl className="dx-kunye">
              {[
                ['veri_sorumlusu', org.kvkk.veri_sorumlusu],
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
            <p className="dx-axcap">md. 11 hakları: bilgi talebi · düzeltme · silme · itiraz — başvurular 30 gün içinde yanıtlanır. Konum verisi yalnız operasyonel amaçla işlenir.</p>
          </Panel>
          <Panel code="SET.06" title="Kurumsal İletişim" sub={org.unvan}>
            <dl className="dx-kunye">
              {[
                ['santral', org.telefon],
                ['filo_eposta', org.eposta],
                ['truss_destek', 'destek@truss.com.tr'],
                ['adres', org.adres],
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
