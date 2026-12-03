import { useCallback, useState } from 'react';
import useAuthStore from '@/store/useAuthStore';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { useDash } from '../../shell/context.js';
import { Drawer } from '../../shell/Shell.jsx';
import { Tag } from '../../shell/ui.jsx';
import { buildFleetOnboardingTemplateCsv, downloadTemplateFile } from './csvTemplateHelper.js';
import { previewFleetImportCsv, commitFleetImportCsv } from './fleetImportClient.js';
import FleetOnboardingPreview from './FleetOnboardingPreview.jsx';

const MAX_CSV_FILE_BYTES = 2 * 1024 * 1024;

export default function FleetOnboardingDrawer({ open, onClose }) {
  const { user, toast } = useDash();
  const authUser = useAuthStore((s) => s.user);
  const isSuspended = user?.org_aktif === false || authUser?.org_aktif === false;

  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const safeClose = useCallback(() => {
    if (!busy) onClose?.();
  }, [busy, onClose]);

  const handleDownloadTemplate = () => {
    downloadTemplateFile('truss-filo-kurulum', buildFleetOnboardingTemplateCsv(), 'csv');
  };

  const handleTextChange = (e) => {
    setCsvText(e.target.value);
    setPreview(null);
    setError(null);
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_CSV_FILE_BYTES) {
      setPreview(null);
      setError({ status: 413, message: 'Seçilen CSV dosyası 2 MB üst sınırını aşıyor. Lütfen dosyayı bölerek yükleyin.' });
      return;
    }
    try {
      const content = await file.text();
      setCsvText(content);
      setPreview(null);
      setError(null);
    } catch {
      setPreview(null);
      setError({ status: 400, message: 'CSV dosyası okunamadı. Lütfen UTF-8 kodlamalı geçerli bir dosya seçin.' });
    }
  };

  const handlePreview = async () => {
    if (busy || !csvText.trim()) return;
    setBusy(true);
    setError(null);
    const r = await previewFleetImportCsv(csvText);
    setBusy(false);
    if (r.ok && r.data) {
      setPreview(r.data);
      setError(null);
    } else {
      setPreview(null);
      setError(r);
      toast(r);
    }
  };

  const validCount = preview?.summary?.validCount ?? 0;
  const canCommit = validCount > 0 && !busy && !isSuspended;

  const handleCommit = async () => {
    if (!canCommit || !csvText.trim()) return;
    setBusy(true);
    setError(null);
    const r = await commitFleetImportCsv(csvText);
    setBusy(false);
    if (r.ok) {
      emitDataChanged(DATA_SCOPES.VEHICLE);
      toast(r);
      setCsvText('');
      setPreview(null);
      setError(null);
      onClose?.();
    } else {
      setError(r);
      toast(r);
    }
  };

  const formatHint = `${buildFleetOnboardingTemplateCsv().trimEnd()}\n<PLAKA>;<KATEGORI>;<MARKA>;<MODEL>;<YIL>;<KM|SMH>;<SAYAC>;<YYYY-AA-GG>...`;

  return (
    <Drawer open={open} onClose={safeClose} label="Toplu Filo Kurulum Sihirbazı">
      <div data-testid="drawer-fleet-onboarding" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <div className="dx-dos__h" style={{ paddingBottom: 12 }}>
          <div className="dx-dos__top">
            <span className="dx-code">REG.CSV · GÜN-0 KURUMSAL FİLO KURULUM SİHİRBAZI</span>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={safeClose}>KAPAT ×</button>
          </div>
          <div className="dx-dos__title">
            <h2>Toplu Filo Kurulum Sihirbazı</h2>
            <Tag tone="ok">2 ADIMLI DOĞRULAMA</Tag>
            <Tag tone="mute">EN FAZLA 500 ARAÇ</Tag>
          </div>
        </div>

        <div className="dx-dos__body dx-stack">
          {isSuspended && (
            <div className="dx-panel fig" role="status">
              <div className="dx-pb"><p className="dx-verdict is-err">Kurum hesabınız salt-okunur askı modundadır. Önizleme çalıştırabilirsiniz ancak filoya yeni araç kaydedilemez.</p></div>
            </div>
          )}

          {error && (
            <div className="dx-panel fig" role="alert" data-testid="fleet-import-error">
              <div className="dx-pb"><p className="dx-verdict is-err"><b>İşlem Uyarısı ({error.status || 400}):</b> {error.message || 'CSV doğrulama işlemi tamamlanamadı.'}</p></div>
            </div>
          )}

          <div className="dx-panel">
            <div className="dx-pb dx-stack">
              <div className="dx-imp__a">
                <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" data-testid="btn-fleet-import-template" disabled={busy} onClick={handleDownloadTemplate}>
                  Boş Şablon İndir (.CSV)
                </button>
                <label className="dx-btn dx-btn--xs dx-btn--ghost dx-file">
                  CSV Dosyası Seç
                  <input type="file" accept=".csv,text/csv" data-testid="input-fleet-import-file" disabled={busy} onChange={handleFileChange} />
                </label>
                <button type="button" className="dx-btn dx-btn--xs dx-btn--line" data-testid="btn-fleet-import-preview" disabled={busy || !csvText.trim()} onClick={handlePreview}>
                  {busy && !preview ? 'Doğrulanıyor…' : '1 · Doğrula ve Önizle'}
                </button>
                <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" data-testid="btn-fleet-import-commit" disabled={!canCommit} onClick={handleCommit}>
                  {busy && preview ? 'Kaydediliyor…' : `2 · Filoya Kaydet (${validCount})`}
                </button>
              </div>

              <textarea
                data-testid="textarea-fleet-import-csv"
                value={csvText}
                onChange={handleTextChange}
                rows={7}
                spellCheck={false}
                placeholder={formatHint}
                aria-label="Toplu filo CSV metni"
              />
            </div>
          </div>

          <FleetOnboardingPreview preview={preview} />
        </div>
      </div>
    </Drawer>
  );
}
