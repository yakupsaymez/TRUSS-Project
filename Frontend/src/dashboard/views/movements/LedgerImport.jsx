import { useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Panel, Seg, Field, Forbidden } from '../../shell/ui.jsx';
import { can } from '../../data/rbac.js';
import { previewLedgerImport, commitLedgerImport } from '../../data/api.js';
import { FUEL_CSV_HEADERS, BAKIM_CSV_HEADERS } from '../../data/csv.js';
import { addDays } from '../../data/format.js';
import LedgerImportPreview from './LedgerImportPreview.jsx';

export const FUEL_IMPORT_PROFILES = [
  ['AUTO', 'OTOMATİK ALGILA (UTTS / DAĞITICI)'],
  ['UTTS_GIB', 'UTTS (GİB / TTB)'],
  ['OPET_OTOBIL', 'OPET OTOBİL'],
  ['PO_AUTOMATIC', 'PETROL OFİSİ AUTOMATIC'],
  ['SHELL_TTS', 'SHELL TTS'],
  ['TRUSS_CANONICAL', 'TRUSS STANDART CSV'],
];

function buildSampleCsv(mode, profile, assets, today) {
  const active = assets.filter((a) => a.durum !== 'ARSIV');
  const a1 = active[0] || { kod: '34 TRS 101', guncel_sayac: 184300, sayac_turu: 'KM' };
  const a2 = active[1] || a1;
  const d1 = addDays(today, -1);
  const d2 = addDays(today, -2);
  const s1 = a1.sayac_turu === 'SMH' ? +(Number(a1.guncel_sayac || 100) + 4.2).toFixed(1) : Math.round(Number(a1.guncel_sayac || 1000) + 120);
  const s2 = a2.sayac_turu === 'SMH' ? +(Number(a2.guncel_sayac || 100) + 3.5).toFixed(1) : Math.round(Number(a2.guncel_sayac || 1000) + 95);

  if (mode === 'BAKIM') {
    return [
      BAKIM_CSV_HEADERS.join(';'),
      `${a1.kod};${d1};Periyodik Bakım;14.250,00;${s1};Gebze Yetkili Servis;BKM-90410;Filtre ve yağ değişimi`,
      `${a2.kod};${d2};Fren Revizyonu;8.600,50;${s2};Mersin Ağır Vasıta;BKM-90411;Ön aks balata kontrolü`,
    ].join('\n');
  }
  if (profile === 'UTTS_GIB') {
    return [
      'TTB No;UTTS Fiş No;Araç Plaka;İşlem Tarihi;Litre;Birim Fiyat;KDV Dahil Tutar;Kilometre;İstasyon Adı',
      `TTB-2026-101;UTTS-88210;${a1.kod};${d1};285,40;47,00;13.413,80;${s1};Opet Gebze İstasyonu`,
      `TTB-2026-102;UTTS-88211;${a2.kod};${d2};190,00;47,00;8.930,00;${s2};Shell Mersin Liman`,
    ].join('\n');
  }
  return [
    FUEL_CSV_HEADERS.join(';'),
    `${a1.kod};${d1};285,4;13.413,80;${s1};Opet Gebze İstasyonu;YKT-88210`,
    `${a2.kod};${d2};190,0;8.930,00;${s2};Shell Mersin Liman;YKT-88211`,
  ].join('\n');
}

