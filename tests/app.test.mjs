// Tests de bout en bout : `npm install && npx playwright install chromium && npm test`
// Variable CHROME_PATH : utiliser un Chrome déjà installé au lieu de celui de Playwright.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
let server, browser, base;

test.before(async () => {
  server = http.createServer((req, res) => {
    const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/index.html`;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
});
test.after(async () => { await browser?.close(); server?.close(); });

// Lundi 7 décembre 2026, 15h à Paris.
async function open(seed) {
  const ctx = await browser.newContext({ timezoneId: 'Europe/Paris', viewport: { width: 420, height: 900 }, serviceWorkers: 'block', acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('dialog', d => d.accept());
  await page.clock.setFixedTime(new Date('2026-12-07T14:00:00Z'));
  await page.goto(base);
  if (seed) { await page.evaluate(s => localStorage.setItem('roadToGI_v1', JSON.stringify(s)), seed); await page.reload(); }
  await page.waitForSelector('#view');
  return { ctx, page, errors };
}
const getState = page => page.evaluate(() => JSON.parse(localStorage.getItem('roadToGI_v1')));

test('le cycle peut commencer n’importe quel jour et la séance du jour suit', async () => {
  const { ctx, page, errors } = await open({ startDate: '2026-12-05' }); // samedi : aujourd'hui = jour 3
  await page.click('[data-page=home]');
  assert.match(await page.innerText('.hero'), /Entraînement 2/);
  await page.click('[data-page=profile]');
  await page.fill('#startDate', '2026-12-07');
  await page.click('#calendarForm button[type=submit]');
  await page.click('[data-page=home]');
  assert.match(await page.innerText('.hero'), /Entraînement 1/);
  assert.match(await page.innerText('.schedule'), /LUNDI\s*07\/12/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('repartir de zéro demain : efface le cycle, garde RM et mesures, nouveau cycle', async () => {
  const { ctx, page, errors } = await open({ startDate: '2026-11-30', profile: { bench: 123 }, completed: { '1-1-day-1': true, '1-2-force-1-X-0-1': true }, notes: { '1-1-x-load': '100', '1-2-accessory-choice-a': 'b' }, history: [{ label: 'Cooper', value: '3000 m', date: '01/11/2026' }], journal: [{ k: '1-1-day-1', c: 1, d: '2026-12-01', t: 'x' }] });
  await page.click('[data-page=profile]');
  await page.click('[data-cal=fresh]');
  const s = await getState(page);
  assert.equal(s.startDate, '2026-12-08');
  assert.deepEqual(s.completed, {});
  assert.equal(s.profile.bench, 123);
  assert.equal(s.cycleId, 2);
  assert.equal(s.notes['1-1-x-load'], undefined);
  assert.equal(s.notes['1-2-accessory-choice-a'], 'b');
  assert.equal(s.journal.length, 1, 'le journal est conservé');
  assert.ok(s.history.some(h => h.label === 'Ancien cycle arrêté'));
  await page.click('[data-page=home]');
  assert.match(await page.innerText('.hero'), /commence demain/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('journal : une série cochée alimente la courbe de charges, décochée elle disparaît', async () => {
  const { ctx, page, errors } = await open({ startDate: '2026-12-07', page: 'session' });
  await page.evaluate(() => sessionStorage.setItem('roadToGI_day', '1'));
  await page.reload();
  await page.waitForSelector('.force-row .check');
  await page.locator('.force-row .check').first().click();
  let s = await getState(page);
  const ids = Object.keys(s.sets);
  assert.equal(ids.length, 1);
  const logged = s.sets[ids[0]];
  assert.ok(logged.load > 0 && logged.ex && logged.d === '2026-12-07');
  await page.click('#finishDay');
  s = await getState(page);
  assert.equal(s.journal.length, 1);
  await page.click('[data-page=progress]');
  assert.match(await page.innerText('#view'), /Progression des charges/);
  assert.ok(await page.locator('.chart-wrap svg circle[data-tip]').count() >= 1);
  assert.match(await page.innerText('#view'), /Record de charge/);
  // décocher
  await page.evaluate(() => sessionStorage.setItem('roadToGI_day', '1'));
  await page.click('[data-page=program]'); await page.click('[data-day="1"]');
  await page.waitForSelector('.force-row .check.done');
  await page.locator('.force-row .check.done').first().click();
  s = await getState(page);
  assert.equal(Object.keys(s.sets).length, 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('8 km (programme 4) : saisie, validation du format et courbe', async () => {
  const { ctx, page, errors } = await open({ startDate: '2026-12-07', page: 'session', program: 4, week: 1 });
  await page.evaluate(() => sessionStorage.setItem('roadToGI_day', '4'));
  await page.reload();
  await page.waitForSelector('#run8Time');
  await page.fill('#run8Time', 'abc');
  await page.click('[data-run8-save]');
  assert.match(await page.innerText('#run8Error'), /Entre un temps/);
  await page.fill('#run8Time', '41:20');
  await page.click('[data-run8-save]');
  const s = await getState(page);
  assert.equal(s.runs.length, 1);
  assert.equal(s.runs[0].sec, 2480);
  assert.match(await page.innerText('#view'), /5:10 \/km/);
  await page.click('[data-page=progress]');
  assert.match(await page.innerText('#view'), /8 km du jeudi/);
  assert.equal(await page.locator('.chart-wrap svg circle[data-tip]').count(), 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('export agenda : 6 séances par semaine, jours de repos exclus', async () => {
  const { ctx, page, errors } = await open({ startDate: '2026-12-07' });
  await page.click('[data-page=profile]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-cal=ics]')]);
  const text = fs.readFileSync(await dl.path(), 'utf8');
  assert.equal((text.match(/BEGIN:VEVENT/g) || []).length, 96);
  assert.match(text, /DTSTART:20261207T180000/);
  assert.doesNotMatch(text, /DTSTART:20261213/); // dimanche = repos
  assert.match(text, /TRIGGER:-PT30M/);
  assert.match(text, /\r\n/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('sauvegarde : le fichier exporté restaure le journal, les 8 km et le cycle', async () => {
  const seed = { startDate: '2026-12-07', cycleId: 3, journal: [{ k: '1-1-day-1', c: 3, d: '2026-12-07', t: 'T' }], runs: [{ id: '3:1-1', c: 3, p: 1, w: 1, d: '2026-12-07', sec: 2480 }], sets: { '3:1-1-force-1-A-0-1': { c: 3, d: '2026-12-07', ex: 'A', load: 80, reps: 5 } } };
  const { ctx, page, errors } = await open(seed);
  await page.click('[data-page=profile]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#backupFile')]);
  const file = await dl.path();
  assert.equal((await getState(page)).lastBackup, '2026-12-07');
  await page.evaluate(() => localStorage.removeItem('roadToGI_v1'));
  await page.reload();
  await page.click('[data-page=profile]');
  await page.setInputFiles('#backupFileInput', file);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('roadToGI_v1')).runs.length === 1);
  const s = await getState(page);
  assert.equal(s.cycleId, 3);
  assert.equal(s.journal.length, 1);
  assert.equal(s.sets['3:1-1-force-1-A-0-1'].load, 80);
  assert.equal(s.startDate, '2026-12-07');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('une sauvegarde abîmée ne casse pas l’appli', async () => {
  const { ctx, page, errors } = await open();
  await page.click('[data-page=profile]');
  await page.click('summary:has-text("Copier")');
  await page.fill('#backupText', JSON.stringify({ app: 'road-to-gi', state: { startDate: 'nimportequoi', journal: 'x', runs: [{ d: 'bad' }], sets: { a: 1 }, profile: { bench: 'abc' } } }));
  await page.click('#backupRestore');
  const s = await getState(page);
  assert.ok(Array.isArray(s.journal) && Array.isArray(s.runs));
  await page.click('[data-page=home]');
  assert.ok((await page.innerText('#view')).length > 20);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('rappels : Cooper après 4 semaines, sauvegarde après 3 séances', async () => {
  const { ctx, page, errors } = await open({ startDate: '2026-11-02', journal: [1, 2, 3].map(i => ({ k: `1-1-day-${i}`, c: 1, d: '2026-11-0' + (i + 2), t: '' })) });
  await page.click('[data-page=home]');
  const txt = await page.innerText('#view');
  assert.match(txt, /Nouveau Cooper conseillé/);
  assert.match(txt, /Sauvegarde conseillée/);
  await page.click('[data-cooper=later]');
  assert.doesNotMatch(await page.innerText('#view'), /Nouveau Cooper conseillé/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
