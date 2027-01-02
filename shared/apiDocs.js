// shared/apiDocs.js — FIX-122. WHAT /developers SAYS ABOUT THE API.
//
// The page (client/src/marketing/pages/developers.jsx) draws from this file and types nothing itself.
// tests/fix122-api-docs.test.js holds it to the server: every /api/v1 route is here and nothing else,
// each permission is the one the route asks for, the fields are the fields it reads, and every example
// runs as printed. Change what the API does and you change this file in the same PR.
//
// Permission names come from shared/apiScopes.js and the limits from the values the server applies.
// Words use three marks: `code`, **bold** and [a link](/path).
//
// Pure: no DB, no network, no clock, no JSX. Everyone in the examples is made up.
import { SCOPES, RATE_LIMIT_PER_MINUTE, CALL_LOG_DAYS } from "./apiScopes.js";
import API_LIMITS from "./apiLimits.json" with { type: "json" };

// With the www: the bare address redirects, and a redirect can turn a POST into a GET.
export const API_ORIGIN = "https://www.stewardgives.com";
export const API_BASE = API_ORIGIN + "/api/v1";
export const EXAMPLE_PERSON_ID = "d_484ceb0942e5604d9226";
const EXAMPLE_GIFT_ID = "g_304072366d44b9c55d31";

export const LIMITS = {
  pageDefault: API_LIMITS.pageDefault, pageMax: API_LIMITS.pageMax,
  perMinute: RATE_LIMIT_PER_MINUTE, perWindow: API_LIMITS.perWindow, windowMinutes: API_LIMITS.windowMinutes,
  logDays: CALL_LOG_DAYS,
};

// ── How an example is printed ──────────────────────────────────────────────
// JSON two spaces deep, with a short list of plain values kept on its line.
export function printJson(v, pad = "") {
  const deeper = pad + "  ";
  if (Array.isArray(v)) {
    if (v.every(x => x === null || typeof x !== "object")) return "[" + v.map(x => JSON.stringify(x)).join(", ") + "]";
    return "[\n" + v.map(x => deeper + printJson(x, deeper)).join(",\n") + "\n" + pad + "]";
  }
  if (v && typeof v === "object") return "{\n" + Object.entries(v).map(([k, x]) => `${deeper}${JSON.stringify(k)}: ${printJson(x, deeper)}`).join(",\n") + "\n" + pad + "}";
  return JSON.stringify(v);
}
export function curl({ path, body }) {
  return [`curl ${API_BASE}${path}`, `  -H "x-api-key: $STEWARD_KEY"`,
    ...(body ? [`  -H "Content-Type: application/json"`, `  -d '${printJson(body, "  ")}'`] : [])].join(" \\\n");
}

// ── Permissions ────────────────────────────────────────────────────────────
const permission = (key, says) => ({ key, label: SCOPES[key].label, says });
export const PERMISSIONS = [
  permission("read:people", "Names, contact details and giving totals."),
  permission("write:people", "Add a person, or fill in what's missing on the one who has that email."),
  permission("read:gifts", "Amounts, dates and funds."),
  permission("write:gifts", "Record a gift that has already been made. It never charges anyone."),
  permission("read:funds", "The names of your funds."),
  permission("write:notes", "Add a note, call, meeting or email to someone's record."),
];
// Offered when a key is made, and used by no request.
export const UNUSED_PERMISSIONS = Object.keys(SCOPES).filter(k => !PERMISSIONS.some(p => p.key === k));

// ── Requests ───────────────────────────────────────────────────────────────
// paths: the server's own route paths. fields: what a POST reads. example: the printed command.
// answer: what Steward prints back, to the example or, with no example, to `asks`.
const field = (names, says, needed = false) => ({ names: names.split(", "), says, needed });
const example = (title, status, ask) => ({ title, status, text: curl(ask) });

const ME = {
  method: "GET", paths: ["/me"], scope: null,
  example: example("Check your key", 200, { path: "/me" }),
  answer: { status: 200, body: { organization: "Riverside Food Pantry", key: "Website form", scopes: ["write:gifts", "write:people"] } },
};

