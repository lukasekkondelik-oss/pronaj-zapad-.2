'use strict';
/**
 * Příjem nabídek ze Softrealu (Softreal Web Exporter). Postup viz docs/SOFTREAL.md a docs/softreal-navod-od-dodavatele.md.
 *
 * Softreal zavolá GET /api/softreal?system=…&channel_id=…&secret=…&softrealAction=add|delete|list&id=… a oznámí změnu nabídky.
 * Adresu instance (`system`, base64) a číslo webu (`channel_id`) posílá v každém volání, na webu se nastavuje jen heslo.
 * Web si nabídku, makléře a fotky stáhne sám, nejdřív všechno, a teprve potom přepíše uloženou nabídku, takže při chybě zůstane stará verze.
 * Fotky zmenší a uloží do veřejného bucketu Supabase, statický web se pak sestaví znovu přes Vercel Deploy Hook.
 *
 * Odpovědi podle návodu: úspěch HTTP 200 a JSON {"ok":true,…}, chyba HTTP 4xx/5xx a {"error":"česky co opravit"}.
 * Bezpečnost: heslo se porovnává v konstantním čase a kontroluje se jako první, stahuje se jen z https adres na softreal.cz
 * (celá adresa, bez přesměrování), celá adresa požadavku se nikdy neloguje (je v ní heslo).
 */
const crypto = require('node:crypto');
const core = require('./core');
const { sb, env, HttpError, sha256 } = core._util;

const LISTING_BUCKET = 'listing-photos';
const MAX_XML_BYTES = 2 * 1024 * 1024;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const TOTAL_BUDGET_MS = parseInt(process.env.SOFTREAL_BUDGET_MS || '', 10) || 25000;   // funkce má limit 30 s (Softreal čeká nejvýš 60 s)
const PHOTO_PARALLEL = 4;
const LOCK_MS = 55000;
const SR = '/softreal/publicExportNemovitosti';

// ---------- jednoduchý XML parser (bez závislostí, bez externích entit) ----------
const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
  }
  return ENT[e.toLowerCase()] !== undefined ? ENT[e.toLowerCase()] : m;
});

/** XML -> {kořen: hodnota}. List bez potomků je řetězec, jinak objekt; opakované značky se stanou polem. Atributy se ignorují. */
function parseXml(xml) {
  if (typeof xml !== 'string' || xml.length > MAX_XML_BYTES) throw new Error('XML je příliš velké nebo prázdné');
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/gi;
  const root = { name: '#root', kids: [], text: '' };
  const stack = [root];
  let m, depth = 0;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[3]) {
      const name = m[3].split(':').pop();
      if (m[2]) {                                  // </name>
        if (stack.length > 1 && top.name === name) { stack.pop(); depth--; } else throw new Error('Chybně uzavřená značka ' + name);
      } else {
        const node = { name, kids: [], text: '' };
        top.kids.push(node);
        if (!m[5]) { stack.push(node); if (++depth > 40) throw new Error('XML je příliš hluboké'); }
      }
    } else if (m[6] !== undefined) top.text += decode(m[6]);
  }
  if (stack.length !== 1) throw new Error('XML není úplné');
  const toVal = (n) => {
    if (!n.kids.length) return n.text.trim();
    const o = {};
    for (const k of n.kids) {
      const v = toVal(k);
      if (k.name in o) { if (!Array.isArray(o[k.name])) o[k.name] = [o[k.name]]; o[k.name].push(v); }
      else o[k.name] = v;
    }
    return o;
  };
  const out = toVal(root);
  if (typeof out !== 'object') throw new Error('XML je prázdné');
  return out;
}
const arr = (x) => (x == null || x === '' ? [] : Array.isArray(x) ? x : [x]);
const str = (x) => (x == null || typeof x === 'object' ? '' : String(x).trim());

