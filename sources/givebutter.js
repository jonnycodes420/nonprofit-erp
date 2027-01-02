// sources/givebutter.js — BUILD-89S 89e. READING AN ORGANISATION'S GIVEBUTTER.
//
// A Bearer API key. Two resources: transactions (the gifts) and plans (the
// recurring commitments, which Givebutter names).
//
// ── THE SAME HONESTY AS ZEFFY ──────────────────────────────────────────────
// Givebutter's field-level reference could not be read without an account, so
// the field resolution is a DECLARED TABLE and the suite proves every declared
// candidate is actually read. `NEEDS-JONATHAN.md` §6 names the live walk.
//
// ── WHY A FAILED PLAN COMES BACK AS A "FAILED" CONTRACT ROW ────────────────
// Givebutter's webhooks include `plan.failed`, `plan.canceled` and
// `plan.paused`, and the brief says each should raise the missed-payment
// Thread. A plan is not a payment, so there is a temptation to open a second
// channel from the adapter into the runner for it.
//
// There is already a place for this in the ONE contract: a row with status
// `failed` and a recurring reference. 89a never writes such a row as a gift —
// it counts it, and treats the provider SAYING a recurring payment did not
// happen as better evidence than the absence of one, raising the Thread that
// day rather than waiting out the five-day grace. So a stopped plan is
// expressed as exactly that, and no second channel exists to keep in step.

const { firstOf, toCents, toCivilDate, dropNotice, readPageOf, instantOf, listOf } = require("./field.js");
const { attachPeople } = require("./people.js");

// CONNECT-5 · THE WINDOW. /transactions takes no date, so every read, the first and every later one, walks every page
// and names its page size; the first read goes as far back as the account. A refund of an old gift is therefore seen.
const PERMISSION = { step: "permission", label: "Let the key read transactions in Givebutter",
  sentence: "Givebutter accepted this key but has not allowed it to read transactions. Check the key's permissions in Account, then Integrations, then API." };

const BASE = "https://api.givebutter.com/v1";
const PAGE_LIMIT = 100;
const MAX_PLAN_PAGES = 50;

const FIELD_MAP = {
  externalId: ["id", "transaction_id", "transactionId"],
  // CONNECT-2: docs.givebutter.com lists `transacted_at` beside `created_at`;
  // the day the money moved is the gift's date.
  occurredAt: ["transacted_at", "created_at", "createdAt", "date", "captured_at"],
  amount: ["amount", "total", "gross_amount", "grossAmount"],
  fee: ["fee", "fees", "processing_fee", "processingFee", "platform_fee"],
  currency: ["currency", "currency_code"],
  donorEmail: ["email", "donor.email", "contact.email", "giving_space.email", "payer.email"],
  donorFirst: ["first_name", "firstName", "donor.first_name", "contact.first_name"],
  donorLast: ["last_name", "lastName", "donor.last_name", "contact.last_name"],
  donorName: ["giving_space.name", "name", "donor.name", "contact.name", "company"],
  recurringRef: ["plan_id", "planId", "plan.id", "recurring_plan_id", "subscription_id"],
  status: ["status", "transaction_status", "state"],
  memo: ["campaign_title", "campaign.title", "campaign_code", "note", "message"],
  // CONNECT-5: a transaction may name only its contact; and how much came back, when Givebutter totals it. Neither is
  // confirmed against a live account (docs/needs-jonathan/CONNECT-5.md).
  contactId: ["contact_id", "contactId", "contact.id"],
  refundedAmount: ["refunded_amount", "amount_refunded", "refund_amount"],
};

const PLAN_FIELDS = {
  id: ["id", "plan_id", "planId"],
  status: ["status", "state"],
  amount: ["amount", "recurring_amount", "total"],
  email: ["email", "contact.email", "donor.email"],
  first: ["first_name", "firstName", "contact.first_name"],
  last: ["last_name", "lastName", "contact.last_name"],
  name: ["name", "contact.name", "donor.name"],
  lastEvent: ["updated_at", "updatedAt", "last_failed_at", "next_bill_date", "created_at"],
};

// The three plan states the brief names, and only those. A plan that is
// ACTIVE, or one whose state Givebutter has not published, raises nothing —
// silence is not a signal.
const STOPPED_PLAN_STATUSES = ["failed", "canceled", "cancelled", "paused"];

