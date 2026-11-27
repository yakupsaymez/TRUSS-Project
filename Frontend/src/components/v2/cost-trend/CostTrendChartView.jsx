import React from 'react';
import { BarChart3, Info } from 'lucide-react';
import { formatCurrency } from '@/utils/formatters';
import EmptyState from '@/components/v2/EmptyState';
import StackedBarSvgPlaceholder from '@/components/v2/StackedBarSvgPlaceholder';
import { formatAxisCurrency } from '@/components/v2/cost-trend/useCostTrendController';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

function CostTrendSkeleton({ className }) {
  return (
    <Card className={cn('gap-0 border border-border bg-card py-0 shadow-none', className)}>
      <CardHeader className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-3.5 w-60" />
        </div>
        <Skeleton className="h-9 w-56 rounded-full" />
      </CardHeader>
      <CardContent className="p-4">
        <Skeleton className="h-64 w-full rounded-xl" />
      </CardContent>
    </Card>
  );
}

export default function CostTrendChartView({
  effectiveTab,
  isSingleVehicle,
  activeData,
  totals,
  hasVisibleSpend,
  loading,
  className,
  onTabChange,
}) {
  if (loading) {
    return <CostTrendSkeleton className={className} />;
  }

  return (
    <Card className={cn('gap-0 overflow-hidden border border-border bg-card py-0 shadow-none', className)}>
      <CardHeader className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base font-semibold text-foreground">Maliyet Analizi</CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              {effectiveTab === 'aylik'
                ? 'Son 6 aylık yakıt ve bakım harcamaları'
                : 'En yüksek maliyetli ilk 8 araç'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
              {formatCurrency(totals.toplam, { maximumFractionDigits: 0 })}
            </span>
            <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 shrink-0 rounded-xs" style={{ backgroundColor: 'var(--chart-1)' }} aria-hidden="true" />
                <span>Yakıt:</span>
                <span className="font-mono font-medium text-foreground">
                  {formatCurrency(totals.yakit, { maximumFractionDigits: 0 })}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 shrink-0 rounded-xs" style={{ backgroundColor: 'var(--chart-3)' }} aria-hidden="true" />
                <span>Bakım:</span>
                <span className="font-mono font-medium text-foreground">
                  {formatCurrency(totals.bakim, { maximumFractionDigits: 0 })}
                </span>
              </span>
            </div>
          </div>
        </div>

        <Tabs value={effectiveTab} onValueChange={onTabChange} className="w-fit shrink-0">
          <TabsList className="h-9">
            <TabsTrigger value="aylik" className="px-3 text-xs">Aylık Trend (Son 6 Ay)</TabsTrigger>
            <TabsTrigger value="arac" disabled={isSingleVehicle} className="px-3 text-xs">Araç Bazlı</TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>

      <CardContent className="space-y-3 p-4">
        {isSingleVehicle && (
          <div role="status" className="flex items-center gap-2 rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <Info className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>Aylık trend tüm filo verisidir; araç bazlı kıyaslama için tüm filoyu seçin.</span>
          </div>
        )}

        {!hasVisibleSpend ? (
          <EmptyState
            variant="card"
            icon={BarChart3}
            title="Gider verisi bulunmuyor"
            description={
              effectiveTab === 'aylik'
                ? 'Son 6 ayda kaydedilmiş yakıt veya bakım gideri bulunmuyor.'
                : 'Seçili kapsamda kaydedilmiş araç gideri bulunmuyor.'
            }
            className="h-60"
          />
        ) : (
          <StackedBarSvgPlaceholder
            data={activeData}
            primaryKey="toplam_yakit"
            secondaryKey="toplam_bakim"
            primaryLabel="Yakıt"
            secondaryLabel="Bakım"
            primaryColor="var(--chart-1)"
            secondaryColor="var(--chart-3)"
            formatTick={formatAxisCurrency}
            ariaLabel="Aylık ve araç bazlı maliyet analizi grafiği"
            className="h-72 w-full"
          />
        )}
      </CardContent>
    </Card>
  );
}
