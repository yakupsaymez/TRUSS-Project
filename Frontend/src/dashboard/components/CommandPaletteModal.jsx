import { useEffect, useMemo, useRef, useState } from 'react';
import { useDash, VIEWS } from '../shell/context.js';
import { can, canManageFuel, scopeAssets } from '../data/rbac.js';
import { useStore } from '../data/store.js';
import { assetLabel } from '../data/derive.js';
import { scopeTickets } from '../data/requests.js';
import { markNotificationReadLive, markAllNotificationsReadLive } from '../data/useCommandMutations.js';
import { fold } from '../../lib/rand.js';

const OPS_TR = {
  depo_asimi: 'Depo Kapasite Aşımı', tuketim_sapmasi: 'Tüketim Sapması', yakit_anomali: 'Yakıt Anomalisi',
  ariza: 'Arıza', bakim: 'Bakım', belge: 'Yasal Belge', parca: 'Parça Ömrü', is_emri: 'İş Emri',
  maliyet_ozeti: 'Maliyet Özeti', sistem: 'Sistem', yuksek: 'Yüksek', kritik: 'Kritik', orta: 'Orta',
  normal: 'Normal', dusuk: 'Düşük', uyari: 'Uyarı', bilgi: 'Bilgi', acik: 'Açık', inceleniyor: 'İnceleniyor',
  cozuldu: 'Çözüldü', hata: 'Hata', oneri: 'Öneri', destek: 'Destek', demo: 'Demo', iletisim: 'İletişim',
};
const trOps = (k) => OPS_TR[String(k || '').toLowerCase()] || k;
const cleanOpsTitle = (s) => String(s || '').replace(/\b(depo_asimi|tuketim_sapmasi|yakit_anomali|inceleniyor|yuksek|dusuk|ariza)\b/gi, trOps);

