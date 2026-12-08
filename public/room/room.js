// غرفة القراءة — every blip and line on screen comes from a real scan event. Nothing is simulated.
const $ = (s) => document.querySelector(s);
const LABEL = { confirmed: 'مؤكد', estimated: 'تقديري', unavailable: 'غير متاح' };
const CLS = { confirmed: 'c', estimated: 'e', unavailable: 'u' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tz = { timeZone: 'Asia/Riyadh' };
const hhmmss = (iso) => new Date(iso).toLocaleTimeString('en-GB', { ...tz, hour12: false });
const fullDate = (iso) => new Date(iso).toLocaleString('ar-SA', { ...tz, dateStyle: 'medium', timeStyle: 'short' });
const NS = 'http://www.w3.org/2000/svg';

const RING = { page: 0, meta: 0, schema: 0, platform: 0, sitemap: 0, social: 0, products: 0, app: 0, psi: 0,
  visibility: 1, competitors: 1, keywords: 1, competitor_seo: 1, prices: 2, market: 3, moves: 3 };
const RADII = [40, 98, 156, 212];
const START = [-58, -40, -24, -8];
const STEP = [40, 34, 30, 26];

const state = { scanId: null, findings: {}, count: 0, perRing: [0, 0, 0, 0], ring: 'all', intent: {} };
let tsToken = null;

// clock + ticks
setInterval(() => { $('#clock').textContent = new Date().toLocaleTimeString('en-GB', { ...tz, hour12: false }) + ' RUH'; }, 1000);
for (let a = 0; a < 360; a += 6) {
  const r1 = a % 30 === 0 ? 226 : 231; const t = (a - 90) * Math.PI / 180;
  const l = document.createElementNS(NS, 'line');
  l.setAttribute('x1', 250 + r1 * Math.cos(t)); l.setAttribute('y1', 250 + r1 * Math.sin(t));
  l.setAttribute('x2', 250 + 236 * Math.cos(t)); l.setAttribute('y2', 250 + 236 * Math.sin(t));
  $('#ticks').appendChild(l);
}

fetch('/api/config').then((r) => r.json()).then((c) => {
  if (!c.turnstileSiteKey) return;
  const s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=twTs';
  window.twTs = () => window.turnstile.render('#turnstile', { sitekey: c.turnstileSiteKey, theme: 'dark', callback: (t) => { tsToken = t; } });
  document.head.appendChild(s);
}).catch(() => {});

// ---------- one-line summaries for the stream ----------
function summary(f) {
  const v = f.value;
  if (f.label === 'unavailable' || v == null) return f.note || '';
  switch (f.key) {
    case 'page': return `استجابت بالرمز ${v.status} خلال ${v.ms} ملي ثانية`;
    case 'meta': return `${v.title ? `عنوان ${v.title.length} حرفًا` : 'بلا عنوان'} · ${v.description ? 'وصف موجود' : 'بلا وصف'} · ${v.ogImage ? 'صورة مشاركة' : 'بلا صورة مشاركة'}`;
    case 'schema': return v.types.length ? v.types.slice(0, 4).join('، ') : 'لا توجد بيانات منظمة';
    case 'platform': return String(v);
    case 'sitemap': return v.sitemaps ? `فهرس من ${v.sitemaps} خرائط${v.child ? ` · ${v.child.urls} رابطًا في إحداها` : ''}` : `${v.urls} رابطًا`;
    case 'social': { const n = Object.keys(v).length; return n ? `${n} قنوات معلنة` : 'لم نجد روابط قنوات في الشيفرة الأولى'; }
    case 'products': return `${v.length} منتجات بأسعار معلنة`;
    case 'app': return `تقييم ${v.rating ?? '—'} من ${v.ratingCount ?? 0}`;
    case 'psi': return `درجة الأداء ${v.score ?? '—'} من 100`;
    case 'visibility': return v.position ? `المركز ${v.position} لعبارة «${v.query}»` : `لا تظهر في أول 10 لعبارة «${v.query}»`;
    case 'competitors': return Array.isArray(v) && v.length ? v.slice(0, 3).map((c) => c.host).join(' · ') : 'لا نشاطات مماثلة';
    case 'keywords': return `${v.shared.length} مشتركة · ${v.gaps.length} يسبقك فيها منافس · ${v.ownOnly.length} لك وحدك`;
    case 'competitor_seo': return `مقارنة مع ${v.competitors.length} منافسين`;
    case 'prices': return v.map((r) => r.stats ? `${r.own} مقابل وسيط ${r.stats.median}` : `${r.own}، بلا عروض مشابهة`).join(' · ');
    case 'market': return v.slice(0, 3).join(' · ');
    default: return '';
  }
}

// ---------- full dossier ----------
function detail(f) {
  const v = f.value;
  if (v == null) return '';
  switch (f.key) {
    case 'meta': return `<ul><li>العنوان: ${v.title ? `«${esc(v.title)}» (${v.title.length} حرفًا)` : '<b>غائب</b>'}</li>
      <li>الوصف: ${v.description ? `«${esc(v.description)}» (${v.description.length} حرفًا)` : '<b>غائب</b>'}</li>
      <li>صورة المشاركة: ${v.ogImage ? 'موجودة' : '<b>غائبة</b>'} · اللغة: ${esc(v.lang || '—')} · ملاءمة الجوال: ${v.viewport ? 'نعم' : 'لا'}</li>
      ${v.robotsMeta && /noindex/i.test(v.robotsMeta) ? '<li><b>الصفحة تطلب عدم فهرستها (noindex)</b></li>' : ''}</ul>`;
    case 'social': { const n = { instagram: 'إنستغرام', x: 'X', tiktok: 'تيك توك', snapchat: 'سناب شات', youtube: 'يوتيوب', linkedin: 'لينكدإن', facebook: 'فيسبوك', whatsapp: 'واتساب', app_store: 'App Store', google_play: 'Google Play', google_maps: 'خرائط Google' };
      const k = Object.keys(v); return k.length ? `<ul>${k.map((x) => `<li>${esc(n[x] || x)}</li>`).join('')}</ul>` : ''; }
    case 'products': return `<table><tbody>${v.slice(0, 8).map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.price)} ${esc(p.currency || '')}</td></tr>`).join('')}</tbody></table>`;
    case 'psi': return `<p>درجة الأداء <b>${v.score ?? '—'}</b> من 100.${v.field && v.field.lcpMs ? ` زمن ظهور المحتوى الأكبر عند المستخدمين ${(v.field.lcpMs / 1000).toFixed(1)} ث.` : v.lab && v.lab.lcpMs ? ` زمن ظهور المحتوى الأكبر (مختبر) ${(v.lab.lcpMs / 1000).toFixed(1)} ث.` : ''}</p>`;
    case 'competitors': return Array.isArray(v) && v.length ? `<table><tbody>${v.map((c) => `<tr><td>${esc(c.host)}</td><td>المركز ${esc(c.position)}</td></tr>`).join('')}</tbody></table>` : '';
    case 'keywords': return `<table><thead><tr><th>العبارة</th><th>أنت</th><th>المنافسون</th></tr></thead><tbody>${v.rows.map((r) => `<tr><td>${esc(r.keyword)}</td><td>${r.own ?? '—'}</td><td>${Object.entries(r.competitors).map(([h, p]) => `${esc(h)} (${p})`).join('، ') || '—'}</td></tr>`).join('')}</tbody></table>`;
    case 'competitor_seo': {
      const row = (a) => a.status !== 'ok'
        ? `<tr><td>${esc(a.host)}</td><td colspan="3">${a.status === 'robots' ? 'يمنع القراءة في robots.txt' : a.status === 'blocked' ? 'رفض القراءة الآلية' : 'تعذر الوصول'}</td></tr>`
        : `<tr><td>${esc(a.host)}</td><td>${a.titleLen || '<b>—</b>'}</td><td>${a.hasDescription ? '✓' : '<b>✗</b>'}</td><td>${a.schemaTypes.length ? esc(a.schemaTypes.slice(0, 2).join('، ')) : '<b>✗</b>'}</td></tr>`;
      return `<table><thead><tr><th>الموقع</th><th>طول العنوان</th><th>وصف</th><th>بيانات منظمة</th></tr></thead><tbody>${row(v.own)}${v.competitors.map(row).join('')}</tbody></table>`;
    }
    case 'prices': return v.map((r) => `<p><b>${esc(r.product)}</b><br>سعرك ${esc(r.own)} ${esc(r.currency || '')}${r.stats ? ` · السوق (${r.stats.n} عروض) من ${r.stats.min} إلى ${r.stats.max}، الوسيط ${r.stats.median}` : ''}</p>${r.offers.length ? `<table><tbody>${r.offers.map((o) => `<tr><td>${esc(o.source)}</td><td>${esc(o.priceText)}</td></tr>`).join('')}</tbody></table>` : ''}`).join('');
    case 'market': return `<ul>${v.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    default: return `<p>${esc(summary(f))}</p>`;
  }
}

