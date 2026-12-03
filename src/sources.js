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
export async function webSearch(query, env, num = 10) {
  if (!env.SERPER_API_KEY) return null;
  const res = await fetch('https://google.serper.dev/search', {
    method: 'POST',
    headers: { 'X-API-KEY': env.SERPER_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ q: query, gl: 'sa', hl: 'ar', num }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) return null;
  const j = await res.json();
  return (j.organic || []).map((r) => ({ title: r.title, link: r.link, snippet: r.snippet, position: r.position }));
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