export default function CommandPaletteModal({ onClose }) {
  const { go, openVehicle, openQuickCreate, openDevFeedback, navigate, role, logout, toast } = useDash();
  const assets = useStore((s) => s.assets);
  const bildirimler = useStore((s) => s.bildirimler);
  const talepler = useStore((s) => s.talepler);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [busyId, setBusyId] = useState(null);
  const busyRef = useRef(false);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  const items = useMemo(() => {
    const unread = (bildirimler || []).filter((b) => !b.okundu_mu);
    const openNewTicket = () => {
      go('talepler');
      setTimeout(() => window.dispatchEvent(new CustomEvent('truss:open-ticket-composer')), 60);
    };
    const quick = [
      ...(can(role, 'envanter')
        ? [
            { grp: 'HIZLI OLUŞTUR', id: 'qc-asset', testId: 'cmd-quick-create-asset', t: '+ Yeni Varlık Ekle', hint: 'Filo envanterine araç veya iş makinesi kaydı', run: () => openQuickCreate('asset') },
            { grp: 'HIZLI OLUŞTUR', id: 'qc-fleet-import', testId: 'cmd-quick-import-fleet', t: 'Toplu Filo Kurulumu (CSV)', hint: 'Gün-0 varlık, sayaç ve vade sihirbazı', run: () => { onClose(); window.dispatchEvent(new CustomEvent('truss:open-fleet-import')); } },
          ]
        : []),
      ...(canManageFuel(role) ? [{ grp: 'HIZLI OLUŞTUR', id: 'qc-fuel', testId: 'cmd-quick-create-fuel', t: '+ Yakıt Fişi Gir', hint: 'Yeni yakıt alımı ve sayaç dolum kaydı', run: () => openQuickCreate('fuel') }] : []),
      ...(can(role, 'is_emri.ac') ? [{ grp: 'HIZLI OLUŞTUR', id: 'qc-wo', testId: 'cmd-quick-create-wo', t: '+ Yeni İş Emri Aç', hint: 'Bakım, arıza veya uyumluluk iş emri kaydı', run: () => openQuickCreate('wo') }] : []),
      ...(can(role, 'ekip.yonet') ? [{ grp: 'HIZLI OLUŞTUR', id: 'qc-user', testId: 'cmd-quick-create-user', t: '+ Yeni Sürücü / Kullanıcı Ekle', hint: 'Kurumsal ekip üyesi ve yetki tanımlama', run: () => openQuickCreate('user') }] : []),
    ];
    const canOpsMgr = role?.rol === 'SYSTEM_ADMIN' || (role?.rol === 'FLEET_MANAGER' && !(role?.yetkiler?.envanter === false && role?.yetkiler?.zimmet === false && role?.yetkiler?.bakim === false));
    const base = [
      ...(role.rol === 'DRIVER' ? VIEWS.filter((v) => v.key !== 'ekip') : VIEWS).map((v) => ({ grp: 'GÖRÜNÜM', id: `v-${v.idx}`, t: `${v.idx} · ${v.ad}`, hint: v.key ? `/app/${v.key}` : '/app', run: () => go(v.key) })),
      { grp: 'EYLEM', id: 'a-req', t: 'Yeni destek talebi aç', hint: 'Kurumsal destek ve talep kaydı oluştur', run: openNewTicket },
      { grp: 'EYLEM', id: 'a-dev-direct', testId: 'cmd-dev-direct-feedback', t: 'TRUSS Geliştiriciye Bildir', hint: 'Doğrudan teknik ekibe bildirim ilet', run: () => openDevFeedback?.() },
      { grp: 'EYLEM', id: 'a-pwa-qr', testId: 'cmd-open-pwa-field', t: 'Saha QR ve Uygulama Kurulum Kipi', hint: 'Hızlı saha işlemi ve ana ekran kurulumu', run: () => { onClose(); window.dispatchEvent(new CustomEvent('truss:open-qr-field', { detail: { query: '' } })); } },
      ...(can(role, 'finans') ? [{ grp: 'EYLEM', id: 'a-efatura-erp', testId: 'cmd-open-efatura-erp', t: 'e-Fatura Mutabakat ve ERP Mahsup Fişi', hint: 'GİB UBL-TR maliyet denetimi ve Logo/Mikro/SAP ihracı', run: () => { onClose(); window.dispatchEvent(new CustomEvent('truss:open-efatura-erp', { detail: { tab: 'audit' } })); } }] : []),
      ...(canOpsMgr ? [{ grp: 'EYLEM', id: 'a-pred-isg', testId: 'cmd-open-predictive-isg', t: 'Kestirimci Bakım Takvimi ve Şantiye İSG Manifestosu', hint: '30/60/90g duruş projeksiyonu ve toplu A4 İSG dosyası', run: () => { onClose(); window.dispatchEvent(new CustomEvent('truss:open-predictive-isg', { detail: { tab: 'predictive' } })); } }] : []),
      { grp: 'EYLEM', id: 'a-scorecard', testId: 'cmd-open-operator-scorecard', t: role.rol === 'DRIVER' ? 'Performans ve Zimmet Karnem' : 'Operatör Verimlilik ve Zimmet Karneleri', hint: 'Normalize yakıt sapması ve zimmet disiplin analizi', run: () => { onClose(); window.dispatchEvent(new CustomEvent('truss:open-operator-scorecard', { detail: {} })); } },
      ...(unread.length > 0
        ? [{ grp: 'EYLEM', id: 'a-notif-all', async: true, t: `Tüm bildirimleri okundu işaretle (${unread.length})`, hint: 'Bekleyen tüm bildirimleri okundu olarak kapat', run: async () => toast(await markAllNotificationsReadLive()) }]
        : []),
      { grp: 'EYLEM', id: 'a-kvkk', t: '6698 KVKK & Yasal Aydınlatma', hint: '/kvkk', run: () => navigate('/kvkk') },
      { grp: 'EYLEM', id: 'a-home', t: 'Vitrine dön (3D sahne)', hint: '/', run: () => navigate('/') },
      ...(logout ? [{ grp: 'EYLEM', id: 'a-logout', t: 'Güvenli çıkış yap', hint: 'Aktif oturumu güvenli biçimde sonlandır', run: () => logout() }] : []),
    ];
    const veh = scopeAssets(role, assets).map((a) => ({
      grp: 'VARLIK',
      id: a.id,
      t: `${a.kod} · ${a.marka_model}`,
      hint: `${a.sinif.ad} · ${a.saha.ad} · ${assetLabel(a)}`,
      run: () => openVehicle(a.id),
    }));
    const notifs = (bildirimler || []).slice(0, 6).map((b) => ({
      grp: 'BİLDİRİM',
      id: `ntf-${b.bildirim_id}`,
      async: !b.okundu_mu,
      t: cleanOpsTitle(b.baslik),
      hint: `${trOps(b.kategori)} · ${b.okundu_mu ? 'Okundu' : `Okunmadı · ${trOps(b.seviye)}`}`,
      run: async () => {
        if (!b.okundu_mu) await markNotificationReadLive(b.bildirim_id);
        if (b.arac_id) openVehicle(b.arac_id);
        else if (b.link_url) navigate(b.link_url);
      },
    }));
    const reqs = scopeTickets(role, talepler).slice(0, 6).map((t) => ({
      grp: 'TALEP',
      id: `req-${t.ref}`,
      t: `${t.ref} · ${t.ziyaretci_ad}`,
      hint: `${trOps(t.tur)} · ${trOps(t.durum)}`,
      run: () => go('talepler'),
    }));

    const f = fold(q.trim());
    if (!f) return [...quick, ...veh.slice(0, 5), ...notifs.slice(0, 2), ...base.slice(0, 17)];
    return [...quick, ...veh, ...reqs, ...notifs, ...base].filter((x) => fold(`${x.t} ${x.hint} ${x.grp}`).includes(f)).slice(0, 18);
  }, [q, assets, bildirimler, talepler, role, go, openQuickCreate, openDevFeedback, navigate, openVehicle, logout, toast, onClose]);

  useEffect(() => {
    listRef.current?.querySelector('.is-sel')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const run = async (it) => {
    if (busyRef.current) return;
    if (it.async) {
      busyRef.current = true;
      setBusyId(it.id);
      try {
        await it.run();
      } finally {
        busyRef.current = false;
        setBusyId(null);
      }
      onClose();
      return;
    }
    onClose();
    it.run();
  };

  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter' && items[sel] && !busyRef.current) { e.preventDefault(); run(items[sel]); }
  };

  let lastGrp = '';
  return (
    <div className="dx-pal" role="dialog" aria-modal="true" aria-label="Komut paleti" onMouseDown={(e) => e.target === e.currentTarget && !busyRef.current && onClose()}>
      <div className="dx-pal__box">
        <div className="dx-pal__in">
          <span aria-hidden="true">›</span>
          <input ref={inputRef} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} onKeyDown={onKey} placeholder="Plaka kodu, hızlı oluştur, görünüm, talep (TRS-) veya eylem…" aria-label="Komut ara" aria-activedescendant={items[sel] ? `pal-${items[sel].id}` : undefined} aria-controls="dx-pal-list" />
          <kbd>ESC</kbd>
        </div>
        <ul className="dx-pal__list" id="dx-pal-list" role="listbox" ref={listRef}>
          {items.map((it, i) => {
            const head = it.grp !== lastGrp;
            lastGrp = it.grp;
            const isItemBusy = busyId === it.id;
            return (
              <li key={it.id} role="presentation">
                {head && <p className="dx-pal__g">{it.grp}</p>}
                <button type="button" id={`pal-${it.id}`} role="option" aria-selected={i === sel} disabled={Boolean(busyId)} className={i === sel ? 'is-sel' : ''} data-testid={it.testId} onMouseEnter={() => setSel(i)} onClick={() => run(it)}>
                  <span>{it.t}</span>
                  <small>{isItemBusy ? 'İŞLENİYOR…' : it.hint}</small>
                </button>
              </li>
            );
          })}
          {!items.length && <li className="dx-pal__none">Eşleşme yok · 0 sonuç</li>}
        </ul>
        <p className="dx-pal__foot">
          <span>↑↓ seç</span>
          <span>↵ çalıştır</span>
          <span>⌘K aç/kapat</span>
        </p>
      </div>
    </div>
  );
}