function openDossier(id) {
  const f = state.findings[id]; if (!f) return;
  $('#dossier').innerHTML = `<p class="eyebrow mono">${esc(f.group)} · <span class="pill ${CLS[f.label]}">${LABEL[f.label]}</span></p>
    <h3>${esc(f.title)}</h3><div class="val">${detail(f)}</div>
    ${f.note ? `<p class="note">${esc(f.note)}</p>` : ''}
    <p class="meta">${esc(f.source)}<br>${esc(fullDate(f.observedAt))}</p>`;
  $('#drawer').classList.add('open'); $('#drawer').setAttribute('aria-hidden', 'false'); $('#scrim').classList.add('on');
}
function closeDossier() { $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true'); $('#scrim').classList.remove('on'); }
$('#x').onclick = closeDossier; $('#scrim').onclick = closeDossier;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDossier(); });

// ---------- radar ----------
function plot(f) {
  const ring = RING[f.key] ?? 0;
  const i = state.perRing[ring]++;
  const a = (START[ring] + STEP[ring] * i) * Math.PI / 180;
  const x = 250 + RADII[ring] * Math.cos(a); const y = 250 + RADII[ring] * Math.sin(a);
  const ping = document.createElementNS(NS, 'circle');
  ping.setAttribute('cx', x); ping.setAttribute('cy', y); ping.setAttribute('class', 'ping');
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', 7);
  c.setAttribute('class', `blip ${CLS[f.label]}`); c.setAttribute('tabindex', '0');
  c.dataset.id = f.id; c.dataset.ring = ring;
  const t = document.createElementNS(NS, 'title'); t.textContent = `${f.title} · ${LABEL[f.label]}`; c.appendChild(t);
  c.addEventListener('click', () => openDossier(f.id));
  c.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDossier(f.id); });
  $('#blips').append(ping, c);
  setTimeout(() => ping.remove(), 1200);
  applyFilter();
}

