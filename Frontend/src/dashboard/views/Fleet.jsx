import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Money, Seg, Tag } from '../shell/ui.jsx';
import { useStore } from '../data/store.js';
import { can, scopeAssets } from '../data/rbac.js';
import { assetAlerts, assetLabel, complianceDocs, STATUS_LABEL, sapmaLabel } from '../data/derive.js';
import { dayDiff, fmtDate, nf } from '../data/format.js';
import { assertWritable } from '../data/api.js';
import { fetchAracMaliyetCached, resolveTcoDateWindow } from '../data/reportsClient.js';
import { compareTr } from '../lib/parseMeter.js';
import { fold } from '../../lib/rand.js';

const LazyAssetCreateDrawer = lazy(() => import('../components/drawers/AssetCreateDrawer.jsx'));

const STATUSES = ['AKTIF', 'BOSTA', 'BAKIMDA', 'ARSIV'];
const statusTone = { AKTIF: 'ok', BOSTA: 'mute', BAKIMDA: 'amb', ARSIV: 'line' };
const COLS = [
  ['kod', 'Varlık'],
  ['sinif', 'Sınıf', 'c-h1'],
  ['sayac', 'Sayaç'],
  ['okuma', 'Son okuma', 'c-h2'],
  ['saha', 'Saha', 'c-h1'],
  ['surucu', 'Zimmet', 'c-h2'],
  ['uyari', 'Uyarı'],
  ['tco', 'TCO · 12a', 'c-h1'],
  ['durum', 'Durum'],
];

