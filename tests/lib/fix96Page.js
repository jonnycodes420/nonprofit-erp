// tests/lib/fix96Page.js · FIX-96, run by tests/profile-speed1.test.js. A DONOR'S PAGE ASKS ONLY ABOUT WHAT THEY HAVE,
// AND STILL SHOWS ALL OF IT.
//
//   NOTHING GOES MISSING. One made-up person for every kind of row a check covers (server/core/personHas.js), each with
//     exactly one row of that kind, one with none and one with all of them. Both of the page's requests are byte for
//     byte the same page asked with every check and stored fact off (x-steward-plain-reads, TEST_MODE). A kind
//     registered without a person here is a failure, and so is a row that changes nothing on the page.
//   A STATEMENT BUDGET. Both requests together, for a person with a full history, send at most BUDGET statements
//     (main sent about 262), and for somebody with one of every kind at once, whose reads all have something to say, at
//     most BUDGET_ALL. Counted by the server itself (`trips` in Server-Timing).
//   NOTHING GOES STALE. A gift, a first pledge, an organization setting, a custom field and a mail type changed a moment ago show on
//     the very next open, and nothing one organization changed is ever answered to another.
//   PERMISSIONS ARE ASKED EVERY TIME. Somebody whose access is taken away loses it on the next open.
//
// HOW IT GOES RED (planted, seen red before green): a check made too narrow (register's SQL with "AND FALSE" for one kind);
// orgFacts.js keeping an answer without looking at the change log; whoAsks.js keeping a users row between requests;
// personHas.js keeping the answers of one open for the next.
"use strict";
const fs = require("fs"), path = require("path"), bcrypt = require("bcryptjs");
const { BASE, ok, q, api, civilPlusDays, waitFor } = require("../helpers");

const ORG = "org_ps1kinds", OTHER = "org_ps1other", WHO = "system:tests/profile-speed1", BY = "FIX-96 fixture";
const BUDGET = 120, BUDGET_ALL = 230;
const enc = encodeURIComponent, day = civilPlusDays, at = n => `${day(n)}T15:00:00Z`;
// The two requests the browser sends, from the browser's own lists.
const reads = fs.readFileSync(path.join(__dirname, "../../client/src/lib/profileReads.js"), "utf8");
const below = new Function("id", `return ${reads.match(/PROFILE_BELOW = id => (\[[\s\S]*?\]);/)[1]};`);

async function put(table, row) {
  const cols = Object.keys(row);
  await q(`INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map((_, i) => "$" + (i + 1)).join(",")})`,
    cols.map(c => (row[c] && typeof row[c] === "object" && !Array.isArray(row[c]) ? JSON.stringify(row[c]) : row[c])));
}
const stamp = { created_by: WHO, created_by_name: BY };
let n = 0;
const id = k => `ps1k_${k}_${++n}`;

