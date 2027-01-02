// tests/lib/fix279Checks.js · FIX-279. AN EMAIL DRAFT STATES THE GIFT IT THANKS FOR, AND WHAT SHE READS IS WHAT GOES OUT.
//
// Run by truth3-money-truth. $150 last year and $211 this month: the gift is $211, the lifetime $361. One rule used to turn
// every dollar figure beside a word like "in all" into the lifetime, on every read and on every saved edit, so a letter
// thanking for $211 went out saying $361. The words are read from the mail sink, never from an answer.
//   theWords()     the rule alone: which figure in a sentence claims a total, and what a lost amount is shown as
//   drafts(…)      the real routes: make, list, edit, send, and the drafts an older version already stored
// HOW IT GOES RED: keyTotal replacing every figure in the sentence, or read for a template's draft; blankLost returning its words.
"use strict";
const http = require("http");
const { ok, api, q, BASE, SINK_PORT, waitFor } = require("../helpers");
const R = require("../../shared/numbers/draftRender");

const T = "{{total_giving}}", K = id => R.giftKey(id);
const F = { lifetime: 361, thisYear: 211, giftCount: 2, lastGift: { amount: 211 } };
const BLANK = w => `Steward can't be sure of an amount in this email. Choose Edit, type it where it says [${w}], then save. Nothing was sent.`;

// $25, $40, $150 or $211 said of something that isn't the person's running total.
const NOT_THE_TOTAL = ["Last year you gave $150 in total.", "In 2025 you gave $150 in all, and we are grateful.", "In 2025, you gave $150 in all.", "You gave $211 in total in 2026.",
  "Your $211 in December brought your lifetime giving to a new high.", "Your $211 this December will feed a family, and it is your largest so far.", "You have given $25 a month since 2023, and in total it has fed forty families.",
  "Your $25 a month has added up to so much in total.", "Every $25 in total feeds a family.", "Your ticket was $40 in total.", "You have given $150, your largest so far.", "Last May you gave $150 in all.",
  "Together we have given $900 in total.", "You have given $150 to the Winter Fund so far.", "You have given $150 since March in total.", "You gave $40 in total at the gala.", "Your company has given $900 in total."];
// The money review's second round: somebody else's, a fund's, for one thing, on one day, more or less than. All made up.
const NOT_HERS = ["Your first gift was $150, and you have given twice in all.", "You started with $150, and your lifetime giving inspires us.", "With $150 you began a lifetime of giving.", "You have given $150 to the Winter Coat Drive so far.", "You have given $150 toward the roof in total.", "You have given $150 in memory of Rose in total.", "Your spouse has given $150 in total.", "Your company has given $150 so far.", "You gave $150 in total for the gala.", "Your spring gifts total $150.", "Your gifts in the spring come to $150 in total.", "Your pledge payments so far come to $150.", "You have given $150 of your $500 pledge so far.", "So far you have given $150 of the $500 you pledged.", "Your $150 has now reached twelve families.", "Your support has now reached $150 a month.", "Your giving has now reached families in $150 homes.", "Your balance has now reached $150.", "The fund has now reached $150.", "Your class has now reached $150.", "The food drive total now stands at $150.", "Our fund now stands at $150.", "Thanks to your giving, the scholarship has now reached $150.", "Thanks to your generosity, the fund has now reached $150.", "Because of your gifts, our van fund now stands at $150.", "Your giving circle has now reached $150.", "Your team's giving has now reached $150.", "Your peer-to-peer page's donations have now reached $150.", "Thanks to your support, the drive has reached $150.", "You have given $150 online so far.", "You gave $150 in total between your two checks.", "You have given us $150 so far this winter.", "Over ten years, you have given an average of $150 in all.", "On average you have given $150.", "You have given at least $150 in total.", "You have now given more than $150.", "You have given nearly $150 in total.", "Your lifetime total is now $150 away from a thousand.", "Your total giving is just $150 short of $1,000.", "Your total giving grew by $150.", "Your lifetime giving is up $150.", "Your total giving is up $150 since spring.", "Your total giving to the Winter Coat Drive is $150.", "Your total giving to the Annual Fund is $150.", "Your employer's match brings that to $150 in total.", "With the match, that makes $150 in all.", "That is $150 in total for the coats.", "That's $150 in total from your table.", "Your two December gifts make it $150 in all.", "You and your neighbors have given $150 so far.", "You gave $150 in total, twice.", "You gave twice in December, $150 in all.", "You gave $150 in all on Giving Tuesday.", "Your December gifts bring you to $150 in all for the month.", "You have given $150 through your donor-advised fund in total.", "Your monthly gifts total $150 so far.", "You've given $150 yearly.", "Mark has given $150 in total.", "He has given $150 so far.", "Your late husband has given $150 in total.", "The Lees have given $150 in all."];
// An organization's name can hold a full stop, a number, or a word a rule could trip on.
const NAMES = ["Riverside Pantry", "Harbor Community Fund", "St. Mary's School", "The Scholarship Fund of Alexandria", "Our Lady Church", "Mt. Hope Family Center", "4 Paws Rescue", "iCare", "March of Hope", "Class of 2020 Foundation",
  "Together We Rise", "Teatro del Barrio", "Friends of the Library, Inc.", "Raise Up Kids", "First Team", "Dinner Table Project", "Goal Line Kids", "us"];

