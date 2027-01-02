// tests/lib/fix156Checks.js · FIX-156, §19 to §25 of tests/thanks1-receipt-vs-thanks.test.js. A TAX LETTER IS NOT A THANK-YOU.
//
// §19 every kind of row the past can have left, by THANKED, AWAITING and THANKED_AT, before and after its receipt is made, and
//     a second each side of the two days the rule stands on (shared/numbers/thanks.js).
// §20 "Mark these as sent", the box off, through its real route: every screen still says the gift waits. The hourly job leaves
//     its task and step open. Pressed twice, nothing moves. The other organization's gift doesn't either.
// §21 then thanked by phone, by somebody else: "phone" and that person's name. Then Mark not thanked: it waits, the letter's day stays.
// §22 an old thank-you that then gets a tax letter is still thanked, on its own day or on a day nobody knows; both saved or neither.
// §23 every Undo of a thank-you puts back the thank-you's part and nothing else: a receipt or a tax letter made in between stays.
// §24 the words on the timeline, on the organization's own day. §25 the gift deleted and brought back.
// §26 a gift that came back to the list is edited, thanked and un-thanked by every door: its letter's day and who marked it stay.
// §27 the ship itself puts people into groups about thanks and starts no journey for them (server/groups/groups.js BASELINE_REPORT).
// RED ON MAIN with nothing planted: §19 to §24. Planted here, one at a time:
//   · the tax letter out of LEGACY                                        (§19, §20, §22)
//   · the `created_at` side of the rule out of CANT_TELL                  (§19: a gift that can't be told asks for a second thank-you)
//   · thankYouUnsend.js putting the whole mark back, as it did            (§23)
//   · the two writes in letters.js out of one transaction                 (§22)
"use strict";
const T = require("../../shared/numbers/thanks");

