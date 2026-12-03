import { assertPublicUrl, ScanInputError } from './guard.js';

export const USER_AGENT = 'TawsamScan/0.1 (+https://tawsam.com/trust)';
const MAX_REDIRECTS = 3;
const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 12_000;

// Fetch a public URL safely: manual redirects (each hop re-validated), timeout, byte cap.
export async function safeFetch(rawUrl, { accept = 'text/html,application/xhtml+xml', maxBytes = MAX_BYTES } = {}) {
  let url = assertPublicUrl(String(rawUrl));
  const started = Date.now();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(url.toString(), {
      redirect: 'manual',
      headers: { 'user-agent': USER_AGENT, accept, 'accept-language': 'ar,en;q=0.8' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = assertPublicUrl(new URL(res.headers.get('location'), url).toString());
      continue;
    }
    const body = await readCapped(res, maxBytes);
    return {
      url: url.toString(),
      status: res.status,
      contentType: res.headers.get('content-type') || '',
      body,
      ms: Date.now() - started,
      hops: hop,
    };
  }
  throw new ScanInputError('too_many_redirects', 'الموقع يعيد التوجيه أكثر من المسموح.');
}

async function readCapped(res, maxBytes) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      chunks.push(value.slice(0, value.byteLength - (total - maxBytes)));
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return new TextDecoder('utf-8', { fatal: false }).decode(buf);
}

// Robots.txt check for the scanner's own user agent (and *). Returns true if path is allowed.
export function robotsAllows(robotsTxt, path, agent = 'tawsamscan') {
  if (!robotsTxt) return true;
  const groups = [];
  let current = null;
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, '').trim();
    if (!line) continue;
    const [k, ...rest] = line.split(':');
    const key = k.trim().toLowerCase();
    const val = rest.join(':').trim();
    if (key === 'user-agent') {
      if (!current || current.rules.length) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(val.toLowerCase());
    } else if ((key === 'disallow' || key === 'allow') && current) {
      current.rules.push({ allow: key === 'allow', path: val });
    }
  }
  const pick = groups.find((g) => g.agents.some((a) => a !== '*' && agent.includes(a)))
    || groups.find((g) => g.agents.includes('*'));
  if (!pick) return true;
  let best = null;
  for (const r of pick.rules) {
    if (!r.path) continue;
    if (path.startsWith(r.path) && (!best || r.path.length > best.path.length)) best = r;
  }
  return best ? best.allow : true;
}
