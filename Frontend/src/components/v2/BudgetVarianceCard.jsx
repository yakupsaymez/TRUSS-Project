import React from 'react';
import { Target } from 'lucide-react';
import { formatCurrency } from '@/utils/formatters';
import EmptyState from '@/components/v2/EmptyState';
import StackedBarSvgPlaceholder from '@/components/v2/StackedBarSvgPlaceholder';
import BudgetTargetSection from '@/components/v2/budget-variance/BudgetTargetSection';
import useBudgetVariance, { formatAxisCurrency } from '@/components/v2/budget-variance/useBudgetVariance';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

export default function BudgetVarianceCard({
  butceData = null,
  canManage = false,
  loading = false,
  onBudgetUpdated,
  className,
}) {
  const vm = useBudgetVariance({ butceData, canManage, onBudgetUpdated });

  if (loading) {
    return (
      <Card className={cn('gap-0 border border-border bg-card py-0 shadow-none', className)}>
        <CardHeader className="flex flex-row items-start justify-between gap-3 border-b border-border p-4">
          <div className="space-y-2">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-3.5 w-56" />
          </div>
          <Skeleton className="h-7 w-28 rounded-full" />
        </CardHeader>
        <CardContent className="space-y-4 p-4">
          <div className="space-y-3">
            <Skeleton className="h-12 w-full rounded-lg" />
            <Skeleton className="h-12 w-full rounded-lg" />
          </div>
          <Skeleton className="h-48 w-full rounded-xl" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={cn('gap-0 overflow-hidden border border-border bg-card py-0 shadow-none', className)}>
      <BudgetTargetSection
        canManage={canManage}
        toplamButce={vm.toplamButce}
        toplamGerceklesen={vm.toplamGerceklesen}
        kullanimYuzdesi={vm.kullanimYuzdesi}
        overallTone={vm.overallTone}
        aylikYakitButcesi={vm.aylikYakitButcesi}
        yakitGerceklesen={vm.yakitGerceklesen}
        yakitPct={vm.yakitPct}
        isYakitExceeded={vm.isYakitExceeded}
        yakitTone={vm.yakitTone}
        aylikBakimButcesi={vm.aylikBakimButcesi}
        bakimGerceklesen={vm.bakimGerceklesen}
        bakimPct={vm.bakimPct}
        isBakimExceeded={vm.isBakimExceeded}
        bakimTone={vm.bakimTone}
        popoverOpen={vm.popoverOpen}
        onPopoverOpenChange={vm.handlePopoverOpenChange}
        onClosePopover={() => vm.setPopoverOpen(false)}
        yakitTargetInput={vm.yakitTargetInput}
        onYakitTargetChange={vm.setYakitTargetInput}
        bakimTargetInput={vm.bakimTargetInput}
        onBakimTargetChange={vm.setBakimTargetInput}
        saving={vm.saving}
        onSaveTargets={vm.handleSaveTargets}
      >
        {!vm.hasChartData ? (
          <EmptyState
            variant="card"
            icon={Target}
            title="Bütçe karşılaştırma verisi yok"
            description="Son 6 ay için bütçe ve gerçekleşen gider serisi bulunamadı."
            className="h-44"
          />
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Son 6 Ay Bütçe vs. Gerçekleşen</span>
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <span className="h-0.5 w-3 border-t border-dashed border-primary" aria-hidden="true" />
                <span>Hedef Tavan: {formatCurrency(vm.toplamButce, { maximumFractionDigits: 0 })}</span>
              </span>
            </div>

            <StackedBarSvgPlaceholder
              data={vm.seriesData}
              primaryKey="yakit_gerceklesen"
              secondaryKey="bakim_gerceklesen"
              primaryLabel="Yakıt Gerçekleşen"
              secondaryLabel="Bakım Gerçekleşen"
              primaryColor="var(--chart-1)"
              secondaryColor="var(--chart-3)"
              targetValue={vm.toplamButce}
              formatTick={formatAxisCurrency}
              ariaLabel="Son 6 ay bütçe ve gerçekleşen gider grafiği"
              className="h-48 w-full"
            />
          </div>
        )}
      </BudgetTargetSection>
    </Card>
  );
}
