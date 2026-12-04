function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderFounderCockpitHtml({ csrfToken, port = 9099 } = {}) {
  const safeToken = escapeHtml(csrfToken || '');
  const safePort = Number.isInteger(Number(port)) && Number(port) >= 0 ? Number(port) : 9099;
  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>TRUSS // FOUNDER INBOX · KOMUTA KONSOLU (127.0.0.1:${safePort})</title>
<style>
  :root {
    --bg: #0b0b0a; --plate: #111110; --plate-2: #171614; --bone: #e9e4d8;
    --mute: #9a9488; --line: rgba(233,228,216,0.14); --sig: #ff5b14; --ok: #78c679; --crit: #ef4444;
    --mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
    --sans: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--bone); font: 13px/1.5 var(--sans); }
  header { display: flex; justify-content: space-between; align-items: center; padding: 12px 20px; border-bottom: 1px solid var(--line); background: var(--plate); }
  .brand { font: 700 13px/1 var(--mono); letter-spacing: 0.12em; } .brand em { color: var(--sig); font-style: normal; }
  .lock { font: 11px/1 var(--mono); color: var(--mute); }
  .tabs { display: flex; gap: 6px; padding: 8px 20px; background: var(--plate); border-bottom: 1px solid var(--line); }
  .tab { background: transparent; color: var(--mute); border: 1px solid var(--line); padding: 6px 14px; font: 600 11px var(--mono); cursor: pointer; }
  .tab.on { border-color: var(--sig); color: var(--bone); background: rgba(255,91,20,0.12); }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1px; background: var(--line); border-bottom: 1px solid var(--line); }
  .kpi { background: var(--plate); padding: 10px 18px; } .kpi span { display: block; font: 10px var(--mono); color: var(--mute); }
  .kpi b { font: 700 20px/1.2 var(--mono); } .kpi b.sig { color: var(--sig); }
  .bar { display: flex; gap: 8px; padding: 8px 20px; border-bottom: 1px solid var(--line); background: var(--plate-2); flex-wrap: wrap; }
  select, input, textarea, button { background: var(--bg); color: var(--bone); border: 1px solid var(--line); padding: 6px 9px; font: 12px var(--sans); }
  button { cursor: pointer; font-family: var(--mono); font-size: 11px; }
  button.solid { background: var(--sig); border-color: var(--sig); color: #0b0b0a; font-weight: 700; }
  .grid { display: grid; grid-template-columns: 390px 1fr; min-height: calc(100vh - 175px); }
  .list { border-right: 1px solid var(--line); overflow-y: auto; max-height: calc(100vh - 175px); margin: 0; padding: 0; list-style: none; }
  .item { width: 100%; text-align: left; display: block; padding: 11px 14px; border: 0; border-bottom: 1px solid var(--line); background: transparent; }
  .item.on { background: var(--plate-2); border-left: 3px solid var(--sig); }
  .row1 { display: flex; gap: 6px; align-items: center; font: 10px var(--mono); flex-wrap: wrap; }
  .tag { padding: 2px 5px; border: 1px solid var(--line); } .tag.sig { border-color: var(--sig); color: var(--sig); }
  .tag.crit { border-color: var(--crit); background: rgba(239,68,68,0.16); color: #fecaca; font-weight: 700; }
  .detail, .pane { padding: 18px 22px; overflow-y: auto; } .hidden { display: none !important; }
  .box { background: var(--plate); border: 1px solid var(--line); padding: 12px; margin: 10px 0; white-space: pre-wrap; }
  .diag { font: 11px/1.5 var(--mono); color: var(--mute); background: var(--plate-2); border: 1px solid var(--line); padding: 9px 12px; margin: 8px 0; white-space: pre-wrap; }
  .shot { max-width: 100%; max-height: 300px; border: 1px solid var(--line); margin: 8px 0; display: block; }
  .tbl { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 12px; }
  .tbl th, .tbl td { border: 1px solid var(--line); padding: 7px 9px; text-align: left; } .tbl th { font: 10px var(--mono); color: var(--mute); background: var(--plate); }
  .status-msg { font: 11px var(--mono); margin-top: 6px; color: var(--ok); } .status-msg.err { color: var(--crit); }
</style>
</head>
<body data-ops-token="${safeToken}">
<header>
  <div class="brand">TRUSS <em>//</em> FOUNDER INBOX CONSOLE · KOMUTA KONSOLU</div>
  <div class="lock">LOOPBACK ONLY · 127.0.0.1:${safePort} · TENANT TICKETS ISOLATED</div>
</header>
<nav class="tabs">
  <button type="button" class="tab on" data-tab="inbox">1 · GELEN KUTUSU (VITRIN &amp; DEV_DIRECT)</button>
  <button type="button" class="tab" data-tab="tenants">2 · KİRACI &amp; PİLOT YÖNETİMİ</button>
  <button type="button" class="tab" data-tab="pulse">3 · SİSTEM NABZI</button>
</nav>
<div id="view-inbox">
  <section class="kpis">
    <div class="kpi"><span>TOPLAM AÇIK</span><b class="sig" id="k-open">0</b></div>
    <div class="kpi"><span>VİTRİN LEAD</span><b id="k-vitrin">0</b></div>
    <div class="kpi"><span>UYGULAMA İÇİ [DEV_DIRECT]</span><b id="k-dev">0</b></div>
    <div class="kpi"><span>ÇÖZÜLEN</span><b id="k-done">0</b></div>
  </section>
  <div class="bar">
    <select id="f-channel"><option value="ALL">KANAL: TÜMÜ</option><option value="VITRIN">VITRIN</option><option value="DEV_DIRECT">DEV_DIRECT</option></select>
    <select id="f-status"><option value="ALL">DURUM: TÜMÜ</option><option value="OPEN">AÇIK + İNCELENİYOR</option><option value="ACIK">ACIK</option><option value="INCELENIYOR">INCELENIYOR</option><option value="COZULDU">COZULDU</option></select>
    <select id="f-kat"><option value="ALL">KATEGORİ: TÜMÜ</option><option value="DEMO">DEMO</option><option value="ILETISIM">ILETISIM</option><option value="DESTEK">DESTEK</option><option value="HATA">HATA</option><option value="ONERI">ONERI</option></select>
    <button type="button" id="btn-refresh">YENİLE ↻</button>
  </div>
  <main class="grid"><ul class="list" id="item-list"></ul><section class="detail" id="detail-pane"></section></main>
</div>
<section id="view-tenants" class="pane hidden">
  <form id="prov-form" class="box" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;white-space:normal;">
    <input id="p-unvan" placeholder="Kurum Ünvanı *" required /><input id="p-vergi" placeholder="Vergi No (ops.)" /><select id="p-plan"><option value="PILOT">PILOT (14 Gün)</option><option value="ENTERPRISE">ENTERPRISE</option></select>
    <input id="p-ad" placeholder="Yönetici Ad Soyad *" required /><input id="p-email" type="email" placeholder="Yönetici E-posta *" required /><input id="p-pass" placeholder="Parola (boşsa güçlü üretir)" />
    <input id="p-fatura" placeholder="Fatura E-posta (ops.)" /><input id="p-adres" placeholder="Adres (ops.)" /><input id="p-lead" placeholder="Vitrin Talep ID (ops.)" />
    <label><input type="checkbox" id="p-sample" checked /> İzole 5 Örnek Araç Yükle</label>
    <label><input type="checkbox" id="p-otp" checked /> Hoş Geldin OTP Gönder</label>
    <button type="submit" class="solid">KİRACIYI OLUŞTUR</button>
  </form>
  <div id="prov-out" class="diag hidden"></div>
  <table class="tbl"><thead><tr><th>ID</th><th>Ünvan</th><th>Plan</th><th>Araç / Örnek / Üye / İE</th><th>Erişim</th><th>İşlem</th></tr></thead><tbody id="tenant-rows"></tbody></table>
</section>
<section id="view-pulse" class="pane hidden"><div id="pulse-grid" class="box">Yükleniyor…</div></section>
<script>
(() => {
  const TOKEN = document.body.dataset.opsToken || '';
  const SAFE_IMG = /^data:image\\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
  const qs = (id) => document.getElementById(id);
  const h = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => { if (k === 'className') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (v != null) n.setAttribute(k, String(v)); });
    kids.flat().forEach((c) => { if (c != null && c !== false) n.appendChild(c.nodeType ? c : document.createTextNode(String(c))); });
    return n;
  };
  const api = async (url, method = 'GET', body = null) => {
    const r = await fetch(url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-Ops-Inbox-Token': TOKEN } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
  };
  let items = [], selectedId = null;
  const switchTab = (name) => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    ['inbox', 'tenants', 'pulse'].forEach((t) => qs('view-' + t).classList.toggle('hidden', t !== name));
    if (name === 'tenants') loadTenants();
    if (name === 'pulse') loadPulse();
  };
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  async function loadList() {
    const p = new URLSearchParams({ channel: qs('f-channel').value, status: qs('f-status').value, kategori: qs('f-kat').value, limit: '100' });
    const { data: d } = await api('/api/items?' + p.toString());
    if (!d.ok) return;
    qs('k-open').textContent = d.summary?.acik_toplam ?? 0; qs('k-vitrin').textContent = d.summary?.vitrin_lead ?? 0;
    qs('k-dev').textContent = d.summary?.dev_direct ?? 0; qs('k-done').textContent = d.summary?.cozuldu ?? 0;
    items = d.items || [];
    if (!items.some((x) => x.id === selectedId)) selectedId = items[0]?.id || null;
    qs('item-list').replaceChildren(...items.map((it) => h('li', {}, h('button', { type: 'button', className: 'item ' + (it.id === selectedId ? 'on' : ''), onclick: () => { selectedId = it.id; loadList(); } },
      h('div', { className: 'row1' }, h('b', {}, it.ref), h('span', { className: 'tag ' + (it.channel === 'DEV_DIRECT' ? 'sig' : '') }, it.channel),
        it.aciliyet === 'SAHA_DURUSU' ? h('span', { className: 'tag crit' }, 'SAHA DURUŞU') : null,
        h('span', { className: 'tag' }, it.kategori), h('span', { className: 'tag' }, it.durum), it.ek_gorsel_var ? h('span', { className: 'tag' }, '📷') : null),
      h('div', { style: 'margin-top:4px;font-weight:600;' }, it.baslik),
      h('div', { style: 'font-size:11px;color:var(--mute);' }, (it.sender_name || '') + ' · ' + (it.sender_org || ''))))));
    if (selectedId) loadDetail(selectedId); else qs('detail-pane').replaceChildren(h('p', {}, 'Filtrede kayıt yok.'));
  }

  async function loadDetail(id) {
    const { data: d } = await api('/api/items/' + id);
    const it = d.item; if (!it) return;
    const tp = it.tani_paketi || {};
    const shotNode = it.ekran_goruntusu_data_url && SAFE_IMG.test(it.ekran_goruntusu_data_url) ? Object.assign(document.createElement('img'), { className: 'shot', alt: 'Ekran görüntüsü', src: it.ekran_goruntusu_data_url }) : null;
    const leadBtn = it.channel === 'VITRIN' ? h('button', { type: 'button', className: 'solid', onclick: () => {
      qs('p-unvan').value = it.ziyaretci_firma || (it.ziyaretci_ad ? it.ziyaretci_ad + ' Filo' : '');
      qs('p-ad').value = it.ziyaretci_ad || ''; qs('p-email').value = it.reply_email || ''; qs('p-lead').value = String(it.id); switchTab('tenants');
    } }, 'Kiracı Hazırlama Formuna Aktar') : null;
    const durSel = h('select', {}, ...['ACIK', 'INCELENIYOR', 'COZULDU'].map((s) => Object.assign(h('option', { value: s }, s), { selected: it.durum === s })));
    const noteIn = Object.assign(h('textarea', { rows: 2, maxlength: 500, placeholder: 'Geliştirici notu (<=500)' }), { value: it.yonetici_notu || '' });
    const repIn = h('textarea', { rows: 3, maxlength: 1500, placeholder: 'Kullanıcıya doğrudan yanıt yazın (uygulama içi bildirim düşer)…' });
    const msgSt = h('div', { className: 'status-msg' });
    const diagTxt = 'Gönderen: ' + it.sender_name + ' (' + it.rol + ') | Kurum: ' + it.sender_org + ' | İletişim: ' + (it.sender_contact || '—') +
      '\\nSayfa: ' + it.sayfa_yolu + ' | X-Request-Id: ' + (it.son_istek_id || tp.son_istek_id || '—') + ' | Sürüm: ' + (tp.uygulama_surumu || '—') + ' | Kuyruk: ' + (tp.kuyruk_adedi ?? 0) + ' | Görünüm: ' + (tp.gorunum_boyutu || '—');
    qs('detail-pane').replaceChildren(
      h('div', { className: 'row1' }, h('b', {}, it.ref), h('span', { className: 'tag sig' }, it.channel), it.aciliyet === 'SAHA_DURUSU' ? h('span', { className: 'tag crit' }, 'ACİL · SAHA DURUŞU') : (it.aciliyet ? h('span', { className: 'tag' }, it.aciliyet) : null), leadBtn),
      h('h2', { style: 'margin:8px 0;' }, it.baslik), h('div', { className: 'diag' }, diagTxt), shotNode, h('div', { className: 'box' }, it.mesaj),
      ...(it.mesajlar || []).map((m) => h('div', { className: 'diag' }, '[' + (m.gonderen_tip || m.tur) + '] ' + (m.gonderen_ad || '') + ': ' + (m.metin || ''))),
      h('div', { className: 'box', style: 'display:grid;gap:8px;white-space:normal;' }, durSel, noteIn, repIn, h('div', { className: 'row1' },
        h('button', { type: 'button', className: 'solid', onclick: async () => {
          const r = repIn.value.trim() ? await api('/api/items/' + it.id + '/reply', 'POST', { metin: repIn.value, durum: durSel.value, yonetici_notu: noteIn.value }) : await api('/api/items/' + it.id, 'PATCH', { durum: durSel.value, yonetici_notu: noteIn.value });
          msgSt.className = r.ok ? 'status-msg' : 'status-msg err'; msgSt.textContent = r.ok ? 'KAYDEDİLDİ · ' + r.data.item.durum : (r.data.error || 'Hata'); if (r.ok) loadList();
        } }, 'YANITI / DURUMU KAYDET')), msgSt));
  }

  async function loadTenants() {
    const { data: d } = await api('/api/tenants');
    qs('tenant-rows').replaceChildren(...(d.tenants || []).map((t) => h('tr', {},
      h('td', {}, '#' + t.org_id), h('td', {}, t.unvan), h('td', {}, t.plan_tipi + (t.pilot_remaining_days != null ? ' (' + t.pilot_remaining_days + 'g kaldı)' : '')),
      h('td', {}, t.active_vehicles + ' / ' + t.pilot_sample_vehicles + ' örnek / ' + t.active_users + ' üye / ' + t.open_work_orders + ' İE'), h('td', {}, t.access_mode),
      h('td', { className: 'row1' },
        t.plan_tipi === 'PILOT' ? h('button', { type: 'button', onclick: async () => { await api('/api/tenants/' + t.org_id + '/state', 'POST', { action: 'upgrade_enterprise', purge_pilot_sample: true }); loadTenants(); } }, 'Tam Sürüme Yükselt') : null,
        h('button', { type: 'button', onclick: async () => { await api('/api/tenants/' + t.org_id + '/state', 'POST', { action: t.suspended ? 'resume' : 'suspend' }); loadTenants(); } }, t.suspended ? 'Aktifleştir' : 'Askıya Al')))));
  }

  qs('prov-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const r = await api('/api/tenants/provision', 'POST', { unvan: qs('p-unvan').value, vergi_no: qs('p-vergi').value, plan_tipi: qs('p-plan').value, admin_ad_soyad: qs('p-ad').value, admin_email: qs('p-email').value, admin_password: qs('p-pass').value, fatura_eposta: qs('p-fatura').value, adres: qs('p-adres').value, source_lead_id: qs('p-lead').value, seed_pilot_sample: qs('p-sample').checked, send_welcome_otp: qs('p-otp').checked });
    const box = qs('prov-out'); box.classList.remove('hidden');
    box.textContent = r.ok ? 'HAZIR -> ORG-#' + r.data.organization.org_id + ' | Admin: ' + r.data.adminUser.email + ' | Geçici Parola: ' + (r.data.generatedPassword || '(belirlenen)') + ' | Örnek Araç: ' + r.data.seededVehicles + ' | Davet/OTP: ' + r.data.inviteDispatched : 'HATA (' + r.data.code + '): ' + r.data.error;
    if (r.ok) loadTenants();
  });

  async function loadPulse() {
    const { data: d } = await api('/api/pulse'); const p = d.pulse || {};
    qs('pulse-grid').textContent = 'PG16 Aktif Bağlantı: ' + p.pg_active_connections + '\\nToplam Kiracı: ' + p.total_tenants + ' (Pilot: ' + p.pilot_tenants + ') | Aktif Varlık: ' + p.active_vehicles + '\\nAçık [DEV_DIRECT]: ' + p.open_dev_direct + ' (ACİL SAHA DURUŞU: ' + p.open_saha_durusu + ') | Bekleyen Vitrin DEMO: ' + p.pending_demo_leads + '\\nBellek: RSS ' + (p.memory?.rssMb ?? 0) + ' MB / Heap ' + (p.memory?.heapUsedMb ?? 0) + ' MB | Çalışma Süresi: ' + p.uptime_sec + ' sn\\nKipler: SELF_REGISTER=' + (p.modes?.public_self_register_mode || '') + ' | VAULT=' + (p.modes?.vault_driver || '') + ' | ENV=' + (p.modes?.node_env || '');
  }

  ['f-channel', 'f-status', 'f-kat'].forEach((id) => qs(id).addEventListener('change', loadList));
  qs('btn-refresh').addEventListener('click', loadList);
  loadList();
})();
</script>
</body>
</html>`;
}

module.exports = { escapeHtml, renderFounderCockpitHtml };
