import { useMemo } from 'react';
import { useDash } from '../../shell/context.js';
import { Drawer } from '../../shell/Shell.jsx';
import { Tag } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import {
  encodeQrMatrix,
  buildQrSvgPath,
  buildAssetQrUrl,
  buildPrintableQrLabelHtml,
} from './qrSvgEncoder.js';

function triggerHtmlBlobDownload(html, filename) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function AssetQrLabelDrawer({ asset, open, onClose }) {
  const { user, toast } = useDash();
  const org = useStore((s) => s.org);

  const origin = typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : 'https://app.trussfleet.com';

  const qrData = useMemo(() => {
    if (!asset) return null;
    const url = buildAssetQrUrl(origin, asset);
    const matrix = encodeQrMatrix(url);
    const margin = 3;
    const total = matrix.size + margin * 2;
    return {
      url,
      version: matrix.version,
      total,
      pathD: buildQrSvgPath(matrix.modules, margin),
    };
  }, [origin, asset]);

  if (!asset || !qrData) return null;

  const plaka = asset.plaka || asset.kod || asset.id;
  const orgName = org?.unvan || user?.org_unvan || 'TRUSS Kurumsal Filo';
  const meterUnit = asset.sayac_turu === 'SMH' ? 'SMH' : 'KM';

  const handleDownloadLabel = () => {
    const slug = String(plaka).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'arac';
    const filename = `truss-qr-etiket-${slug}.html`;
    const html = buildPrintableQrLabelHtml(asset, qrData.url, orgName);
    triggerHtmlBlobDownload(html, filename);
    toast?.({
      ok: true,
      status: 200,
      code: 'QR_ETIKET_INDIRILDI',
      message: `${filename} yazdırılabilir kapı/torpido etiketi olarak indirildi.`,
    });
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard?.writeText(qrData.url);
      toast?.({
        ok: true,
        status: 200,
        code: 'QR_BAGLANTI_KOPYALANDI',
        message: 'Araç saha QR derin bağlantısı panoya kopyalandı.',
      });
    } catch {
      toast?.({
        ok: false,
        status: 400,
        code: 'PANO_ERISIM_UYARISI',
        message: 'Tarayıcı pano erişimine izin vermedi; bağlantıyı ekrandan seçebilirsiniz.',
      });
    }
  };

  const handlePreviewField = () => {
    onClose?.();
    window.dispatchEvent(new CustomEvent('truss:open-qr-field', { detail: { query: asset.id } }));
  };

  return (
    <Drawer open={open} onClose={onClose} label="Araç Saha QR Kimlik Etiketi">
      <div data-testid="drawer-asset-qr-label" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <div className="dx-dos__h" style={{ paddingBottom: 12 }}>
          <div className="dx-dos__top">
            <span className="dx-code">ISO/IEC 18004 · SAHA QR KİMLİK ETİKETİ · {asset.id}</span>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={onClose}>KAPAT ×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{plaka}</h2>
            <Tag tone="ok">QR V{qrData.version}-L</Tag>
            <Tag tone="mute">{meterUnit}</Tag>
          </div>
        </div>

        <div className="dx-dos__body dx-stack">
          <div className="dx-panel">
            <div className="dx-pb" style={{ display: 'grid', gridTemplateColumns: '148px 1fr', gap: 16, alignItems: 'center' }}>
              <div style={{ background: '#ffffff', padding: 6, border: '1px solid var(--line-2, #2a2926)' }}>
                <svg
                  data-testid="asset-qr-svg-preview"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox={`0 0 ${qrData.total} ${qrData.total}`}
                  shapeRendering="crispEdges"
                  role="img"
                  aria-label={`${plaka} saha QR kodu`}
                  style={{ width: '100%', height: 'auto', display: 'block' }}
                >
                  <rect width={qrData.total} height={qrData.total} fill="#ffffff" />
                  <path d={qrData.pathD} fill="#0b0b0a" />
                </svg>
              </div>

              <div className="dx-stack" style={{ gap: 8 }}>
                <span className="dx-code">TRUSS SAHA KİMLİK ETİKETİ</span>
                <p style={{ margin: 0, fontWeight: 700 }}>{asset.marka_model}</p>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-2)' }}>
                  Sınıf: {asset.kategori_adi || asset.sinif?.ad || '—'} · Sayaç Birimi: {meterUnit}
                </p>
                <code style={{ fontSize: 11, wordBreak: 'break-all', color: 'var(--ink-2)' }}>{qrData.url}</code>
              </div>
            </div>
          </div>

          <div className="dx-panel">
            <div className="dx-pb dx-stack">
              <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-2)' }}>
                105×74 mm endüstriyel etiketi araç kapı içi veya torpido gözüne sabitleyin. Sürücü telefon kamerasıyla okuttuğunda doğrudan saha işlem kipine yönlendirilir.
              </p>
              <div className="dx-chips">
                <button type="button" className="dx-btn dx-btn--solid" data-testid="btn-download-qr-label" onClick={handleDownloadLabel}>
                  Etiketi İndir / Yazdır (HTML)
                </button>
                <button type="button" className="dx-btn dx-btn--line" data-testid="btn-copy-qr-url" onClick={handleCopyUrl}>
                  QR Bağlantısını Kopyala
                </button>
                <button type="button" className="dx-btn dx-btn--ghost" data-testid="btn-preview-qr-field" onClick={handlePreviewField}>
                  Saha Ekranını Önizle →
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
