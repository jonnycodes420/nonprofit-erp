// fleet: "three single gift donors, $1,650, all lapsed over 12 months, returned '$0 at risk. Nobody on this file is past their own usual time.'" Also: "Keep Rate still returns '-120.0%' for a negative denominator with no visible error."
// fixed by: SAFE-2
// inputs: the public Lost & Found tool with a file of three donors, one gift each ($500 Mar 2024, $650 Nov 2023, $500 Jun 2025); Keep Rate with Donors last year -5
//
// One lapse rule for the public tool and the in-app list: gave before, nothing in the last 12 months
// (shared/numbers/lapseRule.js). A donor with one gift is lapsed by it, so the public audit puts them under
// Probably gone; a single gift inside the last 12 months is still "not judged". The FAQ and the help article say
// the same rule. Keep Rate answers numbers that cannot make a rate with a plain sentence, never "-120.0%".
"use strict";
const fs = require("fs");
const path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");

const ROOT = path.join(__dirname, "..", "..");
run(async () => {
  const { rescuePlan } = await import("../../shared/lostAndFoundRescue.js");
  const gifts = [
    { name: "Wilhelmina Bracewater", email: "wb@fixture.invalid", date: "2024-03-14", cents: 50000 },
    { name: "Thaddeus Quorn", email: "tq@fixture.invalid", date: "2023-11-02", cents: 65000 },
    { name: "Orla Fennimore", email: "of@fixture.invalid", date: "2025-06-20", cents: 50000 },
  ];
  const p = rescuePlan(gifts, { today: "2026-12-03" });
  const gone = p.groups.find(g => g.key === "gone");
  ok("three lapsed single-gift donors are $1,650 at risk", p.atRiskCents === 165000 && p.atRiskCount === 3, { atRisk: p.atRisk, sentence: p.atRiskSentence });
  ok("…all three under Probably gone, each with its one gift", gone.count === 3 && gone.rows.every(r => /^One gift, \$\d+ in [A-Z][a-z]+ \d{4}\. Nothing since\.$/.test(r.fact)), gone.rows.map(r => r.fact));
  ok("the headline never says Nobody is past their time", !/Nobody on this file/.test(p.atRiskSentence), p.atRiskSentence);
  const recent = rescuePlan([...gifts, { name: "Ivo Marchbanks", email: "im@fixture.invalid", date: "2026-10-01", cents: 10000 }], { today: "2026-12-03" });
  ok("a single gift in the last 12 months is still not judged", recent.notJudged === 1 && recent.groups.find(g => g.key === "gone").count === 3, { notJudged: recent.notJudged });

  const src = f => fs.readFileSync(path.join(ROOT, f), "utf8");
  const tools = src("client/src/marketing/pages/tools.jsx"), help = src("shared/help/docs.json");
  ok("the FAQ says the one rule", /gave before but not in the last 12 months is lapsed and listed as Probably gone, even with one gift on file/.test(tools));
  ok("the help article says the same rule", /Probably gone: lapsed, which means they gave before but not in the last 12 months\. A donor with one gift on file counts too\./.test(help)
    && !/A donor with only one gift has no usual time to be past, so they are counted as not judged/.test(help));
  ok("Keep Rate: a number that cannot make a rate is a plain sentence", /if \(!\(a > 0\)\) return "Enter how many donors gave last year, a number above 0\."/.test(tools)
    && /m\.problem \? <p data-testid="keep-rate-problem">/.test(tools) && !/const r = a \? b \/ a \* 100 : 0;/.test(tools));
});
