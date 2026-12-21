// APPEAR-1: how Steward looks for one person (server/org/appearance.js): theme, text size, motion, the dark
// inbox preview and the Ask button, as JSON. NULL is the look everyone has today. Additive only.
async function run(pool) {
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS appearance JSONB`);
}
module.exports = { run };
