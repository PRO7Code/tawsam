// Official / public data sources. Each returns a finding-ready object or null.
// Paid sources run only when their key is configured by the owner.

export async function pageSpeed(url, env, strategy = 'mobile') {
  const key = env.PAGESPEED_API_KEY;
  const qs = new URLSearchParams({ url, strategy, category: 'performance' });
  if (key) qs.set('key', key);
  const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${qs}`, {
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) return { ok: false, status: res.status };
  const j = await res.json();
  const lh = j.lighthouseResult || {};
  const audits = lh.audits || {};
  const field = (j.loadingExperience && j.loadingExperience.metrics) || null;
  const num = (id) => (audits[id] && typeof audits[id].numericValue === 'number' ? audits[id].numericValue : null);
  return {
    ok: true,
    score: lh.categories && lh.categories.performance ? Math.round(lh.categories.performance.score * 100) : null,
    lab: { lcpMs: num('largest-contentful-paint'), cls: num('cumulative-layout-shift'), tbtMs: num('total-blocking-time') },
    field: field ? {
      lcpMs: field.LARGEST_CONTENTFUL_PAINT_MS ? field.LARGEST_CONTENTFUL_PAINT_MS.percentile : null,
      inpMs: field.INTERACTION_TO_NEXT_PAINT ? field.INTERACTION_TO_NEXT_PAINT.percentile : null,
      cls: field.CUMULATIVE_LAYOUT_SHIFT_SCORE ? field.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100 : null,
      category: j.loadingExperience.overall_category || null,
    } : null,
  };
}

export async function appStoreLookup(id) {
  const res = await fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(id)}&country=sa`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const j = await res.json();
  const a = j.results && j.results[0];
  if (!a) return null;
  return {
    name: a.trackName,
    seller: a.sellerName,
    rating: typeof a.averageUserRating === 'number' ? Math.round(a.averageUserRating * 10) / 10 : null,
    ratingCount: a.userRatingCount ?? null,
    version: a.version,
    lastRelease: a.currentVersionReleaseDate || null,
    genre: a.primaryGenreName,
    url: a.trackViewUrl,
  };
}

// Google results via Serper (paid, low cost). Disabled unless SERPER_API_KEY is set.
async function serper(path, body, env) {
  if (!env.SERPER_API_KEY) return null;
  const res = await fetch(`https://google.serper.dev/${path}`, {
    method: 'POST',
    headers: { 'X-API-KEY': env.SERPER_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ gl: 'sa', hl: 'ar', ...body }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) return null;
  return res.json();
}

export async function webSearchRaw(query, env, num = 10, extra = {}) {
  const j = await serper('search', { q: query, num, ...extra }, env);
  if (!j) return null;
  return {
    organic: (j.organic || []).map((r) => ({ title: r.title, link: r.link, snippet: r.snippet, position: r.position, date: r.date || null })),
    related: [...(j.relatedSearches || []).map((r) => r.query), ...(j.peopleAlsoAsk || []).map((r) => r.question)].filter(Boolean),
  };
}

export async function webSearch(query, env, num = 10) {
  const r = await webSearchRaw(query, env, num);
  return r ? r.organic : null;
}

const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '٫': '.', '٬': ',' };

export function parsePrice(text) {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  if (!text) return null;
  const t = String(text).replace(/[٠-٩٫٬]/g, (c) => AR_DIGITS[c]);
  const m = t.match(/\d[\d,]*(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Google Shopping results (all public sellers Google lists, e.g. Amazon, Noon, stores).
export async function shoppingSearch(query, env) {
  const j = await serper('shopping', { q: query, num: 20 }, env);
  if (!j) return null;
  return (j.shopping || []).map((r) => ({ title: r.title, source: r.source, price: parsePrice(r.price), priceText: r.price, link: r.link }))
    .filter((r) => r.price != null);
}

export function hostOf(link) {
  try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return null; }
}

// Positions of the client and competitors for each chosen keyword (top 10 only).
export function keywordMatrix(byKeyword, ownHost, compHosts) {
  const rows = byKeyword.map(({ keyword, organic }) => {
    const pos = {};
    for (const r of organic || []) {
      const h = hostOf(r.link);
      if (!h) continue;
      if (h === ownHost && pos.own == null) pos.own = r.position;
      for (const c of compHosts) if (h === c && pos[c] == null) pos[c] = r.position;
    }
    const comps = Object.fromEntries(compHosts.filter((c) => pos[c] != null).map((c) => [c, pos[c]]));
    return { keyword, own: pos.own ?? null, competitors: comps };
  });
  const has = (r) => Object.keys(r.competitors).length > 0;
  return {
    rows,
    shared: rows.filter((r) => r.own != null && has(r)).map((r) => r.keyword),
    gaps: rows.filter((r) => r.own == null && has(r)).map((r) => r.keyword),
    ownOnly: rows.filter((r) => r.own != null && !has(r)).map((r) => r.keyword),
  };
}

export function priceStats(prices) {
  const a = [...prices].sort((x, y) => x - y);
  if (!a.length) return null;
  const mid = Math.floor(a.length / 2);
  const median = a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
  return { n: a.length, min: a[0], median: Math.round(median * 100) / 100, max: a[a.length - 1] };
}

const NOT_COMPETITORS = /(^|\.)(google|youtube|facebook|instagram|x|twitter|tiktok|snapchat|linkedin|wikipedia|haraj|amazon|noon|maroof|apple|play\.google)\./i;

export function competitorsFromResults(results, ownHost) {
  if (!results) return [];
  const seen = new Set([ownHost.replace(/^www\./, '')]);
  const out = [];
  for (const r of results) {
    let h;
    try { h = new URL(r.link).hostname.replace(/^www\./, ''); } catch { continue; }
    if (seen.has(h) || NOT_COMPETITORS.test(`.${h}`)) continue;
    seen.add(h);
    out.push({ host: h, title: r.title, position: r.position });
    if (out.length >= 5) break;
  }
  return out;
}

export async function autocomplete(query, env) {
  const j = await serper('autocomplete', { q: query }, env);
  return j ? (j.suggestions || []).map((r) => r.value).filter(Boolean) : null;
}
