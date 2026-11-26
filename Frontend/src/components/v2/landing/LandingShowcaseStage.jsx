import React, { useEffect, useState } from 'react';
import { Activity, FileLock2, ShieldCheck, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const STAGES = [
  {
    id: 'telemetri',
    label: 'Filo & KM/SMH Telemetri',
    title: 'Kronolojik Sayaç & Anomali Denetimi',
    badge: '422 Korumalı',
    icon: Activity,
    cards: [
      { code: '34 TRS 042', sub: 'Binek · KM Kilidi', state: 'Doğrulandı', dot: 'bg-status-success' },
      { code: 'EX-210 SMH', sub: 'İş Makinesi · Periyodik', state: 'Bakım Eşiği', dot: 'bg-status-warning' },
    ],
    pipeline: ['FOR UPDATE', 'Kronoloji >= Son', 'Litre / KM'],
    foot: 'Geriye dönük tutarsız sayaç kaydı HTTP 422 ile satır içi engellenir.',
  },
  {
    id: 'zimmet',
    label: 'Zimmet -> Otomatik İş Emri',
    title: 'Fotoğraflı Muayene & Tek-TX Akışı',
    badge: 'Tek-TX Atomik',
    icon: Wrench,
    cards: [
      { code: 'Zimmet Teslim', sub: 'En fazla 4 kanıt görseli', state: 'İmzalandı', dot: 'bg-status-success' },
      { code: 'Arıza İş Emri', sub: 'KRITIK bulgu tespiti', state: 'Otomatik Açıldı', dot: 'bg-status-danger' },
    ],
    pipeline: ['Teslim Tutanağı', 'Kusur Tespiti', 'İş Emri + Bakım'],
    foot: 'Muayenedeki kritik bulgu aynı veritabanı işleminde iş emrine dönüşür.',
  },
  {
    id: 'kasa',
    label: 'Kiracı & Belge Kasası',
    title: 'org_id İzolasyonu & DocVault SigV4',
    badge: 'SigV4 / HMAC',
    icon: FileLock2,
    cards: [
      { code: 'Kiracı Sınırı', sub: 'token_version doğrulaması', state: 'İzole', dot: 'bg-primary' },
      { code: 'Belge Kasası', sub: 'Süreli imzalı URL', state: 'UTC+3 Vade', dot: 'bg-status-warning' },
    ],
    pipeline: ['org_id = $N', 'RBAC Matrisi', 'İmzalı Erişim'],
    foot: 'Fatura ve ruhsat belgeleri kiracı yolunda süreli imzalı anahtarla sunulur.',
  },
];

export default function LandingShowcaseStage() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return undefined;
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % STAGES.length);
    }, 4500);
    return () => clearInterval(timer);
  }, [paused]);

  const current = STAGES[activeIndex] || STAGES[0];
  const StageIcon = current.icon;

  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="group relative overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
    >
      <div className="flex flex-wrap gap-1.5 border-b border-border bg-muted/40 p-2">
        {STAGES.map((stage, idx) => {
          const isActive = idx === activeIndex;
          return (
            <button
              key={stage.id}
              type="button"
              onClick={() => setActiveIndex(idx)}
              aria-pressed={isActive}
              className={cn(
                'rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
                isActive
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {stage.label}
            </button>
          );
        })}
      </div>

      <div className="h-1 w-full bg-muted">
        <div key={current.id} style={{ animationPlayState: paused ? 'paused' : 'running' }} className="animate-truss-progress h-full w-full bg-primary" />
      </div>

      <div className="space-y-4 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex size-8 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
              <StageIcon className="size-4" aria-hidden="true" />
            </span>
            <h2 className="text-sm font-semibold text-card-foreground">{current.title}</h2>
          </div>
          <Badge variant="outline" className="border-primary/30 bg-primary/10 text-[11px] text-primary">
            {current.badge}
          </Badge>
        </div>

        <div className="relative rounded-xl border border-border bg-background/70 p-3.5">
          <svg viewBox="0 0 360 44" className="mb-3 h-10 w-full" aria-hidden="true">
            <line
              x1="48"
              y1="22"
              x2="312"
              y2="22"
              className="animate-truss-dash stroke-primary"
              strokeWidth="1.8"
            />
            {current.pipeline.map((_, i) => {
              const cx = 48 + i * 132;
              return (
                <g key={i}>
                  <circle cx={cx} cy="22" r="10" className="fill-card stroke-primary" strokeWidth="1.5" />
                  <circle cx={cx} cy="22" r="4" className="fill-primary" />
                </g>
              );
            })}
          </svg>
          <div className="grid grid-cols-3 gap-2 text-center">
            {current.pipeline.map((step) => (
              <div
                key={step}
                className="rounded-md border border-border bg-card px-2 py-1 font-mono text-[11px] font-medium text-foreground tabular-nums"
              >
                {step}
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          {current.cards.map((card) => (
            <div
              key={card.code}
              className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-background/60 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                  {card.code}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <span className={cn('animate-truss-pulse size-2 rounded-full', card.dot)} aria-hidden="true" />
                  <span>{card.state}</span>
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">{card.sub}</p>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>{current.foot}</span>
          </span>
          <span className="shrink-0 font-mono tabular-nums">
            {activeIndex + 1}/{STAGES.length}
          </span>
        </div>
      </div>
    </div>
  );
}
