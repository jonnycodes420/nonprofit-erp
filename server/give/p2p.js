// server/give/p2p.js — peer-to-peer: a fundraiser's own page, teams, and the org's event view.
//
// SPLIT-3: moved VERBATIM from routes/give.js. Nothing in it changed.
//
// routes/give.js mounts it: each router below sits inside give.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId, randomHex } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  actor, checkWriteAccess, crypto, donorFacingOrgName, fundraiserManageLimiter, orgToday, orgTz,
  publicAppUrl, query, requireAdmin, requireAuth, run, wrap,
} = ctx;

// ═══════════════════════════════════════════════════════════════════════════
//  BUILD-103 · PEER-TO-PEER
// ═══════════════════════════════════════════════════════════════════════════
//
// Teams, a real dashboard behind the manage link, email the fundraiser sends
// themselves, and an org-side view worth running an event from.
//
// WHAT DOES NOT MOVE. Steward never holds money. The server prices every
// charge. Every gift goes through recordGift. A fundraiser never sees a
// donor's email, amount history or anything beyond what the donor chose to
// show. Steward never emails a fundraiser's contacts. There is no account
// system with passwords: the manage link stays the auth model, and it is
// hashed at rest now.
let P2P = null;
const P2P_READY = import("../../shared/p2p.js").then(m => { P2P = m; return m; });
const sha256p2p = t => crypto.createHash("sha256").update(String(t)).digest("hex");

// THE ONE PLACE A MANAGE TOKEN IS EXCHANGED FOR A FUNDRAISER. It looks the
// hash up first; a row that still holds a plaintext token from before this
// build is migrated on that first use, so every link already in an inbox
// keeps working and stops being readable in the database afterwards.
async function fundraiserByToken(token) {
  const t = String(token || "");
  if (!t || t.length > 300) return null;
  let [f] = await query(
    `SELECT pf.*, gp.title AS giving_page_title, gp.slug AS giving_page_slug, gp.goal_amount AS page_goal,
            gp.p2p_enabled, o.name AS org_name, o.org_slug
       FROM peer_fundraisers pf
       JOIN giving_pages gp ON gp.id = pf.giving_page_id
       JOIN orgs o ON o.id = gp.org_id
      WHERE pf.edit_token_hash = ?`, [sha256p2p(t)]);
  if (f) return f;
  [f] = await query(
    `SELECT pf.*, gp.title AS giving_page_title, gp.slug AS giving_page_slug, gp.goal_amount AS page_goal,
            gp.p2p_enabled, o.name AS org_name, o.org_slug
       FROM peer_fundraisers pf
       JOIN giving_pages gp ON gp.id = pf.giving_page_id
       JOIN orgs o ON o.id = gp.org_id
      WHERE pf.edit_token = ?`, [t]);
  if (!f) return null;
  await run(`UPDATE peer_fundraisers SET edit_token_hash=?, edit_token=NULL WHERE id=?`, [sha256p2p(t), f.id]).catch(() => {});
  return f;
}

// EVERY TOTAL ON EVERY P2P SCREEN IS THIS SUM, over the same gift rows the
// page's own thermometer sums. Never a stored counter: page = teams + solo
// fundraisers + direct gifts, in cents, by construction.
const P2P_RAISED = `COALESCE(SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}) FILTER (WHERE ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")}), 0)`;

async function fundraiserRaisedCents(fundraiserId) {
  const [r] = await query(`SELECT COALESCE(SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("gifts")}),0)::float AS t FROM gifts WHERE peer_fundraiser_id=? AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("gifts")}`, [fundraiserId]);
  return Math.round(Number(r?.t || 0) * 100);
}
async function teamRaisedCents(orgId, teamId) {
  const [r] = await query(
    `SELECT COALESCE(SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}),0)::float AS t FROM gifts g
       JOIN peer_fundraisers pf ON pf.id = g.peer_fundraiser_id
      WHERE g.org_id=? AND pf.team_id=? AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")}`, [orgId, teamId]);
  return Math.round(Number(r?.t || 0) * 100);
}
let app = routers.r1;

