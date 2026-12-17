// tests/lib/signalsRefused.js · SIGNALS-1. While `fn` runs, the scratch database refuses every signal about one person,
// the way a failed insert would. A door whose row is there afterwards saved it without its signal.
"use strict";
const { q } = require("../helpers");
async function withoutSignals(personId, fn) {
  if (!/^[A-Za-z0-9_]+$/.test(personId)) throw new Error("a made-up person's id");
  await q(`CREATE OR REPLACE FUNCTION signals1_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.person_id = TG_ARGV[0] THEN RAISE EXCEPTION 'signals1: refused on purpose'; END IF; RETURN NEW; END $$`);
  await q(`DROP TRIGGER IF EXISTS signals1_refuse ON person_signals`);
  await q(`CREATE TRIGGER signals1_refuse BEFORE INSERT ON person_signals FOR EACH ROW EXECUTE FUNCTION signals1_refuse('${personId}')`);
  try { return await fn(); }
  finally { await q(`DROP TRIGGER IF EXISTS signals1_refuse ON person_signals`); await q(`DROP FUNCTION IF EXISTS signals1_refuse()`); }
}
module.exports = { withoutSignals };
