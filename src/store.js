// D1 persistence for tawsam-core: quotas, 24h cache, scan records, qualified opportunities.
// Every function is a no-op when the DB binding is missing, so the scanner also runs without D1.

const DAY = 24 * 60 * 60 * 1000;

export async function hashIp(ip, salt) {
  const data = new TextEncoder().encode(`${salt || 'tawsam'}:${ip || 'unknown'}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function checkQuota(env, ipHash) {
  if (!env.DB) return { ok: true };
  const perVisitor = Number(env.SCANS_PER_VISITOR_PER_DAY || 3);
  const global = Number(env.SCANS_GLOBAL_PER_DAY || 300);
  const since = new Date(Date.now() - DAY).toISOString();
  const row = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM scans WHERE ip_hash = ?1 AND created_at > ?2) AS mine,
       (SELECT COUNT(*) FROM scans WHERE created_at > ?2 AND cached = 0) AS total`
  ).bind(ipHash, since).first();
  if (row.mine >= perVisitor) return { ok: false, message: `وصلت إلى حد الفحص اليومي (${perVisitor} فحوصات). جرّب غدًا، أو اطلب التقرير الكامل.` };
  if (row.total >= global) return { ok: false, message: 'وصلنا إلى الحد اليومي للفحوصات المجانية. جرّب لاحقًا.' };
  return { ok: true };
}

export async function getCached(env, host, engine) {
  if (!env.DB) return null;
  const since = new Date(Date.now() - DAY).toISOString();
  const row = await env.DB.prepare(
    `SELECT id, events_json FROM scans WHERE host = ?1 AND created_at > ?2 AND cached = 0 AND status = 'done' ORDER BY created_at DESC LIMIT 1`
  ).bind(host, since).first();
  if (!row) return null;
  const events = JSON.parse(row.events_json);
  const done = events.find((e) => e.type === 'done');
  // Never replay a reading made by an older scan engine.
  return done && done.engine === engine ? { id: row.id, events } : null;
}

export async function saveScan(env, rec) {
  if (!env.DB) return;
  await env.DB.prepare(
    `INSERT INTO scans (id, created_at, ip_hash, input, sector_query, host, status, cached, ms, events_json, top_opportunity)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`
  ).bind(rec.id, new Date().toISOString(), rec.ipHash, rec.input, rec.sectorQuery || null, rec.host || null,
    rec.status, rec.cached ? 1 : 0, rec.ms || null, JSON.stringify(rec.events), rec.topOpportunity || null).run();
}

export async function getScan(env, id) {
  if (!env.DB) return null;
  const row = await env.DB.prepare(`SELECT id, created_at, host, events_json FROM scans WHERE id = ?1`).bind(id).first();
  return row ? { id: row.id, createdAt: row.created_at, host: row.host, events: JSON.parse(row.events_json) } : null;
}

// A lead is created only when the visitor leaves contact details with explicit consent.
// Scope, intent and fit are stored separately and never merged into one "wealth" score.
export async function saveLead(env, lead) {
  if (!env.DB) return null;
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO leads (id, created_at, scan_id, email, name, company, role, share_with, consent_followup,
       scope_json, intent_json, fit_json, recommended_product, priority, status)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'new')`
  ).bind(id, new Date().toISOString(), lead.scanId, lead.email, lead.name || null, lead.company || null, lead.role || null,
    lead.shareWith || null, lead.consentFollowup ? 1 : 0, JSON.stringify(lead.scope), JSON.stringify(lead.intent),
    JSON.stringify(lead.fit), lead.recommendedProduct, lead.priority).run();
  return id;
}

// The latest earlier reading of the same host (at least 1 hour old), to measure what changed.
export async function getPrevious(env, host) {
  if (!env.DB || !host) return null;
  const before = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const row = await env.DB.prepare(
    `SELECT id, created_at, events_json FROM scans WHERE host = ?1 AND created_at < ?2 AND cached = 0 AND status = 'done' ORDER BY created_at DESC LIMIT 1`
  ).bind(host, before).first();
  return row ? { id: row.id, createdAt: row.created_at, events: JSON.parse(row.events_json) } : null;
}
