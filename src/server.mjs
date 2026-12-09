// Breath Garden local server: serves the game, runs the SmartSpectra SDK on the local camera ONLY after the
// player presses "Start camera" on the consent screen, and streams normalized metrics to the page over SSE.
// Nothing is written to disk unless you pass --record (metrics numbers only, never video).
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize } from './core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const PORT = Number(opt('--port', process.env.PORT || 5177));
const RECORD = args.includes('--record');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };

const clients = new Set();
function send(ev, data) { const s = `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(s); }

let sdk = null, replayTimer = null, recordStream = null, source = 'idle';

function apiKey() {
  if (process.env.PRESAGE_API_KEY) return process.env.PRESAGE_API_KEY.trim();
  const f = path.join(os.homedir(), '.config/breath-garden/api_key');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '';
}

async function startCamera() {
  await stopAll();
  const key = apiKey();
  if (!key) { send('problem', { msg: 'No Presage API key: set PRESAGE_API_KEY (see README).' }); return; }
  const { SmartSpectraSDK, CameraSelection, breathingMetrics, cardioMetrics, decodeMetrics } = await import('@smartspectra/node-sdk');
  // Telemetry (session summaries + readiness reports) defaults to ON in the SDK; Breath Garden turns it off.
  sdk = new SmartSpectraSDK({ apiKey: key, requestedMetrics: [...breathingMetrics, ...cardioMetrics], enableTelemetry: false });
  sdk.on('validationStatus', (code, ts, hint) => send('validation', { code, hint }));
  sdk.on('processingStatus', s => send('status', { status: String(s) }));
  sdk.on('error', (code, message, retryable) => send('problem', { code, msg: String(message), retryable }));
  sdk.on('metrics', (buf, ts) => {
    const n = normalize(decodeMetrics(buf));
    send('metrics', n);
    if (recordStream) recordStream.write(JSON.stringify(n) + '\n');
  });
  if (RECORD) {
    fs.mkdirSync(path.join(ROOT, 'sessions'), { recursive: true });
    recordStream = fs.createWriteStream(path.join(ROOT, 'sessions', `session_${Date.now()}.jsonl`));
  }
  sdk.useCamera(CameraSelection.default);
  sdk.start();
  source = 'camera'; send('source', { source });
}

function startReplay(file) {
  stopAll();
  const p = path.resolve(ROOT, 'replays', path.basename(file || 'synthetic_demo.jsonl'));
  if (!fs.existsSync(p)) { send('problem', { msg: `replay not found: ${path.basename(p)}` }); return; }
  const lines = fs.readFileSync(p, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const meta = lines[0].meta ? lines.shift().meta : {};
  // Re-time samples so the replay plays at real speed from "now".
  const t0 = lines.find(l => l.trace && l.trace.length)?.trace[0].t ?? 0, wall0 = Date.now() / 1000;
  let i = 0;
  source = 'replay'; send('source', { source, meta });
  replayTimer = setInterval(() => {
    const now = Date.now() / 1000 - wall0;
    while (i < lines.length) {
      const l = lines[i]; const lt = (l.trace && l.trace.length ? l.trace[l.trace.length - 1].t : l.t ?? 0) - t0;
      if (lt > now) break;
      if (l.validation != null) send('validation', { code: l.validation, hint: '' });
      else send('metrics', { ...l, trace: (l.trace || []).map(s => ({ t: s.t - t0 + wall0, v: s.v })) });
      i++;
    }
    if (i >= lines.length) { stopAll(); send('source', { source: 'ended' }); }
  }, 50);
}

async function stopAll() {
  if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
  if (sdk) { const s = sdk; sdk = null; try { await s.stopAsync(); await s.destroy(); } catch (e) { /* already stopped */ } }
  if (recordStream) { recordStream.end(); recordStream = null; }
  if (source !== 'idle') { source = 'idle'; send('source', { source }); }
}

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`event: source\ndata: ${JSON.stringify({ source })}\n\n`);
    clients.add(res);
    req.on('close', () => {
      clients.delete(res);
      // Page closed: turn the camera (or replay) off, so the camera never runs without the game open.
      setTimeout(() => { if (clients.size === 0) stopAll(); }, 1500);
    });
    return;
  }
  if (req.method === 'POST') {
    if (url.pathname === '/start-camera') await startCamera();
    else if (url.pathname === '/start-replay') startReplay(url.searchParams.get('file'));
    else if (url.pathname === '/stop') await stopAll();
    else { res.writeHead(404); res.end(); return; }
    res.writeHead(204); res.end(); return;
  }
  let f = url.pathname === '/' ? '/index.html' : url.pathname;
  const base = f.startsWith('/core.mjs') ? path.join(ROOT, 'src') : path.join(ROOT, 'public');
  const p = path.join(base, path.normalize(f).replace(/^(\.\.[/\\])+/, ''));
  if (!p.startsWith(base) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, '127.0.0.1', () => console.log(`Breath Garden: http://127.0.0.1:${PORT}  (camera starts only from the consent screen)`));
  process.on('SIGINT', async () => { await stopAll(); process.exit(0); });
}
export { stopAll, startReplay };
export const currentSource = () => source;