function feed(f) {
  const li = document.createElement('li');
  li.className = 'item'; li.tabIndex = 0; li.dataset.ring = RING[f.key] ?? 0; li.dataset.id = f.id;
  li.innerHTML = `<time>${hhmmss(f.observedAt)}</time><div><b>${esc(f.title)}</b><small>${esc(summary(f))}</small></div><span class="pill ${CLS[f.label]}">${LABEL[f.label]}</span>`;
  li.addEventListener('click', () => openDossier(f.id));
  li.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDossier(f.id); });
  $('#feed').prepend(li);
}

function applyFilter() {
  const r = state.ring;
  document.querySelectorAll('.blip').forEach((b) => b.classList.toggle('off', r !== 'all' && b.dataset.ring !== r));
  document.querySelectorAll('.item').forEach((b) => b.classList.toggle('off', r !== 'all' && b.dataset.ring !== r));
}
document.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === b));
  state.ring = b.dataset.ring; applyFilter();
}));

// ---------- decision ----------
function decide(ev) {
  document.body.classList.remove('scanning');
  const top = ev.top;
  $('#decision').hidden = false;
  if (!top) {
    $('#dec').innerHTML = '<div><p class="eyebrow mono">نقطة الحسم</p><h2>لا فرصة واضحة من البيانات المتاحة الآن.</h2><p>القراءة المحدودة لم تكشف ما يكفي. التقرير الكامل يقرأ القنوات والمنافسين بعمق أكبر.</p></div>';
    return;
  }
  document.body.classList.add('decided');
  const ids = new Set(top.evidence);
  document.querySelectorAll('.blip').forEach((b) => b.classList.toggle('ev', ids.has(b.dataset.id)));
  $('#dec').innerHTML = `<div><p class="eyebrow mono">نقطة الحسم · ${esc(top.area)} · ${LABEL[top.label]}</p><h2>${esc(top.title)}</h2><p>${esc(top.why)}</p>
    <div class="evs">${top.evidence.map((id) => `<button class="ev-chip" data-id="${id}">${esc(state.findings[id] ? state.findings[id].title : id)} ←</button>`).join('')}</div></div>
    <a class="go tw-cut" href="#paper" style="display:inline-flex;align-items:center;text-decoration:none">احفظ القراءة</a>`;
  $('#dec').querySelectorAll('.ev-chip').forEach((b) => b.addEventListener('click', () => openDossier(b.dataset.id)));
  const rest = (ev.all || []).slice(1);
  $('#others').hidden = !rest.length;
  $('#others-list').innerHTML = rest.map((o) => `<li><b>${esc(o.title)}</b> — ${esc(o.why)}</li>`).join('');
}

