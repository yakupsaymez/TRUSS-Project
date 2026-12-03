import { useEffect, useRef, useState } from 'react';
import { LEAD_CHANNELS, LEAD_ENDPOINT, MIN_ELAPSED_MS, submitLead, validateLead } from '../lib/submitLead.js';

const TAB_LABEL = {
  DEMO: 'DEMO',
  ILETISIM: 'İLETİŞİM',
  DESTEK: 'DESTEK',
  HATA: 'HATA',
  ONERI: 'ÖNERİ',
};

export const CORPORATE_TOPICS = [
  ['DEMO', 'Bilgi / Demo Talebi'],
  ['ILETISIM', 'Genel İletişim'],
  ['DESTEK', 'Teknik Destek'],
  ['HATA', 'Hata Bildirimi'],
  ['ONERI', 'Ürün Önerisi'],
];

const PLACEHOLDER = {
  DEMO: 'Filo büyüklüğü, makine türleri, sahalar ve görmek istediğiniz akışlar…',
  ILETISIM: 'Konu: kurumsal satın alma, entegrasyon, iş ortaklığı…',
  DESTEK: 'Organizasyon ünvanı, etkilenen modül ve destek talebinizin özeti…',
  HATA: 'Karşılaşılan hata kodu, ekran adımı ve beklenen davranış…',
  ONERI: 'Saha operasyonlarınız için talep ettiğiniz yeni özellik veya geliştirme…',
};

const FIELDS = [
  ['adSoyad', 'Ad Soyad', 'Ad Soyad', 'text', 'name'],
  ['firma', 'Kurum / Firma', 'Kurum veya Firma Ünvanı', 'text', 'organization'],
  ['iletisim', 'E-Posta veya Telefon', 'Kurumsal E-Posta veya Telefon', 'text', 'email'],
];

export const TERMINAL_DIAG =
  'DIAG · v3.5 · PostgreSQL 16 (Kurum İzolasyonu + Satır Kilidi) · Bellek-içi Hız Kalkanı · Step-Up 2FA';

const pad2 = (n) => String(n).padStart(2, '0');
export const formatTerminalUtc = (d = new Date()) =>
  `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())} UTC`;

