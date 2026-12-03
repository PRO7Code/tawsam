// Input normalisation and SSRF guard for the public scan.
// Every URL the scanner fetches (including each redirect hop) must pass assertPublicUrl().

const BLOCKED_HOST_SUFFIXES = [
  'localhost', '.localhost', '.local', '.internal', '.intranet', '.lan', '.home', '.corp',
  '.arpa', '.test', '.invalid', '.example',
];

const ALLOWED_PORTS = new Set(['', '80', '443']);

export class ScanInputError extends Error {
  constructor(code, messageAr) {
    super(messageAr);
    this.code = code;
  }
}

function isIpLiteral(host) {
  if (host.startsWith('[') || host.includes(':')) return true; // IPv6
  if (/^\d+$/.test(host)) return true; // decimal-encoded IPv4 (e.g. 2130706433)
  if (/^0x[0-9a-f]+$/i.test(host)) return true; // hex-encoded
  if (/^[\d.]+$/.test(host)) return true; // dotted IPv4, incl. octal/short forms
  if (/^(\d+|0x[0-9a-f]+)(\.(\d+|0x[0-9a-f]+)){1,3}$/i.test(host)) return true;
  return false;
}

export function assertPublicUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new ScanInputError('bad_url', 'الرابط غير صالح.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ScanInputError('bad_scheme', 'نقبل روابط http وhttps فقط.');
  }
  if (url.username || url.password) {
    throw new ScanInputError('credentials', 'الروابط التي تحتوي بيانات دخول غير مقبولة.');
  }
  if (!ALLOWED_PORTS.has(url.port)) {
    throw new ScanInputError('bad_port', 'نفحص المنافذ القياسية فقط.');
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || isIpLiteral(host)) {
    throw new ScanInputError('ip_literal', 'أدخل اسم نطاق لا عنوان IP.');
  }
  if (!host.includes('.')) {
    throw new ScanInputError('no_tld', 'أدخل نطاقًا كاملًا مثل example.sa.');
  }
  if (BLOCKED_HOST_SUFFIXES.some((s) => host === s.replace(/^\./, '') || host.endsWith(s))) {
    throw new ScanInputError('private_host', 'هذا النطاق غير قابل للفحص.');
  }
  url.hash = '';
  return url;
}

// Turns what the visitor typed into either { kind: 'url', url } or { kind: 'name', name }.
export function classifyInput(input) {
  const text = String(input || '').trim();
  if (!text) throw new ScanInputError('empty', 'أدخل رابط نشاطك أو اسمه.');
  if (text.length > 300) throw new ScanInputError('too_long', 'المدخل أطول من المسموح.');
  const looksLikeUrl = /^https?:\/\//i.test(text) || /^[^\s]+\.[a-z؀-ۿ]{2,}(\/\S*)?$/i.test(text);
  if (looksLikeUrl) {
    const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
    return { kind: 'url', url: assertPublicUrl(withScheme) };
  }
  return { kind: 'name', name: text.replace(/\s+/g, ' ') };
}

export function appStoreId(url) {
  if (!/(^|\.)apps\.apple\.com$/i.test(url.hostname)) return null;
  const m = url.pathname.match(/\/id(\d{5,})/);
  return m ? m[1] : null;
}
