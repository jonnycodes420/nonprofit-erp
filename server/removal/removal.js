// FIX-41 · ANYTHING YOU CAN ADD, YOU CAN REMOVE.
//
// THE ONE retire-or-delete function. Every list in Fundraising (and tags,
// groups, funds and campaigns elsewhere) removes a row through here, so every
// screen asks the same question in the same words and follows the same rule:
//
//   · Something with money or people attached (a ticket type with sales, an
//     auction item with bids, a fund with gifts, a level with members, a role
//     with sign-ups) is NEVER hard-deleted. It is RETIRED: hidden from new use,
//     kept on every past record and report.
//   · A live page (giving, volunteer, membership, peer-to-peer) with gifts or
//     sign-ups is ARCHIVED, never deleted. A page with none can be deleted.
//   · Removing a guest who paid makes no refund. Removing an auction winner
//     returns the item to unassigned and never touches a payment.
//   · Nothing a donor already received changes: no receipt, no sent email.
//   · A delete is a MOVE, into deleted_records, the same trash Undo already
//     reads (routes/crm.js trashRow). Undo puts back exactly what was there.
//
// The confirm sentence is built HERE from what is attached, and the screen
// shows it as given: "Remove the VIP ticket type? 3 guests hold it; they keep
// their tickets." A screen never writes its own.
//
// Pure where it can be: plan() reads, decide/sentence are plain functions,
// and apply()/undo() take the transaction client the route opens.

