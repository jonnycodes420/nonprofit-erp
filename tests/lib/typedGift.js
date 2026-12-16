// tests/lib/typedGift.js · HONEST-16. A FIXTURE'S BIG GIFT, TYPED THE WAY A PERSON TYPES IT.
//
// A typed gift of $50,000 in an org with fewer than ten gifts, or ten times an older org's largest, is asked about
// before it saves and feeds no ask until someone confirms it (shared/numbers/giftOutlier.js). A fixture that only needs
// the gift on file answers as a person would: "Save anyway?", then "The amount is right". Any other refusal is returned.
// `asked` says whether the question came up.
"use strict";

async function typedGift(api, tok, donorId, body) {
  let r = await api("POST", `/donors/${donorId}/gifts`, tok, body);
  const asked = r.status === 409 && !!r.body && r.body.code === "far_outside";
  if (asked) {
    r = await api("POST", `/donors/${donorId}/gifts`, tok, { ...body, confirmFarOutside: true });
    const id = r.body && (r.body.gift ? r.body.gift.id : r.body.id);
    if (id) await api("POST", `/gifts/${id}/confirm-amount`, tok);
  }
  return { ...r, asked };
}
module.exports = { typedGift };
