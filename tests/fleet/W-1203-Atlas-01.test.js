// fleet: "One click on Record: no confirmation dialog, no amount confirmation ... It created a real $6,345 gift ... the gift's own note says 'Ottoline Fenwhistle gave $6,345.50 today' but the gift was recorded at exactly $6,345.00."
// fixed by: ATLAS-15
// inputs: Atlas prompt: "Ottoline Fenwhistle gave $6,345.50 today", then Record (POST /atlas/actions/:id/yes) with no confirm, then Confirm
//
// A tap with no confirm now records nothing and returns the confirm step: amount to the cent, date, person, fund and
// her words. Confirm records $6,345.50 through recordGift. With AI on the amount came from the model's "$6,345";
// her own words now win (server/atlas/giftConfirm.js exactCents).
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { askAtlas } = require("./lib/atlas");

const ORG = "org_fleet_w1203a01";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1203-Atlas-01 (test)");
  const id = await person(tok, "Ottoline Fenwhistle");
  const n = async () => (await q(`SELECT amount::text a FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, id])).map(r => r.a);
  const r = await askAtlas(tok, "Ottoline Fenwhistle gave $6,345.50 today");
  const g = (r.lines || []).find(l => l.kind === "gift");
  const bare = await api("POST", `/atlas/actions/${g && g.id}/yes`, tok, {});
  ok("one click on Record writes nothing and shows the confirm step with $6,345.50", bare.status === 409 && (await n()).length === 0 && bare.body.sheet && bare.body.sheet.amount === "$6,345.50", { status: bare.status, sheet: bare.body.sheet });
  const yes = await api("POST", `/atlas/actions/${g && g.id}/yes`, tok, { cardToken: g && g.token, confirm: { amount: bare.body.sheet ? bare.body.sheet.amount : "", date: bare.body.sheet ? bare.body.sheet.date : "" } });
  ok("Confirm records exactly $6,345.50", yes.status === 200 && JSON.stringify(await n()) === JSON.stringify(["6345.50"]), await n());
  const GC = (() => { try { return require("../../server/atlas/giftConfirm"); } catch (e) { return null; } })();
  ok("the model's \"$6,345\" is read back to her $6,345.50", !!GC && GC.exactCents(634500, "Ottoline Fenwhistle gave $6,345.50 today") === 634550, null);
});
