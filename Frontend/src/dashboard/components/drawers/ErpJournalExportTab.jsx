import { useEffect, useState } from 'react';
import useAuthStore from '@/store/useAuthStore';
import { useDash } from '../../shell/context.js';
import { Field, Tag } from '../../shell/ui.jsx';
import { addDays, todayIstanbulYmd } from '../../data/format.js';
import { downloadErpMahsupCsv, fetchMuhasebePlani, saveMuhasebePlani } from './efaturaErpClient.js';

const DEFAULT_PLAN = {
  yakit_hesap_kodu: '760.01.001',
  bakim_hesap_kodu: '760.02.001',
  kdv_hesap_kodu: '191.01.020',
  satici_hesap_kodu: '320.01.001',
  sirket_kodu: '1000',
  varsayilan_kdv_orani: 20,
};

const ERP_PROFILES = [
  ['LOGO_TIGER', 'Logo Tiger / Go'],
  ['MIKRO', 'Mikro Ticari / ERP'],
  ['SAP_FI', 'SAP FI Muhasebe'],
];

const KDV_OPTIONS = [
  [20, '%20'],
  [10, '%10'],
  [1, '%1'],
  [0, '%0'],
];

export default function ErpJournalExportTab() {
  const { user, toast } = useDash();
  const authUser = useAuthStore((s) => s.user);
  const isSuspended = user?.org_aktif === false || authUser?.org_aktif === false;

  const today = todayIstanbulYmd();
  const [profil, setProfil] = useState('LOGO_TIGER');
  const [baslangic, setBaslangic] = useState(() => addDays(today, -29));
  const [bitis, setBitis] = useState(today);
  const [kapsam, setKapsam] = useState('TUMU');
  const [kdvOrani, setKdvOrani] = useState(20);
  const [kdvTouched, setKdvTouched] = useState(false);

  const [plan, setPlan] = useState(DEFAULT_PLAN);
  const [planLoading, setPlanLoading] = useState(true);
  const [csvBusy, setCsvBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [exportInfo, setExportInfo] = useState(null);

  useEffect(() => {
    let alive = true;
    const ctrl = new AbortController();
    fetchMuhasebePlani(ctrl.signal)
      .then((r) => {
        if (!alive || ctrl.signal.aborted) return;
        if (r.ok && r.data) {
          setPlan({ ...DEFAULT_PLAN, ...r.data });
          if (!kdvTouched && Number.isInteger(Number(r.data.varsayilan_kdv_orani))) {
            setKdvOrani(Number(r.data.varsayilan_kdv_orani));
          }
        }
      })
      .finally(() => { if (alive) setPlanLoading(false); });
    return () => { alive = false; ctrl.abort(); };
  }, [kdvTouched]);

  const handleDownloadCsv = async (e) => {
    e.preventDefault();
    if (csvBusy) return;
    setCsvBusy(true);
    setFeedback(null);
    const r = await downloadErpMahsupCsv({ profil, baslangic, bitis, kapsam, kdv_orani: kdvOrani });
    setCsvBusy(false);
    toast?.(r);
    if (r.ok) setExportInfo(r);
    else setFeedback(r);
  };

  const handleSavePlan = async (e) => {
    e.preventDefault();
    if (saveBusy || isSuspended) return;
    setSaveBusy(true);
    setFeedback(null);
    const r = await saveMuhasebePlani(plan);
    setSaveBusy(false);
    toast?.(r);
    if (r.ok && r.data) {
      setPlan({ ...DEFAULT_PLAN, ...r.data });
      setFeedback(r);
    } else {
      setFeedback(r);
    }
  };

  const setPlanField = (key, val) => setPlan((prev) => ({ ...prev, [key]: val }));

  return (
    <div className="dx-stack">
      {isSuspended && (
        <div className="dx-panel fig" role="status">
          <div className="dx-pb"><p className="dx-verdict is-err">Kurum hesabınız salt-okunur askı modundadır. Mahsup CSV ihracı alabilirsiniz ancak hesap planı kaydedilemez.</p></div>
        </div>
      )}

      {feedback && (
        <div className="dx-panel fig" role={feedback.ok ? 'status' : 'alert'}>
          <div className="dx-pb"><p className={`dx-verdict ${feedback.ok ? '' : 'is-err'}`}><b>{feedback.code}:</b> {feedback.message}</p></div>
        </div>
      )}

      <form className="dx-panel" onSubmit={handleDownloadCsv}>
        <div className="dx-pb dx-mform dx-stack">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="dx-code">ERP.01 · ŞANTİYE MASRAF MERKEZLİ MAHSUP FİŞİ İHRACI</span>
            <Tag tone="ok">BORÇ = ALACAK KURUŞ DENGELİ</Tag>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            <Field label="ERP Şablon Profili">
              <select data-testid="select-erp-profile" value={profil} onChange={(e) => setProfil(e.target.value)}>
                {ERP_PROFILES.map(([val, lbl]) => <option key={val} value={val}>{lbl}</option>)}
              </select>
            </Field>
            <Field label="Başlangıç Tarihi">
              <input type="date" value={baslangic} onChange={(e) => setBaslangic(e.target.value)} />
            </Field>
            <Field label="Bitiş Tarihi">
              <input type="date" value={bitis} onChange={(e) => setBitis(e.target.value)} />
            </Field>
            <Field label="Gider Kapsamı">
              <select value={kapsam} onChange={(e) => setKapsam(e.target.value)}>
                <option value="TUMU">Tümü (Yakıt + Bakım)</option>
                <option value="YAKIT">Yalnız Akaryakıt</option>
                <option value="BAKIM">Yalnız Bakım ve Onarım</option>
              </select>
            </Field>
            <Field label="KDV Oranı">
              <select value={kdvOrani} onChange={(e) => { setKdvTouched(true); setKdvOrani(Number(e.target.value)); }}>
                {KDV_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            {exportInfo ? (
              <span className="dx-code">{exportInfo.filename} · {exportInfo.count} satır · {exportInfo.balanced ? 'DENGELİ (1/1)' : 'DENGESİZ'}</span>
            ) : <span className="dx-sub">Açık iş emirleri mükerrer sayılmaz; yalnız kesinleşmiş yakıt ve bakım fişleri aktarılır.</span>}
            <button type="submit" className="dx-btn dx-btn--xs dx-btn--solid" data-testid="btn-download-erp-csv" disabled={csvBusy}>
              {csvBusy ? 'Mahsup Hazırlanıyor…' : 'Kuruş-Dengeli Mahsup CSV İndir'}
            </button>
          </div>
        </div>
      </form>

      <form className="dx-panel" onSubmit={handleSavePlan}>
        <div className="dx-pb dx-mform dx-stack">
          <span className="dx-code">TDHP.760 · TEKDÜZEN HESAP PLANI ÖZELLEŞTİRME (760 / 191 / 320)</span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: 10 }}>
            <Field label="Yakıt Gider Hesabı"><input className="c-mono" value={plan.yakit_hesap_kodu} onChange={(e) => setPlanField('yakit_hesap_kodu', e.target.value)} placeholder="760.01.001" /></Field>
            <Field label="Bakım/Onarım Gider Hesabı"><input className="c-mono" value={plan.bakim_hesap_kodu} onChange={(e) => setPlanField('bakim_hesap_kodu', e.target.value)} placeholder="760.02.001" /></Field>
            <Field label="İndirilecek KDV Hesabı"><input className="c-mono" value={plan.kdv_hesap_kodu} onChange={(e) => setPlanField('kdv_hesap_kodu', e.target.value)} placeholder="191.01.020" /></Field>
            <Field label="Satıcılar Cari Hesabı"><input className="c-mono" value={plan.satici_hesap_kodu} onChange={(e) => setPlanField('satici_hesap_kodu', e.target.value)} placeholder="320.01.001" /></Field>
            <Field label="Şirket Kodu (SAP BUKRS)"><input className="c-mono" value={plan.sirket_kodu} onChange={(e) => setPlanField('sirket_kodu', e.target.value)} placeholder="1000" /></Field>
            <Field label="Varsayılan KDV">
              <select value={plan.varsayilan_kdv_orani} onChange={(e) => setPlanField('varsayilan_kdv_orani', Number(e.target.value))}>
                {KDV_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="dx-btn dx-btn--xs dx-btn--line" data-testid="btn-save-accounting-plan" disabled={saveBusy || planLoading || isSuspended}>
              {saveBusy ? 'Kaydediliyor…' : 'Hesap Planını Kaydet'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
