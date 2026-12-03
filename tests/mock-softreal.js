'use strict';
// Napodobenina Supabase (tabulky nabídek + úložiště fotek), Softrealu (XML) a Vercel Deploy Hooku pro testy příjmu nabídek.
const http = require('node:http');
const crypto = require('node:crypto');

const readAll = (req) => new Promise((res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => res(Buffer.concat(c))); });
const PK = { listing_locks: ['softreal_id'], listings: ['softreal_id'], listing_raw: ['softreal_id'], listing_photos: ['softreal_id', 'export_id'], sync_state: ['id'] };
const DEFAULTS = {
  listing_locks: () => ({}),
  listings: () => ({ state: 'active', data: {}, photos: [], rented_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
  listing_photos: () => ({ id: crypto.randomUUID(), status: 'pending', tries: 0, path: null, thumb_path: null, updated_at: new Date().toISOString() }),
  listing_raw: () => ({}),
  sync_state: () => ({ dirty: false, dirty_since: null, last_deploy_at: null, last_sync_at: null }),
};

function createMock() {
  const tables = { listing_locks: [], listings: [], listing_raw: [], listing_photos: [], sync_state: [{ id: 1, dirty: false, dirty_since: null, last_deploy_at: null, last_sync_at: null }] };
  const files = new Map(), deploys = [], softreal = { details: new Map(), users: new Map(), photos: new Map(), calls: [], queries: [], badChecksum: new Set(), redirect: new Map(), down: false, dbDown: false, deployFail: false };

  const matches = (row, params) => [...params].every(([k, v]) => {
    if (['select', 'limit', 'order', 'on_conflict'].includes(k)) return true;
    const i = v.indexOf('.'), op = v.slice(0, i), val = v.slice(i + 1), cell = row[k] == null ? '' : String(row[k]);
    return op === 'eq' ? cell === val : op === 'neq' ? cell !== val : op === 'lt' ? (isNaN(Number(cell)) ? Date.parse(cell) < Date.parse(val) : Number(cell) < Number(val)) : op === 'gte' ? cell >= val
      : op === 'in' ? val.replace(/^\(|\)$/g, '').split(',').includes(cell) : false;
  });
  const keyOf = (t, r) => PK[t].map((k) => r[k]).join('|');

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), body = await readAll(req);
    const send = (s, o, h = {}) => { res.statusCode = s; for (const [k, v] of Object.entries(h)) res.setHeader(k, v); if (Buffer.isBuffer(o)) res.end(o); else if (o !== undefined) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); } else res.end(); };

    // ----- Deploy Hook -----
    if (u.pathname === '/deploy') { if (softreal.deployFail) return send(500, {}); deploys.push(Date.now()); return send(200, { job: { state: 'PENDING' } }); }

    // ----- Softreal -----
    if (u.pathname.replace(/^\/alfa(?=\/)/, '').startsWith('/softreal/publicExportNemovitosti/')) {      // adresa instance může mít za doménou cestu (/alfa)
      if (softreal.down) return send(500, 'chyba');
      softreal.calls.push(u.pathname.split('/').pop() + ':' + (u.searchParams.get('export_id') || '')); softreal.queries.push(u.pathname + u.search);
      if (softreal.redirect.has(u.searchParams.get('export_id'))) return send(302, undefined, { Location: `http://127.0.0.1:${server.address().port}/softreal/publicExportNemovitosti/detail?wp=1&export_id=${softreal.redirect.get(u.searchParams.get('export_id'))}` });   // přesměrování na jinou (platnou) nabídku
      const kind = u.pathname.split('/').pop(), id = u.searchParams.get('export_id');
      if (kind === 'detail') return softreal.details.has(id) ? send(200, Buffer.from(softreal.details.get(id)), { 'Content-Type': 'text/xml' }) : send(200, Buffer.from('<?xml version="1.0"?><database><data></data></database>'));
      if (kind === 'users_detail') return softreal.users.has(id) ? send(200, Buffer.from(softreal.users.get(id)), { 'Content-Type': 'text/xml' }) : send(200, Buffer.from('nenalezeno'));
      if (kind === 'file') {
        if (!softreal.photos.has(id)) return send(404, 'x');
        const buf = softreal.photos.get(id);
        const md5 = softreal.badChecksum.has(id) ? '0'.repeat(32) : crypto.createHash('md5').update(buf).digest('hex');
        return send(200, buf, { 'Content-Type': 'image/jpeg', 'Softreal-File-Checksum': md5 });
      }
    }

    // ----- Supabase -----
    if (req.headers.authorization !== 'Bearer svc' && !u.pathname.startsWith('/storage/v1/object/public/')) return send(401, { message: 'unauthorized' });
    if (softreal.dbDown && u.pathname.startsWith('/rest/v1/')) return send(500, { message: 'db down' });
    const tm = u.pathname.match(/^\/rest\/v1\/(listing_locks|listings|listing_raw|listing_photos|sync_state)$/);
    if (tm) {
      const t = tm[1], rows = tables[t];
      if (req.method === 'POST') {
        const items = [].concat(JSON.parse(body.toString()));
        const merge = (req.headers.prefer || '').includes('merge-duplicates');
        for (const it of items) {
          const ex = rows.find((r) => keyOf(t, r) === keyOf(t, it));
          if (ex) { if (!merge) return send(409, { message: 'duplicate' }); Object.assign(ex, it); }
          else rows.push({ ...DEFAULTS[t](), ...it });
        }
        return send(201);
      }
      const hit = rows.filter((r) => matches(r, u.searchParams));
      if (req.method === 'GET') {
        let out = hit.slice();
        const order = u.searchParams.get('order');
        if (order) { const [c, d] = order.split('.'); out.sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (d === 'desc' ? -1 : 1)); }
        const lim = parseInt(u.searchParams.get('limit') || '1000', 10), sel = u.searchParams.get('select') || '*';
        return send(200, out.slice(0, lim).map((r) => sel === '*' ? r : Object.fromEntries(sel.split(',').map((c) => [c, r[c]]))));
      }
      if (req.method === 'PATCH') { hit.forEach((r) => Object.assign(r, JSON.parse(body.toString()))); return (req.headers.prefer || '').includes('return=representation') ? send(200, hit) : send(204); }
      if (req.method === 'DELETE') { hit.forEach((r) => rows.splice(rows.indexOf(r), 1)); return send(204); }
    }
    const up = u.pathname.match(/^\/storage\/v1\/object\/listing-photos\/(.+)$/);
    if (up && req.method === 'POST') { files.set(decodeURIComponent(up[1]), body); return send(200, { Key: up[1] }); }
    if (u.pathname === '/storage/v1/object/listing-photos' && req.method === 'DELETE') { JSON.parse(body.toString()).prefixes.forEach((p) => files.delete(p)); return send(200, []); }
    send(404, { message: 'nenalezeno ' + u.pathname });
  });
  return {
    tables, files, deploys, softreal, server,
    listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))),
    close: () => new Promise((r) => server.close(r)),
  };
}

