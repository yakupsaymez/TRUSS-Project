import React from 'react';
import { ArrowLeft, Loader2, MessageSquare, Plus, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useSupportChat } from '@/components/v2/support/useSupportChat';
import { cn } from '@/lib/utils';

const VISITOR_CHIPS = [
  { id: 'DEMO', label: 'Kurumsal Demo' },
  { id: 'ILETISIM', label: 'Bilgi & Teklif' },
  { id: 'DESTEK', label: 'Teknik Soru' },
];

const APP_KATEGORILER = [
  { id: 'DESTEK', label: 'Destek' },
  { id: 'HATA', label: 'Hata' },
  { id: 'ONERI', label: 'Öneri' },
];

export default function SupportChatPopover({ mode = 'visitor', pathname = '/', open, onOpenChange }) {
  const chat = useSupportChat({ mode, open, pathname });
  const hideTrigger = pathname === '/app/talepler';

  if (!open) {
    if (hideTrigger) return null;
    return (
      <Button type="button" size="icon-lg" onClick={() => onOpenChange(true)} aria-label="Canlı destek ve talep penceresini aç" className="fixed bottom-5 right-5 z-50 size-12 rounded-full bg-primary text-primary-foreground shadow-lg hover:bg-primary/90">
        <MessageSquare className="size-5" />
      </Button>
    );
  }

  return (
    <section aria-label="TRUSS Destek Sohbeti" className="fixed bottom-5 right-5 z-50 flex max-h-[520px] w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl sm:w-[388px]">
      <header className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-3">
        <div className="flex items-center gap-2">
          {!chat.isVisitor && chat.appView !== 'list' && (
            <Button type="button" variant="ghost" size="icon-xs" onClick={() => chat.setAppView('list')} aria-label="Listeye dön"><ArrowLeft className="size-4" /></Button>
          )}
          <div>
            <p className="text-sm font-semibold text-foreground">{chat.isVisitor ? 'TRUSS Kurumsal İletişim' : 'Destek & Talepler'}</p>
            <p className="text-[11px] text-muted-foreground">{chat.isVisitor ? 'Demo ve teknik sorularınız için doğrudan yazın' : 'Operasyon ekibiyle anlık takip'}</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {!chat.isVisitor && chat.appView === 'list' && (
            <Button type="button" variant="ghost" size="icon-xs" onClick={() => chat.setAppView('new')} aria-label="Yeni talep"><Plus className="size-4" /></Button>
          )}
          <Button type="button" variant="ghost" size="icon-xs" onClick={() => onOpenChange(false)} aria-label="Pencereyi kapat"><X className="size-4" /></Button>
        </div>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
        {chat.formError && (
          <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive">
            {chat.formError}
          </div>
        )}

        {chat.isVisitor && chat.visitorReply && (
          <div className="space-y-3">
            <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-xs bg-primary px-3.5 py-2.5 text-primary-foreground">
              {chat.visitorReply.sentText}
            </div>
            <div className="mr-auto max-w-[90%] space-y-1.5 rounded-2xl rounded-bl-xs border border-border bg-muted/50 px-3.5 py-2.5 text-foreground">
              <p className="font-semibold">Talebiniz alındı</p>
              <p className="text-muted-foreground">
                Referans kodunuz:{' '}
                <span className="font-mono font-semibold text-primary tabular-nums">{chat.visitorReply.referansKodu}</span>
              </p>
              <p className="text-[11px] text-muted-foreground">Ekibimiz en kısa sürede ilettiğiniz kanaldan dönüş yapacaktır.</p>
            </div>
            <Button type="button" variant="outline" size="sm" className="w-full" onClick={chat.resetVisitor}>
              Yeni Mesaj Gönder
            </Button>
          </div>
        )}

        {chat.isVisitor && !chat.visitorReply && (
          <form onSubmit={chat.submitVisitor} className="space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {VISITOR_CHIPS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => chat.setVKategori(c.id)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                    chat.vKategori === c.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:text-foreground'
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <input type="text" tabIndex={-1} autoComplete="off" value={chat.website} onChange={(e) => chat.setWebsite(e.target.value)} className="hidden" aria-hidden="true" />
            <Input value={chat.ziyaretciAd} onChange={(e) => chat.setZiyaretciAd(e.target.value)} placeholder="Adınız Soyadınız *" maxLength={100} disabled={chat.submitting} required className="h-8 text-xs" />
            <Input value={chat.ziyaretciFirma} onChange={(e) => chat.setZiyaretciFirma(e.target.value)} placeholder="Firma / Filo Adı (opsiyonel)" maxLength={120} disabled={chat.submitting} className="h-8 text-xs" />
            <Input value={chat.ziyaretciIletisim} onChange={(e) => chat.setZiyaretciIletisim(e.target.value)} placeholder="E-posta veya Telefon *" maxLength={140} disabled={chat.submitting} required className="h-8 text-xs" />
            <Textarea value={chat.vMesaj} onChange={(e) => chat.setVMesaj(e.target.value)} placeholder="İhtiyacınızı kısaca yazın (en az 10 karakter)..." rows={3} maxLength={2000} disabled={chat.submitting} required className="text-xs" />
            <Button type="submit" size="sm" disabled={chat.submitting} className="w-full gap-1.5">
              {chat.submitting ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
              <span>Talebi Gönder</span>
            </Button>
          </form>
        )}

        {!chat.isVisitor && chat.appView === 'list' && (
          <div className="space-y-2">
            {chat.loading && <div className="flex justify-center py-6"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>}
            {!chat.loading && chat.items.length === 0 && (
              <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-4 text-center text-muted-foreground">
                <p>Henüz aktif talebiniz yok.</p>
                <Button type="button" size="xs" onClick={() => chat.setAppView('new')}>Yeni Talep Oluştur</Button>
              </div>
            )}
            {!chat.loading && chat.items.slice(0, 12).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => { chat.setSelectedId(item.id); chat.setAppView('thread'); }}
                className="flex w-full flex-col gap-1 rounded-xl border border-border bg-background/60 p-3 text-left transition-colors hover:border-primary/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-foreground">{item.baslik}</span>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">#{item.id}</span>
                </div>
                <span className="truncate text-[11px] text-muted-foreground">{item.mesaj}</span>
              </button>
            ))}
          </div>
        )}

        {!chat.isVisitor && chat.appView === 'new' && (
          <form onSubmit={chat.submitAppCreate} className="space-y-2.5">
            <div className="flex gap-1.5">
              {APP_KATEGORILER.map((k) => (
                <button key={k.id} type="button" onClick={() => chat.setAKategori(k.id)} className={cn('rounded-full border px-2.5 py-1 text-[11px] font-medium', chat.aKategori === k.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground')}>
                  {k.label}
                </button>
              ))}
            </div>
            <Input value={chat.baslik} onChange={(e) => chat.setBaslik(e.target.value)} placeholder="Konu başlığı *" maxLength={140} disabled={chat.submitting} required className="h-8 text-xs" />
            <Textarea value={chat.aMesaj} onChange={(e) => chat.setAMesaj(e.target.value)} placeholder="Detaylı açıklamanızı yazın..." rows={4} maxLength={2000} disabled={chat.submitting} required className="text-xs" />
            <Button type="submit" size="sm" disabled={chat.submitting} className="w-full gap-1.5">
              {chat.submitting ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
              <span>Gönder</span>
            </Button>
          </form>
        )}

        {!chat.isVisitor && chat.appView === 'thread' && chat.selectedItem && (
          <div className="space-y-2.5">
            <p className="font-semibold text-foreground">{chat.selectedItem.baslik}</p>
            <div className="space-y-2">
              {(Array.isArray(chat.selectedItem.mesajlar) ? chat.selectedItem.mesajlar : []).map((m) => (
                <div key={m.id || m.tarih} className={cn('max-w-[85%] rounded-2xl px-3 py-2', m.gonderen_tip === 'USER' ? 'ml-auto rounded-br-xs bg-primary text-primary-foreground' : 'mr-auto rounded-bl-xs border border-border bg-muted/50 text-foreground')}>
                  <p className="mb-0.5 text-[10px] opacity-75">{m.gonderen_ad}</p>
                  <p className="leading-relaxed">{m.metin}</p>
                </div>
              ))}
            </div>
            <form onSubmit={chat.submitAppReply} className="flex gap-1.5 pt-1">
              <Input value={chat.replyText} onChange={(e) => chat.setReplyText(e.target.value)} placeholder="Yanıt yazın..." maxLength={2000} disabled={chat.submitting} className="h-8 text-xs" />
              <Button type="submit" size="icon-sm" disabled={chat.submitting || !chat.replyText.trim()} aria-label="Mesaj gönder">
                <Send className="size-3.5" />
              </Button>
            </form>
          </div>
        )}
      </div>
    </section>
  );
}
