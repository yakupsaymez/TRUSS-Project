import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bus } from '../../lib/store.js';
import { fmt0, fold } from '../../lib/rand.js';
import { DEMO_KEY, cryptoReady, presign } from '../../lib/sigv4.js';
import { SITES, STAGES, STATUS, TYPES, makeDocs, makeFleet, makeOrders } from './data.js';

const MODES = [
  { key: 'filo', name: 'FİLO KAFESİ', hint: 'varlıklar = düğüm, saha = modül' },
  { key: 'kronometre', name: 'KRONOMETRE', hint: 'sayaç bandı · servis yaklaşımı' },
  { key: 'zincir', name: 'İŞ EMRİ ZİNCİRİ', hint: 'atomik açılış → kapanış' },
  { key: 'kasa', name: 'KASA YÖRÜNGESİ', hint: 'belge bitişi · imzalı erişim' },
];

const matches = (a, f) => {
  if (!f) return true;
  if (f.kind === 'site') return a.site.id === f.value;
  if (f.kind === 'type') return a.type.id === f.value;
  if (f.kind === 'status') return a.status === f.value;
  return true;
};

function useWidth(ref) {
  const [w, setW] = useState(900);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/* ------------------------------ FİLO KAFESİ ------------------------------ */
function FleetLattice({ fleet, filter, sel, onSel, narrow }) {
  const layout = useMemo(() => {
    const groups = SITES.map((_, si) => fleet.filter((a) => a.siteIndex === si));
    const modules = [];
    const nodeGroups = [];
    let W;
    let H;
    if (!narrow) {
      W = 900;
      H = 330;
      const gap = 44;
      const pad = 20;
      const cols = groups.map((g) => Math.ceil(g.length / 2));
      const total = cols.reduce((a, b) => a + b, 0) + groups.length * 0.5;
      const cw = (W - pad * 2 - gap * (groups.length - 1)) / total;
      let x = pad;
      groups.forEach((g, gi) => {
        const mw = (cols[gi] + 0.5) * cw;
        modules.push({ x, w: mw, y: 46, h: 252, site: SITES[gi] });
        nodeGroups.push(g.map((a, i) => ({ a, x: x + cw * 0.5 + Math.floor(i / 2) * cw + (i % 2 ? cw * 0.5 : 0), y: i % 2 ? 252 : 108, below: i % 2 === 1 })));
        x += mw + gap;
      });
    } else {
      W = 360;
      H = 494;
      groups.forEach((g, gi) => {
        const y0 = 26 + gi * 154;
        const cols = Math.ceil(g.length / 2);
        const cw = (W - 36) / (cols + 0.5);
        modules.push({ x: 8, w: W - 16, y: y0, h: 138, site: SITES[gi] });
        nodeGroups.push(g.map((a, i) => ({ a, x: 18 + cw * 0.5 + Math.floor(i / 2) * cw + (i % 2 ? cw * 0.5 : 0), y: y0 + (i % 2 ? 108 : 50), below: i % 2 === 1 })));
      });
    }
    return { W, H, modules, nodeGroups };
  }, [fleet, narrow]);

  return (
    <svg className="ck-lattice" viewBox={`0 0 ${layout.W} ${layout.H}`} role="img" aria-label="Filo kafes haritası">
      <defs>
        <pattern id="ck-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="5" stroke="rgba(233,228,216,0.18)" strokeWidth="1.2" />
        </pattern>
      </defs>
      {layout.modules.map((m, mi) => (
        <g key={m.site.id}>
          <rect x={m.x} y={m.y} width={m.w} height={m.h} className="ck-module" />
          <text x={m.x + 8} y={m.y - 8} className="ck-module__t">
            {String(mi + 1).padStart(2, '0')} · {m.site.name.toLocaleUpperCase('tr')}
          </text>
          {!narrow && mi < layout.modules.length - 1 && <rect x={m.x + m.w + 12} y={m.y} width={20} height={m.h} fill="url(#ck-hatch)" />}
        </g>
      ))}
      {layout.nodeGroups.map((ns, gi) =>
        ns.map((n, i) => {
          const lines = [];
          const on = matches(n.a, filter);
          const hot = sel === n.a.code;
          [ns[i + 1], ns[i + 2]].forEach((m, k) => {
            if (!m) return;
            const mOn = matches(m.a, filter);
            lines.push(
              <line
                key={`${gi}-${i}-${k}`}
                x1={n.x}
                y1={n.y}
                x2={m.x}
                y2={m.y}
                className={`ck-edge ${k === 1 ? 'is-chord' : ''} ${on && mOn ? '' : 'is-dim'} ${hot || sel === m.a.code ? 'is-hot' : ''}`}
              />,
            );
          });
          return lines;
        }),
      )}
      {layout.nodeGroups.flat().map((n) => {
        const a = n.a;
        const on = matches(a, filter);
        const s = 6 + a.util * 0.07;
        const stCls = a.status === 'ARSIV' ? 'bosta' : a.status.toLowerCase();
        const cls = `ck-node is-${stCls} ${on ? '' : 'is-dim'} ${sel === a.code ? 'is-sel' : ''}`;
        return (
          <g
            key={a.code}
            className={cls}
            onClick={() => onSel({ kind: 'asset', id: a.code })}
            role="button"
            tabIndex={0}
            aria-label={`${a.code} ${a.type.name} ${STATUS[a.status].label}`}
            onKeyDown={(e) => e.key === 'Enter' && onSel({ kind: 'asset', id: a.code })}
          >
            <circle cx={n.x} cy={n.y} r={s + 10} className="ck-node__hit" />
            {a.status === 'BAKIM' && <circle cx={n.x} cy={n.y} r={s + 6} className="ck-node__pulse" />}
            {a.type.meter === 'SMH' ? (
              <rect x={n.x - s} y={n.y - s} width={s * 2} height={s * 2} className="ck-node__body" />
            ) : (
              <circle cx={n.x} cy={n.y} r={s} className="ck-node__body" />
            )}
            <text x={n.x} y={n.below ? n.y + s + 16 : n.y - s - 9} textAnchor="middle" className="ck-node__t">
              {a.code}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/* ------------------------------ KRONOMETRE ------------------------------ */
function Chronometer({ fleet, filter, sel, onSel }) {
  const rows = fleet
    .filter((a) => matches(a, filter))
    .map((a) => {
      const remain = a.nextService - a.meter;
      return { a, remain, ratio: 1 - remain / a.interval, eta: Math.max(1, Math.round(remain / a.rate)) };
    })
    .sort((x, y) => y.ratio - x.ratio);
  return (
    <div className="ck-chrono" data-lenis-prevent>
      <div className="ck-chrono__h mono">
        <span>VARLIK</span>
        <span>SERVİS BANDI</span>
        <span>SAYAÇ</span>
        <span>KALAN</span>
        <span>YAKIT Δ</span>
      </div>
      {rows.map(({ a, remain, ratio, eta }) => (
        <button type="button" key={a.code} className={`ck-row ${sel === a.code ? 'is-sel' : ''}`} onClick={() => onSel({ kind: 'asset', id: a.code })}>
          <span className="ck-row__code mono">
            {a.code}
            <small>{a.type.name}</small>
          </span>
          <span className="ck-row__tape" aria-hidden="true">
            <i style={{ width: `${(ratio * 100).toFixed(1)}%` }} className={ratio > 0.85 ? 'is-hot' : ''} />
          </span>
          <span className="ck-row__val mono">
            {fmt0(a.meter)} <small>{a.type.meter}</small>
          </span>
          <span className="ck-row__rem mono">
            {fmt0(remain)} <small>≈{eta} gün</small>
          </span>
          <span className={`ck-row__fuel mono ${a.fuelDev > 12 ? 'is-hot' : ''}`}>
            {a.fuelDev > 0 ? '+' : ''}
            {a.fuelDev}%
          </span>
        </button>
      ))}
      {!rows.length && <p className="mono ck-empty">Filtreye uyan varlık yok.</p>}
    </div>
  );
}

/* ------------------------------ İŞ EMRİ ZİNCİRİ ------------------------------ */
function Chain({ orders, sel, onSel }) {
  return (
    <div className="ck-chain">
      <div className="ck-chain__track" style={{ gridTemplateColumns: `repeat(${STAGES.length}, minmax(140px, 1fr))` }}>
        {STAGES.map((st, si) => {
          const list = orders.filter((o) => o.stage === si);
          return (
            <div className="ck-chain__st" key={st}>
              <div className="ck-chain__head mono">
                <span className="ck-chain__link" aria-hidden="true" />
                <span>{String(si + 1).padStart(2, '0')}</span>
                <b>{st}</b>
                <em>{list.length}</em>
              </div>
              <div className="ck-chain__beads">
                {list.map((o) => (
                  <button key={o.id} type="button" className={`ck-bead ${sel === o.id ? 'is-sel' : ''} ${o.priority === 'YÜKSEK' ? 'is-high' : ''}`} onClick={() => onSel({ kind: 'order', id: o.id })}>
                    <span className="mono">{o.id}</span>
                    <small>
                      {o.asset} · {o.defect}
                    </small>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="ck-chain__note mono">8 maddeli muayene → kasa fotoğrafı → iş emri tek veritabanı işleminde açılır; aşamalar AÇIK → SERVİSTE → TAMAMLANDI sırasıyla ilerler.</p>
    </div>
  );
}

/* ------------------------------ KASA YÖRÜNGESİ ------------------------------ */
const ringR = (d) => 34 + Math.sqrt(Math.min(d, 200) / 200) * 160;
function Orbit({ docs, sel, onSel }) {
  return (
    <svg className="ck-orbit" viewBox="0 0 420 420" role="img" aria-label="Belge bitiş yörüngesi">
      {[30, 60, 90, 180].map((d) => (
        <g key={d}>
          <circle cx="210" cy="210" r={ringR(d)} className={`ck-orbit__ring ${d === 30 ? 'is-crit' : ''}`} />
          <text x={210 + 4} y={210 - ringR(d) - 4} className="ck-orbit__t">
            {d} GÜN
          </text>
        </g>
      ))}
      <line x1="210" y1="14" x2="210" y2="406" className="ck-orbit__axis" />
      <line x1="14" y1="210" x2="406" y2="210" className="ck-orbit__axis" />
      <circle cx="210" cy="210" r="22" className="ck-orbit__core" />
      <text x="210" y="213" textAnchor="middle" className="ck-orbit__ct">
        BUGÜN
      </text>
      {docs.map((d) => {
        const r = ringR(d.days);
        const x = 210 + Math.cos(d.angle) * r;
        const y = 210 + Math.sin(d.angle) * r;
        const cls = d.days < 30 ? 'is-crit' : d.days < 90 ? 'is-warn' : '';
        return (
          <g key={d.id} className={`ck-doc ${cls} ${sel === d.id ? 'is-sel' : ''}`} onClick={() => onSel({ kind: 'doc', id: d.id })} role="button" tabIndex={0} aria-label={`${d.type} ${d.asset}, ${d.days} gün`} onKeyDown={(e) => e.key === 'Enter' && onSel({ kind: 'doc', id: d.id })}>
            <circle cx={x} cy={y} r="12" className="ck-doc__hit" />
            <rect x={x - 4} y={y - 4} width="8" height="8" transform={`rotate(45 ${x} ${y})`} className="ck-doc__b" />
          </g>
        );
      })}
    </svg>
  );
}

/* ------------------------------ İNCELEYİCİ ------------------------------ */
function Inspector({ sel, fleet, orders, docs, onAdvance, onMode, onSeal }) {
  const [link, setLink] = useState(null);

  if (!sel) {
    const c = (s) => fleet.filter((a) => a.status === s).length;
    return (
      <div className="ck-insp__body">
        <div className="ck-insp__k mono">FİLO ÖZETİ · ÖNİZLEME</div>
        <div className="ck-insp__big">{fleet.length}</div>
        <div className="mono ck-insp__sub">varlık · {SITES.length} saha modülü</div>
        <dl className="ck-dl mono">
          {Object.keys(STATUS).map((s) => (
            <div key={s}>
              <dt>{STATUS[s].label}</dt>
              <dd className={s === 'BAKIM' ? 'is-hot' : ''}>{c(s)}</dd>
            </div>
          ))}
        </dl>
        <p className="ck-insp__hint mono">Bir düğüme, boncuğa veya belgeye dokunun — ya da aşağıya komut yazın: yardım</p>
      </div>
    );
  }

  if (sel.kind === 'asset') {
    const a = fleet.find((x) => x.code === sel.id);
    if (!a) return null;
    const remain = a.nextService - a.meter;
    const badgeCls = a.status === 'ARSIV' ? 'bosta' : a.status.toLowerCase();
    return (
      <div className="ck-insp__body">
        <div className="ck-insp__k mono">
          VARLIK · {a.site.name.toLocaleUpperCase('tr')}
        </div>
        <div className="ck-insp__big">{a.code}</div>
        <div className="mono ck-insp__sub">
          {a.type.name}
          {a.plate ? ` · ${a.plate}` : ''}
        </div>
        <span className={`ck-badge is-${badgeCls} mono`}>{STATUS[a.status].label}</span>
        <dl className="ck-dl mono">
          <div>
            <dt>SAYAÇ</dt>
            <dd>
              {fmt0(a.meter)} {a.type.meter}
            </dd>
          </div>
          <div>
            <dt>SONRAKİ SERVİS</dt>
            <dd>
              {fmt0(a.nextService)} · {fmt0(remain)} kaldı
            </dd>
          </div>
          <div>
            <dt>GÜNLÜK ORT.</dt>
            <dd>
              {a.rate} {a.type.meter}
            </dd>
          </div>
          <div>
            <dt>YAKIT SAPMASI</dt>
            <dd className={a.fuelDev > 12 ? 'is-hot' : ''}>
              {a.fuelDev > 0 ? '+' : ''}
              {a.fuelDev}%
            </dd>
          </div>
          <div>
            <dt>ZİMMET</dt>
            <dd>{a.operator}</dd>
          </div>
          <div>
            <dt>KULLANIM</dt>
            <dd>%{a.util}</dd>
          </div>
        </dl>
        <div className="ck-insp__actions">
          <button type="button" className="btn btn--ghost" onClick={() => onMode(1)}>
            KRONOMETRE
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => onSeal(a.siteIndex)}>
            SAHAYI MÜHÜRLE
          </button>
        </div>
      </div>
    );
  }

  if (sel.kind === 'order') {
    const o = orders.find((x) => x.id === sel.id);
    if (!o) return null;
    return (
      <div className="ck-insp__body">
        <div className="ck-insp__k mono">İŞ EMRİ · {o.priority}</div>
        <div className="ck-insp__big ck-insp__big--sm">{o.id}</div>
        <div className="mono ck-insp__sub">
          {o.asset} · {o.site}
        </div>
        <div className="ck-stages" style={{ gridTemplateColumns: `repeat(${STAGES.length}, 1fr)` }} aria-label={`Aşama ${o.stage + 1} / ${STAGES.length}`}>
          {STAGES.map((s, i) => (
            <span key={s} className={i <= o.stage ? 'is-on' : ''} title={s} />
          ))}
        </div>
        <dl className="ck-dl mono">
          <div>
            <dt>AŞAMA</dt>
            <dd>{STAGES[o.stage]}</dd>
          </div>
          <div>
            <dt>KUSUR</dt>
            <dd>{o.defect}</dd>
          </div>
          <div>
            <dt>KAYNAK</dt>
            <dd>Muayene #{o.origin}</dd>
          </div>
        </dl>
        <div className="ck-insp__actions">
          <button type="button" className="btn btn--sodium" disabled={o.stage >= STAGES.length - 1} onClick={() => onAdvance(o.id)}>
            {o.stage >= STAGES.length - 1 ? 'TAMAMLANDI' : `İLERLET → ${STAGES[o.stage + 1]}`}
          </button>
        </div>
      </div>
    );
  }

  const d = docs.find((x) => x.id === sel.id);
  if (!d) return null;
  const gen = async () => {
    if (!cryptoReady()) return setLink({ err: 'Kriptografik imza doğrulaması güvenli bağlantı gerektirir' });
    const r = await presign({ ...DEMO_KEY, path: `/org-a/varlik/${d.asset}/${d.id}.pdf`, expires: 300 });
    setLink(r);
    bus.emit('sign');
  };
  const [y, m, day] = d.expiry.split('-').map(Number);
  const cal = new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('tr-TR', { timeZone: 'UTC', day: '2-digit', month: 'long', year: 'numeric' });
  return (
    <div className="ck-insp__body">
      <div className="ck-insp__k mono">BELGE · {d.id}</div>
      <div className="ck-insp__big ck-insp__big--sm">{d.type}</div>
      <div className="mono ck-insp__sub">{d.asset}</div>
      <dl className="ck-dl mono">
        <div>
          <dt>BİTİŞ (TAKVİM GÜNÜ)</dt>
          <dd>{cal}</dd>
        </div>
        <div>
          <dt>KALAN</dt>
          <dd className={d.days < 30 ? 'is-hot' : ''}>{d.days} gün</dd>
        </div>
      </dl>
      <div className="ck-insp__actions">
        <button type="button" className="btn btn--sodium" onClick={gen}>
          SÜRELİ BAĞLANTI · 5 DK (300 SN)
        </button>
      </div>
      {link && (
        <div className="ck-link mono">
          {link.err ? link.err : <>sig {link.signature.slice(0, 32)}…</>}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ KOKPİT ------------------------------ */
export default function Cockpit() {
  const rootRef = useRef(null);
  const viewRef = useRef(null);
  const inputRef = useRef(null);
  const width = useWidth(viewRef);
  const narrow = width < 620;
  const fleet = useMemo(() => makeFleet(), []);
  const docs = useMemo(() => makeDocs(fleet), [fleet]);
  const [orders, setOrders] = useState(() => makeOrders(fleet));
  const [mode, setMode] = useState(0);
  const [filter, setFilter] = useState(null);
  const [sel, setSel] = useState(null);
  const [cmd, setCmd] = useState('');
  const [log, setLog] = useState([{ t: 'sys', s: 'TRUSS OS interaktif mimari önizleme hazır · "yardım" yazın' }]);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const out = useCallback((s, t = 'out') => setLog((l) => [...l, { t, s }].slice(-4)), []);

  const advance = useCallback(
    (id) => {
      setOrders((os) => os.map((o) => (o.id === id && o.stage < STAGES.length - 1 ? { ...o, stage: o.stage + 1 } : o)));
      const o = orders.find((x) => x.id === id);
      if (o && o.stage < STAGES.length - 1) out(`${id} → ${STAGES[o.stage + 1]} · denetim kaydı işlendi`);
    },
    [orders, out],
  );

  const sealSite = useCallback(
    (si) => {
      bus.emit('seal', { group: si });
      out(`${SITES[si].name}: saha oturum sürümü yenilendi · açık oturumlar düşürüldü`, 'warn');
    },
    [out],
  );

  const run = (raw) => {
    const input = raw.trim();
    if (!input) return;
    out(`> ${input}`, 'in');
    const [c0, ...rest] = fold(input).split(/\s+/);
    const arg = rest.join(' ');
    const siteBy = (q) => SITES.findIndex((s) => fold(s.id) === q || fold(s.name).includes(q));
    switch (c0) {
      case 'yardım':
      case 'yardim':
      case '?':
        out('mod <1-4|filo|kronometre|zincir|kasa> · filtre <saha|tip|durum> · filtre temizle · seç <KOD> · ilerlet <İE-no> · mühürle <saha> · temizle');
        break;
      case 'mod': {
        const i = Number(arg) ? Number(arg) - 1 : MODES.findIndex((m) => fold(m.key).startsWith(arg) || fold(m.name).includes(arg));
        if (i >= 0 && i < 4) {
          setMode(i);
          out(`mod: ${MODES[i].name}`);
        } else out(`bilinmeyen mod: ${arg}`, 'err');
        break;
      }
      case 'filtre': {
        if (!arg || arg === 'temizle' || arg === 'yok') {
          setFilter(null);
          out('filtre temizlendi');
          break;
        }
        const si = siteBy(arg);
        const ti = TYPES.findIndex((t) => fold(t.id) === arg || fold(t.name).includes(arg));
        const st = Object.keys(STATUS).find((s) => fold(s) === arg || fold(STATUS[s].label).startsWith(arg));
        if (st) {
          setFilter({ kind: 'status', value: st, label: STATUS[st].label });
          out(`filtre: durum = ${STATUS[st].label} · ${fleet.filter((a) => a.status === st).length} varlık`);
        } else if (ti >= 0) {
          setFilter({ kind: 'type', value: TYPES[ti].id, label: TYPES[ti].name });
          out(`filtre: tip = ${TYPES[ti].name} · ${fleet.filter((a) => a.type.id === TYPES[ti].id).length} varlık`);
        } else if (si >= 0) {
          setFilter({ kind: 'site', value: SITES[si].id, label: SITES[si].name });
          out(`filtre: saha = ${SITES[si].name}`);
        } else out(`eşleşme yok: ${arg}`, 'err');
        break;
      }
      case 'seç':
      case 'sec': {
        const a = fleet.find((x) => fold(x.code) === arg);
        if (a) {
          setSel({ kind: 'asset', id: a.code });
          setMode(0);
          out(`seçildi: ${a.code} · ${a.type.name}`);
        } else out(`varlık bulunamadı: ${arg}`, 'err');
        break;
      }
      case 'ilerlet': {
        const o = orders.find((x) => fold(x.id).includes(arg.replace(/^ie-?/, '')));
        if (o && arg) {
          setMode(2);
          setSel({ kind: 'order', id: o.id });
          advance(o.id);
        } else out(`iş emri bulunamadı: ${arg}`, 'err');
        break;
      }
      case 'mühürle':
      case 'muhurle': {
        const si = siteBy(arg);
        if (si >= 0) sealSite(si);
        else out('saha belirtin: mühürle kuz | lmn | oty', 'err');
        break;
      }
      case 'temizle':
        setLog([]);
        break;
      default:
        out(`bilinmeyen komut: ${c0} — "yardım" yazın`, 'err');
    }
  };

  const onKey = (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (['1', '2', '3', '4'].includes(e.key)) setMode(Number(e.key) - 1);
    if (e.key === '/') {
      e.preventDefault();
      inputRef.current?.focus();
    }
  };

  const counts = Object.fromEntries(Object.keys(STATUS).map((s) => [s, fleet.filter((a) => a.status === s).length]));
  const clock = now.toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour12: false });
  const selId = sel?.id;

  return (
    <div className="ck" ref={rootRef} onKeyDown={onKey} data-interactive>
      <div className="ck__top mono">
        <span className="ck__brand">
          <b>TRUSS</b> OS <em>v3.5 · vizyon</em>
        </span>
        <span className="ck__sample">İNTERAKTİF MİMARİ ÖNİZLEME</span>
        <span className="ck__counts">
          <span>AKT {counts.AKTIF}</span>
          <span>BOŞ {counts.BOSTA}</span>
          <span className="is-sod">BKM {counts.BAKIM}</span>
          <span className="is-alarm">ARŞ {counts.ARSIV}</span>
        </span>
        <span className="ck__clock">İST {clock}</span>
      </div>

      <div className="ck__modes" role="tablist" aria-label="Komuta modları">
        {MODES.map((m, i) => (
          <button
            key={m.key}
            type="button"
            role="tab"
            aria-selected={mode === i}
            className={`ck__mode ${mode === i ? 'is-on' : ''}`}
            onClick={() => setMode(i)}
          >
            <span className="ck__mode-i mono">{i + 1}</span>
            <span className="ck__mode-n">{m.name}</span>
            <span className="ck__mode-h mono">{m.hint}</span>
          </button>
        ))}
      </div>

      <div className="ck__main">
        <div className="ck__view" ref={viewRef} role="tabpanel">
          {filter && (
            <button type="button" className="ck__filter mono" onClick={() => setFilter(null)}>
              FİLTRE · {filter.label.toLocaleUpperCase('tr')} ✕
            </button>
          )}
          <div className="ck__stage" key={mode}>
            {mode === 0 && <FleetLattice fleet={fleet} filter={filter} sel={selId} onSel={setSel} narrow={narrow} />}
            {mode === 1 && <Chronometer fleet={fleet} filter={filter} sel={selId} onSel={setSel} />}
            {mode === 2 && <Chain orders={orders} sel={selId} onSel={setSel} />}
            {mode === 3 && <Orbit docs={docs} sel={selId} onSel={setSel} />}
          </div>
          {mode === 0 && (
            <div className="ck__legend mono" aria-hidden="true">
              <span>
                <i className="lg-sq" /> SMH makine
              </span>
              <span>
                <i className="lg-ci" /> KM araç
              </span>
              <span>
                <i className="lg-on" /> aktif
              </span>
              <span>
                <i className="lg-sod" /> bakımda
              </span>
              <span>
                <i className="lg-off" /> boşta
              </span>
            </div>
          )}
        </div>
        <aside className="ck__insp" aria-live="polite">
          <Inspector key={sel ? sel.id : 'none'} sel={sel} fleet={fleet} orders={orders} docs={docs} onAdvance={advance} onMode={setMode} onSeal={sealSite} />
          {sel && (
            <button type="button" className="ck__close mono" onClick={() => setSel(null)}>
              SEÇİMİ BIRAK ✕
            </button>
          )}
        </aside>
      </div>

      <form
        className="ck__cmd"
        onSubmit={(e) => {
          e.preventDefault();
          run(cmd);
          setCmd('');
        }}
      >
        <ol className="ck__log mono">
          {log.map((l, i) => (
            <li key={i} className={`is-${l.t}`}>
              {l.s}
            </li>
          ))}
        </ol>
        <div className="ck__prompt">
          <label htmlFor="ck-cmd" className="mono">
            truss://ops&nbsp;›
          </label>
          <input
            id="ck-cmd"
            ref={inputRef}
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            placeholder="filtre bakımda · mod kasa · seç EKS-01 · mühürle kuz"
            autoComplete="off"
            spellCheck="false"
          />
          <button type="submit" className="btn btn--sodium">
            ÇALIŞTIR ↵
          </button>
        </div>
        <div className="ck__chips">
          {['filtre bakımda', 'mod zincir', 'mühürle liman', 'mod kasa', 'yardım'].map((c) => (
            <button key={c} type="button" className="mono" onClick={() => run(c)}>
              {c}
            </button>
          ))}
        </div>
      </form>
    </div>
  );
}
