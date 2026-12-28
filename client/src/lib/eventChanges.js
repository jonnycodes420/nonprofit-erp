// client/src/lib/eventChanges.js · FIX-168. AN EVENT'S SAVE SENDS ONLY WHAT SHE CHANGED.
//
// `opened` is what the screen showed when she opened it, `form` what it holds now. Sending the rest too would put back
// whatever somebody else saved in between: a canceled event on again, an old date, a page that was taken down.
const said = v => (v === null || v === undefined ? "" : String(v));

// The fields that differ, or null when nothing does.
export function changes(form, opened) {
  const keys = Object.keys(form).filter(k => said(form[k]) !== said(opened[k]));
  return keys.length ? Object.fromEntries(keys.map(k => [k, form[k]])) : null;
}
