// tests/lib/money5ProfileChecks.js · MONEY-5 items 3 and 4, the two profiles the fleet opened.
//
// A soft-credited donor (the fleet's "W7 Soft Giver" shape: one person gives, another is credited) and a
// donor with an indicated bequest ("W138 Planned"). Fake names, a fresh org.
//
// Item 4: each profile loads every fact: the rail is a 200 with nothing unavailable, and no part of the
//   profile read fails. (The staging failure did not reproduce; the rail now reads each fact on its own,
//   so one that fails is named and the rest still show.)
// Item 3: one answer says what planned gifts a person and the org have (server/majorGifts/plannedOnFile.js):
//   the profile's About and its card read /donors/:id/planned, Home's Planned giving card counts the same
//   people and opens on them, and the Donors list's "Planned gift on file" filter finds them. Dates are
//   civil days in words, never "2026-12-12T00:00:00.000Z". Red on main: /donors/:id/planned is a 404,
//   Home returned no planned card (0 signs), and the planned-gifts list carried a timestamp.
"use strict";

async function money5Profiles({ ok, api, q, freshOrg }) {
  const ORG = "org_m5profiles";
  const tok = await freshOrg(ORG, "Money Five Profiles (test)");
  const mk = async name => (await api("POST", "/donors", tok, { name, email: name.split(" ")[0].toLowerCase() + "@m5profiles.invalid" })).body.id;
  const giver = await mk("Linnea Halvorsen"), credited = await mk("Teodor Vasquez-Ring"), bequest = await mk("Mireille Osterberg");
  const g = await api("POST", `/donors/${giver}/gifts`, tok, { amount: 250, date: "2026-11-02", payment_method: "check", softCredits: [{ donorId: credited, pct: 100 }] });
  const pg = await api("POST", `/donors/${bequest}/planned-gifts`, tok, { type: "bequest", estimated_value: 25000, date_indicated: "2026-11-03" });
  ok("§M5 fixture: a gift with a soft credit and an indicated bequest", g.status === 201 && pg.status === 201, { g: g.status, pg: pg.status, b: pg.body });
  const [sc] = await q(`SELECT COUNT(*)::int n FROM gift_soft_credits WHERE org_id=$1 AND donor_id=$2`, [ORG, credited]);
  ok("§M5 fixture: the credited person holds the soft credit", sc.n === 1, sc);

  // ── item 4: every profile loads its facts ──
  for (const [id, who] of [[giver, "the giver"], [credited, "the soft-credited donor"], [bequest, "the bequest donor"]]) {
    const rail = await api("GET", `/donors/${id}/rail`, tok);
    ok(`§M5 item 4: ${who}'s rail loads every fact`, rail.status === 200 && Array.isArray(rail.body.unavailable) && rail.body.unavailable.length === 0,
      { status: rail.status, unavailable: rail.body && rail.body.unavailable, err: rail.body && rail.body.error });
    const prof = await api("GET", `/donors/${id}/profile`, tok);
    const failed = Object.entries(prof.body || {}).filter(([, v]) => v && typeof v === "object" && (v.status >= 400 || v.error)).map(([k]) => k);
    ok(`§M5 item 4: ${who}'s profile read has no failed part`, prof.status === 200 && failed.length === 0, { status: prof.status, failed });
  }

  // ── item 3: a planned gift on file, everywhere it is named ──
  const pl = await api("GET", `/donors/${bequest}/planned`, tok);
  const b = pl.body || {};
  ok("§M5 item 3: the person's answer: on file, the bequest in words, the date as a day",
    pl.status === 200 && b.onFile === true && b.gifts && b.gifts[0] && b.gifts[0].dateIndicated === "2026-11-03" && b.gifts[0].dateWords === "Nov 3, 2026"
    && b.words === "Bequest, est. $25,000, indicated Nov 3, 2026", { status: pl.status, body: b });
  const list = await api("GET", `/donors/${bequest}/planned-gifts`, tok);
  ok("§M5 item 3: the planned-gifts list carries the day, not a moment at UTC midnight (fleet: \"Indicated2026-12-12T00:00:00.000Z\")",
    list.status === 200 && list.body[0] && list.body[0].date_indicated === "2026-11-03", list.body && list.body[0] && list.body[0].date_indicated);
  const nobody = await api("GET", `/donors/${credited}/planned`, tok);
  ok("§M5 item 3: a person with nothing on file says so", nobody.status === 200 && nobody.body.onFile === false && nobody.body.words === "", nobody.body);
  const home = await api("GET", "/home/five", tok);
  const hp = home.body && home.body.planned;
  ok("§M5 item 3: Home's Planned giving card shows the gift on file (fleet: \"0 on file\", and no card at all)",
    home.status === 200 && hp && hp.onFile === 1 && hp.bequests === 1 && hp.onFileSource && hp.onFileSource.key === "planned-on-file", { status: home.status, planned: hp });
  if (hp && hp.onFileSource) {
    const rows = await api("GET", `/figures/${hp.onFileSource.key}/rows`, tok);
    const ids = ((rows.body && rows.body.rows) || []).map(r => r.donor_id || r.donorId || r.id);
    ok("§M5 item 3: Home's number opens on the same person, and foots", rows.status === 200 && rows.body.value === hp.onFile && ids.length === 1 && ids[0] === bequest,
      { status: rows.status, value: rows.body && rows.body.value, ids });
  }
  const where = encodeURIComponent(JSON.stringify({ conditions: [{ field: "planned_on_file", op: "yes" }] }));
  const dl = await api("GET", `/donors?role=&limit=50&where=${where}`, tok);
  const dIds = ((dl.body && dl.body.donors) || []).map(d => d.id);
  ok("§M5 item 3: the Donors list's \"Planned gift on file\" finds the same person", dl.status === 200 && dIds.length === 1 && dIds[0] === bequest, { status: dl.status, dIds, e: dl.body && dl.body.sentence });
  // A deleted person holds nothing on file: Home and the filter stop counting them (the fleet's W138 was deleted by its own walk).
  await api("DELETE", `/donors/${bequest}`, tok);
  const home2 = (await api("GET", "/home/five", tok)).body;
  ok("§M5 item 3: a deleted person's bequest leaves Home's count", !home2.planned || !home2.planned.onFile, home2.planned);
}

module.exports = { money5Profiles };
