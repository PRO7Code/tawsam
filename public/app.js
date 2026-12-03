// Phase 0b results page. The UI only moves when a real scan event arrives — no simulated progress.

const $ = (s) => document.querySelector(s);
const LABELS = { confirmed: 'مؤكد', estimated: 'تقديري', unavailable: 'غير متاح' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (iso) => new Date(iso).toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });

const state = { scanId: null, findings: {}, intent: {}, config: {} };
let turnstileToken = null;

fetch('/api/config').then((r) => r.json()).then((c) => {
  state.config = c;
  if (c.turnstileSiteKey) {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=twTs';
    window.twTs = () => window.turnstile.render('#turnstile', { sitekey: c.turnstileSiteKey, callback: (t) => { turnstileToken = t; } });
    document.head.appendChild(s);
  }
}).catch(() => {});

function step(name, cls = 'on') { const el = document.querySelector(`.step[data-step="${name}"]`); if (el) el.classList.add(cls); }

function renderValue(f) {
  const v = f.value;
  if (v == null) return '';
  switch (f.key) {
    case 'page': return `<p>الصفحة استجابت بالرمز ${esc(v.status)} خلال ${esc(v.ms)} ملي ثانية${v.redirects ? `، بعد ${esc(v.redirects)} إعادة توجيه` : ''}.</p>`;
    case 'meta': return `<ul>
      <li>العنوان: ${v.title ? `«${esc(v.title)}» (${v.title.length} حرفًا)` : '<b>غير موجود</b>'}</li>
      <li>الوصف: ${v.description ? `«${esc(v.description)}» (${v.description.length} حرفًا)` : '<b>غير موجود</b>'}</li>
      <li>صورة المشاركة: ${v.ogImage ? 'موجودة' : '<b>غير موجودة</b>'} · لغة الصفحة: ${esc(v.lang || 'غير محددة')} · ملاءمة الجوال: ${v.viewport ? 'نعم' : 'لا'}</li>
      ${v.robotsMeta && /noindex/i.test(v.robotsMeta) ? '<li><b>الصفحة تطلب من محركات البحث عدم فهرستها (noindex)</b></li>' : ''}
    </ul>`;
    case 'schema': return v.types.length ? `<p>الأنواع المعلنة: ${v.types.map(esc).join('، ')}${v.invalidBlocks ? ` · ${v.invalidBlocks} كتلة غير صالحة` : ''}</p>` : '<p><b>لا توجد بيانات منظمة في الصفحة الرئيسية.</b></p>';
    case 'platform': return `<p>${esc(v)}</p>`;
    case 'sitemap': return `<p>${v.urls ? `${esc(v.urls)} رابطًا` : ''}${v.sitemaps ? ` ${esc(v.sitemaps)} خريطة فرعية` : ''}</p>`;
    case 'social': {
      const names = { instagram: 'إنستغرام', x: 'X', tiktok: 'تيك توك', snapchat: 'سناب شات', youtube: 'يوتيوب', linkedin: 'لينكدإن', facebook: 'فيسبوك', whatsapp: 'واتساب', app_store: 'App Store', google_play: 'Google Play', google_maps: 'خرائط Google' };
      const keys = Object.keys(v);
      return keys.length ? `<p>${keys.map((k) => esc(names[k] || k)).join('، ')}</p>` : '<p><b>لا توجد روابط قنوات في الصفحة الرئيسية.</b></p>';
    }
    case 'products': return `<ul>${v.slice(0, 6).map((p) => `<li>${esc(p.name)}${p.price ? ` — ${esc(p.price)} ${esc(p.currency || '')}` : ''}</li>`).join('')}</ul>`;
    case 'app': return `<p>${esc(v.name)} · التقييم ${v.rating ?? '—'} من ${esc(v.ratingCount ?? 0)} تقييمًا · آخر إصدار ${v.lastRelease ? esc(fmtDate(v.lastRelease)) : '—'}</p>`;
    case 'psi': return `<p>درجة الأداء ${v.score ?? '—'}/100${v.field && v.field.lcpMs ? ` · زمن ظهور المحتوى الأكبر لدى المستخدمين ${(v.field.lcpMs / 1000).toFixed(1)} ث` : v.lab && v.lab.lcpMs ? ` · زمن ظهور المحتوى الأكبر (مختبر) ${(v.lab.lcpMs / 1000).toFixed(1)} ث` : ''}</p>`;
    case 'visibility': return `<p>عبارة «${esc(v.query)}»: ${v.position ? `ترتيبك ${esc(v.position)}` : '<b>لا تظهر في أول 10 نتائج</b>'}</p>`;
    case 'competitors': return Array.isArray(v) && v.length ? `<ul>${v.map((c) => `<li>${esc(c.host)} (المركز ${esc(c.position)})</li>`).join('')}</ul>` : '<p>لم تظهر نشاطات مماثلة.</p>';
    default: return `<pre>${esc(JSON.stringify(v))}</pre>`;
  }
}

function addCard(f) {
  state.findings[f.id] = f;
  const el = document.createElement('article');
  el.className = `card ${f.label}`;
  el.id = f.id;
  el.innerHTML = `<header><h4>${esc(f.title)}</h4><span class="label">${LABELS[f.label]}</span></header>
    <div class="val">${renderValue(f)}</div>
    ${f.note ? `<p class="note">${esc(f.note)}</p>` : ''}
    <p class="src">${esc(f.source)} · ${esc(fmtDate(f.observedAt))}</p>`;
  $('#cards').appendChild(el);
  step('signal'); step('evidence');
}

