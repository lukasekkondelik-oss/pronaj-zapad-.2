'use strict';
const { handleCleanup } = require('../lib/core');
const { runSync } = require('../lib/softreal');

module.exports = async (req, res) => {
  const out = await handleCleanup({ headers: req.headers });
  if (out.status === 200 && process.env.SOFTREAL_SECRET) {          // denní cron zároveň dokončí fotky nabídek a případně spustí sestavení
    try { out.body.softreal = await runSync(); } catch (e) { out.body.softreal = { chyba: 'sync selhal' }; console.error('softreal sync', String(e.message || e).slice(0, 200)); }
  }
  res.statusCode = out.status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(out.body));
};
