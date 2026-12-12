import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

// Resolve Playwright and the Chromium binary from the environment so the gate
// is portable. Override with PLAYWRIGHT_MODULE / CHROME_PATH / CHROME_ARGS.
const PLAYWRIGHT_MODULE =
  process.env.PLAYWRIGHT_MODULE || '/tmp/node_modules/playwright-core/index.js';
const CHROME_PATH =
  process.env.CHROME_PATH ||
  '/home/node/.cache/ms-playwright/chromium-1259/chrome-linux-arm64/chrome';
const pkg = (await import(PLAYWRIGHT_MODULE)).default;
const { chromium } = pkg;

const PORT = Number(process.env.PORT || 5199);
const BASE = `http://127.0.0.1:${PORT}`;

function startServer() {
  const child = spawn(process.execPath, ['scripts/serve.js'], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', (d) => process.stderr.write(d));
  return child;
}

async function waitForServer(url, tries = 50) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await delay(100);
  }
  throw new Error('server did not start');
}

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function main() {
  const server = startServer();
  try {
    await waitForServer(`${BASE}/index.html`);
    const browser = await chromium.launch({
      executablePath: CHROME_PATH,
      args: [
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--disable-setuid-sandbox',
        '--js-flags=--expose-gc',
      ],
      timeout: 30000,
    });
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      // Ignore benign resource 404s (favicon variants are requested by the
      // browser outside our control); surface real script/console errors.
      if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) {
        errors.push(m.text());
      }
    });

    // ---- 1. First paint of the station index: measure transferred script bytes.
    await page.goto(`${BASE}/index.html`, { waitUntil: 'load' });
    await page.waitForSelector('#station-list .card', { timeout: 10000 });
    const cards = await page.locator('#station-list .card').count();
    check('index renders all stations', cards >= 13, `${cards} cards`);

    const payload = await page.evaluate(() => {
      const entries = performance.getEntriesByType('resource');
      let scriptBytes = 0;
      for (const e of entries) {
        if (!/\.(m?js)(\?|$)/.test(e.name)) continue;
        scriptBytes += e.transferSize || e.encodedBodySize || 0;
      }
      return { scriptBytes, names: entries.map((e) => e.name) };
    });
    check(
      'first index paint loads <= 42 kB of script',
      payload.scriptBytes > 0 && payload.scriptBytes <= 42 * 1024,
      `${payload.scriptBytes} bytes (${(payload.scriptBytes / 1024).toFixed(1)} kB)`,
    );

    // ---- 2. Enter workspace (first load of heavy chunk).
    await page.click('#open-workspace');
    await page.waitForSelector('#utc-input');
    check('workspace opens', true);

    // ---- 3. Preview for default instant (leap day 2024-02-29 23:30Z at first station pico -01:00).
    const previewText = await page.locator('#preview').innerText();
    check('preview shows a night number', /夜号\s*\d{4}-\d{2}-\d{2}/.test(previewText), previewText.replace(/\s+/g, ' ').slice(0, 90));

    // ---- 4. Known-value check: UTC test station, New Year grouping.
    await page.selectOption('#station-select', 'test');
    const nightOf = async () => (await page.locator('#preview .night-big').innerText()).trim();
    await page.fill('#utc-input', '2024-12-31T23:30:00Z');
    await page.waitForTimeout(50);
    check('UTC 2024-12-31 23:30Z -> night 2024-12-31', (await nightOf()) === '2024-12-31', await nightOf());
    await page.fill('#utc-input', '2025-01-01T00:30:00Z');
    await page.waitForTimeout(50);
    check('UTC 2025-01-01 00:30Z -> same night 2024-12-31', (await nightOf()) === '2024-12-31', await nightOf());

    // ---- 5. Exact noon boundary.
    await page.fill('#utc-input', '2024-06-15T12:00:00Z');
    await page.waitForTimeout(50);
    check('exact noon counts as same day', (await nightOf()) === '2024-06-15', await nightOf());
    await page.fill('#utc-input', '2024-06-15T11:59:59.999Z');
    await page.waitForTimeout(50);
    check('one ms before noon is previous night', (await nightOf()) === '2024-06-14', await nightOf());

    // ---- 5b. Quarter-hour offset station: +05:45 shifts the boundary.
    await page.selectOption('#station-select', 'kathmandu');
    await page.fill('#utc-input', '2024-03-01T00:10:00Z');
    await page.waitForTimeout(50);
    check('+05:45 station resolves 2024-02-29 for 2024-03-01T00:10Z', (await nightOf()) === '2024-02-29', await nightOf());

    // ---- 6. Submit + per-station closure independence through the UI.
    await page.selectOption('#station-select', 'test');
    await page.fill('#utc-input', '2025-03-10T20:00:00Z');
    await page.fill('#title-input', '夜之一');
    await page.click('text=投稿到本期');
    await page.waitForTimeout(50);
    let status = await page.locator('#submit-status').innerText();
    check('submission accepted', /已收/.test(status), status);

    await page.click('text=截稿（本站·本夜）');
    await page.waitForTimeout(50);
    status = await page.locator('#submit-status').innerText();
    check('close issued', /已截稿/.test(status), status);

    await page.fill('#title-input', '重复投稿');
    await page.click('text=投稿到本期');
    await page.waitForTimeout(50);
    status = await page.locator('#submit-status').innerText();
    check('closed station-night rejects new note', /已截稿/.test(status), status);

    // Different station, same night -> accepted.
    await page.selectOption('#station-select', 'teide');
    await page.fill('#utc-input', '2025-03-10T20:00:00Z');
    await page.fill('#title-input', '隔站同夜');
    await page.click('text=投稿到本期');
    await page.waitForTimeout(50);
    status = await page.locator('#submit-status').innerText();
    check('other station same night still open', /已收/.test(status), status);

    const listText = await page.locator('#submission-list').innerText();
    check('two submissions retained', (listText.match(/编号/g) || []).length >= 2);

    // ---- 7. Run 300-instant × all-station verification.
    await page.click('text=运行验算');
    await page.waitForTimeout(400);
    const verifyText = await page.locator('#verify-out').innerText();
    check('300×stations verification passes', /全部通过/.test(verifyText), verifyText.split('\n').slice(-1)[0]);

    // ---- 8. Re-enter workspace: heavy module must NOT be re-fetched.
    const beforeReentry = await page.evaluate(() =>
      performance.getEntriesByType('resource').filter((e) => /workspace\.js/.test(e.name)).length,
    );
    await page.click('text=返回台站索引');
    await page.waitForTimeout(100);
    await page.click('#open-workspace');
    await page.waitForSelector('#utc-input');
    await page.waitForTimeout(100);
    const afterReentry = await page.evaluate(() =>
      performance.getEntriesByType('resource').filter((e) => /workspace\.js/.test(e.name)).length,
    );
    check('workspace module reused on revisit (no re-download)', afterReentry === beforeReentry, `before=${beforeReentry} after=${afterReentry}`);

    check('no uncaught page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

    await browser.close();
  } finally {
    server.kill('SIGTERM');
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
  // Ensure the server child does not keep the event loop alive.
  setTimeout(() => process.exit(process.exitCode || 0), 50).unref();
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
