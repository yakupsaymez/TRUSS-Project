import { useCallback, useEffect, useState } from 'react';
import { Tag } from '../../shell/ui.jsx';
import { fmtDate } from '../../data/format.js';
import { fetchMyDeveloperFeedbacks } from './developerFeedbackV2Client.js';

const DURUM_MAP = {
  ACIK: ['Açık', 'sig'],
  INCELENIYOR: ['İnceleniyor', 'mute'],
  COZULDU: ['Çözüldü', 'ok'],
};

const ACILIYET_MAP = {
  SAHA_DURUSU: ['Saha Duruşu', 'sig'],
  NORMAL_HATA: ['Teknik Sorun', 'mute'],
  URUN_ONERISI: ['Ürün Önerisi', 'line'],
};

const stripPrefix = (v) => String(v || '').replace(/^\[DEV_DIRECT\]\s*/i, '').trim();

export default function DeveloperFeedbackHistoryTab() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState('');

  const load = useCallback((signal) => {
    setLoading(true);
    setErrMsg('');
    fetchMyDeveloperFeedbacks(signal).then((res) => {
      if (signal?.aborted) return;
      if (res.ok) setItems(res.kayitlar);
      else setErrMsg(res.message || 'Bildirim geçmişi yüklenemedi.');
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  return (
    <div className="dx-stack" data-testid="dev-feedback-history-panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span className="dx-code">KİŞİSEL BİLDİRİM ARŞİVİ ({items.length})</span>
        <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={loading} onClick={() => load()}>
          {loading ? 'YÜKLENİYOR…' : 'YENİLE'}
        </button>
      </div>

      {errMsg && (
        <div className="dx-panel fig" role="alert">
          <div className="dx-pb"><p className="dx-verdict is-err">{errMsg}</p></div>
        </div>
      )}

      {!loading && !errMsg && items.length === 0 && (
        <div className="dx-panel">
          <div className="dx-pb">
            <p className="dx-empty">Henüz TRUSS ürün ve mühendislik ekibine ilettiğiniz bir bildirim bulunmuyor.</p>
          </div>
        </div>
      )}

      {items.map((it) => {
        const [durumLbl, durumTone] = DURUM_MAP[it.durum] || [it.durum || 'Açık', 'mute'];
        const [urgLbl, urgTone] = ACILIYET_MAP[it.aciliyet] || ['Teknik Sorun', 'mute'];
        const replies = (Array.isArray(it.mesajlar) ? it.mesajlar : []).filter(
          (m) => m && (m.gonderen_tip === 'FOUNDER' || m.tur === 'FOUNDER_REPLY')
        );
        return (
          <article key={it.id} className="dx-panel fig" data-testid="dev-feedback-history-item">
            <div className="dx-pb dx-stack">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <span className="dx-code">{it.referans_kodu || `#${it.id}`}{it.olusturulma_tarihi ? ` · ${fmtDate(it.olusturulma_tarihi)}` : ''}</span>
                  <h3 className="dx-h3" style={{ marginTop: 4 }}>{stripPrefix(it.baslik) || 'Geliştirici Bildirimi'}</h3>
                </div>
                <span className="dx-chips">
                  <Tag tone={durumTone}>{durumLbl}</Tag>
                  <Tag tone={urgTone}>{urgLbl}</Tag>
                  {it.ek_gorsel_var && <Tag tone="ok">Görsel Kanıt Ekli</Tag>}
                </span>
              </div>
              <p className="dx-hint" style={{ whiteSpace: 'pre-wrap' }}>{it.mesaj}</p>
              {it.yonetici_notu && (
                <p className="dx-verdict"><b>Durum Notu:</b> {it.yonetici_notu}</p>
              )}
              {replies.map((rp) => (
                <div key={rp.id || rp.tarih} className="dx-verdict is-ok" data-testid="dev-feedback-founder-reply">
                  <b>{rp.gonderen_ad || 'TRUSS Ürün ve Mühendislik Ekibi'}{rp.tarih ? ` · ${fmtDate(rp.tarih)}` : ''}:</b> {rp.metin}
                </div>
              ))}
            </div>
          </article>
        );
      })}
    </div>
  );
}
