import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Lock, ShieldCheck, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import LandingShowcaseStage from '@/components/v2/landing/LandingShowcaseStage';

const HERO_PILLARS = [
  { icon: Lock, tone: 'text-primary', title: 'org_id İzolasyon', desc: 'Kiracı sınırında katı RBAC' },
  { icon: CheckCircle2, tone: 'text-status-success', title: '422 Sayaç Kilidi', desc: 'Geriye dönük sapma engeli' },
  { icon: Wrench, tone: 'text-primary', title: 'Tek-TX İş Emri', desc: 'Muayeneden bakıma atomik akış' },
];

export default function LandingHero({ hasSession }) {
  return (
    <section className="relative border-b border-border/70 bg-background py-14 sm:py-20">
      <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
            <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
            <span>Çoklu-Kiracı Kurumsal Filo &amp; Varlık Operasyonu</span>
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl lg:text-5xl">
            Filo, İş Makinesi ve Zimmet Operasyonunda{' '}
            <span className="text-primary">Denetlenebilir Kontrol</span>
          </h1>
          <p className="max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            TRUSS; organizasyon bazlı veri izolasyonu, kronolojik KM/SMH sayaç koruması, fotoğraflı
            dijital zimmet muayenesi ve imzalı belge kasasını tek kurumsal kabukta birleştirir.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild size="lg" className="gap-2">
              <Link to={hasSession ? '/app' : '/login'}>
                <span>{hasSession ? 'Yönetim Paneline Dön' : 'Kurumsal Giriş'}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <a href="#yetenekler">Mimari Yetenekleri İncele</a>
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-3 border-t border-border pt-5 text-xs">
            {HERO_PILLARS.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Icon className={`size-3.5 ${item.tone}`} aria-hidden="true" />
                    <span>{item.title}</span>
                  </div>
                  <p className="text-muted-foreground">{item.desc}</p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-6">
          <LandingShowcaseStage />
        </div>
      </div>
    </section>
  );
}