// ---------- detail nabídky ----------
/** Z XML odpovědi „detail“ vytáhne řádek nabídky a podřízené seznamy. null = nabídka není přiřazena k tomuto kanálu (prázdné <data>). */
function extractDetail(tree) {
  const row = arr(tree && tree.database && tree.database.data && tree.database.data.row)[0];
  if (!row || typeof row !== 'object') return null;
  const items = (key) => arr(row[key] && row[key].data && row[key].data.row);
  const xmap = {}, xlabel = {};
  for (const it of items('xitems')) {                // když je pole dvakrát, platí poslední hodnota
    const n = str(it.property_name);
    if (n) { xmap[n] = typeof it.property_value === 'object' ? '' : str(it.property_value); xlabel[n] = str(it.property_label); }
  }
  const checks = items('checkboxes').map((c) => ({ name: str(c.property_name), label: str(c.property_label), on: str(c.property_value) === '1' }));
  const images = items('images').map((i) => ({ seq: parseInt(str(i.sequence_order), 10) || 0, export_id: str(i.export_id), caption: str(i.caption), room: str(i.room_type) }))
    .filter((i) => i.export_id && i.room !== '27').sort((a, b) => a.seq - b.seq);           // 27 = nesouvisející fotka
  const videos = items('videos').map((v) => str(v.path)).filter(Boolean);
  const { xitems, checkboxes, images: _i, feature_images, videos: _v, ...base } = row;
  return { row: base, xmap, xlabel, checks, images, videos };
}

/** Kódy z návodu: 1 prodej, 2 pronájem; 4 byt, 6 dům, 10 chata. */
const TYPE_BY_CATEGORY = { 4: 'Byt', 6: 'Rodinný dům', 10: 'Chata / rekreační objekt', 2: 'Komerční objekt', 9: 'Komerční prostor', 3: 'Pozemek', 11: 'Garáž a ostatní' };
const allowedCategories = () => env('SOFTREAL_CATEGORIES', '4,6,10').split(',').map((s) => parseInt(s, 10)).filter(Number.isFinite);

/**
 * Tagy parametrů v `xitems`. Název výběrového pole má hodnotu jako číslo a text v dalším řádku `<tag>_name`.
 * Předpona `sr_` se neodstraňuje, proto jsou uvedeny obě podoby. Rozhoduje skutečné XML, přehled polí není úplný.
 * Jdou přepsat proměnnou SOFTREAL_FIELD_TAGS (JSON), bez změny kódu.
 */
const FIELD_TAGS = {
  area_m2: ['sr_floor_area', 'floor_area', 'sr_usable_area', 'usable_area', 'total_area'],      // celková plocha jako v titulku nabídky, užitná až jako záloha
  floor: ['sr_floor_number', 'floor_number'],
  floors: ['sr_floors', 'floors'],
  disposition_name: ['sr_flat_kind_name', 'flat_kind_name'],
  fees_czk: ['sr_service_charges', 'service_charges', 'advance_payments', 'monthly_fees'],     // zatím odhady, ověřit podle skutečného XML
  deposit_czk: ['sr_deposit', 'deposit', 'rent_deposit', 'caution'],                           // zatím odhady
  available_from: ['ready_date', 'sr_ready_date'],
  furnished: ['furnished', 'sr_furnished'],                                                   // 1 ano, 2 ne, 3 částečně
  energy: ['energy_efficiency_rating', 'sr_energy_efficiency_rating'],                        // 1 = A … 7 = G, text v *_name
};
function fieldTags() {
  try { return { ...FIELD_TAGS, ...JSON.parse(env('SOFTREAL_FIELD_TAGS', '{}')) }; } catch { return FIELD_TAGS; }
}
const pick = (xmap, tags) => { for (const t of tags) { if (xmap[t] !== undefined && xmap[t] !== '') return xmap[t]; } return ''; };
const toNum = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9,.\-]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const iso = (ymdhis) => { const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(str(ymdhis)); return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null; };
/** Popis může obsahovat HTML: značky se odstraní a `&amp;` (v popisu zapsané dvakrát) se převede zpátky jednou. Na webu se text escapuje. */
const plain = (html) => str(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n').replace(/<[^>]+>/g, '')
  .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (m, e) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[e])).replace(/\n{3,}/g, '\n\n').trim();