function theWords() {
  const own = s => R.render(s, F);
  for (const s of ["Your gift of $211 will go so far.", "$211 will go so far this winter.", "Your $211 went to the Lifetime Learning Fund.", "We have raised $1.2 million in total.",
    "In total we are at $1.2 million.", "Together that is $40k in all.", "We are at $40,000 of our $50,000 goal in total.", "We raised $9,000 in all.",
    "Your gift of $211 brings your total giving to $361.", "Your $211 gift brings your total giving to $400.", "Your gift of $211 brings the total up.", "Your $211 in May brings your total giving to $361.",
    // Review round 1: one figure, and a total's word, but the word isn't about that figure, or it is about another time.
    ...NOT_THE_TOTAL])
    ok(`FIX-279 left alone: ${s}`, own(s) === s, own(s));
  for (const [s, want] of [["You've now given $90 with us.", "You've now given $361 with us."], ["Milestone: $90 lifetime", "Milestone: $361 lifetime"],
    ["You have given $90 so far this year.", "You have given $211 so far this year."], ["Just crossed $250 in total lifetime giving ($90 total).", "Just crossed $250 in total lifetime giving ($361 total)."],
    ["Your giving has now reached $90.50.", "Your giving has now reached $361."], ["We are so grateful that you have given $90 in total.", "We are so grateful that you have given $361 in total."], ["Lifetime: $90.", "Lifetime: $361."], ["You have given $90 over the years, so far.", "You have given $361 over the years, so far."]])
    ok(`FIX-279 one figure that claims the total is the true total: ${s}`, own(s) === want, own(s));
  const lost = (s, yearEnd = false) => (R.blankLost || (x => x))(s, { yearEnd });
  for (const [s, want] of [[`Your gift of ${T} means you have now given ${T} to us.`, `Your gift of [gift amount] means you have now given ${T} to us.`],
    [`Your ${T} in May brings you to ${T} in all.`, `Your [gift amount] in May brings you to ${T} in all.`],
    [`You have now given ${T}, with your latest gift of ${T}.`, `You have now given ${T}, with your latest gift of [gift amount].`],
    [`Your gift of ${T} will go so far.`, "Your gift of [gift amount] will go so far."],
    [`You've now given ${T}. That is ${T} in all.`, `You've now given ${T}. That is [gift amount] in all.`],
    [`You gave {{giving_this_year}} this year, ${T} in all.`, `You gave {{giving_this_year}} this year, ${T} in all.`],
    // Review round 1: a lone key in a sentence that isn't about her total, and a repeated one that vouched for a wrong total.
    ...NOT_THE_TOTAL.filter(s => !s.includes("[")).map(s => [s.replace(/\$\d+/, () => T), s.replace(/\$\d+/, () => "[gift amount]")]),
    [`We have raised ${T} so far.`, "We have raised [gift amount] so far."], [`Your ${T} on May 2 will go so far.`, "Your [gift amount] on May 2 will go so far."],
    [`We raised ${T} million in total.`, "We raised [gift amount] million in total."], [`Your ${T} went to the Lifetime Learning Fund.`, "Your [gift amount] went to the Lifetime Learning Fund."],
    ["You gave {{giving_this_year}} this year, {{giving_this_year}} in all.", "You gave {{giving_this_year}} this year, [gift amount] in all."],
    [`You have given ${T} in all, ${T} of it last year.`, `You have given ${T} in all, [gift amount] of it last year.`],
    [`Just crossed ${T} in total lifetime giving (${T} total).`, `Just crossed [gift amount] in total lifetime giving (${T} total).`],
    // A figure she put in herself, said of what it is, is still filled.
    ...[`You have given ${T} over the years.`, `Lifetime: ${T}. This year: {{giving_this_year}}. Last gift: {{last_gift_amount}}.`, `Your giving to us has now reached ${T}, and we wanted to thank you.`,
      `Milestone: ${T} lifetime`, "You have given {{giving_this_year}} so far this year.", `Thank you for ${T}.`].map(s => [s, s])])
    ok(`FIX-279 an amount an older version lost is a blank, never a guess: ${s}`, lost(s) === want, lost(s));
  const moved = NOT_HERS.filter(s => own(s) !== s);
  ok(`FIX-279 ${NOT_HERS.length} sentences whose figure isn't the person's total are left alone`, !moved.length, moved);
  const vouched = NOT_HERS.filter(s => R.TOTAL_WORDS.test(s)).map(s => lost(s.replace("$150", () => T))).filter(s => !s.includes("[gift amount]"));
  ok("FIX-279 and with the amount lost, each is a blank", !vouched.length, vouched);
  // Steward's own sentences are right whatever the name inside is, today's or an older one; in other words, by today's name.
  const letters = n => [`Your giving to ${n} has now reached ${T}, and we wanted to thank you for every gift that got it there.`, `You have given ${T} to ${n} over the years, and it mattered.`];
  const badNames = NAMES.filter(n => letters(n).some(s => R.blankLost(s) !== s || own(s.replace(T, "$90")) !== s.replace(T, "$361"))
    || R.blankLost(`Your gift of ${T} means you have now given ${T} to ${n}, and every year of it has counted.`) !== `Your gift of [gift amount] means you have now given ${T} to ${n}, and every year of it has counted.`);
  ok("FIX-279 the true total in Steward's own sentences is never blanked for the organization's name", !badNames.length, badNames);
  const said = n => `We are so grateful that you've now given ${T} to ${n}.`, inWords = NAMES.filter(n => R.blankLost(said(n), { orgName: n.toUpperCase() }) !== said(n) || R.render(said(n).replace(T, "$90"), F, n) !== said(n).replace(T, "$361"));
  ok("FIX-279 nor in other words, when the name is this organization's", !inWords.length, inWords);
  { const t0 = performance.now(); for (const w of ["your giving ", "Your giving to ", "Total Gifts ", `${T} so far `]) { const long = w.repeat(700) + "$150 so far"; own(long); lost(long); }
    ok("FIX-279 a very long draft is read at once", performance.now() - t0 < 1000, performance.now() - t0); }
  ok("FIX-279 a year-end draft's lost amount is the year's", lost(`Attached: ${T} in all.`, true) === "Attached: [year total] in all.", lost(`Attached: ${T} in all.`, true));
}

