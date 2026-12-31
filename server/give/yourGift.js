// server/give/yourGift.js · FIX-199. A DONOR CHANGES THEIR OWN MONTHLY GIFT ON YOUR PAGE, AND ONLY THE BUTTON CHANGES IT.
//
// The rows under "Your regular gift" on /you/:orgSlug, and a page for each: the amount, skip one, pause, start again, the card,
// stop. Plain links and forms, so they work with no JavaScript. routes/supporter.js owns the page, who is on it and the link
// they came in by, and hands those over (mount). The change itself is planChanges.js change(), as at every other door.
//
//   • Opening a page writes nothing, whatever is in its address. Each says what will happen and has one button.
//   • The form carries a signed note of what the page showed: whose page, which gift, its state, amount, restart day and next
//     charge. If any of that moved, nothing is saved, and the page says so and shows the gift as it is now.
//   • After a press the donor is sent to a new address with a signed line of what happened, so a reload presses nothing.
//   • Changing needs a one-use link opened within the hour (`proved`). Looking doesn't.
//   • Every day a donor reads comes from Stripe, on the organization's calendar.
"use strict";
const crypto = require("crypto");
const { query, run, withTransaction } = require("../../db");
const PC = require("./planChanges");
const DAYS = require("./planDays");
const NOTE = require("./changeNote"), DRIFT = require("./driftAlert");
const PL = require("../donors/planLines");
const { endedThere } = require("./cardChange");
const { orgRow } = require("../core/orgRow");
const { scaledCents } = require("../../shared/numbers/amount");
const { periodEndOf, idOf, cardOf } = require("../billing/stripeDates");
const { orgDayOf, orgToday, daysBetween } = require("../../shared/numbers/orgTime");
const { NEVER_STARTED, donorStanding } = require("../../shared/numbers/recurringPlans");

const BY = { id: "system:your-page", name: "Your page" };
const LOOK_MS = 6000;            // the donor is looking at the page: all of what is asked of Stripe for one gift
const SAID_MS = 15 * 60e3;       // how long an address keeps saying what a press did
const STOPPED_SHOWN = "1 hour";  // "until the next visit": as long as a fresh link is good for
const MOST = 10000000;           // $100,000
const PAUSES = [2, 3, 6];
const ACTIONS = ["amount", "skip", "pause", "start", "card", "stop"];

let T = null, SP = null, PPG = null, DD = null, READY = null;
const load = () => (READY = READY || Promise.all([T.words().then(m => { SP = m; }), import("../../shared/publicPage.js").then(m => { PPG = m; }), import("../../shared/displayDate.js").then(m => { DD = m; })]));
const esc = s => PPG.escapeHtml(s);

// ── What a page showed, and what a press did: written into the form or the address, and signed ──
const sign = body => crypto.createHmac("sha256", process.env.JWT_SECRET || "").update("you-gift:" + body).digest("base64url");
const seal = o => { const b = Buffer.from(JSON.stringify(o)).toString("base64url"); return `${b}.${sign(b)}`; };
function unseal(s) {
  const [b, sig] = String(s || "").split(".");
  if (!b || !sig || s.length > 4000) return null;
  const a = Buffer.from(sig), want = Buffer.from(sign(b));
  if (a.length !== want.length || !crypto.timingSafeEqual(a, want)) return null;
  try { return JSON.parse(Buffer.from(b, "base64url").toString("utf8")); } catch { return null; }
}

// ── Reading ──
async function factsOf(org) {
  const [{ org: row }, [ps]] = await Promise.all([orgRow(query, org.id), query("SELECT contact_email, min_recurring_cents FROM portal_settings WHERE org_id = ?", [org.id])]);
  const o = { id: row.id, name: row.name, org_slug: row.org_slug, timezone: row.timezone, stripe_account_id: row.stripe_account_id, stripe_connected: row.stripe_connected,
    archived_at: row.archived_at, ...(ps || {}) };
  const contact = (await import("../../shared/placeholderCopy.js")).publicContactEmail(o.contact_email) || null;   // FIX-82: never a placeholder
  return { ...o, contact, on: !!T.stripe && !!o.stripe_account_id && o.stripe_connected === true && !o.archived_at, min: o.min_recurring_cents || 500 };
}
const seconds = d => Math.floor(new Date(d).getTime() / 1000);
// How the gift is in Stripe now. Throws when Stripe can't be asked.
async function look(row, acct) {
  const opts = { stripeAccount: acct, timeout: LOOK_MS / 2, maxNetworkRetries: 0 };
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("Stripe didn't answer in time")), LOOK_MS); });
  const asked = (async () => {
    const s = await T.stripe.subscriptions.retrieve(row.stripe_subscription_id, { expand: ["default_payment_method", "latest_invoice", "customer.invoice_settings.default_payment_method"] }, opts);
    const inv = typeof s.latest_invoice === "string" ? await T.stripe.invoices.retrieve(s.latest_invoice, {}, opts) : s.latest_invoice;
    return { s, inv };
  })();
  asked.catch(() => {});
  const { s, inv } = await Promise.race([asked, late]).finally(() => clearTimeout(timer));
  if (PC.ENDED.includes(s.status)) return { ended: s.ended_at || s.canceled_at ? new Date((s.ended_at || s.canceled_at) * 1000) : true, plan: null, today: null };   // its message is on its way
  const end = periodEndOf(s), plan = end ? DAYS.fromStripe(s, end, PC.priceOf(s)) : null;
  // Today's charge has begun: its invoice is a draft (for about an hour), or is being paid now, or is about to be made.
  let today = null;
  if (PC.RUNNING.includes(row.status) && !PC.pausedThere(s)) {
    if (inv && inv.status === "draft" && inv.auto_advance !== false) today = "draft";
    else if (inv && inv.status === "open" && ["active", "trialing"].includes(s.status)) today = "taking";
  }
  if (plan && plan.next <= new Date()) { if (!today && PC.RUNNING.includes(row.status)) today = "draft"; plan.next = DAYS.chargeAt(plan, 1); }
  return { plan, today, card: cardOf(s), ends: PC.endsSoon(s) ? end : null };
}

