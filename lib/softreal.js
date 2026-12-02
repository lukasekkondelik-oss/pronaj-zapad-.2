'use strict';
/**
 * Příjem nabídek ze Softrealu (export „Softreal WP plugin“). Postup viz docs/SOFTREAL.md a docs/softreal-navod-od-dodavatele.md.
 *
 * Softreal zavolá GET /api/softreal?channel_id=…&secret=…&softrealAction=add|delete|list&id=… a oznámí změnu nabídky.
 * Data si web stáhne sám ze Softrealu jako XML, uloží je do Supabase a fotky zpracuje (md5, zmenšení, veřejný bucket).
 * Statický web se pak sestaví znovu přes Vercel Deploy Hook (sloučeně, ne po každé změně).
 *
 * Bezpečnost: secret se porovnává v konstantním čase, parametr `system` se vůbec nepoužívá (stahujeme jen ze SOFTREAL_URL),
 * celá adresa požadavku se nikdy neloguje (je v ní secret).
 */
const crypto = require('node:crypto');
const core = require('./core');
const { sb, env, HttpError, sha256 } = core._util;

const LISTING_BUCKET = 'listing-photos';
const MAX_XML_BYTES = 2 * 1024 * 1024;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_PHOTO_TRIES = 5;
const INLINE_PHOTO_BUDGET_MS = 14000;      // kolik času v requestu webhooku věnovat fotkám (funkce má limit 30 s, Softreal čeká max. 60 s)
const SR = '/softreal/publicExportNemovitosti';

// ---------- jednoduchý XML parser (bez závislostí) ----------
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
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;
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
  return toVal(root);
}
const arr = (x) => (x == null || x === '' ? [] : Array.isArray(x) ? x : [x]);
const str = (x) => (x == null || typeof x === 'object' ? '' : String(x).trim());

// ---------- detail nabídky ----------
/** Z XML odpovědi „detail“ vytáhne řádek nabídky a podřízené seznamy. null = nabídka není přiřazena k tomuto kanálu. */
function extractDetail(tree) {
  const row = arr(tree && tree.database && tree.database.data && tree.database.data.row)[0];
  if (!row || typeof row !== 'object') return null;
  const items = (key) => arr(row[key] && row[key].data && row[key].data.row);
  const xmap = {}, xlabel = {};
  for (const it of items('xitems')) {
    const n = str(it.property_name);
    if (n) { xmap[n] = it.property_value === undefined ? '' : (typeof it.property_value === 'object' ? '' : String(it.property_value).trim()); xlabel[n] = str(it.property_label); }
  }
  const checks = items('checkboxes').map((c) => ({ name: str(c.property_name), label: str(c.property_label), on: str(c.property_value) === '1' }));
  const images = items('images').map((i) => ({ seq: parseInt(str(i.sequence_order), 10) || 0, export_id: str(i.export_id), caption: str(i.caption) })).filter((i) => i.export_id);
  const videos = items('videos').map((v) => str(v.path)).filter(Boolean);
  const { xitems, checkboxes, images: _i, feature_images, videos: _v, ...base } = row;
  return { row: base, xmap, xlabel, checks, images, videos };
}

/** Kódy z návodu: 1 prodej, 2 pronájem; 4 byt, 6 dům, 10 chata. */
const TYPE_BY_CATEGORY = { 4: 'Byt', 6: 'Rodinný dům', 10: 'Chata / rekreační objekt', 2: 'Komerční objekt', 9: 'Komerční prostor', 3: 'Pozemek', 11: 'Garáž a ostatní' };
const allowedCategories = () => env('SOFTREAL_CATEGORIES', '4,6,10').split(',').map((s) => parseInt(s, 10)).filter(Number.isFinite);

/**
 * Tagy parametrů v `xitems`, ze kterých se berou jednotlivé údaje. Jsou to odhady podle nemovitosti.cz,
 * přesné názvy se ověří podle stránky `{softrealUrl}/softreal/publicExportNemovitosti/doc` a vzorku XML.
 * Jdou přepsat proměnnou SOFTREAL_FIELD_TAGS (JSON), bez změny kódu.
 */
