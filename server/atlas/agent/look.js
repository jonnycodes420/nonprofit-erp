// server/atlas/agent/look.js · AGENT-6. THE OTHER READ-ONLY TOOLS: figure, reasons, gifts, person, screen, org, definitions.
//
// Nothing is worked out here that a screen doesn't already show. A total is a figure (server/figures), asked as her
// through GET /figures/:source/rows or Ask's own plan engine (server/ai/askEngine.js), and carries the source its
// <Figure> opens. A person is the profile's read. Every id the model hands over is looked up in her own org, by a route
// that answers 404 for anything she may not open.
"use strict";
const PEOPLE = require("../../donors/peopleByIds");
const { toCents } = require("../../money/cents");
const { usd, day, addMonths, ago, untrusted, qs } = require("./words");
const { personRow, card } = require("./find");
const { largestGifts } = require("../../../shared/numbers/largestGift");
const B = require("./basis");

const PORTFOLIO = "This person sees only the people assigned to them, so Atlas can't give a total for the whole organization. find_people and person work.";
const lc = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const err = error => ({ result: { error } });
const closed = ctx => require("../../auth/portfolio").isScoped(ctx.req.user);

// A figure as the model reads it and as the card draws it. `ref` is how a reply points at it.
function figureOf(ctx, f) {
  const ref = `f${++ctx.figures.n}`;
  // FIX-92 item 5: a figure with no value is not 0. Retention on 9 givers was handed over as "null%", percent 0, and said as 0%.
  if (f.value == null && f.cents == null && f.kind !== "money") return { ref: null, label: f.label, value: "not enough on file to say", ...(f.blank ? { why: f.blank } : {}) };
  const shown = f.kind === "money" ? usd(f.cents != null ? f.cents : toCents(f.value || 0)) : f.kind === "percent" ? `${f.value}%` : Number(f.value || 0).toLocaleString("en-US");
  // The days it covers and what it counts, by code (basis.js): on the card, and read by the model.
  const period = f.period || B.periodOf(f.source, f.span, ctx.today), basis = B.basisOf(f, f.span, { today: ctx.today, fyMonth: ctx.ask ? ctx.ask.fyStartMonth : null });
  const label = String(f.label || "").replace(/ · \d{4}-\d\d-\d\d to \d{4}-\d\d-\d\d$/, "");   // its days are said by `period`
  const part = { ref, label, shown, period, basis, kind: f.kind, source: f.source, definition: f.definition || "", span: f.span || null,
    ...(f.kind === "money" ? { cents: f.cents != null ? f.cents : toCents(f.value || 0) } : f.kind === "percent" ? { percent: Number(f.value) } : { count: Number(f.value) }) };
  ctx.figures.by.set(ref, part);
  return { ref, label, value: f.value == null ? "not enough on file to say" : shown, period, basis };
}
async function sourceFigure(ctx, key, params, kind, label) {
  const r = await ctx.get(`/figures/${key}/rows?${qs({ ...params, pageSize: 10 })}`);
  if (r.status >= 300) return null;
  const b = r.body;
  return { raw: b, fig: figureOf(ctx, { label: label || b.label, kind, value: b.value, cents: kind === "money" ? b.cents : null, source: { key, params }, definition: b.sentence }) };
}

// ── figure ──────────────────────────────────────────────────────────────────
const METRICS = ["raised", "gift_count", "donor_count", "average_gift", "median_gift", "largest_gift", "new_donor_count", "recaptured_count", "retention_rate",
  "first_year_retention", "lapsed_count", "recurring_monthly_value", "recurring_donors", "pledged_outstanding", "volunteer_count", "volunteer_hours", "event_revenue", "campaign_progress",
  "lybunt", "unthanked", "calls_to_make"];
