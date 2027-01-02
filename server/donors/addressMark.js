// server/donors/addressMark.js · FIX-183. "MAIL CAME BACK" IS A FACT ABOUT ONE ADDRESS, NOT ABOUT A PERSON.
//
// The mark (donors.address_unmailable, its reason and its day) belongs to the address it was put on, so whatever writes an
// address asks here whether it is another one. Another one is a different street, apartment, city, state or ZIP, or none at
// all. The same one written another way is not: St and Street, capitals, Maine and ME, a ZIP+4.
//
//   isMove(before, after)   is it another address
//   isTheirs(file, d)       a file's address is the one on this record
//   held(d)                 nothing is printed to this address
//   movedSince(text, d)     a paper made earlier has another address printed on it than theirs is now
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
// One short way of writing each word, whichever of them was typed.
const WORDS = Object.assign({ centre: "ctr" }, Object.fromEntries(Object.entries({
  st: "street str saint", ave: "avenue av aven", rd: "road", dr: "drive drv", ln: "lane", blvd: "boulevard boul", ct: "court crt", pl: "place", ter: "terrace terr",
  cir: "circle circ", hwy: "highway hiway", pkwy: "parkway pky pkway parkwy", sq: "square", trl: "trail", tpke: "turnpike trnpk", xing: "crossing", rte: "route rt", pt: "point",
  hts: "heights ht", cv: "cove", rdg: "ridge", mtn: "mountain", aly: "alley", plz: "plaza", expy: "expressway expwy", ext: "extension", cswy: "causeway", lndg: "landing",
  trce: "trace", fwy: "freeway", crk: "creek", ctr: "center", jct: "junction", hl: "hill", hls: "hills", vly: "valley", vlg: "village", vw: "view", lk: "lake",
  spg: "spring", spgs: "springs", est: "estate", ests: "estates", grv: "grove", gdn: "garden", gdns: "gardens", mdw: "meadow", mdws: "meadows", hbr: "harbor harbour", is: "island",
  cres: "crescent", brg: "bridge", mnr: "manor", riv: "river", n: "north", s: "south", e: "east", w: "west", ne: "northeast", nw: "northwest", se: "southeast", sw: "southwest",
  mt: "mount", ft: "fort", bldg: "building", fl: "floor flr", rm: "room", co: "county cnty", trlr: "trailer", ph: "penthouse",
  "1st": "first", "2nd": "second", "3rd": "third", "4th": "fourth", "5th": "fifth", "6th": "sixth", "7th": "seventh", "8th": "eighth", "9th": "ninth", "10th": "tenth", "11th": "eleventh", "12th": "twelfth",
}).flatMap(([short, long]) => long.split(" ").map(w => [w, short]))));
// Apt 4, Unit 4 and #4 are one door.
const DOOR = new Set(["apt", "apartment", "unit", "ste", "suite", "no", "number"]);
const HALF = { "½": " 1/2", "¼": " 1/4", "¾": " 3/4" };
const words = v => String(v || "").replace(/[½¼¾]/g, c => HALF[c]).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’.]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
const line = v => words(v).map(w => (Object.hasOwn(WORDS, w) ? WORDS[w] : w)).join(" ");
// N E is NE, 4 B and 4-B are 4B, and the two ways to write a box, a county road, a state road and a rural route.
const street = d => line(`${d.address || ""} ${d.address2 || ""}`).split(" ").filter(w => !DOOR.has(w)).join(" ")
  .replace(/\b([ns]) ([ew])\b/g, "$1$2").replace(/\b(\d+) ([a-z])(?= |$)/g, "$1$2").replace(/(^| )([a-z]) (\d+)(?= |$)/g, "$1$2$3")
  .replace(/^(?:post office|p ?o) box /, "po box ").replace(/\bcr ?(?=\d)/g, "co rd ").replace(/\bstate rte\b|\bsr ?(?=\d)/g, "st rte ").replace(/\brural rte\b|\br ?r ?(?=\d)/g, "rr ").replace(/ +/g, " ").trim();
