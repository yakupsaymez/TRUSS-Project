import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Drawer } from '../../shell/Shell.jsx';
import { Tag } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { can, canCreateFuel, scopeAssets } from '../../data/rbac.js';
import { nf } from '../../data/format.js';
import { adaptZimmetRowsForAsset, canRecordInspection, fetchAssetHandoversLive } from '../dossier/inspectionClient.js';
import { isStandalonePwa, resolveScopedQrAsset, subscribePwaInstallState, triggerPwaInstallPrompt } from './pwaFieldRuntime.js';

const LazyInspectionComposerDrawer = lazy(() => import('./InspectionComposerDrawer.jsx'));
const LazyFuelEntryDrawer = lazy(() => import('./FuelEntryDrawer.jsx'));
const LazyIsgComplianceDrawer = lazy(() => import('../dossier/IsgComplianceDrawer.jsx'));

export default function QrFieldActionDrawer({ open, initialQuery = '', onClose }) {
  const { role, user, openVehicle, compose, toast } = useDash();
  const S = useStore((s) => s);
  const scopedList = useMemo(() => scopeAssets(role, S.assets || []), [role, S.assets]);

  const [override, setOverride] = useState({ key: initialQuery, id: null });
  const [zimmetRows, setZimmetRows] = useState([]);
  const [subDrawer, setSubDrawer] = useState(null);
  const [pwaState, setPwaState] = useState(() => ({ canPromptInstall: false, standalone: isStandalonePwa() }));

  const manualId = override.key === initialQuery ? override.id : null;
  const trimmedQuery = String(initialQuery || '').trim();
  const resolvedFromQuery = useMemo(
    () => (trimmedQuery ? resolveScopedQrAsset(trimmedQuery, role, S.assets) : null),
    [trimmedQuery, role, S.assets]
  );
  const showUnassignedWarning = Boolean(trimmedQuery && !resolvedFromQuery && manualId === null);

  const targetAsset = useMemo(() => {
    if (manualId !== null) return scopedList.find((a) => a.id === manualId) || null;
    if (trimmedQuery) return resolvedFromQuery;
    return scopedList.find((a) => a.durum !== 'ARSIV') || scopedList[0] || null;
  }, [manualId, trimmedQuery, resolvedFromQuery, scopedList]);

  useEffect(() => subscribePwaInstallState(setPwaState), []);

  useEffect(() => {
    if (!open || !targetAsset?.arac_id) { setZimmetRows([]); return undefined; }
    let alive = true;
    const ctrl = new AbortController();
    fetchAssetHandoversLive(targetAsset.arac_id, ctrl.signal)
      .then((rows) => { if (alive && !ctrl.signal.aborted) setZimmetRows(rows); })
      .catch(() => null);
    return () => { alive = false; ctrl.abort(); };
  }, [open, targetAsset?.arac_id]);

  const { activeAssignment: fetchedAssignment } = useMemo(
    () => adaptZimmetRowsForAsset(zimmetRows, targetAsset?.sayac_turu === 'SMH'),
    [zimmetRows, targetAsset?.sayac_turu]
  );

  const activeAssignment = useMemo(() => {
    if (fetchedAssignment) return fetchedAssignment;
    if (!targetAsset) return null;
    const storeZd = (S.zimmet_devirleri || []).find((z) => z.arac_id === targetAsset.id && z.aktif);
    if (!storeZd?.atama_id) return null;
    return {
      atama_id: Number(storeZd.atama_id),
      arac_id: targetAsset.arac_id,
      sofor_user_id: Number(user?.user_id || targetAsset.zimmetli_surucu?.user_id || 0),
      sofor_ad_soyad: user?.ad || targetAsset.zimmetli_surucu?.ad || 'Sürücü',
      hasTeslimAlma: false,
      hasTeslimEtme: false,
    };
  }, [fetchedAssignment, targetAsset, S.zimmet_devirleri, user]);

  const isArchived = targetAsset?.durum === 'ARSIV';

  const handleInspectClick = () => {
    if (!targetAsset || isArchived) return;
    if (canRecordInspection(role, user, targetAsset, activeAssignment)) setSubDrawer('inspect');
    else { onClose?.(); openVehicle(targetAsset.id, { tab: 'zimmet' }); }
  };

  const handleInstallPwa = async () => {
    const res = await triggerPwaInstallPrompt();
    if (res.outcome === 'accepted') toast?.({ ok: true, status: 200, code: 'PWA_KURULDU', message: 'TRUSS Saha Komuta ana ekrana eklendi.' });
  };

  return (
    <Drawer open={open} onClose={onClose} label="Saha QR Hızlı İşlem ve Kurulum Kipi">
      <div data-testid="drawer-qr-field-action" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <div className="dx-dos__h" style={{ paddingBottom: 12 }}>
          <div className="dx-dos__top">
            <span className="dx-code">SAHA KOMUTA · QR HIZLI İŞLEM &amp; UYGULAMA KİPİ</span>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={onClose}>KAPAT ×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{targetAsset ? `${targetAsset.plaka || targetAsset.kod}` : 'Saha QR İşlem Merkezi'}</h2>
            {targetAsset && <Tag tone={isArchived ? 'err' : 'ok'}>{isArchived ? 'VEHICLE_ARCHIVED' : targetAsset.sayac_turu}</Tag>}
          </div>
        </div>

        <div className="dx-dos__body dx-stack">
          {showUnassignedWarning && (
            <div className="dx-panel fig" role="alert" data-testid="qr-field-unassigned-warning">
              <div className="dx-pb"><p className="dx-verdict is-err">Bu varlık hesabınıza zimmetli değil veya organizasyon envanterinde bulunamadı.</p></div>
            </div>
          )}

          <div className="dx-panel">
            <div className="dx-pb dx-stack">
              <label className="dx-select">
                <span className="dx-code" style={{ display: 'block', marginBottom: 6 }}>KAPSAM İÇİ VARLIK SEÇİMİ</span>
                <select data-testid="select-qr-field-asset" value={targetAsset?.id || ''} onChange={(e) => setOverride({ key: initialQuery, id: e.target.value })} aria-label="Saha işlem varlığı seçin">
                  <option value="">Varlık seçin…</option>
                  {scopedList.map((a) => <option key={a.id} value={a.id}>{a.plaka || a.kod} · {a.marka_model} ({a.sayac_turu})</option>)}
                </select>
              </label>

              {targetAsset && (
                <>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-2)' }}>
                    {targetAsset.marka_model} · Güncel Sayaç: <b>{nf(targetAsset.guncel_sayac, targetAsset.sayac_turu === 'SMH' ? 1 : 0)} {targetAsset.sayac_turu}</b>
                  </p>
                  {isArchived && <p className="dx-verdict is-err" role="status"><b>VEHICLE_ARCHIVED · Salt-Okunur:</b> Arşivlenmiş varlıkta saha kayıt yazma aksiyonları kapatılmıştır.</p>}
                  <div className="dx-chips" role="group" aria-label="Tek dokunuş saha aksiyonları">
                    {can(role, 'sayac.yaz') && <button type="button" className="dx-btn dx-btn--solid" data-testid="btn-qr-action-meter" disabled={isArchived} onClick={() => { onClose?.(); openVehicle(targetAsset.id, { tab: 'sayac' }); }}>Hızlı Sayaç Gir</button>}
                    <button type="button" className="dx-btn dx-btn--sig" data-testid="btn-qr-action-inspect" disabled={isArchived} onClick={handleInspectClick}>8-Maddeli Saha Muayenesi</button>
                    {canCreateFuel(role) && <button type="button" className="dx-btn dx-btn--line" data-testid="btn-qr-action-fuel" disabled={isArchived} onClick={() => setSubDrawer('fuel')}>Yakıt Fişi Kaydet</button>}
                    {can(role, 'is_emri.ac') && <button type="button" className="dx-btn dx-btn--line" data-testid="btn-qr-action-wo" disabled={isArchived} onClick={() => { onClose?.(); compose({ arac_id: targetAsset.id }); }}>Arıza / İş Emri Bildir</button>}
                    <button type="button" className="dx-btn dx-btn--ghost" data-testid="btn-qr-action-isg" onClick={() => setSubDrawer('isg')}>Şantiye İSG Sertifikası</button>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="dx-panel" data-testid="pwa-install-card">
            <div className="dx-pb dx-stack">
              <span className="dx-code">SAHA CİHAZ KURULUM KİPİ (PWA)</span>
              {pwaState.standalone ? (
                <p style={{ margin: 0 }}><Tag tone="ok">Saha Uygulama Kipi Aktif</Tag></p>
              ) : pwaState.canPromptInstall ? (
                <button type="button" className="dx-btn dx-btn--solid" onClick={handleInstallPwa}>Uygulamayı Ana Ekrana Kur</button>
              ) : (
                <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-2)' }}>Tam ekran saha erişimi için iOS Safari menüsünden Paylaş -&gt; Ana Ekrana Ekle, Android Chrome menüsünden Ana ekrana ekle adımını kullanın.</p>
              )}
            </div>
          </div>
        </div>

        {targetAsset && subDrawer && (
          <Suspense fallback={null}>
            {subDrawer === 'inspect' && activeAssignment && <LazyInspectionComposerDrawer open asset={targetAsset} activeAssignment={activeAssignment} onClose={() => setSubDrawer(null)} />}
            {subDrawer === 'fuel' && <LazyFuelEntryDrawer open mode="create" assets={scopedList} lockedAsset={targetAsset} onClose={() => setSubDrawer(null)} />}
            {subDrawer === 'isg' && <LazyIsgComplianceDrawer open asset={targetAsset} onClose={() => setSubDrawer(null)} />}
          </Suspense>
        )}
      </div>
    </Drawer>
  );
}
