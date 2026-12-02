'use strict';
// Testy příjmu nabídek ze Softrealu: node --test tests/softreal.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createMock, detailXml, userXml } = require('./mock-softreal');

const SECRET = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0a1b2c3d4';
let mock, port, sr;
const PHOTO = (n) => Buffer.from('JPEGDATA-' + n + '-'.repeat(200));

test.before(async () => {
  mock = createMock();
  port = await mock.listen();
  Object.assign(process.env, {
    SUPABASE_URL: 'http://127.0.0.1:' + port, SUPABASE_SERVICE_KEY: 'svc', CRON_SECRET: 'cron',
    SOFTREAL_URL: 'http://127.0.0.1:' + port, SOFTREAL_ALLOW_ANY_HOST: '1', SOFTREAL_CHANNEL_ID: '1002', SOFTREAL_SECRET: SECRET,
    DEPLOY_HOOK_URL: `http://127.0.0.1:${port}/deploy`, DEPLOY_HOOK_ALLOW_ANY_HOST: '1', PUBLIC_URL: 'https://pronajmyzapad.cz',
  });
  sr = require('../lib/softreal');
  // zkušební zpracování obrázků: velká = obsah, miniatura = zkrácený obsah
  sr.setImageProcessor(async (buf) => ({ large: Buffer.concat([Buffer.from('L'), buf]), thumb: Buffer.concat([Buffer.from('T'), buf.subarray(0, 20)]) }));
});
test.after(() => mock.close());
test.beforeEach(() => {
  for (const t of ['listings', 'listing_raw', 'listing_photos']) mock.tables[t].length = 0;
  Object.assign(mock.tables.sync_state[0], { dirty: false, dirty_since: null, last_deploy_at: null });
  mock.files.clear(); mock.deploys.length = 0;
  Object.assign(mock.softreal, { calls: [], down: false });
  mock.softreal.details.clear(); mock.softreal.users.clear(); mock.softreal.photos.clear(); mock.softreal.badChecksum.clear();
});

const call = (query, method = 'GET') => sr.handleSoftreal({ method, query: { channel_id: '1002', secret: SECRET, ...query }, headers: {} });
const add = (id) => call({ softrealAction: 'add', id });
function publish(id, o = {}) {
  const images = (o.photos || [1, 2]).map((n, i) => ({ seq: i, export_id: `${id}img${n}`, caption: 'Foto ' + n }));
  images.forEach((im) => mock.softreal.photos.set(im.export_id, PHOTO(im.export_id)));
  mock.softreal.details.set(id, detailXml({ id, images, ...o }));
  mock.softreal.users.set('5', userXml('Soňa', 'Petříková', '603 382 392'));
}
const listing = (id) => mock.tables.listings.find((r) => r.softreal_id === id);

test('XML parser: entity, CDATA, opakované značky, chyby', () => {
  const t = sr.parseXml('<?xml version="1.0"?><a><r><x>1 &amp; 2</x><y><![CDATA[<b>&amp;</b>]]></y></r><r><x>&#x41;&lt;</x></r><e/></a>');
  assert.deepEqual(t.a.r.map((r) => r.x), ['1 & 2', 'A<']);
  assert.equal(t.a.r[0].y, '<b>&amp;</b>');
  assert.equal(t.a.e, '');
  assert.throws(() => sr.parseXml('<a><b></a>'));
  assert.throws(() => sr.parseXml('<a><b>'));
});

test('mapování: byt k pronájmu, cena na měsíc, dispozice z názvu, vybavení, makléř', () => {
  const d = sr.extractDetail(sr.parseXml(detailXml({ id: '1', xitems: [['equiped', 3], ['floor', '3. patro'], ['energy_efficiency_rating', 'C - úsporná'], ['available_from', '2026-12-15']], checks: [['Balkon', 1], ['Sklep', 0], ['Výtah', 1]] })));
  const m = sr.mapListing(d, { firstname: 'Vít', surname: 'Čirik', phone_main: '776 686 776' });
  assert.equal(m.state, 'active');
  assert.deepEqual([m.data.type, m.data.disposition, m.data.area_m2, m.data.rent_czk], ['Byt', '2+kk', 54, 15000]);
  assert.deepEqual([m.data.furnished, m.data.floor, m.data.energy_class, m.data.available_from], ['ano', '3. patro', 'C', '2026-12-15']);
  assert.deepEqual(m.data.features, ['Balkon', 'Výtah']);
  assert.equal(m.data.description, 'Světlý byt.\nBalkon.');
  assert.deepEqual([m.data.contact_name, m.data.contact_phone], ['Vít Čirik', '776 686 776']);
});