const PERIODS = ["this_year", "last_year", "this_month", "last_month", "this_quarter", "last_quarter", "this_week", "last_12_months", "all_time", "dates"];
const GROUPS = ["none", "month", "quarter", "year", "fund", "campaign", "event", "payment_method", "city", "state", "owner", "tag"];
function named(list, said, what) {
  const want = lc(said);
  const hit = list.find(x => x.id === said) || list.find(x => lc(x.name) === want);
  if (hit) return { id: hit.id };
  const some = list.filter(x => lc(x.name).includes(want));
  if (some.length === 1) return { id: some[0].id };
  return { error: some.length ? `"${said}" could be ${some.slice(0, 6).map(x => x.name).join(", ")}. Ask which.` : `There is no ${what} called "${said}". ${list.length ? `They are: ${list.slice(0, 25).map(x => x.name).join(", ")}.` : `None are on file.`}` };
}
async function figure(input, ctx) {
  if (closed(ctx)) return err(PORTFOLIO);
  const [E, C] = [require("../../ai/askEngine"), await import("../../../shared/askCatalog.js")];
  const actx = ctx.ask || (ctx.ask = await E.askContext(ctx.orgId));
  const T = require("../../../shared/numbers/orgTime");
  if (!METRICS.includes(input.name)) return err(`figure name is one of ${METRICS.join(", ")}.`);
  if (input.name === "lybunt") {
    const cur = C.resolvePeriod({ kind: "this_year" }, actx), prev = C.resolvePeriod({ kind: "last_year" }, actx);
    const p = { kind: "lybunt", from: cur.from, to: cur.to, prevFrom: prev.from, prevTo: prev.to };
    const [n, c] = await Promise.all([sourceFigure(ctx, "bunt", { ...p, measure: "count" }, "count", "Gave last year, not yet this year"), sourceFigure(ctx, "bunt", { ...p, measure: "sum" }, "money", "What they gave last year")]);
    return n && c ? { result: { figures: [n.fig, c.fig] } } : err("That figure couldn't be read.");
  }
  if (input.name === "unthanked") {
    // FIX-64 item 5: Home's own window (it was the last 365 days, with no words for it)
    const since = await require("../../../shared/numbers/stewardStart").stewardStartFor(require("../../../db").query, ctx.orgId);
    const s = await sourceFigure(ctx, "unthanked", { since }, "count", `Gifts not yet thanked ${require("../../../shared/numbers/thankWindow").sinceWords(since)}`);
    const m = await sourceFigure(ctx, "unthanked", { since, measure: "sum" }, "money", "What those gifts come to");   // ATLAS-28: it gave a count and no dollars
    // FIX-86 item 1 (fleet: "Nobody is waiting for a thank-you right now", beside 13 gifts from before Steward not thanked)
    const TB = require("../../../shared/numbers/thankBacklog"), b = await TB.backlog(require("../../../db").query, ctx.orgId, since);
    const old = b.before.n ? await sourceFigure(ctx, "thanks-before", {}, "money", "Not thanked, from before Steward") : null;
    if (s && m && b.before.n) return { result: { figures: [s.fig, m.fig, ...(old ? [old.fig] : [])], note: `${TB.beforeWords(b)} Say so; never say everyone is thanked. They are in Acknowledgments, under From before you used Steward.` } };
    return s && m ? { result: { figures: [s.fig, m.fig] } } : err("That figure couldn't be read.");
  }
  if (input.name === "calls_to_make") {
    const r = await ctx.get("/home/calls");
    if (r.status >= 300) return err("Home's calls couldn't be read.");
    const c = r.body.count, people = r.body.rows.filter(x => x.donorId);
    return { result: { figures: [figureOf(ctx, { label: c.label, kind: "count", value: c.value, source: c.source, definition: c.definition })],
      people: people.map(x => ({ id: x.donorId, name: x.name, gave: usd(toCents(x.amount)), gave_on: day(x.date), why: x.reason })) },
      people: people.map(x => ({ donorId: x.donorId, name: x.name, records: 1, recordIds: [x.donorId], reason: `${usd(toCents(x.amount))} on ${day(x.date)}: ${x.reason}` })) };
  }
  if (input.name === "retention_rate") return { result: await retentionSaid(ctx) };
  const filters = {};
  for (const [k, list] of [["fund", actx.funds], ["campaign", actx.campaigns], ["event", actx.events]]) if (input[k]) {
    const h = named(list, input[k], k); if (h.error) return err(h.error); filters[k] = h.id;
  }
  const period = input.period === "dates" ? { kind: "custom", from: input.from, to: input.to } : { kind: PERIODS.includes(input.period) ? input.period : "this_year" };
  // Every gift on file, the one figure Finance and Reports' All time show: a gift with no date is in it too.
  if (input.name === "raised" && input.period === "all_time" && !Object.keys(filters).length && !(Number(input.top) > 0) && (!input.group_by || input.group_by === "none")) {
    const s = await sourceFigure(ctx, "gifts-all", {}, "money", "Raised all time");
    return s ? { result: { figures: [s.fig] } } : err("That figure couldn't be read.");
  }
  const top = Number(input.top) > 0 ? Math.min(50, Math.floor(Number(input.top))) : null;
  const v = C.validatePlan({ metric: input.name, kind: top ? "who" : "metric", period, ...(input.compare_with_last_year ? { compare: "last_year" } : {}),
    ...(input.group_by && input.group_by !== "none" ? { groupBy: input.group_by } : {}), ...(Object.keys(filters).length ? { filters } : {}), ...(top ? { top } : {}) }, actx);
  if (!v.ok) return err(`Steward can't answer ${v.refused}.`);
  const o = await E.runPlan(ctx.orgId, v.plan, actx, ctx.figureDeps);
  const add = (f, span = o.period, period = null) => figureOf(ctx, { label: f.label, kind: f.kind === "hours" ? "count" : f.kind, value: f.value, cents: f.cents, source: f.source, definition: f.definition, span, period });
  const byTime = ["month", "quarter", "year"].includes(v.plan.groupBy);
  const figures = [];
  if (o.value) figures.push(add(o.value));
  if (o.compare) figures.push(add(o.compare, o.comparePeriod));
  let change;
  if (o.compare && o.period && o.comparePeriod) {
    if (v.plan.metric === "raised" && !v.plan.filters) {
      const d = await sourceFigure(ctx, "giving-difference", { from: o.period.from, to: o.period.to, prevFrom: o.comparePeriod.from, prevTo: o.comparePeriod.to }, "money", "Ahead of or behind last year");
      if (d) { figures.push(d.fig); change = d.raw.cents < 0 ? "down" : d.raw.cents > 0 ? "up" : "level"; }
    }
    if (o.changeFig) figures.push(add(o.changeFig));
  }
  for (const f of o.parts || []) figures.push(add(f));
  const people = (o.people || []).slice(0, top || 25);
  return { result: { what: o.words, ...(o.period ? { window: `${day(o.period.from)} to ${day(o.period.to)}` } : {}), ...(o.comparePeriod ? { compared_with: `${day(o.comparePeriod.from)} to ${day(o.comparePeriod.to)}` } : {}),
    figures, ...(change ? { giving_is: change } : {}), ...(o.largestFrom ? { from_person: o.largestFrom } : {}),
    ...(o.groups ? { groups: o.groups.slice(0, 24).map(g => ({ name: g.key, entity: true, ...add(g.value, o.period, byTime ? g.key : null), ...(g.compare ? { last_year: add(g.compare, o.comparePeriod, byTime ? `${g.key}, a year earlier` : null).value } : {}) })) } : {}),
    ...(o.people ? { people_in_all: o.peopleCount != null ? o.peopleCount : o.people.length, people: people.map(p => ({ id: p.donorId, name: p.name, gave: p.cents != null ? usd(p.cents) : null, detail: p.detail || undefined })) } : {}) },
    people: people.filter(p => p.donorId).map(p => ({ donorId: p.donorId, name: p.name, records: p.records || 1, recordIds: p.recordIds || [p.donorId], ...(o.period ? { inWindow: p.cents != null ? usd(p.cents) : null, windowSaid: B.spanWords(o.period.from, o.period.to, ctx.today) } : { lifetime: p.cents != null ? usd(p.cents) : null }) })),
    ...(o.people ? { list: { ids: o.people.filter(p => p.donorId).map(p => p.donorId), said: [o.words], total: o.peopleCount || o.people.length, loosen: [], left: [] } } : {}) };
}