// One row of each kind, for person `p` of organization `o`. Dated and in the state a read looks for, so it shows.
const ROWS = {
  "core.links": (o, p) => put("donor_relationships", { id: id("rel"), org_id: o, donor_id_a: p, donor_id_b: `${o}_friend`, relationship_type: "friend", ...stamp }),
  "core.credits": (o, p) => put("gift_soft_credits", { id: id("sc"), org_id: o, gift_id: `${o}_friend_gift`, donor_id: p, amount: 50, role: "soft", ...stamp }),
  "core.honored": (o, p) => put("gifts", { id: id("trib"), org_id: o, donor_id: `${o}_friend`, amount: 25, date: day(-15), type: "cash", tribute_type: "honor", tribute_donor_id: p, tribute_name: "Someone kind", ...stamp }),
  "core.matches": (o, p) => put("gifts", { id: id("match"), org_id: o, donor_id: `${o}_friend`, amount: 30, date: day(-14), type: "cash", match_employer_id: p, ...stamp }),
  "core.designations": (o, p) => put("donor_designations", { id: id("des"), org_id: o, donor_id: p, kind: "legacy_member" }),
  "core.materials": (o, p) => put("donor_materials", { id: id("mat"), org_id: o, donor_id: p, file_name: "letter.pdf", file_type: "application/pdf", file_url: "/x/letter.pdf" }),
  "core.attachments": async (o, p) => {
    const i = id("note");
    await put("interactions", { id: i, org_id: o, donor_id: p, type: "note", note: "A note with a file", date: day(-40), created_by: WHO });
    await put("interaction_attachments", { id: id("att"), org_id: o, interaction_id: i, donor_id: p, asset_id: "asset_x", filename: "scan.png", mime: "image/png", bytes: 12, ...stamp });
  },
  "money.pledges": (o, p) => put("pledges", { id: id("pl"), org_id: o, donor_id: p, amount: 600, due_date: day(40), status: "open", ...stamp }),
  "money.plans": (o, p) => put("recurring_subscriptions", { id: id("sub"), org_id: o, donor_id: p, stripe_subscription_id: id("stripe"), amount: 20, interval: "month", status: "active", current_period_end: at(12) }),
  "money.sourcePlans": (o, p) => put("giving_recurring", { id: id("gr"), org_id: o, donor_id: p, source_id: `${o}_source`, provider: "givebutter", amount_cents: 1500, confidence: "provider", interval: "month", status: "active", expected_next: day(9) }),
  "money.fundraisers": async (o, p) => {
    const f = id("pf");
    await put("peer_fundraisers", { id: f, org_id: o, giving_page_id: `${o}_page`, name: "Run for the river", email: "runner@example.test", slug: f, person_id: p, status: "active" });
    await put("gifts", { id: id("pfg"), org_id: o, donor_id: `${o}_friend`, amount: 45, date: day(-8), type: "online", peer_fundraiser_id: f, ...stamp });
  },
  "money.failedCharges": (o, p) => put("payment_recovery_events", { id: id("rec"), org_id: o, donor_id: p, type: "payment_failed", detail: { amount: 20 }, created_at: at(-6) }),
  "money.unfinished": (o, p) => put("gift_starts", { id: id("gs"), org_id: o, donor_id: p, email: "start@example.test", amount: 75, frequency: "once", started_at: at(-5), declined_at: at(-5), decline_reason: "card_declined", ...stamp }),
  "atlas.actions": (o, p) => put("atlas_actions", { id: id("act"), org_id: o, donor_id: p, kind: "note", state: "done", line: "Added a note", actor_id: `u_${o}`, place: "person", place_id: p, ...stamp }),
  "programs.guests": (o, p) => put("event_attendees", { id: id("ea"), org_id: o, event_id: `${o}_event`, donor_id: p, name: "A guest", status: "attended" }),
  "programs.memberships": (o, p) => put("memberships", { id: id("mem"), org_id: o, donor_id: p, level_id: `${o}_level`, joined_on: day(-100), starts_on: day(-100), expires_on: day(265), status: "active", ...stamp }),
  "programs.bidders": async (o, p) => {
    const b = id("bid");
    await put("auction_bidders", { id: b, org_id: o, auction_id: `${o}_auction`, donor_id: p, name: "A bidder", email: `${b}@example.test`, bidder_number: 100 + n, token_hash: b, ...stamp });
    await put("auction_bids", { id: id("bd"), org_id: o, auction_id: `${o}_auction`, item_id: `${o}_item`, bidder_id: b, amount: 60, created_at: at(-7), created_by: WHO });
  },
  "programs.shifts": (o, p) => put("volunteer_shifts", { id: id("vs"), org_id: o, person_id: p, date: day(-20), hours: 3, role: "Greeter", ...stamp }),
  "programs.signups": (o, p) => put("volunteer_signups", { id: id("su"), org_id: o, slot_id: `${o}_slot`, person_id: p, status: "confirmed", ...stamp }),
  "programs.grants": (o, p) => put("grants", { id: id("gt"), org_id: o, funder: "A funder", funder_donor_id: p, program: "Reading", status: "awarded", amount_awarded: 900, awarded_at: at(-30), ...stamp }),
  "programs.journeys": async (o, p) => {
    const c = id("cp");
    await put("cultivation_plans", { id: c, org_id: o, donor_id: p, template_id: `${o}_tpl`, template_name: "Welcome", applied_on: day(-3), status: "active", ...stamp });
    await put("cultivation_plan_steps", { id: id("cs"), org_id: o, plan_id: c, seq: 0, step_type: "call", label: "Say hello", due_date: day(5), status: "open" });
  },
  "programs.proposals": (o, p) => put("opportunities", { id: id("op"), org_id: o, donor_id: p, name: "A bigger gift", target_amount: 5000, status: "open", proposal_stage: "asked", expected_close: day(60), ...stamp }),
  "programs.moves": (o, p) => put("moves", { id: id("mv"), org_id: o, donor_id: p, from_stage: "prospect", to_stage: "cultivation", description: "Moved on" }),
  "programs.screenings": (o, p) => put("screening_results", { id: id("scr"), org_id: o, donor_id: p, provider: "A vendor", screened_on: day(-12), capacity_low_cents: 1000000, capacity_high_cents: 5000000, ...stamp }),
  "outreach.recipients": (o, p) => put("campaign_recipients", { id: id("cr"), org_id: o, campaign_id: `${o}_camp`, donor_id: p, email: "reader@example.test", sent_at: at(-10), opened_at: at(-9) }),
  "outreach.newsletters": (o, p) => put("email_marketing_activity", { id: id("ema"), org_id: o, campaign_id: `${o}_news`, donor_id: p, opened: true, occurred_at: at(-11) }),
  "outreach.surveys": (o, p) => put("survey_responses", { id: id("sr"), org_id: o, survey_id: `${o}_survey`, donor_id: p, anonymous: false, submitted_at: at(-13), ...stamp }),
  "outreach.threads": (o, p) => put("threads", { id: id("th"), org_id: o, donor_id: p, next_step_type: "call", next_step_label: "Call them back", due_date: day(6), opened_on: day(-2), owner_id: `u_${o}`, ...stamp }),
  "outreach.drafts": (o, p) => put("thank_you_drafts", { id: id("ty"), org_id: o, donor_id: p, gift_id: `${p}_g1`, body: "Thank you, from all of us." }),
  "outreach.meetingEffects": (o, p) => put("meeting_effects", { id: id("me"), org_id: o, calendar_event_id: id("mecal"), donor_id: p, day: day(4), ...stamp }),
  "outreach.calendar": (o, p) => put("calendar_events", { id: id("cal"), org_id: o, owner_user_id: `u_${o}`, provider: "google", provider_event_id: id("gcal"), title: "Coffee", starts_at: at(1), ends_at: `${day(1)}T16:00:00Z`, person_ids: [p], ...stamp }),
  "outreach.heldMail": (o, p) => put("mail_blocked", { id: id("mb"), org_id: o, donor_id: p, what: "A receipt", kind: "receipt", payload: {}, dedupe_key: id("mbk"), held_reason: "never", ...stamp }),
  "outreach.notGifts": (o, p) => put("insight_reviews", { org_id: o, gift_id: `${p}_g1`, decision: "keep", donor_id: p, ...stamp }),
};
const person = (o, k) => `${o}_p_${k.replace(/\W/g, "_")}`;