const ownRules = require("../core/ownRules");   // FIX-181: what a product's own records say about a group
const itemPaid = (...a) => require("../core/itemPaid").itemPaid(...a);   // FIX-231: the one answer to "is this item paid?"
const n = (x, one, many) => `${x} ${x === 1 ? one : (many || one + "s")}`;
// "Ana Ruiz", "Ana Ruiz and Ben Ode", "Ana Ruiz, Ben Ode and 3 others" (EVENTS-4)
const listNames = (names, max = 5) => {
  const shown = names.slice(0, max), rest = names.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} and ${n(rest, "other")}`;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
};
const q1 = async (q, sql, args) => (await q(sql, args))[0] || null;
const count = async (q, sql, args) => Number((await q1(q, sql, args))?.n || 0);

// What a removal does, in the words the confirm uses for its button.
const YES = { delete: "Delete", remove: "Remove", retire: "Retire", archive: "Archive", unassign: "Remove winner" };

// FIX-170: a fund with a page or a plan that still names it. Retiring doesn't stop the money, so the box says where it still comes from.
function fundWords(r, { gifts, used: { pages, plans, monthly, also, alsoOne } }) {
  const named = pages.length > 3 ? `${pages.slice(0, 2).join(", ")} and ${pages.length - 2} more` : listNames(pages, 3);
  const plan = plans ? `${n(plans, monthly ? "monthly gift" : "recurring gift")} still ${plans === 1 ? "goes" : "go"} to it` : "", other = also ? `${also} ${alsoOne ? "names" : "name"} it` : "";
  const pick = pages.length ? ` Pick another fund on ${pages.length === 1 ? "that page" : "each one"}, or gifts there keep going to ${r.name}.` : "";
  if (gifts) return `${n(gifts, "gift is", "gifts are")} designated to it; ${gifts === 1 ? "it stays" : "they stay"} designated. It is retired, not deleted: it is not offered for new gifts, and every past gift and report keeps it.`
    + (pages.length ? ` ${n(pages.length, "giving page")} still ${pages.length === 1 ? "sends" : "send"} gifts to it: ${named}.${pick}` : "") + (plan ? ` ${plan}.` : "");
  const why = pages.length ? `${n(pages.length, "giving page")} ${pages.length === 1 ? "sends" : "send"} gifts to it: ${named}` : plan || other;
  return `No gift is designated to it yet, but ${why}. So it is retired, not deleted, and it is not offered for new gifts.${pick}${pages.length && plan ? ` ${plan}.` : ""}`;
}

// ── THE REGISTRY ──────────────────────────────────────────────────────────
// Each kind names its table, how a row is found (always inside the org), what
// is attached to it, and what removing it does. `retire` kinds write
// retired_at/by; `archive` kinds write their own status; the rest move the row
// to the trash. `people: true` means the kind is a person on a list, so the
// verb is Remove; otherwise a thing, Delete.
const KINDS = {
  ticket_type: {
    noun: "ticket type", table: "event_levels", where: "kind = 'ticket'", retires: true,
    attached: async (q, orgId, r) => ({
      holders: await count(q, `SELECT COALESCE(SUM(COALESCE(quantity,1)),0)::int n FROM event_attendees WHERE org_id=? AND level_id=?`, [orgId, r.id]),
    }),
    decide: a => a.holders > 0 ? "retire" : "delete",
    words: (r, a, mode) => mode === "retire"
      ? `${n(a.holders, "guest holds", "guests hold")} it; they keep their tickets. It is retired, not deleted: nobody new can choose it, and every past guest and report keeps it.`
      : `Nobody holds it, so it is deleted.`,
  },
  sponsor_level: {
    noun: "sponsorship level", table: "event_levels", where: "kind = 'sponsor'", retires: true,
    attached: async (q, orgId, r) => ({
      holders: await count(q, `SELECT COUNT(*)::int n FROM event_attendees WHERE org_id=? AND level_id=?`, [orgId, r.id]),
    }),
    decide: a => a.holders > 0 ? "retire" : "delete",
    words: (r, a, mode) => mode === "retire"
      ? `${n(a.holders, "sponsor holds", "sponsors hold")} it; they keep it. It is retired, not deleted: nobody new can choose it, and every past record and report keeps it.`
      : `Nobody holds it, so it is deleted.`,
  },
  guest: {
    noun: "guest", table: "event_attendees", people: true,
    label: r => r.name,
    attached: async (q, orgId, r) => ({
      paid: !!(r.registration_gift_id || Number(r.gift_amount) > 0),
      party: Math.max(1, Number(r.quantity) || 1),
      seated: !!(r.table_id || r.table_label),
    }),
    decide: () => "delete",
    words: (r, a) => [
      a.party > 1 ? `Their ticket covers ${a.party} places, which come free.` : "",
      a.seated ? "They come off their table." : "",
      a.paid ? "No refund is made; refund in Stripe if you need to. Their gift and receipt stay on their record." : "",
    ].filter(Boolean).join(" ") || "They come off the guest list.",
  },
  waitlist: {
    noun: "waiting list entry", table: "event_waitlist", people: true,
    label: r => r.name,
    attached: async () => ({}),
    decide: () => "delete",
    words: () => "They come off the waiting list. Nobody is emailed.",
  },
  table: {
    noun: "table", table: "event_tables",
    label: r => r.label,
    attached: async (q, orgId, r) => ({
      seated: await count(q, `SELECT COUNT(*)::int n FROM event_attendees WHERE org_id=? AND table_id=?`, [orgId, r.id]),
    }),
    decide: () => "delete",
    words: (r, a) => a.seated
      ? `${n(a.seated, "guest goes", "guests go")} back to Not seated. Nobody loses their ticket.`
      : "Nobody is seated at it.",
  },
  auction_item: {
    noun: "auction item", table: "auction_items", retires: true,
    label: r => r.title,
    attached: async (q, orgId, r) => ({
      bids: await count(q, `SELECT COUNT(*)::int n FROM auction_bids WHERE org_id=? AND item_id=?`, [orgId, r.id]),
      paid: await itemPaid(q, orgId, r.id),
      inKind: !!r.in_kind_gift_id,
    }),
    decide: a => (a.bids > 0 || a.paid || a.inKind) ? "retire" : "delete",
    words: (r, a, mode) => mode === "retire"
      ? [a.bids ? `${n(a.bids, "bid has", "bids have")} been made on it.` : "",
         a.paid ? "Its winner has paid; that payment and receipt stay as they are." : "",
         a.inKind ? "Its donor's in-kind gift stays on their record." : "",
         "It is retired, not deleted: it comes off the public auction page, and its bids stay on record."].filter(Boolean).join(" ")
      : "Nobody has bid on it, so it is deleted.",
  },
  auction_winner: {
    noun: "winner", table: "auction_items", unassigns: true,
    label: r => r.title,
    attached: async (q, orgId, r) => ({ paid: await itemPaid(q, orgId, r.id) }),
    // The winner is read from auctionCore.itemStates by the route (it needs the
    // bid ordering); the route passes it in as r.winner.
    decide: a => a.paid ? "refuse" : "unassign",
    refuse: () => "This item is paid for, so its winner stays. Steward never touches a payment; refund in Stripe if you need to, and the item stays as it was.",
    words: r => `${r.winner ? r.winner + " is" : "The winner is"} taken off ${r.title}, and the item goes back to unassigned. No payment is touched, and their bid stays on record.`,
  },
  giving_page: pageKind("giving page", "give"),
  volunteer_page: pageKind("volunteer page", "volunteer"),
  p2p_page: {
    noun: "peer-to-peer page", table: "peer_fundraisers", archives: "status",
    label: r => r.name,
    attached: async (q, orgId, r) => ({
      gifts: await count(q, `SELECT COUNT(*)::int n FROM gifts WHERE org_id=? AND peer_fundraiser_id=?`, [orgId, r.id]),
    }),
    decide: a => a.gifts > 0 ? "archive" : "delete",
    words: (r, a, mode) => mode === "archive"
      ? `${n(a.gifts, "gift has", "gifts have")} come through it. It is archived, not deleted: the page stops taking gifts, and every gift and receipt stays as it is.`
      : "No gifts have come through it, so it is deleted.",
  },
  p2p_team: {
    noun: "team", table: "p2p_teams", archives: "status",
    label: r => r.name,
    attached: async (q, orgId, r) => ({
      members: await count(q, `SELECT COUNT(*)::int n FROM peer_fundraisers WHERE org_id=? AND team_id=?`, [orgId, r.id]),
    }),
    decide: a => a.members > 0 ? "archive" : "delete",
    words: (r, a, mode) => mode === "archive"
      ? `${n(a.members, "fundraiser is", "fundraisers are")} on it; they keep their pages and their gifts. It is archived, not deleted.`
      : "Nobody is on it, so it is deleted.",
  },
  membership_level: {
    noun: "membership level", table: "membership_levels", retires: true, admin: true,
    attached: async (q, orgId, r) => ({
      members: await count(q, `SELECT COUNT(*)::int n FROM memberships WHERE org_id=? AND level_id=?`, [orgId, r.id]),
    }),
    decide: a => a.members > 0 ? "retire" : "delete",
    words: (r, a, mode) => mode === "retire"
      ? `${n(a.members, "person has", "people have")} held it; they keep it until it ends. It is retired, not deleted: nobody new can join at it, and every past record and report keeps it.`
      : "Nobody has held it, so it is deleted.",
  },
  volunteer_role: {
    noun: "volunteer role", table: "volunteer_opportunities", archives: "archived_at",
    attached: async (q, orgId, r) => ({
      signups: await count(q, `SELECT COUNT(*)::int n FROM volunteer_signups s JOIN volunteer_slots sl ON sl.id=s.slot_id
                                WHERE s.org_id=? AND sl.opportunity_id=?`, [orgId, r.id]),
    }),
    decide: a => a.signups > 0 ? "retire" : "delete",
    words: (r, a, mode) => mode === "retire"
      ? `${n(a.signups, "sign-up is", "sign-ups are")} on it; they keep their hours. It is retired, not deleted: nobody new can sign up for it, and every past shift keeps it.`
      : "Nobody has signed up for it, so it is deleted.",
  },
  // EVENTS-4 item 4: a shift, published or draft. Nobody on it: deleted, in one
  // step (Undo). People on it: the confirm names them, their sign-ups are
  // cancelled with it (routes/removal.js SOFT_WITH), and Undo puts them back.
  // Past sign-ups (worked, or missed) and logged hours stay on their records.
  shift: {
    noun: "shift", table: "volunteer_slots", retires: true,
    label: r => r.name ? `${r.name}, ${r.date} ${r.start_time}` : `${r.date} ${r.start_time}`,
    attached: async (q, orgId, r) => {
      const on = await q(`SELECT d.name FROM volunteer_signups su JOIN donors d ON d.id=su.person_id AND d.org_id=su.org_id
                           WHERE su.org_id=? AND su.slot_id=? AND su.status IN ('confirmed','waitlisted') ORDER BY lower(d.name)`, [orgId, r.id]);
      return {
        signups: on.length, names: on.map(x => x.name),
        history: await count(q, `SELECT COUNT(*)::int n FROM volunteer_signups WHERE org_id=? AND slot_id=? AND status IN ('completed','no_show')`, [orgId, r.id])
          + await count(q, `SELECT COUNT(*)::int n FROM volunteer_shifts WHERE org_id=? AND slot_id=?`, [orgId, r.id]),
      };
    },
    decide: a => a.signups > 0 || a.history > 0 ? "retire" : "delete",
    words: (r, a, mode) => mode === "retire"
      ? [a.signups ? `${listNames(a.names)} ${a.signups === 1 ? "is" : "are"} signed up. Their sign-ups are cancelled with it, and nobody is emailed; Undo puts them back.` : "",
         a.history ? "Its past sign-ups and hours stay on each person's record." : "",
         "It is retired, not deleted: it comes off every list and public page."].filter(Boolean).join(" ")
      : "Nobody is signed up, so it is deleted.",
  },
  volunteer_signup: {
    noun: "sign-up", table: "volunteer_signups", people: true,
    label: r => r.person_name || "this person",
    load: (q, orgId, id) => q1(q, `SELECT s.*, d.name AS person_name FROM volunteer_signups s LEFT JOIN donors d ON d.id=s.person_id AND d.org_id=s.org_id
                                    WHERE s.id=? AND s.org_id=?`, [id, orgId]),
    attached: async () => ({}),
    decide: () => "delete",
    words: () => "They come off the shift. Hours already logged stay on their record. Nobody is emailed.",
  },
  group: {
    noun: "group", table: "audiences",
    // FIX-181: what is set to go to it, here or through another group (server/outreach/campaignPeople.js says so).
    attached: async (q, orgId, r) => { const used = await ownRules.ask("audiences", "usedBy", q, orgId, r.id); return used && used.length ? { used } : {}; },
    decide: () => "delete",
    words: (r, a) => a.used ? `${ownRules.say("audiences", "usedWords", a.used)} The people in the group are not touched.`
      : "The people in it are not touched. A draft that named it reaches nobody until you choose another group.",
  },
  // BUILDER-2A: a block an org saved to use again in its emails. Every email
  // that used it holds its own copy, so nothing that was sent or drafted changes.
  saved_block: {
    noun: "saved block", table: "email_saved_blocks",
    attached: async () => ({}),
    decide: () => "delete",
    words: () => "Emails that already use it keep their own copy. It moves to the trash, and Undo brings it back.",
  },
  // SAFE-5 item 5 (fleet: "W13 Dec3 Test Schedule has no delete control anywhere"): a saved report. Its
  // schedules stop with it and come back with Undo (routes/removal.js WITH.saved_reports).
  saved_report: {
    noun: "saved report", table: "saved_reports", ownerOrAdmin: true,
    attached: async (q, orgId, r) => ({
      schedules: await count(q, `SELECT COUNT(*)::int n FROM report_schedules WHERE org_id=? AND target=? AND deleted_at IS NULL`, [orgId, "report:" + r.id]),
      weekly: r.schedule === "weekly",
    }),
    decide: () => "delete",
    words: (r, a) => [
      a.schedules ? `Its ${n(a.schedules, "schedule stops", "schedules stop")} with it.` : "",
      a.weekly ? "Its Monday email stops." : "",
      "Nothing it already sent changes. It moves to the trash, and Undo brings it back.",
    ].filter(Boolean).join(" "),
  },
  fund: {
    noun: "fund", table: "fin_funds", retires: true, admin: true,
    attached: async (q, orgId, r) => ({
      gifts: await count(q, `SELECT COUNT(*)::int n FROM gifts g WHERE org_id=? AND (fund_id=? OR EXISTS (SELECT 1 FROM gift_fund_lines l WHERE l.gift_id = g.id AND l.org_id = g.org_id AND l.fund_id = ?))`, [orgId, r.id, r.id]),
      used: await require("../core/fundPlaces").usedBy(q, orgId, r.id),
    }),
    decide: a => a.gifts > 0 || a.used.any ? "retire" : "delete",
    words: (r, a, mode) => (mode === "retire" ? fundWords(r, a) : "No gift is designated to it, so it is deleted."),
  },
  campaign: {
    noun: "campaign", table: "campaigns", retires: true,
    // FIX-124: a file being added now may hold its gifts. Its turn first, as a merge takes it, and then it is asked again.
    hold: (q, orgId) => require("../core/splitFunds").campaignTurn(q, orgId),
    attached: async (q, orgId, r) => ({
      gifts: await require("../money/campaignByName").giftsIn(q, orgId, r.id),   // FIX-124: the ones that only say its name too
      sent: r.status === "sent" || !!r.sent_at,
    }),
    decide: a => (a.gifts > 0 || a.sent) ? "retire" : "delete",
    words: (r, a, mode) => mode === "retire"
      ? [a.gifts ? `${n(a.gifts, "gift is", "gifts are")} counted to it; they stay counted.` : "",
         a.sent ? "It was sent; what people received does not change." : "",
         "It is retired, not deleted: it is not offered for new work, and every past record and report keeps it."].filter(Boolean).join(" ")
      : "Nothing is attached to it, so it is deleted.",
  },
  tag: {
    noun: "tag", table: "org_tags", retires: true,
    attached: async (q, orgId, r) => ({
      people: await count(q, `SELECT COUNT(*)::int n FROM donors WHERE org_id=? AND deleted_at IS NULL AND tags::jsonb ? ?`, [orgId, r.name]).catch(() => 0),
    }),
    decide: a => a.people > 0 ? "retire" : "delete",
    words: (r, a, mode) => mode === "retire"
      ? `${n(a.people, "person carries", "people carry")} it; they keep it. It is retired, not deleted: it is not offered for new tagging.`
      : "Nobody carries it, so it is deleted.",
  },
};

// TRASH-1 item 3: grants, ledger rows, asks, programs, journeys and a
// volunteer's hours, whose delete routes used to skip this file.
Object.assign(KINDS, require("./moneyKinds").KINDS);

function pageKind(noun, kind) {
  return {
    noun, table: "giving_pages", where: `COALESCE(page_kind,'give') = '${kind}'`, archives: "status",
    label: r => r.title,
    attached: async (q, orgId, r) => ({
      gifts: await count(q, `SELECT COUNT(*)::int n FROM gifts WHERE org_id=? AND giving_page_id=?`, [orgId, r.id]),
      fundraisers: await count(q, `SELECT COUNT(*)::int n FROM peer_fundraisers WHERE org_id=? AND giving_page_id=?`, [orgId, r.id]),
      signups: kind === "volunteer"
        ? await count(q, `SELECT COUNT(*)::int n FROM volunteer_page_signups WHERE org_id=? AND page_id=?`, [orgId, r.id])
        : 0,
      live: r.status === "active",
    }),
    decide: a => (a.gifts > 0 || a.fundraisers > 0 || a.signups > 0) ? "archive" : "delete",
    words: (r, a, mode) => mode === "archive"
      ? [a.gifts ? `${n(a.gifts, "gift has", "gifts have")} come through it.` : "",
         a.fundraisers ? `${n(a.fundraisers, "fundraiser has", "fundraisers have")} a page under it.` : "",
         a.signups ? `${n(a.signups, "person has", "people have")} signed up through it.` : "",
         "It is archived, not deleted: the page comes down, and every gift, sign-up and receipt stays as it is. You can bring it back from Giving pages & forms, under Show archived."].filter(Boolean).join(" ")
      : `Nothing has come through it, so it is deleted${a.live ? " and its link stops working" : ""}.`,
  };
}

const kindOf = k => (Object.prototype.hasOwnProperty.call(KINDS, k) ? KINDS[k] : null);
const nameOf = (K, r) => String((K.label ? K.label(r) : r.name) || "this " + K.noun);

async function loadRow(q, K, orgId, id) {
  if (K.load) return K.load(q, orgId, id);
  return q1(q, `SELECT * FROM ${K.table} WHERE id=? AND org_id=?${K.where ? " AND " + K.where : ""}`, [id, orgId]);
}

// THE SENTENCE. One title, one body, one button, built from what is attached.
function sentence(kind, K, row, att, mode) {
  const name = nameOf(K, row);
  if (mode === "refuse") return { title: `${name} stays as it is`, body: K.refuse(row, att), yes: null };
  const verb = mode === "unassign" ? "Remove the winner of" : (K.people ? "Remove" : mode === "retire" || mode === "archive" ? "Remove" : "Delete");
  const title = K.title && mode === "delete" ? K.title(row)
    : mode === "unassign" ? `${verb} ${name}?`
    : K.people ? `${verb} ${name}?` : `${verb} the ${name} ${K.noun}?`;
  return { title, body: K.words(row, att, mode), yes: mode === "delete" && !K.people ? YES.delete : mode === "unassign" ? YES.unassign : mode === "retire" ? YES.retire : mode === "archive" ? YES.archive : YES.remove };
}

async function plan(q, kind, orgId, id, extra = {}) {
  const K = kindOf(kind);
  if (!K) return { error: "unknown_kind" };
  const row = await loadRow(q, K, orgId, id);
  if (!row) return { error: "not_found" };
  Object.assign(row, extra);
  const att = await K.attached(q, orgId, row);
  const mode = K.decide(att, row);
  // TRASH-1: a kind with two ways forward (a grant's money: keep it on the
  // funder, or remove it too) names both, and the screen shows them as given.
  const choice = K.choice && mode !== "refuse" ? K.choice(att, row) : null;
  return { kind, id, mode, attached: att, name: nameOf(K, row), row, choice, ...sentence(kind, K, row, att, mode) };
}

// Several at once: one confirm, built from the sum. "Remove 4 guests? 2 paid:
// no refund is made…"
function bulkSentence(kind, plans) {
  const K = kindOf(kind);
  const ok = plans.filter(p => p.mode !== "refuse");
  const modes = new Set(ok.map(p => p.mode));
  const lines = [];
  const by = m => ok.filter(p => p.mode === m).length;
  if (by("retire")) lines.push(`${n(by("retire"), "has", "have")} people or money attached, so ${by("retire") === 1 ? "it is" : "they are"} retired, not deleted, and kept on every past record.`);
  if (by("archive")) lines.push(`${n(by("archive"), "has", "have")} gifts or sign-ups, so ${by("archive") === 1 ? "it is" : "they are"} archived, not deleted.`);
  if (kind === "shift") {
    const on = ok.reduce((t, p) => t + (p.attached.signups || 0), 0);
    if (on) lines.push(`${n(on, "sign-up is", "sign-ups are")} cancelled with them, and nobody is emailed; Undo puts them back.`);
  }
  if (kind === "guest") {
    const paid = ok.filter(p => p.attached.paid).length;
    if (paid) lines.push(`${n(paid, "of them paid", "of them paid")}. No refund is made; refund in Stripe if you need to.`);
  }
  if (kind === "group") {
    const used = [...new Map(ok.flatMap(p => p.attached.used || []).map(c => [c.id, c])).values()];
    if (used.length) lines.push(`${ownRules.say("audiences", "usedWords", used, true)} The people in the groups are not touched.`);
  }
  if (plans.length > ok.length) lines.push(`${plans.length - ok.length} cannot be removed and ${plans.length - ok.length === 1 ? "stays" : "stay"} as ${plans.length - ok.length === 1 ? "it is" : "they are"}.`);
  const many = K.people ? n(ok.length, K.noun) : n(ok.length, K.noun);
  return {
    title: `${K.people || modes.has("retire") || modes.has("archive") ? "Remove" : "Delete"} ${many}?`,
    body: lines.join(" ") || (K.people ? "They come off the list. Nobody is emailed." : "Nothing is attached to them."),
    yes: K.people || modes.has("retire") || modes.has("archive") ? "Remove " + ok.length : "Delete " + ok.length,
  };
}

module.exports = { KINDS, kindOf, plan, bulkSentence, sentence, nameOf, loadRow };