// FIX-92 item 5: RETENTION IS HOME'S: the same figure, the same two years and the same words, read from the card Home
// draws (server/reports/homeCards.js). With too few givers it is the two counts, and no percent is handed over.
async function retentionSaid(ctx) {
  const h = await ctx.get("/home/cards"), r = h.status < 300 && h.body && h.body.retention;
  if (!r) return { error: "Home's retention couldn't be read just now." };
  if (!r.sentence) return { figures: [], retention: `Nobody gave in ${r.prevLabel}, so there is nothing to measure retention against. Say so.` };
  const [rate, kept, prior] = await Promise.all([r.thin ? null : sourceFigure(ctx, "retention", {}, "percent", "Retention"), sourceFigure(ctx, "retention-retained", {}, "count", `Gave again in ${r.label}`), sourceFigure(ctx, "retention-prior", {}, "count", `Gave in ${r.prevLabel}`)]);
  return { figures: [rate, kept, prior].filter(Boolean).map(f => f.fig), retention: [r.sentence, r.floorWhy].filter(Boolean).join(" "),
    ...(r.thin ? { note: "Say the two counts and why, in these words, as Home does. There is no rate: never give a percent." } : { note: "This is Home's figure. Say it with its two counts and years." }) };
}

// ── reasons ─────────────────────────────────────────────────────────────────
const TOPICS = ["giving_change", "who_to_call", "retention", "stopped_monthly", "second_gift"];
// The rows whose person may be called: none marked do not call or not to be contacted (everyone.js mayCall).
async function callable(ctx, rows) {
  if (!rows.length) return rows;
  const may = new Set((await require("../../../shared/numbers/everyone").mayCall(ctx.query, ctx.orgId, rows.map(r => r.donorId))).filter(p => !p.do_not_call).map(p => p.id));
  return rows.filter(r => may.has(r.donorId));
}
// This week's five as Home has them for her (weekFive.js pick), without anybody who isn't to be called.
async function homesFive(ctx) {
  const r = await ctx.get("/home/five"), open = r.status < 300 && r.body && Array.isArray(r.body.open) ? r.body.open.filter(f => f.donorId) : [];
  return (await callable(ctx, open)).map(f => ({ donorId: f.donorId, name: f.name, reason: f.what || f.pill, cents: f.stakeCents }));
}
const WHY_KEY = { who_to_call: "call", retention: "retention", stopped_monthly: "stopped", second_gift: "second" };
async function reasons(input, ctx) {
  if (closed(ctx)) return err(PORTFOLIO);
  if (!TOPICS.includes(input.topic)) return err(`topic is one of ${TOPICS.join(", ")}.`);
  const hide = id => ctx.privacy && ctx.privacy.on && ctx.privacy.clientIds.has(id);
  if (input.topic === "giving_change") {
    const { MOVES } = require("../../../shared/numbers/givingMoves");
    const E = require("../../ai/askEngine"), C = await import("../../../shared/askCatalog.js");
    const actx = ctx.ask || (ctx.ask = await E.askContext(ctx.orgId));
    const cur = C.resolvePeriod({ kind: "this_year" }, actx), prev = C.resolveCompare("last_year", cur);
    const span = { from: cur.from, to: cur.to, prevFrom: prev.from, prevTo: prev.to };
    const [now, then, diff, ...moves] = await Promise.all([
      sourceFigure(ctx, "gifts", { from: span.from, to: span.to }, "money", "Giving this year so far"), sourceFigure(ctx, "gifts", { from: span.prevFrom, to: span.prevTo }, "money", "Same stretch last year"),
      sourceFigure(ctx, "giving-difference", span, "money", "Ahead of or behind last year"),
      ...Object.keys(MOVES).map(kind => sourceFigure(ctx, "giving-moves", { ...span, kind }, "money", MOVES[kind].label).then(x => x && { kind, ...x }))]);
    if (!now || !then || !diff || moves.some(m => !m)) return err("Giving this year against last couldn't be read.");
    const down = diff.raw.cents < 0;
    const ranked = moves.filter(m => m.raw.totalRows > 0).sort((a, b) => (down ? a.raw.cents - b.raw.cents : b.raw.cents - a.raw.cents));
    const named = [];
    const out = ranked.map((m, i) => ({ rank: i + 1, reason: m.fig.label, ref: m.fig.ref, dollars: m.fig.value, people_count: m.raw.totalRows, pulls: m.raw.cents < 0 ? "down" : m.raw.cents > 0 ? "up" : "neither",
      largest: m.raw.rows.filter(r => r.donorId && !hide(r.donorId)).slice(0, 5).map(r => { named.push({ donorId: r.donorId, name: r.name, kind: m.kind, records: 1, recordIds: [r.donorId], reason: r.detail }); return { id: r.donorId, name: r.name, change: usd(toCents(r.amount)), amounts: r.detail }; }) }));
    const cannotSee = "Steward can't see why a person stopped or gave less; it can show who, and how much.";
    const held = (m, more) => { const f = ctx.figures.by.get(m.fig.ref); return { ref: f.ref, label: f.label, shown: f.shown, cents: f.cents, ...more }; };
    // What why.js words the answer from: every group, and the totals they foot to.
    ctx.why = { window: `${day(span.from)} to ${day(span.to)}`, compared: `${day(span.prevFrom)} to ${day(span.prevTo)}`, now: held(now), then: held(then), diff: held(diff), cannotSee,
      groups: ranked.map((m, i) => held(m, { people: m.raw.totalRows, ids: out[i].largest.map(p => p.id) })) };
    return { result: { window: `${day(span.from)} to ${day(span.to)}`, compared_with: `${day(span.prevFrom)} to ${day(span.prevTo)}`, giving_is: down ? "down" : diff.raw.cents > 0 ? "up" : "level",
      figures: [now.fig, then.fig, diff.fig], reasons_worth_the_most_first: out, cannot_see: cannotSee }, people: named };
  }
  const key = WHY_KEY[input.topic];
  const a = await require("../../ai/why").answer(ctx.orgId, key, { user: ctx.me.id }, ctx.figureDeps);
  const ret = key === "retention" ? await retentionSaid(ctx) : null;   // FIX-92: never a rate of the Why engine's own
  if (ret && (!a || !(a.reasons || []).length)) return { result: ret };
  const home = key === "call" ? (await homesFive(ctx)).filter(p => !hide(p.donorId)) : [];
  if (!home.length && (!a || !(a.reasons || []).length)) return { result: { nothing: key === "call" ? "Nothing pressing is on file: no large gift waiting for thanks, no ask past its date, no failed card. The next best calls are people who gave last year and not yet this year: find_people with status lybunt, purpose call." : "Nothing on file answers that.", cannot_see: (a && a.cantSee) || null } };
  // FIX-91 item 1: who to call is Home's five, in Home's order; the groups above them say what else is waiting.
  // While Home is still working its five out (a new organization), it is the people those groups hold, nobody marked do not call.
  const seen = ((a && a.who) || []).filter(w => w.donorId && !hide(w.donorId));
  const who = home.length ? home : (key === "call" ? await callable(ctx, seen) : seen).slice(0, 10);
  return { result: { ...(home.length ? { who_they_are: "This week's five, as Home and the Call List show them, in that order. Name them in this order. Anyone marked do not call is left out." } : {}), reasons_worth_the_most_first: [...((a && a.reasons) || [])].sort((x, y) => (y.cents || 0) - (x.cents || 0)).map((r, i) => {
    const f = figureOf(ctx, { label: r.label, kind: r.measure === "count" ? "count" : "money", value: r.measure === "count" ? r.count : null, cents: r.cents, source: { key: "why", params: { q: key, part: r.key } }, definition: r.definition });
    return { rank: i + 1, reason: r.label, ref: f.ref, people_count: r.count, dollars: usd(r.cents || 0), means: r.definition }; }),
    people: who.map(w => ({ id: w.donorId, name: w.name, why: w.reason, worth: w.cents ? usd(w.cents) : null })),
    ...(ret || {}),
    steward_suggests: a && a.step ? a.step.label : null, cannot_see: (a && a.cantSee) || null },
    people: who.map(w => ({ donorId: w.donorId, name: w.name, records: 1, recordIds: [w.donorId], reason: w.reason, worth: w.cents ? usd(w.cents) : null })) };
}