// `part` 2 runs last in truth3: its gifts would move that file's own "usual large gift".
async function drafts({ tok, ORG, RUN, today, part = 1 }) {
  const sent = [];
  const sink = http.createServer((req, res) => { let b = ""; req.on("data", c => { b += c; }); req.on("end", () => { try { sent.push(JSON.parse(b)); } catch { /* not mail */ } res.setHeader("content-type", "application/json"); res.end('{"id":"re_x"}'); }); });
  await new Promise(r => sink.listen(SINK_PORT, r));
  try {
    const lastYear = `${Number(today.slice(0, 4)) - 1}-05-02`;
    let n = 0;
    // A year-end email is about the statement's year (this one from November, else the one that closed), so its people gave then.
    const Y = require("../../shared/numbers/statementYear").defaultYear(today), inY = Y === Number(today.slice(0, 4)) ? today : `${Y}-06-02`;
    const person = async (first = 150, latest = 211, day = today, before = lastYear) => {
      const email = `f279-${RUN}-${part}-${++n}@example.org`;
      const r = await api("POST", "/donors", tok, { name: `Fable Person${part}${n}`, email });
      for (const [amount, date] of [[first, before], [latest, day]]) if (amount) await api("POST", `/donors/${r.body.id}/gifts`, tok, { amount, date });
      return { id: r.body.id, email };
    };
    const listed = async id => ((await api("GET", "/milestone-drafts", tok)).body || []).find(d => d.id === id) || {};
    const plain = s => String(s || "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
    const send = async (id, to) => {
      const to1 = () => sent.filter(m => [].concat(m.to).includes(to)), had = to1().length;
      const r = await api("POST", `/milestone-drafts/${id}/send`, tok, {});
      if (r.status !== 200) return { refused: r.body && r.body.error, code: r.body && r.body.code };
      await waitFor(async () => to1().length > had, { label: "the email reaches the sink" });
      return { words: plain(to1().pop().html) };
    };
    const store = async (who, body, extra = {}) => {
      const id = `md_279_${RUN}_${part}_${++n}`;
      await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,template_id,reviewed_at) VALUES ($1,$2,$3,$4,'Thank you',$5,'pending_review',$6,$7,CASE WHEN $8::boolean THEN NULL ELSE NOW() END)`,
        [id, ORG, who.id, extra.key || `threshold_${n}`, body, extra.source || null, extra.templateId || null, !!extra.unread]);
      return id;
    };
    const tpls = (await api("GET", "/templates", tok)).body.templates;
    const make = async (kind, who) => {
      const t = tpls.find(x => x.kind === kind);
      await api("PUT", `/templates/${kind}`, tok, { subject: t.subject, body: t.body });
      const p = await api("POST", `/templates/${kind}/preview`, tok, { donorId: who.id });
      const r = await api("POST", `/templates/${kind}/draft`, tok, { donorId: who.id });
      return { preview: p.body.body, id: r.body.draftId };
    };

    if (part === 2) return await part2({ tok, ORG, RUN, today, Y, inY, person, listed, plain, send, store, make });
    // ── From a template: the two the fault reached ──
    const says = { thanks_renewal: ["Your gift of $211 means you have now given $361", "gift of $211", "gift of $200"], year_end: ["$211 in all", "$211 in all", "$200 in all"] };
    for (const [kind, [right, amount, other]] of Object.entries(says)) {
      const giver = () => (kind === "year_end" ? person(150, 211, inY, `${Y - 1}-05-02`) : person());
      const a = await giver(), d = await make(kind, a), seen = await listed(d.id);
      ok(`FIX-279 ${kind}: Drafts to review reads as the preview did`, String(seen.body).includes(right) && String(d.preview).includes(right), { preview: d.preview, screen: seen.body });
      const g = await send(d.id, a.email);
      ok(`FIX-279 ${kind}: nobody edits it, and what goes out is what the screen said`, !!g.words && g.words.includes(plain(seen.body)), { g, screen: seen.body });
      for (const [how, edit, want] of [["only the greeting", s => s.replace("Dear", "Hello"), right], ["the same figure again", s => s.replace(/(gift of )?\$[\d,]+( in all)?/, () => amount), right],
        ["another figure", s => s.replace(amount, () => other), right.replace(amount, () => other)]]) {
        const b = await giver(), e = await make(kind, b), words = edit(String((await listed(e.id)).body));
        const put = await api("PUT", `/milestone-drafts/${e.id}`, tok, { subject: "Thank you", body: words });
        const again = await listed(e.id), out = await send(e.id, b.email);
        ok(`FIX-279 ${kind}: she types ${how}, and the answer, the screen and the email are her words`,
          [put.body && put.body.body, again.body].every(x => x === words) && !!out.words && out.words.includes(plain(words)) && out.words.includes(want), { words, put: put.body && put.body.body, again: again.body, out });
      }
    }

    // ── Steward's own words, a gift beside a total ──
    for (const amount of [211, 150]) {
      const c = await person(), words = `Dear Fable, your gift of $${amount} brought your total giving to $361.`, id = await store(c, words), seen = await listed(id), out = await send(id, c.email);
      ok(`FIX-279 Steward's own draft: a $${amount} gift beside the $361 total is shown and sent as written`, seen.body === words && !!out.words && out.words.includes(words), { seen: seen.body, out });
    }
    { const c = await person(), id = await store(c, "Dear Fable, your gift of $150 brought your total giving to $300."), out = await send(id, c.email);
      ok("FIX-279 a gift beside a total that has gone stale is refused, naming the total only", out.code === "stale_figure" && /\$300/.test(out.refused) && !/\$150/.test(out.refused), out); }
    { const c = await person(), words = "Dear Fable, $211 in all.", id = await store(c, words, { templateId: "tpl_x" }), seen = await listed(id);
      ok("FIX-279 a waiting draft started from a template keeps the template's figures", seen.body === words, seen.body); }
    for (const source of ["sequence", "journey"]) {
      const c = await person(), words = "Dear Fable, you gave $211 in all this December.", id = await store(c, words, { source }), seen = await listed(id), out = await send(id, c.email);
      ok(`FIX-279 a ${source} email's figures are shown and sent as saved`, seen.body === words && !!out.words && out.words.includes(words), { seen: seen.body, out });
    }

    {
    // ── Review round 1: her words in Steward's own draft, and a figure that isn't the total ──
    // Sent as she typed it, or refused by the check at Send. Never sent saying something else.
    // One person for all of them, so this file's later "usual large gift" isn't moved.
    const c = await person();
    const asTyped = async (what, id, who, words, mustGo) => {
      const seen = await listed(id), out = await send(id, who.email);
      ok(`FIX-279 ${what}, on the screen and in the email: ${words}`, seen.body === words && (out.words ? out.words.includes(words) : !mustGo && out.code === "stale_figure"), { seen: seen.body, out });
    };
    for (const source of [null, "workflow:gift_thanks"]) for (const [words, mustGo] of [["Dear Fable, your $211 this December will feed a family, and it is your largest so far.", true], ["Dear Fable, last year you gave $150 in total.", true],
      ["Dear Fable, this year you gave $211 in all.", true], ["Dear Fable, every $25 in total feeds a family.", false], ["Dear Fable, your $25 a month has added up to so much in total.", false], ["Dear Fable, you have now given $150 in total.", false]]) {
      const id = await store(c, "Dear Fable, your giving has now reached $361.", { source, unread: true });
      await api("PUT", `/milestone-drafts/${id}`, tok, { subject: "Thank you", body: words });
      await asTyped(`what she types in Steward's own ${source || "milestone"} draft stays`, id, c, words, mustGo);
    }
    for (const [words, mustGo] of [["Dear Fable, last year you gave $150 in total.", true], ["Dear Fable, your $211 in December brought your lifetime giving to a new high.", true], ["Dear Fable, your ticket was $40 in total.", false]]) {
      await asTyped("nobody edits Steward's own draft, and a figure that isn't the total stays", await store(c, words, { unread: true }), c, words, mustGo);
    }
    { const id = await store(c, "Dear Fable, your giving has now reached $90.", { unread: true }), seen = await listed(id), out = await send(id, c.email);
      ok("FIX-279 Steward's own total, unread, is still the true one", /reached \$361\./.test(seen.body) && !!out.words && out.words.includes("reached $361."), { seen: seen.body, out }); }
    for (const [source, words] of [["template", `Dear Fable, your ${T} on May 2 will go so far.`], ["sequence", `Dear Fable, we have raised ${T} so far.`], ["journey", `Dear Fable, last year you gave ${T} in total.`],
      ["template", "Dear Fable, you gave {{giving_this_year}} this year, {{giving_this_year}} in all."], ["template", `Dear Fable, you have given ${T} in all, ${T} of it last year.`], [null, `Dear Fable, your ${T} went to the Lifetime Learning Fund.`]]) {
      const id = await store(c, words, { source }), seen = await listed(id), out = await send(id, c.email);
      ok(`FIX-279 already waiting, and held until she types the amount: ${words}`, String(seen.body).includes("[gift amount]") && out.refused === BLANK("gift amount"), { seen: seen.body, out });
    }
    }

    // ── Review round 2: a name that ends a sentence, holds a fund's word and a full stop ──
    {
      const [{ name: was }] = await q("SELECT name FROM orgs WHERE id=$1", [ORG]), name = "St. Mary's Winter Fund", c = await person();
      await q("UPDATE orgs SET name=$2 WHERE id=$1", [ORG, name]);
      try {
        for (const words of [`Dear Fable, we are glad.\n\nYour giving to ${name} has now reached ${T}, and we wanted to thank you for every gift that got it there.`, `Dear Fable, you've now given ${T} to ${name}, and it shows.`]) {
          const id = await store(c, words), right = words.replace(T, "$361"), seen = await listed(id), plan = await api("POST", "/send-plans", tok, { kind: "milestone_reviewed", ids: [id] }), out = await send(id, c.email);
          ok(`FIX-279 for ${name}, the total is shown, planned and sent: ${words.slice(-60)}`, seen.body === right && !JSON.stringify(plan.body).includes("[gift amount]") && (plan.body.count === 1) && !!out.words && out.words.includes(plain(right).slice(-60)), { seen: seen.body, plan: plan.body, out });
        }
      } finally { await q("UPDATE orgs SET name=$2 WHERE id=$1", [ORG, was]); }
    }

    // ── Already waiting, with an amount an older version replaced ──
    for (const [what, words, blank, fix, extra] of [
      ["a renewal", `Dear Fable, your gift of ${T} means you have now given ${T} to us.`, "gift amount", ["[gift amount]", "$211"], { source: "template", key: `template:thanks_renewal:${RUN}` }],
      ["Steward's own", `Dear Fable, your gift of ${T} brings your total giving to ${T}.`, "gift amount", ["[gift amount]", "$211"], {}],
      ["a year-end", `Dear Fable, your statement is attached: ${T} in all.`, "year total", ["[year total]", "$211"], { source: "template", key: `template:year_end:${RUN}` }]]) {
      const c = await person(), id = await store(c, words, extra), seen = await listed(id), before = sent.length, no = await send(id, c.email);
      ok(`FIX-279 ${what} draft whose amount was lost shows a blank, and the total beside it stays true`, String(seen.body).includes(`[${blank}]`) && !/of \$361/.test(seen.body) && (blank === "year total" || seen.body.includes("$361")), seen.body);
      ok(`FIX-279 ${what} draft with a blank isn't sent, and she is told what to type`, no.refused === BLANK(blank) && sent.length === before, no);
      const plan = await api("POST", "/send-plans", tok, { kind: "milestone_reviewed", ids: [id] });
      ok(`FIX-279 "Send all reviewed" leaves ${what} draft with a blank out, and says why`, JSON.stringify(plan.body).includes(`[${blank}]`) && !((plan.body.items || (plan.body.plan || {}).items || []).length), plan);
      const typed = String(seen.body).replace(fix[0], () => fix[1]);
      await api("PUT", `/milestone-drafts/${id}`, tok, { subject: "Thank you", body: typed });
      const out = await send(id, c.email);
      ok(`FIX-279 ${what} draft goes once she types the amount, as she typed it`, !!out.words && out.words.includes(typed), { typed, out });
    }

    // ── The helper's drafts and a note's talking points ──
    const c = await person(), ad = async (tag, body, templateId = null) => {
      const id = `ad_279_${RUN}_${tag}`;
      await q(`INSERT INTO agent_drafts (id,org_id,donor_id,subject,body,status,template_id) VALUES ($1,$2,$3,'Thank you',$4,'pending',$5)`, [id, ORG, c.id, body, templateId]);
      return id;
    };
    const two = "Your gift of $211 brings your total giving to $361.", year = "Your statement: $211 in all.";
    const a1 = await ad("two", two), a2 = await ad("tpl", year, "tpl_x"), a3 = await ad("lost", `Your gift of ${T} brings your total giving to ${T}.`);
    const mine = Object.fromEntries((((await api("GET", "/agent/drafts", tok)).body || {}).drafts || []).map(d => [d.id, d.body]));
    ok("FIX-279 the helper's draft: a gift beside a total, a template's figure, and a lost amount", mine[a1] === two && mine[a2] === year && mine[a3] === "Your gift of [gift amount] brings your total giving to $361.", mine);
    const quote = 'From their file: "Her family gave $40 in total to the school fair"';
    await q(`INSERT INTO note_reminders (id,org_id,donor_id,milestone_key,talking_points,status) VALUES ($1,$2,$3,'threshold_10000',$4,'pending')`, [`nr_279_${RUN}`, ORG, c.id, JSON.stringify(["Now given $90 total.", quote, quote.replace("$40", () => T), `Just crossed ${T} in total lifetime giving (${T} total).`])]);
    const note = ((await api("GET", "/note-reminders", tok)).body || []).find(r => r.id === `nr_279_${RUN}`) || {};
    ok("FIX-279 a quote from her file is never changed, the point above it is the true total, and an amount already lost is a blank", JSON.stringify(note.talking_points) === JSON.stringify(["Now given $361 total.", quote, quote.replace("$40", "[gift amount]"), "Just crossed [gift amount] in total lifetime giving ($361 total)."]), note.talking_points);
  } finally { await new Promise(r => sink.close(r)); }
}