// Given back in full. CONNECT-5: "partially_refunded" is a gift with some of it returned, and "disputed" is money held
// while the bank decides, not money returned. Both used to be read as refunded, so the gift never came in.
// FIX-113: THE STATUSES THAT MEAN PAID, BY NAME. Anything else used to be read as paid. Givebutter's reference gives a
// status no list of values, and one of its two shapes of a transaction has no status at all, so none is still paid.
const PAID = ["succeeded", "paid", "completed", "partially_refunded", "disputed"];
const REFUNDED = ["refunded", "reversed", "chargeback"];
const wasRefunded = x => !!x && (x.refunded === true || (typeof x.refunded === "string" && !!x.refunded && x.refunded !== "false") || !!x.refunded_at);
const FAILED = ["failed", "declined", "canceled", "cancelled", "voided"];
const PENDING = ["pending", "processing", "authorized"];

const dayOf = (v, tz) => toCivilDate(v, tz, { midnightIsDay: true });
function mapTransaction(t, { timezone } = {}) {
  const id = String(firstOf(t, FIELD_MAP.externalId) ?? "").trim();
  if (!id) return { drop: "no_external_id" };

  const cents = toCents(firstOf(t, FIELD_MAP.amount));
  if (cents == null) return { drop: "bad_amount", id };
  if (cents <= 0) return { drop: "not_money_in", id };

  const raw = String(firstOf(t, FIELD_MAP.status) ?? "succeeded").toLowerCase();
  let status = "completed";
  // CONNECT-2: the documented refund mark is on the nested charges:
  // `transactions[].refunded` / `refunded_at`. Every one refunded means the
  // gift came back; CONNECT-5: one of several is part of it. The top-level
  // status words stay as the second belt.
  const nested = Array.isArray(t.transactions) ? t.transactions : [];
  const gone = nested.filter(wasRefunded);
  const said = toCents(firstOf(t, FIELD_MAP.refundedAmount));
  let backCents = said != null && said > 0 ? said : 0;
  if (!backCents) for (const x of gone) backCents += toCents(x.amount) || 0;
  const partial = raw === "partially_refunded" || (gone.length > 0 && gone.length < nested.length) || (backCents > 0 && backCents < cents && !REFUNDED.includes(raw));
  if (REFUNDED.includes(raw) || (gone.length > 0 && !partial)) status = "refunded";
  else if (FAILED.includes(raw)) status = "failed";
  else if (PENDING.includes(raw)) return { drop: "pending", id };
  else if (!PAID.includes(raw)) return { drop: "unknown_status", id };

  const when = dayOf(firstOf(t, FIELD_MAP.occurredAt), timezone);
  if (!when) return { drop: "bad_date", id };

  const first = firstOf(t, FIELD_MAP.donorFirst);
  const last = firstOf(t, FIELD_MAP.donorLast);
  const donorName = String([first, last].filter(Boolean).join(" ").trim()
    || firstOf(t, FIELD_MAP.donorName) || "").trim();

  const fee = toCents(firstOf(t, FIELD_MAP.fee));
  const ref = firstOf(t, FIELD_MAP.recurringRef);
  const backOn = gone.map(x => dayOf(typeof x.refunded === "string" && x.refunded !== "true" ? x.refunded : x.refunded_at, timezone)).filter(Boolean).sort().pop() || null;
  const refundedCents = status === "refunded" ? cents : status === "completed" && backCents > 0 ? Math.min(backCents, cents) : null;

  return {
    refund: refundedCents ? { paymentId: id, totalCents: refundedCents, occurredOn: backOn } : null,
    row: {
      refundedCents,
      externalId: id,
      occurredAt: when,
      amountCents: cents,
      feeCents: fee && fee > 0 ? fee : 0,
      currency: String(firstOf(t, FIELD_MAP.currency) ?? "USD"),
      donorName,
      donorEmail: String(firstOf(t, FIELD_MAP.donorEmail) ?? "").trim(),
      recurringRef: ref ? String(ref).trim() : null,
      status,
      memo: [String(firstOf(t, FIELD_MAP.memo) ?? "").trim(), partial && status === "completed" && !refundedCents ? "Partly refunded in Givebutter" : ""].filter(Boolean).join(". "),
    },
  };
}

