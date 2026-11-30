import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const DEFAULT_ZONE_PATH = path.join(ROOT_DIR, 'ops', 'dns', 'email-reputation-records.example.zone');

function normalizeTxtValue(raw) {
  if (Array.isArray(raw)) return raw.map((part) => normalizeTxtValue(part)).join('');
  const str = String(raw ?? '').trim();
  const quoted = [...str.matchAll(/"([^"]*)"/g)];
  return quoted.length > 0 ? quoted.map((m) => m[1]).join('').trim() : str;
}

function parseSemicolonTags(record) {
  const tags = new Map();
  for (const seg of String(record ?? '').split(';')) {
    const trimmed = seg.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    tags.set(trimmed.slice(0, eq).trim().toLowerCase(), trimmed.slice(eq + 1).trim());
  }
  return tags;
}

export function validateEmailDnsRecords({ spfTxt = '', dkimTxt = '', dmarcTxt = '' } = {}) {
  const spf = normalizeTxtValue(spfTxt);
  const dkim = normalizeTxtValue(dkimTxt);
  const dmarc = normalizeTxtValue(dmarcTxt);
  const spfErrors = [];
  const dkimErrors = [];
  const dmarcErrors = [];

  if (!/^v=spf1(?:\s|$)/i.test(spf)) spfErrors.push('spf_missing_v1');
  if (/(?:^|\s)(?:\+all|\?all|all)(?:\s|$)/i.test(spf)) spfErrors.push('spf_unsafe_all_mechanism');
  if (!/(?:^|\s)(?:-all|~all)(?:\s|$)/i.test(spf)) spfErrors.push('spf_missing_strict_all');

  const dkimTags = parseSemicolonTags(dkim);
  if (String(dkimTags.get('v') || '').toUpperCase() !== 'DKIM1') dkimErrors.push('dkim_missing_v1');
  if (String(dkimTags.get('k') || '').toLowerCase() !== 'rsa') dkimErrors.push('dkim_missing_rsa_key_type');
  const pubKey = String(dkimTags.get('p') || '').replace(/\s+/g, '');
  if (!pubKey || pubKey.length < 32 || !/^[A-Za-z0-9+/=]+$/.test(pubKey)) dkimErrors.push('dkim_missing_or_invalid_public_key');

  const dmarcTags = parseSemicolonTags(dmarc);
  if (!/^v=DMARC1\s*;/i.test(dmarc) || String(dmarcTags.get('v') || '').toUpperCase() !== 'DMARC1') dmarcErrors.push('dmarc_missing_v1');
  const policy = String(dmarcTags.get('p') || '').toLowerCase();
  if (policy !== 'quarantine' && policy !== 'reject') dmarcErrors.push('dmarc_policy_must_be_quarantine_or_reject');
  const subPolicy = dmarcTags.has('sp') ? String(dmarcTags.get('sp') || '').toLowerCase() : null;
  if (subPolicy !== null && subPolicy !== 'quarantine' && subPolicy !== 'reject') dmarcErrors.push('dmarc_subdomain_policy_weak');
  if (String(dmarcTags.get('adkim') || '').toLowerCase() !== 's') dmarcErrors.push('dmarc_adkim_strict_required');
  if (String(dmarcTags.get('aspf') || '').toLowerCase() !== 's') dmarcErrors.push('dmarc_aspf_strict_required');

  const errors = [...spfErrors, ...dkimErrors, ...dmarcErrors];
  return {
    ok: errors.length === 0,
    errors,
    checks: { spf: spfErrors.length === 0, dkim: dkimErrors.length === 0, dmarc: dmarcErrors.length === 0 },
  };
}