// ── Part two: whoever writes a figure says what it is ──
// The rule alone. HOW IT GOES RED: keepKeys putting a key back by its figure only; keysAtWrite taking a figure for its size.
function theKeys() {
  const G = { ...F, giftAmount: id => ({ g1: 211, g2: 150 }[id] ?? null) }, at = R.keysAtWrite || (x => x), keep = R.keepKeys || ((a, b, typed) => typed);
  for (const [s, want] of [["Your gift of $211 brings your total giving to $361.", `Your gift of $211 brings your total giving to ${T}.`], ["You have now given $361.", `You have now given ${T}.`],
    ["You have now given $360.", "You have now given $360."], ["Your $361 in May was your largest so far.", "Your $361 in May was your largest so far."], ["Just crossed $361 in total lifetime giving.", "Just crossed $361 in total lifetime giving."],
    ["So far this year you have given $211.", "So far this year you have given {{giving_this_year}}."], ["Last year you gave $361 in total.", "Last year you gave $361 in total."], ["We raised $361 in all.", "We raised $361 in all."],
    ...NOT_HERS.map(s => s.replace("$150", "$361")).map(s => [s, s])])
    ok(`FIX-279 as it is written, only the total that is the total becomes a key: ${s}`, at(s, F) === want, at(s, F));
  ok("FIX-279 a gift's key says what that gift is now, and one that is gone is a blank", R.fill(`${K("g1")} and ${K("g9")}`, G) === "$211 and [gift amount]", R.fill(`${K("g1")} and ${K("g9")}`, G));
  const letter = `Dear Fable,\n\nYour gift of ${K("g1")} means you have now given ${T} to St. Mary's, and every year of it has counted.\n\nWith thanks,\nWren`;
  const shown = R.fill(letter, G), edit = (from, to) => keep(letter, G, shown.replace(from, () => to));
  for (const [what, got, want] of [["nothing", keep(letter, G, shown), letter], ["the greeting", edit("Dear Fable", "Hello Fable"), letter.replace("Dear", "Hello")],
    ["Windows line ends", keep(letter, G, shown.replace(/\n/g, "\r\n")), letter.replace(/\n/g, "\r\n")],
    ["the gift", edit("$211", "$200"), letter.replace(K("g1"), "$200")], ["the total", edit("$361", "$400"), letter.replace(T, "$400")],
    ["the sentence", edit(/Your gift .*counted\./, "Last year you gave $361 in total, $211 of it in May."), shown.replace(/Your gift .*counted\./, "Last year you gave $361 in total, $211 of it in May.")],
    ["the two amounts, swapped", edit("$211 means you have now given $361", "$361 means you have now given $211"), shown.replace("$211 means you have now given $361", "$361 means you have now given $211")]])
    ok(`FIX-279 she changes ${what}, and what she typed is what is kept`, got === want, got);
  const same = `Your gift of ${K("g2")} brings you to ${T} in all.`, S = { ...G, lifetime: 150 };
  ok("FIX-279 a first gift, where both amounts are the same: each key goes back to its own place", keep(same, S, "Your gift of $150 brings you to $150 in all.") === same);
  ok("FIX-279 and turned around in her words, neither is guessed at", keep(same, S, "You are at $150 in all, with your gift of $150.") === "You are at $150 in all, with your gift of $150.");
  // Review of part two: the truth moved while the editor was open. `opened` is what she was shown.
  const N = { ...G, lifetime: 400, giftCount: 3, giftAmount: id => ({ g1: 200 }[id] ?? null) }, late = (typed, opened = shown) => keep(letter, N, typed, opened);
  ok("FIX-279 the amounts moved while she edited the greeting: both stay live", late(shown.replace("Dear", "Hello")) === letter.replace("Dear", "Hello"), late(shown.replace("Dear", "Hello")));
  ok("FIX-279 and the one she typed over is hers, even when it is today's", late(shown.replace("$361", "$400")) === letter.replace(T, "$400"), late(shown.replace("$361", "$400")));
  ok("FIX-279 with no word of what she was shown, an amount that moved stays as she sent it", keep(letter, N, shown) === shown, keep(letter, N, shown));
  ok("FIX-279 words she was shown that aren't this draft's put no key back by themselves", late(shown, "Something else.") === shown, late(shown, "Something else."));
  const counted = `Dear Fable, ${T} across {{gift_count}} gifts.`;
  ok("FIX-279 a number of gifts that moved stays live too", keep(counted, N, "Hello Fable, $361 across 2 gifts.".replace("Hello", "Dear"), R.fill(counted, G)) === counted);
  // The older server a Roll back puts back holds an email by this pattern. Its own words, kept here: brandKit.js before part two.
  const olderGate = /\{\{\s*[a-z_]+\s*\}\}/gi;
  for (const key of [K("g_d5afe740ca53b4ad98df"), K("G-Über 1:2"), R.yearKey ? R.yearKey("2026") : "none"]) ok(`FIX-279 a key an older server can't fill is held by it, never sent: ${key}`, (key.match(olderGate) || []).join() === key, key);
  ok("FIX-279 one of two sentences alike taken out: neither is guessed at", keep(`That is ${K("g1")}. That is ${K("g1")}.`, G, "That is $211.") === "That is $211.");
}

