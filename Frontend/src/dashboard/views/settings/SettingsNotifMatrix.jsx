import { useEffect, useRef, useState } from 'react';
import api from '@/services/api';
import useAuthStore from '@/store/useAuthStore';
import { useDash } from '../../shell/context.js';
import { Panel, Tag } from '../../shell/ui.jsx';
import { setState, useStore } from '../../data/store.js';
import { normalizeApiError } from '../../data/useCommandMutations.js';

const NOTIF_CATEGORIES = [
  ['muayene_yaklasan', 'Araç Muayene Vadesi', 'TÜVTÜRK muayene bitişine <= 15 gün kala ve vade aşımında bildirim'],
  ['sigorta_yaklasan', 'Zorunlu Trafik Sigortası', 'Poliçe yenileme penceresi ve vadesi geçen sigorta uyarıları'],
  ['kasko_yaklasan', 'Kasko Poliçe Vadesi', 'Kasko teminat bitişi ve yaklaşan poliçe yenileme hatırlatmaları'],
  ['periyodik_bakim', 'Periyodik & Tahmini Bakım', 'KM / SMH sayaç hedefi yaklaşan veya aşan öngörücü bakım alarmları'],
  ['parca_omru', 'Kritik Parça Ömrü', 'Fren, filtre, triger ve yürüyüş aksamı kritik aşınma bildirimleri'],
  ['yakit_anomali', 'Yakıt & Bütçe Anomalileri', 'Yüksek tüketim, depo aşımı, birim fiyat sapması ve bütçe uyarıları'],
  ['is_emri', 'İş Emri & Servis Durumu', 'Yeni saha arıza bildirimi, servise alınma ve iş emri kapanışları'],
];

function buildInitialMatrix(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [key] of NOTIF_CATEGORIES) {
    const item = src[key] && typeof src[key] === 'object' ? src[key] : {};
    const email = typeof item.email === 'boolean' ? item.email : true;
    const sms = typeof item.sms === 'boolean' ? item.sms : false;
    const uygulama = typeof item.uygulama === 'boolean' ? item.uygulama : email;
    out[key] = { email, sms, uygulama };
  }
  return out;
}

