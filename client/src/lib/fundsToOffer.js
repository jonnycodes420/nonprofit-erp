// client/src/lib/fundsToOffer.js: apart from fundChoice.js so the giving page editor doesn't fetch the gift form's file
// for it; chunks.mjs puts it in a file every staff page and the editor already load.
// FIX-170: the funds a list offers for new gifts. One that was put away (merged or retired) is left out, unless it is the
// one already chosen on this record, so an open form never loses it. Filters and reports keep every fund: old gifts are there.
export const fundsToOffer = (funds, ...chosen) => {
  const keep = new Set(chosen.flat().filter(Boolean).map(String));
  return (funds || []).filter(f => !f.retired_at || keep.has(String(f.id)));
};