test('mapování: ceny v jiných jednotkách, bez ceny, cizí měna', () => {
  const rent = (o) => sr.mapListing(sr.extractDetail(sr.parseXml(detailXml({ id: '1', ...o }))), null).data;
  assert.equal(rent({ price: 300, unit: 4 }).rent_czk, 300 * 54);        // Kč za m² a měsíc
  assert.equal(rent({ price: 180000, unit: 5 }).rent_czk, 15000);        // za rok
  assert.equal(rent({ price: 0 }).rent_czk, null);                       // cena se nezobrazuje
  const eur = rent({ price: 700, cur: 2 }); assert.equal(eur.rent_czk, null); assert.match(eur.price_note, /700 EUR/);
});

test('mapování: na web nepatří prodej, pozemek ani nabídka bez obce', () => {
  const ex = (o) => sr.mapListing(sr.extractDetail(sr.parseXml(detailXml({ id: '1', ...o }))), null).excluded;
  assert.ok(ex({ bus: 1 })); assert.ok(ex({ cat: 3 })); assert.ok(ex({ city: '' }));
  assert.equal(ex({ cat: 6 }), undefined);
});

test('stav: aktivní, rezervace, pronajato, archiv a příprava', () => {
  assert.deepEqual(['0', '1', '3', '2', '4'].map((s) => sr.stateOf({ sr_status: s })), ['active', 'reserved', 'rented', 'hidden', 'hidden']);
  assert.deepEqual(['2', '1', '0'].map((s) => sr.stateOf({ sr_extra_info: s })), ['active', 'reserved', 'rented']);
  assert.equal(sr.stateOf({}), 'active');
});

test('zabezpečení: špatný secret, špatný kanál, chybná metoda a akce, nic se nezapíše', async () => {
  publish('14811');
  assert.equal((await call({ softrealAction: 'add', id: '14811', secret: 'špatné' })).status, 403);
  assert.equal((await call({ softrealAction: 'add', id: '14811', secret: '' })).status, 403);
  assert.equal((await call({ softrealAction: 'add', id: '14811', channel_id: '1003' })).status, 403);
  assert.equal((await call({ softrealAction: 'add', id: '14811' }, 'POST')).status, 405);
  assert.equal((await call({ softrealAction: 'smaz', id: '14811' })).status, 400);
  assert.equal((await call({ softrealAction: 'add', id: '1; drop table' })).status, 400);
  assert.equal(mock.tables.listings.length, 0); assert.equal(mock.softreal.calls.length, 0);
});

test('add: uloží nabídku, zpracuje fotky, vrátí adresu a označí web ke zveřejnění', async () => {
  publish('14811', { xitems: [['sr_status', 0]] });
  const r = await add('14811');
  assert.equal(r.status, 200); assert.equal(r.body.message, 'OK');
  const row = listing('14811');
  assert.equal(row.state, 'active');
  assert.equal(row.slug, 'pronajem-bytu-2-kk-54-m2-14811');
  assert.equal(r.body.url, `https://pronajmyzapad.cz/nabidky/${row.slug}/`);
  assert.equal(row.photos.length, 2);
  assert.match(row.photos[0].url, /\/storage\/v1\/object\/public\/listing-photos\/14811\/000-[0-9a-f]{8}\.jpg$/);
  assert.equal(row.photos[0].alt, 'Foto 1');
  assert.equal([...mock.files.keys()].length, 4);                         // velká a miniatura u každé fotky
  assert.equal(mock.tables.sync_state[0].dirty, true);
  assert.equal(mock.deploys.length, 0);                                   // krátce po změně se zatím nesestavuje (sloučení změn)
  assert.ok(!JSON.stringify(row).includes('Tajná'), 'ulice nesmí do veřejných dat');
  assert.ok(!('raw' in row) && mock.tables.listing_raw.length === 1);
});

