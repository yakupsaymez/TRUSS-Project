import { useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Panel, Seg, Field, Forbidden } from '../../shell/ui.jsx';
import { can } from '../../data/rbac.js';
import { previewLedgerImport, commitLedgerImport } from '../../data/api.js';
import { FUEL_CSV_HEADERS, BAKIM_CSV_HEADERS } from '../../data/csv.js';
import { buildLedgerTemplateCsv, downloadTemplateFile } from '../../components/drawers/csvTemplateHelper.js';
import LedgerImportPreview from './LedgerImportPreview.jsx';

export const FUEL_IMPORT_PROFILES = [
  ['AUTO', 'OTOMATİK ALGILA (UTTS / DAĞITICI)'],
  ['UTTS_GIB', 'UTTS (GİB / TTB)'],
  ['OPET_OTOBIL', 'OPET OTOBİL'],
  ['PO_AUTOMATIC', 'PETROL OFİSİ AUTOMATIC'],
  ['SHELL_TTS', 'SHELL TTS'],
  ['TRUSS_CANONICAL', 'TRUSS STANDART CSV'],
];

export const DEFAULT_LEDGER_IMPORT_DRAFT = Object.freeze({
  mode: 'YAKIT',
  sourceProfile: 'AUTO',
  text: '',
  preview: null,
  errorOut: null,
});

export default function LedgerImport({ onDone = null, draft = null, onDraftChange = null }) {
  const { role, toast } = useDash();
  const [localDraft, setLocalDraft] = useState(DEFAULT_LEDGER_IMPORT_DRAFT);
  const [busy, setBusy] = useState(false);

  const state = draft || localDraft;
  const { mode, sourceProfile, text, preview, errorOut } = state;
  const patchDraft = (patch) => {
    const apply = typeof onDraftChange === 'function' ? onDraftChange : setLocalDraft;
    apply((prev) => ({ ...(prev || DEFAULT_LEDGER_IMPORT_DRAFT), ...patch }));
  };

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
    patchDraft({ mode: nextMode, preview: null, errorOut: null });
  };

  const runPreview = async (csvInput = text, targetMode = mode, targetProfile = sourceProfile) => {
    if (busy || !String(csvInput || '').trim()) return;
    setBusy(true);
    patchDraft({ errorOut: null });
    const r = await previewLedgerImport(role, targetMode, csvInput, { sourceProfile: targetProfile });
    setBusy(false);
    if (r.ok) {
      patchDraft({ preview: r.data, errorOut: null });
    } else {
      patchDraft({ preview: r.data?.satirlar ? r.data : null, errorOut: r });
      toast(r);
    }
  };

  const onProfileChange = (e) => {
    const nextProfile = e.target.value;
    patchDraft({ sourceProfile: nextProfile, preview: null, errorOut: null });
    if (text.trim() && !busy) runPreview(text, mode, nextProfile);
  };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const t = await file.text();
    patchDraft({ text: t, preview: null, errorOut: null });
    e.target.value = '';
    await runPreview(t, mode, sourceProfile);
  };

  const onDownloadTemplate = () => {
    const slug = mode === 'BAKIM' ? 'bakim-toplu' : `yakit-${sourceProfile.toLowerCase()}`;
    downloadTemplateFile(slug, buildLedgerTemplateCsv(mode, sourceProfile), 'csv');
  };

  const commit = async () => {
    const gecerli = preview?.ozet?.gecerli ?? 0;
    if (busy || gecerli <= 0 || !text.trim()) return;
    setBusy(true);
    const r = await commitLedgerImport(role, mode, text, { sourceProfile });
    setBusy(false);
    toast(r);
    if (r.ok) {
      patchDraft({ text: '', preview: null, errorOut: null });
      if (typeof onDone === 'function') onDone(r.data);
    } else {
      patchDraft({ errorOut: r, ...(r.data?.satirlar ? { preview: r.data } : {}) });
    }
  };

  const gecerliCount = preview?.ozet?.gecerli ?? 0;
  const templateHeader = buildLedgerTemplateCsv(mode, sourceProfile).trimEnd();
  const formatHint = mode === 'BAKIM'
    ? `${templateHeader}\n<PLAKA>;<YYYY-AA-GG>;<BAKIM_TURU>;<TUTAR>;<SAYAC>;<SERVIS>;<FATURA_NO>;<NOT>`
    : `${templateHeader}\n<PLAKA>;<YYYY-AA-GG>;<LITRE>;<TUTAR>;<SAYAC>;<ISTASYON>;<FATURA_NO>`;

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
            onChange={(e) => patchDraft({ text: e.target.value, preview: null, errorOut: null })}
            rows={8}
            spellCheck={false}
            placeholder={formatHint}
            aria-label="CSV içeriği"
          />
          <div className="dx-imp__a">
            <label className="dx-btn dx-btn--xs dx-btn--ghost dx-file">
              DOSYA SEÇ (.csv)
              <input data-testid="ledger-csv-file" type="file" accept=".csv,text/csv" disabled={busy} onChange={onFile} />
            </label>
            <button
              type="button"
              data-testid="ledger-template-btn"
              className="dx-btn dx-btn--xs dx-btn--ghost"
              disabled={busy}
              onClick={onDownloadTemplate}
            >
              BOŞ ŞABLON İNDİR (.CSV)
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