// Everything a page says about one gift.
async function viewOf(row, F, { must = false } = {}) {
  let live = null;
  if (F.on && row.status !== "canceled") { try { live = await look(row, F.stripe_account_id); } catch (e) { if (must) throw e; console.error(`[your-page] ${row.id}: shown without Stripe:`, e.message); } }
  const cents = PC.centsOf(row), plan = (live && live.plan) || DAYS.fromRow(row), is = donorStanding(row.status);
  const card = (live && live.card) || (row.card_last4 ? { last4: row.card_last4, brand: row.card_brand } : null);
  return { row, cents, interval: row.interval === "year" ? "year" : "month", per: PC.each(cents, row.interval), sum: SP.money(cents),
    is: PC.asking(row) ? "checking" : live && live.ended ? "canceled" : is === "past due" ? "late" : is, stopped: row.canceled_at || (live && live.ended !== true && live.ended) || null, plan, nextAt: plan && plan.next, next: plan ? orgDayOf(plan.next, F) : null, today: live && live.today, card, ends: live && live.ends ? orgDayOf(live.ends, F) : null,
    pause: DAYS.pauseOf(row, plan, F), member: await PL.term().about(F.id, row) };
}
// What a donor may do with it, in the order the rows are shown.
function mayOf(v, F) {
  if (!F.on || !["charging", "late", "paused"].includes(v.is)) return [];
  if (v.member || v.is === "late") return [...(v.is === "paused" ? ["start"] : []), "card", "stop"];
  if (v.ends) return ["stop"];
  if (v.is === "paused") return [...(skipOver(v, F) ? [] : ["start"]), "amount", "card", "stop"];
  return ["amount", ...(v.interval === "month" ? ["skip"] : []), "pause", "card", "stop"];
}
const skipOver = (v, F) => !!(v.pause && v.pause.skips) && v.pause.skips < orgToday(F);   // ORG_TZ_SEAM_OK
const rowWords = (a, v) => ({ amount: "Change the amount", skip: "Skip the next one", pause: "Pause it", card: "Change the card", start: v.pause && v.pause.skips ? "Don't skip it" : "Start it again now",
  stop: v.member ? "Turn off automatic renewal" : "Stop it" })[a];

// ── Words ──
// "3 January", with the year once it is most of a year off.
const dayIn = F => d => (Math.abs(daysBetween(orgToday(F), d)) > 330 ? SP.dayWordsFull(d) : SP.dayWords(d));   // ORG_TZ_SEAM_OK
const kindOf = v => (v.interval === "year" ? "yearly" : "monthly");
const writeTo = (F, name) => `write to ${F.contact || name}`;
const masked = email => { const [a, ...b] = String(email || "").split("@"); return a && b.length ? `${a[0]}•••@${b.join("@")}` : ""; };
const BRANDS = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay" };
const cardWords = c => (c && c.last4 ? `${BRANDS[String(c.brand || "").toLowerCase()] ? BRANDS[String(c.brand).toLowerCase()] + " card" : "card"} ending ${c.last4}` : null);
const cantEmail = (F, name) => `${name} can't email links right now. ${F.contact ? `Write to ${F.contact}` : `Write to ${name}`}, and they can pause or stop the gift for you.`;
const noteSays = (told, email) => ({ sent: ` A note confirming it is on its way to ${masked(email)}.`, off: " No email comes about it.", failed: " We couldn't email you a note, so keep a picture of this page." })[told] || "";
const ON_ITS_WAY = v => `Today's ${v.sum} is already on its way, so it can't change now.`;

// The two lines on the card: how the gift stands, and one thing about it.
function standsAs(v, F, name) {
  const day = dayIn(F), p = v.pause, card = cardWords(v.card), from = card ? `From the ${card}.` : null;
  if (v.is === "checking") return [`Checking your ${v.per} gift.`, "You can change it again once this is settled."];
  if (v.is === "canceled") return [v.stopped ? `Stopped on ${SP.dayWordsFull(orgDayOf(v.stopped, F))}.` : `Your ${v.per} gift has stopped. Nothing more will be charged.`, "To give again, start a new gift."];
  const member = v.member ? `It renews your ${v.member.level} membership, so its amount is the membership's price.` : null;
  if (v.is === "late") {
    const on = v.row.first_failed_at ? ` on ${day(orgDayOf(v.row.first_failed_at, F))}` : "";
    return [`Your ${v.per} gift did not go through${on}.`, F.on ? `Changing the card tries that ${v.sum} again the same day.` : null, member];
  }
  if (v.is === "paused") {
    if (p.open) return [`Your ${v.per} gift is paused. Nothing is being charged.`, from, member];
    if (p.skips) return [`You ${skipOver(v, F) ? "skipped" : "are skipping"} ${day(p.skips)}. Your next ${v.sum} is on ${day(p.next)}.`, from, member];
    return [`Your ${v.per} gift is paused until ${day(p.until)}. Nothing is being charged.`, !p.next || p.next === p.until ? `On ${day(p.until)} it starts again by itself, at ${v.sum}.` : `It starts again by itself then, and your next ${v.sum} is on ${day(p.next)}.`, member];
  }
  if (v.ends) return [`You give ${v.per}. It ends by itself on ${day(v.ends)}.`, "Nothing is charged after that."];
  return [SP.recurringSentence({ amountCents: v.cents, interval: v.row.interval, standing: donorStanding(v.row.status), nextOn: v.next }).replace(SP.dayWords(v.next) || "\u0000", v.next ? day(v.next) : ""),
    v.today ? ON_ITS_WAY(v) : null, member || from];
}