// Public, token-authenticated — the entire "manage your fundraiser" auth
// model for v1 (see db.js comment). GET loads current editable fields; PUT
// saves them. Deliberately cannot touch status/slug/email — status is
// admin-only (takedown, below), and slug/email changes would break the
// link the supporter already shared or the one they received this token
// through, defeating the point of a durable bookmarkable link.
app.get("/peer-fundraisers/manage/:token", fundraiserManageLimiter, wrap(async (req, res) => {
  await P2P_READY;
  const f = await fundraiserByToken(req.params.token);
  if (!f) return res.status(404).json({ error: "This link is invalid or has expired." });

  const raisedCents = await fundraiserRaisedCents(f.id);
  const goalCents = f.personal_goal_amount != null ? Math.round(Number(f.personal_goal_amount) * 100) : null;
  const publicUrl = `${publicAppUrl()}/give/${f.org_slug}/${f.giving_page_slug}/${f.slug}`;

  // THE GIFTS, THROUGH THE ONE FUNCTION THAT DECIDES WHAT A FUNDRAISER MAY
  // READ. A first name and an amount, and only where the donor said so.
  // There is no email column in this SELECT and there is not going to be one.
  const rows = await query(
    `SELECT g.id, ${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}::float AS amount, g.date, g.show_name_to_fundraiser AS show_name, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
       FROM gifts g LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.peer_fundraiser_id = ? AND ${require("../../shared/numbers/money").GIFT("g")} AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")}
      ORDER BY g.date DESC NULLS LAST, g.created_at DESC LIMIT 200`, [f.id]);
  const thanked = new Set(Array.isArray(f.thanked) ? f.thanked : (() => { try { return JSON.parse(f.thanked || "[]"); } catch { return []; } })());
  const gifts = rows.map(r => ({
    id: r.id,
    ...P2P.donorLine({ donorName: r.donor_name, amountCents: Math.round(Number(r.amount) * 100),
                       showName: r.show_name === true, date: r.date }),
    thanked: thanked.has(r.id),
  }));

  // THEIR TEAM'S STANDING. Every fundraiser on the team and what each has
  // raised, from the same sum — a fundraiser sees their teammates' totals
  // because that is the point of a team, and nothing else about them.
  let team = null;
  if (f.team_id) {
    const [t] = await query(`SELECT id, name, slug, goal_amount FROM p2p_teams WHERE id=? AND org_id=? AND status='active'`,
      [f.team_id, f.org_id]);
    if (t) {
      const members = await query(
        `SELECT pf.id, ${require("../../shared/numbers/giftPerson").FUNDRAISER_NAME()} AS name, pf.slug,
                COALESCE((SELECT SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("gifts")}) FROM gifts WHERE peer_fundraiser_id = pf.id AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("gifts")}), 0)::float AS raised
           FROM peer_fundraisers pf
          WHERE pf.team_id = ? AND pf.org_id = ? AND pf.status = 'active'
          ORDER BY raised DESC, pf.name`, [t.id, f.org_id]);
      const teamCents = members.reduce((a, m) => a + Math.round(Number(m.raised) * 100), 0);
      const teamGoalCents = t.goal_amount != null ? Math.round(Number(t.goal_amount) * 100) : null;
      team = {
        id: t.id, name: t.name, slug: t.slug,
        raisedCents: teamCents, goalCents: teamGoalCents,
        members: members.map(m => ({ id: m.id, name: m.name, raisedCents: Math.round(Number(m.raised) * 100), isYou: m.id === f.id })),
        sentence: P2P.teamSentence({ teamName: t.name, raisedCents: teamCents, goalCents: teamGoalCents, memberCount: members.length }),
      };
    }
  }

  // THE WORDS THEY SEND THEMSELVES. Merge fields are theirs alone; this
  // function is not given a donor to merge from.
  // POLISH-9: these words reach donors, so the org's public name, never orgs.name.
  f.org_name = await donorFacingOrgName(f.org_id, f.org_name).catch(() => f.org_name);
  const ds = P2P.drafts({ fundraiserName: f.name, orgName: f.org_name, causeName: f.giving_page_title,
                          goalCents, raisedCents, link: publicUrl });

  res.json({
    name: f.name, slug: f.slug, story: f.story, imageUrl: f.image_url,
    cover: f.image_url ? { url: f.image_url, ...(f.image_meta || {}) } : null,   // FIX-41
    personalGoalAmount: f.personal_goal_amount != null ? parseFloat(f.personal_goal_amount) : null,
    status: f.status,
    raisedAmount: raisedCents / 100,
    raisedCents, goalCents,
    raisedSentence: P2P.raisedSentence({ raisedCents, goalCents }),
    orgName: f.org_name, givingPageTitle: f.giving_page_title,
    publicUrl,
    gifts,
    giftsSentence: "Every gift given through your own page. A first name shows only where that person chose to let you see it; the amount is what they gave. Nobody's email address is here.",
    team,
    drafts: ds.map(d => ({ ...d, mailto: P2P.mailtoFor(d) })),
    draftsSentence: "Steward sends none of these. Copy one, or open it in your own mail client, and it goes from your inbox with your name on it.",
    share: P2P.shareLinks({ link: publicUrl, fundraiserSlug: f.slug,
                            text: `I'm raising money for ${f.giving_page_title || f.org_name}.` }),
  });
}));

