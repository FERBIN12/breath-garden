// Breath Garden browser game. Live signals arrive from the local server (SmartSpectra SDK) over Server-Sent Events.
import { Pacer, BreathDetector, syncScore, followMeRate, Garden, HINTS } from '/core.mjs';

const $ = id => document.getElementById(id);
const cv = $('garden'), cx = cv.getContext('2d');
let W = 0, H = 0, DPR = 1;
function resize() { DPR = Math.min(2, window.devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = W * DPR; cv.height = H * DPR; cx.setTransform(DPR, 0, 0, DPR, 0, 0); }
addEventListener('resize', resize); resize();

const calmPref = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (calmPref) $('calm').checked = true;

// ---------- state ----------
let es = null, playing = false, mode = 'follow', startRate = null, t0 = 0;
let pacer = new Pacer(6, 0.4), pacerPhase = 0, det = new BreathDetector(), garden = new Garden();
let trace = [], lastBreathRate = null, breathStable = false, pulse = null, pulseStable = false, hintCode = null;
let floaters = [], blooms = [], lastFrame = performance.now();
const stars = Array.from({ length: 140 }, () => ({ x: Math.random(), y: Math.random() * 0.6, r: Math.random() * 1.3 + 0.2, p: Math.random() * 6.28 }));
const flies = Array.from({ length: 22 }, () => ({ x: Math.random(), y: 0.55 + Math.random() * 0.3, vx: (Math.random() - 0.5) * 0.01, vy: (Math.random() - 0.5) * 0.006, off: Math.random() * 0.25 }));

function reset() {
  mode = $('rate').value; startRate = null; pacerPhase = 0; t0 = performance.now() / 1000;
  pacer = new Pacer(mode === 'follow' ? 8 : Number(mode), 0.4);
  det = new BreathDetector(); garden = new Garden(); trace = []; floaters = []; blooms = [];
  lastBreathRate = null; breathStable = false; pulse = null; pulseStable = false; hintCode = null;
}

// ---------- signals ----------
function connect() {
  if (es) es.close();
  es = new EventSource('/events');
  es.addEventListener('metrics', e => onMetrics(JSON.parse(e.data)));
  es.addEventListener('validation', e => { const d = JSON.parse(e.data); hintCode = d.code; });
  es.addEventListener('problem', e => { const d = JSON.parse(e.data); showHint(d.msg || 'Problem with the camera'); });
  es.addEventListener('source', e => {
    const d = JSON.parse(e.data);
    if (d.source === 'replay') $('src').textContent = 'Demo: synthetic breathing (no real person)';
    if (d.source === 'camera') $('src').textContent = 'Live: SmartSpectra on your camera';
    if (d.source === 'ended' && playing) finish();
  });
}

function onMetrics(m) {
  for (const s of m.trace || []) {
    trace.push(s);
    const b = det.push(s.t, s.v);
    if (b) onBreath(b);
  }
  const cut = (trace.length ? trace[trace.length - 1].t : 0) - 30;
  while (trace.length && trace[0].t < cut) trace.shift();
  if (m.breathRate != null) { lastBreathRate = m.breathRate; breathStable = m.breathStable; if (mode === 'follow' && startRate == null && m.breathStable) startRate = m.breathRate; }
  if (m.pulseRate != null) { pulse = m.pulseRate; pulseStable = m.pulseStable; }
}

function onBreath(b) {
  const score = syncScore(b, pacer);
  const r = garden.addBreath(score);
  let msg;
  if (r.good) msg = score >= 0.85 ? 'beautiful' : 'in rhythm';
  else msg = b.duration < pacer.period ? 'a little slower' : 'a little quicker';
  floaters.push({ text: msg, born: performance.now(), good: r.good });
  if (r.bloomed) blooms.push({ ...r.bloomed, born: performance.now(), x: flowerX(garden.flowers.length - 1) });
}

function flowerX(i) { const cols = 14; const row = Math.floor(i / cols); return 0.08 + ((i % cols) + (row % 2) * 0.5) * (0.84 / cols); }
function flowerY(i) { return 0.9 - Math.floor(i / 14) * 0.06; }

function showHint(text) { const h = $('hint'); if (!text) { h.hidden = true; return; } h.textContent = text; h.hidden = false; }

// ---------- drawing ----------
function draw(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
  const calm = $('calm').checked;
  const elapsedMin = (now / 1000 - t0) / 60;
  if (playing && mode === 'follow') { const r = followMeRate(startRate ?? 8, 6, elapsedMin); if (r !== pacer.bpm) pacer.set(r); }
  if (playing) pacerPhase = (pacerPhase + dt / pacer.period) % 1;
  const inh = pacerPhase < pacer.inFrac;
  const x = inh ? pacerPhase / pacer.inFrac : 1 - (pacerPhase - pacer.inFrac) / (1 - pacer.inFrac);
  const level = 0.5 - 0.5 * Math.cos(Math.PI * x);

  // sky
  const g = cx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#070d22'); g.addColorStop(0.55, '#1a2350'); g.addColorStop(1, '#2b2a4a');
  cx.fillStyle = g; cx.fillRect(0, 0, W, H);
  for (const s of stars) { const a = calm ? 0.6 : 0.4 + 0.4 * Math.sin(now / 900 + s.p); cx.fillStyle = `rgba(255,248,230,${a})`; cx.beginPath(); cx.arc(s.x * W, s.y * H, s.r, 0, 6.28); cx.fill(); }
  // hills + ground
  cx.fillStyle = '#18233f'; cx.beginPath(); cx.moveTo(0, H * 0.7);
  for (let i = 0; i <= 20; i++) cx.lineTo(i / 20 * W, H * (0.66 + 0.04 * Math.sin(i * 1.3)));
  cx.lineTo(W, H); cx.lineTo(0, H); cx.fill();
  const gg = cx.createLinearGradient(0, H * 0.78, 0, H); gg.addColorStop(0, '#1d3b2e'); gg.addColorStop(1, '#0d1f18');
  cx.fillStyle = gg; cx.fillRect(0, H * 0.8, W, H * 0.2);

  // pacer orb (gold) and your live chest level (teal ring)
  const ox = W / 2, oy = H * 0.42, r0 = Math.min(W, H) * 0.07, amp = Math.min(W, H) * 0.11;
  const R = r0 + amp * level;
  const glow = cx.createRadialGradient(ox, oy, R * 0.2, ox, oy, R * 1.9);
  glow.addColorStop(0, 'rgba(255,224,150,0.95)'); glow.addColorStop(0.45, 'rgba(242,200,107,0.35)'); glow.addColorStop(1, 'rgba(242,200,107,0)');
  cx.fillStyle = glow; cx.beginPath(); cx.arc(ox, oy, R * 1.9, 0, 6.28); cx.fill();
  if (trace.length > 5) {
    const you = r0 + amp * det.level();
    cx.strokeStyle = 'rgba(120,230,210,0.9)'; cx.lineWidth = 4; cx.setLineDash([10, 8]);
    cx.beginPath(); cx.arc(ox, oy, you, 0, 6.28); cx.stroke(); cx.setLineDash([]);
  }
  $('cue').textContent = playing ? (inh ? 'Breathe in' : 'Breathe out') : '';

  // live chest trace as a vine over the last 30 s
  if (trace.length > 2) {
    const tEnd = trace[trace.length - 1].t, lo = det.lo, hi = det.hi, span = (hi - lo) || 1;
    cx.strokeStyle = 'rgba(110,200,120,0.85)'; cx.lineWidth = 3; cx.beginPath();
    trace.forEach((s, i) => {
      const px = W * (0.05 + 0.9 * (1 - (tEnd - s.t) / 30)), py = H * (0.74 - 0.08 * ((s.v - lo) / span));
      i ? cx.lineTo(px, py) : cx.moveTo(px, py);
    });
    cx.stroke();
  }

  // flowers
  garden.flowers.forEach((f, i) => {
    const b = blooms.find(bb => bb.at === f.at); const grow = b ? Math.min(1, (now - b.born) / 1800) : 1;
    drawFlower(W * flowerX(i), H * flowerY(i), f, grow, calm ? 0 : Math.sin(now / 1400 + i) * 0.05);
  });
  // the bud that is growing now
  if (playing) { const i = garden.flowers.length; drawBud(W * flowerX(i), H * flowerY(i), garden.bud); }

  // fireflies blink together at your pulse tempo (slowed x0.5 if calm)
  const hz = pulse ? pulse / 60 * (calm ? 0.5 : 1) : 0.3;
  for (const f of flies) {
    if (!calm) { f.x += f.vx * dt; f.y += f.vy * dt; if (f.x < 0 || f.x > 1) f.vx *= -1; if (f.y < 0.5 || f.y > 0.9) f.vy *= -1; }
    const ph = ((now / 1000) * hz + f.off) % 1; const a = Math.pow(Math.max(0, 1 - ph * 3), 2);
    const fx = f.x * W, fy = f.y * H, fr = 3 + 9 * a; const fg = cx.createRadialGradient(fx, fy, 0, fx, fy, fr * 2.5);
    fg.addColorStop(0, `rgba(240,255,150,${0.35 + 0.65 * a})`); fg.addColorStop(1, 'rgba(240,255,150,0)');
    cx.fillStyle = fg; cx.beginPath(); cx.arc(fx, fy, fr * 2.5, 0, 6.28); cx.fill();
  }

  // feedback words float up from the orb
  floaters = floaters.filter(f => now - f.born < 2200);
  for (const f of floaters) { const k = (now - f.born) / 2200; cx.globalAlpha = 1 - k; cx.fillStyle = f.good ? '#ffe7a8' : '#cfe0ff';
    cx.font = '600 26px "Segoe UI", system-ui, sans-serif'; cx.textAlign = 'center'; cx.fillText(f.text, ox, oy - R * 1.2 - 40 * k); cx.globalAlpha = 1; }

  // HUD numbers
  if (playing) {
    const s = garden.summary();
    $('s-flowers').textContent = s.flowers; $('s-rhythm').textContent = `${s.inRhythm} / ${s.breaths}`;
    $('s-br').textContent = lastBreathRate == null ? 'reading...' : `${lastBreathRate.toFixed(1)} /min${breathStable ? '' : ' (settling)'}`;
    $('s-guide').textContent = `${pacer.bpm} /min`;
    $('s-hr').textContent = pulse == null ? 'reading...' : `${Math.round(pulse)} bpm${pulseStable ? '' : ' (settling)'}`;
    showHint(HINTS[hintCode] || null);
  }
  requestAnimationFrame(draw);
}

function drawFlower(x, y, f, grow, sway) {
  const stem = 70 * grow; cx.strokeStyle = '#3f8f52'; cx.lineWidth = 3; cx.beginPath(); cx.moveTo(x, y); cx.quadraticCurveTo(x + sway * 60, y - stem * 0.5, x + sway * 80, y - stem); cx.stroke();
  const hx = x + sway * 80, hy = y - stem, n = f.kind === 'lotus' ? 10 : f.kind === 'tulip' ? 6 : 12, pr = (f.kind === 'lotus' ? 26 : 20) * grow;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * 6.28 + (f.kind === 'tulip' ? -1.57 : 0);
    cx.fillStyle = `hsla(${f.hue},${f.kind === 'daisy' ? 30 : 75}%,${f.kind === 'daisy' ? 88 : 68}%,0.95)`;
    cx.beginPath(); cx.ellipse(hx + Math.cos(a) * pr * 0.7, hy + Math.sin(a) * pr * 0.7, pr * 0.65, pr * 0.3, a, 0, 6.28); cx.fill();
  }
  cx.fillStyle = '#ffd35c'; cx.beginPath(); cx.arc(hx, hy, 6 * grow + 1, 0, 6.28); cx.fill();
}
function drawBud(x, y, amt) {
  cx.strokeStyle = 'rgba(80,160,95,0.8)'; cx.lineWidth = 2; cx.beginPath(); cx.moveTo(x, y); cx.lineTo(x, y - 10 - 30 * amt); cx.stroke();
  cx.fillStyle = `rgba(200,240,190,${0.4 + 0.5 * amt})`; cx.beginPath(); cx.ellipse(x, y - 12 - 30 * amt, 4 + 4 * amt, 6 + 6 * amt, 0, 0, 6.28); cx.fill();
}