// ── Pieces of a page ──
const HEAD = `<style>
  a:focus-visible,.btn:focus-visible,input:focus-visible,textarea:focus-visible,summary:focus-visible{outline:3px solid #0f1a12;outline-offset:2px}
  .go{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:48px;padding:11px 0;border-top:1px solid #efece4;color:#0f1a12;font-weight:700;font-size:15px;text-decoration:none}
  .go:first-of-type{margin-top:12px}
  .fact{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:11px 0;margin:0;border-top:1px solid #efece4;font-size:15px}
  .fact dt{margin:0}.fact dd{margin:0;font-weight:700;text-align:right}
  .back{display:block;text-align:center;color:#0f1a12;font-weight:700;font-size:14px;text-decoration:none;padding:14px 0 4px}
  .said:focus{outline:none}
  .mark{border-left:4px solid #C9A84C}
  .aside{border-left:3px solid #C9A84C;padding:2px 0 2px 11px;margin:10px 0 14px;font-size:14px}
  fieldset{border:0;margin:0;padding:0;min-width:0}
  .pick{display:flex;gap:14px;align-items:center;min-height:52px;border-top:1px solid #efece4;margin:0;padding:7px 0;font-weight:400;font-size:15px;cursor:pointer}
  .pick input{width:20px;height:20px;min-height:0;margin:0 0 0 4px;flex:none;accent-color:#0D5C3A}
  .pick span span{display:block;font-size:13px;color:#5a554f}
</style>`;
const said = f => (f ? `<div class="ok said${f.k === "ok" ? "" : " mark"}" role="status" tabindex="-1" autofocus><strong>${esc(f.b)}</strong> ${esc(f.m)}</div>` : "");
const facts = rows => `<dl style="margin:12px 0 0">${rows.map(([k, w]) => `<div class="fact"><dt>${esc(k)}</dt><dd>${esc(w)}</dd></div>`).join("")}</dl>`;
const home = F => `/you/${encodeURIComponent(F.org_slug)}`;
const at = (F, id, a) => `${home(F)}/gift/${encodeURIComponent(id)}/${a}`;
const back = (F, words = "Go back") => `<a class="back" href="${home(F)}">${esc(words)}</a>`;
const form = (F, id, a, note, inside, button) => `<form method="post" action="${at(F, id, a)}"><input type="hidden" name="note" value="${esc(note)}">${inside}<button class="btn" type="submit"${a === "pause" ? ` id="press"` : ""}>${esc(button)}</button></form>`;

function giftCard(v, F, name) {
  const [first, ...more] = standsAs(v, F, name).filter(Boolean), may = mayOf(v, F);
  const closed = v.is !== "canceled" && v.is !== "checking" && !may.length ? `<p class="small">To change this gift, ${esc(writeTo(F, name))}.</p>` : "";
  return `<div class="card" id="gift-${esc(v.row.id)}">
        <h2>Your regular gift</h2>
        <p class="muted">${esc(first)}</p>
        ${more.map(l => `<p class="small">${esc(l)}</p>`).join("")}${closed}
        ${may.map(a => `<a class="go" href="${at(F, v.row.id, a)}">${esc(rowWords(a, v))}<span aria-hidden="true">›</span></a>`).join("")}
        ${v.is === "canceled" && F.on ? `<a class="btn quiet" href="/give/${esc(F.org_slug)}">Give to ${esc(name)}</a>` : ""}
      </div>`;
}

// ── The cards on Your page, and what the last press did ──
// -> { flash, html, count, renewal(level, the membership's own plan) -> null when nothing renews it, else { to: the page that turns it off, or null when it wouldn't open } }
async function cards(req, org, name, sess) {
  await load();
  const F = await factsOf(org);
  const rows = await query(`SELECT * FROM recurring_subscriptions WHERE org_id = ? AND donor_id = ? AND status <> ALL(?::text[]) AND (status <> 'canceled' OR canceled_at > NOW() - ?::interval)
      ORDER BY created_at DESC`, [F.id, sess.person.id, NEVER_STARTED, STOPPED_SHOWN]);
  const views = await Promise.all(rows.map(r => viewOf(r, F)));
  const r = unseal(req.query.r), mine = r && r.x === sess.sessionId && Date.now() - r.at < SAID_MS ? r : null;
  const live = views.filter(v => v.is !== "canceled");
  return { flash: said(mine) || said(await cardReturn(req, F, rows, sess, name)), html: views.map(v => giftCard(v, F, name)).join(""), count: rows.length, head: HEAD,
    renewal: (level, id) => { const v = live.find(x => x.row.membership_level_id === level) || live.find(x => x.row.id === id); return v ? { to: mayOf(v, F).includes("stop") ? at(F, v.row.id, "stop") : null } : null; } };
}
// Back from Stripe's card page. Until Stripe's own message has come (webhooks/stripe/checkout.js), nothing is said to be saved.
async function cardReturn(req, F, rows, sess, name) {
  const row = rows.find(x => x.id === req.query.card), visit = String(req.query.s || "");
  if (!row || !/^cs_[A-Za-z0-9_]{1,200}$/.test(visit)) return null;
  if (row.status === "canceled") return { k: "warn", b: "This gift has stopped.", m: "It won't be charged again." };
  const [e] = await query("SELECT detail FROM payment_recovery_events WHERE org_id = ? AND subscription_id = ? AND type = 'card_updated' AND detail->>'visit' = ? LIMIT 1", [F.id, row.stripe_subscription_id, visit]);
  if (!e) return { k: "ok", b: "Thank you.", m: "Your new card is being saved." };
  const d = typeof e.detail === "string" ? JSON.parse(e.detail) : e.detail;
  // What became of the payment tried on it, as Stripe answered (planChanges.js newCard). One try, already over.
  const t = d.tried, owed = t && SP.money(t.owed == null ? PC.centsOf(row) : t.owed);
  const then = !t ? "" : t.is === "paid" ? ` The ${owed} that was owed went through on it.` : t.is === "refused" ? ` The bank turned down the ${owed} on it, so that ${owed} still hasn't gone through. You can try another card, or ${writeTo(F, name)}.`
    : ` We can't tell yet if the ${owed} that was owed went through on it. If it did, it will show under Your giving.`;
  return { k: t && t.is !== "paid" ? "warn" : "ok", b: "Saved.", m: `Your card is changed.${then} ${name} can see this change.${noteSays(d.note, sess.person.email)}` };
}

