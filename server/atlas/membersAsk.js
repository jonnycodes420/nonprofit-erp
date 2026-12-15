// server/atlas/membersAsk.js · ATLAS-24 item 4. A MEMBERSHIP STATUS IS THE MEMBERSHIPS PAGE'S COUNT.
//
// Jarvis (13 to 14 Dec, the walk org): "Atlas also claims 1 membership in grace where the Memberships surface shows
// Grace 0." Ask's query layer counted memberships whose stored status mentions "grace", every row; the Memberships page
// counts through the figure source `members` (server/figures/donors.js): status equal to the word, the person not
// deleted, the level on file. A grace membership whose person was deleted is 1 to the query and 0 to the page. On
// staging (e97d16e) no membership is in grace now, so the 1 can't be read back; the two rules differ by exactly
// that row, and this reader and the plan bridge (planBridge.js) make Atlas and Ask say the page's figure.
"use strict";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const STATUS = "(grace|in (?:their |the |a )?grace(?: period)?|active|current|lapsed|expired|cancell?ed)";
const ASK = new RegExp(`^(?:(?:and|so|ok|okay)[, ]+)?(?:(how many)|list|show(?: me)?|which|who are|what)?\\s*(?:of\\s+)?(?:the |our |my )?(?:memberships?|members)\\s+(?:are |is |were )?(?:currently |now |still )?${STATUS}(?: right now| now| today)?$`);
// ATLAS-25: no status said ("How many members do we have?"): the page's four counts, the active ones first. It had said
// every membership row ever ("9 memberships on file" over 1 active and 8 cancelled).
const ANY = /^(?:(?:and|so|ok|okay)[, ]+)?(?:how many|number of) (?:of our |our |the )?(?:memberships?|members)(?: (?:do we have|are there|have we got))?(?: right now| now| today| in total| on file)?$/;
// "How many active members do we have?": the status before the word.
const FRONT = /^(?:(?:and|so|ok|okay)[, ]+)?(?:how many|number of) (?:of our |our |the )?(active|current|lapsed|expired|cancell?ed) (?:memberships?|members)(?: (?:do we have|are there|have we got))?(?: right now| now| today| in total)?$/;
const WORD = { active: "active", current: "active", lapsed: "lapsed", expired: "lapsed", cancelled: "cancelled", canceled: "cancelled" };

function read(text) {
  const t = norm(text);
  if (!t || t.length > 90) return null;
  const m = ASK.exec(t);
  const f = !m && FRONT.exec(t);
  if (f) return { kind: "members_count", status: WORD[f[1]], words: String(text || "").trim() };
  if (!m) return ANY.test(t) ? { kind: "members_count", status: "all", words: String(text || "").trim() } : null;
  const status = /grace/.test(m[2]) ? "grace" : WORD[m[2]];
  return status ? { kind: "members_count", status, words: String(text || "").trim() } : null;
}

const SAID = {
  grace: k => `${k === 0 ? "No membership is" : k === 1 ? "1 membership is" : `${k} memberships are`} in its grace period`,
  active: k => `${k === 0 ? "No membership is" : k === 1 ? "1 membership is" : `${k} memberships are`} active`,
  lapsed: k => `${k === 0 ? "No one's" : k === 1 ? "1 person's" : `${k} people's`} latest membership lapsed, with none held now`,
  cancelled: k => `${k === 0 ? "No membership is" : k === 1 ? "1 membership is" : `${k} memberships are`} cancelled`,
};
const PAGE = { grace: "Grace", active: "Active", lapsed: "Lapsed", cancelled: "Cancelled" };

// The page's four counts in one line; briefing.js says it too.
const countsWords = by => `Active ${Number(by.active) || 0}, Grace ${Number(by.grace) || 0}, Lapsed ${Number(by.lapsed) || 0}, Cancelled ${Number(by.cancelled) || 0}`;
function allLine(by) {
  const g = Number(by.grace) || 0;
  return { line: `${SAID.active(Number(by.active) || 0)}${g ? ` and ${g} more ${g === 1 ? "is" : "are"} in the grace period` : ""}. Same as the Memberships page: ${countsWords(by)}. Counted: one row per membership, a deleted person's left out; Lapsed is people who hold none now.`, link: { tab: "fundraising", section: "members" },
    answer: { type: "figure", topic: "members", parts: ["active", "grace", "lapsed", "cancelled"].map(s => ({ label: PAGE[s], count: Number(by[s]) || 0, source: { key: "members", params: { status: s } } })) } };
}

async function run(st, { get }) {
  const r = await get("/memberships");
  const by = r && r.status < 300 && r.body && r.body.byStatus;
  if (by && st.status === "all") return allLine(by);
  if (!by || by[st.status] == null) return { line: "I couldn't read the Memberships page just now, so I won't guess. Open Memberships for the counts." };
  const k = Number(by[st.status]) || 0;
  const sentence = { grace: "Memberships in their grace period", active: "Active memberships", lapsed: "People whose latest membership lapsed and who hold none now", cancelled: "Cancelled memberships" }[st.status];
  return {
    line: `${SAID[st.status](k)}. Same as the Memberships page: ${PAGE[st.status]} ${k}. Counted: ${sentence}, one row each, read the way the Memberships page reads them: a deleted person's membership is not counted.`,
    link: { tab: "fundraising", section: "members" },
  };
}

module.exports = { read, run, countsWords };
