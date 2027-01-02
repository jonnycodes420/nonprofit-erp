// server/donors/addressMark.js · FIX-183. "MAIL CAME BACK" IS A FACT ABOUT ONE ADDRESS, NOT ABOUT A PERSON.
//
// The mark (donors.address_unmailable, its reason and its day) belongs to the address it was put on, so whatever writes an
// address asks here whether it is another one. Another one is a different street, apartment, city, state or ZIP, or none at
// all. The same one written another way is not: St and Street, capitals, Maine and ME, a ZIP+4.
//
//   isMove(before, after)   is it another address
//   held(d)                 nothing is printed to this address
//   clear(run, org, id)     the mark comes off (after the address is written; `run` is the caller's, so a transaction holds it)
//   MARK                    the three columns. An Undo puts back all three beside the address, so it needs them as they were
//   setByHand(...)          the profile's Contact tab: "Mail came back from here" and "This address is right"
// It is code and not a database trigger on purpose: an Undo and a merge write an address and its mark together.
"use strict";
const { query, run } = require("../db/query");
const { US_STATES } = require("../../shared/usStates");

const WHY = "mail to this address came back";
const ADDRESS = ["address", "address2", "city", "state", "zip"], MARK = ["address_unmailable", "address_unmailable_reason", "address_unmailable_at"];
const CLEARED = { address_unmailable: false, address_unmailable_reason: null, address_unmailable_at: null };

// ── Is it the same address? ──
const WORDS = { street: "st", str: "st", avenue: "ave", av: "ave", road: "rd", drive: "dr", lane: "ln", boulevard: "blvd", court: "ct", place: "pl", terrace: "ter",
  circle: "cir", highway: "hwy", parkway: "pkwy", square: "sq", trail: "trl", turnpike: "tpke", crossing: "xing", route: "rte", point: "pt", heights: "hts",
  cove: "cv", ridge: "rdg", mountain: "mtn", alley: "aly", plaza: "plz", expressway: "expy", extension: "ext", causeway: "cswy", landing: "lndg",
  north: "n", south: "s", east: "e", west: "w", northeast: "ne", northwest: "nw", southeast: "se", southwest: "sw", saint: "st", mount: "mt", fort: "ft",
  building: "bldg", floor: "fl", room: "rm" };
// Apt 4, Unit 4 and #4 are one door.
const DOOR = new Set(["apt", "apartment", "unit", "ste", "suite", "no", "number"]);
const words = v => String(v || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’.]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
const line = v => words(v).map(w => (Object.hasOwn(WORDS, w) ? WORDS[w] : w));
const street = d => line(`${d.address || ""} ${d.address2 || ""}`).filter(w => !DOOR.has(w)).join(" ").replace(/^(?:post office|p o) box /, "po box ");
const CODE = new Map(Object.entries(US_STATES).map(([code, name]) => [words(name).join(" "), code.toLowerCase()]));
const state = d => { const s = words(d.state).join(" "); return CODE.get(s) || s.replace(/ /g, ""); };
// The first five; a file that read ZIPs as numbers lost the 0 in front.
const zip = d => { const z = words(d.zip).join(""), m = z.match(/^(\d{5})(?:\d{4})?$/); return m ? m[1] : /^\d{4}$/.test(z) ? `0${z}` : z; };
const isMove = (before, after) => street(before) !== street(after) || line(before.city).join(" ") !== line(after.city).join(" ") || state(before) !== state(after) || zip(before) !== zip(after);

const held = d => d.address_unmailable === true && !!String(d.address || "").trim();
const clear = (write, orgId, id) => write(`UPDATE donors SET ${MARK[0]} = false, ${MARK[1]} = NULL, ${MARK[2]} = NULL WHERE id = ? AND org_id = ?`, [id, orgId]);

// ── By hand ──
// `seen` is the address on the screen. Somebody may have corrected it since: the letter came back from the old one.
async function setByHand(orgId, id, { on, seen }, who) {
  if (typeof on !== "boolean") return { status: 400, error: "bad_mark", sentence: "Say whether mail came back from this address." };
  const [d] = await query(`SELECT id, name, ${ADDRESS.concat(MARK).join(", ")} FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL AND erased_at IS NULL`, [id, orgId]);
  if (!d) return { status: 404, error: "not_found", sentence: "That person is not on file." };
  if (on && !String(d.address || "").trim()) return { status: 409, error: "no_address", sentence: `${d.name} has no address on file, so there is nothing to mark.` };
  if (seen && typeof seen === "object" && isMove(seen, d)) return { status: 409, error: "address_changed", sentence: `${d.name}'s address has changed since you opened this. Look at the new one first.` };
  if ((d.address_unmailable === true) === on) return { id: d.id, on, unchanged: true };   // who marked it first, and when, stays
  if (!on) await clear(run, orgId, d.id);
  else {
    const [u] = await query("SELECT name FROM users WHERE id = ?", [who.id]);   // read by a person, so their name and not the login email
    await run(`UPDATE donors SET ${MARK[0]} = true, ${MARK[1]} = ?, ${MARK[2]} = NOW() WHERE id = ? AND org_id = ?`, [`Marked by ${(u && u.name) || who.name}`.slice(0, 200), d.id, orgId]);
  }
  await require("../effects/afterChange").afterChange(orgId, [d.id], { door: "person_flag", recalc: false }).catch(e => console.error("[address mark] after change:", e.message));
  return { id: d.id, on, sentence: on ? `Letters, labels and mailing lists leave ${d.name} out until the address changes.` : `${d.name} gets letters and labels at this address again.` };
}

module.exports = { WHY, MARK, CLEARED, isMove, held, clear, setByHand };
