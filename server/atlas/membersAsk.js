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
const WORD = { active: "active", current: "active", lapsed: "lapsed", expired: "lapsed", cancelled: "cancelled", canceled: "cancelled" };

function read(text) {
  const t = norm(text);
  if (!t || t.length > 90) return null;
  const m = ASK.exec(t);
  if (!m) return null;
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

async function run(st, { get }) {
  const r = await get("/memberships");
  const by = r && r.status < 300 && r.body && r.body.byStatus;
  if (!by || by[st.status] == null) return { line: "I couldn't read the Memberships page just now, so I won't guess. Open Memberships for the counts." };
  const k = Number(by[st.status]) || 0;
  const sentence = { grace: "Memberships in their grace period", active: "Active memberships", lapsed: "People whose latest membership lapsed and who hold none now", cancelled: "Cancelled memberships" }[st.status];
  return {
    line: `${SAID[st.status](k)}. Same as the Memberships page: ${PAGE[st.status]} ${k}. Counted: ${sentence}, one row each, read the way the Memberships page reads them: a deleted person's membership is not counted.`,
    link: { tab: "memberships" },
  };
}

module.exports = { read, run };
