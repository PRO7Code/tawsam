// Radar layers with Serper stubbed (no real requests).
import test from 'node:test';
import assert from 'node:assert/strict';
import { runScan, parseKeywords } from '../src/scan.js';
import { keywordMatrix, parsePrice, priceStats } from '../src/sources.js';

const PAGE = `<html lang="ar"><head><title>محمصة تجريبية للقهوة المختصة</title></head><body>
<script type="application/ld+json">{"@type":"Product","name":"قهوة إثيوبية 250 جم","offers":{"price":"95","priceCurrency":"SAR"}}</script></body></html>`;
const COMP = '<html><head><title>منافس</title><meta name="description" content="وصف"></head><body><h1>x</h1></body></html>';

function stub() {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const u = typeof input === 'string' ? input : input.url;
    calls.push(u);
    const body = init.body ? JSON.parse(init.body) : null;
    if (/serper\.dev\/search/.test(u)) {
      const own = body.q === 'محمصة قهوة بريدة' ? [] : [{ title: 'نحن', link: 'https://demo-roast.sa/', position: 4 }];
      return Response.json({
        organic: [{ title: 'أ', link: 'https://rival-a.sa/', position: 1 }, { title: 'ب', link: 'https://www.rival-b.com/x', position: 2 }, ...own],
        relatedSearches: [{ query: 'قهوة مختصة بريدة' }, { query: 'أفضل محمصة' }],
      });
    }
    if (/serper\.dev\/shopping/.test(u)) {
      return Response.json({ shopping: [{ title: 'ق1', source: 'Amazon.sa', price: '70 ر.س' }, { title: 'ق2', source: 'نون', price: '٨٠٫٠٠ ر.س' }, { title: 'ق3', source: 'متجر', price: 'SAR 75' }] });
    }
    if (/pagespeedonline/.test(u)) return Response.json({ lighthouseResult: { categories: { performance: { score: 0.8 } }, audits: {} } });
    if (/robots\.txt$/.test(u)) return new Response('', { status: 404, headers: { 'content-type': 'text/plain' } });
    if (/^https:\/\/demo-roast\.sa\/$/.test(u)) return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    if (/^https:\/\/rival-a\.sa\/$/.test(u)) return new Response(COMP, { headers: { 'content-type': 'text/html' } });
    if (/^https:\/\/rival-b\.com\/$/.test(u)) return new Response('no', { status: 403, headers: { 'content-type': 'text/html' } });
    return new Response('nf', { status: 404, headers: { 'content-type': 'text/html' } });
  };
  return calls;
}

test('radar layers: keywords, competitor SEO, prices, market, moves', async () => {
  stub();
  const events = [];
  for await (const e of runScan({ input: 'demo-roast.sa', sectorQuery: 'محمصة قهوة بريدة', keywords: 'قهوة مختصة، محمصة قهوة بريدة' }, { SERPER_API_KEY: 'k' })) events.push(e);
  const f = Object.fromEntries(events.filter((e) => e.type === 'finding').map((e) => [e.finding.key, e.finding]));
  assert.equal(f.visibility.value.position, null);
  assert.deepEqual(f.keywords.value.gaps, ['محمصة قهوة بريدة']);
  assert.deepEqual(f.keywords.value.shared, ['قهوة مختصة']);
  const audits = f.competitor_seo.value.competitors;
  assert.equal(audits.find((a) => a.host === 'rival-a.sa').hasDescription, true);
  assert.equal(audits.find((a) => a.host === 'rival-b.com').status, 'blocked');
  assert.equal(f.prices.label, 'estimated');
  assert.deepEqual(f.prices.value[0].stats, { n: 3, min: 70, median: 75, max: 80 });
  assert.deepEqual(f.market.value, ['قهوة مختصة بريدة', 'أفضل محمصة']);
  assert.equal(f.moves.label, 'confirmed');
  assert.ok(Array.isArray(f.moves.value.recent));
  assert.ok(Array.isArray(f.offers.value));
  const ids = events.find((e) => e.type === 'opportunities').all.map((o) => o.id);
  assert.ok(ids.includes('keyword_gaps'));
  assert.ok(ids.includes('price_above_market'));
});

test('helpers', () => {
  assert.equal(parsePrice('١٬٢٥٠٫٥ ر.س'), 1250.5);
  assert.equal(parsePrice('free'), null);
  assert.equal(priceStats([3, 1, 2, 4]).median, 2.5);
  assert.deepEqual(parseKeywords('أ، ب,أ\nج,د,هـ,و', 'أ'), ['ب', 'ج', 'د', 'هـ']);
  const m = keywordMatrix([{ keyword: 'k', organic: [{ link: 'https://own.sa/', position: 3 }] }], 'own.sa', ['c.sa']);
  assert.deepEqual(m.ownOnly, ['k']);
});

test('sector guess and product page price', async () => {
  const { guessQueries, productFromPage } = await import('../src/extract.js');
  const g = guessQueries('السيف غاليري | تسوّق الآن كل ما تحتاجه لمنزل مثالي - أفضل المنتجات المنزلية والكهربائية', 'alsaifgallery.com');
  assert.equal(g.brand, 'السيف غاليري');
  assert.equal(g.sector, 'المنتجات المنزلية والكهربائية');
  const p = productFromPage('<meta property="og:title" content="خلاط"><meta property="product:price:amount" content="149.00"><meta property="product:price:currency" content="SAR">', 'https://s.sa/p/1');
  assert.equal(p.price, '149.00');
});

test('competitor offers and change tracking', async () => {
  const { offersFrom, diffReadings } = await import('../src/scan.js');
  const o = offersFrom('<div>خصم 20% على الأجهزة</div><p>من نحن</p><span>شحن مجاني فوق 200 ريال</span>');
  assert.deepEqual(o, ['خصم 20% على الأجهزة', 'شحن مجاني فوق 200 ريال']);
  const prev = [{ type: 'finding', finding: { key: 'competitors', label: 'estimated', value: [{ host: 'a.sa' }] } },
    { type: 'finding', finding: { key: 'offers', label: 'confirmed', value: [{ host: 'a.sa', offers: ['خصم 10%'] }] } }];
  const now = [{ key: 'competitors', label: 'estimated', value: [{ host: 'a.sa' }, { host: 'b.sa' }] },
    { key: 'offers', label: 'confirmed', value: [{ host: 'a.sa', offers: ['خصم 30%'] }] }];
  const d = diffReadings(prev, now);
  assert.ok(d.some((x) => x.includes('b.sa')));
  assert.ok(d.some((x) => x.includes('خصم 30%')));
});
