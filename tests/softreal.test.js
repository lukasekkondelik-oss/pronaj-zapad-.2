'use strict';
// Testy příjmu nabídek ze Softrealu podle návodu „Softreal Web Exporter“: node --test tests/softreal.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createMock, detailXml, userXml } = require('./mock-softreal');

const SECRET = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0a1b2c3d4';
let mock, port, sr;
const JPEG = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF-' + n + '-'.repeat(200))]);
const fakeProcessor = async (buf) => ({ large: Buffer.concat([Buffer.from('L'), buf]), thumb: Buffer.concat([Buffer.from('T'), buf.subarray(0, 20)]) });
const SYSTEM = Buffer.from('https://s2.system.softreal.cz/alfa').toString('base64');

test.before(async () => {
  mock = createMock();
  port = await mock.listen();
  Object.assign(process.env, {
    SUPABASE_URL: 'http://127.0.0.1:' + port, SUPABASE_SERVICE_KEY: 'svc', CRON_SECRET: 'cron',
    SOFTREAL_ALLOW_ANY_HOST: '1', SOFTREAL_SECRET: SECRET,
    DEPLOY_HOOK_URL: `http://127.0.0.1:${port}/deploy`, DEPLOY_HOOK_ALLOW_ANY_HOST: '1', PUBLIC_URL: 'https://pronajmyzapad.cz',
  });
  sr = require('../lib/softreal');
  sr.setImageProcessor(fakeProcessor);
});
test.after(() => mock.close());
test.beforeEach(() => {
  for (const t of ['listing_locks', 'listings', 'listing_raw', 'listing_photos']) mock.tables[t].length = 0;
  Object.assign(mock.tables.sync_state[0], { dirty: false, dirty_since: null, last_deploy_at: null });
  mock.files.clear(); mock.deploys.length = 0;
  Object.assign(mock.softreal, { calls: [], queries: [], down: false, dbDown: false, deployFail: false });
  for (const k of ['details', 'users', 'photos']) mock.softreal[k].clear();
  mock.softreal.badChecksum.clear(); mock.softreal.redirect.clear();
  process.env.SOFTREAL_ALLOW_ANY_HOST = '1';
  process.env.DEPLOY_HOOK_URL = `http://127.0.0.1:${port}/deploy`;
});

// systém ukazuje na zkušební Softreal (adresa se do webu dostane v parametru `system`)
const sys = () => Buffer.from(`http://127.0.0.1:${port}/alfa`).toString('base64');
const call = (query, method = 'GET') => sr.handleSoftreal({ method, query: { system: sys(), channel_id: '1002', secret: SECRET, ...query }, headers: {} });
const add = (id, extra) => call({ softrealAction: 'add', id, ...extra });
function publish(id, o = {}) {
  const images = (o.photos || [1, 2]).map((n, i) => ({ seq: i + 1, export_id: `${id}img${n}`, caption: 'Foto ' + n, room: o.rooms && o.rooms[i] }));
  images.forEach((im) => mock.softreal.photos.set(im.export_id, JPEG(im.export_id)));
  mock.softreal.details.set(id, detailXml({ id, images, ...o }));
  mock.softreal.users.set('5', userXml('Soňa', 'Petříková', '603 382 392'));
}
const listing = (id) => mock.tables.listings.find((r) => r.softreal_id === id);
const mapped = (o, user = null) => sr.mapListing(sr.extractDetail(sr.parseXml(detailXml({ id: '1', ...o }))), user);

test('XML parser: entity, CDATA, opakované značky, chyby', () => {
  const t = sr.parseXml('<?xml version="1.0"?><a><r><x>1 &amp; 2</x><y><![CDATA[<b>&amp;</b>]]></y></r><r><x>&#x41;&lt;</x></r><e/></a>');
  assert.deepEqual(t.a.r.map((r) => r.x), ['1 & 2', 'A<']);
  assert.equal(t.a.r[0].y, '<b>&amp;</b>'); assert.equal(t.a.e, '');
  assert.throws(() => sr.parseXml('<a><b></a>')); assert.throws(() => sr.parseXml('<a><b>')); assert.throws(() => sr.parseXml('text bez značek'));
});

