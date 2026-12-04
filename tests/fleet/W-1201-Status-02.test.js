// fleet: "Stripe sync's 'Last real gift read Jul 13' gets one sentence saying what it means."
// fixed by: HONEST-6
// inputs: the public /status page's "Stripe gift sync" line, with the newest real gift read a day before (made-up activity given to the line's own function)
//
// HONEST-6 item 1. "Last real gift read Jul 13" read as if the sync last ran in July. The line now says what the date is: the
// newest gift through a real customer's Stripe connection, while the check itself runs every minute. Red on main: the date stood alone.
"use strict";
const path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");

run(async () => {
  const PF = require(path.join(__dirname, "..", "..", "server", "connections", "proof.js"));
  const now = Date.parse("2026-12-01T15:00:00Z");
  const up = PF.publicLine({ state: "up", detail: null }, { held: 2, at: new Date(now - 864e5).toISOString() }, { noun: "Stripe", now });
  ok("the line keeps its date and says what it means",
    up.state === "up" && /^Last real gift read /.test(up.detail) && /the newest gift that came in through a real customer's Stripe connection \(not a demo or sample data\)\. The check runs every minute; a quiet stretch means nobody gave that way, not that the sync stopped\./.test(up.detail), up.detail);
  const down = PF.publicLine({ state: "down", detail: "The guard has not run." }, { held: 2, at: new Date(now - 864e5).toISOString() }, { noun: "Stripe", now });
  ok("a line that is not working never says the sync is fine", down.state === "down" && !/not that the sync stopped/.test(down.detail), down.detail);
});
