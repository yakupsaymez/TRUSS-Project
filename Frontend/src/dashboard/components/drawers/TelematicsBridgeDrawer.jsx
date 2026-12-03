import { useState } from 'react';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { useDash } from '../../shell/context.js';
import { Drawer } from '../../shell/Shell.jsx';
import { Copy, Field, Seg, Tag } from '../../shell/ui.jsx';
import {
  TELEMATICS_PROVIDER_OPTIONS, TELEMATICS_SAMPLE_BY_PROVIDER,
  fetchTelematicsWebhookConfig, submitTelematicsIngest,
} from './telematicsClient.js';
import { buildTelematicsSchemaTemplate, downloadTemplateFile } from './csvTemplateHelper.js';

const STATUS_TONE = {
  UPDATED: 'ok', COORDS_ONLY: 'sig', NO_OP_UNCHANGED: 'mute',
  SKIPPED_STALE_METER: 'amb', SKIPPED_UNIT_MISMATCH: 'amb', SKIPPED_ARCHIVED: 'mute', UNMATCHED_PLATE: 'amb',
};

export default function TelematicsBridgeDrawer({ open, onClose }) {
  const { role, user, toast } = useDash();
  const isSystemAdmin = (user?.rol || role?.rol) === 'SYSTEM_ADMIN';

  const [provider, setProvider] = useState('AUTO');
  const [rawText, setRawText] = useState('');
  const [busy, setBusy] = useState(false);
  const [secretBusy, setSecretBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const [summary, setSummary] = useState(null);
  const [webhookCfg, setWebhookCfg] = useState(null);

  const onProviderChange = (nextProv) => {
    setProvider(nextProv);
    setBanner(null);
  };

  const onDownloadSchema = () => {
    const ext = provider === 'AUTO' || provider === 'ARVENTO' ? 'csv' : 'json';
    downloadTemplateFile(`telematik-${provider.toLowerCase()}`, buildTelematicsSchemaTemplate(provider), ext);
  };

  const onFilePick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setBanner({ ok: false, status: 413, code: 'TELEMATICS_PAYLOAD_TOO_LARGE', message: 'Dosya boyutu en fazla 1 MB olabilir.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setRawText(String(reader.result || ''));
    reader.readAsText(file, 'utf-8');
  };

  const handleIngest = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setBanner(null);
    const out = await submitTelematicsIngest({ provider, rawText });
    setBusy(false);
    setBanner(out);
    toast(out);
    if (out.ok && out.data) {
      setSummary(out.data);
      emitDataChanged(DATA_SCOPES.ALL, {
        source: 'telematics-ingest',
        updatedCount: out.data.updatedCount,
        coordsOnlyCount: out.data.coordsOnlyCount,
      });
    }
  };

  const handleRevealSecret = async () => {
    if (!isSystemAdmin || secretBusy) return;
    setSecretBusy(true);
    setBanner(null);
    try {
      const cfg = await fetchTelematicsWebhookConfig();
      setWebhookCfg(cfg);
      setBanner({ ok: true, status: 200, code: 'TELEMATICS_CONFIG_READY', message: `Epoch v${cfg.epoch} imzalama anahtarı doğrulandı.` });
    } catch (err) {
      const status = err?.response?.status || 403;
      const code = err?.response?.data?.code || 'TELEMATICS_CONFIG_DENIED';
      const message = err?.response?.data?.message || err?.response?.data?.error || 'Webhook anahtarı görüntülenemedi.';
      setBanner({ ok: false, status, code, message });
    } finally {
      setSecretBusy(false);
    }
  };

  return (
    <Drawer open={open} onClose={onClose} label="Telematik ve GPS Köprüsü">
      <div className="dx-dos__h" data-testid="drawer-telematics-bridge">
        <div className="dx-dos__top">
          <span className="dx-code">TEL.09 · SALT-YAZILIM TELEMATİK &amp; GPS KÖPRÜSÜ</span>
          <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={onClose} data-testid="btn-close-telematics">KAPAT ×</button>
        </div>
        <div className="dx-dos__title">
          <h2>TELEMATİK &amp; GPS KÖPRÜSÜ</h2>
          <Tag tone="sig">ARVENTO · TRIO · MOBİLİZ</Tag>
          <Tag tone="mute">MAX 500 KAYIT</Tag>
        </div>
        <div style={{ paddingBottom: 12 }}>
          <Seg label="Telematik sağlayıcı profili" value={provider} onChange={onProviderChange} options={TELEMATICS_PROVIDER_OPTIONS} />
        </div>
      </div>

      <div className="dx-dos__body dx-stack">
        {banner && (
          <div className="dx-panel fig" role="status" data-testid="telematics-banner">
            <div className="dx-pb"><p className={`dx-verdict ${banner.ok ? 'is-ok' : 'is-err'}`}><b>{banner.status} · {banner.code}</b> {banner.message}</p></div>
          </div>
        )}

        <form className="dx-panel" onSubmit={handleIngest} noValidate>
          <div className="dx-pb dx-stack">
            <div className="dx-tools">
              <span className="dx-code">TOPLU JSON / CSV TELEMATİK AKTARIMI (POST /api/telematik/ingest)</span>
              <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={onDownloadSchema} data-testid="telematics-template-btn">
                BOŞ ŞABLON İNDİR
              </button>
              <label className="dx-btn dx-btn--xs dx-btn--line" style={{ cursor: 'pointer' }}>
                DOSYA SEÇ (.CSV/.JSON)<input type="file" accept=".csv,.json,.txt" onChange={onFilePick} hidden />
              </label>
            </div>
            <Field label="telematik_paketi (JSON dizisi/zarfı veya ; , TAB ayraçlı CSV)">
              <textarea
                rows={6}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={TELEMATICS_SAMPLE_BY_PROVIDER[provider] || ''}
                spellCheck={false}
                data-testid="telematics-payload-input"
              />
            </Field>
            <div className="dx-flow__a">
              <button type="submit" className="dx-btn dx-btn--solid" disabled={busy || !rawText.trim()} data-testid="telematics-ingest-btn">
                {busy ? 'AKTARILIYOR…' : 'TELEMATİK PAKETİNİ İŞLE ↵'}
              </button>
            </div>
          </div>
        </form>

        {summary && (
          <div className="dx-panel" data-testid="telematics-ingest-summary">
            <div className="dx-pb dx-stack">
              <span className="dx-code">AKTARIM ÖZETİ · SAĞLAYICI: {summary.detectedProvider}</span>
              <dl className="dx-facts">
                <div><dt>TOPLAM KAYIT</dt><dd>{summary.totalReceived}</dd></div>
                <div><dt>SAYAÇ GÜNCELLENEN</dt><dd data-testid="telematics-updated-count">{summary.updatedCount}</dd></div>
                <div><dt>YALNIZ KONUM</dt><dd data-testid="telematics-coords-count">{summary.coordsOnlyCount}</dd></div>
                <div><dt>ATLANAN / KORUNAN</dt><dd data-testid="telematics-skipped-count">{summary.skippedCount}</dd></div>
              </dl>
              <ol className="dx-reqlist" style={{ maxHeight: 220 }}>
                {(summary.results || []).slice(0, 40).map((r) => (
                  <li key={r.index} className="dx-req">
                    <span className="dx-req__h">
                      <b>{r.plaka || `#${r.index + 1}`}</b>
                      <Tag tone={STATUS_TONE[r.status] || 'err'}>{r.status}</Tag>
                      {r.unit && <Tag tone="mute">{r.unit}</Tag>}
                    </span>
                    <span className="dx-req__m">{r.meterValue !== undefined ? `Sayaç: ${r.meterValue}` : ''}{r.lat != null ? ` · GPS: (${r.lat}, ${r.lng})` : ''}{r.message ? ` · ${r.message}` : ''}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}

        {isSystemAdmin && (
          <div className="dx-panel" data-testid="telematics-webhook-panel">
            <div className="dx-pb dx-stack">
              <div className="dx-tools">
                <span className="dx-code">İMZALI WEBHOOK KANCASI · HMAC-SHA256 (SYSTEM_ADMIN · 2FA)</span>
                <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={secretBusy} onClick={handleRevealSecret} data-testid="telematics-reveal-secret-btn">
                  {secretBusy ? 'DOĞRULANIYOR…' : webhookCfg ? 'ANAHTARI YENİLE' : 'WEBHOOK ANAHTARINI GÖSTER'}
                </button>
              </div>
              {webhookCfg && (
                <dl className="dx-kunye" data-testid="telematics-webhook-details">
                  <div><dt>webhook_url</dt><dd><code>{webhookCfg.webhookPath}</code><Copy text={webhookCfg.webhookUrl} label="Webhook URL kopyala" /></dd></div>
                  <div><dt>aktif_epoch</dt><dd><b>v{webhookCfg.epoch}</b> · {webhookCfg.replayWindowSeconds} sn replay kalkanı</dd></div>
                  <div><dt>hmac_secret</dt><dd><code data-testid="telematics-secret-value">{webhookCfg.signingSecret}</code><Copy text={webhookCfg.signingSecret} label="HMAC anahtarını kopyala" /></dd></div>
                  <div><dt>imza_sablonu</dt><dd><code>{webhookCfg.signatureTemplate}</code></dd></div>
                </dl>
              )}
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