function renderOpportunities(ev) {
  $('#decision').hidden = false;
  step('point', 'on'); step('point', 'lit');
  const top = ev.top;
  $('#top').innerHTML = top
    ? `<div class="top"><p class="tag">${esc(top.area)} · ${LABELS[top.label]}</p><h3>${esc(top.title)}</h3><p class="why">${esc(top.why)}</p>
       <p class="ev">مبني على: ${top.evidence.map((id) => `<a href="#${id}" style="color:inherit">${esc(state.findings[id] ? state.findings[id].title : id)}</a>`).join('، ')}</p></div>`
    : '<p>لم يجد الفحص المحدود فرصة واضحة من البيانات المتاحة. التقرير الكامل يغطي القنوات والمنافسين بعمق أكبر.</p>';
  const rest = (ev.all || []).slice(1);
  $('#others').hidden = !rest.length;
  $('#others-list').innerHTML = rest.map((o) => `<li><b>${esc(o.title)}</b> — ${esc(o.why)}</li>`).join('');
}

function renderBaseline(items) {
  const tb = $('#baseline tbody');
  tb.innerHTML = items.length
    ? items.map((b) => `<tr><td>${esc(b.metric)}</td><td>${esc(b.value)}${esc(b.unit)}</td><td class="src">${esc(b.source)}</td></tr>`).join('')
    : '<tr><td colspan="3">لا توجد مؤشرات قابلة للقياس من هذا الفحص.</td></tr>';
}

function handle(ev) {
  switch (ev.type) {
    case 'start': $('#status').textContent = `نقرأ ${ev.host}…`; step('signal'); break;
    case 'progress': $('#status').textContent = ev.message; break;
    case 'cached': $('#status').textContent = ev.message; break;
    case 'finding': addCard(ev.finding); break;
    case 'opportunities': renderOpportunities(ev); break;
    case 'baseline': renderBaseline(ev.items); break;
    case 'done': $('#status').textContent = `اكتمل الفحص في ${(ev.ms / 1000).toFixed(0)} ثانية · ${ev.findings} نتائج.`; $('#next').hidden = false; break;
    case 'saved': state.scanId = ev.scanId; history.replaceState(null, '', `/r/${ev.scanId}`); break;
    case 'choose': {
      const box = $('#choose');
      box.hidden = false;
      box.innerHTML = `<p>${esc(ev.message)}</p><div class="choose-list">${ev.candidates.map((c) => `<button type="button" data-url="${esc(c.url)}"><b>${esc(c.title)}</b><br><span class="src">${esc(c.url)}</span></button>`).join('')}</div>`;
      box.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { $('#input').value = b.dataset.url; box.hidden = true; start(); }));
      break;
    }
    case 'error': $('#status').textContent = ev.message; break;
  }
}

async function start() {
  const btn = $('#go');
  btn.disabled = true;
  $('#live').hidden = false; $('#decision').hidden = true; $('#next').hidden = true;
  $('#cards').innerHTML = ''; $('#status').textContent = 'نبدأ…';
  document.querySelectorAll('.step').forEach((s) => s.classList.remove('on', 'lit'));
  try {
    const res = await fetch('/api/scan', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: $('#input').value, sectorQuery: $('#sector').value, turnstileToken }),
    });
    if (!res.ok || !res.body) { const j = await res.json().catch(() => ({})); $('#status').textContent = j.error || 'تعذر بدء الفحص.'; return; }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      const parts = buf.split('\n\n');
      buf = parts.pop();
      for (const p of parts) if (p.startsWith('data: ')) handle(JSON.parse(p.slice(6)));
    }
  } catch { $('#status').textContent = 'انقطع الاتصال أثناء الفحص.'; }
  finally { btn.disabled = false; if (window.turnstile) window.turnstile.reset(); }
}

$('#scan-form').addEventListener('submit', (e) => { e.preventDefault(); start(); });

document.querySelectorAll('[data-intent]').forEach((a) => a.addEventListener('click', () => { state.intent[a.dataset.intent] = true; }));

$('#lead-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  if (fd.get('shareWith')) state.intent.shared = true;
  const res = await fetch('/api/lead', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      scanId: state.scanId, email: fd.get('email'), shareWith: fd.get('shareWith'), company: fd.get('company'),
      consentPrivacy: fd.get('consentPrivacy') === 'on', consentFollowup: fd.get('consentFollowup') === 'on', intent: state.intent,
    }),
  });
  const j = await res.json().catch(() => ({}));
  $('#lead-msg').textContent = res.ok ? `حُفظت القراءة. رابطها: ${location.origin}${j.resultUrl}` : (j.error || 'تعذر الحفظ.');
});

// Shared result link: /r/<id> replays the stored events.
const m = location.pathname.match(/^\/r\/([0-9a-f-]{36})$/);
if (m) {
  fetch(`/api/scan/${m[1]}`).then((r) => r.ok ? r.json() : null).then((scan) => {
    if (!scan) return;
    state.scanId = scan.id;
    $('#live').hidden = false;
    scan.events.forEach(handle);
    $('#status').textContent = `قراءة محفوظة لـ ${scan.host || 'نشاط'} · ${fmtDate(scan.createdAt)}`;
  });
}
