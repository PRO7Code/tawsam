import { runScan, ENGINE } from './scan.js';
import { classifyInput } from './guard.js';
import { hashIp, checkQuota, getCached, saveScan, getScan, saveLead } from './store.js';
import { qualify, alertText } from './qualify.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return true; // not configured yet (dev)
  if (!token) return false;
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const j = await r.json().catch(() => ({}));
  return Boolean(j.success);
}

function sse(run) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  const send = (obj) => writer.write(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
  const done = run(send).catch((e) => send({ type: 'error', code: 'internal', message: 'حدث خطأ غير متوقع أثناء الفحص.' }))
    .finally(() => writer.close());
  return { response: new Response(readable, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } }), done };
}

// Owner key (secret OWNER_KEY): the owner's browser skips the daily quota and the bot check. Compared in constant time.
async function isOwner(request, env) {
  const given = request.headers.get('x-owner-key') || '';
  if (!env.OWNER_KEY || !given) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(given)), crypto.subtle.digest('SHA-256', enc.encode(env.OWNER_KEY))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function handleScan(request, env, ctx) {
  const body = await request.json().catch(() => ({}));
  const ip = request.headers.get('cf-connecting-ip') || '';
  const owner = await isOwner(request, env);
  if (!owner && !(await verifyTurnstile(env, body.turnstileToken, ip))) return json({ error: 'تحقق الحماية لم ينجح. أعد المحاولة.' }, 403);

  const ipHash = await hashIp(ip, env.IP_SALT);
  if (!owner) {
    const quota = await checkQuota(env, ipHash);
    if (!quota.ok) return json({ error: quota.message }, 429);
  }

  let host = null;
  try { const t = classifyInput(body.input); if (t.kind === 'url') host = t.url.hostname.toLowerCase(); } catch { /* reported by runScan */ }

  const scanId = crypto.randomUUID();
  const { response, done } = sse(async (send) => {
    // Same host scanned in the last 24 h without a new sector phrase: replay stored events (no extra API cost).
    const cached = host && !body.sectorQuery && !body.keywords ? await getCached(env, host, ENGINE) : null;
    const events = [];
    if (cached) {
      await send({ type: 'cached', message: 'نعرض فحصًا لهذا النطاق أُجري خلال آخر 24 ساعة.', originalId: cached.id });
      for (const e of cached.events) { events.push(e); await send(e); }
    } else {
      for await (const e of runScan({ input: body.input, sectorQuery: body.sectorQuery, keywords: body.keywords }, env)) {
        events.push(e);
        await send(e);
      }
    }
    await send({ type: 'saved', scanId });
    const top = events.find((e) => e.type === 'opportunities');
    const doneEv = events.find((e) => e.type === 'done');
    await saveScan(env, {
      id: scanId, ipHash, input: String(body.input || '').slice(0, 300), sectorQuery: body.sectorQuery, host,
      status: doneEv ? 'done' : 'failed', cached: Boolean(cached), ms: doneEv ? doneEv.ms : null, events,
      topOpportunity: top && top.top ? top.top.id : null,
    }).catch(() => {});
  });
  ctx.waitUntil(done);
  return response;
}

async function handleLead(request, env, ctx) {
  const b = await request.json().catch(() => ({}));
  const email = String(b.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'البريد الإلكتروني غير صالح.' }, 400);
  if (!b.consentPrivacy) return json({ error: 'نحتاج موافقتك على سياسة الخصوصية لحفظ القراءة.' }, 400);
  const scan = b.scanId ? await getScan(env, b.scanId) : null;
  if (!scan) return json({ error: 'لم نجد هذا الفحص.' }, 404);

  const card = qualify(scan.events, b.intent || {});
  const lead = {
    scanId: scan.id, email, name: b.name, company: b.company, role: b.role,
    shareWith: b.shareWith && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.shareWith) ? b.shareWith : null,
    consentFollowup: Boolean(b.consentFollowup), scope: card.scope, intent: card.intent, fit: card.fit,
    recommendedProduct: card.recommendedProduct, priority: card.priority,
  };
  const leadId = await saveLead(env, lead);

  // Internal alert only (owner's inbox), and only for high priority. No external messages to the client yet.
  if (card.priority === 'high' && env.ALERTS && env.ALERT_TO && env.ALERT_FROM) {
    ctx.waitUntil(sendAlert(env, alertText(lead, card, scan.host)).catch(() => {}));
  }
  return json({ ok: true, leadId, recommended: card.recommendedProduct, reason: card.reason, resultUrl: `/r/${scan.id}` });
}

async function sendAlert(env, text) {
  const { EmailMessage } = await import('cloudflare:email');
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  const subject = `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode('توسام: فرصة ذات أولوية عالية')))}?=`;
  const raw = [
    `From: ${env.ALERT_FROM}`, `To: ${env.ALERT_TO}`, `Subject: ${subject}`,
    `Message-ID: <${crypto.randomUUID()}@tawsam>`, 'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64,
  ].join('\r\n');
  await env.ALERTS.send(new EmailMessage(env.ALERT_FROM, env.ALERT_TO, raw));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/scan' && request.method === 'POST') return handleScan(request, env, ctx);
    if (url.pathname === '/api/lead' && request.method === 'POST') return handleLead(request, env, ctx);
    if (url.pathname === '/api/config' && request.method === 'GET') {
      return json({ turnstileSiteKey: env.TURNSTILE_SITE_KEY || null, searchEnabled: Boolean(env.SERPER_API_KEY), version: '0.1-phase0b' });
    }
    if (url.pathname === '/api/owner' && request.method === 'GET') {
      return json({ owner: await isOwner(request, env) });
    }
    const m = url.pathname.match(/^\/api\/scan\/([0-9a-f-]{36})$/);
    if (m && request.method === 'GET') {
      const scan = await getScan(env, m[1]);
      return scan ? json(scan) : json({ error: 'غير موجود' }, 404);
    }
    if (/^\/room\/r\/[0-9a-f-]{36}$/.test(url.pathname)) {
      const res = await env.ASSETS.fetch(new Request(new URL('/room/', url), request));
      const h = new Headers(res.headers);
      h.set('x-robots-tag', 'noindex, nofollow');
      return new Response(res.body, { status: res.status, headers: h });
    }
    if (/^\/r\/[0-9a-f-]{36}$/.test(url.pathname)) {
      const res = await env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
      const h = new Headers(res.headers);
      h.set('x-robots-tag', 'noindex, nofollow');
      return new Response(res.body, { status: res.status, headers: h });
    }
    return env.ASSETS.fetch(request);
  },
};