// ── gifts ───────────────────────────────────────────────────────────────────
async function gifts(input, ctx) {
  if (closed(ctx)) return err(PORTFOLIO);
  const actx = ctx.ask || (ctx.ask = await require("../../ai/askEngine").askContext(ctx.orgId));
  const p = { from: input.from || "1900-01-01", to: input.to || ctx.today };
  for (const [k, list] of [["fund", actx.funds], ["campaign", actx.campaigns]]) if (input[k]) { const h = named(list, input[k], k); if (h.error) return err(h.error); p[k] = h.id; }
  if (input.person_id) {
    const r = await ctx.get(`/donors/${encodeURIComponent(input.person_id)}`);
    if (r.status >= 300 || !r.body || r.body.deleted_at || (ctx.privacy && ctx.privacy.on && r.body.is_client === true)) return err("There is no person with that id.");
    p.donor = r.body.id;
  }
  if (input.over) { const c = toCents(input.over); if (!(c >= 0)) return err("over needs an amount, like 5000."); p.over = String(c); }
  const limit = Math.min(Math.max(parseInt(input.limit, 10) || 10, 1), 50);
  const params = { ...p, ...(input.sort === "largest" ? { order: "amount" } : {}) };
  const [sum, n, page] = await Promise.all([sourceFigure(ctx, "gifts", p, "money", "Together"), sourceFigure(ctx, "gifts", { ...p, measure: "count" }, "count", "Gifts"), ctx.get(`/figures/gifts/rows?${qs({ ...params, pageSize: limit })}`)]);
  if (!sum || !n || page.status >= 300) return err("Those gifts couldn't be read.");
  const rows = page.body.rows.filter(r => !(ctx.privacy && ctx.privacy.on && ctx.privacy.clientIds.has(r.donorId)));
  // Each giver once, filed as several records or not (sameName.js, as find_people counts them), with the gifts listed.
  // All of them are kept for the cards when every gift that matched is here.
  const from = rows.filter(r => r.donorId), who = [...new Set(from.map(r => r.donorId))].map(donorId => ({ donorId }));
  const givers = (await require("../sameName").collapse(who, null, { query: ctx.query, orgId: ctx.orgId })).rows;
  const giverOf = new Map(givers.flatMap(g => g.recordIds.map(id => [id, g.donorId])));
  const people = givers.map(g => {
    const said = from.filter(r => g.recordIds.includes(r.donorId)).map(r => `${usd(toCents(r.amount))} on ${day(r.date)}`);
    return { donorId: g.donorId, name: from.find(r => r.donorId === g.donorId).name, records: g.records, recordIds: g.recordIds, reason: said.slice(0, 3).join("; ") + (said.length > 3 ? `; and ${said.length - 3} more` : "") };
  });
  ctx.givers = page.body.rows.length === rows.length && Number(page.body.totalRows) === rows.length ? people.map(x => x.donorId) : null;
  return { result: { window: input.from || input.to ? `${day(p.from)} to ${day(p.to)}` : "every gift on file", figures: [n.fig, sum.fig], shown: rows.length,
    gifts: rows.map(r => ({ id: giverOf.get(r.donorId) || r.donorId, name: r.name, amount: usd(toCents(r.amount)), on: day(r.date), fund: r.detail })) },
    people };
}