const PEOPLE_GET = {
  method: "GET", paths: ["/people", "/people/:id"], scope: "read:people",
  text: "Everyone on file, newest first. Put an id on the end to read one person.",
  fieldsTitle: "You can add",
  fields: [
    field("limit", `How many to send back, up to ${LIMITS.pageMax}. It's ${LIMITS.pageDefault} if you leave it out.`),
    field("offset", `How many to skip. For the second page of ${LIMITS.pageDefault}, send ${LIMITS.pageDefault}.`),
    field("imported", "Send false to leave out sample people and anyone an imported file added."),
  ],
  example: example("Read one person", 200, { path: "/people/PERSON_ID" }),
};

// FIX-109. Never drawn in the approved picture; it is a request, so it is on the page.
const STAGE_CHANGES_GET = {
  method: "GET", paths: ["/stage-changes"], scope: "read:people",
  text: "Each time somebody's stage changed, newest first, with `limit` and `offset` as above. Stages set for many people at once, or by an import, aren't here.",
  asks: { path: "/stage-changes" },
};

const PEOPLE_POST = {
  method: "POST", paths: ["/people"], scope: "write:people",
  text: "If someone already has that email, Steward answers 200 with `\"created\": false` and you won't get a second copy. With no email, the one person with exactly that name and phone counts too. Steward fills in what's blank on their record and never replaces what's there. City, state and ZIP are one place: if one of them is different, none is filled in. `kept` lists anything you sent that was different and was left alone.",
  fieldsTitle: "You send",
  fields: [
    field("name", "Their full name.", true),
    field("email", "Send it whenever you have it. It's how Steward knows who's already on file."),
    field("phone", "Any format."),
    field("city, state, zip", "Their address, without the street."),
  ],
  example: example("Add a person", 201, { path: "/people", body: { name: "Ruth Alvarez", email: "ruth@example.org", phone: "555-0142", city: "Lexington", state: "KY", zip: "40502" } }),
  answer: { status: 201, body: {
    data: { id: EXAMPLE_PERSON_ID, name: "Ruth Alvarez", email: "ruth@example.org", phone: "555-0142", city: "Lexington", state: "KY", zip: "40502",
      types: ["donor"], lifetimeGiving: 0, giftCount: 0, lastGiftDate: null, stage: "prospect", wealthScreen: null, sample: false, createdAt: "2026-12-27T23:13:37.489Z" },
    created: true } },
};

const GIFTS_GET = {
  method: "GET", paths: ["/gifts"], scope: "read:gifts",
  text: "Every gift, newest first, with `limit`, `offset` and `imported` as above. Amounts are in dollars. If the key can also Read people, each gift has `personName` and `personEmail`.",
  asks: { path: "/gifts" },
  answer: { status: 200, body: {
    data: [{ id: EXAMPLE_GIFT_ID, personId: EXAMPLE_PERSON_ID, amount: 50, date: "2026-12-01", type: "check", paymentMethod: null,
      fund: "General Operating", campaign: null, anonymous: false, sample: false, createdAt: "2026-12-27T23:13:37.547Z" }],
    limit: LIMITS.pageDefault, offset: 0 } },
};