// The real routes.
async function part2({ tok, ORG, RUN, today, Y, inY, person, listed, plain, send, store, make }) {
  const amountOf = async (who, c) => (await q("SELECT id FROM gifts WHERE org_id=$1 AND donor_id=$2 AND amount=$3 AND refund_of IS NULL", [ORG, who.id, c]))[0].id;
  const give = (who, amount, date = today) => api("POST", `/donors/${who.id}/gifts`, tok, { amount, date });
  const both = (gift, total) => `Your gift of $${gift} means you have now given $${total}`;
  const has = (d, w) => String(d.body).includes(w), raw = async id => (await q("SELECT * FROM milestone_drafts WHERE id=$1", [id]))[0];
  const a = await person(), d = await make("thanks_renewal", a), g = await amountOf(a, 211);
  ok("FIX-279 a template's draft saves which gift it is and that it is the total, and no amount", (await raw(d.id)).body.includes(`gift of ${K(g)} means you have now given ${T}`), (await raw(d.id)).body);
  await give(a, 90);
  ok("FIX-279 another gift moves the total and not the gift", has(await listed(d.id), both(211, 451)), (await listed(d.id)).body);
  await api("PUT", `/gifts/${g}`, tok, { amount: 212 });
  ok("FIX-279 a corrected gift moves the gift", has(await listed(d.id), both(212, 452)), (await listed(d.id)).body);
  const hello = String((await listed(d.id)).body).replace("Dear", "Hello"), put = await api("PUT", `/milestone-drafts/${d.id}`, tok, { subject: "Thank you", body: hello });
  await give(a, 8);
  ok("FIX-279 she changes the greeting and saves, and the total still moves with the next gift", put.body.body === hello && has(await listed(d.id), both(212, 460)) && has(await listed(d.id), "Hello"), (await listed(d.id)).body);
  // The signer changes after the draft was made: the screen and the email say the same one.
  const [org] = await q("SELECT receipt_signature_name AS n, receipt_signature_title AS t FROM orgs WHERE id=$1", [ORG]);
  await q("UPDATE orgs SET receipt_signature_name='Wren Halloway', receipt_signature_title='Director' WHERE id=$1", [ORG]);
  const seen = await listed(d.id), plan = await api("POST", "/send-plans", tok, { kind: "milestone_reviewed", ids: [d.id] }), out = await send(d.id, a.email);
  await q("UPDATE orgs SET receipt_signature_name=$2, receipt_signature_title=$3 WHERE id=$1", [ORG, org.n, org.t]);
  ok("FIX-279 the list, the send plan and the email are one, down to the signature", has(seen, "Wren Halloway") && plan.body.count === 1 && !!out.words && out.words.startsWith(plain(seen.body)), { seen: seen.body, plan: plan.body, out });
  const went = (await api("GET", `/emails/journey/${d.id}/as-sent`, tok)).body || {};
  await give(a, 5);
  const later = (await api("GET", `/emails/journey/${d.id}/as-sent`, tok)).body || {};
  ok("FIX-279 Emails sent shows the words that went, then and after another gift", went.body === seen.body && later.body === seen.body, { went: went.body, seen: seen.body });

  // Review of part two: she opens Edit, then the gift is corrected and another comes in, and she saves only a new greeting.
  { const b = await person(), e = await make("thanks_renewal", b), opened = await listed(e.id), typed = String(opened.body).replace("Dear", "Hello");
    await api("PUT", `/gifts/${await amountOf(b, 211)}`, tok, { amount: 200 }); await give(b, 39);
    const p = await api("PUT", `/milestone-drafts/${e.id}`, tok, { subject: opened.subject, body: typed, opened: { subject: opened.subject, body: opened.body } });
    ok("FIX-279 an edit saved after the amounts moved answers with the true ones", String(p.body.body).startsWith("Hello") && has(p.body, both(200, 389)), p.body.body);
    await give(b, 1);
    const o = await send(e.id, b.email);
    ok("FIX-279 and the email says them, one more gift later", !!o.words && o.words.includes(both(200, 390)), o); }

  // Its year: the Statements page's own (shared/numbers/statementYear.js), whatever day this runs. On January 5 it said "Your 2027
  // giving statement: $25 in all", or made nothing for somebody who gave only in 2026.
  { const { yearSaid } = require("../../routes/templates"), on = ["2026-10-31", "2026-11-01", "2026-12-31", "2027-01-01", "2027-01-05"];
    const said = yearSaid && [on.map(d => yearSaid("year_end", d)), on.map(d => yearSaid("thanks_renewal", d))];
    ok("FIX-279 a year-end email is about the year that closed, from January 1; every other template says this year", JSON.stringify(said) === JSON.stringify([["2025", "2026", "2026", "2026", "2026"], ["2026", "2026", "2026", "2027", "2027"]]), said);
    const b = await person(30, 211, `${Y}-05-02`, `${Y - 1}-05-02`); await give(b, 44, inY); if (inY !== today) await give(b, 25);
    const e = await make("year_end", b), l = await listed(e.id), o = await send(e.id, b.email);
    ok("FIX-279 its subject, its year and its total are that year's, on the preview, the screen and in the email", l.subject === `Your ${Y} giving statement` && [l.body, e.preview, o.words].every(w => String(w).includes(` in ${Y}. `) && String(w).includes("$255 in all")), { l, preview: e.preview, o });
    const t = (await api("POST", "/email-templates", tok, { starterKey: "person_year_end" })).body.template || {}, p = (await api("POST", `/email-templates/${t.id}/preview`, tok, { device: "desktop", as: b.id })).body;
    ok("FIX-279 the editor fills the year in its subject, and says nothing is wrong with it", p.subject === `Your ${Y} giving statement` && String(p.html).includes("$255") && !(p.problems || ["none read"]).some(x => /is not a field/.test(x)), { subject: p.subject, problems: p.problems }); }

  // The year's total in a year-end email, and the largest gift after what was given back.
  { const b = await person(150, 211, inY, `${Y - 1}-05-02`), e = await make("year_end", b); await give(b, 39, inY);
    ok("FIX-279 a year-end email's total moves with another gift", has(await listed(e.id), "$250 in all"), (await listed(e.id)).body);
    await api("PUT", `/gifts/${await amountOf(b, 211)}`, tok, { amount: 200 });
    const l = await listed(e.id), o = await send(e.id, b.email);
    ok("FIX-279 and with a correction, on the screen and in the email", has(l, "$239 in all") && !!o.words && o.words.includes("$239 in all"), { l: l.body, o });
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refund_of,created_by,created_by_name) VALUES ($1,$2,$3,-190,$4,'gift',$5,'system:test','test')`, [`g_279m_${RUN}`, ORG, b.id, today, await amountOf(b, 200)]);
    const m = await make("thanks_major", b);
    ok("FIX-279 a major gift's thank-you is for the largest after refunds", /gift of \$150\b/.test((await listed(m.id)).body) && /gift of \$150\b/.test(m.preview), (await listed(m.id)).body); }

  // A first gift: the two amounts are the same until there is a second.
  { const b = await person(150, 0), e = await make("thanks_renewal", b), first = await listed(e.id);
    await api("PUT", `/milestone-drafts/${e.id}`, tok, { subject: "Thank you", body: String(first.body).replace("Dear", "Hello") });
    await give(b, 60);
    ok("FIX-279 a first gift, then a second: the gift stays and the total moves", has(first, both(150, 150)) && has(await listed(e.id), both(150, 210)), (await listed(e.id)).body);
    await api("PUT", `/milestone-drafts/${e.id}`, tok, { subject: "Thank you", body: "Dear Fable, last year you gave $210 in total, with your gift of $150." });
    await give(b, 7);
    const mine = await listed(e.id), o = await send(e.id, b.email);
    ok("FIX-279 a sentence she rewrote keeps the amounts she typed, whatever comes in after", mine.body === "Dear Fable, last year you gave $210 in total, with your gift of $150." && !!o.words && o.words.includes(mine.body), { mine: mine.body, o }); }

  // Part of the gift given back, then the gift itself gone, and somebody else's gift.
  { const b = await person(), e = await make("thanks_renewal", b), id = await amountOf(b, 211);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refund_of,created_by,created_by_name) VALUES ($1,$2,$3,-11,$4,'gift',$5,'system:test','test')`, [`g_279r_${RUN}`, ORG, b.id, today, id]);
    ok("FIX-279 after a partial refund the gift is what is left of it", has(await listed(e.id), "Your gift of $200 means"), (await listed(e.id)).body);
    const p = await api("POST", "/templates/thanks_renewal/preview", tok, { donorId: b.id });
    ok("FIX-279 and the template's preview says the same", String(p.body.body).includes("Your gift of $200 means"), p.body.body);
    await q("DELETE FROM gifts WHERE refund_of=$1", [id]); await q("DELETE FROM gifts WHERE id=$1", [id]);
    const gone = await listed(e.id), no = await send(e.id, b.email), pl = await api("POST", "/send-plans", tok, { kind: "milestone_reviewed", ids: [e.id] });
    ok("FIX-279 a gift that is gone is a blank on the screen, and neither Send nor Send all reviewed lets it go", has(gone, "Your gift of [gift amount] means") && no.refused === BLANK("gift amount") && !pl.body.count, { gone: gone.body, no, pl: pl.body });
    const other = await amountOf(b, 150), s = await store(a, `Dear Fable, your gift of ${K(other)} came.`, { source: "template" });
    ok("FIX-279 another person's gift is never read into this one's email", has(await listed(s), "your gift of [gift amount] came"), (await listed(s)).body); }

  // Started from a template, and put back: no key reaches the screen, and what was there comes back as it was.
  { const b = await person(), e = await make("thanks_renewal", b), before = await listed(e.id), tpl = (await api("POST", "/email-templates", tok, { starterKey: "first_gift_welcome" })).body.template;
    const f = await api("POST", `/milestone-drafts/${e.id}/from-template`, tok, { templateId: tpl.id }), r = await api("POST", `/milestone-drafts/${e.id}/restore`, tok, (f.body || {}).previous);
    ok("FIX-279 starting from a template and Undo both answer with the words filled in", f.status === 200 && !/\{\{/.test(f.body.draft.body) && (r.body.draft || {}).body === before.body, { f: f.body, r: r.body });
    await give(b, 3);
    ok("FIX-279 and after Undo the total still moves", has(await listed(e.id), both(211, 364)), (await listed(e.id)).body); }

  // Marked reviewed as she read it: a draft from before, whose old total Steward read again, stays as it was on her screen.
  { const b = await person(), id = await store(b, "Dear Fable, your giving has now reached $90.", { unread: true }), read = await listed(id);
    await api("POST", `/milestone-drafts/${id}/reviewed`, tok, {});
    const o = await send(id, b.email);
    ok("FIX-279 marked reviewed, a draft goes as she read it", /reached \$361\./.test(read.body) && !!o.words && o.words.includes("reached $361."), { read: read.body, o }); }

  // A marked draft is filled and never guessed at, here and by the script.
  { const id = await store(a, "Dear Fable, your giving has now reached $90.", { unread: true });
    await q("UPDATE milestone_drafts SET words_rule=1 WHERE id=$1", [id]).catch(() => {});
    ok("FIX-279 a draft marked as written by today's rule is never read again", has(await listed(id), "reached $90."), (await listed(id)).body);
    const { Pool } = require("pg"), pool = new Pool({ connectionString: process.env.DATABASE_URL }), c = await pool.connect();
    try { const L = await require("../../scripts/ops/truth3-rerender-drafts").scan(c, ORG); ok("FIX-279 nor by the script", !JSON.stringify(L).includes(id), L.length); } finally { c.release(); await pool.end(); }
    await q("UPDATE milestone_drafts SET status='dismissed' WHERE id=$1", [id]); }

  // The printed letter, and the send gate.
  { const res = await fetch(`${BASE}/templates/thanks_renewal/letter.pdf`, { method: "POST", headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" }, body: JSON.stringify({ donorId: (await person()).id }) });
    const pdf = Buffer.from(await res.arrayBuffer()).toString("latin1"), text = [...pdf.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(m => { try { return require("zlib").inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { return ""; } })
      .join("\n").replace(/\[([^\]]*)\] TJ/g, (_, r) => [...r.matchAll(/<([0-9a-f]*)>/g)].map(h => Buffer.from(h[1], "hex").toString("latin1")).join("") + " ").replace(/\s+/g, " ");
    ok("FIX-279 the printed letter says both amounts, and no curly bracket", text.includes("$211") && text.includes("$361") && !/\{\{|\}\}/.test(text), text.slice(0, 500));
    const { placeholdersIn } = await import("../../shared/brandKit.js");
    ok("FIX-279 a gift's key nobody filled is held by the send gate", placeholdersIn(`Your gift of ${K(g)} came.`).length === 1); }

  // What else shows a waiting draft: Home, the volunteers' list, what was dismissed, and a note's line on the record.
  { const b = await person(), v = await store(b, "Dear Fable, you have now given {{total_giving}}.\n\nWarmly,\nOwner", { source: "volunteer_message" });
    const hub = (((await api("GET", "/volunteer-hub/drafts", tok)).body || {}).drafts || []).find(x => x.id === v) || {}, o = await send(v, b.email);
    ok("FIX-279 a volunteer's email reads on their list as it goes out", /now given \$361/.test(hub.body) && !!o.words && o.words.startsWith(plain(hub.body)), { hub: hub.body, o });
    const e = await store(b, "Dear Fable, thank you.", {}); await q("UPDATE milestone_drafts SET subject='You have given {{total_giving}}' WHERE id=$1", [e]);
    const home = JSON.stringify((await api("GET", "/dashboard/today", tok)).body || {});
    await api("POST", "/drafts/dismiss", tok, { drafts: [{ kind: "milestone", id: e }] });
    const n = `nr_279b_${RUN}`; await q(`INSERT INTO note_reminders (id,org_id,donor_id,milestone_key,talking_points,status) VALUES ($1,$2,$3,'threshold_10000',$4,'pending')`, [n, ORG, b.id, JSON.stringify([`Just crossed $250 in total lifetime giving (${T} total).`])]);
    const notes = JSON.stringify((await api("GET", "/note-reminders", tok)).body); await api("POST", `/note-reminders/${n}/send`, tok, {});
    const line = (await q("SELECT metadata FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note='Personal note sent'", [ORG, b.id]))[0];
    const spots = { home, notes, line: JSON.stringify(line), sentNote: JSON.stringify((await api("GET", "/note-reminders?status=sent", tok)).body), gone: JSON.stringify((await api("GET", "/drafts/dismissed", tok)).body) };
    ok("FIX-279 nowhere shows a key", !Object.values(spots).some(s => /\{\{/.test(s)) && /\$361 total/.test(spots.line), Object.fromEntries(Object.entries(spots).map(([k, s]) => [k, (s.match(/.{60}\{\{.{40}/) || [s.slice(0, 120)])[0]]))); }
}

// What the real writers save, with a stand-in for the AI (fix125-no-ask boots the server in its own process and lends it one).
// `aiSays(words)` sets its next words; `atlas(name)` drafts and saves an email to that person. HOW IT GOES RED: helpers-5 or
// routes/agent.js saving the AI's words with no key, or with one for the gift.
async function writers({ tok, ORG, run, today, aiSays, atlas, C }) {
  const sys = "'system:test','test'", id = `d_f279_${run}`, name = "Gil Thorne";
  await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,first_gift_date,notes,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,'2020-03-01','Likes {{total_giving}} jokes',${sys})`, [id, ORG, name, `gil-${run}@fix279.invalid`]);
  const gift = (k, amount, date) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'gift',${sys})`, [`g_279w_${run}_${k}`, ORG, id, amount, date]);
  await gift("a", 150, `${Number(today.slice(0, 4)) - 1}-05-02`); await gift("b", 211, today);
  const on = `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][+today.slice(5, 7) - 1]} ${+today.slice(8, 10)}`;
  const words = `Dear Gil,\n\nThank you for your gift of $211 on ${on}. It brings your total giving to $361. It is already at work.\n\nWith gratitude,`, keyed = words.replace("$361", T);
  const made = {}, latest = async (table, k) => (await q(`SELECT * FROM ${table} WHERE org_id=$1 AND donor_id=$2${k ? " AND milestone_key=$3" : ""} ORDER BY created_at DESC LIMIT 1`, k ? [ORG, id, k] : [ORG, id]))[0] || {};
  const moment = async (trigger, key, meta) => {
    const s = `sq_279_${run}_${trigger}`;
    await q(`INSERT INTO sequences (id,org_id,name,trigger,status) VALUES ($1,$2,$1,$3,'active') ON CONFLICT DO NOTHING`, [s, ORG, trigger]);
    await q(`INSERT INTO sequence_steps (id,sequence_id,step_order,subject,body,delay_days) VALUES ($1,$2,1,'x','x',0) ON CONFLICT DO NOTHING`, [`${s}_1`, s]);
    await q("DELETE FROM sequence_enrollments WHERE sequence_id=$1 AND donor_id=$2", [s, id]);   // one place each
    await q(`INSERT INTO sequence_enrollments (id,org_id,sequence_id,donor_id,status,current_step,next_send_at,metadata) VALUES ($1,$2,$3,$4,'active',0,NOW() - INTERVAL '1 hour',$5)`, [`en_279_${run}_${key}`, ORG, s, id, JSON.stringify({ milestone_key: key, ...meta })]);
    await C.processSequences({ orgId: ORG });
    return latest(key === "threshold_10000" ? "note_reminders" : "milestone_drafts", key);
  };
  aiSays(words);
  made.milestone = await moment("milestone", "threshold_250", { threshold: 250 });
  made.checkin = await moment("at_risk", "at_risk", {});
  aiSays("Dear Gil,\n\nYou have now given $9,999.\n\nWarmly,");   // a total that isn't his: Steward's own sentence instead
  made.fixed = await moment("milestone", "threshold_300", { threshold: 300 });
  made.note = await moment("milestone", "threshold_10000", { threshold: 10000 });
  aiSays(words); await atlas(name); made.atlas = await latest("agent_drafts");
  for (const k of ["milestone", "checkin"]) ok(`FIX-279 ${k}: the AI's total is saved as the total, and the gift beside it as it was said`, String(made[k].body).trim() === keyed && made[k].words_rule === 1, made[k].body);
  // Atlas swaps an AI email that states figures for Steward's own sentence, which names one gift and no total.
  ok("FIX-279 an email Atlas drafts is saved with the gift as it was said, marked", /gift of \$211 on /.test(String(made.atlas.body)) && !/\{\{/.test(made.atlas.body) && made.atlas.words_rule === 1, made.atlas.body);
  ok("FIX-279 Steward's own sentence saves its total as the total", String(made.fixed.body).includes(`has now reached ${T}, and`) && made.fixed.words_rule === 1, made.fixed.body);
  const pts = [].concat(made.note.talking_points || []);
  ok("FIX-279 so does a note's first point", /\(\{\{total_giving\}\} total\)/.test(pts[0]) && made.note.words_rule === 1, pts);
  await gift("c", 90, today);
  const list = (await api("GET", "/milestone-drafts", tok)).body, mine = ((await api("GET", "/agent/drafts", tok)).body || {}).drafts || [], notes = (await api("GET", "/note-reminders", tok)).body;
  const waiting = mine.find(d => d.id === made.atlas.id) || {}, seen = [(list.find(d => d.id === made.milestone.id) || {}).body, waiting.body];
  ok("FIX-279 after another gift the email says the new total, and each the gift it was written for", String(seen[0]).includes(`your gift of $211 on ${on}. It brings your total giving to $451.`) && String(seen[1]).includes("your gift of $211 on "), seen);
  const np = (notes.find(r => r.id === made.note.id) || {}).talking_points || [];
  ok("FIX-279 and the note's points do, with the quote from the file left as it is", /\(\$451 total\)/.test(np[0]) && String(np[1]).includes("Likes {{total_giving}} jokes"), np);
}

module.exports = { theWords, theKeys, drafts, writers };
