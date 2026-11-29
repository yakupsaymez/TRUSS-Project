import { useState } from 'react';
import api from '@/services/api';
import useAuthStore from '@/store/useAuthStore';
import { useDash } from '../../shell/context.js';
import { Panel, Field, Tag } from '../../shell/ui.jsx';
import { resetLiveStore } from '../../data/store.js';

const CONFIRM_PHRASE = 'HESABIMI SIL';

export default function SettingsKvkkDeleteCard() {
  const { navigate, toast } = useDash();
  const [password, setPassword] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);

  const canSubmit = password.length > 0 && phrase.trim() === CONFIRM_PHRASE && !busy;

  const onSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setBanner(null);
    try {
      await api.delete('/users/settings/account', {
        data: { mevcut_sifre: password, onay_metni: phrase.trim() },
        silent403: true,
      });
      useAuthStore.getState().clearLocalSession();
      resetLiveStore();
      navigate('/login');
    } catch (err) {
      const status = err?.response?.status || 500;
      const code = err?.response?.data?.code || 'ACCOUNT_DELETE_FAILED';
      const message = code === 'LAST_SYSTEM_ADMIN'
        ? 'Kurumdaki son aktif Sistem Yöneticisi hesabı kapatılamaz; önce başka bir yönetici atayın.'
        : (err?.response?.data?.message || 'Hesap kapatma işlemi tamamlanamadı.');
      const bad = { ok: false, status, code, message };
      setBanner(bad);
      toast(bad);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="kvkk-delete-card">
      <Panel
        code="SET.08"
        title="KVKK Hesap Kapatma & Anonimleştirme"
        sub="DELETE /api/users/settings/account · Çift onaylı (Parola + HESABIMI SIL) kalıcı hesap kapatma"
        actions={<Tag tone="sig">TEHLİKELİ BÖLGE · KVKK 6698</Tag>}
      >
        <div className="dx-panel fig" style={{ marginBottom: 12 }}>
          <div className="dx-pb">
            <p className="dx-verdict">
              <b>6698 KVKK md. 7 &amp; VUK Saklama Dengesi:</b> Hesabınız kapatıldığında kişisel kimlik verileriniz
              (<code>ad_soyad</code>, <code>email</code>, <code>telefon</code>, <code>yetkiler</code>) atomik olarak
              anonimleştirilir (<code>deleted.&lt;id&gt;@anon.truss.local</code>) ve tüm aktif JWT oturumlarınız anında
              iptal edilir (<code>token_version++</code>); kurumsal filo, yakıt/bakım fatura ve zimmet tutanak kayıtları
              yasal saklama süresi boyunca korunur.
            </p>
          </div>
        </div>

        {banner && (
          <div className="dx-panel fig" role="alert" style={{ marginBottom: 12 }} data-testid="kvkk-delete-banner">
            <div className="dx-pb">
              <p className="dx-verdict is-err">
                <b>{banner.status} · {banner.code}</b> {banner.message}
              </p>
            </div>
          </div>
        )}

        <form className="dx-woform" onSubmit={onSubmit} noValidate>
          <Field label="mevcut_sifre (doğrulama zorunlu)">
            <input
              type="password"
              autoComplete="current-password"
              disabled={busy}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mevcut parolanızı girin"
              data-testid="input-kvkk-password"
            />
          </Field>
          <Field label='onay_metni (birebir "HESABIMI SIL" yazın)'>
            <input
              type="text"
              autoComplete="off"
              disabled={busy}
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder="HESABIMI SIL"
              data-testid="input-kvkk-confirm-phrase"
            />
          </Field>
          <div className="dx-woform__a is-span">
            <button
              type="submit"
              className="dx-btn dx-btn--sig"
              disabled={!canSubmit}
              data-testid="btn-confirm-kvkk-delete"
            >
              {busy ? 'HESAP KAPATILIYOR…' : 'KVKK KAPSAMINDA HESABIMI KAPAT'}
            </button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