/** Sahneye gömülü, alt-orta kenetli kompakt talep terminali (yan paneli kaplamaz). */
export default function Terminal({ term, setTerm, navigate }) {
  const { open, tab } = term;
  const activeTab = LEAD_CHANNELS.includes(tab) ? tab : 'DEMO';
  const [form, setForm] = useState({ adSoyad: '', firma: '', iletisim: '', mesaj: '' });
  const [touched, setTouched] = useState({});
  const [phase, setPhase] = useState('idle');
  const [lines, setLines] = useState([{ t: 'sys', s: TERMINAL_DIAG }]);
  const [website, setWebsite] = useState('');
  const [utcNow, setUtcNow] = useState(() => new Date());
  const openedAt = useRef(0);
  const firstRef = useRef(null);
  const rootRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setTerm((t) => ({ ...t, open: !t.open }));
      } else if (e.key === 'Escape') setTerm((t) => ({ ...t, open: false }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setTerm]);

  useEffect(() => {
    if (!open) return undefined;
    openedAt.current = Date.now();
    setUtcNow(new Date());
    const tickId = setInterval(() => setUtcNow(new Date()), 1000);
    return () => clearInterval(tickId);
  }, [open]);

  useEffect(() => {
    if (open) {
      const id = setTimeout(() => firstRef.current?.focus({ preventScroll: true }), 380);
      return () => clearTimeout(id);
    }
    return undefined;
  }, [open]);

  const payload = { kanal: activeTab, ...form };
  const errors = validateLead(payload);
  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (phase === 'done' || phase === 'error') setPhase('idle');
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    setTouched({ adSoyad: true, firma: true, iletisim: true, mesaj: true });
    if (Object.keys(errors).length) {
      setLines([{ t: 'err', s: `422 · ${Object.values(errors)[0]}` }]);
      setPhase('error');
      return;
    }
    const elapsed_ms = Date.now() - openedAt.current;
    setPhase('sending');
    setLines([{ t: 'in', s: `[${formatTerminalUtc()}] Kurumsal talep iletiliyor (${TAB_LABEL[activeTab]})…` }]);
    const res = await submitLead({ ...payload, website, elapsed_ms });
    if (res.ok) {
      setLines((l) => [
        ...l,
        { t: 'ok', s: `Kayıt alındı · Referans: ${res.ref ?? '—'} · ${formatTerminalUtc()}` },
        { t: 'sys', s: 'Talebiniz kaydedildi. Kurumsal ekibimiz sizinle iletişime geçecektir.' },
      ]);
      setPhase('done');
      setForm({ adSoyad: '', firma: '', iletisim: '', mesaj: '' });
      setTouched({});
    } else {
      setLines((l) => [...l, { t: 'err', s: `${res.error}` }]);
      setPhase('error');
    }
  };

  return (
    <div className={`term ${open ? 'is-open' : ''}`} ref={rootRef} data-interactive>
      <button type="button" className="term__bar" onClick={() => setTerm((t) => ({ ...t, open: !t.open }))} aria-expanded={open} aria-controls="term-body">
        <span className="term__led" aria-hidden="true" />
        <span className="term__name mono">TALEP TERMİNALİ</span>
        <span className="term__mini mono" aria-hidden="true">
          DEMO <i>|</i> İLETİŞİM <i>|</i> DESTEK <i>|</i> HATA <i>|</i> ÖNERİ
        </span>
        <kbd className="term__kbd mono">{open ? 'ESC' : '⌘K'}</kbd>
      </button>

      <div className="term__body" id="term-body" role="region" aria-label="Kurumsal demo ve iletişim formu" inert={!open} data-lenis-prevent>
        <div className="term__tabs" role="tablist" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
          {LEAD_CHANNELS.map((k) => (
            <button key={k} type="button" role="tab" aria-selected={activeTab === k} className={activeTab === k ? 'is-on' : ''} onClick={() => setTerm((t) => ({ ...t, tab: k }))}>
              {TAB_LABEL[k]}
            </button>
          ))}
        </div>
        <form className="term__form" onSubmit={onSubmit} noValidate>
          <label className="term__row">
            <span className="term__key mono">
              <i>›</i> Konu
            </span>
            <select
              value={activeTab}
              onChange={(e) => setTerm((t) => ({ ...t, tab: e.target.value }))}
              aria-label="İletişim konusu"
              style={{ background: 'transparent', border: 0, outline: 0, color: 'var(--bone)', font: '14px var(--f-sans)', padding: '9px 0', width: '100%' }}
            >
              {CORPORATE_TOPICS.map(([code, label]) => (
                <option key={code} value={code} style={{ background: 'var(--ink)', color: 'var(--bone)' }}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {FIELDS.map(([k, key, label, type, ac], i) => (
            <label key={k} className={`term__row ${touched[k] && errors[k] ? 'is-err' : ''}`}>
              <span className="term__key mono">
                <i>›</i> {key}
              </span>
              <input
                ref={i === 0 ? firstRef : undefined}
                type={type}
                value={form[k]}
                onChange={set(k)}
                onBlur={() => setTouched((t) => ({ ...t, [k]: true }))}
                placeholder={label}
                autoComplete={ac}
                aria-label={label}
                aria-invalid={!!(touched[k] && errors[k])}
              />
              {touched[k] && errors[k] && <em className="term__err mono">{errors[k]}</em>}
            </label>
          ))}
          <label className={`term__row term__row--msg ${touched.mesaj && errors.mesaj ? 'is-err' : ''}`}>
            <span className="term__key mono">
              <i>›</i> Mesajınız
            </span>
            <textarea
              rows={3}
              value={form.mesaj}
              onChange={set('mesaj')}
              onBlur={() => setTouched((t) => ({ ...t, mesaj: true }))}
              placeholder={PLACEHOLDER[activeTab] || PLACEHOLDER.DEMO}
              aria-label="Mesajınız"
              aria-invalid={!!(touched.mesaj && errors.mesaj)}
            />
            {touched.mesaj && errors.mesaj && <em className="term__err mono">{errors.mesaj}</em>}
          </label>
          <label className="term__hp" aria-hidden="true">
            website
            <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </label>
          <ol className="term__out mono" aria-live="polite">
            {lines.map((l, i) => (
              <li key={i} className={`is-${l.t}`}>
                {l.s}
              </li>
            ))}
          </ol>
          <div className="term__actions">
            <a
              href="/login"
              className="term__login mono"
              title="Kurumsal oturum açma ekranına git"
              onClick={(e) => {
                e.preventDefault();
                navigate('/login');
              }}
            >
              Sisteme giriş →
            </a>
            <span className="term__key mono" data-testid="terminal-utc-clock">
              {formatTerminalUtc(utcNow)}
            </span>
            <button type="submit" className="btn btn--sodium" disabled={phase === 'sending'}>
              {phase === 'sending' ? 'GÖNDERİLİYOR…' : 'GÖNDER ↵'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
