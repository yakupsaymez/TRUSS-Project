import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Tag } from '../../shell/ui.jsx';
import { fmtStamp, nf } from '../../data/format.js';

const KIND_LABEL = Object.freeze({
  METER: 'SAYAÇ OKUMASI',
  FUEL: 'YAKIT FİŞİ',
  INSPECTION: 'ZİMMET MUAYENESİ',
});

function describePayload(entry) {
  const p = entry?.payload || {};
  if (entry?.kind === 'METER') return `Sayaç: ${nf(p.sayac_degeri)} · Tarih: ${p.okuma_tarihi || '—'}`;
  if (entry?.kind === 'FUEL') return `${nf(p.litre, 1)} L · ₺${nf(p.tutar, 2)}${p.km != null ? ` · Sayaç: ${nf(p.km)}` : ''}`;
  if (entry?.kind === 'INSPECTION') return `${p.muayene_tipi || 'MUAYENE'} · Sayaç: ${nf(p.sayac_degeri)}`;
  return entry?.endpoint || '—';
}

export default function OfflineOutboxDrawer({ open, onClose }) {
  const { toast } = useDash();
  const [entries, setEntries] = useState([]);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const busyRef = useRef(false);
  const panelRef = useRef(null);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  const refreshList = useCallback(async () => {
    const outbox = await import('../../../services/offlineFieldOutbox.js');
    const rows = await outbox.listFieldOutboxEntries();
    setEntries(rows);
    return rows;
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    const t = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    const load = () => {
      import('../../../services/offlineFieldOutbox.js')
        .then((m) => m.listFieldOutboxEntries())
        .then((rows) => { if (alive) setEntries(rows); })
        .catch(() => null);
    };
    load();
    window.addEventListener('truss:outbox-changed', load);
    return () => {
      alive = false;
      clearTimeout(t);
      window.removeEventListener('truss:outbox-changed', load);
    };
  }, [open]);

  const onSyncNow = async () => {
    if (busyRef.current || entries.length === 0) return;
    busyRef.current = true;
    setBusy(true);
    setBanner(null);
    try {
      const outbox = await import('../../../services/offlineFieldOutbox.js');
      const r = await outbox.flushFieldOutbox();
      const rows = await refreshList();
      const verdict = r.conflicts > 0
        ? { ok: false, status: 409, code: 'SAHA_KUYRUGU_CAKISMA', message: `${r.synced} kayıt eşitlendi · ${r.conflicts} kayıt çakışma durumunda bekliyor.` }
        : r.haltedReason
          ? { ok: false, status: 503, code: r.haltedReason, message: `Eşitleme duraklatıldı (${r.haltedReason}) · ${rows.length} kayıt kuyrukta korundu.` }
          : { ok: true, status: 200, code: 'SAHA_KUYRUGU_ESITLENDI', message: `${r.synced} çevrimdışı saha kaydı PostgreSQL ile eşitlendi.` };
      setBanner(verdict);
      toast(verdict);
      if (rows.length === 0 && r.synced > 0) onClose?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const onDiscard = async (seq) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const outbox = await import('../../../services/offlineFieldOutbox.js');
      const r = await outbox.removeFieldOutboxEntry(seq);
      const rows = await refreshList();
      toast({ ok: true, status: 200, code: 'KUYRUK_KAYDI_SILINDI', message: `Saha kuyruğu kaydı (#${seq}) silindi · kalan: ${r.remaining}` });
      if (rows.length === 0) onClose?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;
  const pendingCount = entries.filter((e) => e.status === 'PENDING').length;
  const conflictCount = entries.filter((e) => e.status === 'CONFLICT').length;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 60 }} data-testid="drawer-offline-outbox">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label="Çevrimdışı saha kuyruğu" tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">SEC-P2 · ÇEVRİMDIŞI SAHA KUYRUĞU (FIFO · IDEMPOTENT)</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>SAHA KUYRUĞU</h2>
            <Tag tone={pendingCount > 0 ? 'amb' : 'mute'}>{pendingCount} BEKLİYOR</Tag>
            {conflictCount > 0 && <Tag tone="sig">{conflictCount} ÇAKIŞMA</Tag>}
          </div>
          <p className="dx-dos__sub">Kronolojik sıra (FIFO) · Kalıcı Idempotency-Key · 422 sayaç zırhı korumalı saha eşitlemesi</p>
        </header>

        <div className="dx-dos__body dx-stack">
          {banner && (
            <div className="dx-panel fig" role="status" data-testid="outbox-sync-banner">
              <div className="dx-pb">
                <p className={`dx-verdict ${banner.ok ? 'is-ok' : 'is-err'}`}>
                  <b>{banner.status} · {banner.code}</b> {banner.message}
                </p>
              </div>
            </div>
          )}

          <div className="dx-flow__a">
            <button type="button" className="dx-btn dx-btn--solid" disabled={busy || entries.length === 0} onClick={onSyncNow} data-testid="outbox-sync-now">
              {busy ? 'EŞİTLENİYOR…' : `ŞİMDİ EŞİTLE (${entries.length}) ↵`}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>KAPAT (ESC)</button>
          </div>

          <ol className="dx-reqlist" data-testid="offline-outbox-list" style={{ maxHeight: 'none' }}>
            {entries.map((it) => (
              <li key={it.seq}>
                <div className={`dx-req ${it.status === 'CONFLICT' ? 'is-open' : ''}`} data-testid="offline-outbox-item">
                  <span className="dx-req__h">
                    <b>{it.vehicleLabel || `#${it.vehicleId}`}</b>
                    <Tag tone={it.status === 'CONFLICT' ? 'sig' : 'amb'}>{it.status === 'CONFLICT' ? 'ÇAKIŞMA' : 'BEKLİYOR'}</Tag>
                    <Tag tone="mute">{KIND_LABEL[it.kind] || it.kind}</Tag>
                    {it.attachment && <Tag tone="ok">EK DOSYA</Tag>}
                  </span>
                  <span className="dx-req__t">{describePayload(it)}</span>
                  <span className="dx-req__m">
                    {it.lastErrorCode ? `${it.lastErrorCode}: ${it.lastErrorMessage || 'Eşitleme hatası'}` : `POST /api${it.endpoint} · Deneme: ${it.attempts || 0}`}
                  </span>
                  <span className="dx-req__f">
                    <small>{fmtStamp(new Date(it.capturedAtMs).toISOString())}</small>
                    <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={() => onDiscard(it.seq)} data-testid="outbox-discard-item">
                      KAYDI SİL
                    </button>
                  </span>
                </div>
              </li>
            ))}
            {entries.length === 0 && <li className="dx-empty">Çevrimdışı saha kuyruğunda bekleyen kayıt yok.</li>}
          </ol>
        </div>
      </aside>
    </div>,
    host
  );
}