// ── person ──────────────────────────────────────────────────────────────────
async function person(input, ctx) {
  const r = await ctx.get(`/donors/${encodeURIComponent(String(input.id || ""))}`);
  const d = r.body;
  if (r.status >= 300 || !d || !d.id || d.deleted_at || d.erased_at) return err("There is no person with that id. Find them by name with find_people first.");
  if (ctx.privacy && ctx.privacy.on && d.is_client === true) return err("This person is a client, and your organization keeps clients private, so Atlas can't read their record.");
  const one = [d.id];
  const CS = ctx.privacy && ctx.privacy.on ? await import("../../../shared/clientSafe.js") : null;
  const held = t => (CS ? CS.holdHealth(String(t || "")).text : t);
  const [big, list, facts, life, hh, owed] = await Promise.all([
    largestGifts(ctx.query, ctx.orgId, one), require("../../donors/donorList").cellsFor(ctx.orgId, [d], ["last_contact"]),
    require("../answers").personAnswer({ query: ctx.query, orgId: ctx.orgId, donorId: d.id, today: ctx.today, more: false, viewer: ctx.req && ctx.req.user }),
    require("../../../shared/numbers/lifetime").lifetimeCents(ctx.query, ctx.orgId, one),
    d.household_id ? PEOPLE.othersInHousehold(ctx.query, ctx.orgId, { householdId: d.household_id, donorId: d.id }, ctx.req) : [],
    sourceFigure(ctx, "pledges-open", { donor: d.id }, "money", `Left on ${d.name}'s pledges`),   // Jarvis, 16 Dec: what is left on a pledge could not be answered
  ]);
  const news = await require("../whatsNew").lines(ctx.orgId, d.id, ctx.today).catch(() => []);   // SIGNALS-1: what each product noticed
  const pledges = owed && owed.raw.totalRows ? { figure: owed.fig, open: owed.raw.rows.map(p => ({ left: usd(toCents(p.amount)), next_due: day(p.date), paid_so_far: p.detail })) } : null;
  if (life.has(d.id)) d.total_giving = life.get(d.id) / 100;
  const row = personRow({ ...d, cells: list.get(d.id) || {} }, { donorId: d.id, big: big.get(d.id), window: null, today: ctx.today });
  const typed = new Set(["conversation", "about"]);
  const lines = (facts && facts.facts) || [];
  const touches = (d.interactions || []).filter(i => i.note && String(i.type) !== "gift").slice(0, 8);
  return { result: { ...row, email: d.email || null, employer: d.employer || null, kind: d.kind || null,
    in_household_with: hh.filter(x => !(ctx.privacy && ctx.privacy.on && ctx.privacy.clientIds.has(x.id))).map(x => ({ id: x.id, person: x.name })),
    ...(owed ? { open_pledges: pledges || "none" } : {}),
    lately: news.slice(0, 12).map(x => held(x.line)),
    steward_says: lines.filter(f => !typed.has(f.kind)).map(f => f.line),
    recent_gifts: (d.gifts || []).filter(g => toCents(g.amount) && !g.scheduled).slice(0, 12).map(g => ({ amount: usd(toCents(g.amount)), on: day(g.date), was: ago(String(g.date || "").slice(0, 10), ctx.today), fund: g.fund_name || null, campaign: g.campaign_name || null, thanked: g.thanked === true })),
    about_note: untrusted(held(d.about_them)), timeline: touches.map(i => ({ type: i.type, on: day(i.date), note: untrusted(held(i.note), 400) })) },
    people: [card(row)], facts: facts ? { donorId: d.id, name: d.name } : null };
}

