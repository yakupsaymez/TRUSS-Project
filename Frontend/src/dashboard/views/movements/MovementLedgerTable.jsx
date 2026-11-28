import { Tag, Money } from '../../shell/ui.jsx';
import { fmtDate, nf } from '../../data/format.js';

const turTone = { YAKIT: 'ok', SAYAC: 'mute', ZIMMET: 'amb2', BAKIM: 'mute' };

const resolveDossierTab = (tur) => {
  if (tur === 'YAKIT') return 'yakit';
  if (tur === 'BAKIM') return 'bakim';
  if (tur === 'ZIMMET') return 'zimmet';
  return 'sayac';
};

export default function MovementLedgerTable({
  rows,
  showFuelManage,
  showMaintManage,
  onOpenVehicle,
  onEditFuel,
  onDeleteFuel,
  onEditMaint,
  onDeleteMaint,
}) {
  const showActCol = showFuelManage || showMaintManage;

  return (
    <div className="dx-tablewrap dx-tablewrap--tall">
      <table className="dx-table dx-table--dense">
        <thead>
          <tr>
            <th>Tarih</th>
            <th>Varlık</th>
            <th>Tür</th>
            <th className="c-h1">Açıklama</th>
            <th className="c-num">Miktar</th>
            <th className="c-num c-h2">Sayaç</th>
            <th className="c-num">Tutar</th>
            <th className="c-h2">Belge</th>
            <th>Bayrak</th>
            {showActCol && <th className="c-act"><span className="dx-sr">Eylem</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              className={r.flag ? 'is-sig' : ''}
              onClick={() => onOpenVehicle(r.arac_id, { tab: resolveDossierTab(r.tur), fill: r.tur === 'YAKIT' ? r.id : null })}
            >
              <td className="c-mono">{fmtDate(r.tarih)}</td>
              <td><b className="c-mono">{r.kod}</b></td>
              <td><Tag tone={turTone[r.tur]}>{r.tur === 'SAYAC' ? 'SAYAÇ' : r.tur === 'ZIMMET' ? 'ZİMMET' : r.tur}</Tag></td>
              <td className="c-h1 c-wrap">{r.aciklama}</td>
              <td className="c-num">
                {r.tur === 'SAYAC' && r.miktar ? '+' : ''}
                {nf(r.miktar, r.birim === 'L' ? 1 : 0)} <i className="dx-unit">{r.birim}</i>
              </td>
              <td className="c-num c-h2">{r.sayac == null ? '—' : nf(r.sayac)}</td>
              <td className="c-num">{r.tur === 'YAKIT' || r.tur === 'BAKIM' || r.tutar != null ? <Money v={r.tutar} compact /> : <span className="dx-dim">—</span>}</td>
              <td className="c-h2 c-mono">{r.belge_no}</td>
              <td>{r.flag ? <Tag tone="sig">{r.flag}</Tag> : <span className="dx-dim">—</span>}</td>
              {showActCol && (
                <td className="c-act" onClick={(e) => e.stopPropagation()}>
                  {showFuelManage && r.tur === 'YAKIT' && r.yakit_id && !r.arsivlendi_mi ? (
                    <span className="dx-vault__d">
                      <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => onEditFuel(r)} data-testid="btn-edit-fuel-row">DÜZENLE</button>
                      <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => onDeleteFuel(r)} data-testid="btn-delete-fuel-row">SİL</button>
                    </span>
                  ) : showMaintManage && r.tur === 'BAKIM' && r.bakim_id && !r.arsivlendi_mi ? (
                    <span className="dx-vault__d">
                      <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => onEditMaint(r)} data-testid="btn-edit-maint-row">DÜZENLE</button>
                      <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => onDeleteMaint(r)} data-testid="btn-delete-maint-row">SİL</button>
                    </span>
                  ) : (
                    <span className="dx-dim">—</span>
                  )}
                </td>
              )}
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={showActCol ? 10 : 9} className="dx-empty">Filtreyle eşleşen hareket yok.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
