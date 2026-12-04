import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const require = createRequire(import.meta.url);
process.env.DOTENV_CONFIG_QUIET = 'true';

const LOOPBACK_HOST = '127.0.0.1';
const CSP_HEADER = "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const USAGE_TEXT = `TRUSS Founder Inbox Loopback Console & CLI (FND-P1)
Usage:
  npm run ops:inbox -- list [--channel VITRIN|DEV_DIRECT|ALL] [--status ACIK|INCELENIYOR|COZULDU|OPEN|ALL] [--kategori DEMO|ILETISIM|DESTEK|HATA|ONERI|ALL] [--limit 50] [--offset 0]
  npm run ops:inbox -- show --id <n>
  npm run ops:inbox -- update --id <n> --status <ACIK|INCELENIYOR|COZULDU> [--note "..."]
  npm run ops:inbox -- serve [--port 9099]
`;

const VALUE_FLAGS = new Map([
  ['--channel', 'channel'], ['--status', 'status'], ['--kategori', 'kategori'],
  ['--limit', 'limit'], ['--offset', 'offset'], ['--id', 'id'], ['--note', 'note'], ['--port', 'port'], ['--host', 'host'],
]);

export function parseFounderInboxArgs(argv = process.argv.slice(2)) {
  const args = Array.isArray(argv) ? argv : [];
  const opts = { help: false, command: null };
  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i] ?? '').trim();
    if (!arg) continue;
    if (arg === '--help' || arg === '-h' || arg === 'help') { opts.help = true; continue; }
    if (!arg.startsWith('-') && !opts.command) {
      if (!['list', 'show', 'update', 'serve'].includes(arg)) throw Object.assign(new Error(`Gecersiz alt komut: ${arg}`), { code: 'INVALID_COMMAND' });
      opts.command = arg;
      continue;
    }
    const eq = arg.indexOf('='), flag = eq > 0 ? arg.slice(0, eq) : arg, prop = VALUE_FLAGS.get(flag);
    if (!prop) throw Object.assign(new Error(`Gecersiz bayrak: ${arg}`), { code: 'INVALID_FLAG' });
    const val = eq > 0 ? arg.slice(eq + 1) : args[++i];
    if (val === undefined) throw Object.assign(new Error(`${flag} icin deger zorunludur.`), { code: 'MISSING_VALUE' });
    opts[prop] = String(val);
  }
  if (opts.host && opts.host !== LOOPBACK_HOST) {
    throw Object.assign(new Error('ops:inbox yalnizca 127.0.0.1 loopback adresinde calisabilir.'), { code: 'NON_LOOPBACK_FORBIDDEN' });
  }
  if (!opts.help && !opts.command) opts.command = 'serve';
  return opts;
}

function sendOut(res, status, payload, contentType = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': contentType, 'Content-Security-Policy': CSP_HEADER,
    'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
  });
  res.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 16_384) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) { reject(Object.assign(new Error('Istek govdesi cok buyuk.'), { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) { resolve({}); return; }
      try { resolve(JSON.parse(raw)); } catch { reject(Object.assign(new Error('Gecersiz JSON govdesi.'), { statusCode: 400, code: 'INVALID_JSON' })); }
    });
    req.on('error', reject);
  });
}

function verifyCsrfToken(candidate, expected) {
  if (typeof candidate !== 'string' || !candidate) return false;
  const a = Buffer.from(candidate, 'utf8'), b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function startFounderInboxServer({ port = 9099, pool = null } = {}) {
  const dbPool = pool || require('../Backend/db.js');
  const svc = require('../Backend/services/founderInboxService.js');
  const cockpitSvc = require('../Backend/services/founderCockpitService.js');
  const { stripItemScreenshots, enrichItemDetail } = require('../Backend/services/devDirectV2Service.js');
  const { renderFounderCockpitHtml } = require('../Backend/utils/founderCockpitHtml.js');
  const opsInboxToken = crypto.randomBytes(24).toString('hex');
  const requestedPort = Number.isInteger(Number(port)) && Number(port) >= 0 ? Number(port) : 9099;

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${LOOPBACK_HOST}`);
      const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';
      const method = String(req.method || 'GET').toUpperCase();

      if ((method === 'POST' || method === 'PATCH') && pathname.startsWith('/api/')) {
        const hdr = req.headers['x-ops-inbox-token'];
        if (!verifyCsrfToken(Array.isArray(hdr) ? hdr[0] : hdr, opsInboxToken)) {
          return sendOut(res, 403, { ok: false, code: 'OPS_INBOX_CSRF_FORBIDDEN', error: 'Geçersiz veya eksik X-Ops-Inbox-Token başlığı.' });
        }
      }
      if (method === 'GET' && pathname === '/') {
        return sendOut(res, 200, renderFounderCockpitHtml({ csrfToken: opsInboxToken, port: server.address()?.port || requestedPort }), 'text/html; charset=utf-8');
      }
      if (method === 'GET' && pathname === '/api/summary') {
        return sendOut(res, 200, { ok: true, summary: await svc.getFounderInboxSummary(dbPool) });
      }
      if (method === 'GET' && pathname === '/api/items') {
        const [summary, list] = await Promise.all([
          svc.getFounderInboxSummary(dbPool),
          svc.listFounderInboxItems(dbPool, {
            channel: urlObj.searchParams.get('channel') || 'ALL',
            status: urlObj.searchParams.get('status') || 'ALL',
            kategori: urlObj.searchParams.get('kategori') || 'ALL',
            limit: urlObj.searchParams.get('limit') ? Number(urlObj.searchParams.get('limit')) : 50,
            offset: urlObj.searchParams.get('offset') ? Number(urlObj.searchParams.get('offset')) : 0,
          }),
        ]);
        return sendOut(res, 200, { ok: true, summary, ...list, items: list.items.map(stripItemScreenshots) });
      }
      const itemMatch = /^\/api\/items\/(\d+)$/.exec(pathname);
      if (itemMatch && method === 'GET') {
        return sendOut(res, 200, { ok: true, item: enrichItemDetail(await svc.getFounderInboxItem(dbPool, Number(itemMatch[1]))) });
      }
      const body = method === 'POST' || method === 'PATCH' ? await readJsonBody(req, 65_536) : null;
      if (itemMatch && method === 'PATCH') {
        const item = await svc.updateFounderInboxItem(dbPool, Number(itemMatch[1]), { durum: body.durum, yonetici_notu: body.yonetici_notu });
        return sendOut(res, 200, { ok: true, item: enrichItemDetail(item) });
      }
      const cockpitOut = await cockpitSvc.dispatchCockpitHttpAction(dbPool, { method, pathname, body });
      if (cockpitOut) return sendOut(res, cockpitOut.status, cockpitOut.payload);
      return sendOut(res, 404, { ok: false, code: 'NOT_FOUND', error: 'Uç bulunamadı.' });
    } catch (err) {
      return sendOut(res, err.statusCode || 500, { ok: false, code: err.code || 'INTERNAL_ERROR', error: err.message || 'Sunucu hatası.' });
    }
  });

  const summary = await svc.getFounderInboxSummary(dbPool);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(requestedPort, LOOPBACK_HOST, resolve); });
  const bound = server.address();
  return {
    server, host: bound.address, port: bound.port, url: `http://${LOOPBACK_HOST}:${bound.port}`, token: opsInboxToken, summary,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

export async function runFounderInboxCli(opts, runtime = {}) {
  const svc = require('../Backend/services/founderInboxService.js');
  const dbPool = runtime.pool || require('../Backend/db.js');
  const ownsPool = !runtime.pool;
  if (opts.command === 'serve') {
    const srv = await startFounderInboxServer({ port: opts.port ? Number(opts.port) : 9099, pool: dbPool });
    return ownsPool ? { ...srv, close: async () => { await srv.close(); await dbPool.end().catch(() => null); } } : srv;
  }
  try {
    if (opts.command === 'list') {
      const [summary, out] = await Promise.all([
        svc.getFounderInboxSummary(dbPool),
        svc.listFounderInboxItems(dbPool, { channel: opts.channel, status: opts.status, kategori: opts.kategori, limit: opts.limit ? Number(opts.limit) : 50, offset: opts.offset ? Number(opts.offset) : 0 }),
      ]);
      return { ok: true, command: 'list', summary, ...out };
    }
    if (opts.command === 'show') return { ok: true, command: 'show', item: await svc.getFounderInboxItem(dbPool, Number(opts.id)) };
    if (opts.command === 'update') {
      const payload = { durum: opts.status, ...(opts.note !== undefined ? { yonetici_notu: opts.note } : {}) };
      return { ok: true, command: 'update', item: await svc.updateFounderInboxItem(dbPool, Number(opts.id), payload) };
    }
    throw Object.assign(new Error('Desteklenmeyen komut.'), { code: 'INVALID_COMMAND' });
  } finally {
    if (ownsPool) await dbPool.end().catch(() => null);
  }
}

async function main() {
  try {
    const opts = parseFounderInboxArgs(process.argv.slice(2));
    if (opts.help) { process.stdout.write(USAGE_TEXT); return; }
    const out = await runFounderInboxCli(opts);
    if (opts.command === 'serve') {
      const s = out.summary || {};
      console.log(`[ops:inbox] READY -> ${out.url} (loopback=${out.host}, csrf=enabled, acik_toplam=${s.acik_toplam ?? 0}, vitrin_acik=${s.vitrin_acik ?? 0}, dev_direct_acik=${s.dev_direct_acik ?? 0})`);
      const stop = async () => { await out.close(); process.exit(0); };
      process.on('SIGINT', stop); process.on('SIGTERM', stop);
      return;
    }
    console.log(JSON.stringify(out, null, 2));
  } catch (err) {
    console.error(JSON.stringify({ ok: false, code: err.code || 'CLI_ERROR', error: err.message }));
    process.exitCode = 1;
  }
}

if (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename) main();