const TABLES = ["households", "auction_bids", "auction_bidders", "auction_items", "auctions", "atlas_actions", "calendar_events", "campaign_recipients", "campaigns", "cultivation_plan_steps", "cultivation_plans", "cultivation_templates",
  "custom_field_defs", "org_mail_types", "donor_designations", "donor_materials", "donor_relationships", "email_marketing_activity", "email_marketing_campaigns", "event_attendees", "events", "gift_soft_credits", "gift_starts", "giving_recurring", "giving_sources",
  "grants", "insight_reviews", "interaction_attachments", "mail_blocked", "meeting_effects", "memberships", "membership_levels", "moves", "opportunities", "payment_recovery_events", "person_signals", "pledges",
  "recurring_subscriptions", "screening_results", "survey_responses", "surveys", "thank_you_drafts", "threads", "volunteer_shifts", "volunteer_signups", "volunteer_slots", "volunteer_opportunities",
  "gifts", "peer_fundraisers", "giving_pages", "tasks", "interactions", "donors"];

async function org(o, name) {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team','America/New_York')
           ON CONFLICT (id) DO UPDATE SET timezone='America/New_York', name=EXCLUDED.name, journey_touch_gap_days=DEFAULT`, [o, name, o.replace(/_/g, "-")]);
  for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,can_wealth,can_major_gifts) VALUES ($1,$2,$3,$4,'Pell Hargrove','admin',true,true)
           ON CONFLICT (id) DO UPDATE SET password_hash=EXCLUDED.password_hash, org_id=EXCLUDED.org_id, role='admin', can_wealth=true, can_major_gifts=true, deactivated_at=NULL`, [`u_${o}`, o, `admin@${o}.test`, bcrypt.hashSync("loadtest1234", 4)]);
  await donor(o, `${o}_friend`, "Odalys Fenwick");
  await put("gifts", { id: `${o}_friend_gift`, org_id: o, donor_id: `${o}_friend`, amount: 50, date: day(-33), type: "cash", ...stamp });
}
async function donor(o, p, name = "Corin Ashby") {
  await put("donors", { id: p, org_id: o, name, email: `${p}@example.test`, stage: "prospect", ...stamp });
}
// What the rows above hang from: an event, a level, a journey, and so on.
async function around(o) {
  await put("giving_sources", { id: `${o}_source`, org_id: o, provider: "givebutter", display_name: "Givebutter", status: "active", ...stamp });
  await put("giving_pages", { id: `${o}_page`, org_id: o, title: "River run", slug: `${o}-page`, status: "active" });
  await put("events", { id: `${o}_event`, org_id: o, name: "Spring supper", event_type: "gala", date: day(-25), status: "past" });
  await put("membership_levels", { id: `${o}_level`, org_id: o, name: "Friend", price: 40, term: "12_months", ...stamp });
  await put("auctions", { id: `${o}_auction`, org_id: o, title: "Supper auction", public_slug: `${o}-auction`, opens_at: at(-20), closes_at: at(20), ...stamp });
  await put("auction_items", { id: `${o}_item`, org_id: o, auction_id: `${o}_auction`, title: "A quilt", starting_bid: 10, bid_increment: 5, ...stamp });
  await put("volunteer_opportunities", { id: `${o}_opp`, org_id: o, name: "Front desk", slug: `${o}-desk`, ...stamp });
  await put("volunteer_slots", { id: `${o}_slot`, org_id: o, opportunity_id: `${o}_opp`, date: day(8), start_time: "09:00", end_time: "11:00", ...stamp });
  await put("cultivation_templates", { id: `${o}_tpl`, org_id: o, name: "Welcome", steps: JSON.stringify([{ label: "Say hello", day: 3 }]), journey_enabled: true, ever_enabled: true, ...stamp });
  await put("campaigns", { id: `${o}_camp`, org_id: o, name: "Spring appeal", status: "sent" });
  await put("email_marketing_campaigns", { id: `${o}_news`, org_id: o, name: "May news", provider: "mailchimp", provider_campaign_id: `${o}_news` });
  await put("surveys", { id: `${o}_survey`, org_id: o, slug: `${o}-survey`, title: "How was it?", ...stamp });
}
async function withGifts(o, p) {
  await donor(o, p);
  await put("gifts", { id: `${p}_g1`, org_id: o, donor_id: p, amount: 120, date: day(-35), type: "cash", payment_method: "Check", ...stamp });
  await put("gifts", { id: `${p}_g2`, org_id: o, donor_id: p, amount: 80, date: day(-390), type: "cash", payment_method: "Check", ...stamp });
}