test('mapování: byt k pronájmu podle polí z návodu (sr_*, _name, 1 = ano, -1 = ne)', () => {
  const m = mapped({ xitems: [['sr_flat_kind', 3], ['sr_flat_kind_name', '2+kk'], ['sr_usable_area', 61], ['sr_floor_number', 3], ['sr_floors', 5], ['furnished', 3], ['ready_date', '2099-12-15'],
    ['energy_efficiency_rating', 3], ['energy_efficiency_rating_name', 'C - Úsporná'], ['sr_balcony', 1], ['sr_cellar', -1], ['sr_lift', 1], ['sr_pool', 0], ['sr_status', 0]] },
  { degree: 'Ing.', firstname: 'Vít', surname: 'Čirik', phone_main: '776 686 776', is_valid: '1' });
  assert.equal(m.state, 'active');
  assert.deepEqual([m.data.type, m.data.disposition, m.data.area_m2, m.data.rent_czk, m.data.floor], ['Byt', '2+kk', 61, 15000, '3 z 5']);
  assert.deepEqual([m.data.furnished, m.data.energy_class, m.data.available_from], ['castecne', 'C', '2099-12-15']);
  assert.deepEqual(m.data.features, ['Balkon', 'Výtah'], '-1 a 0 se nesmí ukázat jako ano');
  assert.deepEqual([m.data.contact_name, m.data.contact_phone], ['Ing. Vít Čirik', '776 686 776']);
});

test('mapování: dispozice a plocha se dohledají z názvu, PENB podle čísla', () => {
  const m = mapped({ caption: 'Pronájem bytu 1+1, 38 m²', xitems: [['energy_efficiency_rating', 5]] });
  assert.deepEqual([m.data.disposition, m.data.area_m2, m.data.energy_class], ['1+1', 38, 'E']);
});

test('mapování: cena 0 (skrytá) a 1 („Info v RK“) není částka, jednotky a měny', () => {
  assert.equal(mapped({ price: 0 }).data.rent_czk, null);
  assert.equal(mapped({ price: 1 }).data.rent_czk, null);
  assert.equal(mapped({ price: 300, unit: 4 }).data.rent_czk, 300 * 54);
  assert.equal(mapped({ price: 180000, unit: 5 }).data.rent_czk, 15000);
  const usd = mapped({ price: 700, cur: 3 }).data; assert.equal(usd.rent_czk, null); assert.match(usd.price_note, /700 USD/);
  assert.match(mapped({ price: 700, cur: 2 }).data.price_note, /700 EUR/);
});

test('mapování: popis bez HTML, &amp; se převede zpátky jednou', () => {
  const m = mapped({ desc: 'Světlý byt &amp; velký balkon.<br><script>x()</script>Druhý řádek' });   // v XML zapsané jako &amp;amp;
  assert.equal(m.data.description, 'Světlý byt & velký balkon.\nx()Druhý řádek');
});

test('mapování: makléř s is_valid 0 se nezobrazí; na web nepatří prodej, pozemek, projekt ani nabídka bez obce', () => {
  assert.equal(mapped({}, { firstname: 'A', surname: 'B', phone_main: '1', is_valid: '0' }).data.contact_name, undefined);
  assert.ok(mapped({ bus: 1 }).excluded); assert.ok(mapped({ cat: 3 }).excluded); assert.ok(mapped({ prefix: 'D' }).excluded);
  assert.ok(mapped({ prefix: 'C' }).excluded); assert.ok(mapped({ prefix: 'F' }).excluded); assert.ok(mapped({ city: '' }).excluded);
  assert.equal(mapped({ cat: 6 }).excluded, undefined);
});

test('stav podle sr_status: 0/5/6 zobrazit, 1 rezervace, 3 pronajato, 2 a 4 skrýt; sr_extra_info se nepoužívá', () => {
  assert.deepEqual(['0', '5', '6', '1', '3', '2', '4'].map((s) => sr.stateOf({ sr_status: s })), ['active', 'active', 'active', 'reserved', 'rented', 'hidden', 'hidden']);
  assert.equal(sr.stateOf({ sr_extra_info: '0' }), 'active'); assert.equal(sr.stateOf({}), 'active');
});

