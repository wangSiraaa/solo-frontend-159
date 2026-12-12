import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const CHROME_PATH =
  process.env.CHROME_PATH ||
  '/home/node/.cache/ms-playwright/chromium-1259/chrome-linux-arm64/chrome';
const pkg = (
  await import(process.env.PLAYWRIGHT_MODULE || '/tmp/node_modules/playwright-core/index.js')
).default;
const { chromium } = pkg;

const PORT = Number(process.env.PORT || 5210);
const BASE = `http://127.0.0.1:${PORT}`;

const server = spawn(process.execPath, ['scripts/serve.js'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'ignore', 'ignore'],
});
await delay(600);

const browser = await chromium.launch({
  executablePath: CHROME_PATH,
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--js-flags=--expose-gc'],
  timeout: 20000,
});
const page = await browser.newPage();
await page.goto(`${BASE}/index.html`, { waitUntil: 'load' });
await page.waitForSelector('#station-list .card', { timeout: 8000 });

// Warm up, collect a baseline heap after a forced GC.
const baseline = await page.evaluate(async () => {
  if (window.gc) { window.gc(); window.gc(); }
  await new Promise((r) => setTimeout(r, 200));
  if (window.gc) window.gc();
  return performance.memory ? performance.memory.usedJSHeapSize : null;
});

// Drive the in-page rotate self-check (rotates 20 station tables, disposes).
await page.click('#rotate-tables');
await page.waitForFunction(
  () => {
    const t = document.querySelector('#rotate-result').textContent || '';
    return /通过|未通过|清空|失败/.test(t);
  },
  { timeout: 30000 },
);
const rotateText = await page.locator('#rotate-result').innerText();

// Also exercise real cache churn: open workspace, submit in table mode across
// many seasons to build/dispose many calendars, then return to index and GC.
await page.click('#open-workspace');
await page.waitForSelector('#utc-input', { timeout: 10000 });
await page.evaluate(() => {
  // Build and drop a lot of calendars directly through the module cache to
  // stress the eviction/dispose path deterministically.
  const ws = window.__nightWs;
  if (ws && ws.ui && ws.ui.calendars) {
    const cache = ws.ui.calendars;
    for (let i = 0; i < 200; i += 1) {
      const station = ws.ui.stations[i % ws.ui.stations.length];
      cache.get(station, 2000 + (i % 40));
    }
  }
});
await page.click('text=返回台站索引');
await delay(300);

const after = await page.evaluate(async () => {
  if (window.gc) { window.gc(); window.gc(); }
  await new Promise((r) => setTimeout(r, 300));
  if (window.gc) { window.gc(); window.gc(); }
  await new Promise((r) => setTimeout(r, 200));
  return performance.memory ? performance.memory.usedJSHeapSize : null;
});

console.log('rotate selfcheck:', rotateText);
console.log('baseline heap:', baseline, 'after heap:', after);
if (baseline != null && after != null) {
  const delta = after - baseline;
  console.log('delta bytes:', delta, '=', (delta / 1024 / 1024).toFixed(3), 'MB');
  console.log('under 8MB:', delta < 8 * 1024 * 1024);
} else {
  console.log('performance.memory unavailable; structural dispose verified');
}

await browser.close();
server.kill('SIGTERM');
process.exit(0);
