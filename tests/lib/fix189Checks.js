// tests/lib/fix189Checks.js · FIX-189. A ROW WITH ONLY AN EMAIL AND A "DO NOT", THROUGH THE IMPORT SCREEN'S OWN CALLS.
// Run by tests/honor1-import-person.test.js as §8 (what it guards and how it goes red are in that file's header). Made-up people only.
"use strict";
const Stripe = require("stripe");
const { BASE } = require("../helpers");
const { testNow } = require("../clock");
const COLS = { do_not_contact: "contact", do_not_solicit: "ask", do_not_mail: "mail", do_not_email: "email", do_not_call: "call", deceased: "died" };
const LATER = /^Marked do not contact\. This email was on a list you imported on [A-Z][a-z]+ \d+, 20\d\d \(list\.csv\)\.$/;

module.exports = async function onlyEmails({ ok, q, api, freshOrg, commit, undo, agree, one, gate }) {
  const is = (label, got, want) => ok(`§8 ${label}`, JSON.stringify(got) === JSON.stringify(want), { got, want });
  const file = (rows, answers = {}, fileName = "list.csv") => ({ fileName, sheets: [{ name: "Sheet1", grid: rows.map(r => r.map(String)) }], answers });
  const list = (head, cell, ...emails) => [["Email", head], ...emails.map(e => [e, cell])];
  const DNC = (...emails) => list("Do Not Contact", "DNC", ...emails);
  let n = 0;
  const org = async what => { const id = `org_honor1_mail_${what}`; return { id, tok: await freshOrg(id, "Honor One Emails"), what }; };
  const read = async (o, body) => (await api("POST", "/sheet-import/understand", o.tok, body)).body;
  const add = async (o, name, email, more = {}) => { const id = `d_h1e_${o.what}_${++n}`, c = { id, org_id: o.id, name, email, created_by: "u_" + o.id, created_by_name: "Hollis Tester", ...more }, k = Object.keys(c);
    await q(`INSERT INTO donors (${k.join(",")}) VALUES (${k.map((_, i) => "$" + (i + 1)).join(",")})`, Object.values(c)); return id; };
  const marks = d => Object.keys(COLS).filter(c => d[c] === true).map(c => COLS[c]).join("+") || "-";
  const byId = async id => marks(await one("SELECT * FROM donors WHERE id=$1", [id]));
  const at = async (o, email) => (await q("SELECT * FROM donors WHERE org_id=$1 AND LOWER(email)=$2 AND deleted_at IS NULL ORDER BY name", [o.id, email])).map(d => `${d.name}: ${marks(d)}`).join(" | ");
  const kept = async o => (await q("SELECT email FROM kept_address_marks WHERE org_id=$1 ORDER BY 1", [o.id]).catch(() => [])).map(r => r.email);
  const people = async o => Number((await one("SELECT COUNT(*) AS n FROM donors WHERE org_id=$1", [o.id])).n);
  const bring = async (o, rows, answers, fileName, as) => {
    const body = file(rows, answers, fileName), u = await read(o, body), importId = as || `imp_h1e_${o.what}_${++n}`;
    const r = await api("POST", "/sheet-import/commit", o.tok, { ...body, importId });
    return { u, status: r.status, c: r.body || {}, id: (r.body && r.body.importId) || importId, rows: ((r.body && r.body.sheetRows) || { sheets: [] }).sheets.map(x => x.sentence).join(" ") };
  };
  const byHand = (o, name, email) => api("POST", "/donors", o.tok, { name, email });
  const edit = async (o, id, more) => { const d = await one("SELECT name, email, phone FROM donors WHERE id=$1", [id]), r = await api("PUT", `/donors/${id}`, o.tok, { ...d, ...more }); if (r.status !== 200) throw new Error(`edit: ${r.status} ${JSON.stringify(r.body)}`); return r; };
  const asks = u => (u.questions || []).filter(x => x.kind === "personFlag").map(x => x.text);
  const why = u => (u.aside || []).map(a => a.reason);
  const parts = [], part = fn => { const k = parts.length + 1; parts.push(() => fn().catch(e => ok(`§8 part ${k} ran to the end`, false, String(e.stack || e).slice(0, 500)))); };

  // ── every kind of file that says it: the question, the button, the last sentence and the database agree, and the rows add up
  part(async () => {
    const o = await org("files");
    const Q = { contact: "marked do not contact in this file. Mark them Do not contact in Steward?" };
    const KINDS = [["Do Not Contact", "DNC", "contact"], ["Do Not Contact", "Yes", "contact"], ["Opted Out", "Yes", "email"], ["Do Not Solicit", "Yes", "ask"], ["Notes", "do not contact", "contact"], ["Status", "DNC", "contact"]];
    for (const [i, [head, cell, mark]] of KINDS.entries()) {
      const e = `ada${i}@example.org`, id = await add(o, `Ada Lane ${i}`, e), was = await people(o), r = await bring(o, list(head, cell, e));
      is(`${head}: ${cell}, beside an email and no name, marks the person who has it`, [r.status, await byId(id), (await people(o)) - was, r.c.sentence, r.rows],
        [201, mark, 0, "Marked 1 person already in Steward.", "1 row in this file = 1 marked by email only + 0 set aside + 0 errored ✓"]);
      if (mark === "contact") is(`${head}: ${cell}: the question and the button say one email`, [asks(r.u), /^Mark 1 email · 1 do not contact$/.test(r.u.button.importText || r.u.button.text)], [[`1 email is ${Q.contact}`], true]);
      is(`${head}: ${cell}: the row says what it did`, why(r.u), [`only an email, so nobody was added. It is marked ${{ contact: "do not contact", email: "opted out of email", ask: "do not ask for money" }[mark]}`]);
    }
    // three at once: two people who share one, one person, and one nobody has
    const cora = await add(o, "Cora Lindqvist", "lindqvist@example.org"), otto = await add(o, "Otto Lindqvist", "lindqvist@example.org"), marlow = await add(o, "Marlow Finch", "marlow@example.org");
    const r = await bring(o, DNC("marlow@example.org", "lindqvist@example.org", "nobody@example.org")), pq = r.u.questions.find(x => x.kind === "personFlag");
    is("everybody who shares the email is marked, and the question names them", [await byId(cora), await byId(otto), await byId(marlow), pq.text, pq.rows.map(x => `row ${x.line}: ${x.name}`)],
      ["contact", "contact", "contact", `3 emails are ${Q.contact}`, ["row 2: marlow@example.org (Marlow Finch)", "row 3: lindqvist@example.org (Cora Lindqvist and Otto Lindqvist)", "row 4: nobody@example.org"]]);
    is("the email nobody has is remembered, and the box says so", [r.u.keptAddresses && r.u.keptAddresses.text, await kept(o), r.c.sentence, r.rows, r.c.donorsCreated],
      ["1 of these emails isn't anybody in Steward yet.", ["nobody@example.org"], "Marked 3 people already in Steward. Remembered 1 email for later.", "3 rows in this file = 3 marked by email only + 0 set aside + 0 errored ✓", 0]);
    // an ordinary file with two rows that have only an email, and the same email on a named row, in both orders
    for (const flip of [false, true]) {
      const t = flip ? "b" : "a", ada = await add(o, `Ada Moor ${t}`, `moor${t}@example.org`), mid = [[`Bo Reed ${t}`, `bo${t}@example.org`, ""], ["", `bo${t}@example.org`, "DNC"]];
      const x = await bring(o, [["Name", "Email", "Do Not Contact"], ["", `moor${t}@example.org`, "DNC"], ...(flip ? mid.reverse() : mid), [`Cy Poe ${t}`, `cy${t}@example.org`, ""]]);
      is(`an ordinary file, ${flip ? "the unnamed row first" : "the named row first"}: both are marked and nobody else is`, [x.status, await byId(ada), await at(o, `bo${t}@example.org`), await at(o, `cy${t}@example.org`)], [201, "contact", `Bo Reed ${t}: contact`, `Cy Poe ${t}: -`]);
      // after the named row, the other is one more row of theirs and is not set aside
      is(`an ordinary file, ${flip ? "the unnamed row first" : "the named row first"}: each row set aside says whose it was`, why(x.u).sort(), !flip ? ["only an email, so nobody was added. It is marked do not contact"] : ["only an email, so nobody was added. It is marked do not contact", `only an email, the same as Bo Reed ${t} in this file. Bo Reed ${t} is marked do not contact`].sort());
      ok(`§8 an ordinary file: the button counts the people and the email (${t})`, /^Import 2 people · 1 more email marked · 2 do not contact/.test(x.u.button.text), x.u.button);
    }
    // what marks nobody
    const sad = await add(o, "Ida Quill", "ida@example.org"), d = await bring(o, [["Email", "Deceased"], ["ida@example.org", "Yes"]]);
    is("deceased is never read from a row with no name", [await byId(sad), d.status], ["-", 400]);
    const m = await bring(o, [["Email", "Do Not Contact"], ["ida@example.org", "maybe"], ["ned@example.org", "DNC"]]);
    is("a cell nobody can read marks nobody and is listed once", [await byId(sad), m.u.unreadMarks && m.u.unreadMarks.rows.length], ["-", 1]);
    const no = await bring(o, DNC("ida@example.org", "ola@example.org"), { "personFlag:doNotContact": "no" });
    is("her No writes nothing, and the rows say it was her choice", [no.status, await byId(sad), (await kept(o)).includes("ola@example.org"), [...new Set(why(no.u))]], [400, "-", false, ["only an email, and you chose to leave it as it is"]]);
    const named = await bring(o, [["Email", "Do Not Contact"], ["used@example.org", ""], ["kept@example.org", "DNC"]], { emailOnly: "name" });
    is("\"Use the email as their name\" still makes a person of a row that says nothing, and of no other", [named.status, await at(o, "used@example.org"), await at(o, "kept@example.org"), (await kept(o)).includes("kept@example.org")], [201, "used@example.org: -", "", true]);
    // FIX-212's money with an email and no name: the money waits for her answer, and the mark never does
    const money = [["Name", "Email", "Amount", "Date", "Do Not Contact"], ["", "ida@example.org", "50", "2026-01-05", "Yes"], ["Bo Gift", "bog@example.org", "20", "2026-01-05", ""], ["", "lone@example.org", "70", "2026-01-05", "Yes"]];
    const g = await bring(o, money, { emailGifts: "aside" });
    is("money with only an email: what the row says still lands, on the person it belongs to and on the address nobody has", [g.status, await byId(sad), g.c.giftsCreated, await at(o, "lone@example.org"), (await kept(o)).includes("lone@example.org")], [201, "contact", 2, "", true]);
    const g2 = await bring(o, [money[0], ["", "solo@example.org", "90", "2026-01-06", "Yes"], money[2]], { emailGifts: "email" });
    is("money added under the email as somebody new: they start marked", [g2.status, await at(o, "solo@example.org")], [201, "solo@example.org: contact"]);
    await agree(o.id, o.tok, "§8 after the files");
  });

  // ── a list that is only emails, called "do not"
  part(async () => {
    const o = await org("called"), id = await add(o, "Ada Lane", "ada@example.org"), rows = [["Do Not Contact List"], ["Email"], ["ada@example.org"], ["new@example.org"]];
    const held = await bring(o, rows), qn = (held.u.questions || []).find(x => x.id === "emailList");
    is("a list called Do Not Contact List is asked about, nothing is suggested, and the import waits", [qn && qn.text, qn && qn.default, held.u.ready, held.status, await byId(id)],
      ["This list is only emails, and it's called \"Do Not Contact List\". Mark everybody on it Do not contact?", undefined, false, 409, "-"]);
    const left = await bring(o, rows, { emailList: "no" });
    is("\"Leave them as they are\" writes nothing and asks nothing more", [left.status, await byId(id), await kept(o), (left.u.questions || []).filter(x => !x.optional).length, [...new Set(why(left.u))]], [400, "-", [], 0, ["only an email, and you chose to leave it as it is"]]);
    const yes = await bring(o, rows, { emailList: "yes" });
    is("her yes marks them and remembers the rest", [yes.status, await byId(id), await kept(o), yes.c.sentence], [201, "contact", ["new@example.org"], "Marked 1 person already in Steward. Remembered 1 email for later."]);
    const plain = await bring(o, [["Email"], ["ada@example.org"]], {}, "people.csv");
    is("a list headed only Email is still refused", [plain.status, plain.c.reason || null, (plain.u.questions || []).some(x => x.id === "emailList")], [422, null, false]);
  });

  // ── remembered: whoever is added with the email, whatever door they come by, and never in another organization
  part(async () => {
    const o = await org("later"), other = await org("other"), E = k => `${k}@later.example.org`;
    const acct = "acct_honor1_later"; await q("UPDATE orgs SET stripe_account_id=NULL WHERE stripe_account_id=$1", [acct]); await q("UPDATE orgs SET stripe_account_id=$1 WHERE id=$2", [acct, o.id]);
    const list1 = await bring(o, DNC(...["hand", "file", "card", "moved", "twice", "off"].map(E)));
    is("six emails nobody has: six remembered, nobody added", [list1.status, (await kept(o)).length, await people(o), list1.u.keptAddresses && list1.u.keptAddresses.text], [201, 6, 0, "None of these emails is anybody in Steward yet."]);
    await byHand(o, "Nell Hand", " HAND@later.example.org"); await byHand(other, "Nell Other", E("hand"));
    await bring(o, [["Name", "Email"], ["Nell File", E("file")], ["Bo Free", E("free")]], {}, "people.csv");
    const payload = JSON.stringify({ account: acct, id: "evt_h1e_" + testNow(), type: "payment_intent.succeeded", data: { object: { id: "pi_h1e_" + testNow(), object: "payment_intent", amount_received: 2000, receipt_email: E("card"), metadata: { donor_name: "Nell Card" } } } });
    await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": new Stripe("sk_test_dummy").webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" }) }, body: payload });
    for (let i = 0; i < 40 && !(await at(o, E("card"))); i++) await new Promise(r => setTimeout(r, 100));
    const moved = await add(o, "Nell Moved", "before@later.example.org"), put = await edit(o, moved, { email: "Moved@later.example.org " });
    is("somebody added by hand, by another file, by an online gift, or whose email is changed to it starts marked", [await at(o, E("hand")), await at(o, E("file")), await at(o, E("card")), put.status, await byId(moved), await at(o, E("free"))],
      ["Nell Hand: contact", "Nell File: contact", "Nell Card: contact", 200, "contact", "Bo Free: -"]);
    is("somebody with that email in another organization is not marked", await at(other, E("hand")), "Nell Other: -");
    const line = await q("SELECT i.note, i.created_by FROM interactions i JOIN donors d ON d.id=i.donor_id WHERE d.org_id=$1 AND d.name='Nell Hand' AND i.created_by='system:kept-marks'", [o.id]);
    ok("§8 the timeline says why, once, and names the file", line.length === 1 && LATER.test(line[0].note), line);
    // staff take it off
    await byHand(o, "Nell Off", E("off")); const off = await one("SELECT id FROM donors WHERE org_id=$1 AND name='Nell Off'", [o.id]);
    await q("UPDATE donors SET do_not_contact=false WHERE id=$1", [off.id]);
    await edit(o, off.id, { phone: "207-555-0100" }); await edit(o, off.id, { email: "else@later.example.org" }); await edit(o, off.id, { email: E("off") });
    is("staff take the mark off, then edit the person: it stays off", await byId(off.id), "-");
    await agree(o.id, o.tok, "§8 after the people who came later");

    // ── Undo takes back all of it, and leaves what anybody said since
    const list2 = await bring(o, list("DNC", "Yes", E("twice"), E("second")));
    await byHand(o, "Nell Twice", E("twice"));
    await q("UPDATE donors SET do_not_contact=false WHERE id=$1", [moved]); await q("UPDATE donors SET do_not_contact=true WHERE id=$1", [moved]);   // somebody here said it since
    const here = await add(o, "Ada Here", "here@later.example.org"), list3 = await bring(o, DNC("here@later.example.org"));
    await undo(o.tok, list3.id); is("Undo takes the mark off somebody who was already here", await byId(here), "-");
    await undo(o.tok, list1.id);
    is("Undo takes it off those added since, and forgets the emails", [await at(o, E("hand")), await at(o, E("file")), await at(o, E("card")), await kept(o)], ["Nell Hand: -", "Nell File: -", "Nell Card: -", [E("second"), E("twice")]]);
    is("a mark somebody here put on since stays, and so does one another file says", [await byId(moved), await at(o, E("twice"))], ["contact", "Nell Twice: contact"]);
    await undo(o.tok, list2.id); is("once the other file is undone too, it is off", [await at(o, E("twice")), await kept(o)], ["Nell Twice: -", []]);
    await byHand(o, "Nell After", E("second")); is("an email forgotten by Undo marks nobody", await at(o, E("second")), "Nell After: -");
    await agree(o.id, o.tok, "§8 after Undo");
  });

  // ── mail, a client, and "Preview first"
  part(async () => {
    const o = await org("mail");
    await q("UPDATE orgs SET emails_enabled=true, onboarded_at=NOW(), timezone_confirmed_at=NOW(), receipt_address='12 Quay Street, Saltmarsh, ME 04101', legal_name='Saltmarsh Arts Inc', ein='12-3456789' WHERE id=$1", [o.id]);
    await require("../helpers").mailTypesOn(o.id, "everyone");
    await bring(o, DNC("quiet@mail.example.org")); await bring(o, list("Do Not Solicit", "Yes", "noask@mail.example.org"));
    const G = gate(), D = async (kind, e, x = {}) => (await G.donorMailDecision(kind, e, o.id, x)).send;
    is("a campaign to a remembered address is refused, one that asks is refused for do not ask, and a receipt still goes", [await D("campaign", "quiet@mail.example.org"), await D("campaign", "noask@mail.example.org", { asks: true }), await D("campaign", "noask@mail.example.org", { asks: false }), await D("receipt", "quiet@mail.example.org"), await D("campaign", "free@mail.example.org")],
      [false, false, true, true, true]);
    const many = await G.donorMailDecisions("campaign", ["quiet@mail.example.org", "free@mail.example.org"].map(email => ({ id: email, email })), o.id, { asks: false });
    is("a whole list is decided the same way", ["quiet@mail.example.org", "free@mail.example.org"].map(e => many.get(e).send), [false, true]);
    gate((sql, args) => (/kept_address_marks/.test(sql) ? Promise.reject(new Error("the read failed")) : null));
    is("when what was remembered can't be read, nothing goes", await D("campaign", "quiet@mail.example.org").catch(() => "refused"), "refused");
    gate(null);
    // FIX-123: they ask for email again
    await bring(o, list("Opted Out", "Yes", "again@mail.example.org")); await byHand(o, "Ann Again", "again@mail.example.org");
    const ann = await one("SELECT id FROM donors WHERE org_id=$1 AND name='Ann Again'", [o.id]), was = await byId(ann.id);
    const again = await api("POST", `/donors/${ann.id}/email-again`, o.tok, { how: "in_person", day: (await one("SELECT to_char(NOW() AT TIME ZONE 'America/New_York','YYYY-MM-DD') AS d")).d, note: "She asked at the gallery" });
    if (again.status === 200) { await edit(o, ann.id, { email: "x@mail.example.org" }); await edit(o, ann.id, { email: "again@mail.example.org" }); }
    is("somebody who asked for email again isn't marked again by the old list", [was, again.status, await byId(ann.id)], ["email", 200, "-"]);
    // "Preview first": nothing is remembered until it is accepted
    const f = { ...file(DNC("wait@mail.example.org")), importId: "imp_h1e_staged", preview: true }, st = await api("POST", "/sheet-import/commit", o.tok, f);
    if (st.status === 201) {
      await byHand(o, "Wes Wait", "wait@mail.example.org"); const before = await at(o, "wait@mail.example.org"), sent = await D("campaign", "wait@mail.example.org");
      const acc = await api("POST", "/imports/imp_h1e_staged/accept", o.tok, {});
      is("\"Preview first\": nobody is marked while it waits, and they are once it is accepted", [before, sent, acc.status, await at(o, "wait@mail.example.org")], ["Wes Wait: -", true, 200, "Wes Wait: contact"]);
    } else ok("§8 \"Preview first\" took a list of emails", false, [st.status, st.body]);
  });

  // ── somebody marked as a client: not named, not marked, nothing kept; somebody else who shares the email still is
  part(async () => {
    const o = await org("client"); await q("UPDATE orgs SET client_privacy=true WHERE id=$1", [o.id]);
    const cass = await add(o, "Cass Client", "cass@example.org", { is_client: true }), both = await add(o, "Cody Client", "both@example.org", { is_client: true }), don = await add(o, "Dora Donor", "both@example.org");
    const r = await bring(o, DNC("cass@example.org", "both@example.org", "else@example.org")), said = JSON.stringify([r.u, r.c]);
    is("a client is left alone, never named, and nothing is kept about them", [r.status, await byId(cass), await byId(both), await byId(don), await kept(o), /Cass Client|Cody Client/.test(said), asks(r.u)],
      [201, "-", "-", "contact", ["else@example.org"], false, ["2 emails are marked do not contact in this file. Mark them Do not contact in Steward?"]]);
    const only = await bring(o, DNC("cass@example.org"));
    is("a file about nobody but a client writes nothing", [only.status >= 400, await byId(cass), await kept(o)], [true, "-", ["else@example.org"]]);
  });

  // ── what the separate review found (Jan 2): each of these is red on ddb06482
  part(async () => {
    const o = await org("review"), E = k => `${k}@review.example.org`, lane = await add(o, "Ada Lane", E("ada"));
    const nc = await bring(o, [["Email", "City", "State", "Last Contact"], [E("ada"), "Durham", "NC", "No contact"], [E("new"), "Cary", "NC", "3/1/2026"]]);
    is("North Carolina, and nobody having been in touch yet, mark nobody", [nc.status, await byId(lane), await kept(o), asks(nc.u)], [400, "-", [], []]);
    const code = await bring(o, list("Do Not Contact", "NC", E("code")));
    is("NC in a do-not-contact column still means it", [code.status, await kept(o)], [201, [E("code")]]);
    const state = await bring(o, [["NC"], [E("ada")], [E("new")]], {}, "NC.csv");
    is("a list called NC isn't asked about", (state.u.questions || []).filter(x => x.kind === "emailList").length, 0);

    const plain = [["Email Address Status", "Unsubscribed", "email"], ["Contact History", "Do not contact", "contact"], ["Last Status", "DNC", "contact"]];
    for (const [i, [head, cell, mark]] of plain.entries()) { const id = await add(o, `Sky Orr ${i}`, E(`sky${i}`)); await bring(o, list(head, cell, E(`sky${i}`))); is(`${head}: ${cell} is plain in any column`, await byId(id), mark); }

    // two lists in one workbook: each is asked about, with its own answer
    const two = await org("two"), bo = await add(two, "Bo Hill", E("bo")), cy = await add(two, "Cy Poe", E("cy"));
    const book = (answers = {}, more = []) => ({ fileName: "lists.xlsx", answers, sheets: [["Do Not Contact", [[E("bo")]]], ["Newsletter opt outs", [["Email"], [E("cy")]]], ...more].map(([name, grid]) => ({ name, grid })) });
    const send = async (answers, more) => { const r = await api("POST", "/sheet-import/commit", two.tok, { ...book(answers, more), importId: `imp_h1e_two_${++n}` }); return [r.status, await byId(bo), await byId(cy)]; };
    const qs = (await read(two, book())).questions.filter(x => x.kind === "emailList");
    is("each list in a workbook has its own question", qs.map(x => x.text), ["This list is only emails, and it's called \"Do Not Contact\". Mark everybody on it Do not contact?", "This list is only emails, and it's called \"Newsletter opt outs\". Mark everybody on it Do not email?"]);
    const [dnc, opt] = qs.length > 1 ? qs.map(x => x.id) : ["emailList", "other"];
    is("one answer alone leaves the import waiting, and writes nothing", await send({ [opt]: "no" }), [409, "-", "-"]);
    const people1 = [["People", [["Name", "Email", "Do Not Contact"], ["Dee Fay", E("dee"), "Yes"]]]];
    is("the list she said yes to is marked, and the other isn't", await send({ [dnc]: "yes", [opt]: "no" }, people1), [201, "contact", "-"]);
    is("people another sheet marks are still asked about", asks(await read(two, book({ [dnc]: "yes", [opt]: "no" }, people1))), ["1 person is marked do not contact in this file. Mark them Do not contact in Steward?"]);
    is("her No to those people leaves the list she said yes to alone", (await read(two, book({ [dnc]: "yes", [opt]: "no", "personFlag:doNotContact": "no" }, people1))).addressMarks.map(a => a.email), [E("bo")]);

    // a title that names two marks sets both
    const both = await bring(o, [["Do Not Mail or Email"], [E("ada")]], { emailList: "yes" });
    is("a list called Do Not Mail or Email sets both", [both.u.questions.find(x => x.id === "emailList").text, await byId(lane)], ["This list is only emails, and it's called \"Do Not Mail or Email\". Mark everybody on it Do not mail and Do not email?", "mail+email"]);

    // the row's own ID says whose it is, wherever it stands in the file
    for (const [t, flip] of [["a", false], ["b", true]]) {
      const rows = [[`7${t}`, "", E(`id${t}`), "DNC"], [`7${t}`, `Ivy Reed ${t}`, E(`ivy${t}`), ""]], r = await bring(o, [["ID", "Name", "Email", "Do Not Contact"], ...(flip ? rows.reverse() : rows), [`8${t}`, `Ned Fox ${t}`, E(`ned${t}`), ""]]);
      is(`a row with an ID and no name is that person's, ${flip ? "below" : "above"} the row that names them`, [r.status, await at(o, E(`ivy${t}`)), await at(o, E(`ned${t}`)), why(r.u)],
        [201, `Ivy Reed ${t}: contact`, `Ned Fox ${t}: -`, [`only an email, with the same ID as Ivy Reed ${t} in this file. Ivy Reed ${t} is marked do not contact`]]);
    }
    await bring(o, [["ID", "Name", "Email", "Do Not Contact"], ["2", "Bo Ash", E("ash"), ""], ["71", "", E("ash"), "DNC"], ["71", "Ivy Lund", E("lund"), ""]]);
    is("nor is it somebody else's above it who has the email", [await at(o, E("lund")), await at(o, E("ash"))], ["Ivy Lund: contact", "Bo Ash: -"]);
    await agree(o.id, o.tok, "§8 after the review's files");
  });

  // ── somebody added while the list is being saved: after the file looked for them, before what it remembers is in
  part(async () => {
    const o = await org("race"), E = k => `${k}@race.example.org`, { Client } = require("pg");
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } }); await c.connect();
    let r;
    try {
      // the import waits here to write what it remembers: this one and no other, behind a row with its own key. A lock on the whole table
      // also stopped the import of the part beside this one, and the wait below took that one for this, before this one had looked.
      const as = `imp_h1e_${o.what}_held`, [{ pid }] = (await c.query("SELECT pg_backend_pid() AS pid")).rows;
      const held = async () => (await q("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))", [pid])).length > 0;
      await c.query("BEGIN"); await c.query("INSERT INTO kept_address_marks (id, org_id, email, import_id, created_by) VALUES ($1, $2, $3, $4, 'u_test')", [`kam_${as}`, o.id, E("new"), as]);
      const going = bring(o, DNC(E("new"), E("off"), E("client"), E("second"), E("later"), E("laterclient"), E("later2")), undefined, undefined, as);
      let there = false; for (let i = 0; i < 600 && !(there = await held()); i++) await new Promise(f => setTimeout(f, 50));
      ok("§8 the import is stopped between looking for them and writing what it remembers", there);
      await byHand(o, "Nell New", E("new")); await add(o, "Cass Client", E("client"), { is_client: true }); await add(o, "Nell Second", E("first"), { email2: E("second") });
      const off = await add(o, "Nell Off", E("off"), { do_not_contact: true }); await q("UPDATE donors SET do_not_contact=false WHERE id=$1", [off]);
      await c.query("ROLLBACK"); r = await going;
    } finally { await c.end(); }
    is("somebody added while the list was being saved is marked, by either of their emails; a client isn't, nor somebody whose mark was taken off meanwhile",
      [r.status, await at(o, E("new")), await at(o, E("first")), await at(o, E("client")), await at(o, E("off"))], [201, "Nell New: contact", "Nell Second: contact", "Cass Client: -", "Nell Off: -"]);
    const line = await q("SELECT i.note FROM interactions i JOIN donors d ON d.id=i.donor_id WHERE d.org_id=$1 AND i.created_by='system:kept-marks' ORDER BY d.name", [o.id]);
    ok("§8 each has the timeline line, once", line.length === 2 && line.every(x => LATER.test(x.note)), line);
    await add(o, "Cody Client", E("laterclient"), { is_client: true }); await add(o, "Nell Two", E("home"), { email2: E("later2") });
    is("somebody added afterwards as a client isn't marked, and somebody whose second email is on the list is", [await at(o, E("laterclient")), await at(o, E("home"))], ["Cody Client: -", "Nell Two: contact"]);
    await undo(o.tok, r.id);
    is("Undo takes it off all of them", [await at(o, E("new")), await at(o, E("first")), await at(o, E("home")), await kept(o)], ["Nell New: -", "Nell Second: -", "Nell Two: -", []]);
    await agree(o.id, o.tok, "§8 after somebody was added during an import");
  });

  // FIX-269's first item: a row with no name, one person's ID and another's email. The ID says whose gift it is, in any order of the rows.
  part(async () => {
    const o = await org("ids"), H = ["Donor ID", "Name", "Email", "Do Not Contact", "Amount", "Date"], money = async k => (await q("SELECT d.name, g.amount::float AS a FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND d.name LIKE $2 ORDER BY 1,2", [o.id, `% ${k}`])).map(r => `${r.name} ${r.a}`).join(" | ");
    for (const k of ["A", "B", "C"]) {
      const bo = [`2${k}`, `Bo Hill ${k}`, `bo${k}@ids.example.org`, "", "10", "2026-01-03"], stray = [`7${k}`, "", `bo${k}@ids.example.org`, "DNC", "25", "2026-01-01"], ivy = [`7${k}`, `Ivy Reed ${k}`, `ivy${k}@ids.example.org`, "", "5", "2026-01-02"];
      await bring(o, [H, ...{ A: [bo, stray, ivy], B: [stray, bo, ivy], C: [bo, ivy, stray] }[k]], { emailGifts: "email" }, `${k}.csv`);
      is(`a nameless row with Ivy's ID and Bo's email, order ${k}: both people are added, the gift and the mark are Ivy's`, [await money(k), await at(o, `bo${k.toLowerCase()}@ids.example.org`), await at(o, `ivy${k.toLowerCase()}@ids.example.org`)],
        [`Bo Hill ${k} 10 | Ivy Reed ${k} 5 | Ivy Reed ${k} 25`, `Bo Hill ${k}: -`, `Ivy Reed ${k}: contact`]);
    }
    // The same when only Steward knows the ID.
    await add(o, "Uma Vale", "uma@ids.example.org", { external_donor_id: "U-9" }); await add(o, "Wes Vale", "wes@ids.example.org");
    await bring(o, [H, ["U-9", "", "wes@ids.example.org", "", "30", "2026-01-04"], ["9", "Nan Vale", "nan@ids.example.org", "", "1", "2026-01-04"]], { emailGifts: "email" }, "u.csv");
    is("an ID only Steward has says whose the gift is too", await money("Vale"), "Nan Vale 1 | Uma Vale 30");
    // Two people in Steward have one ID: the email says which of them, and when neither has it the ID says nothing.
    await add(o, "Kit Dale", "kit@ids.example.org", { external_donor_id: "K-1" }); await add(o, "Lou Dale", "lou@ids.example.org", { external_donor_id: "K-1" }); await add(o, "Moe Dale", "moe@ids.example.org");
    await bring(o, [H, ["K-1", "", "kit@ids.example.org", "", "11", "2026-01-05"], ["K-1", "", "lou@ids.example.org", "", "12", "2026-01-05"], ["K-1", "", "moe@ids.example.org", "", "13", "2026-01-05"]], { emailGifts: "email" }, "k.csv");
    is("an ID two people share: each gift goes to the one with the row's email", await money("Dale"), "Kit Dale 11 | Lou Dale 12 | Moe Dale 13");
  });

  for (let i = 0; i < parts.length; i += 2) await Promise.all(parts.slice(i, i + 2).map(p => p()));
};