// The thank-you checklist. The fundraiser ticks it themselves; Steward sends
// nothing and marks nothing on their behalf.
app.post("/peer-fundraisers/manage/:token/thanked", fundraiserManageLimiter, wrap(async (req, res) => {
  const f = await fundraiserByToken(req.params.token);
  if (!f) return res.status(404).json({ error: "This link is invalid or has expired." });
  const giftId = String(req.body?.giftId || "");
  const [g] = await query(`SELECT id FROM gifts WHERE id=? AND peer_fundraiser_id=?`, [giftId, f.id]);
  if (!g) return res.status(404).json({ error: "not_found" });
  const cur = new Set(Array.isArray(f.thanked) ? f.thanked : (() => { try { return JSON.parse(f.thanked || "[]"); } catch { return []; } })());
  if (req.body?.done === false) cur.delete(giftId); else cur.add(giftId);
  await run(`UPDATE peer_fundraisers SET thanked=?::jsonb, updated_at=NOW() WHERE id=?`,
    [JSON.stringify([...cur].slice(0, 500)), f.id]);
  res.json({ ok: true, thanked: [...cur] });
}));

app.put("/peer-fundraisers/manage/:token", fundraiserManageLimiter, wrap(async (req, res) => {
  const existing = await fundraiserByToken(req.params.token);
  if (!existing) return res.status(404).json({ error: "This link is invalid or has expired." });
  const { name, personalGoalAmount, story, imageUrl } = req.body;
  if (name !== undefined && !name.trim()) return res.status(400).json({ error: "Name cannot be empty." });
  if (name !== undefined && name.trim().length > 200) return res.status(400).json({ error: "Name is too long." });
  if (story && story.length > 5000) return res.status(400).json({ error: "Story is too long (5,000 character max)." });
  if (imageUrl && imageUrl.length > 2000) return res.status(400).json({ error: "Image URL is too long." });
  if (personalGoalAmount && (!Number.isFinite(parseFloat(personalGoalAmount)) || parseFloat(personalGoalAmount) <= 0)) return res.status(400).json({ error: "Personal goal must be a positive number." });
  await run(
    `UPDATE peer_fundraisers SET name=?, personal_goal_amount=?, story=?, image_url=?, updated_at=NOW() WHERE id=?`,
    [
      name !== undefined ? name.trim() : existing.name,
      personalGoalAmount !== undefined ? (personalGoalAmount ? parseFloat(personalGoalAmount) : null) : existing.personal_goal_amount,
      story !== undefined ? story : existing.story,
      imageUrl !== undefined ? imageUrl : existing.image_url,
      existing.id,
    ]
  );
  res.json({ success: true });
}));