const GIFTS_POST = {
  method: "POST", paths: ["/gifts"], scope: "write:gifts",
  fieldsTitle: "You send",
  fields: [
    field("personId", "The id Steward gave you for the person.", true),
    field("amount", "In dollars, like 50 or 50.25. Another currency is refused.", true),
    field("date", "The day it was given, as YYYY-MM-DD.", true),
    field("idempotencyKey", "Your own reference, like an order number, up to 120 characters. Always send one."),
    field("paymentId", "The payment company's id for the payment. Send it when you have it."),
    field("paymentSource", "Who took the payment, like Stripe or PayPal. It's kept as the payment method if you don't send one."),
    field("fee", "What the payment company kept, in dollars. Leave it out if you don't know."),
    field("type", "How it came, like check or cash. It's cash if you leave it out."),
    field("fundId", "An id from Funds."),
    field("campaign, notes, paymentMethod", "Your own words."),
  ],
  note: "Send the same `idempotencyKey` again and Steward records nothing new. It answers 200 with the first gift and `\"duplicate\": true`. So if a request times out, it's safe to send it again. If a gift looks like one Steward already has, it answers 202 with `\"question\": true` and adds nothing. Someone at the organization then answers \"Same gift?\" in Connections. That isn't an error, so don't send it again with a new reference.",
  example: example("Record a gift", 201, { path: "/gifts", body: { personId: EXAMPLE_PERSON_ID, amount: 50, date: "2026-12-01", type: "check", idempotencyKey: "order-1042" } }),
  answer: { status: 201, body: { data: { id: EXAMPLE_GIFT_ID, personId: EXAMPLE_PERSON_ID, amount: 50, date: "2026-12-01" } } },
};

const FUNDS_GET = {
  method: "GET", paths: ["/funds"], scope: "read:funds",
  text: "Your funds by name, so a gift can go in the right one.",
  asks: { path: "/funds" },
  answer: { status: 200, body: { data: [{ id: "ff_b113ef021cc125fe7811", name: "General Operating" }], limit: LIMITS.pageDefault, offset: 0 } },
};

const NOTES_POST = {
  method: "POST", paths: ["/notes"], scope: "write:notes",
  fieldsTitle: "You send",
  fields: [
    field("personId", "Whose record it goes on.", true),
    field("note", "What happened, up to 4,000 characters.", true),
    field("type", "call, meeting, email or note. It's note if you leave it out."),
    field("date", "As YYYY-MM-DD. It's today if you leave it out."),
  ],
  example: example("Log a call", 201, { path: "/notes", body: { personId: EXAMPLE_PERSON_ID, type: "call", note: "Asked about the spring drive." } }),
};

// FIX-109 (approved picture 5). `sends` is a message as it arrives; tests/fix109-zapier.test.js holds its fields to a real one.
const WEBHOOKS_POST = {
  method: "POST", paths: ["/webhooks"], scope: "read:gifts",
  text: "The address must start with https. Steward answers with an id and a secret, and shows the secret once. One key can have up to 25 addresses. To stop, send `DELETE /webhooks/` and the id.",
  more: "If your address doesn't answer, Steward keeps trying for about a day, then pauses and tells your admin. Gifts recorded while it's paused wait, and are sent when the admin turns it back on in Connections. Gifts from an imported file aren't sent. The name and email come only if the key can also Read people.",
  note: "Check the signature before you trust a message. Join **`t`**, a period and the body exactly as it came, sign that with your secret using HMAC-SHA256, and compare it with **`v1`**. Refuse anything more than five minutes old.",
  example: example("Add an address", 201, { path: "/webhooks", body: { url: "https://example.org/steward", events: ["gift.created"] } }),
  sends: { title: "Steward sends you", header: "steward-signature: t=1798413217,v1=5f1c…", body: {
    id: "whd_71c0…", type: "gift.created", createdAt: "2026-12-27T23:13:37.551Z", organization: "org_…",
    data: { giftId: EXAMPLE_GIFT_ID, personId: EXAMPLE_PERSON_ID, personName: "Ruth Alvarez", personEmail: "ruth@example.org", amount: 50, date: "2026-12-01", type: "check",
      paymentMethod: null, fund: "General Operating", campaign: null, anonymous: false, createdAt: "2026-12-27T23:13:37.547Z" } } },
};
// Said in the words above, and not a block of its own.
const WEBHOOKS_DELETE = { method: "DELETE", paths: ["/webhooks/:id"], scope: null };

export const REQUESTS = [ME, PEOPLE_GET, STAGE_CHANGES_GET, PEOPLE_POST, GIFTS_GET, GIFTS_POST, FUNDS_GET, NOTES_POST, WEBHOOKS_POST, WEBHOOKS_DELETE];

