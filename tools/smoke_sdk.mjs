// Smoke test: SDK loads on Linux, API key accepted, custom-input frames flow, events arrive. No camera used.
import fs from 'node:fs'; import os from 'node:os';
import { SmartSpectraSDK, FrameTransform, PixelFormat, breathingMetrics, cardioMetrics } from '@smartspectra/node-sdk';
const apiKey = process.env.PRESAGE_API_KEY || fs.readFileSync(os.homedir() + '/.config/breath-garden/api_key', 'utf8').trim();
const sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: [...breathingMetrics, ...cardioMetrics] });
const seen = { status: [], validation: new Set(), errors: [], metrics: 0 };
sdk.on('processingStatus', s => seen.status.push(String(s)));
sdk.on('validationStatus', (c, ts, h) => seen.validation.add(`${c}:${h}`));
sdk.on('metrics', () => seen.metrics++);
sdk.on('error', (c, m, r) => seen.errors.push(`${c} ${m} retry=${r}`));
sdk.useCustomInput(FrameTransform.kNone);
sdk.start();
const W = 640, H = 480, buf = Buffer.alloc(W * H * 3);
const t0 = Date.now() * 1000;
for (let i = 0; i < 150; i++) {
  for (let j = 0; j < buf.length; j++) buf[j] = 100 + ((j * 7 + i * 13) % 40);
  sdk.sendFrame(buf, W, H, W * 3, PixelFormat.kRGB, t0 + i * 33333);
  await new Promise(r => setTimeout(r, 33));
}
await new Promise(r => setTimeout(r, 2000));
await sdk.stopAsync(); await sdk.destroy();
console.log(JSON.stringify({ status: [...new Set(seen.status)], validation: [...seen.validation], errors: seen.errors, metrics: seen.metrics }, null, 1));
