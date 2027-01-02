// tests/lib/fix313Checks.js · FIX-313, run by tests/insights.test.js. Made-up people only.
//   §313a a video thank-you's page names whoever its email names (main: "Thank you, Mr..", "Thank you, Harbor.",
//         "Thank you, Desmond." for a couple).
//   §313b Home's week of five never says "thanked" for a gift since refunded in full or deleted (main said it).
//         Plant: drop `!gone.has(...)` from rowToday, or put the first-word name back on the page: red.
"use strict";
const { dayOffset } = require("../clock");

async function smallSentences({ ok, api, q, freshOrg }) {
  const ORG = "org_f313", tok = await freshOrg(ORG, "Small Sentences (test)");
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from("....webm"), Buffer.alloc(300)]);
  const NAMES = [["Mr. Ambrose Thorn", "Mr. Thorn."], ["Harbor Rowing Club", "friends at Harbor Rowing Club."], ["Desmond & Ruth Vale", "Desmond and Ruth."], ["Wren Marsh", "Wren."]];
  for (const [i, [name, hello]] of NAMES.entries()) {
    const id = (await api("POST", "/donors", tok, { name, email: `v${i}@f313.invalid` })).body.id;
    const made = await fetch(`${process.env.BASE}/donors/${id}/video-thanks?duration=5`, { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "video/webm" }, body: webm });
    const [v] = await q(`SELECT token FROM video_thanks WHERE org_id=$1 AND donor_id=$2`, [ORG, id]);
    const page = v ? await (await fetch(`${process.env.BASE}/v/${v.token}`)).text() : "";
    const h1 = (page.match(/<h1>(.*?)<\/h1>/) || [])[1];
    ok(`§313a ${name}: the video page says "Thank you, ${hello}"`, h1 === `Thank you, ${hello}`, h1 || `upload ${made.status}`);
  }

  const gifts = [];
  for (let i = 1; i <= 6; i++) {
    const d = (await api("POST", "/donors", tok, { name: `Giver ${"ABCDEF"[i - 1]} Quill`, email: `g${i}@f313.invalid` })).body.id;
    const r = await api("POST", `/donors/${d}/gifts`, tok, { amount: 600 + i * 100, date: dayOffset(-1), method: "check" });
    gifts.push({ donor: d, id: r.body.id || (r.body.gift && r.body.gift.id) });
  }
  const five = async () => { let r; for (let i = 0; i < 30; i++) { r = (await api("GET", "/home/five", tok)).body; if (r && !r.preparing && !r.stale) break; await new Promise(f => setTimeout(f, 1000)); } return r; };
  await five();
  await api("POST", "/home/five/start", tok, {});
  const said = f => (f.done || []).map(r => `${r.name}: ${r.outcome}`);
  // The control: a gift really thanked still says so.
  const [draft] = await q(`SELECT id FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL`, [ORG, gifts[3].donor]);
  await api("POST", `/thank-yous/${draft && draft.id}/sent`, tok, {});
  await api("POST", `/gifts/${gifts[5].id}/refund`, tok, { amount: 1200, reason: "asked", date: dayOffset(0) });
  await api("DELETE", `/gifts/${gifts[4].id}`, tok);
  const f = await five();
  const by = id => [...(f.done || []), ...(f.open || [])].find(r => r.donorId === id);
  ok("§313b the gift really thanked still says thanked", !!by(gifts[3].donor) && by(gifts[3].donor).outcome === "thanked", said(f));
  for (const [what, g] of [["refunded in full", gifts[5]], ["deleted", gifts[4]]])
    ok(`§313b a gift ${what} is never "thanked"`, !(f.done || []).some(r => r.donorId === g.donor && r.outcome === "thanked"), said(f));
}

module.exports = { smallSentences };
