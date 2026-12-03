import { useEffect, useRef, useState } from 'react';
import api from '@/services/api';
import { DATA_SCOPES, subscribeDataChanged } from '@/utils/dataEvents';
import { Panel, Tag } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { fmtStamp, nf } from '../../data/format.js';

const PAGE_SIZE = 15;
const AUDIT_SCOPES = [
  DATA_SCOPES.ALL, DATA_SCOPES.ORG, DATA_SCOPES.BUDGET, DATA_SCOPES.TEAM,
  DATA_SCOPES.SUPPORT, DATA_SCOPES.VEHICLE, DATA_SCOPES.MOVEMENT,
  DATA_SCOPES.WORK_ORDER, DATA_SCOPES.DOCUMENT, DATA_SCOPES.HANDOVER,
];

export default function SettingsAuditTrailSection() {
  const preview = useStore((s) => s.denetimOnizleme);
  const liveReady = useStore((s) => s.liveReady);
  const [rows, setRows] = useState(() => (Array.isArray(preview?.kayitlar) ? preview.kayitlar : []));
  const [actions, setActions] = useState(() => (Array.isArray(preview?.eylemler) ? preview.eylemler : []));
  const [toplam, setToplam] = useState(() => Number(preview?.toplam || 0));
  const [eylem, setEylem] = useState('');
  const [q, setQ] = useState('');
  const [baslangic, setBaslangic] = useState('');
  const [bitis, setBitis] = useState('');
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const seqRef = useRef(0);

  const isDefaultQuery = !eylem && !q.trim() && !baslangic && !bitis && offset === 0 && limit === PAGE_SIZE;
  const defaultRef = useRef(isDefaultQuery);
  defaultRef.current = isDefaultQuery;
  const hasPreviewRef = useRef(Boolean(preview));
  hasPreviewRef.current = Boolean(preview);

  useEffect(
    () => subscribeDataChanged(AUDIT_SCOPES, () => {
      if (!defaultRef.current) setReloadSeq((n) => n + 1);
    }),
    []
  );

  useEffect(() => {
    if (!preview || !isDefaultQuery) return;
    setRows(Array.isArray(preview.kayitlar) ? preview.kayitlar : []);
    if (Array.isArray(preview.eylemler) && preview.eylemler.length > 0) setActions(preview.eylemler);
    setToplam(Number(preview.toplam || 0));
  }, [preview, isDefaultQuery]);

  useEffect(() => {
    if (reloadSeq === 0 && isDefaultQuery && (hasPreviewRef.current || !liveReady)) return undefined;
    const ctrl = new AbortController();
    const mySeq = ++seqRef.current;
    setLoading(true);
    setError(null);

    const params = { limit: Math.min(200, limit), offset };
    if (eylem) params.eylem = eylem;
    if (q.trim()) params.q = q.trim();
    if (baslangic) params.baslangic = baslangic;
    if (bitis) params.bitis = bitis;

    api.get('/denetim-kayitlari', { params, signal: ctrl.signal, silent403: true })
      .then(({ data }) => {
        if (mySeq !== seqRef.current) return;
        setRows(Array.isArray(data?.kayitlar) ? data.kayitlar : []);
        if (Array.isArray(data?.eylemler) && data.eylemler.length > 0) setActions(data.eylemler);
        setToplam(Number(data?.toplam || 0));
        setLoading(false);
      })
      .catch((err) => {
        if (err?.name === 'CanceledError' || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') return;
        if (mySeq !== seqRef.current) return;
        setLoading(false);
        setError({
          status: err?.response?.status || 503,
          code: err?.response?.data?.code || 'AUDIT_LOAD_ERROR',
          message: err?.response?.data?.message || 'Denetim kayıtları alınamadı.',
        });
      });

    return () => ctrl.abort();
  }, [eylem, q, baslangic, bitis, offset, limit, reloadSeq, isDefaultQuery, liveReady]);

  const canPrev = offset > 0 && !loading;
  const canNext = offset + limit < toplam && !loading;
  const canLoadMore = offset === 0 && rows.length < toplam && limit < 200 && !loading;
  const resetPaging = () => { setOffset(0); setLimit(PAGE_SIZE); };

  const AUDIT_ROLE_LABEL = {
    SYSTEM_ADMIN: 'Sistem Yöneticisi',
    FLEET_MANAGER: 'Filo Yöneticisi',
    DRIVER: 'Sürücü / Operatör',
    SYSTEM: 'Sistem',
  };
  const AUDIT_ENTITY_LABEL = {
    arac: 'Araç', araclar: 'Araç',
    is_emri: 'İş Emri', is_emirleri: 'İş Emri',
    yakit: 'Yakıt Kaydı', yakit_kayitlari: 'Yakıt Kaydı',
    bakim: 'Bakım Kaydı', bakim_kayitlari: 'Bakım Kaydı',
    sayac: 'Sayaç Okuması', sayac_okumalari: 'Sayaç Okuması',
    parca: 'Parça Takibi', parca_takip: 'Parça Takibi',
    belge: 'Belge', belgeler: 'Belge', belge_kasasi: 'Belge Kasası',
    kullanici: 'Kullanıcı', kullanicilar: 'Kullanıcı',
    organizasyon: 'Organizasyon', organizasyonlar: 'Organizasyon',
    butce: 'Bütçe', organizasyon_butce: 'Bütçe',
    geri_bildirim: 'Destek Talebi', geri_bildirimler: 'Destek Talebi', talep: 'Destek Talebi',
    zimmet: 'Zimmet', zimmet_atamalari: 'Zimmet', zimmet_muayeneleri: 'Zimmet Muayenesi',
    denetim_kayitlari: 'Denetim Kaydı', telematik: 'Telematik',
  };
  const formatEntity = (v) => {
    const key = String(v || '').trim().toLowerCase();
    return AUDIT_ENTITY_LABEL[key] || (v ? String(v).replace(/_/g, ' ') : 'Kayıt');
  };
  const formatAction = (v) => {
    if (!v) return '—';
    const s = String(v);
    return /^[a-z0-9_.]+$/.test(s) ? s.replace(/[_.]/g, ' ').toUpperCase() : s;
  };

  return (
    <div data-testid="audit-trail-section">
      <Panel
        code="SET.07"
        title="Kurumsal Denetim İzi"
        sub={`Gösterilen ${nf(rows.length)} / Toplam ${nf(toplam)} · Değişmez kurumsal işlem ve güvenlik defteri`}
        bodyClass="dx-pb--flush"
        actions={<Tag tone="sig">{nf(toplam)} KAYIT</Tag>}
      >
        <div className="dx-filters">
          <label className="dx-select">
            <select aria-label="Denetim eylem tipi filtresi" value={eylem} onChange={(e) => { resetPaging(); setEylem(e.target.value); }} data-testid="select-audit-action">
              <option value="">TÜM EYLEMLER</option>
              {actions.map((act) => (<option key={act} value={act}>{formatAction(act)}</option>))}
            </select>
          </label>
          <label className="dx-search">
            <span aria-hidden="true">⌕</span>
            <input value={q} onChange={(e) => { resetPaging(); setQ(e.target.value); }} placeholder="Özet, eylem, e-posta veya varlık no ara…" aria-label="Denetim izinde ara" data-testid="input-audit-search" />
          </label>
          <input type="date" aria-label="Denetim başlangıç tarihi" value={baslangic} onChange={(e) => { resetPaging(); setBaslangic(e.target.value); }} data-testid="input-audit-from" style={{ height: 30, padding: '0 8px', border: '1px solid var(--well-border)', background: 'var(--well)', color: 'var(--ink)', fontSize: 12 }} />
          <input type="date" aria-label="Denetim bitiş tarihi" value={bitis} onChange={(e) => { resetPaging(); setBitis(e.target.value); }} data-testid="input-audit-to" style={{ height: 30, padding: '0 8px', border: '1px solid var(--well-border)', background: 'var(--well)', color: 'var(--ink)', fontSize: 12 }} />
          <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={loading} onClick={() => setReloadSeq((n) => n + 1)} data-testid="btn-refresh-audit">
            {loading ? 'YÜKLENİYOR…' : 'YENİLE ↻'}
          </button>
        </div>

        {error && (
          <div style={{ padding: '12px 16px' }}>
            <p className="dx-verdict is-err"><b>{error.status} · {error.code}</b> {error.message}</p>
          </div>
        )}

        <div className="dx-tablewrap">
          <table className="dx-table dx-table--dense" data-testid="table-audit-trail">
            <thead>
              <tr><th>Tarih (UTC+3)</th><th>Kullanıcı · Rol</th><th>Eylem Kodu</th><th>Hedef Varlık</th><th>Özet Detay</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.denetim_id} data-testid="audit-trail-row">
                  <td className="c-mono">{fmtStamp(r.olusturma_tarihi)}</td>
                  <td><span className="dx-cell-id"><b>{r.kullanici_ad_soyad || r.kullanici_eposta || 'Sistem'}</b><small>{r.kullanici_eposta || '—'} · {AUDIT_ROLE_LABEL[r.kullanici_rol] || r.kullanici_rol || 'Sistem'}</small></span></td>
                  <td><Tag tone="amb">{formatAction(r.eylem)}</Tag></td>
                  <td className="c-mono">{formatEntity(r.varlik_tipi)}{r.varlik_id != null ? ` #${r.varlik_id}` : ''}</td>
                  <td className="c-wrap" title={r.ozet}>{r.ozet}</td>
                </tr>
              ))}
              {!rows.length && !loading && (<tr><td colSpan={5} className="dx-empty">Bu filtreyle eşleşen denetim kaydı bulunamadı.</td></tr>)}
            </tbody>
          </table>
        </div>

        <div className="dx-more" style={{ gap: 12, alignItems: 'center' }}>
          <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={!canPrev} onClick={() => setOffset((o) => Math.max(0, o - limit))} data-testid="btn-audit-prev">← ÖNCEKİ</button>
          <span className="dx-code">{toplam > 0 ? `Gösterilen ${offset + 1}–${Math.min(offset + rows.length, toplam)} / Toplam ${nf(toplam)}` : 'Gösterilen 0 / Toplam 0'}</span>
          {canLoadMore && (
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setLimit((l) => Math.min(200, l + PAGE_SIZE))} data-testid="btn-audit-load-more">
              DAHA FAZLA YÜKLE
            </button>
          )}
          <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={!canNext} onClick={() => setOffset((o) => o + limit)} data-testid="btn-audit-next">SONRAKİ →</button>
        </div>
      </Panel>
    </div>
  );
}
