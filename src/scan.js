import { classifyInput, appStoreId, ScanInputError } from './guard.js';
import { safeFetch, robotsAllows, USER_AGENT } from './fetcher.js';
import { extractPage, parseSitemapCount, sitemapUrlsFromRobots } from './extract.js';
import { pageSpeed, appStoreLookup, webSearch, competitorsFromResults } from './sources.js';
import { rankOpportunities, baselineFrom } from './opportunities.js';

// Labels used everywhere: confirmed = read directly from a source now;
// estimated = inferred (e.g. "potential competitors"); unavailable = could not be checked, with the reason.
const now = () => new Date().toISOString();

function detectPlatform(html) {
  if (/cdn\.salla\.(sa|network)|salla\.sa\/|window\.salla/i.test(html)) return 'سلة';
  if (/zid\.store|cdn\.zid|zidcdn/i.test(html)) return 'زد';
  if (/cdn\.shopify\.com|Shopify\.theme/i.test(html)) return 'Shopify';
  if (/wp-content\/plugins\/woocommerce/i.test(html)) return 'WooCommerce';
  if (/wp-content\//i.test(html)) return 'WordPress';
  return null;
}

export async function* runScan({ input, sectorQuery }, env) {
  const started = Date.now();
  let seq = 0;
  const findings = [];
  const add = (key, data) => {
    const f = { id: `f${++seq}`, key, observedAt: now(), ...data };
    findings.push(f);
    return { type: 'finding', finding: f };
  };

  let target;
  try {
    target = classifyInput(input);
  } catch (e) {
    yield { type: 'error', code: e.code || 'bad_input', message: e.message };
    return;
  }

  // Name only: we need a search provider to find the right business; we never guess.
  if (target.kind === 'name') {
    const results = await webSearch(target.name, env, 8).catch(() => null);
    if (!results) {
      yield { type: 'error', code: 'name_needs_search', message: 'البحث بالاسم غير مفعّل في هذه النسخة. أدخل رابط موقعك أو متجرك أو تطبيقك.' };
      return;
    }
    const candidates = [];
    const seen = new Set();
    for (const r of results) {
      try {
        const u = new URL(r.link);
        if (seen.has(u.hostname)) continue;
        seen.add(u.hostname);
        candidates.push({ title: r.title, url: `${u.protocol}//${u.hostname}/`, snippet: r.snippet });
      } catch { /* skip */ }
      if (candidates.length >= 5) break;
    }
    yield { type: 'choose', message: 'وجدنا أكثر من نتيجة. اختر نشاطك:', candidates };
    return;
  }

  const url = target.url;
  yield { type: 'start', target: url.toString(), host: url.hostname };

  // App Store link as input
  const appId = appStoreId(url);
  if (appId) {
    const app = await appStoreLookup(appId).catch(() => null);
    yield app
      ? add('app', { group: 'التطبيق', title: 'بيانات التطبيق في App Store', value: app, label: 'confirmed', source: 'Apple iTunes Lookup API', sourceUrl: app.url })
      : add('app', { group: 'التطبيق', title: 'بيانات التطبيق في App Store', value: null, label: 'unavailable', source: 'Apple iTunes Lookup API', note: 'لم يُعثر على التطبيق في المتجر السعودي.' });
    yield* finish();
    return;
  }

  // robots.txt first: we respect it before fetching anything else.
  const origin = `${url.protocol}//${url.host}`;
  let robotsTxt = null;
  try {
    const r = await safeFetch(`${origin}/robots.txt`, { accept: 'text/plain', maxBytes: 200_000 });
    if (r.status === 200 && !/text\/html/i.test(r.contentType)) robotsTxt = r.body;
  } catch { /* no robots.txt is fine */ }

  if (!robotsAllows(robotsTxt, url.pathname || '/')) {
    yield add('page', { group: 'الموقع', title: 'قراءة الصفحة', value: null, label: 'unavailable', source: `${origin}/robots.txt`, note: 'ملف robots.txt في الموقع يمنع الزواحف من هذه الصفحة، فلم نقرأها احترامًا له.' });
    yield* finish();
    return;
  }

  let page;
  try {
    page = await safeFetch(url.toString());
  } catch (e) {
    const msg = e instanceof ScanInputError ? e.message
      : e && e.name === 'TimeoutError' ? 'الموقع لم يستجب خلال 12 ثانية.'
      : 'تعذر الوصول إلى الموقع.';
    yield add('page', { group: 'الموقع', title: 'قراءة الصفحة', value: null, label: 'unavailable', source: url.toString(), note: msg });
    yield* finish();
    return;
  }

  if (page.status >= 400 || !/html/i.test(page.contentType)) {
    const note = page.status === 403 || page.status === 429 || page.status === 503
      ? `الموقع رفض القراءة الآلية (رمز ${page.status})، وقد يكون محميًا. لا نتجاوز هذه الحماية.`
      : `الموقع أعاد الرمز ${page.status} أو محتوى غير HTML.`;
    yield add('page', { group: 'الموقع', title: 'قراءة الصفحة', value: { status: page.status }, label: 'unavailable', source: page.url, note });
    yield* finish();
    return;
  }

  // Start the slowest source (PageSpeed, often 15-40 s) now, in parallel with the rest.
  const psiPromise = pageSpeed(page.url, env).catch(() => null);

  yield add('page', { group: 'الموقع', title: 'قراءة الصفحة', value: { status: page.status, ms: page.ms, finalUrl: page.url, redirects: page.hops }, label: 'confirmed', source: page.url });

  const x = extractPage(page.body, page.url);
  const platform = detectPlatform(page.body);

  yield add('meta', {
    group: 'البحث', title: 'العنوان والوصف',
    value: { title: x.title, description: x.description, ogImage: x.og.image, lang: x.lang, canonical: x.canonical, h1: x.h1.slice(0, 2), robotsMeta: x.robotsMeta, viewport: Boolean(x.viewport) },
    label: 'confirmed', source: page.url,
  });

  yield add('schema', {
    group: 'البحث', title: 'البيانات المنظمة (Schema)',
    value: { types: x.schemaTypes, invalidBlocks: x.invalidJsonLd },
    label: 'confirmed', source: page.url,
  });

  if (platform) yield add('platform', { group: 'الموقع', title: 'منصة الموقع', value: platform, label: 'estimated', source: page.url, note: 'استُنتجت من مؤشرات في شيفرة الصفحة.' });

  // Sitemap: from robots.txt, else /sitemap.xml
  let sm = null; let smUrl = null;
  for (const candidate of [...sitemapUrlsFromRobots(robotsTxt), `${origin}/sitemap.xml`]) {
    try {
      const r = await safeFetch(candidate, { accept: 'application/xml,text/xml', maxBytes: 1_000_000 });
      const parsed = r.status === 200 ? parseSitemapCount(r.body) : null;
      if (parsed) { sm = parsed; smUrl = r.url; break; }
    } catch { /* try next */ }
  }
  yield sm
    ? add('sitemap', { group: 'البحث', title: 'خريطة الموقع', value: sm, label: 'confirmed', source: smUrl, note: sm.sitemaps ? 'فهرس خرائط؛ عدد الصفحات الفعلي أكبر.' : undefined })
    : add('sitemap', { group: 'البحث', title: 'خريطة الموقع', value: null, label: 'unavailable', source: `${origin}/sitemap.xml`, note: 'لم نجد خريطة موقع في المكان المعتاد أو في robots.txt.' });

  yield add('social', { group: 'القنوات', title: 'القنوات المعلنة في الموقع', value: x.social, label: 'confirmed', source: page.url, note: 'نؤكد وجود الرابط فقط، لا نشاط الحساب.' });

  if (x.products.length) {
    yield add('products', { group: 'المنتجات', title: 'منتجات وأسعار معلنة', value: x.products, label: 'confirmed', source: page.url, note: `أول ${x.products.length} منتجات معلنة في الصفحة الرئيسية.` });
  }

  // App linked from the site
  if (x.social.app_store) {
    const id = appStoreId(new URL(x.social.app_store));
    const app = id ? await appStoreLookup(id).catch(() => null) : null;
    if (app) yield add('app', { group: 'التطبيق', title: 'تطبيق النشاط في App Store', value: app, label: 'confirmed', source: 'Apple iTunes Lookup API', sourceUrl: app.url });
  }

  // Performance (Google PageSpeed Insights, mobile)
  yield { type: 'progress', step: 'psi', message: 'نقيس أداء الجوال عبر Google…' };
  const psi = await psiPromise;
  yield psi && psi.ok
    ? add('psi', { group: 'الأداء', title: 'أداء الجوال', value: psi, label: 'confirmed', source: 'Google PageSpeed Insights', note: psi.field ? 'يشمل بيانات مستخدمين حقيقيين من Chrome.' : 'قياس مختبري؛ لا تتوفر بيانات مستخدمين حقيقيين لهذا الموقع.' })
    : add('psi', { group: 'الأداء', title: 'أداء الجوال', value: null, label: 'unavailable', source: 'Google PageSpeed Insights', note: 'تعذر القياس الآن.' });

  // Visibility & potential competitors: needs a sector phrase and an enabled search provider.
  const q = String(sectorQuery || '').trim().slice(0, 80);
  if (!q) {
    yield add('competitors', { group: 'المنافسون', title: 'المنافسون المحتملون', value: null, label: 'unavailable', source: '—', note: 'أضف عبارة قطاعك ومدينتك (مثل: محمصة قهوة بريدة) لنرى من يظهر قبلك.' });
  } else {
    const results = await webSearch(q, env, 10).catch(() => null);
    if (!results) {
      yield add('competitors', { group: 'المنافسون', title: 'المنافسون المحتملون', value: null, label: 'unavailable', source: 'بحث Google', note: 'مزود البحث غير مفعّل في هذه النسخة.' });
    } else {
      const own = url.hostname.replace(/^www\./, '');
      const hit = results.find((r) => { try { return new URL(r.link).hostname.replace(/^www\./, '') === own; } catch { return false; } });
      yield add('visibility', { group: 'الظهور', title: 'ظهورك في البحث', value: { query: q, position: hit ? hit.position : null }, label: 'confirmed', source: 'نتائج Google (السعودية) عبر Serper', note: 'لحظة الفحص فقط؛ الترتيب يتغير.' });
      yield add('competitors', { group: 'المنافسون', title: 'المنافسون المحتملون', value: competitorsFromResults(results, own), label: 'estimated', source: 'نتائج Google (السعودية) عبر Serper', note: 'نشاطات تظهر لنفس العبارة؛ ليست بالضرورة منافسين مباشرين.' });
    }
  }

  yield* finish();

  function* finish() {
    const opps = rankOpportunities(findings);
    yield { type: 'opportunities', top: opps[0] || null, all: opps };
    yield { type: 'baseline', items: baselineFrom(findings) };
    yield { type: 'done', ms: Date.now() - started, findings: findings.length, agent: USER_AGENT };
  }
}