export default function SettingsNotifMatrix() {
  const { toast } = useDash();
  const authUser = useAuthStore((s) => s.user);
  const storeNotifSettings = useStore((s) => s.notifSettings);
  const liveReady = useStore((s) => s.liveReady);
  const [matrix, setMatrix] = useState(() => buildInitialMatrix(storeNotifSettings || authUser?.bildirim_tercihleri));
  const [smsGatewayReady, setSmsGatewayReady] = useState(() => Boolean(authUser?.sms_gateway_ready));
  const [loaded, setLoaded] = useState(Boolean(storeNotifSettings));
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const dirtyRef = useRef(false);
  const uidRef = useRef(authUser?.user_id ?? null);
  const matrixRef = useRef(matrix);

  const applyMatrix = (next) => {
    matrixRef.current = next;
    setMatrix(next);
  };

  useEffect(() => {
    if (uidRef.current !== (authUser?.user_id ?? null)) {
      uidRef.current = authUser?.user_id ?? null;
      dirtyRef.current = false;
    }
    if (typeof authUser?.sms_gateway_ready === 'boolean') {
      setSmsGatewayReady(authUser.sms_gateway_ready);
    }
    if (storeNotifSettings && !dirtyRef.current) {
      applyMatrix(buildInitialMatrix(storeNotifSettings));
      setLoaded(true);
    }
  }, [authUser?.user_id, authUser?.sms_gateway_ready, storeNotifSettings]);

  useEffect(() => {
    if (storeNotifSettings || !liveReady) return undefined;
    const ctrl = new AbortController();
    api.get('/users/settings/notifications', { signal: ctrl.signal, silent403: true })
      .then(({ data }) => {
        if (typeof data?.sms_gateway_ready === 'boolean') setSmsGatewayReady(data.sms_gateway_ready);
        const remote = data?.bildirim_tercihleri || data?.user?.bildirim_tercihleri;
        if (remote) {
          const normalized = buildInitialMatrix(remote);
          setState({ notifSettings: normalized });
          if (!dirtyRef.current) applyMatrix(normalized);
        }
        setLoaded(true);
      })
      .catch((err) => {
        if (err?.name !== 'CanceledError' && err?.name !== 'AbortError' && err?.code !== 'ERR_CANCELED') {
          setLoaded(true);
          setBanner({ ok: false, status: err?.response?.status || 503, code: 'NOTIF_LOAD_ERROR', message: 'Bildirim tercih matrisi alınamadı.' });
        }
      });
    return () => ctrl.abort();
  }, [storeNotifSettings, liveReady]);

  const toggleCategory = (key) => {
    dirtyRef.current = true;
    const prev = matrixRef.current;
    const cur = prev[key] || { email: true, sms: false, uygulama: true };
    const nextOn = !cur.email;
    applyMatrix({ ...prev, [key]: { ...cur, email: nextOn, sms: Boolean(cur.sms), uygulama: nextOn } });
  };

  const onSave = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const curUser = useAuthStore.getState().user || {};
      const payloadMatrix = matrixRef.current;
      const { data } = await api.put(
        '/users/settings/notifications',
        {
          telefon: curUser.telefon ?? null,
          email_bildirim_aktif: curUser.email_bildirim_aktif !== false,
          sms_bildirim_aktif: curUser.sms_bildirim_aktif !== false,
          bildirim_tercihleri: payloadMatrix,
        },
        { silent403: true }
      );
      const saved = buildInitialMatrix(data?.bildirim_tercihleri || data?.user?.bildirim_tercihleri || payloadMatrix);
      dirtyRef.current = false;
      applyMatrix(saved);
      setState({ notifSettings: saved });
      useAuthStore.getState().patchUser({ bildirim_tercihleri: saved });
      const okRes = { ok: true, status: 200, code: 'BILDIRIM_TERCIHLERI_GUNCELLENDI', message: data?.message || '7 kategorili bildirim tercihleri kaydedildi.' };
      setBanner(okRes);
      toast(okRes);
    } catch (err) {
      const bad = normalizeApiError(err, 'NOTIF_SAVE_FAILED');
      setBanner(bad);
      toast(bad);
    } finally {
      setBusy(false);
    }
  };

  const activeCount = NOTIF_CATEGORIES.filter(([k]) => matrix[k]?.email).length;

  return (
    <Panel
      code="SET.03B"
      title="Bildirim Tercih Matrisi (7 Kategori)"
      sub="Kategori bazlı kurumsal e-posta ve uyarı tercihleri"
      actions={(
        <span className="dx-chips" style={{ alignItems: 'center' }}>
          {!smsGatewayReady && (
            <>
              <button type="button" role="switch" aria-checked={false} aria-label="SMS Ağ Geçidi Tanımlı Değil (Pasif)" disabled className="dx-switch">
                <i aria-hidden="true" />
              </button>
              <Tag tone="mute">SMS Ağ Geçidi Tanımlı Değil (Pasif)</Tag>
            </>
          )}
          <Tag tone={activeCount > 0 ? 'ok' : 'mute'}>{activeCount}/7 AKTİF</Tag>
        </span>
      )}
    >
      {banner && (
        <div className="dx-panel fig" role="status" style={{ marginBottom: 12 }} data-testid="notif-prefs-banner">
          <div className="dx-pb"><p className={`dx-verdict ${banner.ok ? 'is-ok' : 'is-err'}`}><b>{banner.status} · {banner.code}</b> {banner.message}</p></div>
        </div>
      )}
      <form onSubmit={onSave} noValidate data-testid="notif-matrix-section" data-loaded={loaded ? '1' : '0'}>
        <ul className="dx-audit" style={{ marginBottom: 14 }}>
          {NOTIF_CATEGORIES.map(([key, title, desc]) => {
            const isOn = Boolean(matrix[key]?.email);
            return (
              <li key={key} className={isOn ? 'is-yes' : 'is-no'}>
                <i aria-hidden="true">{isOn ? '■' : '□'}</i>
                <div>
                  <b>{title}</b>
                  <small style={{ display: 'block', color: 'var(--ink-3)', fontSize: 11 }}>{desc}</small>
                </div>
                <Tag tone={isOn ? 'ok' : 'mute'}>{isOn ? 'E-POSTA AÇIK' : 'KAPALI'}</Tag>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isOn}
                  aria-label={`${title} bildirimi`}
                  disabled={busy}
                  className={`dx-switch ${isOn ? 'is-on' : ''}`}
                  onClick={() => toggleCategory(key)}
                  data-testid={`toggle-notif-cat-${key}`}
                >
                  <i aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="dx-woform__a">
          <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-save-notif-prefs">
            {busy ? 'KAYDEDİLİYOR…' : 'TERCİHLERİ KAYDET'}
          </button>
        </div>
      </form>
    </Panel>
  );
}