// ── Refusals ───────────────────────────────────────────────────────────────
export const REFUSALS = [
  { code: 401, says: "The key is wrong, or it was revoked." },
  { code: 403, says: "The key is good, but it doesn't have that permission. The answer names the one it needs." },
  { code: 404, says: "Nothing here has that id." },
  { code: 409, says: "That reference was already used for a different gift. Send a new one." },
  { code: 422, says: "Something is missing or isn't readable. The sentence says what." },
  { code: 429, says: "Too many requests. Wait the number of seconds in retryAfter." },
  { code: 500, says: "Something broke on our side. Wait a minute and try again." },
  { code: 503, says: "Steward couldn't check what you sent just now, so it added nothing. Send it again in a minute." },
];
// `asks` is a request that earns it: a gift with its date written another way.
export const REFUSAL = {
  title: "A refusal", status: 422, body: { error: "invalid_request", message: "A gift needs a date as YYYY-MM-DD." },
  asks: { path: "/gifts", body: { personId: EXAMPLE_PERSON_ID, amount: 50, date: "12/01/2026" } },
};

// ── The page, top to bottom ────────────────────────────────────────────────
export const HERO = {
  eyebrow: "For developers", title: "Build on <b>Steward.</b>",
  lede: "Add people, record gifts and read them back from your own form, script or tool. You need a Steward account and a key.",
};
export const SECTIONS = [
  { id: "start-here", title: "Start here", request: ME,
    steps: [
      "**Make a key.** In Steward, open Settings, then Connections, then API keys. Only an admin can. Give it a name you'll recognize, and tick only what it needs.",
      "**Copy it somewhere safe.** Steward shows a key once and can't show it again.",
      "**Send it with every request,** in a header called `x-api-key`. `Authorization: Bearer` works too.",
    ],
    text: `Every address starts with \`${API_BASE}\`. Steward reads and answers in JSON. This first request tells you whose key it is and what it can do.`,
    note: "A key opens your donors' records. Keep it on your server, never in a web page or a phone app." },
  { id: "what-a-key-can-do", title: "What a key can do", lede: "You choose these when you make the key. A key can't do anything you didn't tick.",
    permissions: PERMISSIONS,
    after: UNUSED_PERMISSIONS.length ? `You'll also see ${UNUSED_PERMISSIONS.map(k => SCOPES[k].label).join(" and ")} when you make a key. No request uses it yet.` : null },
  { id: "people", title: "People", lede: "A person is anyone on file: a donor, a volunteer or an organization.", requests: [PEOPLE_GET, PEOPLE_POST, STAGE_CHANGES_GET] },
  { id: "gifts", title: "Gifts", lede: "Recording a gift writes down money you already have. Steward never charges a card from here.", requests: [GIFTS_GET, GIFTS_POST] },
  { id: "funds", title: "Funds", requests: [FUNDS_GET] },
  { id: "notes", title: "Notes", requests: [NOTES_POST] },
  { id: "webhooks", title: "Webhooks", lede: "Give Steward an address, and it tells you when a gift is recorded. You don't have to keep asking.", requests: [WEBHOOKS_POST] },
  { id: "refusals", title: "When a request is refused", lede: "Every refusal has a code your software can read and a sentence a person can.", refusals: REFUSALS, refusal: REFUSAL },
  { id: "limits", title: "How much, how often", paragraphs: [
    `Each key can make ${LIMITS.perMinute} requests in a minute, and ${LIMITS.perWindow} in ${LIMITS.windowMinutes} minutes. Past that, Steward answers 429 and says how long to wait.`,
    `In Connections, an admin can see the last ${LIMITS.logDays} days of requests a key made and revoke the key at any time. The log keeps when, what was asked for and how Steward answered. It never keeps what was in anyone's record.`,
    "Something here wrong or missing? [Tell us](/contact) and a person will answer.",
  ] },
];