const signIn = async o => (await api("POST", "/auth/login", null, { email: `admin@${o}.test`, password: "loadtest1234" })).body.token;
// The page: both requests, as the browser sends them. `plain`: every check and every stored fact off.
async function open(tok, p, { plain = false } = {}) {
  const headers = { authorization: `Bearer ${tok}`, ...(plain ? { "x-steward-plain-reads": "1" } : {}) };
  const out = { parts: {}, status: [], trips: 0 };
  for (const u of [`/donors/${enc(p)}/profile`, `/donors/${enc(p)}/bundle?` + below(p).map(x => "p=" + enc(x)).join("&")]) {
    const r = await fetch(BASE + u, { headers });
    out.status.push(r.status);
    const m = /trips;desc="(\d+)"/.exec(r.headers.get("server-timing") || "");
    out.trips += m ? Number(m[1]) : NaN;
    // A file's link is signed for the moment it was asked for, so the signature is not part of the answer.
    const text = (await r.text()).replace(/\?e=\d+&s=[0-9a-f]+/g, "?signed");
    Object.assign(out.parts, r.status === 200 ? JSON.parse(text) : { [u]: text });
  }
  return out;
}
function differ(a, b, where = "") {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a && b && typeof a === "object" && typeof b === "object") for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = differ(a[k], b[k], `${where}.${k}`); if (d) return d; }
  return `${where}: ${JSON.stringify(a === undefined ? null : a).slice(0, 90)} against ${JSON.stringify(b === undefined ? null : b).slice(0, 90)}`;
}
// Insights and scores are worked out again behind a change, on a queue: how far along that is, is not what is asked here.
const steady = parts => Object.fromEntries(Object.entries(parts).filter(([k]) => !/\/(status|scores|insights|journey-suggestion)|^\/insights/.test(k)));
const MAIL = Object.values(require("../../server/mail/mailTypes").BY_KEY).find(t => t.audience !== "chosen");
// Nobody in the list is being worked out in the background, so two reads a moment apart agree.
async function settled(tok, people) {
  await each(people, p => open(tok, p));
  return waitFor(async () => {
    const st = await each(people, async p => (await api("GET", `/donors/${enc(p)}/status`, tok)).body || { updating: true });
    const ins = await api("GET", `/insights/donor/${enc(people[0])}`, tok);
    return st.every(s => !s.updating) && ins.status === 200 && !ins.body.preparing;
  }, { timeout: 90000, interval: 300 });
}
async function each(list, fn, lanes = 3) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: lanes }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k]); } }));
  return out;
}