// ---------- flow ----------
async function begin(which) {
  reset(); connect(); playing = true;
  $('consent').hidden = true; $('summary').hidden = true; $('hud').hidden = false;
  await fetch(which === 'camera' ? '/start-camera' : '/start-replay', { method: 'POST' });
  $('stop').focus();
}
async function finish() {
  if (!playing) return; playing = false;
  await fetch('/stop', { method: 'POST' }).catch(() => {});
  const s = garden.summary();
  $('sum-text').textContent = s.breaths
    ? `You took ${s.breaths} breaths, ${s.inRhythm} of them in rhythm with the orb, and grew ${s.flowers} flower${s.flowers === 1 ? '' : 's'}. Longest calm streak: ${s.bestStreak} breaths. Nothing was saved; the camera is off.`
    : 'No breaths were picked up this time. Sit facing the camera with your shoulders in view and good light in front of you. The camera is off.';
  $('hud').hidden = true; $('summary').hidden = false; $('again').focus();
}
$('go-camera').onclick = () => begin('camera');
$('go-replay').onclick = () => begin('replay');
$('stop').onclick = finish;
$('again').onclick = () => { $('summary').hidden = true; $('consent').hidden = false; $('go-camera').focus(); };
addEventListener('keydown', e => { if (e.key === 'Escape' && playing) finish(); });
requestAnimationFrame(draw);
