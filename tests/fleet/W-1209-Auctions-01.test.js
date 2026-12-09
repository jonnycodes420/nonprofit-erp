// fleet: "Auction winners' draft discard on the Auctions page (exists only via Communications Drafts)."
// fixed by: HONEST-11 item 4
// inputs: an auction (made-up) with one registered bidder, its "bidding closes soon" draft (POST /auctions/:id/closing-note), discarded the way every draft is (POST /drafts/dismiss, as a staff member), then Undo (POST /drafts/restore) and preparing it again
//
// Discarding a draft archives it (status 'archived'); the Auctions page read only 'dismissed' as gone. So a draft
// discarded in Communications stayed on the Auctions page with a Send button, and it held its bidder's place, so
// "Prepare" again wrote nothing. The page now reads archived as gone and discards through the same call, with Undo.
// Red on main: the archived draft is still on GET /auctions/:id, and preparing again makes none.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, api, q, login } = require("../helpers");
const { testNow, RealDate } = require("../clock");
const { run, freshOrg, person, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1209au01";
run(async () => {
  const admin = await freshOrg(ORG, "Fleet Auction Draft Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Olu Officer','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = await login(email, PASSWORD);
  const now = testNow();
  const local = t => new RealDate(t).toISOString().slice(0, 16);   // "YYYY-MM-DDTHH:MM", a day either side of now in any zone
  const made = await api("POST", "/auctions", admin, { title: "Lantern Night Silent Auction",
    opensLocal: local(now - 86400e3), closesLocal: local(now + 3 * 86400e3) });
  ok("setup: an auction is made", made.status === 200 && !!made.body.id, made.body);
  const id = made.body.id;
  const donor = await person(admin, "Bram Bidwell");
  await q(`INSERT INTO auction_bidders (id,org_id,auction_id,donor_id,name,email,bidder_number,token_hash,created_by,created_by_name)
           VALUES ('abd_w1209au',$1,$2,$3,'Bram Bidwell','bram.bidwell@fleet.invalid',1,'th_w1209au','system:test:fleet','Fleet test')`, [ORG, id, donor]);
  const note = await api("POST", `/auctions/${id}/closing-note`, staff, {});
  ok("setup: the staff member prepares the closing note, one draft", note.status === 200 && note.body.made === 1, note.body);
  const before = (await api("GET", `/auctions/${id}`, staff)).body.drafts || [];
  ok("setup: the page lists the waiting draft", before.length === 1 && before[0].status === "pending_review", before);

  const gone = await api("POST", "/drafts/dismiss", staff, { drafts: [{ kind: "milestone", id: before[0].id }] });
  ok("the staff member can discard it (the call the page's × makes)", gone.status === 200, gone.body);
  const after = (await api("GET", `/auctions/${id}`, staff)).body.drafts || [];
  ok("a discarded draft is gone from the Auctions page", after.length === 0, after);
  const back = await api("POST", "/drafts/restore", staff, { drafts: [{ kind: "milestone", id: before[0].id }] });
  const again = (await api("GET", `/auctions/${id}`, staff)).body.drafts || [];
  ok("Undo brings it back to the page, waiting", back.status === 200 && again.length === 1 && again[0].status === "pending_review", again);

  await api("POST", "/drafts/dismiss", admin, { drafts: [{ kind: "milestone", id: before[0].id }] });
  const redo = await api("POST", `/auctions/${id}/closing-note`, admin, {});
  ok("after a discard, preparing the note again writes a fresh draft", redo.status === 200 && redo.body.made === 1, redo.body);
  const fresh = (await api("GET", `/auctions/${id}`, admin)).body.drafts || [];
  ok("and the page shows only that one", fresh.length === 1 && fresh[0].id !== before[0].id, fresh);
});