function baseline(items) {
  $('#paper').hidden = false;
  $('#baseline tbody').innerHTML = items.length
    ? items.map((b) => `<tr><td>${esc(b.metric)}</td><td class="v">${esc(b.value)}${esc(b.unit)}</td><td class="s">${esc(b.source)}</td></tr>`).join('')
    : '<tr><td colspan="3">لا مؤشرات قابلة للقياس من هذه القراءة.</td></tr>';
}

// ---------- events ----------
function handle(ev) {
  switch (ev.type) {
    case 'start': $('#target').textContent = ev.target; $('#status').textContent = `نقرأ ${ev.host}…`; break;
    case 'progress': case 'cached': $('#status').textContent = ev.message; break;
    case 'finding': {
      const f = ev.finding; state.findings[f.id] = f; state.count++;
      $('#count').textContent = `${state.count} إشارة`;
      plot(f); feed(f); break;
    }
    case 'opportunities': decide(ev); break;
    case 'baseline': baseline(ev.items); break;
    case 'done': document.body.classList.remove('scanning'); $('#status').textContent = `اكتملت القراءة في ${Math.max(1, Math.round(ev.ms / 1000))} ثانية`; break;
    case 'saved': state.scanId = ev.scanId; history.replaceState(null, '', `/room/r/${ev.scanId}`); break;
    case 'choose': $('#status').textContent = ev.message; $('#feed').innerHTML = ev.candidates.map((c) => `<li class="item" data-url="${esc(c.url)}"><time>—</time><div><b>${esc(c.title)}</b><small>${esc(c.url)}</small></div><span class="pill c">اختر</span></li>`).join('');
      $('#feed').querySelectorAll('[data-url]').forEach((li) => li.addEventListener('click', () => { $('#input').value = li.dataset.url; start(); })); break;
    case 'error': document.body.classList.remove('scanning'); $('#status').textContent = ev.message; break;
  }
}

function reset() {
  Object.assign(state, { findings: {}, count: 0, perRing: [0, 0, 0, 0] });
  $('#blips').innerHTML = ''; $('#feed').innerHTML = ''; $('#count').textContent = '0 إشارة';
  $('#decision').hidden = true; $('#paper').hidden = true;
  document.body.classList.remove('decided');
}

async function start() {
  reset();
  document.body.classList.add('reading', 'scanning');
  $('#stage').hidden = false; $('#go').disabled = true; $('#status').textContent = 'نبدأ القراءة…';
  try {
    const res = await fetch('/api/scan', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: $('#input').value, sectorQuery: $('#sector').value, keywords: $('#keywords').value, turnstileToken: tsToken }) });
    if (!res.ok || !res.body) { const j = await res.json().catch(() => ({})); handle({ type: 'error', message: j.error || 'تعذر بدء القراءة.' }); return; }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += value; const parts = buf.split('\n\n'); buf = parts.pop();
      for (const p of parts) if (p.startsWith('data: ')) handle(JSON.parse(p.slice(6)));
    }
  } catch { handle({ type: 'error', message: 'انقطع الاتصال أثناء القراءة.' }); }
  finally { $('#go').disabled = false; if (window.turnstile) window.turnstile.reset(); }
}
$('#f').addEventListener('submit', (e) => { e.preventDefault(); start(); });

$('#lead').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const res = await fetch('/api/lead', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scanId: state.scanId, email: fd.get('email'), shareWith: fd.get('shareWith'), consentPrivacy: fd.get('consentPrivacy') === 'on', consentFollowup: fd.get('consentFollowup') === 'on', intent: state.intent }) });
  const j = await res.json().catch(() => ({}));
  $('#lead-msg').textContent = res.ok ? `حُفظت القراءة: ${location.origin}/room/r/${state.scanId}` : (j.error || 'تعذر الحفظ.');
});

// Replay a saved reading: /room/r/<id>
const m = location.pathname.match(/^\/room\/r\/([0-9a-f-]{36})$/);
if (m) {
  fetch(`/api/scan/${m[1]}`).then((r) => (r.ok ? r.json() : null)).then((scan) => {
    if (!scan) return;
    document.body.classList.add('reading'); $('#stage').hidden = false; state.scanId = scan.id;
    scan.events.forEach(handle);
    $('#status').textContent = `قراءة محفوظة · ${fullDate(scan.createdAt)}`;
  });
}
