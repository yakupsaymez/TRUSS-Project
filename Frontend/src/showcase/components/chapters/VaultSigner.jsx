import { useCallback, useEffect, useState } from 'react';
import { bus } from '../../lib/store.js';
import { DEMO_KEY, cryptoReady, presign } from '../../lib/sigv4.js';

const DOCS = [
  { id: 'muayene', label: 'Araç muayene raporu', file: 'muayene-2027.pdf', expiry: '2027-03-31' },
  { id: 'sigorta', label: 'Kasko / sigorta poliçesi', file: 'police-2026-2027.pdf', expiry: '2027-01-14' },
  { id: 'ruhsat', label: 'Ruhsat', file: 'ruhsat.pdf', expiry: null },
  { id: 'operator', label: 'Operatör belgesi · G sınıfı', file: 'op-belge-0142.pdf', expiry: '2026-12-31' },
];
const ZONES = [
  ['Europe/Istanbul', 'İstanbul'],
  ['America/Los_Angeles', 'Los Angeles'],
  ['Pacific/Kiritimati', 'Kiritimati +14'],
];

const naive = (iso, tz) => new Date(iso).toLocaleDateString('tr-TR', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric' });
const calendar = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('tr-TR', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });
};
const daysLeft = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - today) / 86400000);
};

/** FIG.04 — Tarayıcıda gerçek SigV4 imza zinciri + kurcalama testi + saat dilimi kayması. */
export default function VaultSigner() {
  const [doc, setDoc] = useState(DOCS[0]);
  const [sig, setSig] = useState(null);
  const [tamper, setTamper] = useState(null);
  const [busy, setBusy] = useState(false);
  const ready = cryptoReady();
  const path = `/org-a/varlik/DMP-12/${doc.file}`;

  const sign = useCallback(
    async (d = doc) => {
      if (!ready) return;
      setBusy(true);
      setTamper(null);
      const res = await presign({ ...DEMO_KEY, path: `/org-a/varlik/DMP-12/${d.file}` });
      setSig(res);
      setBusy(false);
      bus.emit('sign');
    },
    [doc, ready],
  );

  useEffect(() => {
    if (ready) {
      presign({ ...DEMO_KEY, path: `/org-a/varlik/DMP-12/${DOCS[0].file}` }).then(setSig);
    }
  }, [ready]);

  const runTamper = async () => {
    if (!sig) return;
    const forged = path.replace('DMP-12', 'DMP-13');
    const check = await presign({ ...DEMO_KEY, path: forged, amzDate: sig.amzDate });
    setTamper({ forged, match: check.signature === sig.signature, expected: check.signature });
  };

  const left = doc.expiry ? daysLeft(doc.expiry) : null;

  return (
    <div className="vs">
      <div className="vs__docs" role="radiogroup" aria-label="Belge seç">
        {DOCS.map((d) => (
          <button
            key={d.id}
            type="button"
            role="radio"
            aria-checked={doc.id === d.id}
            className={doc.id === d.id ? 'is-on' : ''}
            onClick={() => {
              setDoc(d);
              sign(d);
            }}
          >
            <span>{d.label}</span>
            <small className="mono">{d.expiry ? `${daysLeft(d.expiry)} gün` : 'süresiz'}</small>
          </button>
        ))}
      </div>

      <div className="vs__chain mono">
        <div className="vs__row">
          <span className="vs__k">GET</span>
          <span className="vs__v vs__path">{path}</span>
        </div>
        {ready ? (
          sig ? (
            <>
              {sig.chain.map(([k, v]) => (
                <div className="vs__row" key={k}>
                  <span className="vs__k">{k}</span>
                  <span className="vs__v">{v.slice(0, 24)}…</span>
                </div>
              ))}
              <div className="vs__row vs__sig">
                <span className="vs__k">X-Amz-Signature</span>
                <span className="vs__v">{sig.signature}</span>
              </div>
              <div className="vs__row">
                <span className="vs__k">scope</span>
                <span className="vs__v">{sig.scope} · 900 sn</span>
              </div>
            </>
          ) : (
            <div className="vs__row">imza hesaplanıyor…</div>
          )
        ) : (
          <div className="vs__row">WebCrypto yalnızca güvenli bağlamda (HTTPS / localhost) çalışır.</div>
        )}
      </div>

      <div className="vs__actions">
        <button type="button" className="btn btn--sodium" onClick={() => sign()} disabled={!ready || busy}>
          YENİDEN İMZALA
        </button>
        <button type="button" className="btn btn--ghost" onClick={runTamper} disabled={!sig}>
          KURCALAMA TESTİ
        </button>
      </div>
      {tamper && (
        <div className={`vs__verdict mono ${tamper.match ? 'is-ok' : 'is-bad'}`} aria-live="polite">
          <b>{tamper.match ? '200 OK' : '403 SignatureDoesNotMatch'}</b> yol “{tamper.forged}” olarak değiştirildi → sunucu imzası {tamper.expected.slice(0, 12)}… ≠ istemci{' '}
          {sig.signature.slice(0, 12)}…
        </div>
      )}

      <div className="vs__tz">
        <div className="vs__tz-h mono">
          <span>BİTİŞ · {doc.expiry ? calendar(doc.expiry) : 'SÜRESİZ'}</span>
          {left !== null && <span className={left < 45 ? 'vs__warn' : ''}>{left} GÜN KALDI</span>}
        </div>
        {doc.expiry && (
          <table className="vs__table mono">
            <thead>
              <tr>
                <th>SAAT DİLİMİ</th>
                <th>new Date(iso)</th>
                <th>TRUSS takvim günü</th>
              </tr>
            </thead>
            <tbody>
              {ZONES.map(([tz, name]) => {
                const a = naive(doc.expiry, tz);
                const b = calendar(doc.expiry);
                return (
                  <tr key={tz}>
                    <td>{name}</td>
                    <td className={a !== b ? 'is-drift' : ''}>{a}</td>
                    <td>{b}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
