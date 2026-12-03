// Lightweight HTML extraction that runs the same way in Workers and in Node tests.
// It reads only what a public page declares; it never executes page scripts.

const decode = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/\s+/g, ' ').trim();

function attrs(tag) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  const inner = tag.replace(/^<\s*[a-zA-Z0-9]+/, '').replace(/\/?>$/, '');
  while ((m = re.exec(inner))) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}

const SOCIAL = [
  ['instagram', /(^|\.)instagram\.com$/],
  ['x', /(^|\.)(twitter|x)\.com$/],
  ['tiktok', /(^|\.)tiktok\.com$/],
  ['snapchat', /(^|\.)snapchat\.com$/],
  ['youtube', /(^|\.)(youtube\.com|youtu\.be)$/],
  ['linkedin', /(^|\.)linkedin\.com$/],
  ['facebook', /(^|\.)(facebook\.com|fb\.com)$/],
  ['whatsapp', /(^|\.)(wa\.me|whatsapp\.com|api\.whatsapp\.com)$/],
  ['app_store', /(^|\.)apps\.apple\.com$/],
  ['google_play', /^play\.google\.com$/],
  ['google_maps', /(^|\.)(maps\.app\.goo\.gl|goo\.gl|maps\.google\.com)$/],
];

export function extractPage(html, pageUrl) {
  const base = new URL(pageUrl);
  const headEnd = html.search(/<\/head>/i);
  const head = headEnd > 0 ? html.slice(0, headEnd) : html.slice(0, 200_000);

  const titleM = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const links = [...head.matchAll(/<link\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const meta = (key) => {
    const hit = metas.find((a) => (a.name || a.property || '').toLowerCase() === key);
    return hit ? hit.content || '' : null;
  };

  const htmlTag = html.match(/<html\b[^>]*>/i);
  const htmlAttrs = htmlTag ? attrs(htmlTag[0]) : {};

  const jsonLd = [];
  for (const m of html.matchAll(/<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { jsonLd.push(JSON.parse(m[1].trim())); } catch { /* malformed block: counted below */ jsonLd.push({ __invalid: true }); }
  }
  const schemaTypes = new Set();
  const products = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const t = node['@type'];
    (Array.isArray(t) ? t : t ? [t] : []).forEach((x) => schemaTypes.add(String(x)));
    if ((Array.isArray(t) ? t : [t]).includes('Product') && products.length < 20) {
      const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
      products.push({
        name: decode(node.name),
        price: offer && (offer.price ?? offer.lowPrice) != null ? String(offer.price ?? offer.lowPrice) : null,
        currency: offer ? offer.priceCurrency || null : null,
      });
    }
    if (node['@graph']) walk(node['@graph']);
    for (const k of Object.keys(node)) if (k !== '@graph' && typeof node[k] === 'object') walk(node[k]);
  };
  jsonLd.forEach(walk);

  const social = {};
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>/gi)) {
    let u;
    try { u = new URL(decode(m[1]), base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    for (const [key, re] of SOCIAL) {
      if (re.test(u.hostname.toLowerCase()) && !social[key]) social[key] = u.toString();
    }
  }

  const h1 = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => decode(m[1].replace(/<[^>]+>/g, ' '))).filter(Boolean);
  const canonical = links.find((l) => (l.rel || '').toLowerCase() === 'canonical');
  const hreflangs = links.filter((l) => (l.rel || '').toLowerCase() === 'alternate' && l.hreflang).map((l) => l.hreflang);

  return {
    title: titleM ? decode(titleM[1]) : null,
    description: meta('description'),
    robotsMeta: meta('robots'),
    og: { title: meta('og:title'), description: meta('og:description'), image: meta('og:image') },
    viewport: meta('viewport'),
    lang: htmlAttrs.lang || null,
    dir: htmlAttrs.dir || null,
    canonical: canonical ? canonical.href : null,
    hreflangs,
    h1,
    schemaTypes: [...schemaTypes],
    invalidJsonLd: jsonLd.filter((j) => j && j.__invalid).length,
    products,
    social,
  };
}

export function parseSitemapCount(xml) {
  if (!xml || !/<(urlset|sitemapindex)\b/i.test(xml)) return null;
  return { urls: (xml.match(/<url>/gi) || []).length, sitemaps: (xml.match(/<sitemap>/gi) || []).length };
}

export function sitemapUrlsFromRobots(robotsTxt) {
  if (!robotsTxt) return [];
  return [...robotsTxt.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => m[1]).slice(0, 3);
}
