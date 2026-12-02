'use strict';
// Adaptér pro Vercel: webhook ze Softrealu (GET). Logika je v lib/softreal.js.
const { handleSoftreal } = require('../lib/softreal');

module.exports = async (req, res) => {
  const query = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const out = await handleSoftreal({ method: req.method, query, headers: req.headers });
  res.statusCode = out.status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify(out.body));
};
