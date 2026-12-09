import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http';
import { server, stopAll, currentSource } from '../src/server.mjs';

test('replay mode streams metrics over SSE without any camera', async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port; const events = [];
  const req = http.get(`http://127.0.0.1:${port}/events`, res => {
    res.setEncoding('utf8'); res.on('data', d => { for (const m of d.matchAll(/event: (\w+)\ndata: (.*)\n/g)) events.push([m[1], JSON.parse(m[2])]); });
  });
  await new Promise(r => setTimeout(r, 200));
  await fetch(`http://127.0.0.1:${port}/start-replay`, { method: 'POST' });
  await new Promise(r => setTimeout(r, 3500));
  const metrics = events.filter(e => e[0] === 'metrics');
  assert.ok(events.some(e => e[0] === 'source' && e[1].source === 'replay' && e[1].meta.synthetic));
  assert.ok(metrics.length >= 2, `metrics ${metrics.length}`);
  assert.ok(metrics[0][1].trace.length === 30);
  const page = await (await fetch(`http://127.0.0.1:${port}/`)).text(); assert.match(page, /Breath Garden/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/../src/server.mjs`)).status, 404);
  assert.equal(currentSource(), 'replay');
  req.destroy(); await new Promise(r => setTimeout(r, 2200));
  assert.equal(currentSource(), 'idle', 'closing the page must stop the session');
  await stopAll(); await new Promise(r => server.close(r));
});
