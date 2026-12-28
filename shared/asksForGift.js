// shared/asksForGift.js · FIX-125. DOES THIS EMAIL ASK FOR MONEY?
//
// A campaign went to people marked "do not ask for money", because nothing read what the email
// says. The rule (Jonathan, 27 Dec 2026): an email asks when it gives the reader a way to give (a
// Give button, a giving page, a link to one, wherever it sits) or has a sentence asking for a gift.
// A person can say otherwise. When it is hard to tell, it reads as an ask and they are left out.
//
//   asksOf(email)     what in it asks, a way to give first: [{ kind, sign, words }]
//   answerFor(email)  her answer, with what the email held when she gave it (kept on the segment, `asks`)
//   readAsk(email)    { asks, answered, found, why }: the whole answer, and the box's one line
//
// email: { blocks, body, subject, preheader, segment }. Blocks are the words when there are any;
// else the old plain `body`. A NO COVERS THE EMAIL AS IT WAS: each ask in it has a sign, and one that
// wasn't there when she said No (a Give button added later) asks the question again. A Yes stands.
// Pure: no clock, no database, no AI. The editor, the count and every send read this one list.

import { isLockedBlock } from "./emailLayers.js";

// ── A WAY TO GIVE ───────────────────────────────────────────────────────────
// Steward's own pages (/give/<org>, a page, a fundraiser's page, a form on her site), a give page on
// any site, and the giving sites a small nonprofit uses.
const GIVE_PATH = /\/(?:give|donate|giving|donations?|ways-to-give|embed)(?=[/?#]|$)/i;
const GIVE_HOST = /^(?:give|giving|donate|donations?)\.|(?:^|\.)(?:paypal\.me|donorbox\.org|givebutter\.com|gofundme\.com|every\.org|zeffy\.com|classy\.org|actblue\.com|justgiving\.com|givelively\.org|networkforgood\.(?:com|org)|mightycause\.com|venmo\.com|cash\.app|donate\.stripe\.com|buy\.stripe\.com)$/i;
const GIVE_FIELD = /\{\{\s*give_link\s*\}\}/i;
export function isGivingLink(url) {
  const u = String(url || "").trim();
  if (GIVE_FIELD.test(u)) return true;
  const m = /^(?:https?:)?(?:\/\/)?([^/?#\s]+)([^\s]*)$/i.exec(u);
  if (!m) return false;
  return GIVE_HOST.test(m[1].replace(/^www\./i, "").replace(/:\d+$/, "")) || GIVE_PATH.test(m[2]) || /[?&]hosted_button_id=/.test(m[2]);
}
const LINK_IN_WORDS = /(?:https?:\/\/|www\.)[^\s"'<>)\]]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s"'<>)\]]*|\b(?:paypal\.me|cash\.app)\b[^\s"'<>)\]]*/gi;

// ── A SENTENCE ASKING FOR A GIFT ────────────────────────────────────────────
const GIVE = "(?:give|(?<!your )giving|donate|donating|contribute|contributing|chip(?:ping)? in|pitch(?:ing)? in|pledge)";
const GIFT = "(?:gift|gifts|donation|donations|contribution|contributions|pledge)";
const YOU = "(?:would|will|can|could|won't|may|might|do|if) (?:you|we|i)";
const START = "(?:^|[:;] )(?:(?:so|and|or|please|just|simply|today|now|then|you can(?: also)?|you may|you could|click(?: here)? to|tap(?: here)? to|don't forget to|remember to) )*";
const HANDS = "(?:set up|clean up|paint|spread the word)";   // help with something that isn't money
const ASKING = [
  new RegExp(`\\b${YOU}\\b.*\\b${GIVE}\\b`),                                   // would you chip in, if you are able to give
  new RegExp(`${START}(?:give|donate|contribute|chip in|pitch in)\\b`),
  new RegExp(`${START}(?:support|fund|sponsor) (?:us|our|the|a|an|this|these|x|every|local)\\b`),
  new RegExp(`${START}make a difference\\b`),
  new RegExp(`${START}help (?!yourself|wanted|desk|is |with |(?:.* )?${HANDS}\\b)(?:us |me |them )?\\w`),
  /\bplease (?:\w+ ){0,2}(?:support|supporting|help)\b/,
  new RegExp(`\\bplease (?:\\w+ ){0,3}${GIVE}\\b`),
  new RegExp(`\\b${GIVE} (?:online|now|today|here|by (?:mail|phone|check|text)|what you can|once more|again|monthly|before|securely)\\b`),
  new RegExp(`\\b(?:ways?|click|tap|scan|text|call|visit|go|reply) (?:.{0,30} )?to ${GIVE}\\b|\\bto ${GIVE},? (?:visit|go|call|click|tap|mail|text|use|reply|scan)\\b`),
  new RegExp(`\\bmak(?:e|ing) (?:a|an|your|another|one more|one last) (?:[\\w-]+ ){0,4}${GIFT}\\b`),
  new RegExp(`\\b(?:consider(?:ing)?|think about|thinking about|ask(?:ing)? (?:you )?for|invite you to|hope you(?:'ll| will)|hoping you(?:'ll| will)|encourage you to|urge you to|asking you to|ask you to) (?:.{0,40} )?(?:${GIVE}|${GIFT}|money|funds|supporting|legacy)\\b`),
  new RegExp(`\\b(?:time|late|chance|forget|easy|ready|able|want|wish|like) to (?:${GIVE}|double your|make your)\\b`),
  new RegExp(`(?:\\bwould|'d) (?:[\\w-]+ ){0,4}(?:grateful for|thankful for|love|appreciate|welcome) (?:your|a|any) (?:[\\w-]+ ){0,3}(?:${GIFT}|support)\\b`),
  /\bjoin (?:us|me) in (?:reaching|raising|supporting|giving|funding|meeting)\b|\bjoin (?:our|the) (?:[\w-]+ ){0,2}giving\b/,
  /\b(?:donations|contributions) (?:are|can|may|of|will|help|support|make)\b|\bgifts (?:are|can be|may be|of) (?:[\w-]+ )?(?:welcome|needed|appreciated|tax|sent|made|matched|any|all|every)\b/,
  /\b(?:every|each) (?:dollar|cent|penny|bit helps)\b|\b(?:spare|send|mail|bring|give) \$\d|\$\d[\d,.]* (?:short|away|to go|left)\b/,
  /\byour (?:generosity|support|help) (?:(?:today|now) \w+|(?:will|can|could|would) )/,
  new RegExp(`\\bwith your (?:[\\w-]+ )?(?:help|support|${GIFT}),? (?:we|x) (?:can|could|will|would|'ll)\\b`),
  /\bgiving (?:tuesday|day) (?:is|starts|begins|ends|has begun)\b/,
  /\bask(?:ing)? (?:you )?for (?:your )?(?:(?:financial|continued) )?(?:support|help)\b/,
  /\basking the people who have given\b/,
  /\b(?:would|will|can|could|won't) you (?:please )?(?:support|stand with|sponsor|fund|join us in (?:supporting|funding))\b/,
  new RegExp(`\\b(?:would|will|can|could|won't) you (?:please |consider )?help\\b(?!.*\\b${HANDS}\\b)`),
  /\byou (?:to |can |could |will )?help (?:us|me|them|x) (?:to )?(?:reach|meet|hit|raise|match|close the gap|fund|finish|cover|beat)\b/,
  /\bcloser to (?:my|our|the) goal\b/,
  /\bcount on (?:you|your (?:support|help|gift))\b/,
  /\bwe (?:still |really |also )?need your (?:(?:continued|financial) )?(?:support|gift|help|donation)\b|\bwe need (?:to raise|donations|donors|funds)\b/,
  /\b(?:mail|send|write|drop off|bring) (?:us |in )?(?:a|your) (?:check|cheque|gift|donation)\b|\b(?:checks?|cheques?) (?:can be|may be|payable|made (?:out|payable))\b/,
  /\b(?:are|am|is|to|still|be|been) (?:raise|raising|fundraising)\b|\braising (?:money|funds)\b|\bfundraising for\b/,
  new RegExp(`\\b(?:a|an|any|each|every|one|your) (?:[\\w'-]+ ){0,3}?${GIFT}(?:,? of any size,?|,[^,]{1,30},| of \\$[\\d,.]+| (?:before|by) [\\w ]{0,20}?)?,? (?:today|now|will|would|could|can|helps|goes|counts|makes|doubles|lets|gets|feeds|provides|keeps|supports|funds|changes|saves|builds|matters|is (?:tax|matched|welcome|put to work))\\b`),
  /\bany amount\b|\bwhatever you can (?:give|do|spare|afford)\b/,
  /\b(?:doubl|tripl|match)(?:e|ing|ed) (?:your|every|each|all|the) (?:gift|gifts|donation|donations|dollar|impact|contribution)\b|\bmatching (?:gift|grant|fund)s?\b.*\b(?:until|by|before|today|your)\b|\bwill (?:be )?(?:match|doubl|tripl)ed?\b/,
  /\$\d[\d,.]*(?: (?:a|per|each) (?:month|week|day|year))? (?:will |can |could |would )?(?:feed|provide|buy|cover|pay|help|fund|give|keep|send|put)s?\b/,
  /\b(?:become|be|join (?:us )?as|sign up as) (?:a|an|our newest) (?:[\w-]+ ){0,2}(?:donor|giver|supporter|sustainer|sponsor)\b|\bsponsor (?:a|an|one) \w+/,
  new RegExp(`\\b(?:renew|increase|upgrade|start|set up|double) (?:a|your) (?:[\\w-]+ ){0,2}(?:${GIFT}|giving|support|pledge|membership)\\b`),
  /\b(?:remember|include|name) (?:us|x) in your (?:will|estate|trust)\b|\bgift in your will\b|\bdonor[- ]advised fund\b.*\b(?:can|to|recommend)\b/,
  /\b(?:one|an|my|our|short|small|quick|simple|big|special|last) ask\b/,
  new RegExp(`\\bwhen you (?:give|donate|make a ${GIFT})\\b`),
];
// What never makes a sentence an ask: thanks for what was given, a plain "no ask", and "we aren't asking".
const THANKS = /\bthank(?:s|ing)?(?: you)?(?: so much| very much| again| all| both)? for (?!consider|think)[^,;:]*?(?=[,;:]| and (?:would|will|can|could|please)\b|$)/g;
const NO_ASK = /\b(?:no|not an|isn't an|without an|never an|not one) ask\b|\b(?:not|never|aren't|isn't|don't|won't|nobody is|no one is) (?:\w+ )?(?:ask|asking|need|expect|have)(?: you)?(?: (?:to (?:give|donate|contribute)|for (?:money|a gift|gifts|donations?|anything|support)))\b/g;
// Time, a hand and a call are given too, and a toy drive takes gifts. Money said in the same sentence still counts.
const NOT_MONEY = new RegExp(`\\b(?:give|giving|donate|donating|spare|lend|pledge|contribute)(?: up)?(?: (?:us|me|them|him|her|it|x|of))?(?: of)? (?:(?:your|some|a little|a few|more|a bit)(?: of your| more)? (?:\\w+ )?(?:time|thoughts?|feedback|advice|blood|hours?|evenings?|skills?|ideas?)|(?:an?|one|two|three|a few|a couple of|\\d+) (?:\\w+ )?(?:hours?|call|ring|hand|shout|talk|speech|tour|minutes?|afternoon|morning|evening|day|weekend|try|wave)|thanks|blood|feedback|time|way|up|(?:(?:us|me) )?your (?!(?:[\\w-]+ ){0,3}(?:gift|donation|contribution|support|pledge|share|money))\\w+)\\b`, "g");
const GOODS = /\b(?:toy|coat|food|clothing|book|blood|supply|diaper|sock|school supplies) drive\b|\b(?:canned goods|toys|coats|clothes|clothing|blankets|groceries|blood)\b|\bgift (?:shop|basket|baskets|bag|bags|wrap|card|cards|guide|table)\b/;
const VOLUNTEER = /\bvolunteer(?:s|ing)?\b/;
const MONEY = /\$|\b(?:money|dollars?|funds?|cash|checks?|cheques?|financial|online|donors?)\b/;

const plain = s => String(s == null ? "" : s).replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, "\"").replace(/[\u00a0\u200b\u200c\ufeff]/g, " ");
const sentencesOf = t => plain(t).split(/(?<=[.!?…])["')]*\s+|[\n\r]+/).map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean);
// One sentence as the list reads it: small letters, a merge field as "x", no leading marks.
const readable = s => s.toLowerCase().replace(/\{\{[^}]*\}\}/g, "x").replace(/^[^a-z$\d]+/, "").replace(/^(?:x|dear x|friends?), /, "");

export function sentenceAsks(sentence) {
  let s = readable(plain(sentence).replace(/\s+/g, " ")).replace(THANKS, " ").replace(NO_ASK, " ").replace(NOT_MONEY, " ").replace(/\s+/g, " ").trim();
  if (!s || ((GOODS.test(s) || VOLUNTEER.test(s)) && !MONEY.test(s))) return false;
  s = s.replace(/^[^a-z$\d]+/, "");
  return ASKING.some(re => re.test(s));
}

// ── READING THE EMAIL ───────────────────────────────────────────────────────
const ENT = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", "#39": "'", rsquo: "'", lsquo: "'", ldquo: "\"", rdquo: "\"", hellip: "…" };
const decode = s => String(s).replace(/&#x([0-9a-f]+);/gi, (m, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return m; } })
  .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(Number(n)); } catch { return m; } }).replace(/&(\w+);/g, (m, k) => ENT[k.toLowerCase()] || m);
function readHtml(html, out) {
  const h = String(html || "").replace(/<!--[\s\S]*?-->/g, " ").replace(/<(style|script|title)\b[\s\S]*?<\/\1\s*>/gi, " ");
  for (const m of h.matchAll(/\b(?:href|action)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) out.link(decode(m[1] ?? m[2] ?? m[3] ?? ""));
  out.words(decode(h.replace(/<(?:br|\/p|\/div|\/tr|\/td|\/th|\/li|\/h[1-6]|\/a|p|div|li|h[1-6]|td|a)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "")));
}

// What the settings and the machine keep on a block, never words a person reads.
const NOT_WORDS = new Set(["id", "type", "action", "style", "alt", "src", "image", "photo", "thumbUrl", "provider", "videoId", "eventId", "givingPageId", "pageId",
  "url", "link", "href", "networks", "color", "size", "section", "valign", "align", "look", "font", "html", "hidden", "locked"]);
function readBlock(b, out, lockedIn = false) {
  if (!b || typeof b !== "object") return;
  if (Array.isArray(b)) { for (const x of b) { if (typeof x === "string") out.words(x); else readBlock(x, out, lockedIn); } return; }
  const locked = lockedIn || isLockedBlock(b);
  if (b.hidden === true && !locked) return;   // drawn nowhere (DONOR-3)
  if (b.type === "button") {
    const url = String(b.url || "").trim(), label = String(b.label || "").trim();
    const action = b.action || "readmore";
    if (action === "give" || b.pageId || isGivingLink(url) || (action === "readmore" && (sentenceAsks(label) || /\b(?:donate|donation)\b/i.test(label))))
      out.way("button", action === "give" && !url && !b.pageId ? "give" : b.pageId || url || label, label || "Give");
    else if (label) out.words(label);
    return;
  }
  if (b.type === "givingpage") { out.way("page", b.givingPageId || "", ""); return; }
  if (b.type === "code") { readHtml(b.html, out); return; }
  for (const [k, v] of Object.entries(b)) {
    if (k === "link" || k === "href" || k === "url") { if (typeof v === "string") out.link(v); continue; }
    if (NOT_WORDS.has(k) || v == null) continue;
    if (typeof v === "string") out.words(v); else if (typeof v === "object") readBlock(v, out, locked);
  }
}

const toBlocks = b => { if (typeof b === "string") { try { b = JSON.parse(b); } catch { return []; } } return Array.isArray(b) ? b : []; };
const cut = (s, n = 90) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

// Everything in the email that asks, a way to give before a sentence. `sign` says which one it is.
export function asksOf({ blocks, body, subject, preheader } = {}) {
  const ways = [], said = [];
  const out = {
    way: (kind, target, words) => ways.push({ kind, sign: `way:${kind}:${String(target).toLowerCase()}`, words }),
    link: url => { if (isGivingLink(url)) out.way("link", String(url).trim(), ""); },
    words: (text, where = "words") => {
      const t = plain(text);
      if (GIVE_FIELD.test(t)) out.way("link", "give_link", "");
      for (const m of t.matchAll(LINK_IN_WORDS)) out.link(m[0].replace(/[.,;!?]+$/, ""));
      for (const s of sentencesOf(t)) if (sentenceAsks(s)) said.push({ kind: where, sign: `says:${readable(s).replace(/[^a-z\d$]+/g, " ").trim()}`, words: s });
    },
  };
  out.words(subject, "subject");
  const list = toBlocks(blocks);
  if (list.length) for (const b of list) readBlock(b, out);
  else readHtml(body, out);
  out.words(preheader, "preheader");
  const rank = { button: 0, page: 1, link: 2 };
  return [...ways.sort((a, b) => rank[a.kind] - rank[b.kind]), ...said];
}

// ── HER ANSWER ──────────────────────────────────────────────────────────────
export const ASK_REASON = "do_not_ask";
export function answerFor(email, says) {
  return says === "yes" ? { says: "yes" } : { says: "no", covers: asksOf(email).map(a => a.sign) };
}
const segmentOf = s => { if (typeof s === "string") { try { s = JSON.parse(s || "{}"); } catch { s = {}; } } return s && typeof s === "object" ? s : {}; };
// A No holds while every ask in the email was there when she said it (two buttons need two).
function newSince(found, covers) {
  const left = Array.isArray(covers) ? covers.map(String) : [];
  return found.filter(a => { const i = left.indexOf(a.sign); if (i < 0) return true; left.splice(i, 1); return false; });
}

const reasonOf = a => (a.kind === "button" ? `it has a “${cut(a.words)}” button` : a.kind === "page" ? "it has a giving page in it" : a.kind === "link" ? "it links to a giving page"
  : a.kind === "subject" ? `its subject says “${cut(a.words)}”` : `it says “${cut(a.words)}”`);
const stop = s => (/[.!?…]”?$/.test(s) ? s : s + ".");

export function readAsk(email = {}) {
  const found = asksOf(email);
  const ans = segmentOf(email.segment).asks;
  const added = ans && ans.says === "no" ? newSince(found, ans.covers) : found;
  const says = ans && ans.says === "yes" ? "yes" : ans && ans.says === "no" && !added.length ? "no" : null;
  const asks = says ? says === "yes" : found.length > 0;
  const why = says === "yes" ? "You said it does."
    : !found.length ? "Steward found nothing in it that asks for a gift."
    : says === "no" ? stop(`You said it doesn't, though ${reasonOf(found[0])}`)
    : stop(`It looks like it does: ${reasonOf(added[0])}`);   // after a No, what is new
  return { asks, answered: says, found, why };
}

// ── THE BOX'S WORDS ─────────────────────────────────────────────────────────
const fmt = n => Number(n || 0).toLocaleString("en-US");
export const ASK_HEADING = "Does this email ask for money?";
export const yesLabel = n => `Yes. Leave out the ${fmt(n)} ${Number(n) === 1 ? "person " : ""}marked do not ask for money`;
export const NO_LABEL = "No. Send it to them too";
// The segment without her answer about this email, for another email that starts from the same audience.
export function withoutAnswer(segment) { const { asks: _a, ...rest } = segmentOf(segment); return rest; }