export function parseZoneEmailRecords(zoneContent) {
  let spfTxt = '';
  let dkimTxt = '';
  let dmarcTxt = '';
  for (const rawLine of String(zoneContent ?? '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#') || trimmed.startsWith('$')) continue;
    const match = /^(\S+)\s+(?:\d+\s+)?(?:IN\s+)?TXT\s+(.+)$/i.exec(trimmed);
    if (!match) continue;
    const host = match[1].toLowerCase().replace(/\.$/, '');
    const val = normalizeTxtValue(match[2]);
    if (host.includes('._domainkey.') && /^v=DKIM1\b/i.test(val) && !dkimTxt) dkimTxt = val;
    else if ((host === '_dmarc' || host.startsWith('_dmarc.')) && /^v=DMARC1\b/i.test(val) && !dmarcTxt) dmarcTxt = val;
    else if (!host.startsWith('bounce.') && /^v=spf1\b/i.test(val) && !spfTxt) spfTxt = val;
  }
  return { spfTxt, dkimTxt, dmarcTxt };
}

export async function verifyLiveEmailDns({ domain, selector = 'truss2026', resolver = dns.promises } = {}) {
  const cleanDomain = String(domain ?? '').trim().replace(/\.$/, '');
  const cleanSelector = String(selector ?? '').trim();
  if (!cleanDomain || !cleanSelector) throw new Error('Canli DNS dogrulamasi icin --domain ve --selector zorunludur.');
  const flatten = async (host) => {
    const rows = await resolver.resolveTxt(host).catch(() => []);
    return rows.map((chunks) => chunks.join('').trim());
  };
  const [rootTxts, dkimTxts, dmarcTxts] = await Promise.all([
    flatten(cleanDomain),
    flatten(`${cleanSelector}._domainkey.${cleanDomain}`),
    flatten(`_dmarc.${cleanDomain}`),
  ]);
  const spfTxt = rootTxts.find((t) => /^v=spf1\b/i.test(t)) || '';
  const dkimTxt = dkimTxts.find((t) => /^v=DKIM1\b/i.test(t)) || '';
  const dmarcTxt = dmarcTxts.find((t) => /^v=DMARC1\b/i.test(t)) || '';
  return { mode: 'live', domain: cleanDomain, selector: cleanSelector, ...validateEmailDnsRecords({ spfTxt, dkimTxt, dmarcTxt }) };
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const opts = { offline: true, zonePath: DEFAULT_ZONE_PATH, domain: null, selector: 'truss2026', json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--offline') opts.offline = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--zone') opts.zonePath = path.resolve(process.cwd(), argv[++i] || '');
    else if (arg.startsWith('--zone=')) opts.zonePath = path.resolve(process.cwd(), arg.slice('--zone='.length));
    else if (arg === '--domain') { opts.domain = argv[++i] || ''; opts.offline = false; }
    else if (arg.startsWith('--domain=')) { opts.domain = arg.slice('--domain='.length); opts.offline = false; }
    else if (arg === '--selector') opts.selector = argv[++i] || '';
    else if (arg.startsWith('--selector=')) opts.selector = arg.slice('--selector='.length);
    else throw new Error(`Gecersiz arguman: ${arg}`);
  }
  return opts;
}

async function runCli() {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const report = opts.offline
      ? { mode: 'offline', zonePath: path.relative(ROOT_DIR, opts.zonePath), ...validateEmailDnsRecords(parseZoneEmailRecords(fs.readFileSync(opts.zonePath, 'utf8'))) }
      : await verifyLiveEmailDns({ domain: opts.domain, selector: opts.selector });
    if (opts.json) console.log(JSON.stringify(report));
    else {
      console.log(`=== TRUSS EMAIL REPUTATION DNS VERIFIER (${report.mode.toUpperCase()}) ===`);
      console.log(`SPF: ${report.checks.spf ? 'PASS' : 'FAIL'} | DKIM: ${report.checks.dkim ? 'PASS' : 'FAIL'} | DMARC: ${report.checks.dmarc ? 'PASS' : 'FAIL'}`);
      for (const err of report.errors) console.error(`  [FAIL] ${err}`);
      console.log(`RESULT: ${report.ok ? 'PASS' : 'FAIL'}`);
    }
    process.exitCode = report.ok ? 0 : 1;
  } catch (err) {
    console.error(`DNS VERIFIER ERROR: ${err.message}`);
    process.exitCode = 2;
  }
}

if (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename) runCli();
