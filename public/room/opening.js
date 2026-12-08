// Opening: «أفق الحسم». Paper → horizon → scattered signals converge into the decision point →
// the void cuts in at 51.34° → the horizon turns into the radar arm. ~6 s, skippable, once per session.
const PAPER = '#F3F3EF', INK = '#14161A', VOID = '#0B0C0F', AMBER = '#E2A21D', GLOW = '#FFD58A';
const cl = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sm = (a, b, t) => { const x = cl((t - a) / (b - a)); return x * x * (3 - 2 * x); };
const eio = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const eo = (x) => 1 - Math.pow(1 - x, 3);
const END = 6.2;
const GLYPHS = ['ر.س', '#', '٪', '★', '↗', '؟', '@', '١', '٥', '٩', '·', '·', '·', '◦', '◦', '—'];

function rng(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function playOpening(onDone) {
  const host = document.createElement('div');
  host.className = 'opening';
  host.innerHTML = `<canvas aria-hidden="true"></canvas>
    <div class="op-copy"><p class="op-eye mono">TAWSAM · غرفة القراءة</p><h1>نرى الإشارة.<br><b>نحسم القرار.</b></h1></div>
    <button class="op-skip" type="button">تخطٍّ ←</button>`;
  document.body.appendChild(host);
  document.body.classList.add('locked');
  const cv = host.querySelector('canvas'), g = cv.getContext('2d'), copy = host.querySelector('.op-copy');
  const D = Math.min(2, devicePixelRatio || 1);
  let W = 1, H = 1, t0 = null, done = false;
  const R = rng(7), N = innerWidth < 700 ? 54 : 96;
  const sig = Array.from({ length: N }, () => ({ x: 0.05 + R() * 0.9, y: 0.08 + R() * 0.84, d: R(), gl: GLYPHS[(R() * GLYPHS.length) | 0], s: 0.8 + R() * 0.9, layer: R() < 0.3 ? 0 : 1 }));

  function resize() { W = innerWidth; H = innerHeight; cv.width = (W * D) | 0; cv.height = (H * D) | 0; cv.style.width = W + 'px'; cv.style.height = H + 'px'; }
  resize(); addEventListener('resize', resize);
  const P = () => ({ x: W < 700 ? W * 0.5 : W * 0.42, y: H * 0.52 });
  const cutX = (y, x0) => x0 + (y - H * 0.5) * -0.8;

  function draw(t) {
    g.setTransform(D, 0, 0, D, 0, 0);
    const p = P();
    const zoom = 1.05 - 0.05 * eio(cl(t / 4));
    g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
    g.save(); g.translate(p.x, p.y); g.scale(zoom, zoom); g.translate(-p.x, -p.y);

    // void: first cut passes through the decision point (2.5 → 3.3), then floods the screen (4.6 → 5.4)
    const wp = eio(sm(2.5, 3.3, t)), flood = eio(sm(4.6, 5.4, t));
    const x0 = -W * 0.7 + (p.x + W * 0.7) * wp + W * 1.6 * flood;
    if (wp > 0) {
      g.fillStyle = VOID; g.beginPath();
      g.moveTo(-W, -H); g.lineTo(cutX(-H, x0), -H); g.lineTo(cutX(H * 2, x0), H * 2); g.lineTo(-W, H * 2); g.closePath(); g.fill();
    }
    // horizon (draws right → left), then rotates into the radar arm (4.4 → 6)
    const hp = eo(sm(0.25, 1.3, t)), rot = eio(sm(4.4, 6.0, t));
    const ang = Math.PI - rot * (Math.PI * 1.5);
    const len = W * 1.3 * hp * (1 - rot) + Math.min(W, H) * 0.34 * rot;
    const lx = rot > 0 ? p.x + Math.cos(ang) * len : W * 1.1 - W * 1.3 * hp, ly = rot > 0 ? p.y + Math.sin(ang) * len : p.y;
    const sx = rot > 0 ? p.x : W * 1.1;
    const inVoid = wp > 0.5 || flood > 0;
    g.lineWidth = rot > 0 ? 2 : 1.6; g.strokeStyle = rot > 0 ? GLOW : INK;
    g.beginPath(); g.moveTo(sx, p.y); g.lineTo(lx, ly); g.stroke();
    if (wp > 0 && rot === 0) {
      g.save(); g.beginPath(); g.moveTo(-W, -H); g.lineTo(cutX(-H, x0), -H); g.lineTo(cutX(H * 2, x0), H * 2); g.lineTo(-W, H * 2); g.clip();
      g.strokeStyle = PAPER; g.beginPath(); g.moveTo(sx, p.y); g.lineTo(lx, ly); g.stroke(); g.restore();
    }
    // radar rings bloom around the decision point as the arm forms
    if (rot > 0) {
      const rr = Math.min(W, H) * 0.34;
      g.strokeStyle = `rgba(226,162,29,${0.38 * rot})`; g.lineWidth = 1;
      for (const k of [0.33, 0.66, 1]) { g.beginPath(); g.arc(p.x, p.y, rr * k * (0.7 + 0.3 * rot), 0, Math.PI * 2); g.stroke(); }
      if ('createConicGradient' in g) {
        const cg = g.createConicGradient(ang - 1.1, p.x, p.y);
        cg.addColorStop(0, 'rgba(226,162,29,0)'); cg.addColorStop(1.1 / (Math.PI * 2), `rgba(226,162,29,${0.4 * rot})`); cg.addColorStop(1.1 / (Math.PI * 2) + 0.001, 'rgba(226,162,29,0)');
        g.fillStyle = cg; g.beginPath(); g.moveTo(p.x, p.y); g.arc(p.x, p.y, rr, ang - 1.1, ang); g.closePath(); g.fill();
      }
    }
    // signals: appear (0.1 → 1.2), converge (1.3 → 2.6)
    const conv = sm(1.3, 2.6, t);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const s of sig) {
      const ap = sm(0.1 + s.d * 0.6, 0.5 + s.d * 0.6, t);
      if (ap <= 0) continue;
      const bx = s.x * W, by = s.y * H, k = Math.pow(cl((conv - s.d * 0.25) / 0.75), 2.2);
      const x = bx + (p.x - bx) * k, y = by + (p.y - by) * k;
      if (k > 0.02 && k < 0.98) { g.strokeStyle = 'rgba(20,22,26,.16)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (bx - x) * 0.15, y + (by - y) * 0.15); g.stroke(); }
      const a = ap * (1 - sm(0.9, 1, k)) * (s.layer ? 1 : 0.5);
      if (a <= 0) continue;
      g.globalAlpha = a; g.fillStyle = k > 0.55 ? AMBER : INK;
      g.font = `${Math.round(13 * s.s * (1 - k * 0.6))}px "IBM Plex Mono","Readex Pro",monospace`;
      g.fillText(s.gl, x, y); g.globalAlpha = 1;
    }
    // decision point
    const dpA = sm(0.9, 1.4, t), pulse = sm(2.5, 3.4, t);
    if (dpA > 0) {
      const gr = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, 110 + pulse * 40);
      gr.addColorStop(0, `rgba(255,213,138,${0.85 * dpA})`); gr.addColorStop(0.25, `rgba(226,162,29,${0.35 * dpA})`); gr.addColorStop(1, 'rgba(226,162,29,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(p.x, p.y, 150 + pulse * 40, 0, Math.PI * 2); g.fill();
      g.fillStyle = AMBER; g.beginPath(); g.arc(p.x, p.y, 6 + 3 * conv, 0, Math.PI * 2); g.fill();
      if (pulse > 0 && pulse < 1) { g.strokeStyle = `rgba(226,162,29,${1 - pulse})`; g.lineWidth = 1.5; g.beginPath(); g.arc(p.x, p.y, 12 + pulse * 180, 0, Math.PI * 2); g.stroke(); }
    }
    g.restore();
    // wordmark on the void side
    const wa = sm(3.0, 4.0, t) * (1 - sm(5.4, 6.0, t));
    if (wa > 0) {
      g.save(); g.globalAlpha = wa; g.fillStyle = PAPER;
      g.font = `600 ${W < 700 ? 44 : 64}px "Readex Pro","IBM Plex Sans Arabic",sans-serif`; g.textAlign = 'center';
      const wx = W < 700 ? W / 2 : p.x - W * 0.2, wy = W < 700 ? H * 0.22 : p.y - H * 0.14;
      g.fillText('توسام', wx, wy + (1 - eo(wa)) * 18);
      g.fillStyle = AMBER; g.beginPath(); g.arc(wx - (W < 700 ? 68 : 98), wy - 10, 6, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    const ca = sm(3.6, 4.4, t) * (1 - sm(5.2, 5.8, t));
    copy.style.opacity = ca; copy.style.transform = `translateY(${(1 - eo(ca)) * 12}px)`;
    copy.classList.toggle('dark', inVoid && flood > 0.4);
  }

  function finish() {
    if (done) return; done = true;
    host.classList.add('out');
    document.body.classList.remove('locked');
    setTimeout(() => { host.remove(); removeEventListener('resize', resize); }, 700);
    try { sessionStorage.setItem('tw-opening', '1'); } catch { /* storage may be blocked */ }
    onDone && onDone();
  }
  host.querySelector('.op-skip').addEventListener('click', finish);
  addEventListener('keydown', function k(e) { if (e.key === 'Escape') { finish(); removeEventListener('keydown', k); } });

  function frame(ts) {
    if (done) return;
    if (t0 == null) t0 = ts;
    const t = (ts - t0) / 1000;
    draw(t);
    if (t >= END) finish(); else requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

export function shouldPlayOpening() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (/^(?:\/room)?\/r\//.test(location.pathname)) return false;
  try { return !sessionStorage.getItem('tw-opening') || new URLSearchParams(location.search).has('intro'); } catch { return true; }
}
