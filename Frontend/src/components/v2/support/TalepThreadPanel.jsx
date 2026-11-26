import React from 'react';
import { Check, Copy, Info, Loader2, Lock, Send } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

export default function TalepThreadPanel({
  talep,
  actor,
  isSystemAdmin,
  replyText,
  onReplyTextChange,
  onSendReply,
  sendingReply,
  updatingDurum,
  onUpdateDurum,
  copiedText,
  onCopy,
}) {
  if (!talep) {
    return (
      <div className="flex min-h-[320px] items-center justify-center p-6 text-xs text-muted-foreground">
        Görüntülemek için soldan bir talep seçin.
      </div>
    );
  }

  const isVisitor = talep.rol === 'VISITOR';
  const canReply = isSystemAdmin || Number(talep.user_id) === Number(actor?.user_id);
  const messages = Array.isArray(talep.mesajlar) ? talep.mesajlar : [];

  return (
    <div className="flex min-h-0 flex-col">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-foreground">{talep.baslik}</h2>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              #{talep.id}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {isVisitor ? (
              <>
                <span className="font-medium text-foreground">{talep.ziyaretci_ad}</span>
                {talep.ziyaretci_firma && <span>· {talep.ziyaretci_firma}</span>}
                {talep.ziyaretci_iletisim && (
                  <button
                    type="button"
                    onClick={() => onCopy(talep.ziyaretci_iletisim)}
                    className="inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-2 py-0.5 font-mono text-[11px] text-foreground hover:border-primary/40"
                    title="İletişim bilgisini kopyala"
                  >
                    <span>{talep.ziyaretci_iletisim}</span>
                    {copiedText ? (
                      <Check className="size-3 text-status-success" />
                    ) : (
                      <Copy className="size-3 text-muted-foreground" />
                    )}
                  </button>
                )}
              </>
            ) : (
              <>
                <span className="font-medium text-foreground">
                  {talep.ad_soyad || talep.email || 'Kullanıcı'}
                </span>
                {talep.org_ad && <span>· {talep.org_ad}</span>}
                <Badge variant="outline" className="text-[10px]">
                  {talep.rol}
                </Badge>
              </>
            )}
          </div>

          {(talep.sayfa_yolu || talep.son_istek_id) && (
            <div className="flex flex-wrap gap-2 font-mono text-[10px] text-muted-foreground tabular-nums">
              {talep.sayfa_yolu && <span>Sayfa: {talep.sayfa_yolu}</span>}
              {talep.son_istek_id && <span>Req: {talep.son_istek_id}</span>}
            </div>
          )}
        </div>

        <div className="shrink-0">
          {isSystemAdmin ? (
            <Select value={talep.durum} onValueChange={onUpdateDurum} disabled={updatingDurum}>
              <SelectTrigger className="h-8 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ACIK">Açık</SelectItem>
                <SelectItem value="INCELENIYOR">İnceleniyor</SelectItem>
                <SelectItem value="COZULDU">Çözüldü</SelectItem>
              </SelectContent>
            </Select>
          ) : (
            <Badge variant={talep.durum === 'COZULDU' ? 'secondary' : 'outline'}>
              {talep.durum}
            </Badge>
          )}
        </div>
      </header>

      {isVisitor && (
        <div className="flex items-start gap-2 border-b border-border bg-primary/5 px-4 py-2.5 text-xs text-foreground">
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <span>
            Vitrin Talebi — Yanıtlar iç takip kaydıdır; müşteriye dönüş için üstteki kopyalanabilir
            iletişim bilgisini kullanın.
          </span>
        </div>
      )}

      <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
        {messages.map((m) => {
          const isAdminMsg = m.gonderen_tip === 'ADMIN';
          return (
            <div
              key={m.id || `${m.tarih}-${m.gonderen_ad}`}
              className={cn(
                'max-w-[82%] space-y-1 rounded-2xl px-3.5 py-2.5',
                isAdminMsg
                  ? 'ml-auto rounded-br-xs bg-primary text-primary-foreground'
                  : 'mr-auto rounded-bl-xs border border-border bg-muted/50 text-foreground'
              )}
            >
              <div className="flex items-center justify-between gap-3 text-[10px] opacity-75">
                <span className="font-semibold">{m.gonderen_ad}</span>
                {m.tarih && <span className="font-mono tabular-nums">{String(m.tarih).slice(0, 16).replace('T', ' ')}</span>}
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">{m.metin}</p>
            </div>
          );
        })}
      </div>

      {canReply ? (
        <form onSubmit={onSendReply} className="flex items-center gap-2 border-t border-border p-3.5">
          <Input
            value={replyText}
            onChange={(e) => onReplyTextChange(e.target.value)}
            placeholder="Yanıtınızı yazın..."
            maxLength={2000}
            disabled={sendingReply}
            className="h-9 flex-1 text-xs"
          />
          <Button type="submit" size="sm" disabled={sendingReply || !replyText.trim()} className="gap-1.5">
            {sendingReply ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
            <span>Gönder</span>
          </Button>
        </form>
      ) : (
        <div className="flex items-center gap-2 border-t border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
          <span>Bu talep başka bir kullanıcıya aittir; yalnızca salt-okunur görüntülenebilir.</span>
        </div>
      )}
    </div>
  );
}
