// shared/anonymousWords.js · SAFE-3 item 3. ANONYMOUS MEANS ANONYMOUS EVERYWHERE STEWARD PROMISED.
//
// Fleet (3 to 4 Dec): "The gift form promises 'Public recognition and acknowledgment lists say
// Anonymous', but the profile gift row carries no Anonymous marker, the thank-you draft uses the
// donor's name, and the Acknowledgment backlog lists 'Rufus Tallgrass' by name." What Steward does,
// said one way wherever it shows:
//   · a public page or recognition list (recent gifts, a fundraiser's donors) says "Anonymous";
//   · staff lists keep the name and mark the gift (the gift row, the timeline, the thank-you backlog),
//     because staff thank the donor;
//   · the thank-you is a private letter to the donor, by name, and says it is.
// Pure: the server loads it with import(), the client imports it.

export const ANON_MARK = "Anonymous gift";
export const ANON_ROW = "Anonymous gift: public lists say Anonymous";
// The gift form's promise, exactly what the product does.
export const ANON_PROMISE = "Public pages and donor lists say Anonymous. Staff still see who gave, and the thank-you is a private letter by name.";
// The thank-you draft's sentence to the donor.
export const ANON_DRAFT = "You asked that this gift be anonymous, so we won't name you anywhere public. This thank-you is just between us.";

// FIX-257: HOW A FILE SAYS A GIFT IS ANONYMOUS, in one place: the headings, and the words that say yes. Read by the importer
// (shared/giftExtras.js, shared/sheetRead/) and by whoever reads a note an older import left (shared/numbers/anonymousGifts.js).
// A heading is matched whole, once a closing "?", "(Y/N)" or Salesforce's "__c" is off it. "Not Anonymous" and "Show Name" say
// the opposite, and are never on this list.
export const ANON_HEADINGS = ["anonymous", "is anonymous", "isanonymous", "anonymous gift", "anonymous type", "anonymous donation", "anonymous donor", "anonymous contribution",
  "anonymous giving", "anonymous flag", "anonymous indicator", "anonymous gift flag", "anonymous gift indicator", "anonymous to public", "anonymously", "anonymity",
  "gift anonymous", "donation anonymous", "gift is anonymous", "donation is anonymous", "donor is anonymous", "is this gift anonymous", "is this donation anonymous",
  "make donation anonymous", "make gift anonymous", "make anonymous", "make this gift anonymous", "make this donation anonymous", "make my gift anonymous", "make my donation anonymous",
  "give anonymously", "gave anonymously", "given anonymously", "donate anonymously", "donated anonymously", "list anonymously", "listed anonymously", "list as anonymous",
  "listed as anonymous", "display as anonymous", "show as anonymous", "appear as anonymous", "keep anonymous", "keep gift anonymous", "stay anonymous", "remain anonymous",
  "wants to be anonymous", "donor wants to be anonymous", "wishes to remain anonymous", "donor wishes to remain anonymous", "would you like to remain anonymous",
  "i would like to remain anonymous", "hide name", "hide my name", "hide donor name"];
const ANON_SET = new Set(ANON_HEADINGS);
export const anonymousHeading = h => ANON_SET.has(String(h == null ? "" : h).toLowerCase().trim().replace(/__c$/, "").replace(/[\s_]+/g, " ")
  .replace(/(\s*(\?|[([]?\b(y|yes)\s*\/\s*(n|no)\b[)\]]?))+$/, "").trim());
export const ANON_YES = ["y", "yes", "true", "t", "1", "x", "✓", "✔", "checked", "anonymous", "anonymous to public", "fully anonymous"];
