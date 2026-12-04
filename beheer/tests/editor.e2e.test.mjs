// Browsertoetsen van de nieuwe editor (directe modus) tegen een nagebootste GitHub (mock-github.mjs): er gaat niets naar echt GitHub of naar platformaat.be.
// Nodig: playwright (zet ZM_PW_MAP op een map met node_modules/playwright-core); zonder playwright wordt dit bestand overgeslagen.
// Draaien:  ZM_PW_MAP=<map> node --test beheer/tests/editor.e2e.test.mjs      (ZM_BROWSERS=chromium,webkit voor meer browsers)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { start } from './mock-github.mjs';
import { paginas } from '../tools/markeer.mjs';

const K = createRequire(import.meta.url)('../cms-kern.js');
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const lf = (s) => s.split(String.fromCharCode(13, 10)).join(String.fromCharCode(10));
const lees = (p) => lf(fs.readFileSync(path.join(REPO, p), 'utf8'));
let pw = null;
try { pw = createRequire(process.env.ZM_PW_MAP ? pathToFileURL(path.resolve(process.env.ZM_PW_MAP) + '/') : import.meta.url)('playwright-core'); } catch (e) { try { pw = createRequire(import.meta.url)('playwright'); } catch (x) {} }
const BROWSERS = (process.env.ZM_BROWSERS || 'chromium').split(',');
const TOKKEY = 'zm-token-lunevo-tech/platformaat-live';
const skip = !pw && 'playwright niet beschikbaar';