// FIX-113: what can still be said about a transaction that isn't a gift yet. Givebutter never says it was a bank payment.
function factsOf(t, timezone) {
  const raw = String(firstOf(t, FIELD_MAP.status) ?? "").toLowerCase(), when = firstOf(t, FIELD_MAP.occurredAt), cents = toCents(firstOf(t, FIELD_MAP.amount));
  return { on: dayOf(when, timezone), at: instantOf(when), cents: cents > 0 ? cents : null, over: FAILED.includes(raw) || REFUNDED.includes(raw),
    name: String([firstOf(t, FIELD_MAP.donorFirst), firstOf(t, FIELD_MAP.donorLast)].filter(Boolean).join(" ") || firstOf(t, FIELD_MAP.donorName) || "").trim() };
}

// A stopped plan -> a `failed` contract row carrying the plan's identity. See
// the note at the top of this file: this is the one contract, not a second
// channel. `externalId` is namespaced so it can never collide with a real
// transaction id from the same account.
function mapStoppedPlan(p, { today, timezone } = {}) {
  const id = String(firstOf(p, PLAN_FIELDS.id) ?? "").trim();
  if (!id) return { drop: "no_external_id" };
  const status = String(firstOf(p, PLAN_FIELDS.status) ?? "").toLowerCase();
  if (!STOPPED_PLAN_STATUSES.includes(status)) return { drop: "plan_active" };

  const cents = toCents(firstOf(p, PLAN_FIELDS.amount));
  if (cents == null || cents <= 0) return { drop: "bad_amount", id };
  const when = dayOf(firstOf(p, PLAN_FIELDS.lastEvent), timezone) || today;
  if (!when) return { drop: "bad_date", id };

  const first = firstOf(p, PLAN_FIELDS.first);
  const last = firstOf(p, PLAN_FIELDS.last);
  const donorName = String([first, last].filter(Boolean).join(" ").trim()
    || firstOf(p, PLAN_FIELDS.name) || "").trim();

  return {
    row: {
      // The key keeps London's day, as every plan already read has it: a new day here would raise the same stopped plan again.
      externalId: `plan:${id}:${status}:${toCivilDate(firstOf(p, PLAN_FIELDS.lastEvent), "UTC") || today}`,
      occurredAt: when,
      amountCents: cents,
      feeCents: 0,
      currency: "USD",
      donorName,
      donorEmail: String(firstOf(p, PLAN_FIELDS.email) ?? "").trim(),
      recurringRef: id,
      status: "failed",
      memo: `Givebutter plan ${status}`,
    },
  };
}

async function get(http, url, key) {
  const res = await http.json(url, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
  });
  if (res.status === 429) throw Object.assign(new Error("Givebutter rate limited the request (429)"), { status: 429 });
  if (!res.ok) {
    const msg = res?.body?.message || res?.body?.error || `HTTP ${res.status}`;
    // BUILD-92 A2 — same split as Stripe: 401 is a wrong key, 403 is a key
    // that has not been allowed to read this yet.
    throw Object.assign(new Error(`Givebutter: ${msg}`),
      { status: res.status, step: res.status === 401 ? "auth" : res.status === 403 ? "permission" : "read",
        providerCode: res?.body?.code || res?.body?.error || null });
  }
  return res.body;
}

const items = body => listOf(body, ["data", "transactions", "plans", "items"], "Givebutter");
// Givebutter pages by number; `meta.last_page` / `links.next` both appear in
// Laravel-shaped APIs, so both are read.
function hasNextPage(body, page) {
  if (body?.links?.next) return true;
  const last = Number(body?.meta?.last_page ?? body?.last_page);
  return Number.isFinite(last) && page < last;
}

