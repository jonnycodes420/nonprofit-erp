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

function theWords() {
  const own = s => R.render(s, F);
  for (const s of ["Your gift of $211 will go so far.", "$211 will go so far this winter.", "Your $211 went to the Lifetime Learning Fund.", "We have raised $1.2 million in total.",
    "In total we are at $1.2 million.", "Together that is $40k in all.", "We are at $40,000 of our $50,000 goal in total.", "We raised $9,000 in all.",
    "Your gift of $211 brings your total giving to $361.", "Your $211 gift brings your total giving to $400.", "Your gift of $211 brings the total up.", "Your $211 in May brings your total giving to $361."])
    ok(`FIX-279 left alone: ${s}`, own(s) === s, own(s));
  for (const [s, want] of [["You've now given $90 with us.", "You've now given $361 with us."], ["Milestone: $90 lifetime", "Milestone: $361 lifetime"],
    ["You have given $90 so far this year.", "You have given $211 so far this year."], ["Just crossed $250 in total lifetime giving ($90 total).", "Just crossed $250 in total lifetime giving ($361 total)."],
    ["Your giving has now reached $90.50.", "Your giving has now reached $361."]])
    ok(`FIX-279 one figure that claims the total is the true total: ${s}`, own(s) === want, own(s));
  const lost = (s, yearEnd = false) => (R.blankLost || (x => x))(s, { yearEnd });
  for (const [s, want] of [[`Your gift of ${T} means you have now given ${T} to us.`, `Your gift of [gift amount] means you have now given ${T} to us.`],
    [`Your ${T} in May brings you to ${T} in all.`, `Your [gift amount] in May brings you to ${T} in all.`],
    [`You have now given ${T}, with your latest gift of ${T}.`, `You have now given ${T}, with your latest gift of [gift amount].`],
    [`Your gift of ${T} will go so far.`, "Your gift of [gift amount] will go so far."],
    [`You've now given ${T}. That is ${T} in all.`, `You've now given ${T}. That is ${T} in all.`],
    [`You gave {{giving_this_year}} this year, ${T} in all.`, `You gave {{giving_this_year}} this year, ${T} in all.`]])
    ok(`FIX-279 an amount an older version lost is a blank, never a guess: ${s}`, lost(s) === want, lost(s));
  ok("FIX-279 a year-end draft's lost amount is the year's", lost(`Attached: ${T} in all.`, true) === "Attached: [year total] in all.", lost(`Attached: ${T} in all.`, true));
  ok("FIX-279 saving words changes none of them", ["Your gift of $211 brings your total giving to $361.", "Attached: $211 in all."].every(s => R.templatize(s) === s));
}

async function drafts({ tok, ORG, RUN, today }) {
  const sent = [];
  const sink = http.createServer((req, res) => { let b = ""; req.on("data", c => { b += c; }); req.on("end", () => { try { sent.push(JSON.parse(b)); } catch { /* not mail */ } res.setHeader("content-type", "application/json"); res.end('{"id":"re_x"}'); }); });
  await new Promise(r => sink.listen(SINK_PORT, r));
  try {
    const lastYear = `${Number(today.slice(0, 4)) - 1}-05-02`, yearStart = `${today.slice(0, 4)}-01-01`;
    let n = 0;
    const person = async (first = 150, latest = 211) => {
      const email = `f279-${RUN}-${++n}@example.org`;
      const r = await api("POST", "/donors", tok, { name: `Fable Person${n}`, email });
      for (const [amount, date] of [[first, lastYear], [latest, yearStart]]) await api("POST", `/donors/${r.body.id}/gifts`, tok, { amount, date });
      return { id: r.body.id, email };
    };
    const listed = async id => ((await api("GET", "/milestone-drafts", tok)).body || []).find(d => d.id === id) || {};
    const plain = s => String(s || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const send = async (id, to) => {
      const r = await api("POST", `/milestone-drafts/${id}/send`, tok, {});
      if (r.status !== 200) return { refused: r.body && r.body.error, code: r.body && r.body.code };
      await waitFor(async () => sent.some(m => [].concat(m.to).includes(to)), { label: "the email reaches the sink" });
      return { words: plain(sent.filter(m => [].concat(m.to).includes(to)).pop().html) };
    };
    const store = async (who, body, extra = {}) => {
      const id = `md_279_${RUN}_${++n}`;
      await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,template_id,reviewed_at) VALUES ($1,$2,$3,$4,'Thank you',$5,'pending_review',$6,$7,NOW())`,
        [id, ORG, who.id, extra.key || `threshold_${n}`, body, extra.source || null, extra.templateId || null]);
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
    await q(`INSERT INTO note_reminders (id,org_id,donor_id,milestone_key,talking_points,status) VALUES ($1,$2,$3,'threshold_10000',$4,'pending')`, [`nr_279_${RUN}`, ORG, c.id, JSON.stringify(["Now given $90 total.", quote])]);
    const note = ((await api("GET", "/note-reminders", tok)).body || []).find(r => r.id === `nr_279_${RUN}`) || {};
    ok("FIX-279 a quote from her file is never changed, and the point above it is the true total", JSON.stringify(note.talking_points) === JSON.stringify(["Now given $361 total.", quote]), note.talking_points);
  } finally { await new Promise(r => sink.close(r)); }
}

module.exports = { theWords, drafts };