function slugify(t) {
  return String(t || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Stav na webu podle sr_status: 0, 5, 6 zobrazit, 1 rezervace, 3 pronajato, 2 archiv a 4 příprava skrýt. O odstranění rozhoduje Softreal (delete). */
function stateOf(xmap) {
  const s = str(xmap.sr_status);
  if (s === '') return 'active';
  return { 0: 'active', 5: 'active', 6: 'active', 1: 'reserved', 3: 'rented' }[s] || 'hidden';
}

const YESNO = [['sr_balcony', 'balcony', 'Balkon'], ['sr_loggie', 'loggia', 'Lodžie'], ['sr_terrace', 'terrace', 'Terasa'], ['sr_cellar', 'cellar', 'Sklep'],
  ['sr_garage', 'garage', 'Garáž'], ['sr_parking_lots', 'parking_lots', 'Parkování'], ['sr_lift', 'lift', 'Výtah'], ['sr_pool', 'pool', 'Bazén']];
const CURRENCY = { 1: 'Kč', 2: 'EUR', 3: 'USD' };

/** Přemapuje detail (a makléře) na zobrazitelný tvar. Vrací { excluded } pro nabídky, které na web nepatří. */
function mapListing(detail, user) {
  const { row, xmap } = detail;
  const prefix = str(row.job_number_prefix);
  if (prefix && prefix !== 'N') return { excluded: 'projekt, budova nebo zahraniční nabídka' };
  const bus = parseInt(str(row.bus_type_id), 10), cat = parseInt(str(row.main_category_id), 10);
  if (bus !== 2) return { excluded: 'není pronájem' };
  if (!allowedCategories().includes(cat)) return { excluded: 'druh nemovitosti nepatří na web' };
  const tags = fieldTags();
  const title = str(row.caption), city = str(row.location);
  if (!title || !city) return { excluded: 'chybí název nebo obec' };
  let disposition = pick(xmap, tags.disposition_name);
  if (!disposition) { const m = /\b(\d\s?\+\s?(?:kk|1)|garsonka|garsoniéra|atypick\w*)/i.exec(title); disposition = m ? m[1].replace(/\s+/g, '') : ''; }
  let area = toNum(pick(xmap, tags.area_m2));
  if (!area) { const m = /(\d{2,4})\s?m(?:2|²)/i.exec(`${title} ${str(row.public_description).slice(0, 200)}`); area = m ? parseInt(m[1], 10) : null; }
  // nájemné na měsíc; cena 0 je skrytá a 1 znamená „Info v RK“, ani jedno se nezobrazuje jako částka
  const price = toNum(row.price), unit = parseInt(str(row.price_unit_id), 10) || 3, cur = parseInt(str(row.price_currency_id), 10) || 1;
  let rent = null, priceNote = str(row.price_note);
  if (price && price > 1) {
    if (cur !== 1) priceNote = `${priceNote ? priceNote + ' ' : ''}(${price} ${CURRENCY[cur] || ''})`.trim();
    else if (unit === 3 || unit === 1) rent = Math.round(price);
    else if (unit === 4 && area) rent = Math.round(price * area);
    else if (unit === 5) rent = Math.round(price / 12);
    else if (unit === 6 && area) rent = Math.round(price * area / 12);
  }
  const furn = { 1: 'ano', 2: 'ne', 3: 'castecne' }[parseInt(pick(xmap, tags.furnished), 10)] || null;
  const availRaw = /^\d{4}-\d{2}-\d{2}/.exec(pick(xmap, tags.available_from));
  const avail = availRaw && availRaw[0] >= '2000-01-01' && availRaw[0] >= new Date().toISOString().slice(0, 10) ? availRaw : null;   // překlepy v roce (0026) a data v minulosti se nezobrazují, ukáže se „ihned / dle dohody“
  const eName = str(xmap[tags.energy[0] + '_name']) || str(xmap[tags.energy[1] + '_name']);
  const eCode = parseInt(pick(xmap, tags.energy), 10);
  const energy = /^[A-G]/i.exec(eName) ? eName[0].toUpperCase() : (eCode >= 1 && eCode <= 7 ? 'ABCDEFG'[eCode - 1] : null);
  const fl = toNum(pick(xmap, tags.floor)), fls = toNum(pick(xmap, tags.floors));
  const data = {
    title, type: TYPE_BY_CATEGORY[cat] || 'Nemovitost', disposition: disposition || null, city, okres: str(row.region) || null, district: str(row.city_part) || null,
    area_m2: area, floor: fl === null ? null : (fls ? `${fl} z ${fls}` : String(fl)),
    rent_czk: rent, price_note: priceNote || null,
    fees_czk: toNum(pick(xmap, tags.fees_czk)), deposit_czk: toNum(pick(xmap, tags.deposit_czk)),
    available_from: avail ? avail[0] : null, furnished: furn, energy_class: energy,
    description: plain(row.public_description) || null,
    features: YESNO.filter(([a, b]) => str(xmap[a]) === '1' || str(xmap[b]) === '1').map(([, , label]) => label),   // 1 = ano, -1 = ne
    updated_at: iso(row.last_refresh_time),
  };
  if (user && str(user.is_valid) !== '0') {
    const name = [str(user.degree), str(user.firstname), str(user.surname)].filter(Boolean).join(' ') + (str(user.degree_after) ? ', ' + str(user.degree_after) : '');
    if (name.trim() && str(user.phone_main)) { data.contact_name = name.trim(); data.contact_phone = str(user.phone_main); }
  }
  return { data, state: stateOf(xmap), changedAt: iso(row.last_refresh_time) };
}

// ---------- komunikace se Softrealem ----------
/** Základ adresy z parametru `system` (base64). Jen https, celá doména softreal.cz nebo její subdoména, bez přihlašovacích údajů a portu. */
function softrealBase(system) {
  const raw = String(system || '').trim().replace(/ /g, '+');                       // '+' v adrese se po cestě mění na mezeru
  if (!raw) throw new HttpError(400, 'Chybí adresa Softrealu (parametr system).');
  let u;
  try { u = new URL(Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8').trim()); } catch { throw new HttpError(400, 'Adresa Softrealu (parametr system) je neplatná.'); }
  const okHost = u.hostname === 'softreal.cz' || u.hostname.endsWith('.softreal.cz');
  if (env('SOFTREAL_ALLOW_ANY_HOST') === '1') return u.origin + u.pathname.replace(/\/+$/, '');             // jen pro testy
  if (u.protocol !== 'https:' || !okHost || u.username || u.password || (u.port && u.port !== '443') || u.search || u.hash) {
    throw new HttpError(400, 'Adresa Softrealu (parametr system) musí být https adresa na doméně softreal.cz.');
  }
  return u.origin + u.pathname.replace(/\/+$/, '');
}
class SrError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function srFetch(ctx, path, { timeout = 15000, maxBytes = MAX_XML_BYTES } = {}) {
  const left = ctx.deadline - Date.now();
  if (left < 1500) throw new HttpError(502, 'Zpracování nabídky trvá příliš dlouho. Vystavte ji prosím znovu.');
  const res = await fetch(ctx.base + path, { headers: { 'User-Agent': 'pronajmy-zapad/1.0' }, redirect: 'manual', signal: AbortSignal.timeout(Math.min(timeout, left)) });
  if (res.status >= 300 && res.status < 400) throw new SrError(502, 'Softreal přesměroval požadavek');
  if (!res.ok) throw new SrError(res.status, `Softreal odpověděl ${res.status}`);
  const len = parseInt(res.headers.get('content-length') || '0', 10);
  if (len > maxBytes) throw new SrError(502, 'Odpověď Softrealu je příliš velká');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new SrError(502, 'Odpověď Softrealu je příliš velká');
  return { buf, headers: res.headers };
}
const q = (s) => encodeURIComponent(s);
async function fetchDetail(ctx, id) {
  try {
    const { buf } = await srFetch(ctx, `${SR}/detail?wp=1&nocache=1&channel_id=${q(ctx.channel)}&export_id=${q(id)}`);
    return extractDetail(parseXml(buf.toString('utf8')));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, 'Nabídku se nepodařilo stáhnout ze Softrealu nebo má neplatný formát. Vystavte ji prosím znovu.');
  }
}
async function fetchUser(ctx, userId) {
  const uid = str(userId);
  if (!/^\d+$/.test(uid)) return null;
  try {
    const text = (await srFetch(ctx, `${SR}/users_detail?wp=1&channel_id=${q(ctx.channel)}&export_id=${q(uid)}`, { timeout: 10000, maxBytes: 10 * 1024 * 1024 })).buf.toString('utf8');
    if (!text.trim().startsWith('<')) return null;                           // u systémového účtu přijde místo XML text
    const t = parseXml(text);
    return arr(t.database && t.database.data && t.database.data.row)[0] || null;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e instanceof SrError && e.status === 404) return null;
    throw new HttpError(502, 'Údaje makléře se nepodařilo stáhnout ze Softrealu. Vystavte nabídku prosím znovu.');
  }
}
const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
async function fetchPhoto(ctx, exportId) {
  const { buf, headers } = await srFetch(ctx, `${SR}/file?wp=1&channel_id=${q(ctx.channel)}&export_id=${q(exportId)}&raw=1`, { timeout: 25000, maxBytes: MAX_PHOTO_BYTES });
  const sum = headers.get('softreal-file-checksum');
  if (sum && sum.toLowerCase() !== crypto.createHash('md5').update(buf).digest('hex')) throw new HttpError(502, 'Fotka se stáhla poškozená. Vystavte nabídku prosím znovu.');
  if (!isJpeg(buf)) throw new HttpError(422, 'Jedna z fotek není ve formátu JPEG.');
  return buf;
}

// ---------- databáze ----------
const J = { 'Content-Type': 'application/json' };
const rest = (p, o = {}) => sb('/rest/v1/' + p, o);
const patch = (table, filter, body) => rest(`${table}?${filter}`, { method: 'PATCH', body: JSON.stringify(body), headers: { ...J, Prefer: 'return=minimal' } });
const upsert = (table, body, conflict) => rest(`${table}?on_conflict=${conflict}`, { method: 'POST', body: JSON.stringify(body), headers: { ...J, Prefer: 'resolution=merge-duplicates,return=minimal' } });
const publicUrl = (path) => `${env('SUPABASE_URL').replace(/\/$/, '')}/storage/v1/object/public/${LISTING_BUCKET}/${path}`;
const uploadPhoto = (path, buf) => sb(`/storage/v1/object/${LISTING_BUCKET}/${path}`, { method: 'POST', body: buf, headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'true', 'cache-control': 'max-age=31536000' } });
const removePhotos = (paths) => paths.length ? sb(`/storage/v1/object/${LISTING_BUCKET}`, { method: 'DELETE', body: JSON.stringify({ prefixes: paths }), headers: J }) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Zámek podle čísla nabídky pro add i delete: další volání téže nabídky počká, až první doběhne. */
async function acquireLock(id, giveUpAt) {
  for (;;) {
    const until = new Date(Date.now() + LOCK_MS).toISOString();
    try { await rest('listing_locks', { method: 'POST', body: JSON.stringify({ softreal_id: id, locked_until: until }), headers: { ...J, Prefer: 'return=minimal' } }); return; }
    catch (e) { if (e.dbStatus !== 409) throw e; }
    const took = await rest(`listing_locks?softreal_id=eq.${q(id)}&locked_until=lt.${q(new Date().toISOString())}`, { method: 'PATCH', body: JSON.stringify({ locked_until: until }), headers: { ...J, Prefer: 'return=representation' } });
    if (took && took.length) return;                                       // starý zámek po pádu
    if (Date.now() > giveUpAt) throw new HttpError(503, 'Tuto nabídku právě zpracováváme. Vystavte ji prosím znovu za chvíli.');
    await sleep(400);
  }
}
const releaseLock = (id) => rest(`listing_locks?softreal_id=eq.${q(id)}`, { method: 'DELETE' }).catch(() => {});

async function markDirty() {
  const [s] = await rest('sync_state?id=eq.1&select=dirty,dirty_since') || [];
  await patch('sync_state', 'id=eq.1', { dirty: true, dirty_since: s && s.dirty && s.dirty_since ? s.dirty_since : new Date().toISOString() });
}

// ---------- zpracování fotek ----------
let imageProcessor = null;
/** Výchozí zpracování: otočení podle EXIF, velká fotka max. 1600 px a miniatura 640 px, obojí JPEG. Jde nahradit pro testy. */
async function defaultProcess(buf) {
  const sharp = require('sharp');
  const base = () => sharp(buf, { failOn: 'none' }).rotate();
  return {
    large: await base().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toBuffer(),
    thumb: await base().resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 76, mozjpeg: true }).toBuffer(),
  };
}
const setImageProcessor = (fn) => { imageProcessor = fn; };