// ── definitions, org, screen ────────────────────────────────────────────────
async function definitions() {
  const { ATLAS_TERMS } = await import("../../../shared/atlasTerms.js");
  return { result: { terms: ATLAS_TERMS.map(t => ({ term: t.term, also_said: t.also, means: t.means, how_to_look: t.ask })), note: "A word for a kind of donor or a number that is not here has no meaning in Steward: ask which of these is meant." } };
}
async function org(_input, ctx) {
  const E = require("../../ai/askEngine"), C = await import("../../../shared/askCatalog.js");
  const actx = ctx.ask || (ctx.ask = await E.askContext(ctx.orgId));
  const o = await require("../../org/atlasAgent").orgFacts(ctx.query, ctx.orgId);
  const cur = C.resolvePeriod({ kind: "this_year" }, actx), last = C.resolvePeriod({ kind: "last_year" }, actx);
  const [mine] = [await ctx.get(`/donors?${qs({ assignedTo: ctx.me.id, limit: 1 })}`)];
  return { result: { organization: o.name, today: day(ctx.today), today_iso: ctx.today, this_fiscal_year: `${cur.from}..${cur.to}`, last_fiscal_year: `${last.from}..${last.to}`,
    twelve_months_ago: addMonths(ctx.today, -12), major_gift_amount: usd(o.majorCents),
    asking: { person: ctx.me.name, role: ctx.me.role, people_assigned_to_them: mine.status < 300 ? mine.body.total : null, sees: closed(ctx) ? "only the people assigned to them" : "everyone" } } };
}
async function screen(_input, ctx) {
  const s = ctx.screen || {};
  const out = { page: s.page || "other" };
  let people = [];
  if (s.donorId) { const p = await person({ id: s.donorId }, ctx); if (!p.result.error) { out.person_open = { id: p.result.id, name: p.result.name }; people = p.people; } }
  if (s.list && s.list.ids.length) {
    const ids = (s.list.selectedIds.length ? s.list.selectedIds : s.list.ids).slice(0, 25);
    const rows = (await PEOPLE.namesByIds(ctx.query, ctx.orgId, ids, ctx.req)).filter(x => !(ctx.privacy && ctx.privacy.on && ctx.privacy.clientIds.has(x.id)));
    out.list = { picked: s.list.selectedIds.length > 0, rows_on_screen: s.list.ids.length, people: rows.map(x => ({ id: x.id, name: x.name })) };
    people = [...people, ...rows.map(x => ({ donorId: x.id, name: x.name, records: 1, recordIds: [x.id] }))];
  }
  if (s.report) out.report = s.report.title || s.report.key;
  // A number on her screen is asked again of its own source, never taken from the browser.
  const figs = [];
  if (!closed(ctx)) for (const f of (s.figures || []).slice(0, 8)) { const x = await sourceFigure(ctx, f.key, f.params, f.kind === "money" ? "money" : f.kind === "percent" ? "percent" : "count", null); if (x) figs.push(x.fig); }
  if (figs.length) out.figures = figs;
  return { result: out, people };
}

module.exports = { figureOf, closed, sourceFigure, figure, reasons, gifts, person, definitions, org, screen, METRICS, PERIODS, GROUPS, TOPICS, PORTFOLIO };
