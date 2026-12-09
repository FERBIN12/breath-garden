import test from 'node:test'; import assert from 'node:assert/strict';
import { normalize, Pacer, BreathDetector, syncScore, followMeRate, Garden } from '../src/core.mjs';

function breathe(det, bpm, seconds, { noise = 0.1, fps = 30, inFrac = 0.4 } = {}) {
  let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const p = new Pacer(bpm, inFrac), got = [];
  for (let i = 0; i < seconds * fps; i++) { const t = i / fps; const b = det.push(t, p.level(t) + (rnd() - 0.5) * noise); if (b) got.push(b); }
  return got;
}

test('normalize: empty and partial messages', () => {
  assert.deepEqual(normalize(null).trace, []);
  const n = normalize({ breathing: { upperTrace: [{ timestamp: 2e6, value: 0.5 }], rate: [{ value: 7.5, stable: true }] },
                        cardio: { pulseRate: [{ value: 64, stable: false }] } });
  assert.deepEqual(n.trace, [{ t: 2, v: 0.5 }]);
  assert.equal(n.breathRate, 7.5); assert.equal(n.breathStable, true); assert.equal(n.pulseRate, 64); assert.equal(n.pulseStable, false);
});

test('pacer: 6/min is a 10 s cycle, 4 s inhale', () => {
  const p = new Pacer(6, 0.4);
  assert.equal(p.period, 10); assert.ok(p.inhaling(1)); assert.ok(!p.inhaling(5));
  assert.ok(Math.abs(p.level(4) - 1) < 1e-9); assert.ok(p.level(0) < 1e-9);
});

for (const bpm of [5, 6, 10, 15]) test(`detector counts breaths at ${bpm}/min with noise`, () => {
  const got = breathe(new BreathDetector(), bpm, 120);
  const expected = 120 * bpm / 60;
  assert.ok(Math.abs(got.length - expected) <= 2, `got ${got.length} expected ~${expected}`);
  const mean = got.slice(1).reduce((a, b) => a + b.duration, 0) / (got.length - 1);
  assert.ok(Math.abs(mean - 60 / bpm) < 0.15 * 60 / bpm, `mean ${mean}`);
});

test('detector ignores repeated or out-of-order timestamps', () => {
  const d = new BreathDetector(); d.push(1, 0); assert.equal(d.push(1, 5), null); assert.equal(d.push(0.5, 5), null);
});

test('sync score: on-pacer breath scores high, fast breath low', () => {
  const p = new Pacer(6, 0.4);
  assert.ok(syncScore({ duration: 10, inhale: 4 }, p) >= 0.95);
  assert.ok(syncScore({ duration: 4, inhale: 2 }, p) < 0.2);
});

test('follow-me pacing steps down to target and never below', () => {
  assert.equal(followMeRate(12, 6, 0), 12); assert.equal(followMeRate(12, 6, 2.5), 10); assert.equal(followMeRate(12, 6, 20), 6);
  assert.equal(followMeRate(null, 6, 3), 6);
});

test('garden: good breaths bloom flowers, streak tracked', () => {
  const g = new Garden(); let blooms = 0;
  for (let i = 0; i < 10; i++) if (g.addBreath(0.9).bloomed) blooms++;
  assert.ok(blooms >= 4, `blooms ${blooms}`); assert.equal(g.summary().bestStreak, 10);
  g.addBreath(0.1); assert.equal(g.streak, 0);
});

test('end to end: a player following the pacer fills the garden faster than one breathing fast', () => {
  const run = (bpm) => { const p = new Pacer(6, 0.4), g = new Garden();
    for (const b of breathe(new BreathDetector(), bpm, 180, { inFrac: 0.4 })) g.addBreath(syncScore(b, p)); return g.summary().flowers; };
  assert.ok(run(6) > run(12) + 3, `${run(6)} vs ${run(12)}`);
});