// Staff-level read (requireAuth only, matches GET /giving-pages and the
// donor-list convention — donor/fundraiser PII is visible to any
// authenticated staff member throughout this app, not gated to admins;
// only the takedown mutation below is admin-only). org_id is filtered
// directly (see db.js comment on why peer_fundraisers carries its own
// org_id rather than relying solely on the giving_page_id join). Column
// list is explicit and deliberately omits edit_token — that's the
// fundraiser owner's own credential (see generateEditToken comment); the
// admin UI never needs it and has no legitimate reason to see it, so it's
// left out of the response rather than trusted to nobody reading pf.*.
app.get("/giving-pages/:id/fundraisers", requireAuth, wrap(async (req, res) => {
  const pageRows = await query("SELECT id FROM giving_pages WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!pageRows.length) return res.status(404).json({ error: "Not found" });
  const rows = await query(
    `SELECT pf.id, pf.giving_page_id, ${require("../../shared/numbers/giftPerson").FUNDRAISER_NAME()} AS name, pf.email, pf.slug, pf.personal_goal_amount, pf.story, pf.image_url, pf.image_meta, pf.status, pf.created_at, pf.updated_at,
       COALESCE((SELECT SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("gifts")}) FROM gifts WHERE peer_fundraiser_id = pf.id AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("gifts")}), 0) AS raised_amount
     FROM peer_fundraisers pf WHERE pf.giving_page_id=? AND pf.org_id=? ORDER BY raised_amount DESC, pf.created_at DESC`,
    [req.params.id, req.user.orgId]
  );
  res.json(rows);
}));

// ── BUILD-103 Part 1 · TEAMS ─────────────────────────────────────────────
// A team lives under one giving page. Its total is a live SUM and nothing
// else. A team belonging to another org's page is refused by the join, not by
// a check somebody could forget.
app.get("/giving-pages/:id/teams", requireAuth, wrap(async (req, res) => {
  await P2P_READY;
  const [pg] = await query("SELECT id FROM giving_pages WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!pg) return res.status(404).json({ error: "Not found" });
  const rows = await query(
    `SELECT t.id, t.name, t.slug, t.goal_amount, t.status, t.captain_fundraiser_id,
            (SELECT COUNT(*)::int FROM peer_fundraisers pf WHERE pf.team_id=t.id AND pf.status='active') AS members,
            COALESCE((SELECT SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}) FROM gifts g JOIN peer_fundraisers pf ON pf.id=g.peer_fundraiser_id
                       WHERE pf.team_id=t.id AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")}), 0)::float AS raised
       FROM p2p_teams t WHERE t.giving_page_id=? AND t.org_id=? ORDER BY raised DESC, t.name`,
    [pg.id, req.user.orgId]);
  res.json({ teams: rows.map(t => ({ ...t, raisedCents: Math.round(Number(t.raised) * 100),
    goalCents: t.goal_amount != null ? Math.round(Number(t.goal_amount) * 100) : null })),
    sentence: "A team's total is summed live from the gifts its fundraisers brought in, in cents. Archiving a team leaves its gifts counted on the page: the money did arrive." });
}));

app.post("/giving-pages/:id/teams", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  await P2P_READY;
  const [pg] = await query("SELECT id FROM giving_pages WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!pg) return res.status(404).json({ error: "Not found" });
  const v = P2P.validateTeam(req.body || {});
  if (!v.ok) return res.status(400).json({ error: v.errors.join("; ") });
  const who = actor(req);
  const id = await createTeam(req.user.orgId, pg.id, v.team, who);
  if (!id) return res.status(409).json({ error: "team_exists", message: "A team with that name is already on this campaign." });
  res.status(201).json({ id });
}));

// One writer for a team, so the public sign-up and the staff screen cannot
// create two shapes of the same row.
async function createTeam(orgId, pageId, team, who) {
  const id = newId("pt");
  try {
    await run(`INSERT INTO p2p_teams (id,org_id,giving_page_id,name,slug,goal_amount,created_by,created_by_name)
               VALUES (?,?,?,?,?,?,?,?)`,
      [id, orgId, pageId, team.name, team.slug, team.goalCents == null ? null : team.goalCents / 100, who.id, who.name]);
    return id;
  } catch (e) {
    if (e.code === "23505") return null;
    throw e;
  }
}

app.put("/p2p-teams/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const [t] = await query("SELECT id FROM p2p_teams WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!t) return res.status(404).json({ error: "Not found" });
  // PARITY-2 Part 2: THE CAPTAIN. Whoever started the team at sign-up is
  // captain; staff can hand it to another member of the SAME team (looked up
  // under this team and this org, so an id from elsewhere finds nothing), or
  // clear it with null.
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, "captainFundraiserId")) {
    const cap = req.body.captainFundraiserId ? String(req.body.captainFundraiserId) : null;
    if (cap) {
      const [m] = await query("SELECT id, name FROM peer_fundraisers WHERE id=? AND org_id=? AND team_id=?", [cap, req.user.orgId, t.id]);
      if (!m) return res.status(400).json({ error: "The captain has to be a fundraiser on this team." });
    }
    await run("UPDATE p2p_teams SET captain_fundraiser_id=?, updated_at=NOW() WHERE id=? AND org_id=?", [cap, t.id, req.user.orgId]);
    if (req.body.status === undefined) return res.json({ ok: true, sentence: cap ? "The team has a new captain." : "The team has no captain now." });
  }
  const status = String(req.body?.status || "");
  if (!["active", "archived"].includes(status)) return res.status(400).json({ error: "status must be 'active' or 'archived'" });
  await run("UPDATE p2p_teams SET status=?, updated_at=NOW() WHERE id=? AND org_id=?", [status, t.id, req.user.orgId]);
  res.json({ ok: true,
    sentence: status === "archived"
      ? "The team is off the leaderboard. Every gift it brought in is still counted on the campaign: the money did arrive."
      : "The team is back on the leaderboard." });
}));