/** /app/filo — Filo Sicil & Sayaç Matrisi. */
export default function Fleet() {
  const { role, openVehicle, toast, finance } = useDash();
  const S = useStore((s) => s);
  const assets = useMemo(() => scopeAssets(role, S.assets), [role, S.assets]);
  const docs = useMemo(() => complianceDocs(S.belgeler, assets, S.drivers, S.today), [S.belgeler, assets, S.drivers, S.today]);
  const [q, setQ] = useState('');
  const [tip, setTip] = useState('ALL');
  const [saha, setSaha] = useState('ALL');
  const [durum, setDurum] = useState(() => new Set(STATUSES));
  const [onlyAlert, setOnlyAlert] = useState(false);
  const [sort, setSort] = useState({ k: 'uyari', dir: -1 });
  const [createOpen, setCreateOpen] = useState(false);
  const [srvTcoById, setSrvTcoById] = useState(null);
  const canWriteAsset = can(role, 'arac.yaz');
  const canWriteMeter = can(role, 'sayac.yaz');

  useEffect(() => {
    if (!finance || role.rol === 'DRIVER' || !S.live) { setSrvTcoById(null); return undefined; }
    let alive = true;
    const win = resolveTcoDateWindow('12A', S.today);
    fetchAracMaliyetCached({ baslangic: win.baslangic, bitis: win.bitis, arsivDahil: true })
      .then((list) => {
        if (!alive || !Array.isArray(list)) return;
        setSrvTcoById(new Map(list.map((r) => [Number(r.arac_id), Number(r.toplam_maliyet) || 0])));
      })
      .catch(() => null);
    return () => { alive = false; };
  }, [finance, role.rol, S.live, S.today, S.aylikTrend]);

  const rows = useMemo(() => {
    const f = fold(q.trim());
    const enriched = assets.map((a) => {
      const al = assetAlerts(a, docs);
      const last = a.okumalar?.length ? a.okumalar[a.okumalar.length - 1] : null;
      const tco = srvTcoById?.has(Number(a.arac_id))
        ? srvTcoById.get(Number(a.arac_id))
        : a.tco.reduce((s, m) => s + m.yakit + m.bakim, 0);
      return { a, al, last, tco, score: (al.level === 'sig' ? 2 : al.level === 'amb' ? 1 : 0) };
    });
    const filtered = enriched.filter(({ a, al }) => {
      if (tip !== 'ALL' && a.sayac_turu !== tip) return false;
      if (saha !== 'ALL' && a.saha.id !== saha) return false;
      if (!durum.has(a.durum)) return false;
      if (onlyAlert && !al.level) return false;
      if (f && !fold(`${a.kod} ${a.plaka || ''} ${a.seri_no || ''} ${a.marka_model} ${a.sinif.ad} ${a.zimmetli_surucu.ad} ${a.saha.ad}`).includes(f)) return false;
      return true;
    });
    const isTextCol = sort.k === 'kod' || sort.k === 'sinif' || sort.k === 'saha' || sort.k === 'surucu';
    const key = {
      kod: (r) => r.a.kod,
      sinif: (r) => r.a.sinif.ad,
      sayac: (r) => r.a.guncel_sayac,
      okuma: (r) => r.last?.tarih || '',
      saha: (r) => r.a.saha.ad,
      surucu: (r) => r.a.zimmetli_surucu.ad,
      uyari: (r) => r.score * 100 + Math.max(0, Number(r.al.maxSapma ?? 0)),
      tco: (r) => (finance ? r.tco : 0),
      durum: (r) => STATUSES.indexOf(r.a.durum),
    }[sort.k];
    return filtered.sort((x, y) => {
      const a = key(x);
      const b = key(y);
      return (isTextCol ? compareTr(a, b) : (a < b ? -1 : a > b ? 1 : 0)) * sort.dir;
    });
  }, [assets, docs, q, tip, saha, durum, onlyAlert, sort, finance, srvTcoById]);

  const toggleStatus = (s) =>
    setDurum((d) => {
      const n = new Set(d);
      if (n.has(s)) n.delete(s);
      else n.add(s);
      return n.size ? n : new Set(STATUSES);
    });
  const meterAction = (e, a) => {
    e.stopPropagation();
    const r = assertWritable(role, a.id);
    if (!r.ok) toast(r);
    else openVehicle(a.id, { tab: 'sayac' });
  };
  const counts = {
    total: assets.length,
    km: assets.filter((a) => a.sayac_turu === 'KM').length,
    smh: assets.filter((a) => a.sayac_turu === 'SMH').length,
    arsiv: assets.filter((a) => a.durum === 'ARSIV').length,
  };

  return (
    <div className="dx-view">
      <ViewHead
        idx="01"
        kicker="SİCİL · SAYAÇ"
        title="Filo Sicil Matrisi"
        serif="KM araçta, SMH makinede — her sayaç kendi fiziğine tabi."
        meta={<><span>KAYIT <b>{counts.total}</b></span><span>KM <b>{counts.km}</b> · SMH <b>{counts.smh}</b></span><span>ARŞİV KİLİDİ <b>{counts.arsiv}</b></span><span>GÖRÜNEN <b>{rows.length} / {counts.total}</b></span></>}
      />
      <Panel
        code="REG.01"
        title="Varlık Sicili"
        sub="Satıra tıkla → Teknik Araç Dosyası"
        bodyClass="dx-pb--flush"
        actions={
          canWriteAsset ? (
            <div className="dx-ph__a">
              <button type="button" className="dx-btn dx-btn--xs" data-testid="btn-open-fleet-import" onClick={() => window.dispatchEvent(new CustomEvent('truss:open-fleet-import'))}>Toplu CSV Yükle</button>
              <button type="button" className="dx-btn dx-btn--solid dx-btn--xs" onClick={() => setCreateOpen(true)} data-testid="btn-open-asset-create">+ YENİ VARLIK</button>
            </div>
          ) : null
        }
      >
        <div className="dx-filters">
          <label className="dx-search">
            <span aria-hidden="true">⌕</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kod, plaka, seri no, model, sürücü…" aria-label="Filoda ara" />
          </label>
          <Seg label="Sayaç türü" value={tip} onChange={setTip} options={[['ALL', 'TÜMÜ'], ['KM', 'ARAÇ · KM'], ['SMH', 'İŞ MAK. · SMH']]} />
          <div className="dx-chips" role="group" aria-label="Durum filtresi">
            {STATUSES.map((s) => (
              <button key={s} type="button" className={`dx-chip ${durum.has(s) ? 'is-on' : ''}`} aria-pressed={durum.has(s)} onClick={() => toggleStatus(s)}>
                {s === 'ARSIV' && <span aria-hidden="true">⊘ </span>}{STATUS_LABEL[s]}
              </button>
            ))}
          </div>
          <label className="dx-select">
            <span className="dx-sr">Saha</span>
            <select value={saha} onChange={(e) => setSaha(e.target.value)}>
              <option value="ALL">Tüm sahalar</option>
              {(Array.isArray(S.sites) ? S.sites : []).map((s) => <option key={s.id} value={s.id}>{s.ad}</option>)}
            </select>
          </label>
          <button type="button" className={`dx-chip ${onlyAlert ? 'is-on is-warn' : ''}`} aria-pressed={onlyAlert} onClick={() => setOnlyAlert((v) => !v)}>
            YALNIZ UYARILI
          </button>
        </div>
        <div className="dx-tablewrap">
          <table className="dx-table">
            <thead>
              <tr>
                {COLS.map(([k, l, c]) => (
                  <th key={k} className={c} aria-sort={sort.k === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
                    <button type="button" onClick={() => setSort((s) => ({ k, dir: s.k === k ? -s.dir : 1 }))}>
                      {l}<i aria-hidden="true">{sort.k === k ? (sort.dir > 0 ? '▲' : '▼') : '·'}</i>
                    </button>
                  </th>
                ))}
                <th className="c-act"><span className="dx-sr">Eylem</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ a, al, last, tco }) => {
                const DOC_LABEL = {
                  MUAYENE: 'Muayene',
                  SIGORTA: 'Trafik Sigortası',
                  TRAFIK_SIGORTASI: 'Trafik Sigortası',
                  KASKO: 'Kasko',
                  RUHSAT: 'Ruhsat',
                  EGZOZ: 'Egzoz Emisyon',
                  TAKO: 'Takograf',
                  TAKOGRAF: 'Takograf',
                  CE_MUAYENE: 'Periyodik Muayene',
                  OPERATORLUK: 'Operatörlük Belgesi',
                };
                const ago = last?.tarih ? dayDiff(last.tarih, S.today) : null;
                const worstDocLabel = al.worstDoc ? (DOC_LABEL[al.worstDoc.belge_turu] || al.worstDoc.belge_turu) : '';
                return (
                  <tr key={a.id} className={`${a.durum === 'ARSIV' ? 'is-arch' : ''} ${al.level ? `is-${al.level}` : ''}`} onClick={() => openVehicle(a.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && openVehicle(a.id)}>
                    <td><span className="dx-cell-id"><b>{a.kod}</b><small>{assetLabel(a)}</small></span></td>
                    <td className="c-h1"><span className="dx-cell-id"><span>{a.sinif.ad}</span><small>{a.marka_model}</small></span></td>
                    <td>
                      <span className="dx-meter"><b>{nf(a.guncel_sayac)}</b><i className={`dx-unit dx-unit--${a.sayac_turu.toLowerCase()}`}>{a.sayac_turu}</i></span>
                      <small className="dx-sub">ort. {nf(a.gunluk_ort)} {a.sayac_turu}/g</small>
                    </td>
                    <td className="c-h2">
                      <span className="dx-cell-id">
                        <span>{last?.tarih ? fmtDate(last.tarih) : 'Okuma yok'}</span>
                        <small className={ago != null && ago > 30 ? 'is-amb' : ''}>{ago == null ? '—' : ago === 0 ? 'bugün' : `${ago} g önce`}</small>
                      </span>
                    </td>
                    <td className="c-h1">{a.saha.ad}</td>
                    <td className="c-h2">{a.zimmetli_surucu.ad}</td>
                    <td>
                      <span className="dx-alerts">
                        {al.worstDoc && al.worstDoc.days <= 30 && <Tag tone={al.worstDoc.days < 0 ? 'sig' : 'amb'} title={`${worstDocLabel} · ${fmtDate(al.worstDoc.bitis_tarihi)}`}>{worstDocLabel} {al.worstDoc.days}g</Tag>}
                        {al.hasFuelAlarm && <Tag tone="sig" title="Açık yakıt anomalisi">Y {al.maxSapma != null ? sapmaLabel(al.maxSapma) : 'AÇIK'}</Tag>}
                        {al.minPart && al.minPart.kalan / al.minPart.omur < 0.1 && <Tag tone={al.minPart.kalan <= 0 ? 'sig' : 'amb'} title={al.minPart.parca_adi}>P {al.minPart.kalan <= 0 ? 'AŞIM' : `%${nf((al.minPart.kalan / al.minPart.omur) * 100)}`}</Tag>}
                        {!al.level && <span className="dx-dim">—</span>}
                      </span>
                    </td>
                    <td className="c-h1 c-num"><Money v={tco} compact /></td>
                    <td><Tag tone={statusTone[a.durum]}>{a.durum === 'ARSIV' && '⊘ '}{STATUS_LABEL[a.durum]}</Tag></td>
                    <td className="c-act">
                      {canWriteMeter && (
                        <button type="button" className={`dx-btn dx-btn--xs ${a.durum === 'ARSIV' ? 'dx-btn--lock' : 'dx-btn--line'}`} onClick={(e) => meterAction(e, a)} aria-label={`${a.kod} sayaç gir`}>
                          {a.durum === 'ARSIV' ? '409 ⊘' : 'SAYAÇ +'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!rows.length && <tr><td colSpan={COLS.length + 1} className="dx-empty">Filtreyle eşleşen varlık yok.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
      {createOpen && (
        <Suspense fallback={null}>
          <LazyAssetCreateDrawer open={createOpen} onClose={() => setCreateOpen(false)} onCreated={() => { setQ(''); setTip('ALL'); setSaha('ALL'); setOnlyAlert(false); }} />
        </Suspense>
      )}
    </div>
  );
}