test('heslo: špatné, prázdné i chybějící vrátí 403 jako první, nic se nezapíše ani nestáhne', async () => {
  publish('14811');
  for (const secret of ['špatné', '', undefined]) assert.equal((await call({ softrealAction: 'add', id: '14811', secret })).status, 403);
  assert.equal((await call({ softrealAction: 'list', secret: 'špatné' })).status, 403);
  assert.equal((await call({ softrealAction: 'add', id: '14811', secret: SECRET.slice(0, -1) })).status, 403);
  assert.equal(mock.tables.listings.length, 0); assert.equal(mock.softreal.calls.length, 0);
  const keep = process.env.SOFTREAL_SECRET; delete process.env.SOFTREAL_SECRET;
  try { assert.equal((await call({ softrealAction: 'list', secret: 'cokoli' })).status, 403, 'bez nastaveného hesla se odmítnou všechna volání'); }
  finally { process.env.SOFTREAL_SECRET = keep; }
});

test('adresa Softrealu (system): jen https na softreal.cz, celá doména, bez přihlašovacích údajů; jinak 400 a nic se nestahuje', async () => {
  delete process.env.SOFTREAL_ALLOW_ANY_HOST;
  const b64 = (u) => Buffer.from(u).toString('base64');
  const bad = ['http://s2.system.softreal.cz/alfa', 'https://softreal.cz.utok.example/alfa', 'https://evilsoftreal.cz/', 'https://s2.system.softreal.cz@evil.example/',
    'https://user:pw@s2.system.softreal.cz/alfa', 'https://s2.system.softreal.cz:8443/alfa', 'https://127.0.0.1/x', 'neni-adresa'];
  for (const u of bad) assert.equal((await call({ softrealAction: 'add', id: '1', system: b64(u) })).status, 400, u);
  assert.equal((await call({ softrealAction: 'add', id: '1', system: '' })).status, 400);
  assert.equal(sr.softrealBase(b64('https://s2.system.softreal.cz/alfa/')), 'https://s2.system.softreal.cz/alfa');
  assert.equal(sr.softrealBase(b64('https://softreal.cz')), 'https://softreal.cz');
  assert.equal(sr.softrealBase(SYSTEM.replace(/\+/g, ' ')), 'https://s2.system.softreal.cz/alfa', 'mezera z „+“ se opraví');
  assert.equal(mock.softreal.calls.length, 0);
});

test('mapování podle skutečné nabídky: plocha z celkové (ne užitné), datum v minulosti nebo s překlepem v roce se nezobrazí', () => {
  const m = mapped({ xitems: [['sr_floor_area', 53], ['sr_usable_area', 49], ['ready_date', '2024-10-24']] });
  assert.equal(m.data.area_m2, 53); assert.equal(m.data.available_from, null);
  assert.equal(mapped({ xitems: [['ready_date', '0026-12-11']] }).data.available_from, null);
  assert.equal(mapped({ xitems: [['sr_usable_area', 49]] }).data.area_m2, 49, 'bez celkové plochy se použije užitná');
});

