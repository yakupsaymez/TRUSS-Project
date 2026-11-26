import React from 'react';
import { CalendarClock, ClipboardCheck, Gauge, Shield } from 'lucide-react';

function TenantShieldVisual() {
  return (
    <div className="relative flex h-32 items-center justify-between gap-3 rounded-xl border border-border bg-background/70 p-4">
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-primary">
          <span className="animate-truss-pulse size-2 rounded-full bg-primary" aria-hidden="true" />
          <span>org_id = $1</span>
        </div>
        <div className="rounded-md border border-border bg-card px-2.5 py-1 font-mono text-[11px] text-muted-foreground">token_version: sync</div>
      </div>
      <svg viewBox="0 0 120 48" className="h-12 w-28 shrink-0" aria-hidden="true">
        <line x1="6" y1="24" x2="114" y2="24" className="animate-truss-dash stroke-primary" strokeWidth="1.6" />
        <rect x="40" y="8" width="40" height="32" rx="8" className="fill-card stroke-primary" strokeWidth="1.5" />
        <circle cx="60" cy="24" r="5" className="fill-primary" />
      </svg>
      <div className="space-y-1 text-right font-mono text-[11px]">
        <div className="rounded-md border border-border bg-card px-2 py-1 text-status-success">RBAC: 3 Rol</div>
        <div className="rounded-md border border-border bg-card px-2 py-1 text-status-danger">403 İzole</div>
      </div>
    </div>
  );
}

function MeterTimelineVisual() {
  return (
    <div className="flex h-32 flex-col justify-between rounded-xl border border-border bg-background/70 p-4">
      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
        <span className="text-muted-foreground">KM / SMH Kilidi</span>
        <span className="rounded border border-status-danger/30 bg-status-danger/10 px-1.5 py-0.5 text-status-danger">
          422 KRONOLOJİ
        </span>
      </div>
      <svg viewBox="0 0 260 36" className="h-9 w-full" aria-hidden="true">
        <line x1="16" y1="18" x2="244" y2="18" className="animate-truss-dash stroke-primary" strokeWidth="1.6" />
        <circle cx="28" cy="18" r="6" className="fill-status-success" />
        <circle cx="130" cy="18" r="6" className="fill-primary" />
        <circle cx="232" cy="18" r="6" className="fill-status-warning" />
      </svg>
      <div className="flex items-center justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
        <span>Önceki Kayıt</span>
        <span>FOR UPDATE</span>
        <span>Anomali Motoru</span>
      </div>
    </div>
  );
}

function HandoverFlowVisual() {
  return (
    <div className="flex h-32 flex-col justify-between rounded-xl border border-border bg-background/70 p-4">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-mono font-semibold text-foreground">Teslim &rarr; İş Emri</span>
        <span className="inline-flex items-center gap-1 font-mono text-status-success">
          <span className="animate-truss-pulse size-1.5 rounded-full bg-status-success" aria-hidden="true" />
          Tek-TX
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center font-mono text-[10px]">
        <div className="rounded-lg border border-border bg-card p-2 text-foreground">1. Muayene</div>
        <div className="rounded-lg border border-primary/40 bg-primary/10 p-2 text-primary">2. Bulgu</div>
        <div className="rounded-lg border border-border bg-card p-2 text-foreground">3. Bakım</div>
      </div>
      <p className="font-mono text-[10px] text-muted-foreground">
        KRITIK kusurda otomatik öncelikli arıza iş emri
      </p>
    </div>
  );
}

function VaultSealVisual() {
  return (
    <div className="grid h-32 grid-cols-3 gap-2.5 rounded-xl border border-border bg-background/70 p-4">
      <div className="flex flex-col justify-between rounded-lg border border-border bg-card p-2.5">
        <span className="font-mono text-[10px] text-muted-foreground">DocVault</span>
        <span className="font-mono text-xs font-semibold text-primary">SigV4 / HMAC</span>
      </div>
      <div className="flex flex-col justify-between rounded-lg border border-border bg-card p-2.5">
        <span className="font-mono text-[10px] text-muted-foreground">Zaman Dilimi</span>
        <span className="font-mono text-xs font-semibold text-foreground tabular-nums">UTC+3 TR</span>
      </div>
      <div className="flex flex-col justify-between rounded-lg border border-border bg-card p-2.5">
        <span className="font-mono text-[10px] text-muted-foreground">İzleme</span>
        <span className="font-mono text-xs font-semibold text-status-success">X-Request-Id</span>
      </div>
    </div>
  );
}

const BENTO_ITEMS = [
  {
    id: 'rbac',
    span: 'lg:col-span-7',
    icon: Shield,
    tag: 'Kiracı & Kimlik Zırhı',
    title: 'Çoklu-Kiracı İzolasyonu & Anlık Yetki İptali',
    description:
      'Her kurum org_id sınırında ayrıştırılır; SYSTEM_ADMIN, FLEET_MANAGER ve DRIVER rolleri finans yetki anahtarıyla hassas maliyet verilerini korur.',
    Visual: TenantShieldVisual,
  },
  {
    id: 'sayac',
    span: 'lg:col-span-5',
    icon: Gauge,
    tag: 'Kronoloji & Analitik',
    title: 'KM / SMH Sayaç Kilidi & Anomali Motoru',
    description:
      'Binek araçlarda KM, iş makinelerinde SMH sayacı FOR UPDATE kilidiyle korunur; geriye dönük tutarsız kayıt 422 ile engellenir.',
    Visual: MeterTimelineVisual,
  },
  {
    id: 'zimmet',
    span: 'lg:col-span-5',
    icon: ClipboardCheck,
    tag: 'Saha & Bakım Döngüsü',
    title: 'Fotoğraflı Dijital Zimmet & Tek-TX İş Emri',
    description:
      'Sürücüye tek aktif zimmet kuralıyla araç teslim edilir; en fazla 4 görselli muayene kusurları aynı işlemde iş emrine dönüşür.',
    Visual: HandoverFlowVisual,
  },
  {
    id: 'kasa',
    span: 'lg:col-span-7',
    icon: CalendarClock,
    tag: 'Belge & Uyumluluk',
    title: 'SigV4 / HMAC Belge Kasası & UTC+3 Takvim',
    description:
      'Fatura, ruhsat ve muayene belgeleri kiracı yolunda süreli imzalı URL ile saklanır; muayene ve sigorta vadeleri UTC+3 takviminde izlenir.',
    Visual: VaultSealVisual,
  },
];

export default function LandingBentoGrid() {
  return (
    <section id="yetenekler" className="border-b border-border/70 bg-muted/20 py-14 sm:py-20">
      <div className="mx-auto max-w-6xl space-y-10 px-4 sm:px-6">
        <div className="max-w-2xl space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Çekirdek Platform Yetenekleri
          </p>
          <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Sahadan Finans Raporlamasına Uçtan Uca Mimari
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Her modül, üretim ortamında doğrulanan veritabanı kısıtları ve kiracı izolasyonu
            standartları üzerine kuruludur.
          </p>
        </div>

        <div id="mimari-guvenlik" className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {BENTO_ITEMS.map((item) => {
            const Icon = item.icon;
            const Visual = item.Visual;
            return (
              <article key={item.id} className={`flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5 ${item.span}`}>
                <Visual />
                <div className="space-y-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                    <Icon className="size-3.5" aria-hidden="true" />
                    <span>{item.tag}</span>
                  </span>
                  <h3 className="text-base font-semibold leading-snug text-card-foreground">{item.title}</h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">{item.description}</p>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
