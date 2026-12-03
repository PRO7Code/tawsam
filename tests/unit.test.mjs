// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPublicUrl, classifyInput, appStoreId } from '../src/guard.js';
import { robotsAllows } from '../src/fetcher.js';
import { extractPage, parseSitemapCount, sitemapUrlsFromRobots } from '../src/extract.js';
import { rankOpportunities, baselineFrom } from '../src/opportunities.js';
import { qualify } from '../src/qualify.js';
import { competitorsFromResults } from '../src/sources.js';

test('SSRF guard blocks private, IP and odd targets', () => {
  const bad = [
    'http://localhost/', 'http://127.0.0.1/', 'http://10.0.0.5/', 'http://169.254.169.254/latest/meta-data',
    'http://[::1]/', 'http://2130706433/', 'http://0x7f000001/', 'http://0177.0.0.1/', 'http://127.1/',
    'ftp://example.sa/', 'file:///etc/passwd', 'http://user:pass@example.sa/', 'http://example.sa:8080/',
    'http://intranet/', 'http://printer.local/', 'http://db.internal/', 'javascript:alert(1)',
  ];
  for (const u of bad) assert.throws(() => assertPublicUrl(u), undefined, u);
  assert.equal(assertPublicUrl('https://girma.store/#x').toString(), 'https://girma.store/');
});

test('classifyInput separates URLs from names', () => {
  assert.equal(classifyInput('girma.store').kind, 'url');
  assert.equal(classifyInput('https://www.tennissaudi.sa/ar').url.hostname, 'www.tennissaudi.sa');
  assert.equal(classifyInput('محمصة قيرما بريدة').kind, 'name');
  assert.throws(() => classifyInput('  '));
});

test('App Store id extraction', () => {
  assert.equal(appStoreId(new URL('https://apps.apple.com/sa/app/some-app/id1234567890')), '1234567890');
  assert.equal(appStoreId(new URL('https://example.sa/id123456')), null);
});

test('robots.txt is respected', () => {
  const r = 'User-agent: *\nDisallow: /private\nAllow: /private/ok\n\nUser-agent: TawsamScan\nDisallow: /';
  assert.equal(robotsAllows(r, '/'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /private\nAllow: /private/ok', '/private/x'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /private\nAllow: /private/ok', '/private/ok/1'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow:', '/'), true);
  assert.equal(robotsAllows(null, '/'), true);
});

const SAMPLE = `<!doctype html><html lang="ar" dir="rtl"><head>
<title>محمصة تجريبية | قهوة مختصة في بريدة</title>
<meta name="viewport" content="width=device-width">
<meta property="og:image" content="https://example.sa/og.jpg">
<link rel="canonical" href="https://example.sa/">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"X"},{"@type":"Product","name":"إثيوبيا يرغاتشيف","offers":{"price":"85","priceCurrency":"SAR"}}]}</script>
<script type="application/ld+json">{broken</script>
</head><body><h1>قهوة <b>مختصة</b></h1>
<a href="https://instagram.com/example">IG</a><a href="https://wa.me/966500000000">WA</a>
<a href="https://apps.apple.com/sa/app/x/id1234567890">App</a><a href="javascript:void(0)">x</a></body></html>`;

test('page extraction reads declared data only', () => {
  const x = extractPage(SAMPLE, 'https://example.sa/');
  assert.equal(x.title, 'محمصة تجريبية | قهوة مختصة في بريدة');
  assert.equal(x.description, null);
  assert.equal(x.og.image, 'https://example.sa/og.jpg');
  assert.equal(x.lang, 'ar');
  assert.deepEqual(x.schemaTypes.sort(), ['Organization', 'Product']);
  assert.equal(x.invalidJsonLd, 1);
  assert.equal(x.products[0].price, '85');
  assert.ok(x.social.instagram && x.social.whatsapp && x.social.app_store);
  assert.deepEqual(x.h1, ['قهوة مختصة']);
});

test('sitemap parsing', () => {
  assert.deepEqual(parseSitemapCount('<urlset><url><loc>a</loc></url><url><loc>b</loc></url></urlset>'), { urls: 2, sitemaps: 0 });
  assert.equal(parseSitemapCount('<html>not a sitemap</html>'), null);
  assert.deepEqual(sitemapUrlsFromRobots('Sitemap: https://e.sa/s.xml\nUser-agent: *'), ['https://e.sa/s.xml']);
});

const F = (key, label, value) => ({ id: `id_${key}`, key, label, value, source: 's', observedAt: '2026-11-23T00:00:00Z' });

test('opportunities cite evidence and rank by explicit weight', () => {
  const findings = [
    F('meta', 'confirmed', { title: 'قصير', description: null, ogImage: null }),
    F('psi', 'confirmed', { score: 31 }),
    F('schema', 'confirmed', { types: [] }),
    F('sitemap', 'unavailable', null),
  ];
  const opps = rankOpportunities(findings);
  assert.equal(opps[0].id, 'slow_mobile');
  assert.deepEqual(opps[0].evidence, ['id_psi']);
  assert.ok(opps.every((o) => o.label === 'estimated' && o.evidence.length));
  const base = baselineFrom(findings);
  assert.equal(base[0].value, 31);
});

test('no opportunity is invented from unavailable data', () => {
  const opps = rankOpportunities([F('psi', 'unavailable', null), F('page', 'unavailable', null)]);
  assert.equal(opps.length, 0);
});

test('qualification keeps scope, intent and fit separate; never uses budget', () => {
  const events = [
    { type: 'finding', finding: F('social', 'confirmed', { instagram: 'a', x: 'b', tiktok: 'c', app_store: 'd' }) },
    { type: 'finding', finding: F('platform', 'estimated', 'سلة') },
    { type: 'opportunities', all: [{ area: 'البحث', title: 'أ' }, { area: 'تجربة الجوال', title: 'ب' }, { area: 'الظهور', title: 'ج' }] },
  ];
  const quiet = qualify(events, {});
  assert.equal(quiet.priority, 'medium');
  assert.ok(['setup', 'enterprise'].includes(quiet.recommendedProduct));
  const hot = qualify(events, { startedOrder: true, shared: true });
  assert.equal(hot.priority, 'high');
  assert.ok(!('budget' in hot) && !JSON.stringify(hot).includes('wealth'));
  const ent = qualify(events, { requestedEnterprise: true });
  assert.equal(ent.recommendedProduct, 'enterprise');
});

test('competitor filter drops platforms and the business itself', () => {
  const res = [
    { link: 'https://www.girma.store/', position: 1 }, { link: 'https://instagram.com/x', position: 2 },
    { link: 'https://other-roaster.sa/', position: 3 }, { link: 'https://maps.google.com/x', position: 4 },
  ];
  assert.deepEqual(competitorsFromResults(res, 'girma.store').map((c) => c.host), ['other-roaster.sa']);
});
