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
const { ok, api, q, SINK_PORT, waitFor } = require("../helpers");
const R = require("../../shared/numbers/draftRender");

const T = "{{total_giving}}";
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
  ok("FIX-279 saving words changes none of them", ["Your gift of $211 brings your total giving to $361.", "Attached: $211 in all."].every(s => R.templatize(s) === s));
}

async function drafts({ tok, ORG, RUN, today }) {
  const sent = [];
  const sink = http.createServer((req, res) => { let b = ""; req.on("data", c => { b += c; }); req.on("end", () => { try { sent.push(JSON.parse(b)); } catch { /* not mail */ } res.setHeader("content-type", "application/json"); res.end('{"id":"re_x"}'); }); });
  await new Promise(r => sink.listen(SINK_PORT, r));
  try {
    const lastYear = `${Number(today.slice(0, 4)) - 1}-05-02`;
    let n = 0;
    const person = async (first = 150, latest = 211) => {
      const email = `f279-${RUN}-${++n}@example.org`;
      const r = await api("POST", "/donors", tok, { name: `Fable Person${n}`, email });
      for (const [amount, date] of [[first, lastYear], [latest, today]]) await api("POST", `/donors/${r.body.id}/gifts`, tok, { amount, date });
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
      const id = `md_279_${RUN}_${++n}`;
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

    // ── From a template: the two the fault reached ──
    const says = { thanks_renewal: ["Your gift of $211 means you have now given $361", "gift of $211", "gift of $200"], year_end: ["$211 in all", "$211 in all", "$200 in all"] };
    for (const [kind, [right, amount, other]] of Object.entries(says)) {
      const a = await person(), d = await make(kind, a), seen = await listed(d.id);
      ok(`FIX-279 ${kind}: Drafts to review reads as the preview did`, String(seen.body).includes(right) && String(d.preview).includes(right), { preview: d.preview, screen: seen.body });
      const g = await send(d.id, a.email);
      ok(`FIX-279 ${kind}: nobody edits it, and what goes out is what the screen said`, !!g.words && g.words.includes(plain(seen.body)), { g, screen: seen.body });
      for (const [how, edit, want] of [["only the greeting", s => s.replace("Dear", "Hello"), right], ["the same figure again", s => s.replace(/(gift of )?\$[\d,]+( in all)?/, () => amount), right],
        ["another figure", s => s.replace(amount, () => other), right.replace(amount, () => other)]]) {
        const b = await person(), e = await make(kind, b), words = edit(String((await listed(e.id)).body));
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

module.exports = { theWords, drafts };