test('SSRF: parametr system se ignoruje, stahuje se jen ze SOFTREAL_URL', async () => {
  publish('14811');
  const system = Buffer.from('http://127.0.0.1:9/evil').toString('base64');
  const r = await call({ softrealAction: 'add', id: '14811', system });
  assert.equal(r.body.message, 'OK');
  assert.ok(mock.softreal.calls.every((c) => /^(detail|users_detail|file):/.test(c)));
});

test('sestavení webu: po prodlevě a hotových fotkách jednou, další změny se sloučí', async () => {
  publish('1'); publish('2');
  await add('1'); await add('2');
  assert.equal(mock.deploys.length, 0);
  const r = await sr.maybeDeploy({ minAgeMs: 0 });
  assert.equal(r.deployed, true); assert.equal(mock.deploys.length, 1);
  assert.equal(mock.tables.sync_state[0].dirty, false);
  assert.equal((await sr.maybeDeploy({ minAgeMs: 0 })).deployed, false);  // není co zveřejnit
  await add('1');                                                         // další změna
  assert.equal((await sr.maybeDeploy({ minAgeMs: 0 })).deployed, false);  // právě proběhlo sestavení (ochrana proti dávce)
});

test('fotky: vadný kontrolní součet se zopakuje a po 5 pokusech selže, ostatní fotky fungují', async () => {
  publish('1', { photos: [1, 2] });
  mock.softreal.badChecksum.add('1img2');
  await add('1');
  assert.equal(listing('1').photos.length, 1);
  const bad = mock.tables.listing_photos.find((p) => p.export_id === '1img2');
  assert.equal(bad.status, 'pending'); assert.equal(bad.tries, 1); assert.match(bad.error, /md5/);
  for (let i = 0; i < 4; i++) await sr.processPhotos(5000);
  assert.equal(bad.status, 'failed'); assert.equal(bad.tries, 5);
  assert.equal((await sr.maybeDeploy({ minAgeMs: 0 })).deployed, true);   // selhané fotky sestavení nezdržují
  mock.softreal.badChecksum.clear();
});

test('změna: nová cena, odebraná a přidaná fotka; adresa stránky se nemění', async () => {
  publish('1', { photos: [1, 2], caption: 'Byt 2+kk', price: 15000 });
  await add('1');
  const slug = listing('1').slug, firstPaths = [...mock.files.keys()];
  publish('1', { photos: [2, 3], caption: 'Byt 2+kk po rekonstrukci', price: 16500 });
  const r = await add('1');
  const row = listing('1');
  assert.equal(row.slug, slug); assert.equal(r.body.url, `https://pronajmyzapad.cz/nabidky/${slug}/`);
  assert.equal(row.data.rent_czk, 16500); assert.equal(row.data.title, 'Byt 2+kk po rekonstrukci');
  assert.equal(row.photos.length, 2);
  assert.ok(![...mock.files.keys()].some((p) => p.includes('000-') && firstPaths.includes(p) && p.endsWith('.jpg') && row.photos.every((x) => !x.url.endsWith(p))), 'odebraná fotka je pryč');
  assert.deepEqual(mock.tables.listing_photos.map((p) => p.export_id).sort(), ['1img2', '1img3']);
});

test('stavy: rezervace, pronajato (s datem), archiv skryje nabídku i s fotkami', async () => {
  publish('1', { xitems: [['sr_status', 1]] }); await add('1');
  assert.equal(listing('1').state, 'reserved');
  publish('1', { xitems: [['sr_status', 3]] }); await add('1');
  assert.equal(listing('1').state, 'rented'); const at = listing('1').rented_at; assert.ok(at);
  await add('1'); assert.equal(listing('1').rented_at, at);               // datum pronajmutí se nepřepisuje
  publish('1', { xitems: [['sr_status', 2]] }); await add('1');
  assert.equal(listing('1').state, 'hidden');
});

test('delete: nabídku skryje, smaže fotky a syrová data; neexistující nabídka vrací OK', async () => {
  publish('1'); await add('1');
  assert.ok(mock.files.size > 0);
  const r = await call({ softrealAction: 'delete', id: '1' });
  assert.deepEqual(r.body, { message: 'OK' });
  assert.equal(listing('1').state, 'hidden'); assert.deepEqual(listing('1').data, {});
  assert.equal(mock.files.size, 0); assert.equal(mock.tables.listing_raw.length, 0); assert.equal(mock.tables.listing_photos.length, 0);
  assert.deepEqual((await call({ softrealAction: 'delete', id: '999' })).body, { message: 'OK' });
});

