// tests/fleet/lib/atlas.js · GUARD-1 item 3. Asking Atlas (POST /atlas) as the fleet does, in a conversation.
"use strict";
const { BASE } = require("../../helpers");

// One ask; `followsId` continues the conversation. Returns the request ({ id, lines: [{ line, answer }] }).
async function askAtlas(tok, text, followsId) {
  const r = await fetch(BASE + "/atlas", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: JSON.stringify({ text, ...(followsId ? { followsId } : {}) }) });
  return ((await r.json().catch(() => ({}))).request) || {};
}
const peopleOf = req => ((((req.lines || []).find(l => l.answer && l.answer.people) || {}).answer || {}).people || []);
const centsIn = s => { const m = /\$([\d,]+(?:\.\d{2})?)/.exec(String(s || "")); return m ? Math.round(Number(m[1].replace(/,/g, "")) * 100) : null; };

module.exports = { askAtlas, peopleOf, centsIn };
