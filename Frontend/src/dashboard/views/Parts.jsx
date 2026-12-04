import { lazy, Suspense, useMemo, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Seg, Tag, Money } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { scopeAssets, can, canManageBakim } from '../data/rbac.js';
import { partsFlat, assetLabel, WO_LIVE, WO_LABEL } from '../data/derive.js';
import { prefillFromPart } from '../data/prefill.js';
import { nf } from '../data/format.js';
import WearMicrometer from '../charts/WearMicrometer.jsx';
import { fold } from '../../lib/rand.js';

const LazyPartFormDrawer = lazy(() => import('../components/drawers/PartFormDrawer.jsx'));
const LazyPartActionModal = lazy(() => import('../components/drawers/PartActionModal.jsx'));

const LIMIT = { 10: 0.1, 25: 0.25, ALL: 9 };
const toneOf = (p) => (p.kalan <= 0 ? 'sig' : p.ratio < 0.1 ? 'amb' : p.ratio < 0.25 ? 'amb2' : 'mute');

export default function Parts() {
  const { role, compose, go, openVehicle } = useDash();
  const S = useStore((s) => s);
  const scopedAll = useMemo(() => scopeAssets(role, S.assets), [role, S.assets]);
  const assets = useMemo(() => scopedAll.filter((a) => a.durum !== 'ARSIV'), [scopedAll]);
  const all = useMemo(() => partsFlat(assets), [assets]);
  const [th, setTh] = useState('25');
  const [tip, setTip] = useState('ALL');
  const [q, setQ] = useState('');
  const [partDrawer, setPartDrawer] = useState(null);
  const [partAction, setPartAction] = useState(null);
  const openByPart = useMemo(() => new Map(S.is_emirleri.filter((w) => w.parca_id && WO_LIVE(w)).map((w) => [w.parca_id, w])), [S.is_emirleri]);
  const canOpen = can(role, 'is_emri.ac');
  const canManageParts = canManageBakim(role);

  const f = fold(q.trim());
  const rows = all.filter((p) => p.ratio < LIMIT[th] && (tip === 'ALL' || p.asset.sayac_turu === tip) && (!f || fold(`${p.parca_adi} ${p.asset.kod} ${assetLabel(p.asset)} ${p.asset.marka_model}`).includes(f)));
  const exceeded = all.filter((p) => p.kalan <= 0).length;
  const under10 = all.filter((p) => p.kalan > 0 && p.ratio < 0.1).length;
  const under25 = all.filter((p) => p.ratio >= 0.1 && p.ratio < 0.25).length;

  return (
    <div className="dx-view">
      <ViewHead
        idx="04"
        kicker="PARÇA TAKİBİ · ÖMÜR"
        title="Parça Ömrü Mikrometresi"
        serif="Depo rafını değil, aracın üzerindeki parçayı sayarız."
        meta={
          <>
            <span>İZLENEN <b>{all.length}</b></span>
            <span>AŞILDI <b className={exceeded ? 'is-sig' : ''}>{exceeded}</b></span>
            <span>&lt; %10 <b>{under10}</b> · %10–25 <b>{under25}</b></span>
            <span>AÇIK EMİRLİ <b>{openByPart.size}</b></span>
          </>
        }
      />
      <div className="dx-grid2 dx-grid2--wide">
        <Panel
          code="PRT.01"
          title="Eşik Altı Parçalar"
          sub="Kalan KM ve çalışma saati takibi · Tek tıkla ön-dolgulu iş emri ve sayaç sıfırlama"
          bodyClass="dx-pb--flush"
          actions={
            canManageParts && assets.length > 0 ? (
              <div className="dx-ph__a">
                <button type="button" className="dx-btn dx-btn--xs dx-btn--line" data-testid="btn-open-parts-predictive" onClick={() => window.dispatchEvent(new CustomEvent('truss:open-predictive-isg', { detail: { tab: 'predictive' } }))}>
                  KESTİRİMCİ TAKVİM
                </button>
                <button
                  type="button"
                  data-testid="btn-open-part-create"
                  className="dx-btn dx-btn--xs dx-btn--solid"
                  onClick={() => setPartDrawer({ key: `pcreate-${Date.now()}`, mode: 'create', part: null })}
                >
                  + PARÇA TANIMLA
                </button>
              </div>
            ) : null
          }
        >
          <div className="dx-filters">
            <label className="dx-search">
              <span aria-hidden="true">⌕</span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Parça, araç kodu, plaka…" aria-label="Parçalarda ara" />
            </label>
            <Seg label="Eşik" value={th} onChange={setTh} options={[['10', 'EŞİK < %10'], ['25', 'EŞİK < %25'], ['ALL', 'TÜMÜ']]} />
            <Seg label="Sayaç" value={tip} onChange={setTip} options={[['ALL', 'KM + SMH'], ['KM', 'KM'], ['SMH', 'SMH']]} />
          </div>
          <div className="dx-tablewrap">
            <table className="dx-table">
              <thead>
                <tr>
                  <th>Parça</th>
                  <th>Varlık</th>
                  <th className="c-num c-h1">Takılma</th>
                  <th className="c-num c-h2">Ömür</th>
                  <th className="c-num">Kalan</th>
                  <th className="c-h1">Mikrometre</th>
                  <th className="c-act"><span className="dx-sr">Eylem</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => {
                  const u = p.asset.sayac_turu;
                  const wo = openByPart.get(p.id);
                  const hot = p.kalan <= 0 || p.ratio < 0.1;
                  return (
                    <tr key={p.id} className={hot ? `is-${toneOf(p)}` : ''}>
                      <td>
                        <span className="dx-cell-id">
                          <b>{p.parca_adi}</b>
                          <small>{p.id} · <Money v={p.maliyet} compact /></small>
                        </span>
                      </td>
                      <td>
                        <button type="button" className="dx-linkbtn" onClick={() => openVehicle(p.asset.id, { tab: 'parca' })}>
                          <b>{p.asset.kod}</b> <small>{assetLabel(p.asset)}</small>
                        </button>
                      </td>
                      <td className="c-num c-h1">{nf(p.takilma_sayac)} <i className="dx-unit">{u}</i></td>
                      <td className="c-num c-h2">{nf(p.omur)} <i className="dx-unit">{u}</i></td>
                      <td className="c-num"><Tag tone={toneOf(p)}>{p.kalan <= 0 ? `AŞIM ${nf(p.kalan)}` : nf(p.kalan)}</Tag></td>
                      <td className="c-h1">
                        <span className="dx-zbar dx-zbar--life" aria-label={`%${nf(p.ratio * 100)} ömür kaldı`}>
                          <i className="dx-zbar__fill" style={{ width: `${Math.max(0, Math.min(1, p.ratio)) * 100}%` }} />
                          <i className="dx-zbar__mk" style={{ left: '10%' }} />
                        </span>
                        <small className="dx-sub">%{nf(p.ratio * 100)}</small>
                      </td>
                      <td className="c-act">
                        <span className="dx-vault__d">
                          {wo ? (
                            <button type="button" className="dx-btn dx-btn--xs dx-btn--lock" onClick={() => go('is-emirleri')} title={`Mükerrer emir kilitli · ${wo.baslik}`} data-locked-wo={wo.id}>
                              🔒 {wo.id} · {WO_LABEL[wo.durum]}
                            </button>
                          ) : (
                            <button type="button" className={`dx-btn dx-btn--xs ${p.kalan <= 0 ? 'dx-btn--sig' : 'dx-btn--line'}`} disabled={!canOpen} onClick={() => compose(prefillFromPart(p))}>
                              {hot ? 'İŞ EMRİ →' : 'PLANLA →'}
                            </button>
                          )}
                          {canManageParts && (
                            <>
                              <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setPartAction({ key: `rst-${p.parca_id}-${Date.now()}`, mode: 'reset', part: p })} data-testid="btn-reset-part">
                                YENİLE (SIFIRLA)
                              </button>
                              <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setPartDrawer({ key: `pedit-${p.parca_id}-${Date.now()}`, mode: 'edit', part: p })} data-testid="btn-edit-part">
                                DÜZENLE
                              </button>
                              <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => setPartAction({ key: `pdel-${p.parca_id}-${Date.now()}`, mode: 'delete', part: p })} data-testid="btn-delete-part">
                                SİL
                              </button>
                            </>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && (
                  <tr>
                    <td colSpan={7} className="dx-empty">Eşik altında parça yok · {all.length} parça güvenli bantta.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel code="PRT.02" title="Aşınma Yığını" sub="sıfırın solu = ömür aşımı · imleçle eşik tarayın">
          <WearMicrometer parts={all} limit={16} />
        </Panel>
      </div>
      {partDrawer && (
        <Suspense fallback={null}>
          <LazyPartFormDrawer
            key={partDrawer.key}
            open={Boolean(partDrawer)}
            mode={partDrawer.mode}
            assets={scopedAll}
            part={partDrawer.part}
            onClose={() => setPartDrawer(null)}
            onSaved={() => setTh('ALL')}
          />
        </Suspense>
      )}
      {partAction && (
        <Suspense fallback={null}>
          <LazyPartActionModal
            key={partAction.key}
            open={Boolean(partAction)}
            mode={partAction.mode}
            part={partAction.part}
            onClose={() => setPartAction(null)}
            onDone={() => { if (partAction.mode === 'reset') setTh('ALL'); }}
          />
        </Suspense>
      )}
    </div>
  );
}