// ── What each page says before the button ──
// -> { title, body }. `v` is read from Stripe a moment ago.
const PAGES = {
  amount(v, F, name, sess, q) {
    const id = v.row.id, day = dayIn(F), had = q.to != null, cents = amountOf(q.to), wrong = had ? badAmount(cents, F) || (cents === v.cents ? "That is what you give now." : null) : null;
    if (!had || wrong) return { title: "Change the amount", body: `<h1>Change the amount</h1><p class="muted">You give ${esc(v.per)} now.</p>
      <form method="get" action="${at(F, id, "amount")}">
        <label for="to">New amount each ${v.interval}</label>
        ${wrong ? `<p class="aside" id="wrong" role="alert">${esc(wrong)}</p>` : ""}
        <input id="to" name="to" type="text" inputmode="decimal" autocomplete="off" required value="${esc(had ? String(q.to).slice(0, 20) : "")}" aria-describedby="${wrong ? "wrong" : "least"}"${wrong ? ` aria-invalid="true" autofocus` : ""}>
        ${wrong ? "" : `<p class="small" id="least" style="margin-top:6px">The smallest is ${esc(SP.money(F.min))}.</p>`}
        <button class="btn" type="submit">See what changes</button>
      </form>${back(F)}` };
    const now = PC.each(cents, v.row.interval), sum = SP.money(cents), first = v.pause ? v.pause.next : v.next;
    return { title: `Change it to ${now}?`, body: `<h1>Change it to ${esc(now)}?</h1>
      ${v.today ? `<p class="aside">${esc(ON_ITS_WAY(v))}</p>` : ""}
      ${facts([...(v.today ? [["Today", v.sum]] : [["Now", v.per], ["New", now]]), [`First charge at ${sum}`, first ? day(first) : "When you start it again"],
    ...(v.interval === "month" && !v.today ? [["Over a year", SP.money(cents * 12)]] : [])])}
      <p class="small" style="margin-top:12px">Gifts you have already made, and their receipts, stay as they are.</p>
      ${form(F, id, "amount", noteOf(v, sess, "amount", { to: cents, first }), "", `Change it to ${now}`)}${back(F, `Keep it at ${v.sum}`)}` };
  },
  skip(v, F, name, sess) {
    const day = dayIn(F), next = orgDayOf(DAYS.chargeAt(v.plan, 1), F);
    return { title: `Skip ${day(v.next)}?`, body: `<h1>Skip ${esc(day(v.next))}?</h1><p class="muted">Nothing is charged on ${esc(day(v.next))}.</p>
      ${facts([["Next charge", `${v.sum} on ${day(next)}`]])}<p class="small">Your gift starts again by itself.</p>
      ${form(F, v.row.id, "skip", noteOf(v, sess, "skip", { on: restarts(v, F, [1]) }), "", `Skip ${day(v.next)}`)}${back(F)}` };
  },
  pause(v, F, name, sess) {
    const day = dayIn(F), on = restarts(v, F, PAUSES), until = n => day(orgDayOf(DAYS.chargeAt(v.plan, n), F));
    const pick = (n, words, small) => `<label class="pick"><input type="radio" name="miss" value="${n}" data-press="${esc(n === "open" ? "Pause my gift" : `Pause until ${until(n)}`)}"${n === 3 ? " checked" : ""}><span>${esc(words)}${small ? `<span>${esc(small)}</span>` : ""}</span></label>`;
    return { title: "Pause your gift", body: `<h1>Pause your gift</h1><p class="muted">Nothing is charged while it is paused.</p>
      ${form(F, v.row.id, "pause", noteOf(v, sess, "pause", { on }), `<fieldset aria-label="How long to pause it">${PAUSES.map(n => pick(n, `Until ${until(n)}`, `${n} charges missed`)).join("")}${pick("open", "Until I start it again")}</fieldset>`, "Pause my gift")}${back(F)}
      <script>(function(){var b=document.getElementById("press"),all=document.querySelectorAll("input[name=miss]");function say(){for(var i=0;i<all.length;i++)if(all[i].checked)b.textContent=all[i].getAttribute("data-press")}
        for(var i=0;i<all.length;i++)all[i].addEventListener("change",say);say()})();</script>` };
  },
  start(v, F, name, sess) {
    const day = dayIn(F), skips = v.pause && v.pause.skips, title = skips ? `Don't skip ${day(skips)}?` : "Start your gift again?";
    return { title, body: `<h1>${esc(title)}</h1><p class="muted">${esc(startSays(v, F))}</p>
      ${form(F, v.row.id, "start", noteOf(v, sess, "start"), "", skips ? "Don't skip it" : "Start it again now")}${back(F)}` };
  },
  card(v, F, name, sess) {
    const card = cardWords(v.card);
    return { title: "Change the card", body: `<h1>Change the card</h1><p class="muted">${card ? `Your gift comes from the ${esc(card)}. ` : ""}You type the new card on Stripe's own page, and then come back here. Steward never sees it.</p>
      ${v.is === "late" ? `<p class="aside">Changing the card tries that ${esc(v.sum)} again the same day.</p>` : ""}
      ${form(F, v.row.id, "card", noteOf(v, sess, "card"), "", "Go to the card page")}${back(F)}` };
  },
  stop(v, F, name, sess) {
    const less = mayOf(v, F), link = (a, w) => `<a style="color:inherit" href="${at(F, v.row.id, a)}">${w}</a>`, ways = [less.includes("amount") && link("amount", "give less"), less.includes("pause") && link("pause", "pause it")].filter(Boolean);
    const taking = v.today === "taking" ? `<p class="aside">${esc(`Today's ${v.sum} may already have gone through. If it did, it will show under Your giving.`)}</p>` : "";
    const know = `<label for="why">Anything you want ${esc(name)} to know? You can leave this empty.</label><textarea id="why" name="why" maxlength="500"></textarea>`;
    if (v.member) return { title: "Turn off automatic renewal?", body: `<h1>Turn off automatic renewal?</h1>
      <p class="muted">Nothing more will be charged for your ${esc(v.member.level)} membership, starting now. ${v.member.through ? `It runs through ${esc(SP.dayWordsFull(v.member.through))}, and it won't renew by itself.` : "It won't renew by itself."}</p>${taking}
      ${form(F, v.row.id, "stop", noteOf(v, sess, "stop"), know, "Turn off automatic renewal")}${back(F, "Keep it on")}` };
    return { title: `Stop your ${v.per}?`, body: `<h1>Stop your ${esc(v.per)}?</h1><p class="muted">Nothing more will be charged, starting now. Gifts you have already made, and their receipts, stay as they are.</p>${taking}
      ${form(F, v.row.id, "stop", noteOf(v, sess, "stop"), know, "Stop my gift")}${back(F, "Keep my gift")}
      ${ways.length ? `<p class="small" style="text-align:center">You can also ${ways.join(" or ")}.</p>` : ""}` };
  },
};
const startSays = (v, F) => (v.next ? (v.next === orgToday(F) ? `Your next ${v.sum} is today.` : `Your next ${v.sum} is on ${dayIn(F)(v.next)}. Nothing is charged today.`) : "Your gift starts again on its usual day.");   // ORG_TZ_SEAM_OK
// The moment to start again for each choice, and proof that the charge it promises is the one that comes.
function restarts(v, F, misses) {
  return Object.fromEntries(misses.map(n => {
    const charge = DAYS.chargeAt(v.plan, n), restart = DAYS.restartFor(charge, F);
    if (DAYS.firstFrom(v.plan, restart).at.getTime() !== charge.getTime()) throw new Error("that day wouldn't charge");
    return [n, [seconds(restart), orgDayOf(charge, F)]];
  }));
}
const noteOf = (v, sess, a, more = {}) => seal({ a, p: v.row.id, x: sess.sessionId, s: v.row.status, c: v.cents, i: v.row.interval, r: PC.secondsOf(v.row.resume_at), n: v.nextAt ? seconds(v.nextAt) : null, d: v.next, ...more });
const amountOf = s => { const m = /^\$?(\d{1,3}(?:,\d{3})+|\d{1,9})(?:\.(\d{1,2}))?$/.exec(String(s == null ? "" : s).trim()); return m ? scaledCents(m[2] ? `${m[1]}.${m[2]}` : m[1]) : null; };
const badAmount = (cents, F) => (cents == null ? "Write an amount in dollars, such as 40 or 40.50." : cents < F.min ? `The smallest is ${SP.money(F.min)}.` : cents > MOST ? `The largest is ${SP.money(MOST)}.` : null);

// ── Pressed ──
// The last look, inside the lock: Stripe still has the charge the page showed, and today's hasn't begun.
const asShown = (n, F, v) => async (row, acct) => {
  let now; try { now = await look(row, acct); } catch { return PC.unsaved(row); }
  if (now.today) return PC.no("cannot", 409, "on_its_way", `${ON_ITS_WAY(v)} Try again tomorrow.`);
  return !now.ended && (now.plan ? seconds(now.plan.next) : null) === n.n ? null : PC.no("changed", 409, "changed", "");
};
// A new amount is let through on the day of a charge, so its first day is read again: the page may be from before that charge.
const firstDay = F => async (row, acct, data) => {
  let now; try { now = await look(row, acct); } catch { return PC.unsaved(row); }
  if (now.ended) return PC.no("changed", 409, "changed", "");
  const p = DAYS.pauseOf(row, now.plan, F);
  data.first = p ? p.next || null : now.plan ? orgDayOf(now.plan.next, F) : null;
  return null;
};
// The change each button asks for. `n` is the signed note, `v` the gift as it was read for this press.
function wantOf(a, n, v, F, body) {
  const kind = kindOf(v), said = d => DD.displayDateShort(d, orgToday(F)), all = [...PC.RUNNING, ...PC.LATE, "paused"];   // ORG_TZ_SEAM_OK
  const why = String(body.why || "").replace(/\s+/g, " ").trim().slice(0, 500) || null, own = ", on their own page.";
  if (a === "amount") {
    const wrong = badAmount(n.to, F); if (wrong) return { refused: wrong };
    return { action: "amount", cents: n.to, from: [...PC.RUNNING, "paused"], check: firstDay(F), data: { first: n.first },
      note: (r, d) => `Changed their ${kind} gift from ${SP.money(PC.centsOf(r))} to ${SP.money(n.to)}${own}${d.first ? ` First charge at ${SP.money(n.to)}: ${said(d.first)}.` : ""}` };
  }
  if (a === "skip") return { action: "pause", resumeAt: new Date(n.on[1][0] * 1000), from: PC.RUNNING, check: asShown(n, F, v), data: { skips: n.d, next: n.on[1][1] },
    note: () => `Skipped their gift for ${said(n.d)}${own} The next one is ${said(n.on[1][1])}.` };
  if (a === "pause") {
    const on = body.miss === "open" ? null : Object.hasOwn(n.on, String(body.miss)) ? n.on[body.miss] : false;
    if (on === false) return { refused: "Choose how long to pause it." };
    return { action: "pause", resumeAt: on ? new Date(on[0] * 1000) : null, from: PC.RUNNING, check: asShown(n, F, v), data: { until: on ? on[1] : null },
      note: () => `Paused their ${v.per} gift${on ? ` until ${said(on[1])}` : ""}${own}` };
  }
  if (a === "start") return { action: "resume", from: ["paused"], check: asShown(n, F, v), data: { next: n.d }, note: r => `Started their ${PC.each(PC.centsOf(r), r.interval)} gift again${own}${n.d ? ` The next charge is ${said(n.d)}.` : ""}` };
  return { action: "stop", from: all, data: { why, member: v.member }, log: { action: "recurring_cancel" },
    note: r => `${v.member ? `Turned off automatic renewal of their ${v.member.level} membership` : `Stopped their ${PC.each(PC.centsOf(r), r.interval)} gift`}${own}${why ? ` “${why}”` : ""}` };
}
// What the donor reads after it, once it is saved.
function savedSays(a, r, want, v, F, name) {
  const day = dayIn(F), d = want.data, sees = `${name} can see this change.`;
  if (a === "amount") {
    const now = PC.each(want.cents, v.row.interval), first = d.first || r.firstOn;
    return { b: "Saved.", m: `${r.waiting ? `Today's ${v.sum} stays as it was. ` : ""}${first ? `You now give ${now}, starting ${day(first)}.` : `You give ${now} once you start it again.`} ${sees}` };
  }
  if (a === "skip") return { b: "Saved.", m: `Nothing is charged on ${day(d.skips)}. ${sees}` };
  if (a === "pause") return { b: "Saved.", m: `${d.until ? `Nothing is charged until ${day(d.until)}, when it starts again by itself.` : "Nothing is charged until you start it again."} ${sees}` };
  if (a === "start") return { b: "Saved.", m: `${startSays({ ...v, next: d.next }, F)} ${sees}` };
  const taking = v.today === "taking" ? `Today's ${v.sum} may already have gone through. If it did, it will show under Your giving. ` : "";
  if (d.member) return { b: `Your ${d.member.level} membership won't renew by itself.`, m: `${taking}Nothing more will be charged for it.${d.member.through ? ` It runs through ${SP.dayWordsFull(d.member.through)}.` : ""} ${name} can see this.` };
  return { b: `Your ${v.per} gift has stopped.`, m: `${taking}Nothing more will be charged. Thank you for what you gave. ${name} can see this.` };
}
// And when it isn't.
function refusedSays(r, v, F, name) {
  if (["changed", "gone"].includes(r.why)) return { b: "Nothing you pressed was saved.", m: "Your gift changed while this page was open. Here is how it is now." };
  if (r.why === "wait") return { b: "We can't tell yet if that was saved.", m: "The payment company didn't answer. There is no need to press again. Open this page again in a few minutes and it will say." };
  if (r.why === "unsaved") return { b: "That was not saved.", m: `Your gift is as it was, ${v.per}. Try again in a few minutes, or ${writeTo(F, name)}.` };
  return { b: "That was not saved.", m: r.message };
}

// ── What goes out once it is saved ──
// Told once for each change, by the press or by the job that settled it (planChanges.js tell). -> what became of the note
async function saved({ orgId, donorId, key, plan, was, data, firstOn, brand }) {
  await load();
  const [person, F] = await Promise.all([PL.who(orgId, donorId), factsOf({ id: orgId })]);
  if (!person) return "off";
  const cents = PC.centsOf(plan), interval = data.a === "amount" ? was.interval : plan.interval, per = PC.each(cents, interval);
  if (data.a === "stop" || data.a === "pause") DRIFT.tell(F, person, plan, { action: data.a, key, amount: per, note: !!data.why, detail: data.why || (data.until ? `until ${DD.displayDate(data.until)}` : null) }, DRIFT.PAGE);
  if (data.who && data.who !== donorId) return "off";   // it became somebody else's while Stripe was answering: they pressed nothing
  return noteFor({ F, person, a: data.a, per, cents, was, data, first: data.first || firstOn, interval, brand });
}
async function noteFor({ F, person, a, per, cents, was = {}, data, first = null, interval, card = null, brand = null }) {
  const b = brand || await T.brandOf(F.id, F.name), org = b.displayName || F.name, kind = interval === "year" ? "yearly" : "monthly", full = SP.dayWordsFull, on = full(data.on), sum = SP.money(cents);
  const stay = "Gifts you have already made, and their receipts, stay as they are.", m = data.member;
  const [subject, ...lines] = {
    amount: () => [`Your ${kind} gift to ${org} is now ${sum}`, `You changed your ${kind} gift to ${org} from ${SP.money(was.cents)} to ${sum} on ${on}. ${first ? `The first charge at ${sum} is on ${full(first)}.` : `It is ${sum} from when you start it again.`}`, stay],
    skip: () => [`You are skipping one gift to ${org}`, `You skipped your ${sum} gift for ${full(data.skips)}. The next one is on ${full(data.next)}.`],
    pause: () => [`Your ${kind} gift to ${org} is paused`, `You paused your ${per} gift on ${on}. ${data.until ? `Nothing is charged until ${full(data.until)}, when it starts again by itself.` : "Nothing is charged until you start it again."}`],
    start: () => [`Your ${kind} gift to ${org} is on again`, `You started your ${per} gift again on ${on}.${data.next ? ` The next charge is on ${full(data.next)}.` : ""}`],
    card: () => [`You changed the card for your ${kind} gift`, `You changed the card for your ${per} gift to ${org} on ${on}.${card ? ` It is now the ${card}.` : ""}`],
    stop: () => m ? [`Your ${m.level} membership won't renew by itself`, `You turned off automatic renewal on ${on}. Nothing more will be charged for it.${m.through ? ` Your membership runs through ${full(m.through)}.` : ""}`]
      : [`Your ${kind} gift to ${org} has stopped`, `You stopped your ${per} gift to ${org} on ${on}. Nothing more will be charged.`, `${stay} Thank you for what you gave.`],
  }[a]();
  const first1 = require("../../shared/spokenName.cjs").spokenFirst(person.name);
  return NOTE.send({ orgId: F.id, donorId: person.id, email: person.email, brand: b, subject, lines: [first1 ? `Hello ${first1},` : "Hello,", ...lines, F.contact ? `If you didn't do this, write to ${F.contact} right away.` : `If you didn't do this, tell ${org} right away.`],
    button: ["Open my page", `${T.publicAppUrl()}${home(F)}`] });
}
PC.door("you", saved);
PC.cardChanged = a => cardChanged(a);   // for Stripe's webhook, which reaches giving through server/core/runningPlans.js

// A card changed from Your page, once Stripe has said so and it is saved (webhooks/stripe/checkout.js): its line, and its note.
async function cardChanged({ orgId, plan, paymentMethod, acct, eventId }) {
  await load();
  const F = await factsOf({ id: orgId }), person = await PL.who(orgId, plan.donor_id);
  if (!person) return;
  const kind = plan.interval === "year" ? "yearly" : "monthly", cents = PC.centsOf(plan);
  await withTransaction(c => PL.record(c, { orgId, donorId: person.id, line: { note: `Changed the card for their ${kind} gift, on their own page.`, by: BY, meta: { your_page: "card" } } }));
  const pm = await T.stripe.paymentMethods.retrieve(idOf(paymentMethod), {}, { stripeAccount: acct, timeout: LOOK_MS, maxNetworkRetries: 0 }).catch(() => null);
  const note = await noteFor({ F, person, a: "card", per: PC.each(cents, plan.interval), cents, interval: plan.interval, data: { on: orgToday(F) }, card: pm && pm.card ? cardWords(pm.card) : null });   // ORG_TZ_SEAM_OK
  await run("UPDATE payment_recovery_events SET detail = COALESCE(detail::jsonb, '{}'::jsonb) || jsonb_build_object('note', ?::text) WHERE org_id = ? AND stripe_event_id = ? AND type = 'card_updated'", [note, orgId, eventId]);
}

// ── The routes ──
// tools: stripe, wrap, limiter, form (the body reader), publicAppUrl, brandOf, orgBySlug, session(req, org), page(opts), askForLink(org, person, to), canEmail(orgId)
function mount(app, tools) {
  T = tools;
  const show = (res, brand, title, body, status = 200) => { res.setHeader("Cache-Control", "no-store"); res.status(status).send(T.page({ title: `${title} · ${brand.displayName}`, brand, body, head: HEAD })); };

  // Whose page, which gift, and may they change it. Null when it has answered already.
  async function opened(req, res) {
    await load();
    const org = await T.orgBySlug(req.params.orgSlug);
    if (!org || !ACTIONS.includes(req.params.action)) { res.status(404).send("Not found"); return null; }
    const sess = await T.session(req, org), to = `/you/${encodeURIComponent(org.org_slug)}`;
    if (!sess) { res.redirect(303, to); return null; }
    const [brand, F, [row]] = await Promise.all([T.brandOf(org.id, org.name), factsOf(org), query("SELECT * FROM recurring_subscriptions WHERE id = ? AND org_id = ? AND donor_id = ? AND status <> ALL(?::text[])", [req.params.planId, org.id, sess.person.id, NEVER_STARTED])]);
    if (!row) { res.redirect(303, to); return null; }
    return { org, sess, brand, F, row, name: brand.displayName || org.name, to };
  }
  const tell = (res, o, f) => res.redirect(303, `${o.to}?r=${seal({ k: f.k || "ok", b: f.b, m: f.m, x: o.sess.sessionId, at: Date.now() })}`);

  // "Open a new link first": a link opened within the hour is what lets somebody change what a card is charged.
  async function prove(res, o, action, asked = null) {
    const mail = await T.canEmail(o.org.id), who = masked(o.sess.person.email), go = at(o.F, o.row.id, action);
    const why = `Your card pays for this gift, so ${esc(o.name)} checks it is you.`;
    if (asked) return show(res, o.brand, "Check your email", `<div class="card"><div role="status" tabindex="-1" autofocus class="said"><h1>Check your email.</h1>
      <p class="muted">A link that opens this gift goes to ${esc(who)}. It works once and lasts 15 minutes.</p></div>
      <p class="small">At most one a minute and five an hour are sent, so use the newest one you have.</p>${back(o.F)}</div>`);
    if (!mail || !who || asked === false) return show(res, o.brand, "Open a new link first", `<div class="card"><h1>Open a new link first</h1><p class="muted">${why}</p><p class="aside">${esc(cantEmail(o.F, o.name))}</p>${back(o.F)}</div>`);
    return show(res, o.brand, "Open a new link first", `<div class="card"><h1>Open a new link first</h1>
      <p class="muted">${why} The link goes to the email they have for you, ${esc(who)}, and works once.</p>
      <form method="post" action="${go}/link"><button class="btn" type="submit">Email me a new link</button></form>${back(o.F)}</div>`);
  }

  app.get("/you/:orgSlug/gift/:planId/:action", T.limiter, T.wrap(async (req, res) => {
    const o = await opened(req, res); if (!o) return;
    const a = req.params.action, asked = unseal(req.query.l), l = asked && asked.x === o.sess.sessionId && Date.now() - asked.at < SAID_MS ? asked : null;
    if (!o.sess.proved) return prove(res, o, a, l ? l.sent : null);
    let v; try { v = await viewOf(o.row, o.F, { must: ["amount", "skip", "pause", "start"].includes(a) }); }
    catch (e) { console.error(`[your-page] ${o.row.id}:`, e.message); return show(res, o.brand, rowWords(a, {}), `<div class="card"><h1>Not just now</h1><p class="muted">The payment company didn't answer, so this page can't say what would change. Nothing was changed. Try again in a few minutes, or ${esc(writeTo(o.F, o.name))}.</p>${back(o.F)}</div>`, 503); }
    if (!mayOf(v, o.F).includes(a)) return res.redirect(303, o.to);
    if (["skip", "pause"].includes(a) && v.today) return show(res, o.brand, rowWords(a, v), `<div class="card"><h1>${esc(rowWords(a, v))}</h1><p class="aside">${esc(ON_ITS_WAY(v))}</p><p class="muted">You can ${a === "skip" ? "skip the next one" : "pause it"} from tomorrow.</p>${back(o.F)}</div>`);
    const p = PAGES[a](v, o.F, o.name, o.sess, req.query);
    show(res, o.brand, p.title, `<div class="card">${p.body}</div>`);
  }));

  app.post("/you/:orgSlug/gift/:planId/:action/link", T.limiter, T.form, T.wrap(async (req, res) => {
    const o = await opened(req, res); if (!o) return;
    req.audit?.org(o.org.id); req.audit?.actor({ kind: "donor", id: o.sess.person.id, name: o.sess.person.name });
    const a = req.params.action, sent = await T.canEmail(o.org.id) && await T.askForLink(o.org, o.sess.person, `${o.row.id}/${a}`);
    res.redirect(303, `${at(o.F, o.row.id, a)}?l=${seal({ sent: !!sent, x: o.sess.sessionId, at: Date.now() })}`);
  }));

  app.post("/you/:orgSlug/gift/:planId/:action", T.limiter, T.form, T.wrap(async (req, res) => {
    const o = await opened(req, res); if (!o) return;
    const a = req.params.action, { F, row, sess, name } = o, body = req.body || {}, n = unseal(body.note), changed = { why: "changed" };
    if (!sess.proved) return res.redirect(303, at(F, row.id, a));   // it asks for a new link, and nothing was saved
    if (!F.on) return res.redirect(303, o.to);
    const refuse = (r, v) => tell(res, o, { k: "warn", ...refusedSays(r, v, F, name) });
    if (!n || n.a !== a || n.p !== row.id || n.x !== sess.sessionId) return refuse(changed);
    const v = await viewOf(row, F);
    req.audit?.org(F.id); req.audit?.actor({ kind: "donor", id: sess.person.id, name: sess.person.name });
    if (a === "card") return toStripe(res, o, v, refuse);
    if (["amount", "skip", "pause"].includes(a) && v.member) return refuse({ why: "cannot", message: PC.MEMBERSHIP_PRICE });
    const want = wantOf(a, n, v, F, body); if (want.data) Object.assign(want.data, { a, on: orgToday(F), who: sess.person.id });   // ORG_TZ_SEAM_OK
    if (want.refused) return refuse({ why: "cannot", message: want.refused });
    const log = want.log || (a === "pause" ? { action: "recurring_pause" } : null);   // Home's "call today" reads it, as it does the portal's
    const r = await PC.change({ id: row.id, orgId: F.id }, { door: "you", mine: sess.person.id, closes: true, lineBy: BY, meta: { your_page: a }, cannot: { error: "not_changeable", message: "This gift can't be changed that way right now." }, ...want,
      seen: { status: n.s, amount: n.c / 100, interval: n.i, resume_at: n.r ? new Date(n.r * 1000) : null },
      log: log && { ...log, email: sess.person.email, ip: req.ip || null, meta: { subId: row.id, from: "your-page", note: !!want.data.why } } },
    { kind: "donor", id: sess.person.id, name: sess.person.name });
    if (!r.ok) return refuse(r, v);
    const s = savedSays(a, r, want, v, F, name);
    tell(res, o, { ...s, m: s.m + (r.already ? "" : noteSays(r.told || "failed", sess.person.email)) });
  }));

  // The card is typed on Stripe's page, never on Steward's. Stripe's message says when it is saved.
  async function toStripe(res, o, v, refuse) {
    const { F, row } = o, page = `${T.publicAppUrl()}${home(F)}`;
    if (row.status === "canceled" || await endedThere(T.stripe, row, F.stripe_account_id)) return refuse({ why: "cannot", message: PC.STOPPED_CARD });
    let visit;
    try {
      visit = await T.stripe.checkout.sessions.create({ mode: "setup", payment_method_types: ["card"], ...(row.stripe_customer_id ? { customer: row.stripe_customer_id } : {}),
        setup_intent_data: { metadata: { subscription_id: row.stripe_subscription_id, org_id: F.id, your_page: row.donor_id } },
        success_url: `${page}?card=${encodeURIComponent(row.id)}&s={CHECKOUT_SESSION_ID}`, cancel_url: page }, { stripeAccount: F.stripe_account_id });
    } catch (e) { console.error(`[your-page] ${row.id}: the card page didn't open:`, e.message); return refuse({ why: "cannot", message: `The card page didn't open, so your card is as it was. Try again in a few minutes, or ${writeTo(F, o.name)}.` }); }
    res.redirect(303, visit.url);
  }
}

// Donor mail is off for the organization: said to everybody alike, on file or not.
async function cantEmailLine(org, name) { await load(); return cantEmail(await factsOf(org), name); }

module.exports = { mount, cards, cardChanged, cantEmailLine, masked, HEAD };
