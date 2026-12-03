import { lazy, Suspense, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Panel, Tag, Money, Field, Locked } from '../../shell/ui.jsx';
import { transitionWorkOrder, addCostItem, removeCostItem } from '../../data/api.js';
import { canManageBakim } from '../../data/rbac.js';
import { WO_LABEL, WO_FLOW, WO_LIVE, WO_TONE, PRIO_LABEL, CAT_LABEL, COST_LABEL, resolveWoUiCat, woTotal, assetLabel } from '../../data/derive.js';
import { dayDiff, fmtDate, fmtStamp, nf, todayISO } from '../../data/format.js';

const LazyWoCompleteDrawer = lazy(() => import('../../components/drawers/WoCompleteDrawer.jsx'));
const LazyWoEditDrawer = lazy(() => import('../../components/drawers/WoEditDrawer.jsx'));
const LazyWoCancelModal = lazy(() => import('../../components/drawers/WoCancelModal.jsx'));

const NEXT = { ACIK: ['DEVAM_EDIYOR', 'BAŞLAT → DEVAM'], DEVAM_EDIYOR: ['TAMAMLANDI', 'HIZLI TAMAMLA ✓'] };

export default function WoDetail({ wo, asset }) {
  const { role, toast, finance, openVehicle } = useDash();
  const [k, setK] = useState({ ad: '', tur: 'PARCA', miktar: '1', birim_fiyat: '' });
  const [busy, setBusy] = useState(false);
  const [activeOverlay, setActiveOverlay] = useState(null);
  const arch = asset?.durum === 'ARSIV';
  const live = WO_LIVE(wo);
  const hasTermin = Boolean(wo.termin);
  const left = hasTermin ? dayDiff(todayISO(), wo.termin) : null;
  const step = wo.durum === 'IPTAL' ? -1 : WO_FLOW.indexOf(wo.durum);
  const canManageWo = canManageBakim(role);

  const move = async (to) => {
    if (busy) return;
    setBusy(true);
    const r = await transitionWorkOrder(role, wo, to);
    setBusy(false);
    toast(r);
  };

  const addItem = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const r = await addCostItem(role, wo, k);
    setBusy(false);
    toast(r);
    if (r.ok) setK({ ad: '', tur: k.tur, miktar: '1', birim_fiyat: '' });
  };

  const delItem = async (kalemId) => {
    if (busy || !kalemId) return;
    setBusy(true);
    const r = await removeCostItem(role, wo, kalemId);
    setBusy(false);
    toast(r);
  };

  const closedLabel = {
    TAMAMLANDI: 'Tamamlandı',
    IPTAL: 'İptal Edildi',
    IPTAL_EDILDI: 'İptal Edildi',
    KAPANDI: 'Kapatıldı',
    KAPALI: 'Kapatıldı',
  }[wo.raw_durum] || WO_LABEL[wo.durum] || 'Kapatıldı';
  const sourceLabel = {
    MANUEL: 'Manuel Kayıt',
    MUAYENE: 'Zimmet Muayenesi',
    BELGE: 'Uyumluluk Belgesi',
    PARCA: 'Parça Ömrü',
    SURUCU: 'Sürücü Bildirimi',
  }[wo.kaynak] || wo.kaynak;
  const localizeNote = (txt) => ({
    'Is emri olusturuldu': 'İş emri oluşturuldu',
    'Durum guncellendi': 'Durum güncellendi',
    'Is emri tamamlandi': 'İş emri tamamlandı',
    'Is emri iptal edildi': 'İş emri iptal edildi',
  }[txt] || txt);

  return (
    <Panel
      code={wo.id}
      title={wo.baslik}
      sub={`${CAT_LABEL[resolveWoUiCat(wo)]} · Kaynak: ${sourceLabel}`}
      actions={
        live && !arch && canManageWo ? (
          <div className="dx-ph__a">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" disabled={busy} onClick={() => setActiveOverlay('complete')} data-testid="btn-open-wo-complete">
              TAMAMLA
            </button>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={busy} onClick={() => setActiveOverlay('edit')} data-testid="btn-open-wo-edit">
              DÜZENLE
            </button>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={() => setActiveOverlay('cancel')} data-testid="btn-open-wo-cancel">
              İPTAL ET
            </button>
          </div>
        ) : null
      }
    >
      {arch && (
        <p className="dx-verdict is-err">
          <b>409 VEHICLE_ARCHIVED</b> {asset.kod} arşivde · bu emir salt-okunur; durum ve kalem mutasyonları reddedilir
        </p>
      )}
      {wo.durum === 'IPTAL' && wo.red_iptal_nedeni && (
        <p className="dx-verdict is-err" data-testid="wo-cancel-reason-banner">
          <b>İPTAL NEDENİ</b> {wo.red_iptal_nedeni}
        </p>
      )}
      <ol className={`dx-flow ${wo.durum === 'IPTAL' ? 'is-cancel' : ''}`} aria-label="Durum akışı">
        {WO_FLOW.map((s, i) => (
          <li key={s} className={i < step ? 'is-done' : i === step ? 'is-on' : ''}>
            <i>{String(i + 1).padStart(2, '0')}</i>
            {WO_LABEL[s]}
          </li>
        ))}
        <li className={wo.durum === 'IPTAL' ? 'is-on is-x' : 'is-x'}>
          <i>×</i>
          {WO_LABEL.IPTAL}
        </li>
      </ol>
      <div className="dx-flow__a">
        {canManageWo && !arch && NEXT[wo.durum] && (
          <button type="button" className="dx-btn dx-btn--solid dx-btn--xs" disabled={busy} onClick={() => move(NEXT[wo.durum][0])}>
            {NEXT[wo.durum][1]}
          </button>
        )}
        {!live && (
          <span className="dx-dim">
            Kapalı iş emri ({closedLabel}){wo.olusulan_bakim_id ? ` · Bakım Kaydı #${wo.olusulan_bakim_id}` : ''} · Salt okunur kilitli (409 WORKORDER_ALREADY_CLOSED)
          </span>
        )}
      </div>
      <dl className="dx-facts dx-facts--3">
        <div>
          <dt>Varlık</dt>
          <dd>{asset ? <button type="button" className="dx-linkbtn" onClick={() => openVehicle(asset.id)}>{asset.kod} · {assetLabel(asset)}</button> : 'Sürücü belgesi'}</dd>
        </div>
        <div><dt>Durum</dt><dd><Tag tone={WO_TONE[wo.durum]}>{WO_LABEL[wo.durum]}</Tag></dd></div>
        <div><dt>Öncelik</dt><dd className={wo.oncelik === 'YUKSEK' || wo.oncelik === 'KRITIK' ? 'is-sig' : ''}>{PRIO_LABEL[wo.oncelik]}</dd></div>
        <div>
          <dt>Termin · UTC+3</dt>
          <dd className={hasTermin && left < 0 && live ? 'is-sig' : ''}>{hasTermin ? `${fmtDate(wo.termin)} · ${left < 0 ? `${-left} g gecikti` : `${left} g`}` : 'Planlanmadı'}</dd>
        </div>
        <div><dt>Atanan</dt><dd data-testid="wo-detail-servis">{wo.atanan}</dd></div>
        <div><dt>Oluşturma</dt><dd>{fmtDate(wo.olusturma)}</dd></div>
      </dl>
      {wo.aciklama && <p className="dx-note">{wo.aciklama}</p>}
      <section className="dx-sub">
        <h3 className="dx-h3"><span>KALEMLER</span> Parça ve işçilik dökümü · {finance ? 'Maliyet görünümü açık' : '₺ ••••·•• // FİNANS KİLİTLİ'}</h3>
        <table className="dx-mini" data-testid="wo-items-table">
          <thead>
            <tr>
              <th>Kalem</th>
              <th>Tür</th>
              <th className="c-num">Miktar</th>
              <th className="c-num">Birim</th>
              <th className="c-num">Tutar</th>
              {live && canManageWo && !arch && <th className="c-act"><span className="dx-sr">Sil</span></th>}
            </tr>
          </thead>
          <tbody>
            {wo.kalemler.map((x) => {
              const lineTotal = x.tutar != null ? x.tutar : (x.birim_fiyat != null ? x.miktar * x.birim_fiyat : null);
              return (
                <tr key={x.kalem_id || x.id}>
                  <td>{x.ad || x.aciklama}</td>
                  <td>{COST_LABEL[x.tur] || x.tur}</td>
                  <td className="c-num">{nf(x.miktar)}</td>
                  <td className="c-num"><Money v={x.birim_fiyat} compact /></td>
                  <td className="c-num"><Money v={lineTotal} compact /></td>
                  {live && canManageWo && !arch && (
                    <td className="c-act">
                      <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={() => delItem(x.kalem_id || x.id)} aria-label={`${x.ad || x.aciklama} sil`}>×</button>
                    </td>
                  )}
                </tr>
              );
            })}
            {!wo.kalemler.length && (
              <tr><td colSpan={live && canManageWo && !arch ? 6 : 5} className="dx-empty">Henüz iş emri kalemi eklenmedi.</td></tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>TOPLAM</td>
              <td className="c-num"><Money v={woTotal(wo)} /></td>
              {live && canManageWo && !arch && <td />}
            </tr>
          </tfoot>
        </table>
        {live && canManageWo && !arch && (
          <form className="dx-mform dx-mform--4" onSubmit={addItem} noValidate data-testid="wo-add-item-form">
            <Field label="Kalem Adı"><input name="kalem_ad" value={k.ad} onChange={(e) => setK((x) => ({ ...x, ad: e.target.value }))} placeholder="Parça veya işçilik açıklaması" /></Field>
            <Field label="Kalem Türü">
              <select name="kalem_tur" value={k.tur} onChange={(e) => setK((x) => ({ ...x, tur: e.target.value }))}>
                {Object.entries(COST_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            <Field label="Miktar"><input name="kalem_miktar" inputMode="decimal" value={k.miktar} onChange={(e) => setK((x) => ({ ...x, miktar: e.target.value }))} /></Field>
            {finance ? (
              <Field label="Birim Fiyat (₺)"><input name="kalem_birim_fiyat" inputMode="decimal" value={k.birim_fiyat} placeholder="0" onChange={(e) => setK((x) => ({ ...x, birim_fiyat: e.target.value }))} /></Field>
            ) : (
              <div className="dx-field"><span className="dx-field__l">Birim Fiyat</span><Locked>FİYAT KORUMALI</Locked></div>
            )}
            <button type="submit" className="dx-btn dx-btn--line" disabled={busy}>KALEM EKLE +</button>
          </form>
        )}
      </section>
      <section className="dx-sub">
        <h3 className="dx-h3"><span>GEÇMİŞ</span> Durum Geçmişi · İstanbul · UTC+3</h3>
        <ol className="dx-trail" data-testid="wo-history-trail">
          {wo.gecmis.map((g, i) => (
            <li key={`${g.raw_durum || g.durum}-${g.zaman || i}`} className={g.durum === 'IPTAL' ? 'is-x' : ''}>
              <span><b>{WO_LABEL[g.durum] || g.durum}</b>{g.ad_soyad ? ` · ${g.ad_soyad}` : ''}{g.aciklama ? ` — ${localizeNote(g.aciklama)}` : ''}</span>
              <span>{fmtStamp(g.zaman)}</span>
            </li>
          ))}
          {!wo.gecmis.length && <li className="dx-empty">Durum geçmişi kaydı yok.</li>}
        </ol>
      </section>
      {activeOverlay === 'complete' && (
        <Suspense fallback={null}>
          <LazyWoCompleteDrawer key={`comp-${wo.id}`} open wo={wo} asset={asset} onClose={() => setActiveOverlay(null)} />
        </Suspense>
      )}
      {activeOverlay === 'edit' && (
        <Suspense fallback={null}>
          <LazyWoEditDrawer key={`edit-${wo.id}`} open wo={wo} asset={asset} onClose={() => setActiveOverlay(null)} />
        </Suspense>
      )}
      {activeOverlay === 'cancel' && (
        <Suspense fallback={null}>
          <LazyWoCancelModal key={`cancel-${wo.id}`} open wo={wo} asset={asset} onClose={() => setActiveOverlay(null)} />
        </Suspense>
      )}
    </Panel>
  );
}
