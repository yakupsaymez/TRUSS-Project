import React from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const KATEGORI_BADGE = {
  DEMO: 'Demo',
  ILETISIM: 'İletişim',
  DESTEK: 'Destek',
  HATA: 'Hata',
  ONERI: 'Öneri',
};

export default function TalepListPanel({
  items,
  loading,
  error,
  isSystemAdmin,
  search,
  onSearchChange,
  activeTab,
  onTabChange,
  selectedId,
  onSelect,
  onRetry,
}) {
  const tabs = [
    { id: 'ALL', label: 'Tümü' },
    { id: 'ACIK', label: 'Açık' },
    ...(isSystemAdmin ? [{ id: 'VITRIN', label: 'Vitrin / Demo' }] : []),
    { id: 'APP', label: 'Uygulama İçi' },
  ];

  return (
    <aside className="flex flex-col border-b border-border lg:border-r lg:border-b-0">
      <div className="space-y-2.5 border-b border-border p-3.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Başlık, kişi, firma ara..."
            className="h-8 pl-8 text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={cn(
                'rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                activeTab === tab.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted/50 text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            <span>Yükleniyor...</span>
          </div>
        )}

        {!loading && error && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
            <span>{error}</span>
            <Button type="button" variant="ghost" size="icon-xs" onClick={onRetry}>
              <RefreshCw className="size-3.5" />
            </Button>
          </div>
        )}

        {!loading && !error && items.length === 0 && (
          <p className="py-10 text-center text-xs text-muted-foreground">
            Filtreye uygun talep bulunamadı.
          </p>
        )}

        {!loading &&
          !error &&
          items.map((item) => {
            const isSelected = item.id === selectedId;
            const sender =
              item.rol === 'VISITOR'
                ? item.ziyaretci_ad || 'Ziyaretçi'
                : item.ad_soyad || item.email || 'Kullanıcı';
            const dateStr = item.guncellenme_tarihi || item.olusturulma_tarihi;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={cn(
                  'flex w-full flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors',
                  isSelected
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-background/50 hover:border-primary/40'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {item.durum === 'ACIK' && (
                      <span
                        className="size-2 shrink-0 rounded-full bg-status-warning"
                        title="Açık talep"
                      />
                    )}
                    <span className="truncate text-xs font-semibold text-foreground">
                      {item.baslik}
                    </span>
                  </div>
                  <Badge variant="outline" className="shrink-0 text-[10px]">
                    {KATEGORI_BADGE[item.kategori] || item.kategori}
                  </Badge>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="truncate">{sender}</span>
                  <span className="shrink-0 font-mono tabular-nums">
                    {dateStr ? String(dateStr).slice(0, 10) : ''}
                  </span>
                </div>
              </button>
            );
          })}
      </div>
    </aside>
  );
}
