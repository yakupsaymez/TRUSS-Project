/**
 * Tarayıcı içinde GERÇEK AWS SigV4 ön-imza zinciri (WebCrypto HMAC-SHA256).
 * Vitrin, yalnızca önizleme amaçlı bir DEMO anahtarı kullanır.
 */
const enc = new TextEncoder();

export const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export const cryptoReady = () =>
  typeof crypto !== 'undefined' && !!crypto.subtle && typeof crypto.subtle.sign === 'function';

async function hmac(keyBytes, msg) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const data = typeof msg === 'string' ? enc.encode(msg) : msg;
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
}

async function sha256Hex(msg) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(msg))));
}

export function amzDateNow(d = new Date()) {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

const encodePath = (p) => p.split('/').map((s) => encodeURIComponent(s)).join('/');

export async function presign({
  secret,
  accessKey,
  region = 'eu-central-1',
  service = 's3',
  host,
  path,
  amzDate = amzDateNow(),
  expires = 900,
}) {
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${region}/${service}/aws4_request`;
  const params = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${accessKey}/${scope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expires)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  const canonicalQuery = params
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .sort()
    .join('&');
  const canonicalPath = encodePath(path);
  const canonicalRequest = [
    'GET',
    canonicalPath,
    canonicalQuery,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonicalRequest)].join(
    '\n',
  );
  const kDate = await hmac(enc.encode('AWS4' + secret), date);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, service);
  const kSigning = await hmac(kService, 'aws4_request');
  const signature = hex(await hmac(kSigning, stringToSign));
  return {
    scope,
    amzDate,
    canonicalRequest,
    stringToSign,
    chain: [
      ['kDate', hex(kDate)],
      ['kRegion', hex(kRegion)],
      ['kService', hex(kService)],
      ['kSigning', hex(kSigning)],
    ],
    signature,
    url: `https://${host}${canonicalPath}?${canonicalQuery}&X-Amz-Signature=${signature}`,
  };
}

export const DEMO_KEY = {
  accessKey: 'AKIAVITRINDEMO000001',
  secret: 'vitrin-demo-anahtari/yalnizca-onizleme',
  host: 'truss-kasa.s3.eu-central-1.amazonaws.com',
};
