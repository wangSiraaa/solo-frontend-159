import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const CHROME_PATH =
  process.env.CHROME_PATH ||
  '/home/node/.cache/ms-playwright/chromium-1259/chrome-linux-arm64/chrome';
const pkg = (
  await import(process.env.PLAYWRIGHT_MODULE || '/tmp/node_modules/playwright-core/index.js')
).default;
const { chromium } = pkg;

const PORT = Number(process.env.PORT || 5215);
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = CHROME_PATH;

const server = spawn(process.execPath, ['scripts/serve.js'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'ignore', 'ignore'],
});
await delay(600);

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  timeout: 20000,
});

const CASES = [
  // station, utc instant, expected night
  ['test', '2024-12-31T23:30:00Z', '2024-12-31'],
  ['test', '2025-01-01T00:30:00Z', '2024-12-31'],
  ['test', '2024-06-15T12:00:00Z', '2024-06-15'],
  ['kathmandu', '2024-03-01T00:10:00Z', '2024-02-29'],
  ['st_helena', '2024-03-01T00:10:00Z', '2024-02-29'],
  ['chatham', '2024-06-30T23:30:00Z', '2024-07-01'],
  ['mauna', '2024-02-29T09:30:00Z', '2024-02-28'],
];

const timezones = ['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Kathmandu', 'Pacific/Chatham'];
const everything = {};

for (const tz of timezones) {
  const context = await browser.newContext({ timezoneId: tz });
  const page = await context.newPage();
  await page.goto(`${BASE}/index.html`, { waitUntil: 'load' });
  await page.click('#open-workspace');
  await page.waitForSelector('#utc-input', { timeout: 10000 });
  const observed = [];
  for (const [station, utc, expected] of CASES) {
    await page.selectOption('#station-select', station);
    await page.fill('#utc-input', utc);
    await page.waitForTimeout(40);
    const night = (await page.locator('#preview .night-big').innerText()).trim();
    observed.push({ station, utc, expected, got: night, ok: night === expected });
  }
  everything[tz] = observed;
  await context.close();
}

let ok = true;
for (const tz of timezones) {
  const bad = everything[tz].filter((c) => !c.ok);
  if (bad.length) {
    ok = false;
    console.log(`FAIL tz=${tz}`, bad);
  } else {
    console.log(`PASS tz=${tz}: ${everything[tz].length} cases identical`);
  }
}

// Cross-timezone equality: every case must produce the same night in all TZs.
for (let i = 0; i < CASES.length; i += 1) {
  const nights = timezones.map((tz) => everything[tz][i].got);
  const allSame = nights.every((n) => n === nights[0]);
  if (!allSame) {
    ok = false;
    console.log(`FAIL cross-tz case ${CASES[i][0]} ${CASES[i][1]}:`, nights);
  }
}
console.log(ok ? 'ALL TIMEZONE-INDEPENDENCE CHECKS PASSED' : 'SOME CHECKS FAILED');

await browser.close();
server.kill('SIGTERM');
setTimeout(() => process.exit(ok ? 0 : 1), 50).unref();