test('add: uloží nabídku a fotky, odpoví {"ok":true,"url"}, adresu a channel_id opíše do stažení, sestavení webu se spustí', async () => {
  publish('14811', { xitems: [['sr_status', 0]] });
  const r = await add('14811');
  assert.equal(r.status, 200); assert.equal(r.body.ok, true); assert.equal(r.body.message, undefined);
  const row = listing('14811');
  assert.equal(row.state, 'active'); assert.equal(row.slug, 'pronajem-bytu-2-kk-54-m2-14811');
  assert.equal(r.body.url, `https://pronajmyzapad.cz/nabidky/${row.slug}/`);
  assert.equal(row.data.okres, 'Karlovy Vary', 'okres se uloží pro zařazení obce k nejbližšímu městu');
  assert.equal(row.photos.length, 2);
  assert.match(row.photos[0].url, /\/storage\/v1\/object\/public\/listing-photos\/14811\/001-[0-9a-f]{8}\.jpg$/);
  assert.match(row.photos[0].thumb, /-t\.jpg$/); assert.equal(row.photos[0].alt, 'Foto 1');
  assert.equal(mock.files.size, 4);
  assert.equal(mock.deploys.length, 1);
  const q = mock.softreal.queries.join('\n');
  assert.match(q, /\/alfa\/softreal\/publicExportNemovitosti\/detail\?wp=1&nocache=1&channel_id=1002&export_id=14811/);   // část za doménou se zachová
  assert.match(q, /users_detail\?wp=1&channel_id=1002&export_id=5/); assert.match(q, /file\?wp=1&channel_id=1002&export_id=14811img1&raw=1/);
  assert.ok(!JSON.stringify(row).includes('Tajná'), 'ulice nesmí do veřejných dat');
  assert.equal(mock.tables.listing_raw.length, 1);
});

test('add dvakrát: nabídku přepíše, nezdvojí, fotky nestahuje znovu a zbytečně nespouští sestavení', async () => {
  publish('1'); await add('1');
  const files = mock.softreal.calls.filter((c) => c.startsWith('file:')).length, deploys = mock.deploys.length;
  const r = await add('1');
  assert.equal(r.status, 200); assert.equal(mock.tables.listings.length, 1); assert.equal(mock.tables.listing_photos.length, 2);
  assert.equal(mock.softreal.calls.filter((c) => c.startsWith('file:')).length, files, 'stejné export_id se nestahuje znovu');
  assert.equal(mock.deploys.length, deploys, 'beze změny se web nesestavuje');
});

