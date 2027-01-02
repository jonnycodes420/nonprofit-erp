// shared/sheetRead/addressMarks.js · FIX-189. A ROW WITH ONLY AN EMAIL STILL SAYS "DO NOT".
//
// "ada@example.com, DNC" has nobody's name, so it is never made a person. What it asks for is about the address, and it is kept here:
//   · `add` holds one entry an address, whatever the order of the rows; `at` says who in the file has a row at it.
//   · `settle`, once every row is read: a row with an ID somebody in the file has is that person's, wherever they stand in it.
//     Otherwise people in the file have that address: the mark is theirs, all of them. Otherwise it is an address for the server to
//     place (server/imports/addressMarks.js): on whoever has it in Steward, or kept for whoever is added with it.
//   · `reasons`: the row stays on the set-aside list and says what it did. -> the addresses the server places, with the marks she let stand
//   · `emailList`: a sheet that is only emails, called "Do not contact list". The marks are in its title, so she is asked, once a sheet.
// Deceased is never read from one: it needs a name (FIX-144). Pure.
import { marksNamed, doNotHeader } from "../doNotWords.js";
import { EMAIL_CELL_RE } from "../importUnreadable.js";
import { noteFlagsOf } from "../importGiftRules.js";
const s = v => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();
export const ADDRESS_MARKS = { doNotContact: "do not contact", doNotSolicit: "do not ask for money", doNotMail: "do not mail", doNotEmail: "do not email", optOut: "opted out of email", doNotCall: "do not call" };
const KINDS = Object.keys(ADDRESS_MARKS);
export const LEFT_AS_IS = "only an email, and you chose to leave it as it is";
const saidOf = a => KINDS.filter(k => a.comms[k] || (a.prefNotes || []).some(n => noteFlagsOf(n.value).includes(k)));
export const marksOn = comms => KINDS.filter(k => comms[k]);
const andList = l => (l.length < 3 ? l.join(" and ") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
export const namesShort = l => andList(l.length > 3 ? [...l.slice(0, 2), `${(l.length - 2).toLocaleString("en-US")} others`] : l);
export const markWords = comms => andList(marksOn(comms).map(k => ADDRESS_MARKS[k]));

// `sure(mark)`: she has said yes to the list it came from, so it stands over the same mark said elsewhere.
export function addressBook(sure = () => false) {
  const by = new Map(), rows = new Map(), owners = new Map(), idOf = new Map();
  const onto = (to, a) => { for (const [k, v] of Object.entries(a.comms)) if (!to.comms[k] || (sure(v) && !sure(to.comms[k]))) to.comms[k] = v; };
  const keep = stub => {
    const was = by.get(stub.key);
    if (!was) { by.set(stub.key, stub); return stub; }
    onto(was, stub); was.prefNotes.push(...stub.prefNotes); was.lines.push(...stub.lines);
    return was;
  };
  return {
    // `id`: the row's ID in the old system, whose it is once every row is read
    stub: (email, sheet, line, quiet, id) => ({ key: `address:${email}${id ? `|${id}` : ""}`, id: id || null, name: email, email, addressOnly: true, quiet: !!quiet, comms: {}, prefNotes: [], people: [], lines: [`${sheet}:${line}`], firstSheet: sheet, firstLine: line, roles: [] }),
    has: a => saidOf(a).length > 0,
    at(email, person) { if (!owners.has(email)) owners.set(email, new Set()); owners.get(email).add(person); },
    add(stub, row = null) {
      delete stub.comms.deceased; delete stub.comms.optIn;
      const at = keep(stub);
      if (row) rows.set(row, at);
    },
    // -> the addresses nobody in the file has, to be asked about beside the people. `withId(id)`: the person in the file who has it
    settle(peopleList, withId) {
      const listed = new Set(peopleList);
      // money with an email and no name waits on somebody of its own (FIX-212): what it says is said once, by the address
      const said = new Set([...by.values()].map(a => a.email));
      for (const p of peopleList) if (p.emailNamed && said.has(p.email)) { for (const k of KINDS) delete p.comms[k]; p.prefNotes = []; }
      for (const a of [...by.values()].filter(x => x.id)) {
        const p = withId(a.id);
        if (p && listed.has(p) && !p.emailNamed) { idOf.set(a, p); continue; }
        // an ID nobody in the file has: the row is about its address
        by.delete(a.key); a.key = `address:${a.email}`; a.id = null;
        const at = keep(a);
        if (at !== a) for (const [r, x] of rows) if (x === a) rows.set(r, at);
      }
      for (const a of by.values()) {
        a.says = saidOf(a);
        a.inFile = idOf.has(a) ? [idOf.get(a)] : [...(owners.get(a.email) || [])].filter(p => listed.has(p));
        for (const p of a.inFile) {
          onto(p, a);
          p.prefNotes = [...(p.prefNotes || []), ...a.prefNotes.filter(n => !(p.prefNotes || []).some(x => x.value === n.value))];
        }
      }
      return [...by.values()].filter(a => !a.inFile.length);
    },
    reasons(aside) {
      const out = new Map();
      for (const a of by.values()) {
        // her answer is on the people in the file, or on the address itself
        const on = a.inFile.length ? a.inFile[0].comms : a.comms;
        const comms = Object.fromEntries(a.says.filter(k => on[k]).map(k => [k, on[k]]));
        out.set(a, { ...a, comms, inFile: a.inFile.map(p => p.key), names: a.inFile.map(p => p.name) });
      }
      for (const r of aside) {
        const a = out.get(rows.get(r)); if (!a) continue;
        const who = namesShort(a.names), on = markWords(a.comms);
        r.address = a.email;
        r.marked = !!on;
        r.reason = !on ? LEFT_AS_IS
          : a.names.length ? `only an email${a.id ? ", with the same ID as" : ", the same as"} ${who} in this file. ${who} ${a.names.length > 1 ? "are" : "is"} marked ${on}`
          : `only an email, so nobody was added. It is marked ${on}`;
      }
      return [...out.values()].filter(a => !a.id && marksOn(a.comms).length);   // one with an ID is that person's, as a row with a name is
    },
  };
}

// "NC" alone is North Carolina as often as a system's own code for no contact, so it is read only in a column about contact.
const NC = /^\s*n\.?\s?c\.?\s*$/i;
// A sheet of one column of emails whose title, sheet or file name says a "do not" -> { marks, called, count, first, header }
const OPTED = /\b(unsubscribed?|unsubscribes|opt(ed)?[\s_-]*outs?|suppress(ion|ed)?)\b/i;
export function emailList(sheet, fileName, only) {
  const grid = sheet.grid || [], rows = [];
  for (let i = 0; i < grid.length; i++) { const c = (grid[i] || []).map(s).filter(Boolean); if (!c.length) continue; if (c.length > 1) return null; rows.push([i, c[0]]); }
  const at = rows.findIndex(([, v]) => EMAIL_CELL_RE.test(v)); if (at < 0 || at > 3) return null;
  const emails = rows.slice(at); if (!emails.every(([, v]) => EMAIL_CELL_RE.test(v))) return null;
  for (const called of [...rows.slice(0, at).map(r => r[1]), s(sheet.name), only ? s(fileName).replace(/\.\w{2,5}$/, "") : ""].filter(Boolean)) {
    const plain = called.replace(/[_-]+/g, " "), one = doNotHeader(plain), named = one ? [one] : NC.test(plain) ? [] : marksNamed(plain), marks = named.length || !OPTED.test(plain) ? named : ["optOut"];
    if (marks.length) return { marks, called, count: emails.length, first: emails[0][0], header: at > 0 ? rows[at - 1][0] : null };
  }
  return null;
}
const MARK_WORD = { doNotContact: "Do not contact", doNotSolicit: "Do not ask for money", doNotMail: "Do not mail", doNotEmail: "Do not email", doNotCall: "Do not call", optOut: "Do not email" };
// `many`: more than one sheet is such a list, so each has its own question and its own answer
export function emailListQuestion(l, sheet, answers, many) {
  const id = many ? `emailList:${sheet}` : "emailList", said = answers[id] === "yes" || answers[id] === "no" ? answers[id] : null, mark = andList([...new Set(l.marks.map(k => MARK_WORD[k]))]);
  return { id, kind: "emailList", optional: !!said, answer: said, chosen: !!said, count: l.count, sheet, marks: l.marks,
    text: `${many && l.called !== s(sheet) ? `The list on "${sheet}"` : "This list"} is only emails, and it's called "${l.called}". Mark everybody on it ${mark}?`,
    hint: "Nobody is added as a new person. An import only ever adds a mark; it never clears one.",
    options: [{ key: "yes", label: `Mark them ${mark}` }, { key: "no", label: "Leave them as they are" }] };
}
// the same sheet with the marks beside each email, its line numbers unchanged
export function asMarked(sheet, l, yes) {
  const HEAD = { doNotContact: "Do Not Contact", doNotSolicit: "Do Not Solicit", doNotMail: "Do Not Mail", doNotEmail: "Do Not Email", doNotCall: "Do Not Call", optOut: "Opted Out" };
  const body = sheet.grid.slice(l.first).map(r => { const v = (r || []).map(s).find(Boolean) || ""; return [v, ...l.marks.map(() => (v && yes ? "Yes" : ""))]; });
  return { grid: [["Email", ...l.marks.map(k => HEAD[k])], ...body], shift: l.first - 1 };
}
// "ada@example.com" beside Status: DNC. A named row keeps that cell on the person; this one has nobody to keep it on, so a cell that is
// only a "do not" counts. "No mail received" and "Called, do not know" are not only that. In a column of an address, a date or
// when they were last contacted, "No contact" is nobody has yet. Any other "do not" there is one: Email Address Status: Unsubscribed.
const ELSEWHERE = new Set(["address", "address2", "city", "state", "zip", "country", "date", "dueDate", "pledgedOn"]);
const ELSEWHERE_HDR = /\b(address|street|city|town|county|state|province|region|territory|zip|postal|post ?code|country|date|day|when|last|latest|first|previous|prior|recent|next|contacted)\b|\bcontact (made|history|results?|outcomes?|attempts?)\b/i;
const PLAIN = new Set("do not dont don't no nc more further any please on the our list by via and or nor postal physical direct mail mails mailing mailings email emails e call calls phone contact solicit solicitation solicitations ask appeal appeals dnc dns dnm dne d n c s m unsubscribed unsubscribe unsubscribes newsletter newsletters only me them".split(" "));
const NOT_YET = /^\s*no\s+contact\b(?!.*\bplease\b)/i;
export const notYet = c => NOT_YET.test(c.value) && (ELSEWHERE.has(c.role) || ELSEWHERE_HDR.test(String(c.header || "").replace(/[_-]+/g, " ")));
// `shifted`: the row is wider than its header, so no cell is known to be in its own column
export function anyCell(stub, cells, shifted) {
  for (const c of cells) {
    if (NC.test(c.value) || (!shifted && notYet(c))) continue;
    const v = String(c.value || "").replace(/[\u2018\u2019]/g, "'").toLowerCase();
    if (!v || v.length > 60 || !v.split(/[\s,;:.!/&+*()[\]_-]+/).filter(Boolean).every(w => PLAIN.has(w))) continue;
    for (const k of marksNamed(c.value)) stub.comms[k] = stub.comms[k] || c;
  }
}