test('list: vrací jen nabídky, které web drží (ne skryté)', async () => {
  publish('1'); publish('2'); await add('1'); await add('2');
  await call({ softrealAction: 'delete', id: '2' });
  const r = await call({ softrealAction: 'list' });
  assert.deepEqual(r.body, { message: 'OK', list: [{ softreal_id: 1 }] });
});

test('nepatří na web: prodej vrátí silent a případnou starou nabídku skryje', async () => {
  publish('1'); await add('1');
  publish('1', { bus: 1 });
  const r = await add('1');
  assert.equal(r.body.silent, true); assert.equal(listing('1').state, 'hidden');
  publish('2', { cat: 3 }); assert.equal((await add('2')).body.silent, true);
  assert.equal(listing('2'), undefined);
});

test('nabídka není přiřazena ke kanálu: srozumitelná chyba pro Softreal, žádný pád', async () => {
  const r = await add('777');
  assert.equal(r.status, 200); assert.match(r.body.message, /není přiřazena/);
});

test('Softreal nedostupný: chyba jako message (HTTP 200), nic se nerozbije a secret se nelogue', async () => {
  publish('1'); mock.softreal.down = true;
  const logs = []; const orig = console.error; console.error = (...a) => logs.push(a.join(' '));
  try { const r = await add('1'); assert.equal(r.status, 200); assert.match(r.body.message, /nepodařilo/); }
  finally { console.error = orig; }
  assert.ok(!logs.join('\n').includes(SECRET));
  assert.equal(mock.tables.listings.length, 0);
});

test('chybějící makléř nesmí shodit import', async () => {
  publish('1'); mock.softreal.users.clear();
  const r = await add('1');
  assert.equal(r.body.message, 'OK'); assert.equal(listing('1').data.contact_name, undefined);
});

test('cron: bez tajemství 401, jinak dokončí fotky a spustí sestavení', async () => {
  assert.equal((await sr.handleSoftrealSync({ headers: {} })).status, 401);
  assert.equal((await sr.handleSoftrealSync({ headers: { authorization: 'Bearer špatně' } })).status, 401);
  publish('1', { photos: [1] });
  mock.softreal.badChecksum.add('1img1');
  await add('1'); assert.equal(listing('1').photos.length, 0);
  mock.softreal.badChecksum.clear();
  Object.assign(mock.tables.sync_state[0], { dirty_since: new Date(Date.now() - 3600000).toISOString() });
  const r = await sr.handleSoftrealSync({ headers: { authorization: 'Bearer cron' } });
  assert.equal(r.status, 200); assert.equal(r.body.fotek, 1);
  assert.equal(listing('1').photos.length, 1);
  assert.equal(r.body.sestaveni.deployed, true); assert.equal(mock.deploys.length, 1);
});

test('skutečné zmenšení fotek (sharp): velká max. 1600 px, miniatura max. 640 px, JPEG', async (t) => {
  let sharp; try { sharp = require('sharp'); } catch { return t.skip('sharp není nainstalovaný'); }
  const src = await sharp({ create: { width: 3200, height: 2400, channels: 3, background: { r: 120, g: 160, b: 200 } } }).jpeg().toBuffer();
  sr.setImageProcessor(null);
  try {
    publish('1', { photos: [1] }); mock.softreal.photos.set('1img1', src);
    assert.equal((await add('1')).body.message, 'OK');
    const files = [...mock.files.entries()];
    const large = files.find(([p]) => !p.endsWith('-t.jpg'))[1], thumb = files.find(([p]) => p.endsWith('-t.jpg'))[1];
    const ml = await sharp(large).metadata(), mt = await sharp(thumb).metadata();
    assert.equal(ml.format, 'jpeg'); assert.equal(ml.width, 1600); assert.equal(ml.height, 1200);
    assert.equal(mt.width, 640); assert.ok(large.length < src.length);
  } finally {
    sr.setImageProcessor(async (buf) => ({ large: Buffer.concat([Buffer.from('L'), buf]), thumb: Buffer.concat([Buffer.from('T'), buf.subarray(0, 20)]) }));
  }
});