const FIELD_TAGS = {
  area_m2: ['usable_area', 'useable_area', 'floor_area', 'sr_usable_area', 'area_usable', 'built_up_area'],
  floor: ['floor', 'floor_number', 'sr_floor', 'floor_no'],
  disposition: ['disposition', 'dispozice', 'layout', 'sr_disposition', 'apartment_disposition'],
  fees_czk: ['service_charges', 'sr_service_charges', 'additional_costs', 'monthly_fees', 'sr_additional_costs'],
  deposit_czk: ['deposit', 'sr_deposit', 'security_deposit'],
  energy_class: ['energy_efficiency_rating', 'sr_energy_efficiency_rating', 'penb_class', 'energy_class'],
  available_from: ['available_from', 'date_available', 'sr_available_from', 'move_in_date', 'date_from'],
  equiped: ['equiped', 'sr_equiped', 'furnished'],
};
function fieldTags() {
  try { return { ...FIELD_TAGS, ...JSON.parse(env('SOFTREAL_FIELD_TAGS', '{}')) }; } catch { return FIELD_TAGS; }
}
const firstTag = (xmap, tags) => { for (const t of tags) { if (xmap[t] !== undefined && xmap[t] !== '') return xmap[t]; } return ''; };
const toNum = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9,.\-]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const iso = (ymdhis) => { const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(str(ymdhis)); return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null; };
const plain = (html) => str(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
function slugify(t) {
  return String(t || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Stav nabídky na webu podle sr_status (0 aktivní, 1 rezervace, 2 archiv, 3 prodáno/pronajato, 4 příprava), jinak podle sr_extra_info. */
function stateOf(xmap) {
  const s = str(xmap.sr_status);
  if (s !== '') return { 0: 'active', 1: 'reserved', 3: 'rented' }[s] || 'hidden';
  const e = str(xmap.sr_extra_info);
  if (e !== '') return { 2: 'active', 1: 'reserved', 0: 'rented' }[e] || 'active';
  return 'active';
}

/** Přemapuje detail (a makléře) na zobrazitelný tvar. Vrací { excluded } pro nabídky, které na web nepatří. */
function mapListing(detail, user) {
  const { row, xmap, checks, videos } = detail;
  const bus = parseInt(str(row.bus_type_id), 10), cat = parseInt(str(row.main_category_id), 10);
  if (bus !== 2) return { excluded: 'není pronájem' };
  if (!allowedCategories().includes(cat)) return { excluded: 'druh nemovitosti nepatří na web' };
  const tags = fieldTags();
  const title = str(row.caption), city = str(row.location);
  if (!title || !city) return { excluded: 'chybí název nebo obec' };
  const caption = `${title} ${str(row.public_description).slice(0, 200)}`;
  let disposition = firstTag(xmap, tags.disposition);
  if (!disposition) { const m = /\b(\d\s?\+\s?(?:kk|1)|garsonka|garsoniéra|atypick\w*)/i.exec(title); disposition = m ? m[1].replace(/\s+/g, '') : ''; }
  let area = toNum(firstTag(xmap, tags.area_m2));
  if (!area) { const m = /(\d{2,4})\s?m(?:2|²)/i.exec(caption); area = m ? parseInt(m[1], 10) : null; }
  // nájemné na měsíc
  const price = toNum(row.price), unit = parseInt(str(row.price_unit_id), 10) || 3, cur = parseInt(str(row.price_currency_id), 10) || 1;
  let rent = null, priceNote = str(row.price_note);
  if (price && price > 0) {
    if (cur !== 1) priceNote = `${priceNote ? priceNote + ' ' : ''}(${price} EUR)`.trim();
    else if (unit === 3 || unit === 1) rent = Math.round(price);
    else if (unit === 4 && area) rent = Math.round(price * area);
    else if (unit === 5) rent = Math.round(price / 12);
    else if (unit === 6 && area) rent = Math.round(price * area / 12);
  }
  const equiped = { 1: 'ne', 2: 'castecne', 3: 'ano' }[parseInt(firstTag(xmap, tags.equiped), 10)] || null;
  const avail = /^\d{4}-\d{2}-\d{2}/.exec(firstTag(xmap, tags.available_from) || '');
  const energy = /^[A-G]/i.exec(firstTag(xmap, tags.energy_class) || '');
  const data = {
    title, type: TYPE_BY_CATEGORY[cat] || 'Nemovitost', disposition: disposition || null, city, district: str(row.city_part) || null,
    area_m2: area, floor: firstTag(xmap, tags.floor) || null,
    rent_czk: rent, price_note: priceNote || null,
    fees_czk: toNum(firstTag(xmap, tags.fees_czk)), deposit_czk: toNum(firstTag(xmap, tags.deposit_czk)),
    available_from: avail ? avail[0] : null, furnished: equiped, energy_class: energy ? energy[0].toUpperCase() : null,
    description: plain(row.public_description) || null,
    features: checks.filter((c) => c.on && c.label).map((c) => c.label),
    video_url: videos.find((v) => /^https:\/\//.test(v)) || null,
    updated_at: iso(row.last_refresh_time),
  };
  if (user) {
    const name = [str(user.firstname), str(user.surname)].filter(Boolean).join(' ');
    if (name && str(user.phone_main)) { data.contact_name = name; data.contact_phone = str(user.phone_main); }
  }
  return { data, state: stateOf(xmap), changedAt: iso(row.last_refresh_time) };
}

// ---------- komunikace se Softrealem ----------
function softrealBase() {
  const raw = env('SOFTREAL_URL').replace(/\/+$/, '');
  let u; try { u = new URL(raw); } catch { throw new HttpError(500, 'SOFTREAL_URL není platná adresa.'); }
  if (env('SOFTREAL_ALLOW_ANY_HOST') !== '1' && (u.protocol !== 'https:' || !u.hostname.endsWith('.softreal.cz'))) throw new HttpError(500, 'SOFTREAL_URL musí být https adresa na softreal.cz.');   // výjimka jen pro testy
  return raw;
}
async function srFetch(path, { timeout = 15000, maxBytes = MAX_XML_BYTES } = {}) {
  const res = await fetch(softrealBase() + path, { headers: { 'User-Agent': 'pronajmy-zapad/1.0' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`Softreal odpověděl ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error('Odpověď Softrealu je příliš velká');
  return { buf, headers: res.headers };
}
const q = (s) => encodeURIComponent(s);
const channel = () => env('SOFTREAL_CHANNEL_ID');
const fetchDetail = async (id) => extractDetail(parseXml((await srFetch(`${SR}/detail?wp=1&channel_id=${q(channel())}&nocache=1&export_id=${q(id)}`)).buf.toString('utf8')));
async function fetchUser(userId) {
  const uid = str(userId);
  if (!/^\d+$/.test(uid) || uid === '0' || uid === '1') return null;           // pro ID 0 a 1 přijde místo XML jen text
  try {
    const t = parseXml((await srFetch(`${SR}/users_detail?wp=1&channel_id=${q(channel())}&export_id=${q(uid)}`, { timeout: 8000 })).buf.toString('utf8'));
    return arr(t && t.database && t.database.data && t.database.data.row)[0] || null;
  } catch { return null; }                                                    // chybějící makléř nesmí shodit import
}
const fetchPhoto = (exportId) => srFetch(`${SR}/file?wp=1&channel_id=${q(channel())}&export_id=${q(exportId)}&raw=1`, { timeout: 25000, maxBytes: MAX_PHOTO_BYTES });

// ---------- databáze ----------
const J = { 'Content-Type': 'application/json' };
const rest = (p, o = {}) => sb('/rest/v1/' + p, o);
const patch = (table, filter, body) => rest(`${table}?${filter}`, { method: 'PATCH', body: JSON.stringify(body), headers: { ...J, Prefer: 'return=minimal' } });
const upsert = (table, body, conflict) => rest(`${table}?on_conflict=${conflict}`, { method: 'POST', body: JSON.stringify(body), headers: { ...J, Prefer: 'resolution=merge-duplicates,return=minimal' } });
const publicUrl = (path) => `${env('SUPABASE_URL').replace(/\/$/, '')}/storage/v1/object/public/${LISTING_BUCKET}/${path}`;
const uploadPhoto = (path, buf) => sb(`/storage/v1/object/${LISTING_BUCKET}/${path}`, { method: 'POST', body: buf, headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'true', 'cache-control': 'max-age=31536000' } });
const removePhotos = (paths) => paths.length ? sb(`/storage/v1/object/${LISTING_BUCKET}`, { method: 'DELETE', body: JSON.stringify({ prefixes: paths }), headers: J }) : null;

async function markDirty() {
  const [s] = await rest('sync_state?id=eq.1&select=dirty,dirty_since') || [];
  await patch('sync_state', 'id=eq.1', { dirty: true, dirty_since: s && s.dirty && s.dirty_since ? s.dirty_since : new Date().toISOString() });
}

/** Aktualizuje seznam hotových fotek v listings (pořadí podle seq). */
async function refreshPhotoList(id) {
  const done = await rest(`listing_photos?softreal_id=eq.${q(id)}&status=eq.done&select=seq,caption,path,thumb_path&order=seq.asc`) || [];
  const photos = done.filter((p) => p.path).map((p) => ({ url: publicUrl(p.path), thumb: p.thumb_path ? publicUrl(p.thumb_path) : publicUrl(p.path), alt: p.caption || '' }));
  await patch('listings', `softreal_id=eq.${q(id)}`, { photos, updated_at: new Date().toISOString() });
}

/** Porovná fotky ze Softrealu s frontou: nové zařadí, chybějící smaže, pořadí a popisky aktualizuje. */
async function syncPhotoQueue(id, images) {
  const have = await rest(`listing_photos?softreal_id=eq.${q(id)}&select=export_id,status,path,thumb_path`) || [];
  const want = new Set(images.map((i) => i.export_id));
  const gone = have.filter((h) => !want.has(h.export_id));
  if (gone.length) {
    await removePhotos(gone.flatMap((g) => [g.path, g.thumb_path]).filter(Boolean));
    for (const g of gone) await rest(`listing_photos?softreal_id=eq.${q(id)}&export_id=eq.${q(g.export_id)}`, { method: 'DELETE' });
  }
  const known = new Set(have.map((h) => h.export_id));
  for (const im of images) {
    if (known.has(im.export_id)) await patch('listing_photos', `softreal_id=eq.${q(id)}&export_id=eq.${q(im.export_id)}`, { seq: im.seq, caption: im.caption || null });
    else await rest('listing_photos', { method: 'POST', body: JSON.stringify({ softreal_id: id, export_id: im.export_id, seq: im.seq, caption: im.caption || null }), headers: { ...J, Prefer: 'return=minimal' } });
  }
  return gone.length > 0;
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

/** Zpracuje čekající fotky v časovém limitu. Vrací počet hotových a zbývajících. */
async function processPhotos(budgetMs = 20000, onlyId = null) {
  const t0 = Date.now(); let done = 0; const touched = new Set();
  const filter = `status=eq.pending&tries=lt.${MAX_PHOTO_TRIES}${onlyId ? `&softreal_id=eq.${q(onlyId)}` : ''}`;
  const todo = await rest(`listing_photos?${filter}&select=id,softreal_id,export_id,seq,tries&order=updated_at.asc&limit=60`) || [];
  for (const p of todo) {
    if (Date.now() - t0 > budgetMs) break;
    try {
      const { buf, headers } = await fetchPhoto(p.export_id);
      const sum = headers.get('softreal-file-checksum');
      const md5 = crypto.createHash('md5').update(buf).digest('hex');
      if (sum && sum.toLowerCase() !== md5) throw new Error('Nesedí kontrolní součet (md5)');
      if (buf.length < 100) throw new Error('Soubor je prázdný');
      const { large, thumb } = await (imageProcessor || defaultProcess)(buf);
      const tag = crypto.createHash('sha256').update(large).digest('hex').slice(0, 8);
      const base = `${p.softreal_id}/${String(p.seq).padStart(3, '0')}-${tag}`;
      await uploadPhoto(base + '.jpg', large);
      await uploadPhoto(base + '-t.jpg', thumb);
      await patch('listing_photos', `id=eq.${p.id}`, { status: 'done', path: base + '.jpg', thumb_path: base + '-t.jpg', checksum: md5, error: null, updated_at: new Date().toISOString() });
      touched.add(p.softreal_id); done++;
    } catch (e) {
      const tries = p.tries + 1;
      await patch('listing_photos', `id=eq.${p.id}`, { tries, status: tries >= MAX_PHOTO_TRIES ? 'failed' : 'pending', error: String(e.message || e).slice(0, 200), updated_at: new Date().toISOString() });
    }
  }
  for (const id of touched) await refreshPhotoList(id);
  if (touched.size) await markDirty();
  const left = await rest(`listing_photos?status=eq.pending&tries=lt.${MAX_PHOTO_TRIES}&select=id&limit=1`) || [];
  return { done, pending: left.length > 0 };
}

/** Spustí sestavení webu, pokud je co zveřejnit, žádné fotky nečekají a od poslední změny uplynula prodleva. */
async function maybeDeploy({ minAgeMs = parseInt(env('SOFTREAL_DEPLOY_DELAY_MS', '60000'), 10), force = false } = {}) {
  const [s] = await rest('sync_state?id=eq.1&select=*') || [];
  if (!s || !s.dirty) return { deployed: false, why: 'nic ke zveřejnění' };
  const now = Date.now();
  if (!force) {
    if (now - Date.parse(s.dirty_since) < minAgeMs) return { deployed: false, why: 'čeká se na další změny' };
    if (s.last_deploy_at && now - Date.parse(s.last_deploy_at) < 60000) return { deployed: false, why: 'nedávné sestavení' };
    const pend = await rest('listing_photos?status=eq.pending&tries=lt.' + MAX_PHOTO_TRIES + '&select=id&limit=1') || [];
    if (pend.length) return { deployed: false, why: 'fotky se zpracovávají' };
  }
  const hook = env('DEPLOY_HOOK_URL');
  if (!hook) return { deployed: false, why: 'chybí DEPLOY_HOOK_URL' };
  let h; try { h = new URL(hook); } catch { return { deployed: false, why: 'DEPLOY_HOOK_URL není platná adresa' }; }
  if (env('DEPLOY_HOOK_ALLOW_ANY_HOST') !== '1' && (h.protocol !== 'https:' || h.hostname !== 'api.vercel.com')) return { deployed: false, why: 'DEPLOY_HOOK_URL musí být adresa api.vercel.com' };
  await patch('sync_state', 'id=eq.1', { dirty: false, last_deploy_at: new Date().toISOString() });   // změny během sestavování znovu nastaví dirty
  try {
    const r = await fetch(hook, { method: 'POST', signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('Deploy Hook odpověděl ' + r.status);
    return { deployed: true };
  } catch (e) {
    await patch('sync_state', 'id=eq.1', { dirty: true, dirty_since: new Date().toISOString() });
    return { deployed: false, why: String(e.message || e) };
  }
}

// ---------- akce webhooku ----------
async function hideListing(id) {
  const rows = await rest(`listings?softreal_id=eq.${q(id)}&select=softreal_id`) || [];
  if (!rows.length) return false;
  const ph = await rest(`listing_photos?softreal_id=eq.${q(id)}&select=path,thumb_path`) || [];
  await removePhotos(ph.flatMap((p) => [p.path, p.thumb_path]).filter(Boolean));
  await rest(`listing_photos?softreal_id=eq.${q(id)}`, { method: 'DELETE' });
  await rest(`listing_raw?softreal_id=eq.${q(id)}`, { method: 'DELETE' });
  await patch('listings', `softreal_id=eq.${q(id)}`, { state: 'hidden', data: {}, photos: [], updated_at: new Date().toISOString() });
  await markDirty();
  return true;
}

async function actionAdd(id) {
  const detail = await fetchDetail(id);
  if (!detail) return { message: 'Nabídka není přiřazena k tomuto webu (kanálu).' };
  const user = await fetchUser(detail.row.user_id);
  const mapped = mapListing(detail, user);
  if (mapped.excluded) { await hideListing(id); return { message: 'OK', silent: true, trace: mapped.excluded }; }
  const [old] = await rest(`listings?softreal_id=eq.${q(id)}&select=slug,state,rented_at,created_at,data`) || [];
  const slug = old ? old.slug : `${slugify(mapped.data.title).slice(0, 60).replace(/-+$/, '')}-${slugify(id)}`.replace(/^-+/, '');
  const now = new Date().toISOString();
  const data = { ...mapped.data, published_at: (old && old.data && old.data.published_at) || (old && old.created_at) || now };
  const rentedAt = mapped.state === 'rented' ? ((old && old.state === 'rented' && old.rented_at) || now) : null;
  await upsert('listings', [{ softreal_id: id, slug, state: mapped.state, data, rented_at: rentedAt, softreal_changed_at: mapped.changedAt, updated_at: now }], 'softreal_id');
  await upsert('listing_raw', [{ softreal_id: id, raw: { row: detail.row, xitems: detail.xmap, labels: detail.xlabel, checkboxes: detail.checks, videos: detail.videos }, updated_at: now }], 'softreal_id');
  await syncPhotoQueue(id, detail.images);
  await processPhotos(INLINE_PHOTO_BUDGET_MS, id);
  await refreshPhotoList(id);
  await markDirty();
  await maybeDeploy();
  const base = (env('PUBLIC_URL') || 'https://pronajmyzapad.cz').replace(/\/$/, '');
  return { message: 'OK', url: `${base}/nabidky/${slug}/` };
}

/** Obsluha GET /api/softreal. req: { method, query (objekt), headers } */
async function handleSoftreal(req) {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Metoda není povolena.');
    const secret = env('SOFTREAL_SECRET');
    if (!secret || !env('SOFTREAL_URL')) throw new HttpError(500, 'Chybí konfigurace napojení na Softreal.');
    const qy = req.query || {};
    const given = Buffer.from(sha256(String(qy.secret || '')), 'hex'), want = Buffer.from(sha256(secret), 'hex');
    if (!crypto.timingSafeEqual(given, want)) throw new HttpError(403, 'Neautorizováno.');
    if (channel() && String(qy.channel_id || '') !== channel()) throw new HttpError(403, 'Neautorizováno.');
    const action = String(qy.softrealAction || '');
    if (action === 'list') {
      const rows = await rest('listings?state=neq.hidden&select=softreal_id&limit=1000') || [];
      return { status: 200, body: { message: 'OK', list: rows.map((r) => ({ softreal_id: Number(r.softreal_id) })) } };
    }
    const id = String(qy.id || '');
    if (!/^\d{1,12}$/.test(id)) throw new HttpError(400, 'Chybné ID nabídky.');
    if (action === 'delete') { await hideListing(id); await maybeDeploy(); return { status: 200, body: { message: 'OK' } }; }   // OK i když nabídka neexistuje
    if (action === 'add') {
      try { return { status: 200, body: await actionAdd(id) }; }
      catch (e) {
        if (e instanceof HttpError && e.status !== 502) throw e;
        console.error('softreal add selhalo', id, String(e.message || e).slice(0, 200));
        return { status: 200, body: { message: 'Zpracování nabídky se nepodařilo: ' + String(e.message || e).slice(0, 150) } };
      }
    }
    throw new HttpError(400, 'Neznámá akce.');
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
    console.error('softreal chyba', String(e.message || e).slice(0, 200));
    return { status: 500, body: { error: 'Chyba serveru.' } };
  }
}

/** Dokončí fotky a případně spustí sestavení (bez kontroly oprávnění; volat jen z ověřeného cronu). */
async function runSync() {
  const photos = await processPhotos(parseInt(env('SOFTREAL_SYNC_BUDGET_MS', '20000'), 10));
  const deploy = await maybeDeploy();
  await patch('sync_state', 'id=eq.1', { last_sync_at: new Date().toISOString() });
  return { fotek: photos.done, cekaji: photos.pending, sestaveni: deploy };
}

/** Cron: doděláme fotky a spustíme sestavení. */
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

module.exports = { handleSoftreal, handleSoftrealSync, runSync, parseXml, extractDetail, mapListing, stateOf, slugify, processPhotos, maybeDeploy, setImageProcessor, FIELD_TAGS };
