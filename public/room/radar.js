// Canvas radar for the reading room, ported from the approved Girma A3 radar.
// Signals are real scan findings: each one is queued when its event arrives and revealed when the arm passes it.
export const SECTORS = ['بيتك', 'الظهور والكلمات', 'المنافسون', 'الأسعار', 'السوق'];
export const SECTOR_OF = { page: 0, meta: 0, schema: 0, platform: 0, sitemap: 0, social: 0, products: 0, app: 0, psi: 0,
  visibility: 1, keywords: 1, competitors: 2, competitor_seo: 2, prices: 3, market: 4, offers: 4, moves: 4 };

const TAU = Math.PI * 2;
const cl = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const norm = (a) => ((a % TAU) + TAU) % TAU;
const eio = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

export function createRadar(canvas, { onSelect } = {}) {
  const g = canvas.getContext('2d');
  const D = Math.min(2, window.devicePixelRatio || 1);
  let W = 1, H = 1;
  const R = { cx: 0, cy: 0, r: 0, sweep: -Math.PI / 2, speed: 0.35, mode: 'idle', grow: 0, filter: 'all', decided: null, hover: null, sel: null };
  const items = [];
  const perSector = [0, 0, 0, 0, 0];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function resize() {
    const b = canvas.getBoundingClientRect();
    W = Math.max(1, b.width); H = Math.max(1, b.height);
    canvas.width = (W * D) | 0; canvas.height = (H * D) | 0;
    R.cx = W / 2; R.cy = H / 2; R.r = Math.min(W, H) / 2 - (W < 520 ? 40 : 74);
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  function add(f) {
    const s = SECTOR_OF[f.key] ?? 0;
    const k = perSector[s]++;
    const span = TAU / SECTORS.length;
    const ang = -Math.PI / 2 + s * span + (0.16 + ((k * 0.29) % 0.7)) * span;
    const dist = 0.3 + (((k * 0.21) + s * 0.09) % 0.58);
    const it = { f, s, ang, dist, revealed: reduce, rt: reduce ? performance.now() / 1000 : 0, x: 0, y: 0 };
    items.push(it);
    if (R.mode !== 'scan') it.revealed = true, it.rt = performance.now() / 1000;
    return it;
  }

  function reset() { items.length = 0; perSector.fill(0); R.decided = null; R.sel = null; R.hover = null; }
  function scan(on) { R.mode = on ? 'scan' : 'idle'; R.speed = on ? 1.6 : 0.35; if (!on) items.forEach((i) => { if (!i.revealed) { i.revealed = true; i.rt = performance.now() / 1000; } }); }
  function decide(ids) { R.decided = ids ? new Set(ids) : null; }
  function filter(sector) { R.filter = sector; }
  function select(id) { R.sel = id; }

  function draw(now) {
    g.setTransform(D, 0, 0, D, 0, 0); g.clearRect(0, 0, W, H);
    if (R.r < 20) return;
    const { cx, cy } = R; const r = R.r * (0.6 + 0.4 * eio(R.grow));
    const span = TAU / SECTORS.length;
    g.save(); g.globalAlpha = eio(R.grow);
    // disc
    const bg = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    bg.addColorStop(0, 'rgba(20,18,12,.92)'); bg.addColorStop(1, 'rgba(9,8,6,.78)');
    g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.fill();
    // rings
    g.strokeStyle = 'rgba(226,162,29,.34)'; g.lineWidth = 1;
    for (const k of [0.33, 0.66, 1]) { g.beginPath(); g.arc(cx, cy, r * k, 0, TAU); g.stroke(); }
    // ticks
    g.strokeStyle = 'rgba(226,162,29,.22)';
    for (let a = 0; a < 360; a += 5) {
      const t = (a * Math.PI) / 180, l = a % 30 === 0 ? 10 : 4;
      g.beginPath(); g.moveTo(cx + Math.cos(t) * (r + 3), cy + Math.sin(t) * (r + 3)); g.lineTo(cx + Math.cos(t) * (r + 3 + l), cy + Math.sin(t) * (r + 3 + l)); g.stroke();
    }
    // sectors
    SECTORS.forEach((name, i) => {
      const a = -Math.PI / 2 + i * span;
      const on = R.filter === 'all' || R.filter === i;
      if (R.filter === i) {
        g.fillStyle = 'rgba(226,162,29,.07)'; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, r, a, a + span); g.closePath(); g.fill();
      }
      g.strokeStyle = 'rgba(226,162,29,.14)'; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); g.stroke();
      const m = a + span / 2, off = W < 520 ? 20 : 32;
      g.fillStyle = on ? 'rgba(243,243,239,.72)' : 'rgba(243,243,239,.25)';
      g.font = `${W < 520 ? 11 : 13}px "Readex Pro","IBM Plex Sans Arabic",sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(name, cx + Math.cos(m) * (r + off), cy + Math.sin(m) * (r + off * 0.7));
    });
    // sweep
    const a0 = R.sweep, tail = R.mode === 'scan' ? 1.15 : 0.7;
    if ('createConicGradient' in g) {
      const cg = g.createConicGradient(a0 - tail, cx, cy);
      cg.addColorStop(0, 'rgba(226,162,29,0)');
      cg.addColorStop(tail / TAU, `rgba(226,162,29,${R.mode === 'scan' ? 0.42 : 0.2})`);
      cg.addColorStop(tail / TAU + 0.0005, 'rgba(226,162,29,0)');
      g.fillStyle = cg; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, r, a0 - tail, a0); g.closePath(); g.fill();
    }
    const ex = cx + Math.cos(a0) * r, ey = cy + Math.sin(a0) * r;
    g.strokeStyle = 'rgba(226,162,29,.22)'; g.lineWidth = 8; g.beginPath(); g.moveTo(cx, cy); g.lineTo(ex, ey); g.stroke();
    g.strokeStyle = '#FFD58A'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx, cy); g.lineTo(ex, ey); g.stroke();

    // decision threads
    if (R.decided) {
      g.setLineDash([4, 5]); g.strokeStyle = 'rgba(255,213,138,.55)'; g.lineWidth = 1.2;
      for (const it of items) if (it.revealed && R.decided.has(it.f.id)) { g.beginPath(); g.moveTo(cx, cy); g.lineTo(it.x, it.y); g.stroke(); }
      g.setLineDash([]);
    }
    // signals
    for (const it of items) {
      if (!it.revealed) continue;
      const x = cx + Math.cos(it.ang) * r * it.dist, y = cy + Math.sin(it.ang) * r * it.dist; it.x = x; it.y = y;
      let alpha = 1;
      if (R.filter !== 'all' && R.filter !== it.s) alpha = 0.15;
      if (R.decided && !R.decided.has(it.f.id)) alpha = Math.min(alpha, 0.22);
      g.globalAlpha = eio(R.grow) * alpha;
      const st = it.f.label, sel = R.sel === it.f.id, ev = R.decided && R.decided.has(it.f.id);
      const age = now - it.rt;
      if (age < 0.9) { const p = age / 0.9; g.strokeStyle = `rgba(255,213,138,${1 - p})`; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 6 + p * 26, 0, TAU); g.stroke(); }
      if (st === 'estimated') {
        const p = (now * 0.8 + it.dist) % 1;
        g.strokeStyle = `rgba(255,213,138,${0.8 * (1 - p)})`; g.lineWidth = 1.2; g.beginPath(); g.arc(x, y, 6 + p * 12, 0, TAU); g.stroke();
        g.strokeStyle = '#FFD58A'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 6, 0, TAU); g.stroke();
      } else if (st === 'unavailable') {
        g.setLineDash([3, 3]); g.strokeStyle = '#9AA0A9'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 7, 0, TAU); g.stroke(); g.setLineDash([]);
      } else {
        g.fillStyle = '#F3F3EF'; g.beginPath(); g.arc(x, y, 5.5, 0, TAU); g.fill();
        g.strokeStyle = 'rgba(243,243,239,.35)'; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 10, 0, TAU); g.stroke();
      }
      if (ev) { g.strokeStyle = '#E2A21D'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 14 + Math.sin(now * 3) * 2, 0, TAU); g.stroke(); }
      if (sel) { g.strokeStyle = '#E2A21D'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 16, 0, TAU); g.stroke(); }
      const fresh = 1 - cl((age - 1.6) / 0.6), show = sel || R.hover === it.f.id || ev ? 1 : fresh;
      if (show > 0) {
        const label = it.f.title;
        g.font = `${sel || ev ? 14 : 12}px "Readex Pro","IBM Plex Sans Arabic",sans-serif`;
        g.fillStyle = sel || ev ? `rgba(255,213,138,${show})` : `rgba(243,243,239,${0.88 * show})`;
        g.textBaseline = 'middle';
        if (W < 620) { const tw = g.measureText(label).width; g.textAlign = 'center'; g.fillText(label, Math.max(tw / 2 + 6, Math.min(W - tw / 2 - 6, x)), y - 20); }
        else { g.textAlign = x > cx ? 'left' : 'right'; g.fillText(label, x + (x > cx ? 16 : -16), y); }
      }
    }
    g.globalAlpha = eio(R.grow);
    // core
    const core = R.decided ? 1 : 0.4;
    const glow = g.createRadialGradient(cx, cy, 0, cx, cy, 46);
    glow.addColorStop(0, `rgba(255,213,138,${0.55 * core})`); glow.addColorStop(1, 'rgba(226,162,29,0)');
    g.fillStyle = glow; g.beginPath(); g.arc(cx, cy, 46, 0, TAU); g.fill();
    g.fillStyle = '#E2A21D'; g.beginPath(); g.arc(cx, cy, R.decided ? 6 : 4, 0, TAU); g.fill();
    g.restore();
  }

  let last = performance.now();
  function frame(t) {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    R.grow = Math.min(1, R.grow + dt / 0.9);
    const prev = R.sweep;
    if (!reduce) R.sweep += dt * R.speed;
    if (R.mode === 'scan') {
      const p0 = norm(prev), p1 = norm(R.sweep);
      for (const it of items) {
        if (it.revealed) continue;
        const a = norm(it.ang);
        if (p0 <= p1 ? a >= p0 && a < p1 : a >= p0 || a < p1) { it.revealed = true; it.rt = t / 1000; }
      }
    }
    requestAnimationFrame(frame);
    draw(t / 1000);
  }
  requestAnimationFrame(frame);

  function hit(e) {
    const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    let best = null, bd = 26;
    for (const it of items) if (it.revealed) { const d = Math.hypot(it.x - x, it.y - y); if (d < bd) { bd = d; best = it; } }
    return best;
  }
  canvas.addEventListener('click', (e) => { const it = hit(e); if (it) { R.sel = it.f.id; onSelect && onSelect(it.f.id); } });
  canvas.addEventListener('mousemove', (e) => { const it = hit(e); R.hover = it ? it.f.id : null; canvas.style.cursor = it ? 'pointer' : 'default'; });

  return { add, reset, scan, decide, filter, select, R };
}
