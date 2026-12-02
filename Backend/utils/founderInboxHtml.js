function escHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderFounderInboxHtml({ csrfToken, port = 9099 } = {}) {
  const safeToken = escHtml(csrfToken || '');
  const safePort = Number(port) || 9099;
  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>TRUSS // FOUNDER INBOX (127.0.0.1:${safePort})</title>
<style>
  :root {
    --bg: #0b0b0a; --plate: #111110; --plate-2: #171614; --bone: #e9e4d8;
    --mute: #9a9488; --line: rgba(233,228,216,0.14); --sig: #ff5b14; --ok: #78c679;
    --mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
    --sans: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--bone); font: 14px/1.5 var(--sans); }
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px; background: var(--plate); border-bottom: 1px solid var(--line); }
  .brand { font: 700 13px var(--mono); letter-spacing: 0.14em; }
  .brand em { color: var(--sig); font-style: normal; }
  .lock { font: 11px var(--mono); color: var(--sig); border: 1px solid var(--sig); padding: 4px 8px; }
  .kpis { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); border-bottom: 1px solid var(--line); background: var(--plate); }
  .kpi { padding: 12px 18px; border-right: 1px solid var(--line); }
  .kpi:last-child { border-right: 0; }
  .kpi span { display: block; font: 10px var(--mono); color: var(--mute); letter-spacing: 0.12em; }
  .kpi b { display: block; font: 700 22px var(--mono); margin-top: 4px; }
  .kpi b.sig { color: var(--sig); }
  .bar { display: flex; flex-wrap: wrap; gap: 10px; padding: 10px 20px; border-bottom: 1px solid var(--line); background: var(--plate-2); }
  select, input, textarea, button { font-family: inherit; color: var(--bone); background: var(--bg); border: 1px solid var(--line); padding: 7px 10px; font-size: 12px; }
  select, button { font-family: var(--mono); letter-spacing: 0.06em; cursor: pointer; }
  button.solid { background: var(--sig); color: #0b0b0a; border-color: var(--sig); font-weight: 700; }
  .grid { display: grid; grid-template-columns: 380px minmax(0,1fr); min-height: calc(100vh - 165px); }
  .list { list-style: none; margin: 0; padding: 0; border-right: 1px solid var(--line); overflow-y: auto; max-height: calc(100vh - 165px); }
  .item { width: 100%; text-align: left; display: block; padding: 12px 16px; border: 0; border-bottom: 1px solid var(--line); background: transparent; }
  .item:hover, .item.on { background: var(--plate-2); }
  .item.on { border-left: 3px solid var(--sig); }
  .row1 { display: flex; gap: 8px; align-items: center; font: 11px var(--mono); }
  .tag { padding: 1px 6px; border: 1px solid var(--line); font: 10px var(--mono); }
  .tag.sig { border-color: var(--sig); color: var(--sig); }
  .detail { padding: 20px 24px; max-width: 900px; }
  .kunye { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px; padding: 12px; background: var(--plate); border: 1px solid var(--line); margin: 14px 0; }
  .kunye div span { display: block; font: 10px var(--mono); color: var(--mute); }
  .msgbox { padding: 16px; background: var(--plate); border: 1px solid var(--line); white-space: pre-wrap; margin-bottom: 16px; }
  .mailto { display: inline-block; padding: 7px 12px; border: 1px solid var(--sig); color: var(--sig); text-decoration: none; font: 11px var(--mono); margin-bottom: 14px; }
  .status-msg { font: 11px var(--mono); margin-top: 8px; color: var(--ok); }
  .status-msg.err { color: var(--sig); }
</style>
</head>
<body data-ops-token="${safeToken}">
<header>
  <div class="brand">TRUSS <em>//</em> FOUNDER INBOX CONSOLE</div>
  <div class="lock">LOOPBACK ONLY · 127.0.0.1:${safePort} · TENANT TICKETS ISOLATED</div>
</header>
<section class="kpis" id="kpis">
  <div class="kpi"><span>TOPLAM AÇIK</span><b class="sig" id="k-open">0</b></div>
  <div class="kpi"><span>VİTRİN LEAD</span><b id="k-vitrin">0</b></div>
  <div class="kpi"><span>UYGULAMA İÇİ [DEV_DIRECT]</span><b id="k-dev">0</b></div>
  <div class="kpi"><span>ÇÖZÜLEN</span><b id="k-done">0</b></div>
</section>
<div class="bar">
  <select id="f-channel" aria-label="Kanal"><option value="ALL">KANAL: TÜMÜ</option><option value="VITRIN">VITRIN</option><option value="DEV_DIRECT">DEV_DIRECT</option></select>
  <select id="f-status" aria-label="Durum"><option value="ALL">DURUM: TÜMÜ</option><option value="OPEN">AÇIK + İNCELENİYOR</option><option value="ACIK">ACIK</option><option value="INCELENIYOR">INCELENIYOR</option><option value="COZULDU">COZULDU</option></select>
  <select id="f-kat" aria-label="Kategori"><option value="ALL">KATEGORİ: TÜMÜ</option><option value="DEMO">DEMO</option><option value="ILETISIM">ILETISIM</option><option value="DESTEK">DESTEK</option><option value="HATA">HATA</option><option value="ONERI">ONERI</option></select>
  <button type="button" id="btn-refresh">YENİLE ↻</button>
</div>
<main class="grid">
  <ul class="list" id="item-list"></ul>
  <section class="detail" id="detail-pane"><p style="color:var(--mute);font-family:var(--mono);">Kayıt seçin…</p></section>
</main>
<script>
(() => {
  const TOKEN = document.body.dataset.opsToken || '';
  let items = [], selectedId = null;
  const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const qs = (id) => document.getElementById(id);

  async function loadList() {
    const p = new URLSearchParams({ channel: qs('f-channel').value, status: qs('f-status').value, kategori: qs('f-kat').value, limit: '100' });
    const r = await fetch('/api/items?' + p.toString());
    const d = await r.json();
    if (!d.ok) return;
    const s = d.summary || {};
    qs('k-open').textContent = s.acik_toplam ?? 0;
    qs('k-vitrin').textContent = s.vitrin_lead ?? 0;
    qs('k-dev').textContent = s.dev_direct ?? 0;
    qs('k-done').textContent = s.cozuldu ?? 0;
    items = d.items || [];
    if (!items.some((x) => x.id === selectedId)) selectedId = items[0]?.id || null;
    renderList();
    if (selectedId) loadDetail(selectedId);
    else qs('detail-pane').innerHTML = '<p style="color:var(--mute);font-family:var(--mono);">Filtrede kayıt yok.</p>';
  }

  function renderList() {
    qs('item-list').innerHTML = items.map((it) => (
      '<li><button type="button" class="item ' + (it.id === selectedId ? 'on' : '') + '" data-id="' + it.id + '">' +
      '<div class="row1"><b>' + esc(it.ref) + '</b><span class="tag ' + (it.channel === 'DEV_DIRECT' ? 'sig' : '') + '">' + esc(it.channel) + '</span>' +
      '<span class="tag">' + esc(it.kategori) + '</span><span class="tag">' + esc(it.durum) + '</span></div>' +
      '<div style="margin-top:5px;font-weight:600;">' + esc(it.baslik) + '</div>' +
      '<div style="font-size:12px;color:var(--mute);">' + esc(it.sender_name) + ' · ' + esc(it.sender_org) + '</div></button></li>'
    )).join('');
    qs('item-list').querySelectorAll('button[data-id]').forEach((b) => {
      b.addEventListener('click', () => { selectedId = Number(b.dataset.id); renderList(); loadDetail(selectedId); });
    });
  }

  async function loadDetail(id) {
    const r = await fetch('/api/items/' + id);
    const d = await r.json();
    if (!d.ok || !d.item) return;
    const it = d.item;
    const mailHref = it.reply_email
      ? 'mailto:' + encodeURIComponent(it.reply_email) + '?subject=' + encodeURIComponent('Re: [TRUSS ' + it.ref + '] ' + it.baslik)
      : '';
    qs('detail-pane').innerHTML =
      '<div class="row1"><b>' + esc(it.ref) + '</b><span class="tag sig">' + esc(it.channel) + '</span><span class="tag">' + esc(it.kategori) + '</span></div>' +
      '<h2 style="margin:10px 0 6px;">' + esc(it.baslik) + '</h2>' +
      (mailHref ? '<a class="mailto" href="' + mailHref + '">✉ HIZLI YANITLA (' + esc(it.reply_email) + ')</a>' : '') +
      '<div class="kunye">' +
      '<div><span>GÖNDEREN</span>' + esc(it.sender_name) + ' (' + esc(it.rol) + ')</div>' +
      '<div><span>KURUM / FİRMA</span>' + esc(it.sender_org) + '</div>' +
      '<div><span>İLETİŞİM</span>' + esc(it.sender_contact || '—') + '</div>' +
      '<div><span>SAYFA & TARİH</span>' + esc(it.sayfa_yolu) + ' · ' + esc(new Date(it.olusturulma_tarihi).toLocaleString('tr-TR')) + '</div>' +
      '</div>' +
      '<div class="msgbox">' + esc(it.mesaj) + '</div>' +
      '<form id="upd-form" style="display:grid;gap:10px;background:var(--plate);padding:14px;border:1px solid var(--line);">' +
      '<label style="font:11px var(--mono);color:var(--mute);">DURUM <select id="u-durum" style="margin-left:8px;">' +
      ['ACIK', 'INCELENIYOR', 'COZULDU'].map((st) => '<option value="' + st + '"' + (it.durum === st ? ' selected' : '') + '>' + st + '</option>').join('') +
      '</select></label>' +
      '<label style="font:11px var(--mono);color:var(--mute);">GELİŞTİRİCİ NOTU (<= 500 KRK)</label>' +
      '<textarea id="u-note" rows="3" maxlength="500">' + esc(it.yonetici_notu || '') + '</textarea>' +
      '<div><button type="submit" class="solid">DURUMU & NOTU KAYDET</button><div id="u-msg" class="status-msg"></div></div></form>';

    qs('upd-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const msgEl = qs('u-msg');
      const resp = await fetch('/api/items/' + it.id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Ops-Inbox-Token': TOKEN },
        body: JSON.stringify({ durum: qs('u-durum').value, yonetici_notu: qs('u-note').value }),
      });
      const out = await resp.json();
      if (resp.ok && out.ok) {
        msgEl.className = 'status-msg';
        msgEl.textContent = 'KAYDEDİLDİ · ' + out.item.durum;
        loadList();
      } else {
        msgEl.className = 'status-msg err';
        msgEl.textContent = (out.code || 'HATA') + ': ' + (out.error || 'Güncellenemedi');
      }
    });
  }

  ['f-channel', 'f-status', 'f-kat'].forEach((id) => qs(id).addEventListener('change', loadList));
  qs('btn-refresh').addEventListener('click', loadList);
  loadList();
})();
</script>
</body>
</html>`;
}

module.exports = { renderFounderInboxHtml };