async function downloadPhoto(ctx, id, im) {
  let buf;
  try { buf = await fetchPhoto(ctx, im.export_id); }
  catch (e) { if (e instanceof SrError && e.status === 404) return null; if (e instanceof SrError) throw new HttpError(502, 'Fotku se nepodařilo stáhnout ze Softrealu. Vystavte nabídku prosím znovu.'); throw e; }   // fotka s 404 se vynechá
  let out;
  try { out = await (imageProcessor || defaultProcess)(buf); } catch { throw new HttpError(422, 'Jednu z fotek se nepodařilo zpracovat.'); }
  const base = `${id}/${String(im.seq).padStart(3, '0')}-${crypto.createHash('sha256').update(out.large).digest('hex').slice(0, 8)}`;
  await uploadPhoto(base + '.jpg', out.large);
  await uploadPhoto(base + '-t.jpg', out.thumb);
  return { path: base + '.jpg', thumb_path: base + '-t.jpg', checksum: crypto.createHash('md5').update(buf).digest('hex') };
}

/** Stáhne nové fotky (po čtyřech najednou). Neměnné (stejné export_id) se nestahují znovu. */
async function loadPhotos(ctx, id, images, have) {
  const byExport = new Map(have.map((h) => [h.export_id, h]));
  const result = new Array(images.length);
  const fresh = [];
  images.forEach((im, i) => { const h = byExport.get(im.export_id); if (h && h.path) result[i] = { ...h, seq: im.seq, caption: im.caption, reused: true }; else fresh.push(i); });
  let next = 0;
  const worker = async () => {
    while (next < fresh.length) {
      const i = fresh[next++];
      const got = await downloadPhoto(ctx, id, images[i]);
      if (got) result[i] = { export_id: images[i].export_id, seq: images[i].seq, caption: images[i].caption, ...got };
    }
  };
  await Promise.all(Array.from({ length: Math.min(PHOTO_PARALLEL, fresh.length) }, worker));
  return result.filter(Boolean);
}