const CODE = new Map(Object.entries(US_STATES).map(([code, name]) => [words(name).join(" "), code.toLowerCase()]));
const CODES = new Set(CODE.values());
const state = d => { const s = words(d.state).join(" "); return CODE.get(s) || s.replace(/ /g, ""); };
// The first five; a file that read ZIPs as numbers lost the 0 in front.
const zip = d => { const z = words(d.zip).join(""), m = z.match(/^(\d{5})(?:\d{4})?$/); return m ? m[1] : /^\d{4}$/.test(z) ? `0${z}` : z; };
const place = d => [line(d.city), state(d), zip(d)].filter(Boolean).join(" ");
// The whole address on one line: "12 Elm St, Portland, Maine 04101-2210" in the street box is the same as its four boxes.
function whole(d) {
  const tail = place(d), cut = String(d.address || "").trim().match(/^(.*\S)[\s,]+(\p{L}[\p{L}. ]*?)[\s,]+(\d{5})(?:-?\d{4})?$/u);
  let s = street(d);
  if (cut) {   // its last words are a state and a ZIP: read them as the boxes are read
    const w = words(cut[2]);
    for (let i = 0; i < w.length; i++) { const st = CODE.get(w.slice(i).join(" ")) || (i === w.length - 1 && CODES.has(w[i]) ? w[i] : null);
      if (st) { s = [street({ address: `${cut[1]} ${w.slice(0, i).join(" ")}`, address2: d.address2 }), st, cut[3]].join(" "); break; } }
  }
  return tail && !s.endsWith(` ${tail}`) ? `${s} ${tail}` : s;
}
const isMove = (before, after) => (street(before) !== street(after) || line(before.city) !== line(after.city) || state(before) !== state(after) || zip(before) !== zip(after)) && whole(before) !== whole(after);
// A file's address, on somebody already here: what the file leaves blank is theirs. With no street in it, it is no address.
const isTheirs = (file, d) => !!String(file.address || "").trim() && !isMove(Object.fromEntries(ADDRESS.map(k => [k, String(file[k] || "").trim() ? file[k] : d[k]])), d);

// The block a paper prints ("12 Elm St, Apt 4\nLexington, KY 40502", shared/mailingAddress.js), read back. None printed is no other address.
// The same block as today's is the same address, whatever is in it: a postcode from abroad, or a town and no street, can't be read back.
function movedSince(text, d) {
  if (String(text || "").trim() === require("../../shared/mailingAddress").mailingAddress(d)) return false;
  const [first, place = ""] = String(text || "").trim().split("\n"), m = place.match(/^(.*?)\s*(\d{4,5}(?:-?\d{4})?)?$/), at = m[1].lastIndexOf(",");
  return !!first && isMove({ address: first, city: at < 0 ? m[1] : m[1].slice(0, at), state: at < 0 ? "" : m[1].slice(at + 1), zip: m[2] }, d);
}

const held = d => d.address_unmailable === true && !!String(d.address || "").trim();
const clear = (write, orgId, id, and = "", args = []) => write(`UPDATE donors SET ${MARK[0]} = false, ${MARK[1]} = NULL, ${MARK[2]} = NULL WHERE id = ? AND org_id = ?${and}`, [id, orgId, ...args]);

// ── By hand ──
// `seen` is the address on the screen. Somebody may have corrected it since: the letter came back from the old one.
async function setByHand(orgId, id, { on, seen }, who) {
  if (typeof on !== "boolean") return { status: 400, error: "bad_mark", sentence: "Say whether mail came back from this address." };
  const [d] = await query(`SELECT id, name, ${ADDRESS.concat(MARK).join(", ")} FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL AND erased_at IS NULL`, [id, orgId]);
  if (!d) return { status: 404, error: "not_found", sentence: "That person is not on file." };
  if (on && !String(d.address || "").trim()) return { status: 409, error: "no_address", sentence: `${d.name} has no address on file, so there is nothing to mark.` };
  const changed = { status: 409, error: "address_changed", sentence: `${d.name}'s address has changed since you opened this. Look at the new one first.` };
  if (seen && typeof seen === "object" && isMove(seen, d)) return changed;
  if ((d.address_unmailable === true) === on) return { id: d.id, on, unchanged: true };   // who marked it first, and when, stays
  // Written only while it is still the address just read: a correction saved in between keeps its own.
  const still = ` AND ${ADDRESS.map(k => `${k} IS NOT DISTINCT FROM ?`).join(" AND ")}`, was = ADDRESS.map(k => d[k]);
  let wrote;
  if (!on) wrote = await clear(run, orgId, d.id, still, was);
  else {
    const [u] = await query("SELECT name FROM users WHERE id = ?", [who.id]);   // read by a person, so their name and not the login email
    wrote = await run(`UPDATE donors SET ${MARK[0]} = true, ${MARK[1]} = ?, ${MARK[2]} = NOW() WHERE id = ? AND org_id = ?${still}`, [`Marked by ${(u && u.name) || who.name}`.slice(0, 200), d.id, orgId, ...was]);
  }
  if (!wrote.changes) return changed;
  await require("../effects/afterChange").afterChange(orgId, [d.id], { door: "person_flag", recalc: false }).catch(e => console.error("[address mark] after change:", e.message));
  return { id: d.id, on, sentence: on ? `Letters, labels and mailing lists leave ${d.name} out until the address changes.` : `${d.name} gets letters and labels at this address again.` };
}

module.exports = { WHY, MARK, CLEARED, isMove, isTheirs, movedSince, held, clear, setByHand };
