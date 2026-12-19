// fleet: "The lifetime question returns an empty 'Answer ready' with no text ... a bare 'Counted:' and nothing after it ... The same question answers correctly in the Atlas dialog."
// fixed by: ATLAS-23 item 1
// inputs: a made-up org with three gifts (one refunded in part); "What is our lifetime total giving, all time?" asked in
// Reports' Ask box (POST /ask, the call AskPanel.jsx makes) and in the Atlas panel (POST /atlas); the panel's source
//
// ATLAS-22 sent these words to Atlas's code readers (server/atlas/homeAsk.js), whose reply carried `sentence` only; the
// Ask panel drew `sentenceParts` and `counted`, so it showed "Answer ready", nothing, and "Counted:". The reply now has
// the panel's shape (askShape), and the panel never says "Answer ready" over a reply with no sentence: it says the
// answer didn't come through and offers Try again (shared/askDrawable.js). Red on main: no sentenceParts, no counted,
// and the panel has no drawable rule.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, api } = require("../helpers");
const { run, freshOrg, person, give } = require("./lib/org");

const ORG = "org_fleet_w1210rp01";
const W = "What is our lifetime total giving, all time?";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet Reports Ask Org");
  const a = await person(tok, "Marisol Quillon"), b = await person(tok, "Teodor Brumm");
  await give(tok, a, { amount: 120, date: "2026-10-02", method: "check" });
  const g = await give(tok, b, { amount: 80, date: "2026-11-12", method: "check" });
  await api("POST", `/gifts/${g}/refund`, tok, { amount: 20, reason: "fleet test" }).catch(() => null);
  const AD = await import("../../shared/askDrawable.js");
  for (let i = 1; i <= 3; i++) {   // Jarvis: 3 of 3
    const box = (await api("POST", "/ask", tok, { text: W })).body || {};
    const at = (await api("POST", "/atlas", tok, { text: W })).body || {};
    const atLine = String((((at.request || {}).lines || [])[0] || {}).line || "");
    const drawn = Array.isArray(box.sentenceParts) ? box.sentenceParts.map(p => (typeof p === "string" ? p : p.words || "#")).join("").trim() : "";
    ok(`ask ${i}: Reports' Ask box draws the sentence Atlas says, with a Counted line after it`,
      box.answered === true && AD.drawable(box) && drawn.length > 0 && atLine.startsWith(drawn) && String(box.counted || "").trim().length > 0 && /^Your lifetime total is \$/.test(drawn),
      { drawn, counted: box.counted, atLine });
  }
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "client", "src", "components", "AskPanel.jsx"), "utf8");
  ok("the panel says \"Answer ready\" only over a reply with a sentence, and offers Try again otherwise",
    /import \{ drawable, NOT_THROUGH \} from "\.\.\/\.\.\/\.\.\/shared\/askDrawable\.js"/.test(src) && /!drawable\(x\.a\)\) \|\| x\.err \? "No answer" : "Answer ready"/.test(src) && /data-testid="ask-try-again"/.test(src));
  ok("an empty reply is not drawable", !AD.drawable({ answered: true, kind: "answer", sentenceParts: [""], counted: "" }));
});
