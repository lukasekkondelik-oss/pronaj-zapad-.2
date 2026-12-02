'use strict';
// Adaptér pro Vercel: cron, který dokončí zpracování fotek a spustí sestavení webu po změně nabídek.
const { handleSoftrealSync } = require('../lib/softreal');

module.exports = async (req, res) => {
  const out = await handleSoftrealSync({ headers: req.headers });
  res.statusCode = out.status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(out.body));
};
