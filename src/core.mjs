// Breath Garden core logic: pure functions, no SDK, no DOM. Shared by the Node server (tests) and the browser game.

/** Normalize a decoded SmartSpectra Metrics message into plain numbers the game uses. */
export function normalize(m) {
  const out = { trace: [], breathRate: null, breathStable: false, pulseRate: null, pulseStable: false };
  if (!m) return out;
  const b = m.breathing || {};
  for (const s of b.upperTrace || []) {
    if (s && s.value != null && s.timestamp != null) out.trace.push({ t: Number(s.timestamp) / 1e6, v: Number(s.value) });
  }
  const last = a => (a && a.length ? a[a.length - 1] : null);
  const br = last(b.rate);
  if (br && br.value != null) { out.breathRate = Number(br.value); out.breathStable = !!br.stable; }
  const c = m.cardio || {};
  const hr = last(c.pulseRate) || last((c.pulse || m.pulse || {}).rate);
  if (hr && hr.value != null) { out.pulseRate = Number(hr.value); out.pulseStable = !!hr.stable; }
  return out;
}

/** Breathing pacer: inhale for inFrac of each cycle, exhale the rest. level(t) is 0 (empty) .. 1 (full). */
export class Pacer {
  constructor(breathsPerMin = 6, inFrac = 0.4) { this.set(breathsPerMin, inFrac); }
  set(bpm, inFrac = this.inFrac ?? 0.4) { this.bpm = bpm; this.period = 60 / bpm; this.inFrac = inFrac; }
  phase(t) { return ((t % this.period) + this.period) % this.period / this.period; }
  inhaling(t) { return this.phase(t) < this.inFrac; }
  level(t) {
    const ph = this.phase(t);
    const x = ph < this.inFrac ? ph / this.inFrac : 1 - (ph - this.inFrac) / (1 - this.inFrac);
    return 0.5 - 0.5 * Math.cos(Math.PI * x); // eased
  }
}

/**
 * Streaming breath detector on the chest trace. Smooths with an EMA, tracks a running range, and
 * uses hysteresis (fraction of the range) to find troughs and peaks. A breath = trough -> peak -> trough.
 */
export class BreathDetector {
  constructor({ alpha = 0.25, hyst = 0.3, minBreathS = 1.5, maxBreathS = 30, rangeDecay = 0.997 } = {}) {
    Object.assign(this, { alpha, hyst, minBreathS, maxBreathS, rangeDecay });
    this.s = null; this.lo = null; this.hi = null; this.state = 'seek';
    this.ext = null; this.lastTrough = null; this.lastPeak = null; this.lastT = null;
  }
  /** Push one sample; returns a breath {start, peak, end, duration, inhale, exhale} when one completes, else null. */
  push(t, v) {
    if (this.lastT != null && t <= this.lastT) return null; // drop repeats / out of order
    this.lastT = t;
    this.s = this.s == null ? v : this.s + this.alpha * (v - this.s);
    const s = this.s;
    if (this.lo == null) { this.lo = this.hi = s; }
    const mid = (this.lo + this.hi) / 2;
    this.lo = Math.min(s, mid - (mid - this.lo) * this.rangeDecay);
    this.hi = Math.max(s, mid + (this.hi - mid) * this.rangeDecay);
    const range = this.hi - this.lo;
    if (range <= 1e-9) return null;
    const h = this.hyst * range;
    let done = null;
    if (this.state === 'seek') {
      this.ext = { t, v: s }; this.state = 'falling';
    } else if (this.state === 'falling') {          // looking for a trough
      if (s < this.ext.v) this.ext = { t, v: s };
      else if (s > this.ext.v + h) {
        const trough = this.ext.t;
        if (this.lastTrough != null && this.lastPeak != null && this.lastPeak > this.lastTrough) {
          const duration = trough - this.lastTrough;
          if (duration >= this.minBreathS && duration <= this.maxBreathS) {
            done = { start: this.lastTrough, peak: this.lastPeak, end: trough, duration,
                     inhale: this.lastPeak - this.lastTrough, exhale: trough - this.lastPeak };
          }
        }
        this.lastTrough = trough; this.state = 'rising'; this.ext = { t, v: s };
      }
    } else {                                         // rising: looking for a peak
      if (s > this.ext.v) this.ext = { t, v: s };
      else if (s < this.ext.v - h) { this.lastPeak = this.ext.t; this.state = 'falling'; this.ext = { t, v: s }; }
    }
    return done;
  }
  /** Live chest level 0..1 for drawing (relative to the running range). */
  level() { const r = this.hi - this.lo; return r > 1e-9 ? Math.min(1, Math.max(0, (this.s - this.lo) / r)) : 0.5; }
}

/** How well one breath followed the pacer, 0..1: cycle length match, scaled 70..100% by inhale share match. */
export function syncScore(breath, pacer) {
  const lenErr = Math.abs(breath.duration - pacer.period) / pacer.period;
  const lenScore = Math.max(0, 1 - lenErr * 2);           // 50% off -> 0
  const share = breath.inhale / breath.duration;
  const shareScore = Math.max(0, 1 - Math.abs(share - pacer.inFrac) * 2.5);
  return Math.round(lenScore * (0.7 + 0.3 * shareScore) * 100) / 100;
}

/** "Follow me" pacing: start at the player's own rate, slow by stepPerMin each minute, never below target. */
export function followMeRate(startRate, target, minutesElapsed, stepPerMin = 1) {
  if (startRate == null || !isFinite(startRate)) return target;
  const r = Math.max(target, Math.min(startRate, 20) - stepPerMin * Math.floor(minutesElapsed));
  return Math.round(r * 2) / 2;
}

/** Garden: each breath grows the current bud by its sync score; at 1.0 it blooms and a new bud starts. */
export class Garden {
  constructor() { this.flowers = []; this.bud = 0; this.breaths = 0; this.inRhythm = 0; this.streak = 0; this.bestStreak = 0; }
  addBreath(score) {
    this.breaths++;
    const good = score >= 0.6;
    if (good) { this.inRhythm++; this.streak++; this.bestStreak = Math.max(this.bestStreak, this.streak); } else this.streak = 0;
    this.bud += score * (good ? 0.5 : 0.25) * (1 + Math.min(this.streak, 4) * 0.25);
    let bloomed = null;
    if (this.bud >= 1) {
      bloomed = { kind: score >= 0.85 ? 'lotus' : score >= 0.6 ? 'tulip' : 'daisy', at: this.breaths, hue: (this.flowers.length * 47) % 360 };
      this.flowers.push(bloomed); this.bud = 0;
    }
    return { good, bloomed, bud: this.bud };
  }
  summary() { return { breaths: this.breaths, inRhythm: this.inRhythm, flowers: this.flowers.length, bestStreak: this.bestStreak }; }
}

/** Plain-language hint for a SmartSpectra validation code (subset), so the player knows how to fix framing. */
export const HINTS = {
  0: null, 1: 'No face found: sit in front of the camera', 2: 'More than one face: only one person at a time',
  3: 'Move to the centre of the frame', 5: 'Too dark: add some light in front of you', 6: 'Too bright: turn away from the light',
  7: 'Show your shoulders and chest', 10: 'Camera is adjusting, hold still', 11: 'Frame rate too low',
  12: 'Hold still for a moment', 13: 'Move back a little', 14: 'Move a little closer', 15: 'Lower the camera or sit up',
  16: 'Raise the camera a little', 17: 'Face the screen',
};
