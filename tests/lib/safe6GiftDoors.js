// tests/lib/safe6GiftDoors.js · SAFE-6 items 2 to 4, run by tests/real-shaped.test.js (§S6, REAL_SHAPED_ONLY=S6G).
// THE OUTLIER AND DUPLICATE ASKS SHOW ON EVERY DOOR A PERSON TYPES A GIFT INTO.
//
// Jarvis, live on staging (6 Dec, b338c03): "a $750,000 manual gift for Fenwick (largest gift $24,000) produced no
// outlier warning anywhere before saving. Nothing was saved." and "no duplicate warning on a same donor, amount, date,
// method gift, nor on a perfect duplicate of an existing Fenwick gift." Staging's log holds the one request: the gift
// form's POST answered 400 with the date refusal (the date box was blank), which came before the question.
//
// An org with a pattern (twelve made-up gifts, the largest $24,000) and a person whose usual gift is $25, with a $25
// Check gift on file. Then, door by door:
//   · the gift form with a blank date: $750,000 asks far outside first (main: 400, the date refusal)
//   · + New person's "Use that record": a $25 already on file asks (main: written)
//   · Log a touch with an amount: $480,000 asks and writes neither the gift nor the touch; the $25 on file asks; "Record
//     it" / "Record it anyway" write it once; the same save again is a replay and asks nothing (main: written at once)
//   · To confirm (capture): $750,000 from someone on file asks and the card still waits; from a new person, asks and
//     adds nobody; the $25 on file asks (main: written at once)
//   · Atlas's Record this gift?: the $25 on file asks (main: written)
// And the client: every door saves through the one handler (lib/farOutside.js sendAsking), and the question draws
// above every sheet (ConfirmDialog CONFIRM_Z; main: 500, under Atlas's sheet at 700). And the number: ORG_TIMES is 10,
// and the decisions file and docs/fleet/SAFE-6.md say 10, never 25.
//
// RED ON MAIN (the planted defect is b338c03): the blank-date gift answers 400; the touch, capture and Atlas doors
// write the $750,000 and the $25 without asking; CONFIRM_Z does not exist.
"use strict";
const fs = require("fs");
const path = require("path");
const { civilDay, dayOffset } = require("../clock");

const ROOT = path.join(__dirname, "..", "..");
const read = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");