export default function LedgerImport({ assets, today, onDone = null }) {
  const { role, toast } = useDash();
  const [mode, setMode] = useState('YAKIT');
  const [sourceProfile, setSourceProfile] = useState('AUTO');
  const [text, setText] = useState('');
  const [preview, setPreview] = useState(null);
  const [errorOut, setErrorOut] = useState(null);
  const [busy, setBusy] = useState(false);

  const headers = mode === 'BAKIM' ? BAKIM_CSV_HEADERS : FUEL_CSV_HEADERS;
  const endpointSub = mode === 'BAKIM'
    ? `POST /api/bakimlar/toplu-onizleme → /toplu · ${headers.join(';')}`
    : `POST /api/yakitlar/toplu-onizleme → /toplu · UTTS / Dağıtıcı & ${headers.join(';')}`;

  if (!can(role, 'hareket.ice_aktar')) {
    return (
      <Panel code="LDG.02" title="Toplu CSV İçe Aktarım" sub={endpointSub}>
        <Forbidden perm="hareket.ice_aktar">{role.etiket} rolü deftere toplu CSV aktaramaz.</Forbidden>
      </Panel>
    );
  }

  const switchMode = (nextMode) => {
    if (busy || nextMode === mode) return;
    setMode(nextMode);
    setPreview(null);
    setErrorOut(null);
  };

  const runPreview = async (csvInput = text, targetMode = mode, targetProfile = sourceProfile) => {
    if (busy || !String(csvInput || '').trim()) return;
    setBusy(true);
    setErrorOut(null);
    const r = await previewLedgerImport(role, targetMode, csvInput, { sourceProfile: targetProfile });
    setBusy(false);
    if (r.ok) {
      setPreview(r.data);
      setErrorOut(null);
    } else {
      setPreview(r.data?.satirlar ? r.data : null);
      setErrorOut(r);
      toast(r);
    }
  };

  const onProfileChange = (e) => {
    const nextProfile = e.target.value;
    setSourceProfile(nextProfile);
    setPreview(null);
    setErrorOut(null);
    if (text.trim() && !busy) runPreview(text, mode, nextProfile);
  };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const t = await file.text();
    setText(t);
    e.target.value = '';
    await runPreview(t, mode, sourceProfile);
  };

  const commit = async () => {
    const gecerli = preview?.ozet?.gecerli ?? 0;
    if (busy || gecerli <= 0 || !text.trim()) return;
    setBusy(true);
    const r = await commitLedgerImport(role, mode, text, { sourceProfile });
    setBusy(false);
    toast(r);
    if (r.ok) {
      setPreview(null);
      setErrorOut(null);
      setText('');
      if (typeof onDone === 'function') onDone(r.data);
    } else {
      setErrorOut(r);
      if (r.data?.satirlar) setPreview(r.data);
    }
  };

  const gecerliCount = preview?.ozet?.gecerli ?? 0;

  return (
    <Panel
      code="LDG.02"
      title="Atomik CSV & UTTS İcmal İçe Aktarım · Sunucu Önizleme"
      sub={endpointSub}
      actions={
        <div className="dx-ph__a">
          <Seg
            label="İçe aktarım türü"
            value={mode}
            onChange={switchMode}
            options={[
              ['YAKIT', 'YAKIT · UTTS / CSV'],
              ['BAKIM', 'BAKIM · TOPLU'],
            ]}
          />
          {onDone && (
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => onDone(null)}>
              KAPAT ×
            </button>
          )}
        </div>
      }
    >
      <div className="dx-imp">
        <div className="dx-imp__in">
          {mode === 'YAKIT' && (
            <div className="dx-mform">
              <Field label="kaynak_profil · utts & akaryakıt dağıtıcı">
                <select
                  data-testid="ledger-profile-select"
                  aria-label="Kaynak icmal formatı"
                  value={sourceProfile}
                  disabled={busy}
                  onChange={onProfileChange}
                >
                  {FUEL_IMPORT_PROFILES.map(([val, label]) => (
                    <option key={val} value={val}>{label}</option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          <textarea
            data-testid="ledger-csv-textarea"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setPreview(null);
              setErrorOut(null);
            }}
            rows={8}
            spellCheck={false}
            placeholder={`${headers.join(';')}\n${mode === 'BAKIM' ? `34 TRS 101;${today};Periyodik Bakım;14250;184500;Gebze Servis;BKM-901;Yağ & filtre` : `34 TRS 101;${today};285,4;13413,80;184500;Opet Gebze;YKT-881`}`}
            aria-label="CSV içeriği"
          />
          <div className="dx-imp__a">
            <label className="dx-btn dx-btn--xs dx-btn--ghost dx-file">
              DOSYA SEÇ (.csv)
              <input data-testid="ledger-csv-file" type="file" accept=".csv,text/csv" disabled={busy} onChange={onFile} />
            </label>
            <button
              type="button"
              className="dx-btn dx-btn--xs dx-btn--ghost"
              disabled={busy}
              onClick={() => {
                const sample = buildSampleCsv(mode, sourceProfile, assets, today);
                setText(sample);
                runPreview(sample, mode, sourceProfile);
              }}
            >
              ÖRNEK {mode} CSV
            </button>
            <button
              type="button"
              data-testid="ledger-preview-btn"
              className="dx-btn dx-btn--xs dx-btn--line"
              disabled={busy || !text.trim()}
              onClick={() => runPreview(text, mode, sourceProfile)}
            >
              {busy && !preview ? 'ÖNİZLENİYOR…' : '1 · SUNUCUDA ÖNİZLE'}
            </button>
            <button
              type="button"
              data-testid="ledger-commit-btn"
              className="dx-btn dx-btn--xs dx-btn--solid"
              disabled={busy || gecerliCount <= 0}
              onClick={commit}
            >
              {busy && preview ? 'AKTARILIYOR…' : `2 · AKTARIMI ONAYLA (${gecerliCount})`}
            </button>
          </div>
        </div>
        <div className="dx-imp__out" aria-live="polite">
          <LedgerImportPreview mode={mode} preview={preview} errorOut={errorOut} />
        </div>
      </div>
    </Panel>
  );
}