// ---------- sestavení webu ----------
/** Spustí sestavení webu přes Deploy Hook, pokud je co zveřejnit. Při chybě zůstane příznak, denní cron to zopakuje. */
async function maybeDeploy() {
  const [s] = await rest('sync_state?id=eq.1&select=*') || [];
  if (!s || !s.dirty) return { deployed: false, why: 'nic ke zveřejnění' };
  const hook = env('DEPLOY_HOOK_URL');
  if (!hook) return { deployed: false, why: 'chybí DEPLOY_HOOK_URL' };
  let h; try { h = new URL(hook); } catch { return { deployed: false, why: 'DEPLOY_HOOK_URL není platná adresa' }; }
  if (env('DEPLOY_HOOK_ALLOW_ANY_HOST') !== '1' && (h.protocol !== 'https:' || h.hostname !== 'api.vercel.com')) return { deployed: false, why: 'DEPLOY_HOOK_URL musí být adresa api.vercel.com' };
  await patch('sync_state', 'id=eq.1', { dirty: false, last_deploy_at: new Date().toISOString() });   // změny během sestavování znovu nastaví dirty
  try {
    const r = await fetch(hook, { method: 'POST', signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('Deploy Hook odpověděl ' + r.status);
    return { deployed: true };
  } catch (e) {
    await patch('sync_state', 'id=eq.1', { dirty: true, dirty_since: new Date().toISOString() });
    return { deployed: false, why: String(e.message || e) };
  }
}
const publish = async () => { await markDirty(); try { await maybeDeploy(); } catch (e) { console.error('deploy', String(e.message || e).slice(0, 150)); } };

// ---------- akce webhooku ----------
async function hideListing(id) {
  const rows = await rest(`listings?softreal_id=eq.${q(id)}&select=softreal_id,state`) || [];
  if (!rows.length || rows[0].state === 'hidden') return false;
  const ph = await rest(`listing_photos?softreal_id=eq.${q(id)}&select=path,thumb_path`) || [];
  await patch('listings', `softreal_id=eq.${q(id)}`, { state: 'hidden', data: {}, photos: [], updated_at: new Date().toISOString() });   // nejdřív skrýt, pak smazat soubory
  await removePhotos(ph.flatMap((p) => [p.path, p.thumb_path]).filter(Boolean));
  await rest(`listing_photos?softreal_id=eq.${q(id)}`, { method: 'DELETE' });
  await rest(`listing_raw?softreal_id=eq.${q(id)}`, { method: 'DELETE' });
  return true;
}

async function actionAdd(ctx, id) {
  // 1) nejdřív všechno stáhnout, uložená nabídka se zatím nemění
  const detail = await fetchDetail(ctx, id);
  if (!detail) throw new HttpError(422, 'Softreal vrátil prázdná data. Nabídka není u tohoto webu vystavená.');
  const user = await fetchUser(ctx, detail.row.user_id);
  const mapped = mapListing(detail, user);
  if (mapped.excluded) { if (await hideListing(id)) await publish(); return { ok: true, silent: true }; }
  const [old] = await rest(`listings?softreal_id=eq.${q(id)}&select=slug,state,rented_at,created_at,data,photos`) || [];
  const have = await rest(`listing_photos?softreal_id=eq.${q(id)}&select=export_id,seq,caption,path,thumb_path`) || [];
  const photos = await loadPhotos(ctx, id, detail.images, have);
  // 2) teprve potom uložit
  const slug = old ? old.slug : `${slugify(mapped.data.title).slice(0, 60).replace(/-+$/, '')}-${slugify(id)}`.replace(/^-+/, '');
  const now = new Date().toISOString();
  const data = { ...mapped.data, published_at: (old && old.data && old.data.published_at) || (old && old.created_at) || now };
  const photoList = photos.map((p) => ({ url: publicUrl(p.path), thumb: publicUrl(p.thumb_path), alt: p.caption || '' }));
  const rentedAt = mapped.state === 'rented' ? ((old && old.state === 'rented' && old.rented_at) || now) : null;
  const changed = !old || old.state !== mapped.state || JSON.stringify(old.data) !== JSON.stringify(data) || JSON.stringify(old.photos) !== JSON.stringify(photoList);
  await upsert('listings', [{ softreal_id: id, slug, state: mapped.state, data, photos: photoList, rented_at: rentedAt, softreal_changed_at: mapped.changedAt, updated_at: changed ? now : (old && old.updated_at) || now }], 'softreal_id');
  await upsert('listing_raw', [{ softreal_id: id, raw: { row: detail.row, xitems: detail.xmap, labels: detail.xlabel, checkboxes: detail.checks, videos: detail.videos }, updated_at: now }], 'softreal_id');
  const keep = new Set(photos.map((p) => p.export_id));
  for (const p of photos) {
    if (p.reused) await patch('listing_photos', `softreal_id=eq.${q(id)}&export_id=eq.${q(p.export_id)}`, { seq: p.seq, caption: p.caption || null });
    else await upsert('listing_photos', [{ softreal_id: id, export_id: p.export_id, seq: p.seq, caption: p.caption || null, status: 'done', path: p.path, thumb_path: p.thumb_path, checksum: p.checksum }], 'softreal_id,export_id');
  }
  const gone = have.filter((h) => !keep.has(h.export_id));                 // fotky, které v XML už nejsou, se mažou až po uložení
  if (gone.length) {
    await removePhotos(gone.flatMap((g) => [g.path, g.thumb_path]).filter(Boolean));
    for (const g of gone) await rest(`listing_photos?softreal_id=eq.${q(id)}&export_id=eq.${q(g.export_id)}`, { method: 'DELETE' });
  }
  if (changed || gone.length) await publish();
  const base = (env('PUBLIC_URL') || 'https://pronajmyzapad.cz').replace(/\/$/, '');
  return { ok: true, url: `${base}/nabidky/${slug}/` };
}

const secretOk = (given) => {
  const secret = env('SOFTREAL_SECRET');
  if (!secret) return false;                                                // bez nastaveného hesla se odmítnou všechna volání
  return crypto.timingSafeEqual(Buffer.from(sha256(String(given || '')), 'hex'), Buffer.from(sha256(secret), 'hex'));
};

/** Obsluha GET /api/softreal. req: { method, query (objekt), headers } */
async function handleSoftreal(req) {
  const started = Date.now();
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Metoda není povolena.');
    const qy = req.query || {};
    if (!secretOk(qy.secret)) throw new HttpError(403, 'Špatné exportní heslo.');                // heslo se ověřuje jako první
    const pin = env('SOFTREAL_CHANNEL_ID');
    if (pin && qy.channel_id && String(qy.channel_id) !== pin) throw new HttpError(400, 'Číslo webu (channel_id) neodpovídá tomuto webu.');
    const action = String(qy.softrealAction || '');
    if (action === 'list') {
      try {
        const rows = await rest('listings?state=neq.hidden&select=softreal_id&limit=1000') || [];
        return { status: 200, body: { ok: true, message: 'OK', list: rows.map((r) => ({ softreal_id: Number(r.softreal_id) })) } };
      } catch { throw new HttpError(500, 'Seznam nabídek se nepodařilo načíst.'); }                // nikdy neúplný seznam
    }
    const id = String(qy.id || '');
    if (!/^\d{1,12}$/.test(id)) throw new HttpError(400, 'Chybné číslo nabídky.');
    if (action !== 'add' && action !== 'delete') throw new HttpError(400, 'Neznámá akce.');
    const ctx = { deadline: started + TOTAL_BUDGET_MS };
    if (action === 'add') {
      const channel = String(qy.channel_id || '').trim();
      if (!/^\d{1,9}$/.test(channel)) throw new HttpError(400, 'Chybí nebo je chybné číslo webu (channel_id).');
      ctx.base = softrealBase(qy.system); ctx.channel = channel;
    }
    await acquireLock(id, started + Math.round(TOTAL_BUDGET_MS * 0.45));
    try {
      if (action === 'delete') { if (await hideListing(id)) await publish(); return { status: 200, body: { ok: true } }; }   // OK i když nabídku neznáme
      return { status: 200, body: await actionAdd(ctx, id) };
    } finally { await releaseLock(id); }
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status === 502 && e.dbStatus ? 500 : e.status, body: { error: e.status === 502 && e.dbStatus ? 'Chyba webu při ukládání nabídky.' : e.message } };
    console.error('softreal chyba', String(e && e.message || e).slice(0, 200));
    return { status: 500, body: { error: 'Chyba webu při zpracování nabídky.' } };
  }
}

/** Dokončí sestavení webu, pokud se něco změnilo (bez kontroly oprávnění; volat jen z ověřeného cronu). */
async function runSync() {
  const deploy = await maybeDeploy();
  await patch('sync_state', 'id=eq.1', { last_sync_at: new Date().toISOString() });
  return { sestaveni: deploy };
}

/** Cron: když se něco změnilo a sestavení se nepodařilo spustit, zopakuje se. */
async function handleSoftrealSync(req) {
  try {
    const secret = env('CRON_SECRET');
    if (!secret) throw new HttpError(500, 'Chybí CRON_SECRET.');
    if (req.headers.authorization !== 'Bearer ' + secret) throw new HttpError(401, 'Neautorizováno.');
    return { status: 200, body: { ok: true, ...(await runSync()) } };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { ok: false, chyba: e.message } };
    console.error(e);
    return { status: 500, body: { ok: false } };
  }
}

module.exports = { handleSoftreal, handleSoftrealSync, runSync, parseXml, extractDetail, mapListing, stateOf, slugify, softrealBase, maybeDeploy, setImageProcessor, FIELD_TAGS };
