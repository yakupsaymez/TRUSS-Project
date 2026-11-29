import { Money, Tag } from '../shell/ui.jsx';
import { nf } from '../data/format.js';

/** ADD-17: TcoSpectrum üstü canlı kurumsal aylık bütçe göstergesi (finans kapılı). */
export default function TcoBudgetMeter({ butceSummary, onOpenSettings }) {
  const b = butceSummary?.butce;
  const m = butceSummary?.mevcut_ay;
  const totalTarget = Number.isFinite(Number(b?.toplam_butce)) ? Number(b.toplam_butce) : 0;
  const yakitTarget = Number.isFinite(Number(b?.aylik_yakit_butcesi)) ? Number(b.aylik_yakit_butcesi) : 0;
  const bakimTarget = Number.isFinite(Number(b?.aylik_bakim_butcesi)) ? Number(b.aylik_bakim_butcesi) : 0;
  const spent = Number.isFinite(Number(m?.toplam_gerceklesen)) ? Number(m.toplam_gerceklesen) : 0;
  const pct = Number.isFinite(Number(m?.kullanim_yuzdesi)) ? Number(m.kullanim_yuzdesi) : 0;
  const isDefined = totalTarget > 0;
  const isOver = isDefined && (Boolean(m?.asim) || spent > totalTarget);
  const barWidth = isDefined ? Math.min(100, Math.max(0, pct)) : 0;

  return (
    <div
      className="dx-panel fig"
      style={{ marginBottom: 12, borderColor: isOver ? 'var(--sig)' : undefined }}
      data-testid="tco-budget-meter"
      data-over={isOver ? '1' : '0'}
    >
      <div className="dx-pb" style={{ display: 'grid', gap: 8, padding: '10px 14px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 12 }}>
            <span className="dx-code">KURUMSAL AYLIK BÜTÇE ({m?.ay || 'CARİ AY'})</span>
            {isDefined ? (
              <>
                <b><Money v={spent} /></b>
                <span className="dx-dim">/</span>
                <span data-testid="tco-budget-target"><Money v={totalTarget} /></span>
                <small className="dx-dim">(Yakıt <Money v={yakitTarget} compact /> · Bakım <Money v={bakimTarget} compact />)</small>
                <Tag tone={isOver ? 'sig' : pct >= 80 ? 'amb' : 'ok'}>
                  {isOver ? `AŞIM · %${nf(pct, 1)}` : `%${nf(pct, 1)} DOLULUK`}
                </Tag>
              </>
            ) : (
              <span className="dx-dim">Aylık bütçe hedefi tanımlanmadı (0 ₺)</span>
            )}
          </div>
          <button
            type="button"
            className={isDefined ? 'dx-linkbtn' : 'dx-btn dx-btn--xs dx-btn--sig'}
            onClick={onOpenSettings}
            data-testid="btn-goto-budget-settings"
          >
            {isDefined ? <small>09 AYAR · BÜTÇE →</small> : '09 AYAR → BÜTÇE TANIMLA'}
          </button>
        </div>
        {isDefined && (
          <div className="dx-split" aria-label="Aylık bütçe doluluk çubuğu">
            <i style={{ width: `${barWidth.toFixed(1)}%`, background: isOver ? 'var(--sig)' : 'var(--ink-2)' }} />
            <span>
              GERÇEKLEŞEN %{nf(pct, 1)} · {isOver ? 'HEDEF AŞILDI (#FF5B14)' : 'BÜTÇE KORİDORUNDA'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