/** Sestaví XML odpověď „detail“ jako ze Softrealu. */
function detailXml(o) {
  const e = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const xi = (o.xitems || []).map(([n, v]) => `<row><property_name>${n}</property_name><property_label>${n}</property_label><property_value>${e(v)}</property_value></row>`).join('');
  const cb = (o.checks || []).map(([l, v]) => `<row><property_name>${l}</property_name><property_label>${e(l)}</property_label><property_value>${v}</property_value></row>`).join('');
  const im = (o.images || []).map((i) => `<row><sequence_order>${i.seq}</sequence_order><export_id>${i.export_id}</export_id><caption>${e(i.caption || '')}</caption><media_id>1</media_id>${i.room ? `<room_type>${i.room}</room_type>` : ''}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><database><data><row>
<job_number_prefix>${o.prefix || 'N'}</job_number_prefix><job_number>${o.id}</job_number><export_id>softreal_xyz${o.id}</export_id><user_id>${o.user_id === undefined ? 5 : o.user_id}</user_id>
<bus_type_id>${o.bus === undefined ? 2 : o.bus}</bus_type_id><main_category_id>${o.cat === undefined ? 4 : o.cat}</main_category_id>
<price>${o.price === undefined ? 15000 : o.price}</price><price_currency_id>${o.cur || 1}</price_currency_id><price_unit_id>${o.unit || 3}</price_unit_id><price_note>${e(o.priceNote || '')}</price_note>
<caption>${e(o.caption || 'Pronájem bytu 2+kk, 54 m²')}</caption><public_description>${e(o.desc || 'Světlý byt.<br>Balkon.')}</public_description>
<location>${e(o.city === undefined ? 'Karlovy Vary' : o.city)}</location><region>${e(o.region || 'Karlovy Vary')}</region><city_part>${e(o.part || 'Drahovice')}</city_part><street>Tajná 1</street><last_refresh_time>20261202101500</last_refresh_time>
<xitems><data>${xi}</data></xitems><checkboxes><data>${cb}</data></checkboxes><images><data>${im}</data></images><videos><data></data></videos>
</row></data></database>`;
}
const userXml = (first, last, phone) => `<?xml version="1.0"?><database><data><row><firstname>${first}</firstname><surname>${last}</surname><phone_main>${phone}</phone_main><email>x@example.cz</email></row></data></database>`;

module.exports = { createMock, detailXml, userXml };