// One page of transactions per call; the plans are read ONCE, on the page that
// ends the walk, so a stopped plan is noticed on every sync without costing a
// request per page.
async function fetchRows({ credentials, since, until, cursor, http, today, timezone, backfill = false, env = process.env }) {
  const key = credentials?.apiKey;
  if (!key) throw Object.assign(new Error("Givebutter: no API key"), { code: "NO_CREDENTIALS" });
  const base = String(env.GIVEBUTTER_API_BASE || BASE).replace(/\/$/, "");
  const page = Number(cursor) || 1;

  const qs = new URLSearchParams({ per_page: String(PAGE_LIMIT), page: String(page) });
  const body = await get(http, `${base}/transactions?${qs}`, key);

  const read = readPageOf();
  for (const t of await nameContacts(items(body), { base, key, http })) read.add(mapTransaction(t, { timezone }), () => factsOf(t, timezone));

  const more = hasNextPage(body, page);
  const notices = [];

  if (!more) {
    // The plans, once, at the end of the walk.
    try {
      let stopped = 0;
      // CONNECT-5: every page. Only the first hundred plans were looked at, so the 101st could stop unseen.
      for (let pp = 1, last = false; !last && pp <= MAX_PLAN_PAGES; pp++) {
        const plans = await get(http, `${base}/plans?${new URLSearchParams({ per_page: String(PAGE_LIMIT), page: String(pp) })}`, key);
        for (const p of items(plans)) {
          const out = mapStoppedPlan(p, { today, timezone });
          if (out.drop) continue;
          read.rows.push(out.row);
          stopped++;
        }
        last = !hasNextPage(plans, pp);
      }
      if (stopped) notices.push(`Givebutter reported ${stopped} recurring plan${stopped === 1 ? "" : "s"} that stopped.`);
    } catch (e) {
      // A plans read that fails must not lose the transactions already read.
      notices.push("Givebutter's recurring plans could not be read on this check. The gifts above are complete.");
    }
  }

  const n = dropNotice("Givebutter", read.drops); if (n) notices.push(n);
  return { ...read, cursor: more ? String(page + 1) : null, done: !more, notices };
}

// CONNECT-5 · WHO GAVE, when the transaction names only a contact.
const unnamed = t => !firstOf(t, FIELD_MAP.donorEmail) || !(firstOf(t, FIELD_MAP.donorFirst) || firstOf(t, FIELD_MAP.donorLast) || firstOf(t, FIELD_MAP.donorName));
const nameContacts = (list, { base, key, http }) => attachPeople(list, { http, kind: "contact",
  idOf: t => (unnamed(t) ? firstOf(t, FIELD_MAP.contactId) || null : null),
  read: async id => { const c = (await get(http, `${base}/contacts/${encodeURIComponent(id)}`, key)); return contactOf(c?.data || c); },
  attach: (t, contact) => ({ ...t, contact: { ...(t.contact || {}), ...contact } }) });
// A contact's email is a string or the first of a list (`primary_email`, `emails[].value`): declared, not confirmed.
const contactOf = c => (!c ? null : { email: firstOf(c, ["primary_email", "email", "emails.0.value", "emails.0"]), first_name: firstOf(c, ["first_name", "firstName"]),
  last_name: firstOf(c, ["last_name", "lastName"]), name: firstOf(c, ["name", "company"]) });

async function testCredentials({ credentials, http, today, timezone, env = process.env }) {
  const key = credentials?.apiKey;
  if (!key) throw Object.assign(new Error("Givebutter: no API key"), { code: "NO_CREDENTIALS" });
  const base = String(env.GIVEBUTTER_API_BASE || BASE).replace(/\/$/, "");
  const body = await get(http, `${base}/transactions?${new URLSearchParams({ per_page: String(PAGE_LIMIT), page: "1" })}`, key);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today || ""));
  const from = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] - 7)).toISOString().slice(0, 10) : null;
  const money = items(body).map(t => mapTransaction(t, { timezone }))
    .filter(o => o.row?.status === "completed" && (!from || o.row.occurredAt >= from))
    .map(o => o.row);
  return {
    ok: true,
    count: money.length,
    totalCents: money.reduce((s, r) => s + r.amountCents, 0),
    message: money.length
      ? null
      : "Givebutter answered, but there were no gifts in the last seven days. That is not a problem with the connection.",
  };
}

module.exports = {
  key: "givebutter",
  readsAll: true,   // FIX-113: no window, so nothing can fall behind one
  fetchRows,
  PERMISSION, notConfigured: ({ refusedStatus } = {}) => (refusedStatus === 403 ? PERMISSION : null),
  testCredentials,
  mapTransaction, mapStoppedPlan, items, hasNextPage,
  FIELD_MAP, PLAN_FIELDS, STOPPED_PLAN_STATUSES, BASE, PAGE_LIMIT,
};
