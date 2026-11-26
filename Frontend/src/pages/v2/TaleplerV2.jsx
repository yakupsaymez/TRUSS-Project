import React from 'react';
import { RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import TalepListPanel from '@/components/v2/support/TalepListPanel';
import TalepThreadPanel from '@/components/v2/support/TalepThreadPanel';
import { useTaleplerController } from '@/components/v2/support/useTaleplerController';

export default function TaleplerV2() {
  const ctrl = useTaleplerController();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">Destek &amp; Talepler</h1>
          <p className="text-xs text-muted-foreground">
            Uygulama içi destek bildirimlerini ve kurumsal vitrin taleplerini tek merkezden yönetin.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-xs tabular-nums">
            Açık: {ctrl.acikSayisi}
          </Badge>
          <Button type="button" variant="outline" size="sm" onClick={ctrl.fetchList} className="gap-1.5">
            <RefreshCw className="size-3.5" />
            <span>Yenile</span>
          </Button>
        </div>
      </div>

      <div className="grid min-h-[calc(100dvh-10rem)] overflow-hidden rounded-xl border border-border bg-card lg:grid-cols-[340px_1fr]">
        <TalepListPanel
          items={ctrl.items}
          loading={ctrl.loading}
          error={ctrl.error}
          isSystemAdmin={ctrl.isSystemAdmin}
          search={ctrl.search}
          onSearchChange={ctrl.setSearch}
          activeTab={ctrl.activeTab}
          onTabChange={ctrl.setActiveTab}
          selectedId={ctrl.selectedId}
          onSelect={ctrl.setSelectedId}
          onRetry={ctrl.fetchList}
        />

        <TalepThreadPanel
          talep={ctrl.selectedTalep}
          actor={ctrl.actor}
          isSystemAdmin={ctrl.isSystemAdmin}
          replyText={ctrl.replyText}
          onReplyTextChange={ctrl.setReplyText}
          onSendReply={ctrl.handleSendReply}
          sendingReply={ctrl.sendingReply}
          updatingDurum={ctrl.updatingDurum}
          onUpdateDurum={ctrl.handleUpdateDurum}
          copiedText={ctrl.copiedText}
          onCopy={ctrl.handleCopy}
        />
      </div>
    </div>
  );
}