test('souběžné volání téže nabídky: zpracuje se jednou najednou, výsledek je jeden řádek a fotky se stáhnou jednou', async () => {
  publish('1', { photos: [1, 2, 3] });
  const [a, b] = await Promise.all([add('1'), add('1')]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal(mock.tables.listings.length, 1); assert.equal(mock.tables.listing_photos.length, 3);
  assert.equal(mock.softreal.calls.filter((c) => c.startsWith('file:')).length, 3);
  assert.equal(mock.tables.listing_locks.length, 0, 'zámek se uvolní');
});

test('chyba stahování: uložená nabídka zůstane beze změny (prázdná data, neplatné XML, výpadek, přesměrování, chyba fotky)', async () => {
  publish('1', { price: 15000 }); await add('1');
  const before = JSON.stringify(listing('1'));
  mock.softreal.details.set('1', '<?xml version="1.0"?><database><data></data></database>');
  let r = await add('1'); assert.equal(r.status, 422); assert.ok(r.body.error && r.body.ok === undefined);
  mock.softreal.details.set('1', '<database><data><row><caption>x</row></data></database>');
  r = await add('1'); assert.equal(r.status, 502);
  publish('1', { price: 99999 }); mock.softreal.down = true;
  r = await add('1'); assert.equal(r.status, 502); mock.softreal.down = false;
  publish('2'); mock.softreal.redirect.set('1', '2'); r = await add('1'); assert.equal(r.status, 502, 'přesměrování se nesleduje'); mock.softreal.redirect.delete('1');
  publish('1', { price: 99999, photos: [7, 8] }); mock.softreal.badChecksum.add('1img8');                            // nové fotky, jedna poškozená
  r = await add('1'); assert.equal(r.status, 502); assert.match(r.body.error, /poškozená/);
  assert.equal(JSON.stringify(listing('1')), before, 'nic se nepřepsalo');
  assert.equal(mock.tables.listing_photos.length, 2, 'fronta fotek zůstala původní');
});

test('fotky: 404 se vynechá, soubor, který není JPEG, je chyba celého add', async () => {
  publish('1', { photos: [1, 2, 3] }); mock.softreal.photos.delete('1img2');
  const r = await add('1');
  assert.equal(r.status, 200); assert.equal(listing('1').photos.length, 2);
  publish('2', { photos: [1] }); mock.softreal.photos.set('2img1', Buffer.from('<html>přihlášení</html>'.repeat(10)));
  const r2 = await add('2'); assert.equal(r2.status, 422); assert.equal(listing('2'), undefined);
});

test('fotky: půdorysy se ukážou, nesouvisející fotka (room_type 27) ne; řadí se podle sequence_order', async () => {
  publish('1', { photos: [3, 1, 2], rooms: [22, 27, 5] });
  const row = (await add('1'), listing('1'));
  assert.deepEqual(row.photos.map((p) => p.alt), ['Foto 3', 'Foto 2']);
});

test('změna: nová cena, odebraná a přidaná fotka (smaže se až po uložení); adresa stránky se nemění', async () => {
  publish('1', { photos: [1, 2], caption: 'Byt 2+kk', price: 15000 }); await add('1');
  const slug = listing('1').slug;
  publish('1', { photos: [2, 3], caption: 'Byt 2+kk po rekonstrukci', price: 16500 });
  const r = await add('1'); const row = listing('1');
  assert.equal(row.slug, slug); assert.equal(r.body.url, `https://pronajmyzapad.cz/nabidky/${slug}/`);
  assert.equal(row.data.rent_czk, 16500); assert.equal(row.photos.length, 2);
  assert.deepEqual(mock.tables.listing_photos.map((p) => p.export_id).sort(), ['1img2', '1img3']);
  assert.equal(mock.files.size, 4, 'soubory odebrané fotky jsou pryč');
});

test('stavy: rezervace, pronajato (s datem), archiv skryje; delete nabídku skryje a smaže fotky i syrová data', async () => {
  publish('1', { xitems: [['sr_status', 1]] }); await add('1'); assert.equal(listing('1').state, 'reserved');
  publish('1', { xitems: [['sr_status', 3]] }); await add('1'); assert.equal(listing('1').state, 'rented');
  const at = listing('1').rented_at; assert.ok(at); await add('1'); assert.equal(listing('1').rented_at, at);
  const r = await call({ softrealAction: 'delete', id: '1' });
  assert.deepEqual(r.body, { ok: true }); assert.equal(r.status, 200);
  assert.equal(listing('1').state, 'hidden'); assert.deepEqual(listing('1').data, {});
  assert.equal(mock.files.size, 0); assert.equal(mock.tables.listing_raw.length, 0); assert.equal(mock.tables.listing_photos.length, 0);
  assert.deepEqual((await call({ softrealAction: 'delete', id: '1' })).body, { ok: true }, 'opakované delete');
  assert.deepEqual((await call({ softrealAction: 'delete', id: '999' })).body, { ok: true }, 'neexistující nabídka');
  publish('1'); await add('1'); assert.equal(listing('1').state, 'active', 'po delete jde nabídka vystavit znovu');
});

test('list: {"list":[{"softreal_id":1234}]} jen nabídky ze Softrealu, ne skryté; při chybě HTTP 500 a ne neúplný seznam', async () => {
  publish('1'); publish('2'); await add('1'); await add('2'); await call({ softrealAction: 'delete', id: '2' });
  const r = await call({ softrealAction: 'list' });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { ok: true, message: 'OK', list: [{ softreal_id: 1 }] });
  mock.tables.listings.length = 0; assert.deepEqual((await call({ softrealAction: 'list' })).body, { ok: true, message: 'OK', list: [] });
  mock.softreal.dbDown = true; const bad = await call({ softrealAction: 'list' });
  assert.equal(bad.status, 500); assert.ok(bad.body.error && !bad.body.list);
});

test('nepatří na web: prodej a projekt vrátí {"ok":true,"silent":true} a starou nabídku skryjí', async () => {
  publish('1'); await add('1'); assert.equal(mock.deploys.length, 1);
  publish('1', { bus: 1 });
  const r = await add('1');
  assert.deepEqual(r.body, { ok: true, silent: true }); assert.equal(listing('1').state, 'hidden'); assert.equal(mock.deploys.length, 2);
  publish('2', { prefix: 'D' }); assert.equal((await add('2')).body.silent, true); assert.equal(listing('2'), undefined);
});

