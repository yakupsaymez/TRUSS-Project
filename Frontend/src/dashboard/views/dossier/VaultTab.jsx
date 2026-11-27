import { useEffect, useMemo, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Tag } from '../../shell/ui.jsx';
import { DOC_LABEL, bucketOf } from '../../data/derive.js';
import { dayDiff, fmtDate } from '../../data/format.js';
import { presign, DEMO_KEY, cryptoReady, amzDateNow } from '../../../lib/sigv4.js';

/** S3 SigV4 imzalı belge kasası: süreli bağlantı + kurcalama → 403 SignatureDoesNotMatch. */
export default function VaultTab({ a, S }) {
  const { toast } = useDash();
  const docs = useMemo(() => S.belgeler.filter((b) => b.arac_id === a.id || b.surucu_id === a.zimmetli_surucu.id).map((b) => ({ ...b, days: dayDiff(S.today, b.bitis_tarihi) })), [S.belgeler, S.today, a]);
  const [signed, setSigned] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!signed) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [signed]);

  const sign = async (d) => {
    if (!cryptoReady()) {
      toast({ status: 0, code: 'WEBCRYPTO_YOK', message: 'Güvenli bağlam (HTTPS/localhost) gerekli' });
      return;
    }
    const amzDate = amzDateNow();
    const r = await presign({ ...DEMO_KEY, path: `/${d.s3_anahtar}`, amzDate, expires: 900 });
    setSigned({ doc: d, r, at: Date.now(), tampered: false });
    toast({ status: 200, code: 'IMZALI_BAGLANTI', message: `${d.belge_no} · 900 sn geçerli · AWS4-HMAC-SHA256` });
  };
  const tamper = async () => {
    const { doc, r } = signed;
    const forged = await presign({ ...DEMO_KEY, path: `/${doc.s3_anahtar.replace('.pdf', '-v2.pdf')}`, amzDate: r.amzDate, expires: 900 });
    const ok = forged.signature === r.signature;
    setSigned((s) => ({ ...s, tampered: true }));
    toast(ok ? { status: 200, code: 'OK', message: 'İmza eşleşti' } : { status: 403, code: 'SignatureDoesNotMatch', message: 'Yol kurcalandı → yeniden hesaplanan imza uyuşmuyor, kapı açılmaz' });
  };
  const left = signed ? Math.max(0, 900 - Math.round((now - signed.at) / 1000)) : 0;

  return (
    <div className="dx-stack">
      <ul className="dx-vault">
        {docs.map((d) => {
          const b = bucketOf(d.days);
          return (
            <li key={d.id} className={signed?.doc.id === d.id ? 'is-on' : ''}>
              <span className="dx-vault__t">
                <b>
                  {DOC_LABEL[d.belge_turu]}
                  {d.alt_tur ? ` · ${d.alt_tur}` : ''}
                </b>
                <small>
                  {d.belge_no} · {d.surucu_id ? `sürücü ${a.zimmetli_surucu.ad}` : a.kod}
                </small>
              </span>
              <span className="dx-vault__d">
                {fmtDate(d.bitis_tarihi)}
                <Tag tone={b === 'GECIKMIS' ? 'sig' : b === 'KRITIK' ? 'amb' : b === 'YAKLASAN' ? 'amb2' : 'mute'}>{d.days}g</Tag>
              </span>
              <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => sign(d)}>
                İMZALI BAĞLANTI
              </button>
            </li>
          );
        })}
        {!docs.length && <li className="dx-empty">Kasada belge yok (arşivli varlık).</li>}
      </ul>
      {signed && (
        <section className={`dx-sig ${signed.tampered ? 'is-bad' : ''}`}>
          <header>
            <span>S3 SigV4 · {signed.r.scope}</span>
            <b className={left < 60 ? 'is-amb' : ''}>
              {String(Math.floor(left / 60)).padStart(2, '0')}:{String(left % 60).padStart(2, '0')}
            </b>
          </header>
          <p className="dx-sig__url">{signed.r.url}</p>
          <dl>
            {signed.r.chain.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v.slice(0, 24)}…</dd>
              </div>
            ))}
            <div>
              <dt>signature</dt>
              <dd className="is-strong">{signed.r.signature}</dd>
            </div>
          </dl>
          <div className="dx-sig__a">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={tamper}>
              YOLU KURCALA → 403
            </button>
            <span>DEMO anahtarı · yalnız önizleme</span>
          </div>
        </section>
      )}
    </div>
  );
}
