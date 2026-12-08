import { classifyInput, appStoreId, ScanInputError } from './guard.js';
import { safeFetch, robotsAllows, USER_AGENT } from './fetcher.js';
import { extractPage, parseSitemapCount, sitemapUrlsFromRobots, sitemapLocs, guessQueries, productFromPage } from './extract.js';
import { getPrevious } from './store.js';
import { autocomplete, pageSpeed, appStoreLookup, webSearch, webSearchRaw, competitorsFromResults, shoppingSearch, keywordMatrix, priceStats, parsePrice, hostOf } from './sources.js';
import { rankOpportunities, baselineFrom } from './opportunities.js';

// Labels used everywhere: confirmed = read directly from a source now;
// estimated = inferred (e.g. "potential competitors"); unavailable = could not be checked, with the reason.
const now = () => new Date().toISOString();
export const ENGINE = '0.3';

function detectPlatform(html) {
  if (/cdn\.salla\.(sa|network)|salla\.sa\/|window\.salla/i.test(html)) return 'سلة';
  if (/zid\.store|cdn\.zid|zidcdn/i.test(html)) return 'زد';
  if (/cdn\.shopify\.com|Shopify\.theme/i.test(html)) return 'Shopify';
  if (/wp-content\/plugins\/woocommerce/i.test(html)) return 'WooCommerce';
  if (/wp-content\//i.test(html)) return 'WordPress';
  return null;
}


export function parseKeywords(raw, first) {
  const out = [];
  const seen = new Set(first ? [first] : []);
  for (const k of String(raw || '').split(/[,،\n]+/)) {
    const t = k.trim().slice(0, 60);
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
    if (out.length >= 4) break;
  }
  return out;
}

function seoSnapshot(x) {
  return {
    title: x.title || null,
    titleLen: x.title ? x.title.length : 0,
    hasDescription: Boolean(x.description),
    hasOg: Boolean(x.og.image),
    h1Count: x.h1.length,
    schemaTypes: x.schemaTypes.slice(0, 6),
    mobileViewport: Boolean(x.viewport),
    noindex: Boolean(x.robotsMeta && /noindex/i.test(x.robotsMeta)),
  };
}

// Public homepage of a competitor, read the same respectful way as the client's site.
// Promotional lines visible in a page's own text (discounts, codes, free shipping). Read as written, never inferred.
export function offersFrom(html) {
  const text = String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  const out = [];
  const seen = new Set();
  for (const raw of text.split(/\n+/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (line.length < 6 || line.length > 120) continue;
    if (!/(خصم|تخفيض|تخفيضات|عرض|عروض|كود|كوبون|شحن مجاني|توصيل مجاني|مجان[اًا]|اشتر\S* \d|\d+\s*[%٪]|sale|off\b|discount|free shipping)/i.test(line)) continue;
    if (seen.has(line)) continue;
    seen.add(line); out.push(line);
    if (out.length >= 4) break;
  }
  return out;
}

async function auditCompetitor(host) {
  const origin = `https://${host}`;
  try {
    let robots = null;
    try {
      const r = await safeFetch(`${origin}/robots.txt`, { accept: 'text/plain', maxBytes: 200_000 });
      if (r.status === 200 && !/text\/html/i.test(r.contentType)) robots = r.body;
    } catch { /* none */ }
    if (!robotsAllows(robots, '/')) return { host, status: 'robots' };
    const p = await safeFetch(`${origin}/`);
    if (p.status >= 400 || !/html/i.test(p.contentType)) return { host, status: 'blocked', code: p.status };
    return { host, status: 'ok', ...seoSnapshot(extractPage(p.body, p.url)), offers: offersFrom(p.body) };
  } catch {
    return { host, status: 'unreachable' };
  }
}

async function gatherIntel({ q, extra, ownHost, x, env }) {
  const kws = q ? [q, ...extra] : [];
  const searches = await Promise.all(kws.map((k) => webSearchRaw(k, env, 10).catch(() => null)));
  const first = searches[0] || null;
  const comps = first ? competitorsFromResults(first.organic, ownHost) : [];
  const priced = x.products.filter((p) => parsePrice(p.price) != null).slice(0, 2);
  const top = comps.slice(0, 5);
  const [audits, shop, sectorShop, suggest, promoHits, recentHits] = await Promise.all([
    Promise.all(top.map((c) => auditCompetitor(c.host))),
    Promise.all(priced.map((p) => shoppingSearch(p.name, env).catch(() => null))),
    !priced.length && q ? shoppingSearch(q, env).catch(() => null) : null,
    q ? autocomplete(q, env).catch(() => null) : null,
    // Offers Google has indexed on each competitor's site.
    Promise.all(top.map((c) => webSearchRaw(`site:${c.host} (خصم OR عرض OR عروض OR تخفيضات OR كود OR كوبون)`, env, 10).catch(() => null))),
    // Pages Google indexed on each competitor's site in the last month: new products, campaigns, branches.
    Promise.all(top.map((c) => webSearchRaw(`site:${c.host}`, env, 10, { tbs: 'qdr:m' }).catch(() => null))),
  ]);
  return { kws, searches, first, comps, audits, priced, shop, sectorShop, suggest, promoHits, recentHits, top };
}

export async function* runScan({ input, sectorQuery, keywords }, env) {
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
  let intelPromise = null;

  yield add('page', { group: 'الموقع', title: 'قراءة الصفحة', value: { status: page.status, ms: page.ms, finalUrl: page.url, redirects: page.hops }, label: 'confirmed', source: page.url });

  const x = extractPage(page.body, page.url);
  const platform = detectPlatform(page.body);
  const ownHost = url.hostname.replace(/^www\./, '');
  const hasSearch = Boolean(env.SERPER_API_KEY);
  let guess = guessQueries(x.title, ownHost);
  // Sites rendered by JavaScript send an empty page (no title). Read how Google
  // lists the site instead, so the sector can still be guessed.
  if (!guess.sector && hasSearch) {
    const g = await webSearchRaw(`site:${ownHost}`, env, 5).catch(() => null);
    const hit = g && g.organic.find((r) => hostOf(r.link) === ownHost) || (g && g.organic[0]);
    if (hit) {
      const lead = String(hit.snippet || '').split(/[.!؟\n]/)[0].trim();
      const fromGoogle = guessQueries(lead ? `${hit.title} | ${lead}` : hit.title, ownHost);
      guess = { brand: guess.brand || fromGoogle.brand, sector: fromGoogle.sector || null };
    }
  }
  const typedQ = String(sectorQuery || '').trim().slice(0, 80);
  const q = typedQ || guess.sector || '';
  const qGuessed = !typedQ && Boolean(q);
  let extra = parseKeywords(keywords, q);
  if (!extra.length && guess.brand && guess.brand !== q) extra = [guess.brand];
  const intelStart = (products) => gatherIntel({ q, extra, ownHost, x: { ...x, products }, env }).catch(() => null);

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

  // Sitemap: from robots.txt, else /sitemap.xml. For an index we open one child (product sitemap first).
  let sm = null; let smUrl = null; let smBody = null;
  for (const candidate of [...sitemapUrlsFromRobots(robotsTxt), `${origin}/sitemap.xml`]) {
    try {
      const r = await safeFetch(candidate, { accept: 'application/xml,text/xml', maxBytes: 1_000_000 });
      const parsed = r.status === 200 ? parseSitemapCount(r.body) : null;
      if (parsed) { sm = parsed; smUrl = r.url; smBody = r.body; break; }
    } catch { /* try next */ }
  }
  let pageUrls = [];
  const looksProduct = (u) => /\/(product|products|p)\/|\.html$|-p-\d|\/p\d{5,}|\/\d{4,}/i.test(u);
  if (sm && sm.sitemaps) {
    const kids = sitemapLocs(smBody, 20);
    const ordered = [...kids.filter((k) => /product|منتج/i.test(k)), ...kids.filter((k) => !/product|منتج/i.test(k))].slice(0, 3);
    for (const child of ordered) {
      try {
        const r = await safeFetch(child, { accept: 'application/xml,text/xml', maxBytes: 1_500_000 });
        if (r.status !== 200) continue;
        const locs = sitemapLocs(r.body, 300);
        if (!sm.child) sm.child = { url: r.url, urls: (parseSitemapCount(r.body) || {}).urls || 0 };
        pageUrls.push(...locs);
        if (locs.filter(looksProduct).length >= 3) break;
      } catch { /* next child */ }
    }
  } else if (sm) {
    pageUrls = sitemapLocs(smBody, 300);
  }
  const smNote = sm && sm.sitemaps
    ? `فهرس من ${sm.sitemaps} خرائط فرعية${sm.child ? `؛ فتحنا واحدة فيها ${sm.child.urls} رابطًا` : ''}. العدد الكلي أكبر.`
    : undefined;
  yield sm
    ? add('sitemap', { group: 'البحث', title: 'خريطة الموقع', value: sm, label: 'confirmed', source: smUrl, note: smNote })
    : add('sitemap', { group: 'البحث', title: 'خريطة الموقع', value: null, label: 'unavailable', source: `${origin}/sitemap.xml`, note: 'لم نجد خريطة موقع في المكان المعتاد أو في robots.txt.' });

  // Products: home page first; if none, up to 3 product pages listed in the sitemap.
  let products = x.products.filter((p) => p.price);
  let productsSource = page.url;
  if (!products.length && pageUrls.length) {
    const cands = pageUrls.filter((u) => looksProduct(u) && hostOf(u) === ownHost).slice(-3);
    const got = await Promise.all(cands.map(async (u) => {
      try {
        if (!robotsAllows(robotsTxt, new URL(u).pathname)) return null;
        const r = await safeFetch(u);
        return r.status === 200 && /html/i.test(r.contentType) ? productFromPage(r.body, r.url) : null;
      } catch { return null; }
    }));
    products = got.filter(Boolean);
    if (products.length) productsSource = 'صفحات منتجات من خريطة الموقع';
  }
  intelPromise = hasSearch ? intelStart(products) : null;

  const nSocial = Object.keys(x.social).length;
  yield add('social', { group: 'القنوات', title: 'القنوات المعلنة في الموقع', value: x.social, label: nSocial ? 'confirmed' : 'estimated', source: page.url,
    note: nSocial ? 'نؤكد وجود الرابط فقط، لا نشاط الحساب.' : 'لم نجد روابط قنوات في شيفرة الصفحة الأولى. قد تكون تُحمَّل لاحقًا بالجافاسكربت، فلا نعدّها غيابًا مؤكدًا.' });

  if (products.length) {
    yield add('products', { group: 'المنتجات', title: 'منتجات وأسعار معلنة', value: products, label: 'confirmed', source: productsSource, note: `${products.length} منتجات بأسعار معلنة.` });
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
    : add('psi', { group: 'الأداء', title: 'أداء الجوال', value: null, label: 'unavailable', source: 'Google PageSpeed Insights',
      note: psi && psi.status === 429 ? 'وصلنا حد Google المجاني المشترك. يُحل بإضافة مفتاح PageSpeed خاص بتوسام.' : `تعذر القياس الآن${psi && psi.status ? ` (رمز ${psi.status})` : ''}.` });

  const SRC = 'نتائج Google (السعودية) عبر Serper';
  let intelMoves = null;
  const intel = intelPromise ? await intelPromise : null;
  if (!hasSearch) {
    yield add('competitors', { group: 'المنافسون', title: 'المنافسون المحتملون', value: null, label: 'unavailable', source: 'بحث Google', note: 'مزود البحث غير مفعّل في هذه النسخة.' });
  } else if (!q) {
    yield add('competitors', { group: 'المنافسون', title: 'المنافسون المحتملون', value: null, label: 'unavailable', source: '—', note: 'لم نستطع استنتاج قطاعك من عنوان الموقع. أضف عبارة قطاعك ومدينتك (مثل: محمصة قهوة بريدة).' });
  } else if (!intel || !intel.first) {
    yield add('competitors', { group: 'المنافسون', title: 'المنافسون المحتملون', value: null, label: 'unavailable', source: 'بحث Google', note: 'تعذر البحث الآن.' });
  } else {
    const hit = intel.first.organic.find((r) => hostOf(r.link) === ownHost);
    const qNote = qGuessed ? ` العبارة «${q}» استنتجناها من عنوان موقعك؛ اكتب عبارة قطاعك ومدينتك لنتيجة أدق.` : '';
    yield add('visibility', { group: 'الظهور', title: 'ظهورك في البحث', value: { query: q, position: hit ? hit.position : null, guessed: qGuessed }, label: 'confirmed', source: SRC, note: `لحظة الفحص فقط؛ الترتيب يتغير.${qNote}` });
    yield add('competitors', { group: 'المنافسون', title: 'أبرز 5 منافسين', value: intel.comps, label: 'estimated', source: SRC, note: 'نشاطات تظهر لنفس العبارة؛ ليست بالضرورة منافسين مباشرين.' });

    const byKw = intel.kws.map((k, i) => ({ keyword: k, organic: intel.searches[i] ? intel.searches[i].organic : null })).filter((r) => r.organic);
    const m = keywordMatrix(byKw, ownHost, intel.comps.map((c) => c.host));
    yield add('keywords', { group: 'الكلمات', title: 'الكلمات المختارة: أنت ومنافسوك', value: m, label: 'confirmed', source: SRC, note: `ترتيب أول 10 نتائج لـ ${byKw.length} عبارات مختارة فقط، وليس كل الكلمات التي يظهر فيها الموقع.` });

    if (intel.audits.length) {
      yield add('competitor_seo', { group: 'المنافسون', title: 'أساسيات SEO: أنت ومنافسوك', value: { own: { host: ownHost, status: 'ok', ...seoSnapshot(x) }, competitors: intel.audits }, label: 'confirmed', source: 'الصفحات الرئيسية العامة لكل موقع', note: 'قراءة الصفحة الرئيسية فقط مع احترام robots.txt؛ الموقع الذي يمنع القراءة نذكره كما هو.' });
    }

    const PROMO = /(خصم|تخفيض|تخفيضات|عرض|عروض|كود|كوبون|شحن مجاني|توصيل مجاني|\d+\s*[%٪]|sale|off\b|discount)/i;
    const offerRows = intel.top.map((c, i) => {
      const audit = intel.audits[i] || {};
      const fromPage = (audit.offers || []).map((t) => ({ text: t, from: 'الصفحة الرئيسية' }));
      const fromSearch = ((intel.promoHits[i] || {}).organic || [])
        .filter((r) => PROMO.test(`${r.title} ${r.snippet || ''}`))
        .slice(0, 4).map((r) => ({ text: r.title, snippet: r.snippet, link: r.link, date: r.date, from: 'فهرس Google' }));
      return { host: c.host, offers: [...fromPage, ...fromSearch].slice(0, 6) };
    }).filter((r) => r.offers.length);
    yield add('offers', { group: 'السوق', title: 'عروض المنافسين', value: offerRows, label: 'confirmed', source: 'صفحات المنافسين العامة وفهرس Google عبر Serper',
      note: offerRows.length ? 'عروض مكتوبة في صفحاتهم أو في صفحات فهرسها Google، كما هي. قد يكون بعضها انتهى؛ التاريخ يظهر حين يعرضه Google.' : `بحثنا في مواقع ${intel.top.length} منافسين ولم نجد عروضًا أو خصومات مفهرسة.` });

    intelMoves = intel.top.map((c, i) => ({ host: c.host, pages: ((intel.recentHits[i] || {}).organic || []).slice(0, 5).map((r) => ({ title: r.title, link: r.link, date: r.date })) })).filter((r) => r.pages.length);
    const related = [...new Set([...intel.searches.flatMap((r) => (r ? r.related : [])), ...(intel.suggest || [])])].filter((t) => t !== q).slice(0, 10);
    yield related.length
      ? add('market', { group: 'السوق', title: 'ما يبحث عنه الناس حول قطاعك', value: related, label: 'estimated', source: SRC, note: 'من اقتراحات البحث والبحوث المرتبطة وأسئلة «يسأل الناس أيضًا» في Google؛ مؤشر اهتمام وليست أحجام بحث.' })
      : add('market', { group: 'السوق', title: 'ما يبحث عنه الناس حول قطاعك', value: null, label: 'unavailable', source: SRC, note: 'لم يقترح Google بحوثًا مرتبطة لهذه العبارات.' });
  }

  // Prices across platforms (Google Shopping lists Amazon, Noon and stores). Matching is by name: always an estimate.
  if (!hasSearch) {
    yield add('prices', { group: 'الأسعار', title: 'أسعارك مقابل السوق', value: null, label: 'unavailable', source: 'Google Shopping', note: 'مزود البحث غير مفعّل في هذه النسخة.' });
  } else if (intel && !intel.priced.length && intel.sectorShop && intel.sectorShop.length) {
    const offers = intel.sectorShop.filter((o) => !o.link || hostOf(o.link) !== ownHost);
    yield add('prices', { group: 'الأسعار', title: 'خريطة أسعار قطاعك', value: [{ product: `«${q}» في Google Shopping`, own: null, currency: 'SAR', stats: priceStats(offers.map((o) => o.price)), offers: offers.slice(0, 8) }], label: 'estimated', source: 'Google Shopping (السعودية) عبر Serper', note: 'لم نجد أسعارك المعلنة لنقارنها، فهذه أسعار ما يعرضه Google Shopping لعبارة قطاعك: من يبيع وبكم. نطاق عام وليس مقارنة منتج بمنتج.' });
  } else if (!intel || !intel.priced.length) {
    yield add('prices', { group: 'الأسعار', title: 'أسعارك مقابل السوق', value: null, label: 'unavailable', source: page.url, note: 'لم نجد منتجات بأسعار معلنة في الصفحة الرئيسية ولا في صفحات المنتجات التي فتحناها.' });
  } else {
    const rows = intel.priced.map((p, i) => {
      const offers = (intel.shop[i] || []).filter((o) => !o.link || hostOf(o.link) !== ownHost);
      return { product: p.name, own: parsePrice(p.price), currency: p.currency, stats: priceStats(offers.map((o) => o.price)), offers: offers.slice(0, 5) };
    });
    yield add('prices', { group: 'الأسعار', title: 'أسعارك مقابل السوق', value: rows, label: 'estimated', source: 'Google Shopping (السعودية) عبر Serper', note: 'المطابقة بالاسم؛ قد لا تكون المنتجات متطابقة تمامًا. الأسعار كما عرضها Google لحظة الفحص.' });
  }

  // Moves: recent competitor pages Google indexed this month, plus what changed since the previous reading of this host.
  const prev = await getPrevious(env, url.hostname.toLowerCase()).catch(() => null);
  const changes = prev ? diffReadings(prev.events, findings) : [];
  if (!prev && !intelMoves) {
    yield add('moves', { group: 'السوق', title: 'تحركات المنافسين', value: null, label: 'unavailable', source: '—', note: hasSearch ? 'نحتاج عبارة قطاعك لنعرف منافسيك ونتابع تحركاتهم.' : 'مزود البحث غير مفعّل في هذه النسخة.' });
  } else {
    const parts = [];
    if (intelMoves) parts.push('صفحات فهرسها Google خلال آخر 30 يومًا');
    if (prev) parts.push(`مقارنة بقراءة ${prev.createdAt.slice(0, 10)}`);
    yield add('moves', { group: 'السوق', title: 'تحركات المنافسين', value: { recent: intelMoves || [], since: prev ? prev.createdAt : null, changes }, label: 'confirmed', source: parts.join(' · '),
      note: (intelMoves && intelMoves.length) || changes.length ? 'صفحة جديدة في الفهرس تعني منتجًا أو حملة أو محتوى نُشر أو حُدّث مؤخرًا؛ نعرضها كما يعرضها Google.' : 'لم يفهرس Google صفحات جديدة لهؤلاء المنافسين خلال آخر 30 يومًا.' });
  }

  yield* finish();

  function* finish() {
    const opps = rankOpportunities(findings);
    yield { type: 'opportunities', top: opps[0] || null, all: opps };
    yield { type: 'baseline', items: baselineFrom(findings) };
    yield { type: 'done', ms: Date.now() - started, findings: findings.length, agent: USER_AGENT, engine: ENGINE };
  }
}

// Compare two readings of the same host. Only fields both readings measured are compared.
export function diffReadings(prevEvents, nowFindings) {
  const pick = (list) => Object.fromEntries(list.map((f) => [f.key, f]));
  const a = pick(prevEvents.filter((e) => e.type === 'finding').map((e) => e.finding));
  const b = pick(nowFindings);
  const out = [];
  const ok = (k) => a[k] && b[k] && a[k].label !== 'unavailable' && b[k].label !== 'unavailable';
  if (ok('visibility') && a.visibility.value.query === b.visibility.value.query && a.visibility.value.position !== b.visibility.value.position) {
    out.push(`ترتيبك لعبارة «${b.visibility.value.query}»: ${a.visibility.value.position ?? 'خارج أول 10'} ← ${b.visibility.value.position ?? 'خارج أول 10'}`);
  }
  if (ok('competitors')) {
    const ha = new Set((a.competitors.value || []).map((c) => c.host)), hb = new Set((b.competitors.value || []).map((c) => c.host));
    const inn = [...hb].filter((h) => !ha.has(h)), outt = [...ha].filter((h) => !hb.has(h));
    if (inn.length) out.push(`ظهر في نتائج قطاعك: ${inn.join('، ')}`);
    if (outt.length) out.push(`خرج من نتائج قطاعك: ${outt.join('، ')}`);
  }
  if (ok('psi') && a.psi.value.score != null && b.psi.value.score != null && a.psi.value.score !== b.psi.value.score) {
    out.push(`أداء الجوال: ${a.psi.value.score} ← ${b.psi.value.score}`);
  }
  if (ok('meta') && a.meta.value.title !== b.meta.value.title) out.push('تغيّر عنوان صفحتك الرئيسية');
  if (ok('offers')) {
    const txt = (o) => (typeof o === 'string' ? o : o.text);
    const oa = new Map((a.offers.value || []).map((x) => [x.host, new Set(x.offers.map(txt))]));
    for (const x of b.offers.value || []) {
      const fresh = x.offers.map(txt).filter((o) => !(oa.get(x.host) || new Set()).has(o));
      if (fresh.length) out.push(`عرض جديد عند ${x.host}: «${fresh[0]}»`);
    }
  }
  if (ok('prices') && Array.isArray(a.prices.value) && Array.isArray(b.prices.value)) {
    for (const r of b.prices.value) {
      const o = a.prices.value.find((x) => x.product === r.product);
      if (o && o.stats && r.stats && o.stats.median !== r.stats.median) out.push(`وسيط سوق «${r.product}»: ${o.stats.median} ← ${r.stats.median}`);
    }
  }
  return out;
}