// ── BUILD-103 Part 6 · THE ORG'S EVENT VIEW ──────────────────────────────
// One screen per campaign: what it has raised, every team and fundraiser
// against their goal, WHO HAS NOT RAISED ANYTHING YET so staff can pick up
// the phone, and the leaderboard the public sees. Its totals equal the public
// page's in cents, because both are the same SUM over the same rows.
app.get("/giving-pages/:id/p2p", requireAuth, wrap(async (req, res) => {
  await P2P_READY;
  const [pg] = await query(
    `SELECT gp.id, gp.title, gp.slug, gp.goal_amount, gp.p2p_enabled, gp.p2p_requires_approval, gp.campaign_id,
            gp.status, gp.page_kind, gp.published_at,
            o.org_kind, o.stripe_connected, o.stripe_account_id, o.stripe_charges_enabled, o.stripe_refused_at,
            to_char(gp.ends_on,'YYYY-MM-DD') AS ends_on, to_char(c.end_date,'YYYY-MM-DD') AS campaign_end_date, o.name AS org_name
       FROM giving_pages gp JOIN orgs o ON o.id = gp.org_id
       LEFT JOIN campaigns c ON c.id = gp.campaign_id AND c.org_id = gp.org_id
      WHERE gp.id=? AND gp.org_id=?`,
    [req.params.id, req.user.orgId]);
  if (!pg) return res.status(404).json({ error: "Not found" });
  const orgId = req.user.orgId;
  // PARITY-2 Part 2: the date the public countdown runs to, and how many of
  // the org's own days are left, for the coaching drafts' "last days" words.
  const endDate = pg.campaign_end_date || pg.ends_on || null;
  const today = orgToday(await orgTz(orgId));                       // ORG_TZ_SEAM_OK
  const daysLeft = endDate ? require("../../shared/numbers/endsOn").endsOn(endDate, { today }).daysLeft : null;   // DEFINE-1: the one days-left count

  const [tot] = await query(
    `SELECT COALESCE(SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("gifts")}),0)::float AS all_gifts,
            COALESCE(SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("gifts")}) FILTER (WHERE peer_fundraiser_id IS NOT NULL),0)::float AS through_people,
            COALESCE(SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("gifts")}) FILTER (WHERE peer_fundraiser_id IS NULL),0)::float AS direct
       FROM gifts WHERE org_id=? AND giving_page_id=? AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("gifts")}`, [orgId, pg.id]);

  const fundraisers = await query(
    `SELECT pf.id, ${require("../../shared/numbers/giftPerson").FUNDRAISER_NAME()} AS name, pf.slug, pf.status, pf.team_id, CASE WHEN ${require("../../shared/numbers/giftPerson").NOT_ERASED_ID("pf.person_id")} THEN pf.person_id END AS person_id, pf.personal_goal_amount,
            pf.email, pf.story, pf.image_url,
            t.name AS team_name,
            COALESCE((SELECT SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("gifts")}) FROM gifts WHERE peer_fundraiser_id=pf.id AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("gifts")}),0)::float AS raised,
            COALESCE((SELECT COUNT(*) FROM gifts WHERE peer_fundraiser_id=pf.id AND ${require("../../shared/numbers/money").GIFT("gifts")} AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("gifts")}),0)::int AS gift_count
       FROM peer_fundraisers pf LEFT JOIN p2p_teams t ON t.id=pf.team_id
      WHERE pf.giving_page_id=? AND pf.org_id=?
      ORDER BY raised DESC, pf.name`, [pg.id, orgId]);

  const teams = await query(
    `SELECT t.id, t.name, t.slug, t.status, t.goal_amount, t.captain_fundraiser_id,
            (SELECT COUNT(*)::int FROM peer_fundraisers pf WHERE pf.team_id=t.id AND pf.status='active') AS members,
            COALESCE((SELECT SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}) FROM gifts g JOIN peer_fundraisers pf ON pf.id=g.peer_fundraiser_id
                       WHERE pf.team_id=t.id AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")}),0)::float AS raised
       FROM p2p_teams t WHERE t.giving_page_id=? AND t.org_id=? ORDER BY raised DESC, t.name`, [pg.id, orgId]);

  const cents = n => Math.round(Number(n || 0) * 100);
  const shaped = fundraisers.map(f => ({
    id: f.id, name: f.name, slug: f.slug, status: f.status, teamName: f.team_name || null, teamId: f.team_id || null,
    isPerson: !!f.person_id, personId: f.person_id || null, giftCount: f.gift_count,
    raisedCents: cents(f.raised),
    goalCents: f.personal_goal_amount != null ? cents(f.personal_goal_amount) : null,
    // PARITY-2 Part 2: staff edit a page's words and see who to write to.
    // Staff see a fundraiser's email everywhere else in the app; the PUBLIC
    // payloads never carry it.
    email: f.email, story: f.story || "", imageUrl: f.image_url || "",
  }));
  require("./p2pTeams").teamsFromRows(teams, shaped);   // FLOWS-18: one read for the cards and the rows
  const teamCentsTotal = teams.reduce((a, t) => a + cents(t.raised), 0);
  const soloCents = shaped.filter(f => !f.teamName).reduce((a, f) => a + f.raisedCents, 0);

  res.json({
    page: { id: pg.id, title: pg.title, slug: pg.slug, p2pEnabled: pg.p2p_enabled === true,
            goalCents: pg.goal_amount != null ? cents(pg.goal_amount) : null,
            requiresApproval: pg.p2p_requires_approval === true,
            endsOn: pg.ends_on || null, campaignEndDate: pg.campaign_end_date || null, endDate, daysLeft,
            orgName: pg.org_name,
            // FIX-76 item 5: the page's one state, the same read Settings' page list says (server/give/pageCards.js
            // stateOf): Draft, Waiting, Live or Ended. A Draft offers Publish, never a link to "Not live yet".
            state: require("./pageCards").stateOf(pg, pg, { today }) },
    totals: {
      pageCents: cents(tot?.all_gifts), throughPeopleCents: cents(tot?.through_people),
      directCents: cents(tot?.direct), teamCents: teamCentsTotal, soloCents,
      // The identity this screen is built on, stated rather than assumed.
      footsSentence: `${P2P.money(teamCentsTotal)} through teams + ${P2P.money(soloCents)} through fundraisers with no team + ${P2P.money(cents(tot?.direct))} given to the page directly = ${P2P.money(cents(tot?.all_gifts))}.`,
    },
    sentence: P2P.PAGE_TOTAL_SENTENCE,
    teams: teams.map(t => ({ id: t.id, name: t.name, slug: t.slug, status: t.status, members: t.members,
      captainId: t.captain_fundraiser_id || null,
      captainName: (shaped.find(f => f.id === t.captain_fundraiser_id) || {}).name || null,
      raisedCents: cents(t.raised), goalCents: t.goal_amount != null ? cents(t.goal_amount) : null })),
    fundraisers: shaped,
    notYet: shaped.filter(f => f.status === "active" && f.raisedCents === 0),
    notYetSentence: P2P.NOT_YET_SENTENCE,
    // PARITY-2 Part 2: the pages waiting for a person to approve them.
    pending: shaped.filter(f => f.status === "pending"),
    pendingSentence: "New pages on this campaign wait here until somebody approves them. A waiting page is not public and cannot take a gift.",
    leaderboard: shaped.filter(f => f.status === "active"),
  });
}));

