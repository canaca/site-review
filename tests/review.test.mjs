import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const root = new URL('..', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };

const listen = (handler) => new Promise(resolve => {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1', () => resolve(server));
});

let app, live, browser, base, liveBase;

before(async () => {
  app = await listen(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const file = url.pathname === '/' ? '/index.html' : url.pathname;
    try {
      const body = await readFile(join(root, file));
      res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404); res.end('no');
    }
  });
  live = await listen((req, res) => {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'access-control-allow-origin': '*'
    });
    const filler = 'Readable live page copy used to confirm that fetched sites keep note pins attached to their content while the reviewer scrolls. '.repeat(20);
    res.end(`<!DOCTYPE html><html><head><title>Readable live</title></head><body>
      <h1 id="hero">Readable live heading</h1>
      <p>${filler}</p>
      <p style="margin-top:1200px" id="deep">Deep paragraph on a readable live page.</p>
    </body></html>`);
  });
  base = `http://127.0.0.1:${app.address().port}`;
  liveBase = `http://127.0.0.1:${live.address().port}/`;
  browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
});

after(async () => {
  await browser?.close();
  app?.close();
  live?.close();
});

async function freshPage() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => new Promise(resolve => {
    localStorage.clear();
    const req = indexedDB.deleteDatabase('simple-solutions-site-review');
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#demo');
  await page.waitForTimeout(400);
  return page;
}

test('uploaded page pins stay on content after scrolling', async () => {
  const page = await freshPage();
  await page.click('#demo');
  await page.waitForFunction(() => [...document.querySelectorAll('.pin')].some(p => p.style.transform && p.style.transform !== 'translate(0px, 0px)'));
  const preview = page.frames().find(f => f !== page.mainFrame());
  const before = await preview.evaluate(() => document.querySelector('#services h2').getBoundingClientRect().top);
  const pinBefore = await page.locator('.pin', { hasText: /^2$/ }).evaluate(el => el.getBoundingClientRect().top);
  await preview.evaluate(() => window.scrollBy(0, 180));
  await page.waitForTimeout(200);
  const after = await preview.evaluate(() => document.querySelector('#services h2').getBoundingClientRect().top);
  const pinAfter = await page.locator('.pin', { hasText: /^2$/ }).evaluate(el => el.getBoundingClientRect().top);
  assert.ok(pinBefore - pinAfter > 80, `pin should move up with the page, before ${pinBefore} after ${pinAfter}`);
  assert.ok(Math.abs((pinBefore - pinAfter) - (before - after) * 0.76) < 12, `pin moved ${pinBefore - pinAfter}, heading moved ${before - after}`);
  await page.close();
});

test('parent cannot read the uploaded preview document', async () => {
  const page = await freshPage();
  await page.click('#demo');
  await page.waitForTimeout(800);
  const isolated = await page.evaluate(() => {
    try { return !!document.querySelector('#canvas iframe').contentDocument; }
    catch { return false; }
  });
  assert.equal(isolated, false);
  await page.close();
});

test('draft text survives reload', async () => {
  const page = await freshPage();
  await page.click('#demo');
  await page.waitForTimeout(900);
  await page.click('#modes button[data-m="note"]');
  const preview = page.frames().find(f => f !== page.mainFrame());
  const box = await preview.locator('#services h2').boundingBox();
  await page.mouse.click(box.x + 12, box.y + 8);
  await page.waitForSelector('#poptext');
  await page.fill('#poptext', 'Do not lose this draft');
  await page.waitForTimeout(150);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#poptext');
  assert.equal(await page.inputValue('#poptext'), 'Do not lose this draft');
  await page.close();
});

test('import keeps notes longer than 5000 characters', async () => {
  const page = await freshPage();
  const text = 'A'.repeat(5001);
  const payload = {
    app: 'simple-solutions-site-review', version: 1,
    sites: [{ id: 's1', name: 'Imported', kind: 'html', html: '<!DOCTYPE html><title>Imported</title><h1>Hi</h1>', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), htmlAt: new Date().toISOString() }],
    notes: [{ id: 'n1', siteId: 's1', num: 1, text, status: 'open', viewport: 'desktop', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), sel: 'h1', tag: 'h1', snippet: 'Hi', fx: 0.5, fy: 0.5, px: 0.2, py: 20 }]
  };
  await page.setInputFiles('#jsonfile', { name: 'review.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
  await page.waitForTimeout(800);
  const stored = await page.evaluate(() => new Promise((ok, bad) => {
    const r = indexedDB.open('simple-solutions-site-review');
    r.onsuccess = () => { const g = r.result.transaction('notes').objectStore('notes').get('n1'); g.onsuccess = () => ok(g.result?.text.length); g.onerror = () => bad(g.error); };
    r.onerror = () => bad(r.error);
  }));
  assert.equal(stored, 5001);
  await page.close();
});

test('readable live URL copy keeps pins on content', async () => {
  const page = await freshPage();
  await page.click('#url1');
  await page.fill('#siteurl', liveBase);
  await page.click('#addgo');
  await page.waitForTimeout(1200);
  await page.click('#modes button[data-m="note"]');
  const preview = page.frames().find(f => f !== page.mainFrame());
  const box = await preview.locator('#hero').boundingBox();
  await page.mouse.click(box.x + 20, box.y + 10);
  await page.waitForSelector('#poptext');
  await page.fill('#poptext', 'Readable live pin');
  await page.locator('#pop button', { hasText: /^Save$/ }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.pin')].some(p => p.style.transform && p.style.transform !== 'translate(0px, 0px)'));
  const pinBefore = await page.locator('.pin').last().evaluate(el => el.getBoundingClientRect().top);
  await preview.evaluate(() => window.scrollBy(0, 40));
  await page.waitForTimeout(200);
  const pinAfter = await page.locator('.pin').last().evaluate(el => el.getBoundingClientRect().top);
  assert.ok(pinBefore - pinAfter > 15, `pin should move with the page, before ${pinBefore} after ${pinAfter}`);
  await page.close();
});

test('stable id wins over matching old text on a new page version', async () => {
  const page = await freshPage();
  const v1 = `<!DOCTYPE html><title>Buttons</title><button id="first">Learn more</button><button id="second">Learn more</button>`;
  await page.click('#paste1');
  await page.fill('#rawhtml', v1);
  await page.click('#addgo');
  await page.waitForTimeout(800);
  await page.click('#modes button[data-m="note"]');
  const preview = page.frames().find(f => f !== page.mainFrame());
  const box = await preview.locator('#second').boundingBox();
  await page.mouse.click(box.x + 10, box.y + 8);
  await page.waitForSelector('#poptext');
  await page.fill('#poptext', 'Stay on the second button');
  await page.locator('#pop button', { hasText: /^Save$/ }).click();
  await page.waitForSelector('.pin');
  const y1 = await page.locator('.pin').last().evaluate(el => el.getBoundingClientRect().top);
  await page.click('[aria-label="Site settings"]');
  const v2 = `<!DOCTYPE html><title>Buttons</title><button id="first">Learn more</button><button id="second">Book today</button>`;
  await page.click('#replace');
  await page.setInputFiles('#files', { name: 'v2.html', mimeType: 'text/html', buffer: Buffer.from(v2) });
  await page.waitForTimeout(900);
  const y2 = await page.locator('.pin').last().evaluate(el => el.getBoundingClientRect().top);
  assert.ok(Math.abs(y1 - y2) < 12, `pin jumped from ${y1} to ${y2}`);
  await page.close();
});
