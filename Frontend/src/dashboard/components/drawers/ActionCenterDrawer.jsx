import { useEffect, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Drawer } from '../../shell/Shell.jsx';
import { Seg, Tag } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { fmtStamp } from '../../data/format.js';
import {
  fetchActionCenterSummary,
  fetchNotificationStream,
  isActionCenterAbort,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../data/actionCenterClient.js';

const SEV_TONE = { kritik: 'sig', uyari: 'amb', bilgi: 'mute' };
const KAT_LABEL = {
  belge: 'BELGE VADESİ', bakim: 'BAKIM', parca: 'PARÇA ÖMRÜ', is_emri: 'İŞ EMRİ',
  yakit_anomali: 'YAKIT ANOMALİSİ', maliyet_ozeti: 'BÜTÇE / FİNANS', sistem: 'SİSTEM',
};

export default function ActionCenterDrawer({ open, onClose }) {
  const { navigate, openVehicle, toast, finance } = useDash();
  const storeActions = useStore((s) => s.aksiyonMerkezi);
  const storeNotifs = useStore((s) => s.bildirimler);

  const [tab, setTab] = useState('actions');
  const [summary, setSummary] = useState(storeActions);
  const [notifs, setNotifs] = useState(storeNotifs || []);
  const [busyId, setBusyId] = useState(null);
  const [busyAll, setBusyAll] = useState(false);
  const [banner, setBanner] = useState(null);

  useEffect(() => { if (storeActions) setSummary(storeActions); }, [storeActions]);
  useEffect(() => { if (Array.isArray(storeNotifs)) setNotifs(storeNotifs); }, [storeNotifs]);

  useEffect(() => {
    if (!open) return undefined;
    const ctrl = new AbortController();
    Promise.all([fetchActionCenterSummary(ctrl.signal), fetchNotificationStream({ limit: 40 }, ctrl.signal)])
      .then(([actData, ntfData]) => {
        if (actData) setSummary(actData);
        if (ntfData?.bildirimler) setNotifs(ntfData.bildirimler);
        setBanner(null);
      })
      .catch((err) => {
        if (!isActionCenterAbort(err)) {
          setBanner({ ok: false, status: err?.response?.status || 503, code: 'ACTION_CENTER_ERROR', message: 'Aksiyon merkezi güncellenemedi.' });
        }
      });
    return () => ctrl.abort();
  }, [open]);

  const rawItems = Array.isArray(summary?.ogeler) ? summary.ogeler : [];
  const ogeler = finance ? rawItems : rawItems.filter((x) => x.kategori !== 'maliyet_ozeti' && x.kategori !== 'yakit_anomali');
  const visibleNotifs = (notifs || []).filter((n) => finance || n.kategori !== 'maliyet_ozeti');
  const unreadCount = visibleNotifs.filter((n) => !n.okundu_mu).length;
  const ozet = summary?.ozet || {};

  const onSelectAction = (item) => {
    onClose();
    if (item.link_url && item.link_url !== '/app') navigate(item.link_url);
    else if (item.arac_id) openVehicle(`ARAC-${item.arac_id}`);
    else navigate('/app');
  };

  const onOpenDossier = (e, aracId) => {
    e.stopPropagation();
    onClose();
    openVehicle(`ARAC-${String(aracId).replace(/^ARAC-/, '')}`);
  };

  const onMarkOne = async (e, bildirimId) => {
    e.stopPropagation();
    if (busyId || busyAll) return;
    setBusyId(bildirimId);
    const r = await markNotificationRead(bildirimId);
    setBusyId(null);
    if (r.ok) setNotifs((prev) => prev.map((x) => (Number(x.bildirim_id) === Number(bildirimId) ? { ...x, okundu_mu: true } : x)));
    toast(r);
  };

  const onMarkAll = async () => {
    if (busyAll || unreadCount === 0) return;
    setBusyAll(true);
    const r = await markAllNotificationsRead();
    setBusyAll(false);
    if (r.ok) setNotifs((prev) => prev.map((x) => ({ ...x, okundu_mu: true })));
    setBanner(r);
    toast(r);
  };

  return (
    <Drawer open={open} onClose={onClose} label="Aksiyon Merkezi">
      <div className="dx-dos__h" data-testid="drawer-action-center">
        <div className="dx-dos__top">
          <span className="dx-code">ACT.20 · CANLI AKSİYON &amp; BİLDİRİM MERKEZİ</span>
          <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={onClose} data-testid="btn-close-action-center">KAPAT ×</button>
        </div>
        <div className="dx-dos__title">
          <h2>AKSİYON MERKEZİ</h2>
          <Tag tone={ogeler.length > 0 ? 'sig' : 'ok'}>{ogeler.length} AÇIK AKSİYON</Tag>
          <Tag tone={unreadCount > 0 ? 'amb' : 'mute'}>{unreadCount} OKUNMAMIŞ</Tag>
        </div>
        <div style={{ paddingBottom: 12 }}>
          <Seg label="Aksiyon merkezi görünümü" value={tab} onChange={setTab} options={[['actions', `KRİTİK AKSİYONLAR (${ogeler.length})`], ['notifications', `BİLDİRİM AKIŞI (${unreadCount})`]]} />
        </div>
      </div>
      <div className="dx-dos__body">
        {banner && (
          <div className="dx-panel fig" role="status" style={{ marginBottom: 12 }} data-testid="action-center-banner">
            <div className="dx-pb"><p className={`dx-verdict ${banner.ok ? 'is-ok' : 'is-err'}`}><b>{banner.status} · {banner.code}</b> {banner.message}</p></div>
          </div>
        )}
        <dl className="dx-facts" style={{ marginBottom: 14 }}>
          <div><dt>BELGE VADESİ</dt><dd>{Number(ozet.belge_sayisi || 0)}</dd></div>
          <div><dt>PARÇA &amp; BAKIM</dt><dd>{Number(ozet.parca_sayisi || 0) + Number(ozet.bakim_sayisi || 0)}</dd></div>
          <div><dt>AÇIK İŞ EMRİ</dt><dd>{Number(ozet.is_emri_sayisi || 0)}</dd></div>
          {finance && <div><dt>ANOMALİ / BÜTÇE</dt><dd>{Number(ozet.anomali_sayisi || 0) + Number(ozet.butce_sayisi || 0)}</dd></div>}
        </dl>

        {tab === 'actions' ? (
          <ol className="dx-reqlist" data-testid="action-center-items" style={{ maxHeight: 'none' }}>
            {ogeler.map((it, idx) => (
              <li key={it.id || `${it.kategori}-${it.arac_id || idx}`}>
                <div role="button" tabIndex={0} className={`dx-req ${it.seviye === 'kritik' ? 'is-open' : ''}`} data-testid="action-center-item" onClick={() => onSelectAction(it)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelectAction(it))}>
                  <span className="dx-req__h">
                    <b>{it.plaka || 'KURUMSAL'}</b>
                    <Tag tone={SEV_TONE[it.seviye] || 'mute'}>{String(it.seviye || 'uyari').toUpperCase()}</Tag>
                    <Tag tone="mute">{KAT_LABEL[it.kategori] || it.kategori}</Tag>
                  </span>
                  <span className="dx-req__t">{it.baslik}</span>
                  <span className="dx-req__m">{it.detay}</span>
                  <span className="dx-req__f">
                    <small>{it.link_url || '/app'}</small>
                    {it.arac_id && <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={(e) => onOpenDossier(e, it.arac_id)}>ARAÇ DOSYASI →</button>}
                  </span>
                </div>
              </li>
            ))}
            {!ogeler.length && <li className="dx-empty">Açık kritik aksiyon bulunmuyor.</li>}
          </ol>
        ) : (
          <div className="dx-stack" data-testid="action-center-notifications">
            <div className="dx-tools" style={{ marginBottom: 4 }}>
              <span className="dx-code">KRONOLOJİK BİLDİRİM AKIŞI ({visibleNotifs.length})</span>
              <div className="dx-tools__r">
                <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" disabled={busyAll || unreadCount === 0} onClick={onMarkAll} data-testid="btn-mark-all-notifications-read">
                  {busyAll ? 'İŞLENİYOR…' : `OKUNDU İŞARETLE (${unreadCount})`}
                </button>
              </div>
            </div>
            <ol className="dx-reqlist" style={{ maxHeight: 'none' }}>
              {visibleNotifs.map((b) => (
                <li key={b.bildirim_id}>
                  <div
                    role="button"
                    tabIndex={0}
                    className={`dx-req ${!b.okundu_mu ? 'is-open' : ''}`}
                    data-testid="action-center-notif-item"
                    onClick={async () => {
                      if (!b.okundu_mu) await markNotificationRead(b.bildirim_id);
                      onClose();
                      if (b.arac_id) openVehicle(`ARAC-${String(b.arac_id).replace(/^ARAC-/, '')}`);
                      else if (b.link_url) navigate(b.link_url);
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.click()}
                  >
                    <span className="dx-req__h">
                      <b>{b.plaka || KAT_LABEL[b.kategori] || 'BİLDİRİM'}</b>
                      <Tag tone={SEV_TONE[b.seviye] || 'mute'}>{String(b.seviye || 'bilgi').toUpperCase()}</Tag>
                      <Tag tone={b.okundu_mu ? 'mute' : 'sig'}>{b.okundu_mu ? 'OKUNDU' : 'OKUNMADI'}</Tag>
                    </span>
                    <span className="dx-req__t">{b.baslik}</span>
                    <span className="dx-req__m">{b.mesaj}</span>
                    <span className="dx-req__f">
                      <small>{fmtStamp(b.olusturma_tarihi)}</small>
                      {!b.okundu_mu && (
                        <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={busyId === b.bildirim_id || busyAll} onClick={(e) => onMarkOne(e, b.bildirim_id)} data-testid="btn-mark-notif-read">
                          {busyId === b.bildirim_id ? '…' : 'Okundu İşaretle'}
                        </button>
                      )}
                    </span>
                  </div>
                </li>
              ))}
              {!visibleNotifs.length && <li className="dx-empty">Kayıtlı bildirim bulunmuyor.</li>}
            </ol>
          </div>
        )}
      </div>
    </Drawer>
  );
}