// Admin takedown — the safety valve: anyone can spin up a public page under
// an org's name, so staff need to be able to pull one down immediately.
// Status-only by design (not a general edit route) — content edits are the
// fundraiser owner's own business via their edit_token above; this route's
// entire job is the active/archived switch. Archiving here has the exact
// same effect as archiving a Giving Page itself: the public fundraiser page
// 404s and POST /donate/:orgSlug rejects new donations against it (both
// enforced by the WHERE status='active' clauses in the routes above).
// PARITY-2 Part 2: and APPROVAL, and A STAFF EDIT. `status` 'active'
// approves a waiting page or puts a hidden one back; 'archived' hides it. The
// words (name, story, goal, photo URL) are the fundraiser's own and usually
// edited through their manage link; staff can correct them here, for the
// page that has a typo in it the night before the walk. Slug and email never
// change: the link is already shared.
app.put("/peer-fundraisers/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const { status, name, story, personalGoalAmount, imageUrl } = req.body || {};
  const editing = [name, story, personalGoalAmount, imageUrl].some(v => v !== undefined);
  if (!editing || status !== undefined) {
    if (!status || !["active", "archived"].includes(status)) return res.status(400).json({ error: "status must be 'active' or 'archived'" });
  }
  if (name !== undefined && (!String(name).trim() || String(name).trim().length > 200)) return res.status(400).json({ error: "A fundraiser needs a name of up to 200 characters." });
  if (story !== undefined && String(story).length > 5000) return res.status(400).json({ error: "Story is too long (5,000 character max)." });
  if (imageUrl !== undefined && imageUrl && (String(imageUrl).length > 2000 || !/^https:\/\//i.test(String(imageUrl)))) return res.status(400).json({ error: "The photo has to be an https:// address." });
  if (personalGoalAmount !== undefined && personalGoalAmount !== null && personalGoalAmount !== "" &&
      (!Number.isFinite(parseFloat(personalGoalAmount)) || parseFloat(personalGoalAmount) <= 0)) return res.status(400).json({ error: "Personal goal must be a positive number." });
  const rows = await query(`SELECT *, ${require("../../shared/numbers/giftPerson").FUNDRAISER_NAME("peer_fundraisers")} AS shown_name FROM peer_fundraisers WHERE id=? AND org_id=?`, [req.params.id, req.user.orgId]);
  if (!rows.length) return res.status(404).json({ error: "Not found" });
  const cur = rows[0];
  if (editing) {
    await run(`UPDATE peer_fundraisers SET name=?, story=?, personal_goal_amount=?, image_url=?, updated_at=NOW() WHERE id=? AND org_id=?`,
      [name !== undefined ? String(name).trim() : cur.name,
       story !== undefined ? String(story) : cur.story,
       personalGoalAmount !== undefined ? (personalGoalAmount === null || personalGoalAmount === "" ? null : parseFloat(personalGoalAmount)) : cur.personal_goal_amount,
       imageUrl !== undefined ? String(imageUrl || "") : cur.image_url,
       req.params.id, req.user.orgId]);
  }
  if (status !== undefined) await run("UPDATE peer_fundraisers SET status=?, updated_at=NOW() WHERE id=? AND org_id=?", [status, req.params.id, req.user.orgId]);
  const updated = await query(
    `SELECT pf.id, pf.giving_page_id, ${require("../../shared/numbers/giftPerson").FUNDRAISER_NAME()} AS name, pf.email, pf.slug, pf.personal_goal_amount, pf.story, pf.image_url, pf.image_meta, pf.status, pf.created_at, pf.updated_at,
       COALESCE((SELECT SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("gifts")}) FROM gifts WHERE peer_fundraiser_id = pf.id AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("gifts")}), 0) AS raised_amount
     FROM peer_fundraisers pf WHERE pf.id=? AND pf.org_id=?`,
    [req.params.id, req.user.orgId]
  );
  res.json({ ...updated[0],
    sentence: status === "active" && cur.status === "pending" ? `${cur.shown_name}'s page is approved and public now. It can take gifts.`
      : status === "archived" ? `${cur.shown_name}'s page is off the public site. Past gifts still count.`
      : status === "active" ? `${cur.name}'s page is back up.`
      : `${cur.name}'s page is saved.` });
}));

