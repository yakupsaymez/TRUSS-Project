import { lazy, Suspense, useMemo, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Panel, ViewHead, Seg, Tag, Money } from '../shell/ui.jsx';
import { Drawer } from '../shell/Shell.jsx';
import { useStore } from '../data/store.js';
import { scopeAssets, can, canCreateFuel, canManageFuel } from '../data/rbac.js';
import { sapmaLabel } from '../data/derive.js';
import { fmtDate, nf, moneyCell, addDays } from '../data/format.js';
import { toCSV, downloadCSV, LEDGER_HEADERS } from '../data/csv.js';
import { compareTr } from '../lib/parseMeter.js';
import { fold } from '../../lib/rand.js';
import LedgerImport from './movements/LedgerImport.jsx';

const LazyFuelEntryDrawer = lazy(() => import('../components/drawers/FuelEntryDrawer.jsx'));
const LazyFuelDeleteModal = lazy(() => import('../components/drawers/FuelDeleteModal.jsx'));

const TURLER = [
  ['ALL', 'TÜMÜ'],
  ['YAKIT', 'YAKIT'],
  ['SAYAC', 'SAYAÇ'],
  ['ZIMMET', 'ZİMMET'],
  ['BAKIM', 'BAKIM'],
];
const PAGE = 240;
const turTone = { YAKIT: 'ok', SAYAC: 'mute', ZIMMET: 'amb2', BAKIM: 'mute' };

/** Defter birleştirici: yakıt/bakım hareketleri + doğrulanmış sayaç okumaları + zimmet devir/muayene olayları. */
function buildLedger(S, assets) {
  const ids = new Set(assets.map((a) => a.id));
  const fillById = new Map();
  const rows = [];
  for (const a of assets) {
    a.dolumlar.forEach((f) => fillById.set(f.id, f));
    a.okumalar.forEach((o, i) => rows.push({ id: `SY-${a.id}-${i}`, tarih: o.tarih, arac_id: a.id, kod: a.kod, tur: 'SAYAC', aciklama: o.kaynak, miktar: i ? o.deger - a.okumalar[i - 1].deger : 0, birim: a.sayac_turu, sayac: o.deger, tutar: null, belge_no: '—' }));
    a.reddedilen.forEach((r, i) => rows.push({ id: `SR-${a.id}-${i}`, tarih: r.tarih, arac_id: a.id, kod: a.kod, tur: 'SAYAC', aciklama: `REDDEDİLDİ · ${r.status} ${r.kod}`, miktar: 0, birim: a.sayac_turu, sayac: r.deger, tutar: null, belge_no: '—', flag: `${r.status} ${r.kod}` }));
    a.zimmet_muayeneleri.forEach((m) => rows.push({ id: m.id, tarih: m.tarih, arac_id: a.id, kod: a.kod, tur: 'ZIMMET', aciklama: `${m.tur === 'TESLIM' ? 'Teslim' : 'İade'} muayenesi · ${m.surucu} · ${m.kusurlar.length} kusur · ${m.foto_sayisi} foto`, miktar: 1, birim: 'olay', sayac: null, tutar: null, belge_no: m.id, flag: m.kusurlar.some((k) => k.seviye === 'AĞIR') ? 'AĞIR KUSUR' : null }));
  }
  S.zimmet_devirleri.filter((d) => ids.has(d.arac_id)).forEach((d) => rows.push({ id: d.id, tarih: d.tarih, arac_id: d.arac_id, kod: d.kod, tur: 'ZIMMET', aciklama: `Zimmet devri · ${d.onceki} → ${d.yeni} · ${d.kaynak}`, miktar: 1, birim: 'olay', sayac: null, tutar: null, belge_no: d.id }));
  S.hareketler.filter((h) => ids.has(h.arac_id)).forEach((h) => {
    const f = fillById.get(h.id);
    const flag = f?.aktif_anomali
      ? `YAKIT ${f.sapma_yuzdesi != null ? sapmaLabel(f.sapma_yuzdesi) : 'AÇIK ANOMALİ'}`
      : null;
    rows.push({ ...h, sapma_yuzdesi: f?.sapma_yuzdesi ?? null, flag });
  });
  return rows.sort((x, y) => compareTr(y.tarih, x.tarih) || compareTr(x.kod, y.kod));
}

