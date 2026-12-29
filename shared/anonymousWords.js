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

// FIX-257: the words that say yes in a file's anonymous column, read by the importer (shared/giftExtras.js) and by whoever reads
// a note an older import left (shared/numbers/anonymousGifts.js).
export const ANON_YES = ["y", "yes", "true", "t", "1", "x", "anonymous", "anonymous to public", "fully anonymous"];