// PARITY-2 Part 2: ONE FUNDRAISER'S GIFTS, for staff. Every gift through
// their page, each a row, with the total those rows foot to in cents. It is
// the same set the `fundraiser-gifts` figure source opens (figureSources.js),
// and the same SUM the P2P screen's Raised column shows: amount > 0, through
// this page. Staff see the donor's name; a fundraiser never does unless the
// donor chose it (donorLine).
app.get("/peer-fundraisers/:id/gifts", requireAuth, wrap(async (req, res) => {
  const [f] = await query(
    `SELECT pf.id, ${require("../../shared/numbers/giftPerson").FUNDRAISER_NAME()} AS name, pf.email, pf.slug, pf.status, pf.person_id, pf.personal_goal_amount, gp.title AS page_title
       FROM peer_fundraisers pf JOIN giving_pages gp ON gp.id = pf.giving_page_id AND gp.org_id = pf.org_id
      WHERE pf.id=? AND pf.org_id=?`, [req.params.id, req.user.orgId]);
  if (!f) return res.status(404).json({ error: "Not found" });
  const rows = await query(
    `SELECT g.id, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, to_char(g.date::date,'YYYY-MM-DD') AS date,
            ROUND(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}::numeric, 2)::float AS amount, g.show_name_to_fundraiser, g.show_name_publicly, g.anonymous
       FROM gifts g LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id=? AND g.peer_fundraiser_id=? AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")}
      ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC`, [req.user.orgId, f.id]);
  // GIFTS-3: a gift marked Anonymous is shown to nobody by name, the fundraiser included.
  const gifts = rows.map(r => ({ id: r.id, donorId: r.donor_id, donorName: r.donor_name || "A supporter", date: r.date,
    amountCents: Math.round(Number(r.amount) * 100), anonymous: r.anonymous === true,
    shownToFundraiser: r.show_name_to_fundraiser === true && r.anonymous !== true, shownPublicly: r.show_name_publicly === true && r.anonymous !== true }));
  const totalCents = gifts.reduce((a, g) => a + g.amountCents, 0);
  res.json({
    fundraiser: { id: f.id, name: f.name, email: f.email, slug: f.slug, status: f.status, pageTitle: f.page_title },
    gifts, totalCents,
    sentence: `Every gift given through ${f.name}'s page, ${gifts.length} in all, adding up to ${(await P2P_READY).money(totalCents)} to the cent. Hard credit stays with each donor; ${f.person_id ? "the fundraiser has a soft credit for each." : "the fundraiser is not matched to a person on file, so no soft credit is recorded."}`,
  });
}));
}

module.exports = { routers, mount };