/** /app/hareketler — Hareketler & Yakıt/Sayaç Defteri + OWASP korumalı CSV içe/dışa aktarım. */
export default function Movements() {
  const { role, finance, toast, openVehicle } = useDash();
  const S = useStore((s) => s);
  const assets = useMemo(() => scopeAssets(role, S.assets), [role, S.assets]);
  const all = useMemo(() => buildLedger(S, assets), [S, assets]);
  const [tur, setTur] = useState('ALL');
  const [range, setRange] = useState('90');
  const [onlyFlag, setOnlyFlag] = useState(false);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [impOpen, setImpOpen] = useState(false);
  const [fuelDrawer, setFuelDrawer] = useState(null);
  const [fuelDeleteTarget, setFuelDeleteTarget] = useState(null);
  const canImport = can(role, 'hareket.ice_aktar');
  const writableAssets = useMemo(() => assets.filter((a) => a.durum !== 'ARSIV'), [assets]);
  const showFuelCreate = canCreateFuel(role) && writableAssets.length > 0;
  const showFuelManage = canManageFuel(role);
  const from = range === 'ALL' ? '0000' : addDays(S.today, -Number(range));
  const f = fold(q.trim());
  const rows = all.filter((r) => (tur === 'ALL' || r.tur === tur) && r.tarih >= from && (!onlyFlag || r.flag) && (!f || fold(`${r.kod} ${r.aciklama} ${r.belge_no}`).includes(f)));
  const flags = all.filter((r) => r.flag && r.tarih >= from).length;

  const exportCSV = () => {
    if (!can(role, 'hareket.disa_aktar')) return toast({ status: 403, code: 'YETKI_YOK', message: 'hareket.disa_aktar yetkisi yok' });
    const body = rows.map((r) => [r.tarih, r.kod, r.tur, r.aciklama, r.miktar, r.sayac ?? '', r.tur === 'YAKIT' || r.tur === 'BAKIM' || r.tutar != null ? moneyCell(r.tutar, finance) : '', r.belge_no, r.flag || '']);
    downloadCSV(`truss-hareketler-${S.today}.csv`, toCSV([...LEDGER_HEADERS, 'bayrak'], body));
    return toast({ status: 200, code: 'DISA_AKTARILDI', message: `${body.length} satır · UTF-8 BOM · = + - @ TAB CR nötrlendi${finance ? '' : ' · tutarlar ₺ ••••·•• // FİNANS KİLİTLİ'}` });
  };

  return (
    <div className="dx-view">
      <ViewHead
        idx="03"
        kicker="DEFTER · YAKIT · SAYAÇ · ZİMMET"
        title="Hareketler Defteri"
        serif="Her fiş, her okuma, her devir — tek kronolojide, formül enjeksiyonuna kapalı."
        meta={
          <>
            <span>
              KAYIT <b>{all.length}</b>
            </span>
            <span>
              BAYRAKLI <b className={flags ? 'is-sig' : ''}>{flags}</b>
            </span>
            <span>
              DÖNEM <b>{range === 'ALL' ? 'TÜMÜ' : `SON ${range} G`}</b>
            </span>
          </>
        }
      />
      <Panel
        code="LDG.01"
        title="Birleşik Defter"
        sub="GET /api/hareketler · yakıt fişi · KM/SMH okuması · zimmet devri · anomali bayrağı"
        bodyClass="dx-pb--flush"
        actions={
          <div className="dx-ph__a">
            {showFuelCreate && (
              <button
                type="button"
                data-testid="btn-open-fuel-create"
                className="dx-btn dx-btn--xs dx-btn--solid"
                onClick={() => setFuelDrawer({ key: `create-${Date.now()}`, mode: 'create', entry: null })}
              >
                + YAKIT FİŞİ
              </button>
            )}
            {canImport && (
              <button type="button" data-testid="open-ledger-import-btn" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setImpOpen(true)}>
                + İÇE AKTAR
              </button>
            )}
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={exportCSV}>
              CSV DIŞA AKTAR ↓
            </button>
          </div>
        }
      >
        <div className="dx-filters">
          <Seg label="Tür" value={tur} onChange={(v) => (setTur(v), setPage(1))} options={TURLER.map(([k, l]) => [k, `${l} ${k === 'ALL' ? all.length : all.filter((r) => r.tur === k).length}`])} />
          <Seg
            label="Dönem"
            value={range}
            onChange={(v) => (setRange(v), setPage(1))}
            options={[
              ['30', '30 G'],
              ['90', '90 G'],
              ['ALL', 'TÜMÜ'],
            ]}
          />
          <button type="button" className={`dx-chip ${onlyFlag ? 'is-on is-warn' : ''}`} aria-pressed={onlyFlag} onClick={() => setOnlyFlag((v) => !v)}>
            YALNIZ ANOMALİ · {flags}
          </button>
          <label className="dx-search">
            <span aria-hidden="true">⌕</span>
            <input value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} placeholder="Araç kodu, açıklama, belge no…" aria-label="Defterde ara" />
          </label>
        </div>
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
                {showFuelManage && <th className="c-act"><span className="dx-sr">Eylem</span></th>}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, page * PAGE).map((r) => (
                <tr key={r.id} className={r.flag ? 'is-sig' : ''} onClick={() => openVehicle(r.arac_id, { tab: r.tur === 'YAKIT' ? 'yakit' : r.tur === 'ZIMMET' ? 'zimmet' : 'sayac', fill: r.tur === 'YAKIT' ? r.id : null })}>
                  <td className="c-mono">{fmtDate(r.tarih)}</td>
                  <td>
                    <b className="c-mono">{r.kod}</b>
                  </td>
                  <td>
                    <Tag tone={turTone[r.tur]}>{r.tur === 'SAYAC' ? 'SAYAÇ' : r.tur === 'ZIMMET' ? 'ZİMMET' : r.tur}</Tag>
                  </td>
                  <td className="c-h1 c-wrap">{r.aciklama}</td>
                  <td className="c-num">
                    {r.tur === 'SAYAC' && r.miktar ? '+' : ''}
                    {nf(r.miktar, r.birim === 'L' ? 1 : 0)} <i className="dx-unit">{r.birim}</i>
                  </td>
                  <td className="c-num c-h2">{r.sayac == null ? '—' : nf(r.sayac)}</td>
                  <td className="c-num">{r.tur === 'YAKIT' || r.tur === 'BAKIM' || r.tutar != null ? <Money v={r.tutar} compact /> : <span className="dx-dim">—</span>}</td>
                  <td className="c-h2 c-mono">{r.belge_no}</td>
                  <td>{r.flag ? <Tag tone="sig">{r.flag}</Tag> : <span className="dx-dim">—</span>}</td>
                  {showFuelManage && (
                    <td className="c-act" onClick={(e) => e.stopPropagation()}>
                      {r.tur === 'YAKIT' && r.yakit_id && !r.arsivlendi_mi ? (
                        <span className="dx-vault__d">
                          <button
                            type="button"
                            className="dx-btn dx-btn--xs dx-btn--line"
                            onClick={() => setFuelDrawer({ key: `edit-${r.yakit_id}-${Date.now()}`, mode: 'edit', entry: r })}
                            data-testid="btn-edit-fuel-row"
                          >
                            DÜZENLE
                          </button>
                          <button
                            type="button"
                            className="dx-btn dx-btn--xs dx-btn--ghost"
                            onClick={() => setFuelDeleteTarget(r)}
                            data-testid="btn-delete-fuel-row"
                          >
                            SİL
                          </button>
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
                  <td colSpan={showFuelManage ? 10 : 9} className="dx-empty">
                    Filtreyle eşleşen hareket yok.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length > page * PAGE && (
          <div className="dx-more">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => setPage((p) => p + 1)}>
              +{Math.min(PAGE, rows.length - page * PAGE)} SATIR · {rows.length - page * PAGE} KALDI
            </button>
          </div>
        )}
      </Panel>
      <Drawer open={impOpen} onClose={() => setImpOpen(false)} label="Toplu CSV İçe Aktarım">
        {impOpen && <LedgerImport assets={assets} today={S.today} onDone={() => setImpOpen(false)} />}
      </Drawer>
      {!impOpen && <LedgerImport assets={assets} today={S.today} />}
      {fuelDrawer && (
        <Suspense fallback={null}>
          <LazyFuelEntryDrawer
            key={fuelDrawer.key}
            open={Boolean(fuelDrawer)}
            mode={fuelDrawer.mode}
            assets={writableAssets}
            lockedAsset={fuelDrawer.mode === 'edit' ? assets.find((a) => a.arac_id === Number(fuelDrawer.entry?.arac_num_id)) || null : null}
            entry={fuelDrawer.entry}
            onClose={() => setFuelDrawer(null)}
          />
        </Suspense>
      )}
      {fuelDeleteTarget && (
        <Suspense fallback={null}>
          <LazyFuelDeleteModal
            key={`del-${fuelDeleteTarget.yakit_id}`}
            entry={fuelDeleteTarget}
            open={Boolean(fuelDeleteTarget)}
            onClose={() => setFuelDeleteTarget(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