// On an organization of its own (org_fleet_fix156), so nothing an earlier section left behind is counted here.
async function taxLetters({ ok, api, q, TODAY, ACT, login, bcrypt }) {
  const ORG = "org_fleet_fix156", tok = await require("../fleet/lib/org").freshOrg(ORG, "Rookwood House (test)", { sql: `UPDATE orgs SET receipts_enabled=true, legal_name='Rookwood House', ein='83-2207719',
    receipt_address='1 Fixture Lane, Troy, NY 12180', created_at=NOW() - INTERVAL '120 days', onboarded_at=NOW() - INTERVAL '120 days' WHERE id=$1` });
  const one = async (sql, a) => (await q(sql, a))[0] || {};
  const OTHER = `${ORG}_other`, { taxLetterWords } = await import("../../shared/thankState.js");
  const state = async ids => Object.fromEntries((await q(
    `SELECT g.id, ${T.THANKED("g")} AS thanked, ${T.AWAITING("g")} AS waits, TO_CHAR((${T.THANKED_AT("g")}) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS at,
            g.acknowledgement_sent AS mark, g.acknowledged_via AS via, g.acknowledged_by_name AS by, to_jsonb(g) AS row
       FROM gifts g WHERE g.id = ANY($1)`, [ids])).map(r => [r.id, r]));
  const say = r => (r.thanked === r.waits || r.thanked === null || r.waits === null ? `BOTH OR NEITHER (${r.thanked}, ${r.waits})` : r.waits ? "waiting" : `thanked ${r.at || "day unknown"}`);
  const person = async name => {
    const r = await api("POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@fix156.invalid`, address: "1 Fixture Lane", city: "Troy", state: "NY", zip: "12180" });
    return r.body && (r.body.id || (r.body.donor && r.body.donor.id));
  };
  let n = 0;
  const plant = async (donor, { created = `${TODAY}T12:00:00Z`, thankedAt = null, mark = false, markAt = null, via = null, by = null, campaign = null, org = ORG } = {}) => {
    const id = `g_f156_${++n}`;
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,campaign_id,created_at,thanked_at,acknowledgement_sent,acknowledgement_sent_at,acknowledged_via,acknowledged_by_name,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,$5,'cash',$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [id, org, donor, 100 + n, TODAY, campaign, created, thankedAt, mark, markAt, via, by, ...ACT]);
    return id;
  };
  const campaign = async (name, t = tok) => { const r = await api("POST", "/campaigns", t, { name, goal: 1000 }); return r.body.id || r.body.campaign.id; };
  const letter = (campaignId, thankYou = false, t = tok) => api("POST", "/letters/giving/mark", t, { campaignId, thankYou });

  // ── §19 the rows the past left ─────────────────────────────────────────────
  const OLD = await person("Orsolya Tamworth");
  const ROWS = [   // what, the row, what it says, what it says once a receipt is made
    ["a December gift whose tax letter was marked", { created: "2026-12-05", mark: true, markAt: "2026-12-06T00:00:00Z", via: "letter" }, "waiting"],
    ["marked by letter in Acknowledgments on Oct 5", { created: "2026-10-02", mark: true, markAt: "2026-10-05T00:00:00Z", via: "letter" }, "thanked 2026-10-05 00:00:00"],
    ["box ticked in August, no date", { created: "2026-08-02", mark: true }, "thanked day unknown"],
    ["an August gift with a letter marked Dec 6: it can't be told", { created: "2026-08-02", mark: true, markAt: "2026-12-06T00:00:00Z", via: "letter" }, "thanked day unknown"],
    ["no day added, a letter marked Dec 6: it can't be told", { created: null, mark: true, markAt: "2026-12-06T00:00:00Z", via: "letter" }, "thanked day unknown"],
    ["thanked by email, then a tax letter", { created: "2026-12-05", thankedAt: "2026-12-06T00:00:00Z", mark: true, markAt: "2026-12-06T00:00:00Z", via: "email" }, "thanked 2026-12-06 00:00:00"],
    ["never thanked", { created: "2026-12-05" }, "waiting"],
    ["a mark the second before tax letters existed", { created: "2026-11-01", mark: true, markAt: "2026-11-24T22:53:38Z", via: "letter" }, "thanked 2026-11-24 22:53:38"],
    ["a mark in the first second they did", { created: "2026-11-01", mark: true, markAt: "2026-11-24T22:53:39Z", via: "letter" }, "waiting"],
    ["added in the last second of September", { created: "2026-09-30T23:59:59Z", mark: true, markAt: "2026-12-06T00:00:00Z", via: "letter" }, "thanked day unknown"],
    ["added in the first second of October", { created: "2026-10-01T00:00:00Z", mark: true, markAt: "2026-12-06T00:00:00Z", via: "letter" }, "waiting"],
    ["marked in December, and not by letter", { created: "2026-12-05", mark: true, markAt: "2026-12-06T00:00:00Z", via: "phone" }, "thanked 2026-12-06 00:00:00"],
    ["marked in December, nobody said how", { created: "2026-12-05", mark: true, markAt: "2026-12-06T00:00:00Z" }, "thanked 2026-12-06 00:00:00"],
  ];
  const held = await plant(OLD, { created: "2026-08-02", mark: true, markAt: "2026-12-06T00:00:00Z", via: "letter" });   // its receipt made before this build: it waits today
  await api("POST", `/gifts/${held}/receipt`, tok, { send: false }); await q(`UPDATE gifts SET thanked_at=NULL, acknowledged_via='letter' WHERE id=$1`, [held]);
  const h0 = say((await state([held]))[held]); await api("PUT", `/gifts/${held}`, tok, { thanked: true }); const h1 = say((await state([held]))[held]);
  ok("§19 one that can't be told and already had its receipt waits, as it did; its box ticked thanks it today", h0 === "waiting" && /^thanked 20/.test(h1), [h0, h1]);
  await q(`DELETE FROM receipts WHERE org_id=$1 AND gift_id=$2`, [ORG, held]); await q(`DELETE FROM gifts WHERE id=$1`, [held]);
  const ids = [];
  for (const [, row] of ROWS) ids.push(await plant(OLD, row));
  const wrong = s => ROWS.map(([what, , want], i) => [what, want, say(s[ids[i]])]).filter(([, want, got]) => want !== got);
  const before = await state(ids);
  ok("§19 every row the past left is thanked on its day, thanked on a day nobody knows, or waiting", !wrong(before).length, wrong(before));
  for (const id of ids) await api("POST", `/gifts/${id}/receipt`, tok, { send: false });
  const after = await state(ids);
  ok("§19 and says the same once its receipt is made: never a second thank-you, never the letter's day", !wrong(after).length && ids.every(id => after[id].mark === true), wrong(after));
  const [back] = [ids[3]], box = async thanked => { await api("PUT", `/gifts/${back}`, tok, { thanked }); return say((await state([back]))[back]); };
  ok("§19 one that can't be told: the box saved ticked keeps its day unknown, un-ticked it waits", (await box(true)) === "thanked day unknown" && (await box(false)) === "waiting");
  await q(`DELETE FROM receipts WHERE org_id=$1 AND gift_id = ANY($2)`, [ORG, ids]);
  await q(`DELETE FROM tasks WHERE org_id=$1 AND thanks_gift_id = ANY($2)`, [ORG, ids]);   // FIX-285: the one un-ticked has its thank-you task, which the app's own delete takes with it
  await q(`DELETE FROM gifts WHERE id = ANY($1)`, [ids]);

  // ── §20 the real press ────────────────────────────────────────────────────
  const { dayOffset } = require("../clock");
  await q(`UPDATE donors SET created_at = NOW() - INTERVAL '90 days' WHERE org_id=$1 AND id=$2`, [ORG, OLD]);
  const ADA = await person("Adelheid Rookwood"), C = await campaign("Rookwood Spring");
  const gr = await api("POST", `/donors/${ADA}/gifts`, tok, { amount: 20, date: dayOffset(-2), type: "cash", payment_method: "check", campaignId: C }), G = (gr.body.gift || gr.body).id;
  await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,thanks_gift_id,source_gift_id,created_by,created_by_name) VALUES ('t_f156',$1,'Send a personal thank-you',$2,'high','donor',0,$3,$4,$4,$5,$6)`, [ORG, TODAY, ADA, G, ...ACT]);
  // Another organization's gift, on a campaign of the same name.
  for (const t of ["gifts", "campaigns", "donors", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [OTHER]).catch(() => {});
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Rookwood Other (test)','fix156-other',1,'active','team') ON CONFLICT (id) DO NOTHING`, [OTHER]);
  await q(`INSERT INTO donors (id,org_id,name,kind,person_types,address,city,state,zip,created_by,created_by_name) VALUES ('d_f156_other',$1,'Else Where','individual','["donor"]'::jsonb,'2 Fixture Lane','Troy','NY','12180',$2,$3) ON CONFLICT (id) DO NOTHING`, [OTHER, ...ACT]);
  await q(`INSERT INTO campaigns (id,org_id,name,created_by) VALUES ('c_f156_other',$1,'Rookwood Spring',$2) ON CONFLICT (id) DO NOTHING`, [OTHER, ACT[0]]);
  const theirs = await plant("d_f156_other", { org: OTHER, campaign: "c_f156_other", created: "2026-08-02", mark: true });
  const theirRow = JSON.stringify((await state([theirs]))[theirs].row);

  const screens = async () => {
    const get = async p => (await api("GET", p, tok)).body || {};
    const mine = ((await get(`/donors/${ADA}`)).gifts || []).find(g => g.id === G) || {}, cards = await get("/home/cards"), clock = await get("/thank-yous/clock");
    const back = await get("/acknowledgments/backlog"), rb = await api("POST", "/report-builder/run", tok, { definition: { entity: "gifts", columns: ["amount", "acknowledged", "acknowledged_via"], filter: { op: "and", rules: [{ field: "donor", cmp: "eq", value: "Adelheid Rookwood" }] } } });
    const r = (rb.body.rows || [])[0] || {};
    return { profile: mine.thanked, acknowledgments: back.waiting && back.waiting.n, line: JSON.stringify(clock.parts || clock.line || clock).replace(/"params":\{[^}]*\}/g, ""),
      home: cards.finished && [cards.finished.total, cards.finished.finished, cards.finished.toFinish], report: r.c1, how: r.c2,
      unthanked: (await get("/donors?unthankedOver=0")).total, draft: ((await get("/thank-yous")).drafts || []).some(d => d.giftId === G),
      step: (await one(`SELECT COUNT(*)::int AS n FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, ADA])).n, task: (await one(`SELECT done FROM tasks WHERE id='t_f156'`)).done };
  };
  const s0 = await screens(), mk = await letter(C), s1 = await screens();
  ok("§20 fixture: the gift waits, with its draft, its step and its task", s0.profile === false && s0.report === false && s0.draft === true && s0.step === 1 && s0.task === 0, s0);
  ok("§20 its tax letter marked sent, every screen says exactly what it said: the profile, Acknowledgments, Home's finished gifts, the report, the not-thanked filter, its draft",
    mk.status === 200 && JSON.stringify(s1) === JSON.stringify(s0) && s1.how == null, { mk: mk.body, s0, s1 });
  ok("§20 the press says so in one gift's grammar", mk.body.sentence === "1 gift now shows a letter was sent.", mk.body);
  const r1 = (await state([G]))[G];
  ok("§20 the letter is its own fact: the day, who, and the written acknowledgment; never who thanked", !!r1.row.tax_letter_at && r1.row.tax_letter_by_name === "Fenna Fleetwood" && !!r1.row.tax_letter_by
    && r1.mark === true && !!r1.row.acknowledgement_sent_at && !r1.via && !r1.by && !r1.row.acknowledged_by && !r1.row.thanked_at, r1.row);
  await require("../../server/thanks/giftCloses").settleStale(ORG);
  const s2 = await screens();
  ok("§20 the hourly job leaves its task and its step open", s2.task === 0 && s2.step === 1, { task: s2.task, step: s2.step });
  await letter(C);
  ok("§20 pressed again, nothing moves", JSON.stringify((await state([G]))[G].row) === JSON.stringify(r1.row), { was: r1.row, now: (await state([G]))[G].row });
  ok("§20 another organization's gift never moved", JSON.stringify((await state([theirs]))[theirs].row) === theirRow);

  // ── §21 then somebody calls ───────────────────────────────────────────────
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Percival Ashgrove','staff') ON CONFLICT (id) DO NOTHING`, [`u2_${ORG}`, ORG, `two@${ORG}.test`, bcrypt.hashSync("loadtest1234", 4)]);
  const tok2 = await login(`two@${ORG}.test`, "loadtest1234");
  await api("POST", "/acknowledgments/mark", tok2, { giftIds: [G], via: "phone" });
  const p = (await state([G]))[G];
  ok("§21 thanked by phone afterwards: phone, and the name of whoever called", say(p).startsWith("thanked 20") && p.via === "phone" && p.by === "Percival Ashgrove", p);
  const nt = await api("POST", `/gifts/${G}/not-thanked`, tok, {}), w = (await state([G]))[G];
  ok("§21 marked not thanked: it waits, the letter's day and its mark stay", nt.status === 200 && say(w) === "waiting" && w.row.tax_letter_at === r1.row.tax_letter_at && w.mark === true && !!w.row.acknowledgement_sent_at && !w.via && !w.by, w.row);
  const bx = await letter(C, true), b = (await state([G]))[G];
  ok("§21 the box ticked this time: thanked by letter now, and the tax letter keeps its own day", bx.body.sentence === "1 gift now shows a letter was sent and the gift was thanked." && say(b).startsWith("thanked 20") && b.via === "letter" && b.row.tax_letter_at === r1.row.tax_letter_at, { bx: bx.body, b: b.row });

  // ── §22 an old thank-you, then a tax letter ───────────────────────────────
  const C2 = await campaign("Tamworth Old Friends");
  const undated = await plant(OLD, { campaign: C2, created: "2026-08-02", mark: true }), oct = await plant(OLD, { campaign: C2, created: "2026-08-02", mark: true, markAt: "2026-10-05T00:00:00Z", via: "letter", by: "Dana" });
  const unsure = await plant(OLD, { campaign: C2, created: "2026-08-02", mark: true, markAt: "2026-12-06T00:00:00Z", via: "letter" }), dec = await plant(OLD, { campaign: C2, created: "2026-12-05", mark: true, markAt: "2026-12-06T00:00:00Z", via: "letter", by: "Dana" });
  const four = [undated, oct, unsure, dec], was4 = await state(four);
  // The second write refused: the first must go with it.
  await q(`CREATE OR REPLACE FUNCTION f156_stop() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'stopped here'; END $f$`);
  await q(`CREATE TRIGGER f156_stop BEFORE UPDATE ON gifts FOR EACH ROW WHEN (NEW.id = '${dec}' AND NEW.org_id = '${ORG}') EXECUTE FUNCTION f156_stop()`);
  const cut = await letter(C2), cut4 = await state(four);
  await q(`DROP TRIGGER f156_stop ON gifts`); await q(`DROP FUNCTION f156_stop()`);
  ok("§22 stopped halfway, nothing at all is written", cut.status >= 500 && four.every(id => JSON.stringify(cut4[id].row) === JSON.stringify(was4[id].row)), { cut: cut.status, moved: four.filter(id => JSON.stringify(cut4[id].row) !== JSON.stringify(was4[id].row)) });
  await letter(C2); const l4 = await state(four);
  ok("§22 old thank-yous stay thanked: on October 5, and on a day nobody knows (never the letter's day)", say(l4[undated]) === "thanked day unknown" && say(l4[oct]) === "thanked 2026-10-05 00:00:00" && l4[oct].by === "Dana" && say(l4[unsure]) === "thanked day unknown",
    four.map(id => [id, say(l4[id])]));
  ok("§22 a December letter marked again keeps its first day and who marked it, and leaves \"Thanked how\" free", say(l4[dec]) === "waiting" && /^2026-12-06/.test(l4[dec].row.tax_letter_at) && l4[dec].row.tax_letter_by_name === "Dana" && !l4[dec].via && !l4[dec].by, l4[dec].row);

  // ── §23 an Undo takes back the thank-you, and only that ────────────────────
  const UNA = await person("Una Fairweather"), between = {
    "a receipt": async (id) => { await api("POST", `/gifts/${id}/receipt`, tok, { send: false }); },
    "a tax letter": async (id, c) => { await letter(c); },
  };
  for (const [what, make] of Object.entries(between)) {
    const c = await campaign(`Fairweather ${what}`), gd = await api("POST", `/donors/${UNA}/gifts`, tok, { amount: 30 + n, date: dayOffset(what === "a receipt" ? -3 : -4), type: "cash", payment_method: "check", campaignId: c }), g = (gd.body.gift || gd.body).id;
    const [d] = await q(`SELECT id FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$2`, [ORG, g]);
    const sent = d ? await api("POST", `/thank-yous/${d.id}/sent`, tok, {}) : { status: "no draft" };
    await make(g, c);
    const un = d ? await api("POST", `/thank-yous/${d.id}/unsent`, tok, {}) : {}, u = (await state([g]))[g];
    ok(`§23 "I sent it", ${what} made, then Undo: the gift waits, and ${what} is still on it`, sent.status === 200 && un.status === 200 && say(u) === "waiting" && u.mark === true && !!u.row.acknowledgement_sent_at, { sent: sent.status, un: un.status, u: u.row });
    // the same by the task's Done
    const tk = `t_f156_${n++}`;
    await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,thanks_gift_id,source_gift_id,created_by,created_by_name)
             SELECT $1,$2,'Send a personal thank-you',$3,'high','donor',0,$4,$5,$5,$6,$7`, [tk, ORG, TODAY, UNA, g, ...ACT]);
    await q(`DELETE FROM receipts WHERE org_id=$1 AND gift_id=$2`, [ORG, g]);
    await q(`UPDATE gifts SET acknowledgement_sent=false, acknowledgement_sent_at=NULL WHERE id=$1`, [g]); await q(`UPDATE gifts SET tax_letter_at=NULL, tax_letter_by=NULL, tax_letter_by_name=NULL WHERE id=$1`, [g]).catch(() => {});
    const done = await api("POST", `/tasks/${tk}/complete`, tok, { done: true, thanks: "elsewhere" }), mid = (await state([g]))[g];
    await make(g, c);
    const und = await api("POST", `/tasks/${tk}/complete`, tok, { done: false }), v = (await state([g]))[g];
    ok(`§23 the task ticked, ${what} made, then un-ticked: the same`, done.status === 200 && say(mid).startsWith("thanked 20") && und.status === 200 && say(v) === "waiting" && v.mark === true && !!v.row.acknowledgement_sent_at, { done: done.body, und: und.status, v: v.row });
  }
  // A gift thanked long ago, whose leftover draft is marked sent: Undo leaves it thanked, whatever was made in between.
  for (const [what, make] of Object.entries(between)) for (const [when, markAt, want] of [["Oct 5", "2026-10-05T00:00:00Z", "thanked 2026-10-05 00:00:00"], ["a day nobody knows", null, "thanked day unknown"]]) {
    const c = await campaign(`Fairweather ${what} ${when}`), g = await plant(UNA, { campaign: c, created: "2026-08-02", mark: true, markAt });
    await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,voice) VALUES ($1,$2,$3,$4,'Dear Una, thank you.','default')`, [`ty_${g}`, ORG, UNA, g]);
    await api("POST", `/thank-yous/ty_${g}/sent`, tok, {}); await make(g, c);
    const un = await api("POST", `/thank-yous/ty_${g}/unsent`, tok, {}), u = (await state([g]))[g];
    ok(`§23 thanked on ${when}, its draft marked sent, ${what} made, then Undo: thanked still, and on that day`, un.status === 200 && say(u) === want, { un: un.body, got: say(u), row: u.row });
  }

  // ── §24 the words, on the organization's day ──────────────────────────────
  const read = async (donor, id) => ((await api("GET", `/donors/${donor}`, tok)).body.gifts || []).find(g => g.id === id) || {};
  const late = await plant(UNA, { mark: true, markAt: "2026-12-29T03:30:00Z", via: "letter", created: "2026-12-05" });   // 10:30 PM on Dec 28 in New York
  ok("§24 a letter marked late in the evening is said on that evening's day", taxLetterWords && taxLetterWords(await read(UNA, late)) === "Tax letter sent Dec 28, 2026", await read(UNA, late).then(g => g.tax_letter_day));
  ok("§24 an old thank-you that then got one says both; one that can't be told, and one with no letter, say nothing of a letter", taxLetterWords && /^Tax letter sent [A-Z][a-z]{2} \d{1,2}, 20\d\d$/.test(taxLetterWords(await read(OLD, oct)) || "")
    && taxLetterWords(await read(UNA, await plant(UNA, { created: "2026-08-02", mark: true, markAt: "2026-12-06T00:00:00Z", via: "letter" }))) === null && taxLetterWords(await read(UNA, await plant(UNA))) === null);
  const how = await api("POST", "/report-builder/run", tok, { definition: { entity: "gifts", columns: ["acknowledged", "acknowledged_via"], filter: { op: "and", rules: [{ field: "donor", cmp: "eq", value: "Una Fairweather" }] } } });
  ok("§24 no report says No under Thanked and letter under Thanked how", how.status === 200 && how.body.rows.length > 0 && !how.body.rows.some(r => r.c0 === false && r.c1), how.body.rows);

  // ── §26 what happens next to a gift that came back: its letter was marked before the columns, by Dana ──
  const back2 = () => plant(UNA, { created: "2026-12-05", mark: true, markAt: "2026-12-06T17:00:00Z", via: "letter", by: "Dana" });
  const kept = s => /^2026-12-06T17:00/.test(new Date(s.row.tax_letter_at || 0).toISOString()) && s.row.tax_letter_by_name === "Dana" && s.mark === true && !!s.row.acknowledgement_sent_at;
  const line = async id => taxLetterWords(await read(UNA, id));
  const e1 = await back2(), ed = await api("PUT", `/gifts/${e1}`, tok, { amount: "300", date: TODAY, type: "cash", notes: "fixed a typo", thanked: false, anonymous: false }), e1s = (await state([e1]))[e1];
  ok("§26 a typo fixed on the gift form, whose Thanked box is off: still waiting, and the letter, its day and the written acknowledgment stay", ed.status === 200 && say(e1s) === "waiting" && kept(e1s) && (await line(e1)) === "Tax letter sent Dec 6, 2026", e1s.row);
  const phone = async id => { await api("POST", "/acknowledgments/mark", tok2, { giftIds: [id], via: "phone" }); const s = (await state([id]))[id]; return say(s).startsWith("thanked 20") && s.via === "phone" && s.by === "Percival Ashgrove" && kept(s) && (await line(id)) === "Tax letter sent Dec 6, 2026" ? "" : JSON.stringify(s.row); };
  const e2 = await back2(), e2p = await phone(e2);
  ok("§26 thanked by phone: phone, whoever called, and the letter keeps its day and who marked it", !e2p, e2p);
  await api("POST", `/gifts/${e2}/not-thanked`, tok, {}); const e2n = (await state([e2]))[e2];
  ok("§26 then marked not thanked: only the thanks go", say(e2n) === "waiting" && kept(e2n) && !e2n.via && !e2n.by, e2n.row);
  const task = async g => { const id = `t_f156_${n++}`; await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,thanks_gift_id,source_gift_id,created_by,created_by_name) VALUES ($1,$2,'Send a personal thank-you',$3,'high','donor',0,$4,$5,$5,$6,$7)`, [id, ORG, TODAY, UNA, g, ...ACT]); return id; };
  const undos = {
    "the task's Thanked": async g => { const t = await task(g), r = await api("POST", `/tasks/${t}/thank`, tok, { mode: "mark" }); return [r, () => api("POST", `/tasks/${t}/thank/undo`, tok, { giftId: r.body.giftId, before: r.body.before, draftIds: r.body.draftIds })]; },
    "the task's Done": async g => { const t = await task(g); return [await api("POST", `/tasks/${t}/complete`, tok, { done: true, thanks: "elsewhere" }), () => api("POST", `/tasks/${t}/complete`, tok, { done: false })]; },
    "\"I sent it\"": async g => { await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,voice) VALUES ($1,$2,$3,$4,'Dear Una, thank you.','default')`, [`ty_${g}`, ORG, UNA, g]);
      return [await api("POST", `/thank-yous/ty_${g}/sent`, tok, {}), () => api("POST", `/thank-yous/ty_${g}/unsent`, tok, {})]; },
  };
  for (const [what, press] of Object.entries(undos)) {
    const g = await back2(), [r, undo] = await press(g), mid = (await state([g]))[g], un = await undo(), s = (await state([g]))[g];
    ok(`§26 thanked by ${what}, then Undo: thanked, then waiting, the letter kept through both`, r.status === 200 && un.status === 200 && say(mid).startsWith("thanked 20") && kept(mid) && say(s) === "waiting" && kept(s), { r: r.status, un: un.status, mid: mid.row, s: s.row });
    const p2 = await phone(g); ok(`§26 and a call after that Undo says phone, by whoever called (${what})`, !p2, p2);
  }

  // ── §27 the ship itself starts no journey: a line taken by the code before it, then the first look here ──
  const RAE = await person("Rae Hollinder"), TAM = await person("Tam Birchwood");
  const rg = await api("POST", `/donors/${RAE}/gifts`, tok, { amount: 120, date: dayOffset(-3), type: "cash", payment_method: "check" });   // came back to the list with this build
  await q(`UPDATE gifts SET acknowledgement_sent=true, acknowledgement_sent_at=NOW() - INTERVAL '2 days', acknowledged_via='letter', acknowledged_by_name='Dana' WHERE id=$1`, [(rg.body.gift || rg.body).id]);
  const report = { kind: "builder", def: { entity: "gifts", columns: ["donor", "amount"], filter: { op: "and", rules: [{ field: "acknowledged", cmp: "eq", value: false }] } }, label: "r", by: `u_${ORG}` };
  const made = [];
  for (const [name, rules] of [["Not thanked, any gift", { unthankedOver: "0" }], ["Waiting for thanks", { awaitingThanks: "1" }], ["Thanked is No", { report: JSON.stringify(report) }]]) {
    const g = await api("POST", "/groups", tok, { name, kind: "dynamic", rules }), gid = g.body.id || (g.body.group || {}).id;
    const j = await api("POST", "/journeys", tok, { name: `J ${name}`, trigger: "joined_group", triggerFilters: { groupId: gid }, enabled: true, steps: [{ label: "Call them", type: "follow_up", channel: "call", offsetDays: 1, daysAfter: 1, dayOffset: 1 }] });
    const jid = (j.body.journey || j.body).id; await api("PATCH", `/journeys/${jid}`, tok, { enabled: true }); made.push({ name, gid, jid });
    const [armed] = await q(`SELECT journey_enabled AS on FROM cultivation_templates WHERE id=$1`, [jid]); if (!armed || !armed.on) made.off = name;
    await q(`DELETE FROM group_sweep_seen WHERE group_id=$1`, [gid]);   // the line the code before took: Rae was not in the group
    for (const mark of name === "Thanked is No" ? ["__baseline__", "__baseline_2__"] : ["__baseline__"]) await q(`INSERT INTO group_sweep_seen (org_id,group_id,donor_id,seen_on) VALUES ($1,$2,$3,$4)`, [ORG, gid, mark, TODAY]);
  }
  const started = async () => (await q(`SELECT p.donor_id AS d, t.name AS j FROM cultivation_plans p JOIN cultivation_templates t ON t.id=p.template_id WHERE p.org_id=$1 AND t.id = ANY($2) ORDER BY 2, 1`, [ORG, made.map(m => m.jid)])).map(r => `${r.j}: ${r.d === RAE ? "Rae" : r.d === TAM ? "Tam" : r.d}`);
  const inside = async (gid, d) => (((await api("GET", `/groups/${gid}`, tok)).body || {}).members || []).some(m => m.id === d);
  await api("POST", "/journeys/run-sweep", tok, {}); const first = await started();
  ok("§27 fixture: the three journeys are on, and Rae is in each group now", !made.off && (await Promise.all(made.map(m => inside(m.gid, RAE)))).every(Boolean), made);
  ok("§27 the first look after the ship starts a journey for nobody", first.length === 0, first);
  await api("POST", `/donors/${TAM}/gifts`, tok, { amount: 45, date: TODAY, type: "cash", payment_method: "check" });
  await api("POST", "/journeys/run-sweep", tok, {}); const then = await started();
  ok("§27 a real new gift nobody has thanked still starts each one, for its giver only", then.length === 3 && then.every(x => /: Tam$/.test(x)), then);

  // ── §25 deleted, and brought back ─────────────────────────────────────────
  const C3 = await campaign("Fairweather Last"), lg = await api("POST", `/donors/${UNA}/gifts`, tok, { amount: 77, date: dayOffset(-6), type: "cash", payment_method: "check", campaignId: C3 }), L = (lg.body.gift || lg.body).id;
  await letter(C3); const l0 = (await state([L]))[L];
  await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,source_gift_id,created_by,created_by_name) VALUES ('t_f156_del',$1,'Thank Una',$2,'high','donor',0,$3,$4,$5,$6)`, [ORG, TODAY, UNA, L, ...ACT]);
  const del = await api("DELETE", `/gifts/${L}`, tok), said = (await q(`SELECT note FROM interactions WHERE org_id=$1 AND metadata->>'removed_gift_id'=$2`, [ORG, L])).map(r => r.note);
  ok("§25 deleted with only a tax letter sent, the timeline says its thank-you was cancelled", del.status === 200 && said.some(s => /^Thank-you cancelled/.test(s)), said);
  await api("POST", `/gifts/${L}/restore`, tok, {}); const l1 = (await state([L]))[L] || { row: {} };
  ok("§25 brought back, it still has its letter, and still waits", say(l1) === "waiting" && !!l0.row.tax_letter_at && l1.row.tax_letter_at === l0.row.tax_letter_at && l1.row.tax_letter_by_name === l0.row.tax_letter_by_name, l1.row);

  const agree = await require("./surfacesAgree").assertSurfacesAgree(ORG, { token: tok, soft: true, label: "after the tax letters" });
  ok("§25 the truth check agrees, on an organization with tax letters of every kind", agree.ok, agree.diffs);
  for (const t of ["gifts", "campaigns", "donors"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [OTHER]);
  await q(`DELETE FROM orgs WHERE id=$1`, [OTHER]).catch(() => {});
}

module.exports = { taxLetters };
