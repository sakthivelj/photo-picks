// Local check of the page itself in a real browser, with several tabs. Needs Java 21+, Chrome and, once, npm i --no-save playwright:
//   firebase emulators:exec --project demo-wedding "node test-browser.mjs"
import assert from 'node:assert';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const DB = 'http://127.0.0.1:8080/v1/projects/demo-wedding/databases/(default)/documents/', AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/';
const admin = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const send = async (method, url, body) => { const r = await fetch(url, { method, headers: admin, body: body && JSON.stringify(body) }); return r.status === 404 ? null : r.json(); };
const str = stringValue => ({ stringValue }), map = fields => ({ mapValue: { fields } }), yes = { booleanValue: true };
async function person(email) {
  const { localId } = await send('POST', AUTH + 'accounts:signUp?key=demo', { email, password: 'test-only-123' });
  await send('POST', AUTH + 'projects/demo-wedding/accounts:update', { localId, emailVerified: true });
  return { email, uid: localId };
}
const run = Date.now(), ann = await person(`ann${run}@test.example`), studio = await person(`studio${run}@test.example`);
const photos = map(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`p${i}.jpg`, str('photo-' + i)])));
const make = (id, more) => send('PATCH', DB + 'events/' + studio.uid + id, { fields: { owner: str(studio.uid), ownerEmail: str(studio.email), title: str(id), folder: str('folder'), private: { booleanValue: false }, photos, labels: map({}), people: { arrayValue: { values: [str(ann.email)] } }, ...more } });
const ago = days => { const d = new Date(Date.now() - days * 864e5); return str([d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')); };
await Promise.all([make('open', { labels: map({ [studio.email]: str('Ravi Studio') }) }), make('second'), make('old', { due: ago(95) }), make('recent', { due: ago(80) })]);
const picksOf = (id, email) => DB + `events/${studio.uid}${id}/picks/${email}`;
const saved = async (id = 'open') => { const d = await send('GET', picksOf(id, ann.email)); return d && { at: d.updateTime, ids: Object.keys(d.fields.ids.mapValue.fields || {}).sort().join() }; };
const until = async (what, test, ms = 10000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (await test()) return; throw new Error(`Did not happen: ${what}. Saved: ${JSON.stringify(await saved())}`); };

const AWAY = 4000; // instead of 5 minutes; test.mjs checks the real time
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', webp: 'image/webp' };
const server = createServer(async (q, res) => {
  const file = new URL(q.url, 'http://x').pathname.slice(1) || 'index.html';
  try { let body = await readFile(new URL(file, import.meta.url)); if (file === 'quota.js') body = String(body).replace('5 * 60000', AWAY); res.writeHead(200, { 'Content-Type': types[file.split('.').pop()] || 'application/octet-stream' }).end(body); } catch { res.writeHead(404).end(); }
}).listen(0);
const site = `http://localhost:${await new Promise(r => server.on('listening', () => r(server.address().port)))}/?emu`;

const browser = await chromium.launch({ channel: 'chrome' }), problems = [];
async function visitor(who, url) { // a browser of their own, signed in
  const context = await browser.newContext();
  await context.route(/drive\.google|googleusercontent|fonts\./, r => r.abort()); // no real photos here
  const page = await tab(context, url);
  await page.fill('#user', who.email);
  await page.fill('#pass', 'test-only-123');
  await page.click('#login .main');
  return { context, page };
}
async function tab(context, url) {
  const page = await context.newPage();
  page.on('pageerror', e => problems.push(e.message));
  await page.goto(url);
  return page;
}
// Pages of a test browser are never really hidden, so the page is told that it is.
const hide = (page, hidden) => page.evaluate(hidden => {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
  Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);
const card = (page, i) => page.locator('.card').nth(i), tap = (page, i) => card(page, i).locator('.pick').click();
const count = page => page.locator('.card.mine').count(), status = page => page.textContent('#status');
const step = text => console.log('ok: ' + text);

try {
  const E = '&e=' + studio.uid, { context, page } = await visitor(ann, site + E + 'open');
  await page.waitForSelector('.card .pick:visible');
  assert.equal(await page.textContent('#main .by'), 'RCreated by Ravi Studio');
  for (let i = 0; i < 5; i++) await tap(page, i);
  assert.equal(await count(page), 5);
  assert.match(await status(page), /^5 of 8 selected · Saving/);
  assert.equal(await saved(), null);
  await until('one save', async () => (await saved())?.ids === 'p0.jpg,p1.jpg,p2.jpg,p3.jpg,p4.jpg');
  const first = await saved();
  await until('Saved is shown', async () => /Saved/.test(await status(page)));
  await new Promise(r => setTimeout(r, 2500));
  assert.equal((await saved()).at, first.at);
  step('5 taps show at once and make 1 write');

  await tap(page, 0);
  await hide(page, true);
  await until('a save on hiding', async () => (await saved()).ids === 'p1.jpg,p2.jpg,p3.jpg,p4.jpg', 1500);
  await hide(page, false);
  await tap(page, 0);
  await page.click('#home');
  await until('a save on leaving the event', async () => (await saved()).ids.startsWith('p0'), 1500);
  step('hiding the page or leaving the event saves at once');

  assert.equal(await page.getByText('Finished?').count(), 0, 'invited people are not asked to delete');
  await page.getByRole('button', { name: /^open/ }).click();
  await context.setOffline(true);
  await tap(page, 5);
  await page.close(); // the connection is gone, and so is the page
  await context.setOffline(false);
  assert.ok(!(await saved()).ids.includes('p5'));
  const again = await tab(context, site); // opens at home, not in that event
  await until('the tap arrives', async () => (await saved()).ids.includes('p5'));
  await again.waitForSelector('.event');
  await until('the device forgets it', () => again.evaluate(() => !Object.keys(localStorage).some(k => k.startsWith('taps'))));
  step('a tap made just before closing arrives on the next visit');

  // Two tabs. The first one holds the connection for both, and it is the one that goes away.
  await again.goto(site + E + 'open');
  await again.waitForSelector('.card.mine');
  const other = await tab(context, site + E + 'open');
  await other.waitForSelector('.card.mine');
  await tap(other, 6);
  await until('the second tab saves', async () => (await saved()).ids.includes('p6'));
  await until('the second tab shows Saved', async () => /Saved/.test(await status(other)));
  await until('the first tab hears of it', async () => await count(again) === 7);
  await hide(again, true);
  const rename = title => send('PATCH', DB + `events/${studio.uid}open?updateMask.fieldPaths=title`, { fields: { title: str(title) } }), title = page => page.textContent('#main h1');
  await rename('Four');
  await until('still live at first', async () => await title(again) === 'Four' && await title(other) === 'Four', AWAY - 1000);
  await new Promise(r => setTimeout(r, AWAY + 1000));
  await rename('Six');
  await until('the visible tab stays live', async () => await title(other) === 'Six');
  await tap(other, 7);
  await until('the visible tab still saves', async () => (await saved()).ids.includes('p7') && /Saved/.test(await status(other)));
  await new Promise(r => setTimeout(r, 1000));
  assert.equal(await title(again), 'Four', 'the hidden tab is paused');
  await again.evaluate(() => { window.blanks = 0; new MutationObserver(() => { if (document.querySelector('.blank') || !document.querySelector('.card')) window.blanks++; }).observe(document.getElementById('main'), { childList: true, subtree: true }); });
  await hide(again, false);
  await until('the first tab catches up', async () => await title(again) === 'Six' && await count(again) === 8);
  assert.equal(await again.evaluate(() => window.blanks), 0, 'no loading screen');
  step('a hidden tab pauses after a while, a visible one stays live, and coming back shows no loading screen');

  await other.close();
  await tap(again, 1);
  await again.evaluate(() => { document.getElementById('out').click(); document.querySelectorAll('.card .pick')[2].click(); }); // one more tap while it waits
  await again.waitForSelector('#login', { state: 'visible' });
  assert.ok(!/p[12]/.test((await saved()).ids));
  await until('nothing stays on the device', () => again.evaluate(() => !Object.keys(localStorage).some(k => k.startsWith('taps'))).catch(() => false)); // the page reloads
  step('signing out saves first');

  const { page: boss } = await visitor(studio, site);
  await boss.waitForSelector('.event');
  assert.deepEqual(await boss.getByText('Finished? You can delete this event').evaluateAll(all => all.map(b => b.ariaLabel)), ['Finished? You can delete this event: old']);
  if (process.env.SHOT) await boss.screenshot({ path: process.env.SHOT, fullPage: true });
  await send('PATCH', picksOf('old', ann.email), { fields: { ids: map({ 'p1.jpg': yes }) } });
  let asked = '';
  boss.once('dialog', d => { asked = d.message(); d.dismiss(); });
  await boss.click('text=Finished?');
  assert.match(asked, /Download or Copy to Google Drive first/);
  await new Promise(r => setTimeout(r, 1500)); // time in which a deletion would have finished
  assert.ok(await send('GET', DB + `events/${studio.uid}old`) && await saved('old'), 'Cancel keeps it');
  boss.once('dialog', d => d.accept());
  await boss.click('text=Finished?');
  await until('it is gone, with its selections', async () => !await send('GET', DB + `events/${studio.uid}old`) && !await saved('old'));
  await until('the home page shows it', async () => await boss.locator('.event').count() === 3);
  step('only the photographer is offered to delete an event 90 days after its date, and is asked first');

  const line = boss.locator('.event', { hasText: 'second' }).locator('.by'), by = () => line.textContent();
  assert.equal(await line.count(), 0, 'no email is shown'); // made before names were kept
  await boss.fill('#myName', 'Uma Studio');
  await boss.press('#myName', 'Enter');
  await until('the name is saved', async () => /Name saved/.test(await boss.textContent('body')));
  await boss.locator('.event', { hasText: 'second' }).click();
  await boss.click('text=Edit event');
  await boss.click('#save');
  await until('the event keeps the name', async () => (await send('GET', DB + `events/${studio.uid}second`)).fields.labels.mapValue.fields?.[studio.email]?.stringValue === 'Uma Studio');
  await until('the event page shows it', async () => await boss.textContent('#main .by') === 'UCreated by Uma Studio');
  if (process.env.SHOT) await boss.screenshot({ path: process.env.SHOT.replace('.png', '-event.png') });
  await boss.click('#home');
  await until('the home page shows it too', async () => await by() === 'UCreated by Uma Studio');
  step('events show who created them, and saving one adds the name');
  assert.deepEqual(problems, []);
  console.log('All browser checks passed');
} finally { await browser.close(); server.close(); }