test('makléř: text místo XML (systémový účet) nebo chybějící údaje nabídku nezastaví, chyba stahování ano', async () => {
  publish('1'); mock.softreal.users.set('5', 'systémový účet');
  assert.equal((await add('1')).status, 200); assert.equal(listing('1').data.contact_name, undefined);
  mock.softreal.users.clear(); assert.equal((await add('1')).status, 200);                  // 404 -> bez makléře
  mock.softreal.users.set('5', '<database><data><row><firstname>A</row></data>'); assert.equal((await add('1')).status, 502);
});

test('chybné požadavky: metoda, akce, číslo nabídky, channel_id; chyby mají HTTP kód a error česky bez hesla', async () => {
  publish('1');
  assert.equal((await call({ softrealAction: 'add', id: '1' }, 'POST')).status, 405);
  assert.equal((await call({ softrealAction: 'smaz', id: '1' })).status, 400);
  assert.equal((await call({ softrealAction: 'add', id: '1; drop table' })).status, 400);
  assert.equal((await call({ softrealAction: 'add', id: '1', channel_id: '' })).status, 400);
  const r = await call({ softrealAction: 'add', id: '1', channel_id: 'x' });
  assert.ok(r.body.error && !JSON.stringify(r.body).includes(SECRET) && r.body.error.length < 256);
});

test('sestavení webu: při výpadku Deploy Hooku zůstane příznak a cron ho zopakuje', async () => {
  mock.softreal.deployFail = true; publish('1');
  assert.equal((await add('1')).status, 200); assert.equal(mock.tables.sync_state[0].dirty, true); assert.equal(mock.deploys.length, 0);
  assert.equal((await sr.handleSoftrealSync({ headers: {} })).status, 401);
  assert.equal((await sr.handleSoftrealSync({ headers: { authorization: 'Bearer špatně' } })).status, 401);
  mock.softreal.deployFail = false;
  const r = await sr.handleSoftrealSync({ headers: { authorization: 'Bearer cron' } });
  assert.equal(r.status, 200); assert.equal(r.body.sestaveni.deployed, true); assert.equal(mock.deploys.length, 1); assert.equal(mock.tables.sync_state[0].dirty, false);
  assert.equal((await sr.runSync()).sestaveni.deployed, false, 'není co zveřejnit');
});

test('Deploy Hook jen na api.vercel.com a heslo se nikdy nelogue', async () => {
  delete process.env.DEPLOY_HOOK_ALLOW_ANY_HOST;
  try { publish('1'); const r = await add('1'); assert.equal(r.status, 200); assert.equal(mock.deploys.length, 0, 'cizí adresa hooku se nevolá'); }
  finally { process.env.DEPLOY_HOOK_ALLOW_ANY_HOST = '1'; }
  const logs = []; const orig = console.error; console.error = (...a) => logs.push(a.join(' '));
  try { mock.softreal.dbDown = true; await add('1'); } finally { console.error = orig; }
  assert.ok(!logs.join('\n').includes(SECRET));
});

test('skutečné zmenšení fotek (sharp): velká max. 1600 px, miniatura max. 640 px, JPEG', async (t) => {
  let sharp; try { sharp = require('sharp'); } catch { return t.skip('sharp není nainstalovaný'); }
  const src = await sharp({ create: { width: 3200, height: 2400, channels: 3, background: { r: 120, g: 160, b: 200 } } }).jpeg().toBuffer();
  sr.setImageProcessor(null);
  try {
    publish('1', { photos: [1] }); mock.softreal.photos.set('1img1', src);
    assert.equal((await add('1')).body.ok, true);
    const files = [...mock.files.entries()];
    const large = files.find(([p]) => !p.endsWith('-t.jpg'))[1], thumb = files.find(([p]) => p.endsWith('-t.jpg'))[1];
    const ml = await sharp(large).metadata(), mt = await sharp(thumb).metadata();
    assert.equal(ml.format, 'jpeg'); assert.equal(ml.width, 1600); assert.equal(ml.height, 1200); assert.equal(mt.width, 640); assert.ok(large.length < src.length);
  } finally { sr.setImageProcessor(fakeProcessor); }
});