// het verschil tussen twee versies van een bestand: alles wat voor en na het veranderde stuk gelijk is, valt weg
function verschil(a, b) {
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let z = 0; while (z < a.length - i && z < b.length - i && a[a.length - 1 - z] === b[b.length - 1 - z]) z++;
  return { oud: a.slice(i, a.length - z), nieuw: b.slice(i, b.length - z), begin: i };
}
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function nieuweSessie(browserNaam, opties = {}) {
  const mock = await start(REPO, opties.mock), browser = await pw[browserNaam].launch(), ctx = await browser.newContext({ viewport: opties.viewport || { width: 1400, height: 1000 }, hasTouch: !!opties.touch, acceptDownloads: false });
  await ctx.addInitScript(([k, taal, token]) => { try { if (token) localStorage.setItem(k, 'testtoken'); if (taal && !localStorage.getItem('zm-editor-taal')) localStorage.setItem('zm-editor-taal', taal); } catch (e) {} }, [TOKKEY, opties.taal || 'nl', opties.token !== false]);
  const page = await ctx.newPage(), fouten = [];
  page.on('pageerror', (e) => fouten.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') fouten.push('console: ' + m.text()); }); page.on('dialog', (d) => d.accept());
  await page.goto(mock.editorUrl());
  const s = { mock, browser, page, fouten, async sluit() { await browser.close(); await mock.stop(); } };
  return s;
}
async function wachtOpFrame(page) {
  await page.waitForSelector('#zm-frame');
  await page.waitForFunction(() => { const f = document.getElementById('zm-frame'); try { return f.contentDocument && f.contentDocument.readyState === 'complete' && f.contentDocument.querySelectorAll('[data-cms]').length > 5 && f.contentDocument.getElementById('zm-hl'); } catch (e) { return false; } }, null, { timeout: 15000 });
  return page.frames().find((f) => f !== page.mainFrame());
}
async function klikOp(page, frame, selector, n = 0) {      // echte muisklik midden op het eerste tekststuk van een element in het kader
  const r = await frame.evaluate(([sel, nr]) => {
    const e = document.querySelectorAll(sel)[nr]; e.scrollIntoView({ block: 'center', behavior: 'instant' });
    const nd = Array.from(e.childNodes).find((x) => x.nodeType === 3 && /[A-Za-z]/.test(x.nodeValue)); const rg = document.createRange(); rg.selectNodeContents(nd); const b = rg.getClientRects()[0];
    return { x: b.left + Math.min(b.width / 2, 30), y: b.top + b.height / 2 };
  }, [selector, n]);
  const fb = await (await page.$('#zm-frame')).boundingBox();
  await page.mouse.move(fb.x + r.x, fb.y + r.y); await page.mouse.click(fb.x + r.x, fb.y + r.y);
  await page.waitForSelector('.zm-paneel textarea'); await alleenHier(page);
}
async function alleenHier(page) {      // de editor zoekt dezelfde tekst op andere pagina's; wacht tot dat klaar is (het vinkje staat standaard uit)
  await page.waitForFunction(() => !document.body.textContent.includes('Zoeken waar deze tekst'));
}
const nietEcht = (p) => /^v\d+\//.test(p) || /^venster\//.test(p) || /^beheer\//.test(p);
const echtePaginas = () => paginas(REPO).filter((p) => !nietEcht(p));      // de pagina's van de site zelf (zonder proefversies); 404.html hoort erbij voor gedeelde teksten
const zichtbaar = (page, sel) => page.$$eval(sel, (l) => l.filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map((e) => (e.getAttribute('aria-label') || e.textContent).trim()));
function gedeeldeTekst() {      // een tekststuk dat op de startpagina én op minstens 2 andere echte pagina's staat, precies één keer per pagina
  const tellers = new Map();
  echtePaginas().forEach((p) => { const n = new Map(); K.lijst(lees(p)).forEach((e) => { if (e.soort === 'tekst') e.stukken.forEach((st) => { const tx = K.norm(st.tekst); n.set(tx, (n.get(tx) || 0) + 1); }); }); n.forEach((aantal, tx) => { if (tx.length > 8) (tellers.get(tx) || tellers.set(tx, []).get(tx)).push([p, aantal]); }); });
  const k = Array.from(tellers.entries()).find(([, ps]) => ps.some(([p]) => p === 'index.html') && ps.length >= 3 && ps.length <= 12 && ps.every(([, a]) => a === 1));
  assert.ok(k, 'een gedeelde tekst gevonden'); return { tekst: k[0], pags: k[1].map(([p]) => p) };
}
async function openGedeeld(x, tekst) {
  await x.page.click('text=Teksten op deze pagina'); await x.page.fill('#zm-filter', tekst.slice(0, 25));
  await x.page.click('.zm-lijst button >> nth=0'); await x.page.waitForSelector('.zm-paneel textarea'); await x.page.waitForSelector('#zm-overal');
}
async function naarPagina(x, pad) {
  await x.page.click('.zm-pagkies'); await x.page.click('.zm-kies button[data-pad="' + pad + '"]');
  await x.page.waitForFunction((p) => { const f = document.getElementById('zm-frame'); try { return f.contentWindow.location.pathname.endsWith('/' + p) && f.contentDocument.readyState === 'complete' && f.contentDocument.getElementById('zm-hl'); } catch (e) { return false; } }, pad, { timeout: 15000 });
  x.frame = x.page.frames().find((f) => f !== x.page.mainFrame());
}
async function opslaanEnOnline(x) {
  await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")'); await x.page.click('.zm-paneel button:has-text("Zet online")');
  await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8DwHwyBNAA5qQr5dHgIqQAAAABJRU5ErkJggg==', 'base64');

for (const browserNaam of BROWSERS) {
  const T = (naam, fn) => test(naam + ' [' + browserNaam + ']', { skip, timeout: 120000 }, async () => { const s = {}; try { await fn(s); } finally { if (s.s) await s.s.sluit(); } });
  const open = async (s, o) => { s.s = await nieuweSessie(browserNaam, o); if (o && o.token === false) return s.s; s.s.frame = await wachtOpFrame(s.s.page); return s.s; };

  T('inloggen met een token en de pagina openen', async (s) => {
    const x = await open(s, { token: false });
    await x.page.fill('input[type=password]', 'testtoken'); await x.page.click('button.zm-groot');
    x.frame = await wachtOpFrame(x.page);
    assert.ok(await x.page.$('#zm-frame')); assert.deepEqual(x.fouten, []);
  });

  T('tekst aanpassen met een echte klik: één commit, alleen dat stuk verandert, rest byte voor byte gelijk', async (s) => {
    const x = await open(s), voor = lees('index.html');
    assert.equal(await x.page.isDisabled('.zm-primair'), true, 'Opslaan staat uit zonder wijziging');
    await klikOp(x.page, x.frame, 'h1[data-cms]');
    await x.page.waitForSelector('.zm-paneel textarea');
    const oudTekst = (await x.page.inputValue('.zm-paneel textarea')).trim();
    await x.page.fill('.zm-paneel textarea', 'Een nieuwe kop & <b>test</b>');
    // meteen zichtbaar in de pagina
    assert.match(await x.frame.evaluate(() => document.querySelector('h1[data-cms]').textContent), /Een nieuwe kop & <b>test<\/b>/);
    await x.page.click('.zm-paneel >> text=Toepassen');
    assert.match(await x.page.textContent('.zm-primair'), /Opslaan \(1\)/);
    await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")');
    const tekst = await x.page.textContent('.zm-paneel');
    assert.match(tekst, /Controleer je wijziging/); assert.match(tekst, /Een nieuwe kop/); assert.match(tekst, /ongewijzigd/); assert.match(tekst, /1 bestand/);
    assert.equal(x.mock.aantalCommits(), 0, 'nog niets geschreven vóór «Zet online»');
    await x.page.click('.zm-paneel button:has-text("Zet online")');
    await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 15000 });
    assert.equal(x.mock.aantalCommits(), 1); assert.match(x.mock.st.opgeslagen[0].bericht, /^Website aangepast via de editor \(1 bestand\)/);
    const na = x.mock.bestand('index.html'), d = verschil(voor, na);
    assert.equal(d.nieuw.trim(), esc('Een nieuwe kop & <b>test</b>')); assert.equal(K.norm(K.ontcijfer(d.oud)), K.norm(oudTekst));
    assert.equal(K.haalMarkering(na).length - K.haalMarkering(voor).length, d.nieuw.length - d.oud.length);
    // de andere bestanden zijn identiek aan de repo
    for (const p of paginas(REPO)) if (p !== 'index.html') assert.equal(x.mock.bestand(p), lees(p), p);
    assert.deepEqual(K.ontleed(na).alle.map((k) => k.tag + '|' + k.attrs), K.ontleed(voor).alle.map((k) => k.tag + '|' + k.attrs), 'opbouw ongewijzigd (ook geen nieuwe tags uit de ingetypte tekst)');
    assert.deepEqual(x.fouten, []);
  });

  T('dezelfde tekst opnieuw invullen is geen wijziging; Opslaan blijft uit', async (s) => {
    const x = await open(s);
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.waitForSelector('.zm-paneel textarea');
    const t0 = await x.page.inputValue('.zm-paneel textarea');
    await x.page.fill('.zm-paneel textarea', '   ' + t0.trim() + '  '); await x.page.click('.zm-paneel >> text=Toepassen');
    assert.equal(await x.page.isDisabled('.zm-primair'), true); assert.equal(x.mock.aantalCommits(), 0);
  });

  T('lege of letterloze tekst wordt geweigerd', async (s) => {
    const x = await open(s);
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.waitForSelector('.zm-paneel textarea');
    await x.page.fill('.zm-paneel textarea', '123'); assert.match(await x.page.textContent('.zm-paneel'), /minstens één letter/);
    assert.equal(await x.page.isDisabled('.zm-paneel >> text=Toepassen'), true);
  });

  T('Annuleren en Escape draaien de wijziging terug', async (s) => {
    const x = await open(s), voor = await x.frame.evaluate(() => document.querySelector('h1[data-cms]').textContent);
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Tijdelijk'); await x.page.click('.zm-paneel >> text=Annuleren');
    assert.equal(await x.frame.evaluate(() => document.querySelector('h1[data-cms]').textContent), voor);
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Tijdelijk 2'); await x.page.keyboard.press('Escape');
    assert.equal(await x.frame.evaluate(() => document.querySelector('h1[data-cms]').textContent), voor); assert.equal(await x.page.isDisabled('.zm-primair'), true);
  });

  T('toetsenbord: tekstenlijst met filter opent het paneel, Escape sluit en geeft de focus terug', async (s) => {
    const x = await open(s);
    await x.page.focus('text=Teksten op deze pagina'); await x.page.keyboard.press('Enter');
    await x.page.waitForSelector('.zm-paneel[role=dialog]'); await x.page.fill('#zm-filter', 'a');
    await x.page.click('.zm-lijst button >> nth=0'); await x.page.waitForSelector('.zm-paneel textarea');
    assert.equal(await x.page.evaluate(() => document.activeElement && document.activeElement.tagName), 'TEXTAREA');
    await x.page.keyboard.press('Escape'); assert.equal(await x.page.$('.zm-paneel'), null);
    assert.ok(await x.page.evaluate(() => document.activeElement && document.activeElement !== document.body), 'focus is niet verloren');
  });

  T('Wat verandert er? toont de wijziging en Terugzetten haalt ze weer weg', async (s) => {
    const x = await open(s);
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Nieuwe test kop'); await x.page.click('.zm-paneel >> text=Toepassen');
    await x.page.click('#zm-wat'); await x.page.waitForSelector('.zm-item');
    assert.match(await x.page.textContent('.zm-item'), /Nieuwe test kop/);
    await x.page.click('.zm-item >> text=Terugzetten'); assert.match(await x.page.textContent('.zm-paneel'), /Nog niets aangepast/);
    assert.equal(await x.page.isDisabled('.zm-primair'), true);
  });

  T('verouderde bron: als iemand anders de tekst intussen veranderde, wordt er niets opgeslagen', async (s) => {
    const x = await open(s), voor = lees('index.html');
    const l = K.lijst(voor).find((e) => e.soort === 'tekst' && e.tag === 'h1'), oud = l.stukken[0].tekst;
    const at = voor.indexOf('data-cms="' + l.id + '"'), j = voor.indexOf(esc(oud), at) + esc(oud).length;      // juist in de h1 (de tekst staat ook in title en meta)
    x.mock.zetBestand('index.html', voor.slice(0, j) + ' (extern gewijzigd)' + voor.slice(j));
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Mijn versie'); await x.page.click('.zm-paneel >> text=Toepassen');
    await x.page.click('.zm-primair'); await x.page.waitForFunction(() => /niets opgeslagen/i.test(document.getElementById('zm-toast')?.textContent || ''));
    assert.equal(x.mock.aantalCommits(), 1, 'alleen de externe commit'); assert.equal(x.mock.bestand('index.html').includes('Mijn versie'), false);
    assert.equal(await x.page.$('.zm-paneel button:has-text("Zet online")'), null);
  });

  T('wedloop: de site verandert tussen controle en «Zet online»: niets overschreven, opnieuw gecontroleerd', async (s) => {
    const x = await open(s), anders = paginas(REPO).find((p) => p !== 'index.html');
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Wedloop kop'); await x.page.click('.zm-paneel >> text=Toepassen');
    await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")');
    x.mock.zetBestand(anders, lees(anders) + '\n<!-- extern -->\n');      // iemand anders slaat iets op
    await x.page.click('.zm-paneel button:has-text("Zet online")');
    await x.page.waitForFunction(() => /intussen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")');      // nieuwe controle
    assert.equal(x.mock.aantalCommits(), 1, 'nog niets van ons geschreven');
    await x.page.click('.zm-paneel button:has-text("Zet online")'); await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('toast')?.textContent || document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    assert.equal(x.mock.aantalCommits(), 2); assert.ok(x.mock.bestand('index.html').includes('Wedloop kop')); assert.ok(x.mock.bestand(anders).includes('<!-- extern -->'), 'de externe wijziging is behouden');
  });

  T('vijandige tekst: geen nieuwe tags of attributen in de bron', async (s) => {
    const x = await open(s), voor = lees('index.html');
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', '</h1><script>alert(1)</script><img src=x onerror=alert(2)> "quote" &amp; &lt;');
    await x.page.click('.zm-paneel >> text=Toepassen'); await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")'); await x.page.click('.zm-paneel button:has-text("Zet online")');
    await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    const na = x.mock.bestand('index.html');
    assert.deepEqual(K.ontleed(na).alle.map((k) => k.tag + '|' + k.attrs), K.ontleed(voor).alle.map((k) => k.tag + '|' + k.attrs));
    assert.ok(!/<script>alert\(1\)/.test(na) && !/onerror=alert/.test(na.replace(/&lt;img[^&]*/g, '')));
    assert.deepEqual(x.fouten, []);
  });

  T('foto vervangen en beschrijving aanpassen', async (s) => {
    const x = await open(s);
    const info = await x.frame.evaluate(() => { const i = Array.from(document.querySelectorAll('img[data-cms^="i"]')).find((im) => /\.(png|jpe?g|webp)$/i.test(im.getAttribute('src') || '') && im.getAttribute('alt') !== null && im.getBoundingClientRect().width > 20); return i ? { sel: i.getAttribute('data-cms'), src: i.getAttribute('src'), alt: i.getAttribute('alt') } : null; });
    assert.ok(info, 'een foto met alt op de startpagina');
    await x.frame.evaluate((id) => document.querySelector('img[data-cms="' + id + '"]').scrollIntoView({ block: 'center', behavior: 'instant' }), info.sel); await x.page.waitForTimeout(400);      // de site scrolt zacht: even wachten
    const r = await x.frame.evaluate((id) => { const b = document.querySelector('img[data-cms="' + id + '"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, info.sel);
    const fb = await (await x.page.$('#zm-frame')).boundingBox(); await x.page.mouse.click(fb.x + r.x, fb.y + r.y);
    await x.page.waitForSelector('.zm-paneel input[type=file]');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8DwHwyBNAA5qQr5dHgIqQAAAABJRU5ErkJggg==', 'base64');
    const pad = info.src.replace(/^\//, ''), is = /\.png$/i.test(pad);
    await x.page.setInputFiles('.zm-paneel input[type=file]', { name: 'nieuw.png', mimeType: 'image/png', buffer: png });
    await x.page.waitForFunction(() => /Foto vervangen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    await x.page.fill('#zm-alt', 'Een nieuwe beschrijving & meer'); await x.page.click('.zm-paneel >> text=Toepassen');
    assert.match(await x.page.textContent('.zm-primair'), /Opslaan \(2\)/);
    await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")'); assert.match(await x.page.textContent('.zm-paneel'), /Deze foto verandert overal/);
    await x.page.click('.zm-paneel button:has-text("Zet online")'); await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    assert.equal(x.mock.aantalCommits(), 1); const nieuw = x.mock.bestand(pad), oud = fs.readFileSync(path.join(REPO, pad));
    assert.ok(Buffer.isBuffer(nieuw) && !nieuw.equals(oud), 'het beeldbestand is vervangen (zelfde pad)'); void is;
    const na = x.mock.bestand('index.html'), voor = lees('index.html'), d = verschil(voor, na);
    assert.ok(d.nieuw.includes('Een nieuwe beschrijving &amp; meer') && K.ontcijfer(d.oud) === info.alt, 'alleen de alt-waarde veranderd');
    for (const p of paginas(REPO)) if (p !== 'index.html') assert.equal(x.mock.bestand(p), lees(p), p);
  });

  T('dezelfde tekst op meer pagina\'s: standaard alleen hier', async (s) => {
    const x = await open(s), { tekst, pags } = gedeeldeTekst();
    await openGedeeld(x, tekst);
    assert.equal(await x.page.isChecked('#zm-overal'), false, 'vinkje staat standaard uit');
    const paneel = await x.page.innerText('.zm-paneel');
    assert.match(paneel, /Deze tekst staat ook op:/); assert.match(paneel, /Daar ook aanpassen\?/); assert.doesNotMatch(paneel, /\.html/);
    assert.equal(await x.page.$$eval('.zm-ookop > li', (l) => l.length), Math.min(pags.length - 1, 6));
    await x.page.fill('.zm-paneel textarea', 'Alleen hier nieuwe tekst'); await x.page.click('.zm-paneel >> text=Toepassen');
    await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")');
    assert.doesNotMatch(await x.page.innerText('.zm-paneel'), /Ook aangepast op/);
    await x.page.click('.zm-paneel button:has-text("Zet online")'); await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    assert.deepEqual(paginas(REPO).filter((p) => x.mock.bestand(p) !== lees(p)), ['index.html']);
  });

  T('dezelfde tekst op meer pagina\'s: met vinkje overal op de echte pagina\'s, proefversies blijven gelijk', async (s) => {
    const x = await open(s), { tekst, pags } = gedeeldeTekst();
    await openGedeeld(x, tekst); await x.page.check('#zm-overal');
    await x.page.fill('.zm-paneel textarea', 'Gedeelde nieuwe tekst'); await x.page.click('.zm-paneel >> text=Toepassen');
    await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")');
    const ctrl = await x.page.innerText('.zm-paneel'); assert.match(ctrl, /Ook aangepast op:/); assert.doesNotMatch(ctrl, /\.html/);
    await x.page.click('.zm-paneel button:has-text("Zet online")'); await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    const gewijzigd = paginas(REPO).filter((p) => x.mock.bestand(p) !== lees(p)).sort();
    assert.deepEqual(gewijzigd, pags.slice().sort());
    for (const p of gewijzigd) { const d = verschil(lees(p), x.mock.bestand(p)); assert.equal(d.nieuw.trim(), 'Gedeelde nieuwe tekst'); assert.equal(K.norm(K.ontcijfer(d.oud)), tekst); }
  });

  T('gedeelde tekst overal aangepast, daarna op een andere pagina geopend en gesloten: opslaan lukt nog', async (s) => {
    const x = await open(s), { tekst, pags } = gedeeldeTekst(), andere = pags.find((p) => p !== 'index.html' && p !== '404.html');
    await openGedeeld(x, tekst); await x.page.check('#zm-overal');
    await x.page.fill('.zm-paneel textarea', 'Overal eerste keuze'); await x.page.click('.zm-paneel >> text=Toepassen');
    await naarPagina(x, andere);
    await x.page.click('text=Teksten op deze pagina'); await x.page.fill('#zm-filter', 'Overal eerste keuze'); await x.page.click('.zm-lijst button >> nth=0');
    await x.page.waitForSelector('.zm-paneel textarea'); await alleenHier(x.page); await x.page.click('.zm-paneel .zm-x');
    await opslaanEnOnline(x);
    assert.deepEqual(paginas(REPO).filter((p) => x.mock.bestand(p) !== lees(p)).sort(), pags.slice().sort());
  });

  const h1Tekst = (x, tekst) => x.frame.evaluate((t) => Array.from(document.querySelectorAll('[data-cms^="t"]')).some((e) => Array.from(e.childNodes).some((n) => n.nodeType === 3 && n.nodeValue.trim() === t)), tekst);
  async function openTekst(x, zoek) {      // opent de eerste tekst uit de lijst die op 'zoek' past
    await x.page.click('text=Teksten op deze pagina'); await x.page.fill('#zm-filter', zoek.slice(0, 25)); await x.page.click('.zm-lijst button >> nth=0');
    await x.page.waitForSelector('.zm-paneel textarea'); await alleenHier(x.page);
  }
  const toepassen = (x) => x.page.click('.zm-paneel .zm-knoppen .zm-primair');
  const tweede = (pags) => pags.find((p) => p !== 'index.html' && p !== '404.html');
  const nieuweWaarde = (x, p) => (x.mock.bestand(p) === lees(p) ? null : verschil(lees(p), x.mock.bestand(p)).nieuw.trim());
  async function eerstDaarDanOveral(x) {      // p2 apart op BBB, daarna op de startpagina AAA met «Daar ook aanpassen»
    const g = gedeeldeTekst(), p2 = tweede(g.pags);
    await naarPagina(x, p2); await openTekst(x, g.tekst); await x.page.fill('.zm-paneel textarea', 'Keuze BBB'); await toepassen(x);
    await naarPagina(x, 'index.html'); await openTekst(x, g.tekst); return { ...g, p2 };
  }
  const controle = async (x) => { await x.page.click('.zm-bar .zm-primair'); await x.page.waitForSelector('.zm-paneel details'); return x.page.$$eval('.zm-paneel .zm-item', (l) => l.map((i) => i.textContent)); };
  const online = async (x) => { await x.page.click('.zm-paneel button:has-text("Zet online")'); await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 }); };
  const naamVan = async (x) => (await x.page.textContent('.zm-pagkies .zm-pagnaam')).trim();

  T('eerst daar apart, dan overal, dan daar opnieuw: scherm, controle en commit zijn gelijk', async (s) => {
    const x = await open(s), { tekst, pags, p2 } = await eerstDaarDanOveral(x);
    await x.page.check('#zm-overal'); assert.match(await x.page.innerText('.zm-paneel'), /had je al iets anders/i, 'waarschuwing dat de aparte keuze vervangen wordt'); assert.doesNotMatch(await x.page.innerText('.zm-paneel'), /op Deze pagina/);
    await x.page.fill('.zm-paneel textarea', 'Keuze AAA'); await toepassen(x);
    await naarPagina(x, p2); const naam2 = await naamVan(x); assert.ok(await h1Tekst(x, 'Keuze AAA'));
    await openTekst(x, 'Keuze AAA'); assert.match(await x.page.innerText('.zm-paneel'), /al aangepast via de pagina/i); await x.page.fill('.zm-paneel textarea', 'Keuze CCC'); await toepassen(x);
    assert.ok(await h1Tekst(x, 'Keuze CCC'), 'het voorbeeld toont CCC');
    const items = await controle(x); assert.equal(items.length, 2);
    const van = items.find((i) => i.includes('Keuze AAA')), daar = items.find((i) => i.includes('Keuze CCC')); assert.ok(van && daar && !daar.includes('Keuze AAA'));
    assert.ok(!(await x.page.$$eval('.zm-paneel .zm-ookop li, .zm-paneel .zm-ookrest li', (l) => l.map((e) => e.textContent))).includes(naam2), 'AAA noemt p2 niet meer');
    await online(x); for (const p of pags) assert.equal(nieuweWaarde(x, p), p === p2 ? 'Keuze CCC' : 'Keuze AAA', p);
  });

  T('openen en sluiten op een pagina onder een gedeelde wijziging verandert niets', async (s) => {
    const x = await open(s), { tekst, pags } = gedeeldeTekst(), p2 = tweede(pags);
    await openTekst(x, tekst); await x.page.check('#zm-overal'); await x.page.fill('.zm-paneel textarea', 'Keuze AAA'); await toepassen(x);
    await naarPagina(x, p2); await openTekst(x, 'Keuze AAA'); await toepassen(x); await openTekst(x, 'Keuze AAA'); await x.page.click('.zm-paneel .zm-x');
    assert.equal((await controle(x)).length, 1); await online(x); for (const p of pags) assert.equal(nieuweWaarde(x, p), 'Keuze AAA', p);
  });

  T('«Oorspronkelijke tekst terugzetten» op een pagina onder een gedeelde wijziging werkt echt', async (s) => {
    const x = await open(s), { tekst, pags } = gedeeldeTekst(), p2 = tweede(pags);
    await openTekst(x, tekst); await x.page.check('#zm-overal'); await x.page.fill('.zm-paneel textarea', 'Keuze AAA'); await toepassen(x);
    await naarPagina(x, p2); const naam2 = await naamVan(x); await openTekst(x, 'Keuze AAA'); await x.page.click('.zm-paneel >> text=Oorspronkelijke tekst terugzetten');
    assert.ok(await h1Tekst(x, tekst), 'p2 toont weer de oude tekst'); assert.ok(!(await h1Tekst(x, 'Keuze AAA')));
    assert.equal((await controle(x)).length, 1);
    assert.ok(!(await x.page.$$eval('.zm-paneel .zm-ookop li, .zm-paneel .zm-ookrest li', (l) => l.map((e) => e.textContent))).includes(naam2));
    await online(x); for (const p of pags) assert.equal(nieuweWaarde(x, p), p === p2 ? null : 'Keuze AAA', p);
  });

  T('eerst overal, dan daar apart: de gedeelde wijziging noemt die pagina niet en overschrijft ze later niet', async (s) => {
    const x = await open(s), { tekst, pags } = gedeeldeTekst(), p2 = tweede(pags);
    await openTekst(x, tekst); await x.page.check('#zm-overal'); await x.page.fill('.zm-paneel textarea', 'Keuze AAA'); await toepassen(x);
    await naarPagina(x, p2); const naam2 = await naamVan(x); await openTekst(x, 'Keuze AAA'); await x.page.fill('.zm-paneel textarea', 'Keuze BBB'); await toepassen(x);
    await naarPagina(x, 'index.html'); await openTekst(x, 'Keuze AAA'); assert.match(await x.page.innerText('.zm-paneel'), /koos je al iets anders/i);
    await x.page.fill('.zm-paneel textarea', 'Keuze AAA2'); await toepassen(x);
    await controle(x); assert.ok(!(await x.page.$$eval('.zm-paneel .zm-ookop li, .zm-paneel .zm-ookrest li', (l) => l.map((e) => e.textContent))).includes(naam2));
    await online(x); for (const p of pags) assert.equal(nieuweWaarde(x, p), p === p2 ? 'Keuze BBB' : 'Keuze AAA2', p);
  });

  T('vinkje aan en weer uit, of Annuleren: de aparte keuze op de andere pagina blijft', async (s) => {
    const x = await open(s), { pags, p2 } = await eerstDaarDanOveral(x);
    await x.page.check('#zm-overal'); await x.page.fill('.zm-paneel textarea', 'Keuze AAA'); await x.page.click('.zm-paneel >> text=Annuleren');
    await openTekst(x, gedeeldeTekst().tekst); await x.page.check('#zm-overal'); await x.page.fill('.zm-paneel textarea', 'Keuze AAA'); await x.page.uncheck('#zm-overal'); await toepassen(x);
    await controle(x); await online(x); for (const p of pags) assert.equal(nieuweWaarde(x, p), p === p2 ? 'Keuze BBB' : p === 'index.html' ? 'Keuze AAA' : null, p);
  });

  T('tijdens het controleren en opslaan kan niets gewijzigd worden (niets raakt verloren)', async (s) => {
    const x = await open(s);
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Eerste keuze'); await toepassen(x);
    await x.page.route('**/contents/**', async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
    await x.page.click('.zm-bar .zm-primair'); await x.page.click('text=Teksten op deze pagina');
    if (await x.page.$('.zm-lijst button')) await x.page.click('.zm-lijst button >> nth=0');
    assert.equal(await x.page.$('.zm-paneel textarea'), null, 'geen tekstpaneel tijdens de controle');
    assert.match(await x.page.textContent('#zm-toast'), /Even wachten/);
    await x.page.waitForSelector('.zm-paneel details'); await online(x);
    assert.equal(verschil(lees('index.html'), x.mock.bestand('index.html')).nieuw.trim(), 'Eerste keuze');
  });

  T('een foto die nog verwerkt wordt gaat niet verloren: «Opslaan» wacht erop', async (s) => {
    const x = await open(s);
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Kop met foto'); await toepassen(x);
    await x.page.evaluate(() => { const echt = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (...a) { setTimeout(() => echt.apply(this, a), 1500); }; });
    const info = await x.frame.evaluate(() => { const i = Array.from(document.querySelectorAll('img[data-cms^="i"]')).find((im) => /\.(png|jpe?g|webp)$/i.test(im.getAttribute('src') || '') && im.getBoundingClientRect().width > 20); i.scrollIntoView({ block: 'center', behavior: 'instant' }); return { id: i.getAttribute('data-cms'), pad: i.getAttribute('src').replace(/^\//, '') }; });
    await x.page.waitForTimeout(400);
    const r = await x.frame.evaluate((i) => { const b = document.querySelector('img[data-cms="' + i + '"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, info.id);
    const fb = await (await x.page.$('#zm-frame')).boundingBox(); await x.page.mouse.click(fb.x + r.x, fb.y + r.y);
    await x.page.waitForSelector('.zm-paneel input[type=file]'); await x.page.setInputFiles('.zm-paneel input[type=file]', { name: 'nieuw.png', mimeType: 'image/png', buffer: PNG });
    await x.page.click('.zm-bar .zm-primair');
    assert.match(await x.page.textContent('#zm-toast'), /foto wordt nog verwerkt/); assert.equal(await x.page.$('.zm-paneel details'), null);
    await x.page.waitForFunction(() => /Foto vervangen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    const items = await controle(x); assert.equal(items.length, 2); await online(x);
    assert.ok(!x.mock.bestand(info.pad).equals(fs.readFileSync(path.join(REPO, info.pad))), 'de foto is mee opgeslagen');
  });

  T('smal scherm: de toetsvolgorde volgt het scherm', async (s) => {
    const x = await open(s, { viewport: { width: 390, height: 844 } });
    const volgorde = () => x.page.$$eval('.zm-r1 button', (l) => l.filter((e) => e.getClientRects().length).map((e) => ({ n: e.textContent.trim(), y: Math.round(e.getBoundingClientRect().top), x: Math.round(e.getBoundingClientRect().left) })));
    await x.page.click('.zm-meer'); const l = await volgorde(), gesorteerd = l.slice().sort((a, b) => a.y - b.y || a.x - b.x);
    assert.deepEqual(l.map((e) => e.n), gesorteerd.map((e) => e.n));
    await x.page.setViewportSize({ width: 1400, height: 900 }); await x.page.waitForTimeout(200); const b = await volgorde();
    assert.deepEqual(b.map((e) => e.n), b.slice().sort((p, q) => p.x - q.x).map((e) => e.n)); assert.equal(b[b.length - 1].n.startsWith('Opslaan'), true);
  });

  T('paginalijst: alleen echte pagina\'s, gewone namen in groepen, met zoekveld', async (s) => {
    const x = await open(s);
    await x.page.click('.zm-pagkies'); await x.page.waitForSelector('.zm-kies');
    const lijst = await x.page.$$eval('.zm-kies button[data-pad]', (l) => l.map((b) => ({ pad: b.dataset.pad, naam: b.textContent.trim() })));
    assert.deepEqual(lijst.map((e) => e.pad).sort(), echtePaginas().filter((p) => p !== '404.html').sort());
    for (const e of lijst) { assert.doesNotMatch(e.naam, /\.html|\/|&amp;/, e.pad + ' -> ' + e.naam); assert.ok(e.naam.length > 1, e.pad); }
    assert.equal(new Set(lijst.map((e) => e.naam)).size, lijst.length, 'geen twee pagina\'s met dezelfde naam');
    assert.deepEqual(await x.page.$$eval('.zm-kies h3', (l) => l.map((h) => h.textContent)), ['Hoofdpagina\'s', 'Diensten', 'Artikels', 'Sectoren']);
    assert.equal(lijst[0].pad, 'index.html'); assert.equal(lijst[0].naam, 'Startpagina');
    const naam = (p) => lijst.find((e) => e.pad === p).naam;
    assert.equal(naam('sector-horeca.html'), 'Horeca'); assert.equal(naam('diensten/ai.html'), 'AI die werk uit handen neemt'); assert.equal(naam('diensten.html'), 'Overzicht diensten');
    assert.ok(!x.mock.st.verzoeken.some((v) => /\/contents\/(v\d+|venster|beheer)\//.test(v)), 'proefversies worden niet eens opgehaald');
    await x.page.fill('#zm-zoekpagina', 'HORÉCA');
    assert.deepEqual(await zichtbaar(x.page, '.zm-kies button[data-pad]'), ['Horeca']); assert.deepEqual(await x.page.$$eval('.zm-kies h3', (l) => l.map((h) => h.textContent)), ['Sectoren']);
    await x.page.fill('#zm-zoekpagina', 'zzzqqq'); assert.match(await x.page.textContent('.zm-kies'), /Geen pagina gevonden/);
    await x.page.fill('#zm-zoekpagina', 'horeca'); await x.page.press('#zm-zoekpagina', 'Enter');
    await x.page.waitForFunction(() => { const f = document.getElementById('zm-frame'); return f.contentWindow.location.pathname.endsWith('/sector-horeca.html'); });
    assert.equal(await x.page.$('.zm-kies'), null); assert.match(await x.page.textContent('.zm-pagkies'), /Horeca/); assert.deepEqual(x.fouten, []);
  });

  T('een pagina buiten de lijst (proefversie) is niet aanpasbaar', async (s) => {
    const x = await open(s), proef = paginas(REPO).find((p) => /^v\d+\/index\.html$/.test(p));
    if (!proef) return;
    await x.page.evaluate((p) => { document.getElementById('zm-frame').src = '/' + p; }, proef);
    await x.page.waitForFunction(() => /kan je hier niet aanpassen/.test(document.body.textContent), null, { timeout: 15000 });
    await x.page.click('text=Teksten op deze pagina'); assert.match(await x.page.textContent('.zm-paneel'), /Geen teksten gevonden/);
    await naarPagina(x, 'index.html'); await klikOp(x.page, x.frame, 'h1[data-cms]');
  });

  T('controlescherm in klantentaal: Nu en Straks, techniek pas onder Details, Terug schrijft niets', async (s) => {
    const x = await open(s);
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Klantentaal kop'); await x.page.click('.zm-paneel >> text=Toepassen');
    await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")');
    const zonder = await x.page.innerText('.zm-paneel');
    assert.match(zonder, /Alleen de tekst die jij koos verandert\. De rest blijft zoals het is\./);
    assert.match(zonder, /nu/i); assert.match(zonder, /straks/i); assert.match(zonder, /Klantentaal kop/); assert.match(zonder, /Details/); assert.match(zonder, /Terug/);
    assert.doesNotMatch(zonder, /\.html|opbouw|eigenschappen|bestand|Zet live/i);
    assert.equal(await x.page.$eval('.zm-paneel details', (d) => d.open), false);
    await x.page.click('.zm-paneel summary'); const met = await x.page.innerText('.zm-paneel'); assert.match(met, /index\.html/); assert.match(met, /ongewijzigd/);
    await x.page.click('.zm-paneel button:has-text("Terug")'); assert.equal(await x.page.$('.zm-paneel'), null); assert.equal(x.mock.aantalCommits(), 0);
  });

  T('controlescherm bij een foto: geen bestandsnamen, Nu en Straks als beeld', async (s) => {
    const x = await open(s);
    const id = await x.frame.evaluate(() => Array.from(document.querySelectorAll('img[data-cms^="i"]')).find((im) => /\.(png|jpe?g|webp)$/i.test(im.getAttribute('src') || '') && im.getBoundingClientRect().width > 20).getAttribute('data-cms'));
    await x.frame.evaluate((i) => document.querySelector('img[data-cms="' + i + '"]').scrollIntoView({ block: 'center', behavior: 'instant' }), id); await x.page.waitForTimeout(400);
    const r = await x.frame.evaluate((i) => { const b = document.querySelector('img[data-cms="' + i + '"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, id);
    const fb = await (await x.page.$('#zm-frame')).boundingBox(); await x.page.mouse.click(fb.x + r.x, fb.y + r.y);
    await x.page.waitForSelector('.zm-paneel input[type=file]'); assert.doesNotMatch(await x.page.innerText('.zm-paneel'), /\.(png|jpe?g|webp|html)|assets\//i);
    await x.page.setInputFiles('.zm-paneel input[type=file]', { name: 'nieuw.png', mimeType: 'image/png', buffer: PNG });
    await x.page.waitForFunction(() => /Foto vervangen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    await x.page.click('.zm-paneel >> text=Toepassen'); await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")');
    const tx = await x.page.innerText('.zm-paneel');
    assert.match(tx, /Alleen de foto die jij koos verandert\. De rest blijft zoals het is\./); assert.match(tx, /overal op je website/); assert.match(tx, /Pagina: Startpagina/i);
    assert.doesNotMatch(tx, /\.(png|jpe?g|webp|html)|assets\//i); assert.equal(await x.page.$$eval('.zm-paneel img.zm-mini', (l) => l.length), 2);
  });

  for (const [taal, zin, knop, terug, ookLabel] of [['fr', 'Seul le texte que vous avez choisi change. Le reste ne change pas.', 'Mettre en ligne', 'Retour', 'Modifier là aussi ?'], ['en', 'Only the text you chose changes. Everything else stays as it is.', 'Put online', 'Back', 'Change it there too?']]) {
    T('controlescherm en vinkje in het ' + taal, async (s) => {
      const x = await open(s, { taal }), { tekst } = gedeeldeTekst();
      await x.page.click('button.zm-teksten'); await x.page.fill('#zm-filter', tekst.slice(0, 25)); await x.page.click('.zm-lijst button >> nth=0');
      await x.page.waitForSelector('#zm-overal'); assert.equal(await x.page.isChecked('#zm-overal'), false); assert.ok((await x.page.innerText('.zm-paneel')).includes(ookLabel));
      await x.page.fill('.zm-paneel textarea', 'Nouveau texte'); await x.page.click('.zm-paneel .zm-knoppen .zm-primair');
      await x.page.click('.zm-bar .zm-primair'); await x.page.waitForSelector('.zm-paneel details');
      const tx = await x.page.innerText('.zm-paneel'); assert.ok(tx.includes(zin), tx); assert.ok(tx.includes(knop)); assert.ok(tx.includes(terug));
      assert.doesNotMatch(tx, /\.html/);
    });
  }

  for (const [maat, vp] of [['gsm 360', { width: 360, height: 740 }], ['gsm 390', { width: 390, height: 844 }], ['700', { width: 700, height: 900 }], ['tablet 820', { width: 820, height: 1180 }], ['gsm liggend', { width: 844, height: 390 }]]) {
    T('smal scherm (' + maat + '): bovenaan alleen paginakeuze en Opslaan, de rest onder Meer; aanpassen en online zetten werkt', async (s) => {
      const x = await open(s, { viewport: vp, touch: true });
      const balk = () => zichtbaar(x.page, '.zm-bar button, .zm-bar select');
      assert.deepEqual(await balk(), ['Pagina: Startpagina', 'Opslaan', 'Meer']);
      assert.ok((await x.page.$eval('.zm-bar', (e) => e.getBoundingClientRect().height)) <= 70, 'balk is laag');
      await x.page.click('.zm-meer'); assert.equal(await x.page.getAttribute('.zm-meer', 'aria-expanded'), 'true');
      const open_ = await balk(); for (const k of ['Bewerken: aan', 'Teksten op deze pagina', 'Wat verandert er?', 'Computer', 'Tablet', 'Telefoon', 'Laatste opslag ongedaan maken', 'Uitloggen']) assert.ok(open_.includes(k), k + ' staat onder Meer');
      await x.page.keyboard.press('Escape'); assert.equal((await balk()).length, 3);
      await x.page.click('.zm-meer'); await x.page.click('text=Teksten op deze pagina');
      assert.equal((await balk()).length, 3, 'Meer klapt dicht na een keuze'); await x.page.waitForSelector('.zm-lijst button');
      await x.page.click('.zm-lijst button >> nth=0'); await x.page.waitForSelector('.zm-paneel textarea'); await alleenHier(x.page);
      const past = async () => { const r = await x.page.evaluate(() => { const p = document.querySelector('.zm-paneel').getBoundingClientRect(); return { l: p.left, r: p.right, t: p.top, b: p.bottom, w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth }; }); assert.ok(r.l >= 0 && r.r <= r.w && r.t >= 0 && r.b <= r.h + 1 && r.sw <= r.w, JSON.stringify(r)); };
      await past();
      const toepassenInBeeld = () => x.page.evaluate(() => { const b = Array.from(document.querySelectorAll('.zm-paneel .zm-knoppen button'))[0].getBoundingClientRect(), p = document.querySelector('.zm-paneel').getBoundingClientRect(); return b.top >= p.top && b.bottom <= Math.min(p.bottom, innerHeight) + 1; });
      assert.ok(await toepassenInBeeld(), '«Toepassen» staat in beeld zonder scrollen');
      await x.page.click('.zm-paneel .zm-x'); await x.page.click('.zm-meer'); await x.page.click('text=Teksten op deze pagina'); await x.page.fill('#zm-filter', gedeeldeTekst().tekst.slice(0, 25)); await x.page.click('.zm-lijst button >> nth=0'); await x.page.waitForSelector('#zm-overal');
      assert.ok(await toepassenInBeeld(), '«Toepassen» staat ook bij een lange lijst in beeld'); await past(); await x.page.click('.zm-paneel .zm-x');
      await x.page.click('.zm-meer'); await x.page.click('text=Teksten op deze pagina'); await x.page.click('.zm-lijst button >> nth=0'); await x.page.waitForSelector('.zm-paneel textarea'); await alleenHier(x.page);
      await x.page.fill('.zm-paneel textarea', 'Smal scherm tekst'); await x.page.click('.zm-paneel >> text=Toepassen');
      await x.page.click('.zm-bar .zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")'); await past();
      assert.ok(await x.page.isVisible('.zm-paneel button:has-text("Zet online")'));
      const kn = await x.page.$eval('.zm-paneel .zm-knoppen', (e) => { const b = e.getBoundingClientRect(); return b.bottom <= innerHeight + 1 && b.top >= 0; }); assert.ok(kn, 'de knoppen zijn zonder scrollen bereikbaar');
      await x.page.click('.zm-paneel button:has-text("Zet online")'); await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
      assert.ok(x.mock.bestand('index.html').includes('Smal scherm tekst'));
      await x.page.click('.zm-pagkies'); await x.page.waitForSelector('.zm-kies'); await past(); await x.page.fill('#zm-zoekpagina', 'horeca'); await x.page.click('.zm-kies button[data-pad="sector-horeca.html"]');
      await x.page.waitForFunction(() => document.getElementById('zm-frame').contentWindow.location.pathname.endsWith('/sector-horeca.html'));
      assert.deepEqual(x.fouten, []);
    });
  }

  T('breed scherm: alle knoppen zichtbaar, geen «Meer»', async (s) => {
    const x = await open(s);
    const b = await zichtbaar(x.page, '.zm-bar button, .zm-bar select');
    assert.ok(!b.includes('Meer')); for (const k of ['Pagina: Startpagina', 'Bewerken: aan', 'Teksten op deze pagina', 'Wat verandert er?', 'Opslaan', 'Computer', 'Laatste opslag ongedaan maken', 'Uitloggen']) assert.ok(b.includes(k), k);
  });

  T('taal van de editor: Frans en Engels', async (s) => {
    const x = await open(s, { taal: 'fr' });
    assert.ok(await x.page.$('text=Enregistrer')); assert.ok(await x.page.$('text=Qu\'est-ce qui change ?')); assert.equal(await x.page.evaluate(() => document.documentElement.lang), 'fr');
    await x.page.selectOption('select[aria-label="Langue de l\'éditeur"]', 'en'); await x.page.waitForSelector('text=What changes?');
    assert.ok(await x.page.$('text=Undo last save')); assert.equal(await x.page.evaluate(() => document.documentElement.lang), 'en');
  });

  T('na de publicatie meldt de editor «Klaar» en toont de gepubliceerde pagina', async (s) => {
    const x = await open(s, { mock: { vertraging: 2500 } });
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Gepubliceerde kop'); await x.page.click('.zm-paneel >> text=Toepassen');
    await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")'); await x.page.click('.zm-paneel button:has-text("Zet online")');
    await x.page.waitForFunction(() => /Klaar: de site is bijgewerkt/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 30000 });
    const f = await wachtOpFrame(x.page); assert.match(await f.evaluate(() => document.querySelector('h1[data-cms]').textContent), /Gepubliceerde kop/);
    assert.equal(await x.page.isDisabled('.zm-primair'), true);
  });

  T('laatste opslag ongedaan maken zet de site terug', async (s) => {
    const x = await open(s), voor = lees('index.html');
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Te herstellen kop'); await x.page.click('.zm-paneel >> text=Toepassen');
    await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")'); await x.page.click('.zm-paneel button:has-text("Zet online")');
    await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    assert.notEqual(x.mock.bestand('index.html'), voor);
    await x.page.click('text=Laatste opslag ongedaan maken'); await x.page.waitForFunction(() => /Ongedaan gemaakt/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    assert.equal(x.mock.bestand('index.html'), voor, 'precies zoals voor de opslag'); assert.equal(x.mock.aantalCommits(), 2);
  });

  T('na opslaan blijft de wijziging zichtbaar en kan ze opnieuw aangepast worden (voor de publicatie klaar is)', async (s) => {
    const x = await open(s, { mock: { vertraging: 60000 } });      // de "site" wordt pas na 60 s bijgewerkt
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.fill('.zm-paneel textarea', 'Eerste versie kop'); await x.page.click('.zm-paneel >> text=Toepassen');
    await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")'); await x.page.click('.zm-paneel button:has-text("Zet online")');
    await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    assert.match(await x.frame.evaluate(() => document.querySelector('h1[data-cms]').textContent), /Eerste versie kop/);
    await klikOp(x.page, x.frame, 'h1[data-cms]'); await x.page.waitForSelector('.zm-paneel textarea');
    assert.match(await x.page.inputValue('.zm-paneel textarea'), /Eerste versie kop/); await x.page.fill('.zm-paneel textarea', 'Tweede versie kop'); await x.page.click('.zm-paneel >> text=Toepassen');
    await x.page.click('.zm-primair'); await x.page.waitForSelector('.zm-paneel button:has-text("Zet online")'); await x.page.click('.zm-paneel button:has-text("Zet online")');
    await x.page.waitForFunction(() => /Opgeslagen/.test(document.getElementById('zm-toast')?.textContent || ''), null, { timeout: 10000 });
    for (let i = 0; i < 100 && x.mock.aantalCommits() < 2; i++) await new Promise((ok) => setTimeout(ok, 100));
    assert.equal(x.mock.aantalCommits(), 2); const d = verschil(lees('index.html'), x.mock.bestand('index.html')); assert.equal(d.nieuw.trim(), 'Tweede versie kop');
  });
}

test('de oude editor staat nog ongewijzigd in beheer/oud en verwijst naar zijn eigen bestanden', () => {
  const idx = lees('beheer/oud/index.html'); assert.match(idx, /src="editor\.js"/); assert.match(idx, /href="editor\.css"/); assert.ok(fs.existsSync(path.join(REPO, 'beheer/oud/editor.js')));
  assert.match(lees('beheer/oud/editor.js'), /new URL\('\.\.\/\.\.\/', location\.href\)/);
});
