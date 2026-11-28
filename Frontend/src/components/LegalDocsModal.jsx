import React, { useEffect, useRef, useState } from 'react';
import useOverlayStack from '@/hooks/useOverlayStack';
import Mark from '@/components/Mark';
import CorporateContactCard from '@/components/CorporateContactCard';
import { getSupportConfig } from '@/utils/supportConfig';

const LEGAL_TABS = [
  ['kvkk', '01 // KVKK 6698'],
  ['gizlilik', '02 // GİZLİLİK & İZOLASYON'],
  ['kosullar', '03 // HİZMET & SLA'],
];

export default function LegalDocsModal({ open = false, onOpenChange, defaultTab = 'kvkk', inline = false }) {
  const [tab, setTab] = useState(defaultTab);
  const { companyLegalName, email, companyAddress } = getSupportConfig();
  const controllerName = companyLegalName || 'TRUSS Kurumsal Filo Platformu İşletmecisi';
  const contactText = email
    ? `${email}${companyAddress ? ` (${companyAddress})` : ''}`
    : 'kurumsal sistem yöneticiniz veya yetkili destek kanalı';

  const dialogRef = useRef(null);
  const isModalOpen = !inline && Boolean(open);
  useOverlayStack(isModalOpen, () => onOpenChange?.(false), { lockScroll: true });

  useEffect(() => {
    setTab(defaultTab);
  }, [defaultTab]);

  useEffect(() => {
    if (!isModalOpen) return undefined;
    const id = requestAnimationFrame(() => dialogRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [isModalOpen]);

  if (!inline && !open) return null;

  const content = (
    <section
      ref={inline ? undefined : dialogRef}
      tabIndex={inline ? undefined : -1}
      className="v3-card v3-card--wide"
      role={inline ? 'region' : 'dialog'}
      aria-modal={inline ? undefined : 'true'}
      aria-label="TRUSS KVKK 6698 ve Yasal Metinler"
      onClick={(e) => e.stopPropagation()}
    >
      <header className="v3-cap">
        <span className="v3-brand">
          <Mark size={18} />
          <span className="v3-brand__word">TRUSS</span>
        </span>
        <span className="v3-badge">6698 // YASAL PROTOKOL</span>
      </header>

      <div>
        <h1 className="v3-title">KVKK 6698 &amp; Yasal Metinler</h1>
        <p className="v3-serif">Çoklu-kiracı veri izolasyonu, denetim izi ve kurumsal aydınlatma esasları.</p>
      </div>

      <div className="v3-tabs" role="tablist" aria-label="Yasal belge sekmeleri">
        {LEGAL_TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'is-on' : ''}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'kvkk' && (
        <div className="grid gap-3" role="tabpanel">
          <p className="v3-copy">
            <strong>Veri Sorumlusu:</strong> {controllerName}
          </p>
          <p className="v3-copy">
            6698 sayılı Kişisel Verilerin Korunması Kanunu (&ldquo;KVKK&rdquo;) uyarınca; ad-soyad, kurumsal e-posta,
            rol/yetki bilgisi, araç zimmet muayenesi, KM/SMH sayaç kronolojisi ve erişim kayıtları yalnızca filo
            operasyonu, bilgi güvenliği ve yasal yükümlülüklerin ifası amacıyla işlenmektedir.
          </p>
          <p className="v3-copy">
            Verileriniz doğrudan indeksli kiracı sınırı (<code>org_id</code>) ile ayrıştırılır; yasal zorunluluklar
            dışında üçüncü taraflara aktarılmaz. KVKK Madde 11 kapsamındaki bilgi talebi, düzeltme ve silme
            başvurularınızı <strong>{contactText}</strong> üzerinden iletebilirsiniz.
          </p>
        </div>
      )}

      {tab === 'gizlilik' && (
        <div className="grid gap-3" role="tabpanel">
          <p className="v3-copy">
            <strong>Kriptografik Oturum &amp; Kiracı İzolasyonu:</strong> Tüm aktarım katmanları TLS ile şifrelenir;
            oturumlar <code>token_version</code> doğrulamalı JWT ile denetlenir ve pasife alınan hesaplar anında düşürülür.
          </p>
          <p className="v3-copy">
            Belge kasası nesneleri imzalı SigV4 ön-imzalı URL politikasıyla korunur; kritik mutasyonlar değiştirilemez
            denetim izine (<code>denetim_kayitlari</code>) ve <code>X-Request-Id</code> korelasyonuna kaydedilir.
          </p>
        </div>
      )}

      {tab === 'kosullar' && (
        <div className="grid gap-3" role="tabpanel">
          <p className="v3-copy">
            <strong>Kurumsal Erişim &amp; SLA:</strong> Platform yalnızca organizasyon yöneticisi tarafından
            yetkilendirilmiş aktif kullanıcılara açıktır. Otomatik tarama ve kaba kuvvet girişimleri hız sınırlama
            politikalarıyla (<code>429 RATE_LIMITED</code>) engellenir.
          </p>
          <p className="v3-copy">
            Kritik operasyon bildirimleri uygulama içi Talep Terminali veya <strong>{contactText}</strong> üzerinden
            öncelikli olarak karşılanır.
          </p>
        </div>
      )}

      <CorporateContactCard />

      {!inline && (
        <div className="v3-actions">
          <button type="button" className="v3-btn v3-btn--sodium" onClick={() => onOpenChange?.(false)}>
            KAPAT (ESC)
          </button>
        </div>
      )}
    </section>
  );

  if (inline) return content;

  return (
    <div className="v3-modal" onClick={() => onOpenChange?.(false)}>
      {content}
    </div>
  );
}