async function fix96() {
  const kinds = require("../../server/core/personHas").kinds();
  const without = kinds.filter(k => !ROWS[k]);
  ok(`FIX-96: every kind a check covers has a person with exactly one row of it (${kinds.length} kinds)`, without.length === 0 && kinds.length > 30, without);
  await org(ORG, "Profile Speed Kinds"); await org(OTHER, "Profile Speed Other"); await around(ORG);
  const NONE = `${ORG}_p_none`, ALL = `${ORG}_p_all`, FULL = `${ORG}_p_full`;
  for (const p of [NONE, ALL, FULL]) await withGifts(ORG, p);
  const asked = kinds.filter(k => ROWS[k]);
  for (const k of asked) { await withGifts(ORG, person(ORG, k)); await ROWS[k](ORG, person(ORG, k)); await ROWS[k](ORG, ALL); }
  // A full history, the shape the brief measured: years of gifts, a monthly plan, and calls, emails, meetings and notes.
  for (const p of [ALL, FULL]) {
    for (let i = 0; i < 40; i++) await put("gifts", { id: id("ag"), org_id: ORG, donor_id: p, amount: 20 + i, date: day(-60 * (i + 2)), type: "cash", ...stamp });
    for (let i = 0; i < 12; i++) await put("interactions", { id: id("ai"), org_id: ORG, donor_id: p, type: ["call", "email", "meeting", "note"][i % 4], note: "We spoke", date: day(-9 * (i + 1)), created_by: `u_${ORG}` });
    await put("tasks", { id: id("tk"), org_id: ORG, donor_id: p, title: "Send the report", due: day(3), done: 0, ...stamp });
  }
  await ROWS["money.plans"](ORG, FULL);
  const tok = await signIn(ORG), tokOther = await signIn(OTHER);
  const people = [NONE, ALL, FULL, ...asked.map(k => person(ORG, k))];
  ok("FIX-96: the fixture's scores and insights are worked out", !!(await settled(tok, people)));

  const pages = await each(people, async p => ({ p, mine: await open(tok, p), plain: await open(tok, p, { plain: true }) }));
  const wrong = pages.map(x => ({ p: x.p, at: x.mine.status.join() !== "200,200" ? x.mine.status : differ(x.mine.parts, x.plain.parts) })).filter(x => x.at);
  ok(`FIX-96: ${pages.length} people, ${pages.length * Object.keys(pages[0].mine.parts).length} parts: a page that asks only about what they have is the page that asks about everything`, wrong.length === 0, wrong.slice(0, 6));
  // A row that changes nothing on the page would prove nothing, so each is held against the person with none.
  const bare = x => JSON.stringify(x.plain.parts).split(x.p).join("WHO");
  const none = bare(pages[0]);
  const unseen = pages.slice(3).filter(x => bare(x) === none).map(x => x.p);
  ok("FIX-96: and each of those rows shows somewhere on its person's page", unseen.length === 0, unseen);
  const [none0, all, full] = pages;
  console.log(`   statements for one open: two gifts ${none0.mine.trips}, a full history ${full.mine.trips} (every check off ${full.plain.trips}), one of all ${kinds.length} kinds at once ${all.mine.trips} (${all.plain.trips})`);
  ok(`FIX-96: a person with a full history opens in ${BUDGET} statements or fewer`, full.mine.trips <= BUDGET, { trips: full.mine.trips, most: BUDGET });
  ok(`FIX-96: and somebody with one of all ${kinds.length} kinds at once in ${BUDGET_ALL} or fewer`, all.mine.trips <= BUDGET_ALL, { trips: all.mine.trips, most: BUDGET_ALL });

  // ── NOTHING GOES STALE, AND NOTHING CROSSES OVER. Each change is made, and the very next open is read: it has the change
  // in it, it is the plain page, and the other organization's page never has it.
  const THEIRS = `${OTHER}_friend`, part = (o, path) => (o.parts[path] || {}).body;
  await open(tokOther, THEIRS); await settled(tokOther, [THEIRS]); await open(tok, FULL);
  const lifetime = o => part(o, `/donors/${FULL}/status`).glance.lifetime.cents;
  const fields = (o, who) => part(o, `/donors/${who}/custom-fields`).map(f => f.label).join();
  const mail = (o, who) => part(o, `/donors/${who}/blocked-mail`).line;
  const before = await open(tok, FULL), theirs = await open(tokOther, THEIRS), stale = [], crossed = [];
  const changes = [
    ["a gift", () => put("gifts", { id: id("new"), org_id: ORG, donor_id: FULL, amount: 500, date: day(-1), type: "cash", ...stamp }), o => lifetime(o) === lifetime(before) + 50000],
    ["the first pledge", () => ROWS["money.pledges"](ORG, FULL), o => (part(before, `/donors/${FULL}/pledges`) || []).length === 0 && part(o, `/donors/${FULL}/pledges`).length === 1],
    ["an organization setting", () => q("UPDATE orgs SET journey_touch_gap_days=11 WHERE id=$1", [ORG]), o => part(o, `/donors/${FULL}/journeys`).touchGapDays === 11],
    ["a custom field", () => put("custom_field_defs", { id: id("cf"), org_id: ORG, entity: "donor", key: "shoe_size", label: "Shoe size", type: "text", ...stamp }), o => /Shoe size/.test(fields(o, FULL))],
    ["a mail type", () => api("POST", `/mail-types/${MAIL.key}`, tok, { on: true, audience: "everyone", confirm: true }), o => mail(o, FULL).includes(MAIL.short) && !mail(before, FULL).includes(MAIL.short)],
  ];
  for (const [what, change, shows] of changes) {
    await change();
    const now = await open(tok, FULL), plain = await open(tok, FULL, { plain: true }), other = await open(tokOther, THEIRS);
    if (now.status.join() !== "200,200" || !shows(now)) stale.push(`${what}: not on the next open`);
    const d = differ(steady(now.parts), steady(plain.parts)); if (d) stale.push(`${what}: ${d}`);
    const c = differ(steady(other.parts), steady(theirs.parts)); if (c) crossed.push(`${what}: ${c}`);
  }
  ok("FIX-96: a gift, a first pledge, a setting, a custom field and a mail type changed a moment ago are all on the very next open", stale.length === 0, stale);
  ok("FIX-96: and none of them reaches another organization's page", crossed.length === 0, crossed);
  const away = await open(tokOther, FULL);
  ok("FIX-96: another organization asking for this person's page is told there is nobody, twice", away.status.join() === "404,404", away.status);

  // ── SOMEBODY WHO SEES ONLY THE PEOPLE ASSIGNED TO THEM (ACCESS-2) opens the same person: every part answers, it is the
  // page with every check and kept fact off, and a household handed to somebody else is out of their sight on the next open.
  const FEW = `u_${ORG}_few`, HEAD = `${ORG}_head`, HOME = `${ORG}_home`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,sees,can_wealth) VALUES ($1,$2,$3,$4,'Tamsin Holloway','staff','assigned',true)
           ON CONFLICT (id) DO UPDATE SET role='staff', sees='assigned', deactivated_at=NULL`, [FEW, ORG, `few@${ORG}.test`, bcrypt.hashSync("loadtest1234", 4)]);
  await donor(ORG, HEAD, "Rosalind Ashby");
  await put("households", { id: HOME, org_id: ORG, name: "The Ashbys", primary_donor_id: HEAD });
  await q("UPDATE donors SET assigned_to=$1 WHERE org_id=$2 AND id = ANY($3)", [FEW, ORG, [NONE, ALL, HEAD]]);
  await q("UPDATE donors SET household_id=$1 WHERE org_id=$2 AND id = ANY($3)", [HOME, ORG, [HEAD, FULL]]);
  await ROWS["outreach.threads"](ORG, FULL);
  const tokFew = (await api("POST", "/auth/login", null, { email: `few@${ORG}.test`, password: "loadtest1234" })).body.token;
  await settled(tok, [NONE, ALL, FULL]);
  const few = [];
  for (const p of [NONE, ALL, FULL, FULL]) {   // FULL twice: the second open has what the first one kept
    const mine = await open(tokFew, p), plain = await open(tokFew, p, { plain: true });
    const bad = Object.entries(mine.parts).filter(([k, v]) => v.status !== 200 && !((plain.parts[k] || {}).status === v.status && v.status < 500)).map(([k, v]) => `${k} ${v.status}`);
    const d = mine.status.join() !== "200,200" ? mine.status.join() : bad.join() || differ(steady(mine.parts), steady(plain.parts));
    if (d) few.push(`${p}: ${d}`);
  }
  ok("FIX-96: somebody who sees only the people assigned to them opens the same page, every part answered", few.length === 0, few);
  const everAny = o => part(o, `/threads?donorId=${FULL}`) || {};
  await q("UPDATE households SET primary_donor_id=NULL WHERE id=$1", [HOME]);
  await q("UPDATE donors SET assigned_to=$1 WHERE id=$2", [FEW, FULL]);
  const moved = await open(tokFew, FULL), movedPlain = await open(tokFew, FULL, { plain: true });
  ok("FIX-96: and what they may see is worked out again when a household changes hands", moved.status.join() === "200,200" && JSON.stringify(everAny(moved)) === JSON.stringify(everAny(movedPlain)) && !differ(steady(moved.parts), steady(movedPlain.parts)), differ(steady(moved.parts), steady(movedPlain.parts)));

  // ── THE MARK THAT SAYS INSIGHTS ARE STILL TRUE is read on the first open after any change, so it never puts every gift in
  // order (FIX-301 had it sort 180,000 to say what stock is called), and stock described in other words still moves it.
  const facts = require("../../server/orgs/orgFacts"), real = facts.rows, markOf = require("../../server/insights/insightsData").fingerprint;
  let said = null;
  facts.rows = (o, reads, sql, args) => { if (reads.includes("gifts")) said = { sql, args }; return real(o, reads, sql, args); };
  const sorts = [], marks = [], STOCK = `${ORG}_stock`;
  try {
    await put("gifts", { id: STOCK, org_id: ORG, donor_id: FULL, amount: 500, date: day(-40), type: "stock", stock_shares: 40, stock_ticker: "ACME" });
    marks.push(await markOf(ORG));
    await q("UPDATE gifts SET stock_shares=41 WHERE id=$1", [STOCK]);
    marks.push(await markOf(ORG));
  } finally { facts.rows = real; }
  // In a small test database Postgres walks the ids in order instead of sorting, so that way is shut for the look at the plan.
  const DB = require("../../db");
  const plan = await DB.withTransaction(async c => {
    await DB.queryTx(c, "SELECT set_config('enable_indexscan','off',true), set_config('enable_indexonlyscan','off',true)");
    return (await DB.queryTx(c, `EXPLAIN (FORMAT JSON) ${said.sql}`, said.args))[0]["QUERY PLAN"][0].Plan;
  });
  const readsGifts = n => n["Relation Name"] === "gifts" || (n.Plans || []).some(readsGifts);
  const walk = n => { if (/Sort/.test(n["Node Type"]) && readsGifts(n)) sorts.push(n["Sort Key"]); (n.Plans || []).forEach(walk); };
  walk(plan);
  ok("FIX-96: the mark that says Insights are still true never sorts every gift, and moves when stock is described differently", sorts.length === 0 && marks[0] !== marks[1], { sorts, marks });

  // ── PERMISSIONS ARE ASKED EVERY TIME.
  const rail = o => part(o, `/donors/${FULL}/rail`) || {};
  const could = !!rail(await open(tok, FULL)).wealth;
  await q("UPDATE users SET role='member', can_wealth=false WHERE id=$1", [`u_${ORG}`]);
  const cannot = !rail(await open(tok, FULL)).wealth;
  await q("UPDATE users SET deactivated_at=NOW() WHERE id=$1", [`u_${ORG}`]);
  const shut = (await open(tok, FULL)).status;
  await q("UPDATE users SET role='admin', can_wealth=true, deactivated_at=NULL WHERE id=$1", [`u_${ORG}`]);
  ok("FIX-96: a permission taken away is gone on the next open, and so is a seat", could && cannot && shut.every(x => x === 401 || x === 403), { could, cannot, shut });
  return { tok, tokOther, NONE, FULL };
}

module.exports = { fix96, open, differ, ROWS, BUDGET, ORG, OTHER, put, day, stamp };
if (require.main === module) fix96().then(() => require("../helpers").closeDb()).then(() => require("../helpers").summary && process.exit(0)).catch(e => { console.error(e); process.exit(1); });
