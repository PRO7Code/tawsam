// End-to-end scan flow with a stubbed network (no real requests are made).
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { runScan } from '../src/scan.js';

const HTML = `<html lang="ar"><head><title>متجر تجريبي</title><meta name="viewport" content="width=device-width"></head>
<body><script src="https://cdn.salla.network/x.js"></script><a href="https://instagram.com/demo">ig</a></body></html>`;

function stubFetch(routes) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    calls.push(url);
    for (const [re, make] of routes) if (re.test(url)) return make(url, init);
    return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } });
  };
  return calls;
}

const html = (body, status = 200, extra = {}) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...extra } });

test('full scan: findings are labelled, sourced and dated; opportunities cite evidence', async () => {
  stubFetch([
    [/demo-store\.sa\/robots\.txt$/, () => new Response('User-agent: *\nDisallow: /admin\nSitemap: https://demo-store.sa/sm.xml', { headers: { 'content-type': 'text/plain' } })],
    [/demo-store\.sa\/sm\.xml$/, () => new Response('<urlset><url><loc>a</loc></url></urlset>', { headers: { 'content-type': 'application/xml' } })],
    [/^https:\/\/demo-store\.sa\/$/, () => html(HTML)],
    [/pagespeedonline/, () => Response.json({ lighthouseResult: { categories: { performance: { score: 0.34 } }, audits: { 'largest-contentful-paint': { numericValue: 6100 } } } })],
  ]);
  const events = [];
  for await (const e of runScan({ input: 'demo-store.sa' }, {})) events.push(e);
  const findings = events.filter((e) => e.type === 'finding').map((e) => e.finding);
  const keys = findings.map((f) => f.key);
  for (const k of ['page', 'meta', 'schema', 'platform', 'sitemap', 'social', 'psi', 'competitors']) assert.ok(keys.includes(k), k);
  for (const f of findings) {
    assert.ok(['confirmed', 'estimated', 'unavailable'].includes(f.label));
    assert.ok(f.source && f.observedAt);
  }
  assert.equal(findings.find((f) => f.key === 'competitors').label, 'unavailable'); // no sector phrase, no search key
  const opps = events.find((e) => e.type === 'opportunities');
  assert.equal(opps.top.id, 'slow_mobile');
  const ids = new Set(findings.map((f) => f.id));
  for (const o of opps.all) for (const id of o.evidence) assert.ok(ids.has(id));
  assert.equal(events.at(-1).type, 'done');
});

test('robots.txt disallow stops the scan honestly', async () => {
  stubFetch([[/robots\.txt$/, () => new Response('User-agent: *\nDisallow: /', { headers: { 'content-type': 'text/plain' } })]]);
  const events = [];
  for await (const e of runScan({ input: 'blocked.sa' }, {})) events.push(e);
  const page = events.find((e) => e.type === 'finding').finding;
  assert.equal(page.label, 'unavailable');
  assert.match(page.note, /robots\.txt/);
  assert.equal(events.find((e) => e.type === 'opportunities').top, null);
});

test('redirect to a private address is refused', async () => {
  stubFetch([[/^https:\/\/redir\.sa\/$/, () => new Response('', { status: 302, headers: { location: 'http://169.254.169.254/' } })]]);
  const events = [];
  for await (const e of runScan({ input: 'redir.sa' }, {})) events.push(e);
  const page = events.find((e) => e.type === 'finding' && e.finding.key === 'page').finding;
  assert.equal(page.label, 'unavailable');
});

test('protected site (403) is reported, not bypassed', async () => {
  stubFetch([[/^https:\/\/guarded\.sa\/$/, () => html('blocked', 403)]]);
  const events = [];
  for await (const e of runScan({ input: 'guarded.sa' }, {})) events.push(e);
  const page = events.find((e) => e.type === 'finding' && e.finding.key === 'page').finding;
  assert.match(page.note, /لا نتجاوز/);
});

test('name-only input without a search provider asks for a link', async () => {
  const events = [];
  for await (const e of runScan({ input: 'محمصة قيرما' }, {})) events.push(e);
  assert.equal(events[0].type, 'error');
  assert.equal(events[0].code, 'name_needs_search');
});

test('HTTP endpoint streams server-sent events', async () => {
  stubFetch([[/^https:\/\/demo-store\.sa\/$/, () => html(HTML)]]);
  const req = new Request('https://x.workers.dev/api/scan', { method: 'POST', body: JSON.stringify({ input: 'demo-store.sa' }), headers: { 'content-type': 'application/json' } });
  const waits = [];
  const res = await worker.fetch(req, { ASSETS: { fetch: () => new Response('') } }, { waitUntil: (p) => waits.push(p) });
  assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  const text = await res.text();
  await Promise.all(waits);
  const evs = text.split('\n\n').filter(Boolean).map((p) => JSON.parse(p.replace(/^data: /, '')));
  assert.equal(evs[0].type, 'start');
  assert.ok(evs.some((e) => e.type === 'done'));
  assert.ok(evs.some((e) => e.type === 'saved'));
});