async function safe6GiftDoors({ ok, api, q, freshOrg, surfaces }) {
  console.log("\n§S6 the two questions on every door a person types a gift into");
  const ORG = "org_s6doors";
  const tok = await freshOrg(ORG, "SAFE-6 doors (test)");
  const today = civilDay();
  const idOf = r => r && r.body && (r.body.id || (r.body.donor && r.body.donor.id));
  const person = async name => idOf(await api("POST", "/donors", tok, { name }));
  const gift = (id, amount, date, extra = {}) => api("POST", `/donors/${id}/gifts`, tok, { amount, date, type: "cash", ...extra });
  const n = async (sql, args) => Number((await q(sql, args))[0].n);
  const giftsOf = id => n(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, id]);
  const touchesOf = id => n(`SELECT COUNT(*)::int n FROM interactions WHERE org_id=$1 AND donor_id=$2`, [ORG, id]);
  const people = () => n(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1 AND deleted_at IS NULL`, [ORG]);

  const amounts = [40, 55, 75, 100, 120, 250, 300, 500, 800, 1200, 10000, 24000];
  const names = ["Aldous Wrenfield", "Bettina Corral", "Cassius Thorne", "Dulcie Marchbank", "Edwin Pellow", "Flora Quenby",
    "Gideon Ashcombe", "Hester Vane", "Ivo Sandling", "Juno Pargeter", "Kit Ollerton", "Lark Fennimore"];
  for (let i = 0; i < amounts.length; i++) await gift(await person(names[i]), amounts[i], `2026-0${1 + (i % 9)}-1${i % 9}`);
  const fen = await person("Fenwright Holdings");
  const dec5 = dayOffset(-1);   // "a perfect duplicate of an existing Fenwick gift": a $25 Check of yesterday
  for (const d of ["2026-02-03", "2026-04-07", dec5]) await gift(fen, 25, d, { payment_method: "Check" });
  ok("§S6 the org has its pattern: the largest gift $24,000, and the person's usual gift $25 with a $25 Check on file",
    (await giftsOf(fen)) === 3, await giftsOf(fen));

  // 1. The gift form, the date box blank (what staging's log shows Jarvis sent).
  const g0 = await giftsOf(fen);
  const blank = await gift(fen, "750000", "", { askIfOnFile: true, idempotencyKey: "s6-blank" });
  ok("§S6.1 the gift form's $750,000 with a blank date asks far outside first, not the date refusal (main: 400)",
    blank.status === 409 && blank.body.code === "far_outside" && /^This is far larger than this organization's usual large gift \(\$10,000\)\. Save anyway\?$/.test(blank.body.sentence || "")
    && (await giftsOf(fen)) === g0, { status: blank.status, body: blank.body });
  const blankYes = await gift(fen, "750000", "", { askIfOnFile: true, idempotencyKey: "s6-blank", confirmFarOutside: true });
  ok("§S6.1 …and once she says Record it, the blank date is refused in its own words and nothing is written",
    blankYes.status === 400 && /date/i.test(blankYes.body.error || "") && (await giftsOf(fen)) === g0, { status: blankYes.status, body: blankYes.body });

  // 2. + New person, "Use that record": the gift goes on someone on file, and asks like the form.
  const uer = await api("POST", "/gifts/new-person", tok, { useExistingId: fen, person: { firstName: "Fenwright", lastName: "Holdings" },
    amount: "25", date: dec5, type: "cash", payment_method: "Check", askIfOnFile: true, idempotencyKey: "s6-uer" });
  ok("§S6.2 + New person's \"Use that record\" with the $25 already on file asks \"Same gift?\" and writes nothing (main: written)",
    uer.status === 409 && uer.body.code === "already_on_file" && (/^A \$25 gift .*entered by hand, dated [A-Z][a-z]{2} \d{1,2}, already exists\. Same gift\?$/.test(uer.body.sentence || "")
      || /^This looks like a gift you already have: \$25( for [^.]+)? on [A-Z][a-z]{2} \d{1,2}(, [^.]+)?\. Is this a second one\?$/.test(uer.body.sentence || ""))   // FIX-81: the exact copy's words
    && (await giftsOf(fen)) === g0, { status: uer.status, body: uer.body });

  // 4. To confirm (POST /capture/:id/confirm).
  const card = async id => { await q(`INSERT INTO capture_items (id,org_id,kind,stakes,status,source,proposal,created_by,created_by_name)
      VALUES ($1,$2,'check','money','waiting','photo',$3::jsonb,'system:safe6','SAFE-6 test')`, [id, ORG, JSON.stringify({ amount: { cents: 2500, settled: true } })]); return id; };
  const cardState = async id => ((await q(`SELECT status FROM capture_items WHERE id=$1`, [id]))[0] || {}).status;
  const c1 = await card("cap_s6_far");
  const g1 = await giftsOf(fen);
  const cFar = await api("POST", `/capture/${c1}/confirm`, tok, { kind: "check", amountCents: 75000000, date: today, donorId: fen });
  ok("§S6.4 To confirm's $750,000 check asks far outside, writes nothing and the card still waits (main: written)",
    cFar.status === 409 && cFar.body.code === "far_outside" && (await giftsOf(fen)) === g1 && (await cardState(c1)) === "waiting", { status: cFar.status, body: cFar.body });
  const c2 = await card("cap_s6_new");
  const p0 = await people();
  const cNew = await api("POST", `/capture/${c2}/confirm`, tok, { kind: "check", amountCents: 75000000, date: dec5, newPerson: { name: "Merrow Tallis" } });
  ok("§S6.4 a $750,000 check from a new person asks and adds nobody (main: the person and the gift written)",
    cNew.status === 409 && cNew.body.code === "far_outside" && (await people()) === p0 && (await cardState(c2)) === "waiting", { status: cNew.status, body: cNew.body, people: await people() });
  const c3 = await card("cap_s6_dup");
  const cDup = await api("POST", `/capture/${c3}/confirm`, tok, { kind: "check", amountCents: 2500, date: dec5, donorId: fen });
  ok("§S6.4 a $25 check already on file asks \"… already exists. Same gift?\" and the card still waits (main: written)",
    cDup.status === 409 && cDup.body.code === "already_on_file" && (await cardState(c3)) === "waiting", { status: cDup.status, body: cDup.body });

  // 3. Log a touch with an amount (POST /donors/:id/conversations).
  const touch = (amount, extra = {}) => api("POST", `/donors/${fen}/conversations`, tok, {
    touch: "gift", line: `Handed over ${amount} at the open house.`, date: dec5, gift: { amount, paymentMethod: "Check" }, nextStep: { skipped: true }, ...extra });
  const t0 = await touchesOf(fen), g0t = await giftsOf(fen);
  const tFar = await touch("480000");
  ok("§S6.3 Log a touch with $480,000 asks far outside and writes neither the gift nor the touch (main: both written)",
    tFar.status === 409 && tFar.body.code === "far_outside" && (await giftsOf(fen)) === g0t && (await touchesOf(fen)) === t0, { status: tFar.status, body: tFar.body });
  const tFarYes = await touch("480000", { confirmFarOutside: true });
  ok("§S6.3 …\"Save anyway\" writes the gift and the touch once", tFarYes.status === 201 && (await giftsOf(fen)) === g0t + 1, { status: tFarYes.status, body: tFarYes.body });
  const tFarAgain = await touch("480000");
  ok("§S6.3 …the same save again is a replay: it asks nothing and writes no second gift",
    tFarAgain.status !== 409 && (await giftsOf(fen)) === g0t + 1, { status: tFarAgain.status, body: tFarAgain.body });
  const tDup = await touch("25");
  ok("§S6.3 Log a touch with the $25 already on file asks \"… already exists. Same gift?\" (main: written)",
    tDup.status === 409 && tDup.body.code === "already_on_file" && (await giftsOf(fen)) === g0t + 1, { status: tDup.status, body: tDup.body });
  const tDupYes = await api("POST", `/donors/${fen}/conversations`, tok, { touch: "gift", line: "Handed over 25 at the open house.", date: dec5,
    gift: { amount: "25", paymentMethod: "Check", confirmOnFile: true }, nextStep: { skipped: true } });
  ok("§S6.3 …\"Record it anyway\" (on the gift or the body) writes it", tDupYes.status === 201 && (await giftsOf(fen)) === g0t + 2, { status: tDupYes.status });

  // 4, continued: "Save anyway" on the first card, after the touch door (its $480,000 is now the org's largest; the two written stay under $1M so the deck prints them on one line).
  const g1b = await giftsOf(fen);
  const cFarYes = await api("POST", `/capture/${c1}/confirm`, tok, { kind: "check", amountCents: 48000000, date: today, donorId: fen, confirmFarOutside: true, confirmOnFile: true });
  ok("§S6.4 …\"Save anyway\" logs it", cFarYes.status === 200 && (await giftsOf(fen)) === g1b + 1, { status: cFarYes.status, body: cFarYes.body });
  // 5. Atlas's Record this gift? (POST /atlas, then Confirm), a $25 already on file today.
  const ros = await person("Rosalind Atterbury");
  await gift(ros, 25, today, { payment_method: "Check" });
  // Entered a month ago (Fenwick's $25s were imported long before): a gift written in the last two days settles Atlas's line as
  // "Already recorded" before Confirm (routes/atlas.js settledElsewhere), so the question is for one entered earlier.
  await q(`UPDATE gifts SET created_at = NOW() - interval '30 days' WHERE org_id=$1 AND donor_id=$2`, [ORG, ros]);
  const r = await fetch(require("../helpers").BASE + "/atlas", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: JSON.stringify({ text: "Rosalind Atterbury gave $25 today" }) }).then(x => x.json()).catch(() => ({}));
  const line = (((r && r.request) || {}).lines || []).find(l => l.kind === "gift");
  const bare = line ? await api("POST", `/atlas/actions/${line.id}/yes`, tok, {}) : { body: {} };
  const sheet = bare.body && bare.body.sheet;
  const aDup = line && sheet ? await api("POST", `/atlas/actions/${line.id}/yes`, tok, { cardToken: line.token, confirm: { amount: sheet.amount, date: sheet.date } }) : { status: 0, body: {} };
  ok("§S6.5 Atlas's Record this gift? with the $25 already on file asks \"… already exists. Same gift?\" (main: written)",
    !!line && aDup.status === 409 && aDup.body.code === "already_on_file" && (await giftsOf(ros)) === 1, { line: !!line, status: aDup.status, body: aDup.body });
  const aYes = line && sheet ? await api("POST", `/atlas/actions/${line.id}/yes`, tok, { cardToken: line.token, confirm: { amount: sheet.amount, date: sheet.date }, confirmOnFile: true }) : { status: 0 };
  ok("§S6.5 …\"Record it anyway\" records it", aYes.status === 200 && (await giftsOf(ros)) === 2, { status: aYes.status, body: aYes.body });

  // 6. The client: every door saves through the one handler, and the question is the top layer.
  const DOORS = {
    "client/src/components/gifts/RecordGiftDialog.jsx": [/apiFetch\("\/gifts\/new-person"/, /\/donors\/\$\{p\.id\}\/gifts/],
    "client/src/components/profile/useProfileGiving.jsx": [/sendAsking\(a=>\{ans=a;return post/],
    "client/src/components/LogConversation.jsx": [/\/conversations`/],
    "client/src/components/CaptureCard.jsx": [/\/capture\/.*\/confirm`/],
    "client/src/components/MeetingPanels.jsx": [/\/donors\/\$\{person\.id\}\/gifts`/],
    "client/src/components/Finance.jsx": [/\/donors\/\$\{d\.id\}\/gifts`/],
    "client/src/components/DepositSheet.jsx": [/"\/deposits\/commit"/],
    "client/src/components/atlas/GiftConfirm.jsx": [/\/atlas\/actions\/.*\/yes`/],
  };
  const unhandled = [];
  for (const [file, pats] of Object.entries(DOORS)) {
    const lines = read(file).split("\n");
    for (const p of pats) { const l = lines.find(x => p.test(x)); if (!l || !/sendAsking\(/.test(l)) unhandled.push(`${file}: ${p}`); }
  }
  ok("§S6.6 every door a person types a gift into saves through the one handler (sendAsking): none answers a 409 on its own", unhandled.length === 0, unhandled);
  const giftWrites = [];
  const walk = d => { for (const f of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const rel = `${d}/${f.name}`;
    if (f.isDirectory()) walk(rel);
    else if (/\.jsx?$/.test(f.name)) read(rel).split("\n").forEach((l, i) => {
      if (/apiFetch\(`\/donors\/\$\{[^}]+\}\/gifts`|\/gifts\/new-person"|\/conversations`, *\{ *method: *"POST"[^\n]*gift|\/capture\/\$\{[^}]+\}\/confirm`/.test(l) && !/sendAsking\(/.test(l)) giftWrites.push(`${rel}:${i + 1}`);
    }); } };
  walk("client/src");
  const known = ["client/src/components/profile/useProfileGiving.jsx"];   // its post() is wrapped by sendAsking two lines on (DOORS above)
  ok("§S6.6 no other client code writes a gift outside the handler", giftWrites.filter(w => !known.some(k => w.startsWith(k))).length === 0, giftWrites);
  const cd = read("client/src/components/ConfirmDialog.jsx");
  const z = Number((/export const CONFIRM_Z = (\d+);/.exec(cd) || [])[1]);
  const sheets = [];
  walk2("client/src", sheets);
  function walk2(d, out) { for (const f of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const rel = `${d}/${f.name}`;
    if (f.isDirectory()) walk2(rel, out);
    else if (/\.jsx?$/.test(f.name) && rel !== "client/src/components/ConfirmDialog.jsx") for (const m of read(rel).matchAll(/<Modal\b[^>]*zIndex=\{(\d+)\}|position: *"fixed", *inset: *0, *zIndex: *(\d+)/g)) out.push([rel, Number(m[1] || m[2])]);
  } }
  const above = sheets.filter(([, v]) => !(z > v));
  ok(`§S6.6 the question draws above every dialog and sheet (CONFIRM_Z ${z}; main: 500, under Atlas's Record this gift? at 700)`, z > 0 && above.length === 0, above);

  // 7. One number, said once.
  const O = require("../../shared/numbers/giftOutlier");
  const dec = read("docs/decisions/money-and-gifts.md"), fleet = read("docs/fleet/SAFE-6.md");
  ok("§S6.7 the org rule is 10 times the org's usual large gift (FIX-63; its largest gift until then) once the org holds 10 or more, in the code and the decisions file",
    O.ORG_TIMES === 10 && O.ORG_PATTERN === 10 && /10 times the org's usual large gift/.test(dec)
    && !/25 times (its|the org's) largest/.test(dec + fleet + read("shared/numbers/giftOutlier.js")), { ORG_TIMES: O.ORG_TIMES, ORG_PATTERN: O.ORG_PATTERN });

  await surfaces(ORG, { step: "§S6 after every door", token: tok });
}

module.exports = { safe6GiftDoors };
