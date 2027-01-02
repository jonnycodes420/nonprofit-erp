// lib/onlyChanged.js · FIX-165. A SAVE SENDS WHAT SHE CHANGED, NOT EVERYTHING ON HER SCREEN.
//
// A giving page is changed in two places: Settings, and the page editor. Each used to send every box it had, from the
// copy it opened with, so a screen opened a while ago put its old fund, goal or headline back over a newer one and
// gifts went to no fund. Now each sends the difference from what it last read, and the server keeps the rest as it is.

// The same value whatever order its keys are in (the database keeps its own order).
function plain(v) {
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") {
    return Object.keys(v).sort().reduce((o, k) => (v[k] === undefined ? o : { ...o, [k]: plain(v[k]) }), {});
  }
  return v === undefined ? null : v;
}
export const same = (a, b) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

export const onlyChanged = (was, now, eq = same) => Object.fromEntries(Object.entries(now || {}).filter(([k, v]) => !eq((was || {})[k], v)));

// The Settings form keeps its boxes as text, so "5000" typed over "5000.00" is the same goal.
const sameText = (a, b) => same(a, b) || (String(a || "").trim() !== "" && String(b || "").trim() !== "" && Number(a) === Number(b));
export const goalChanged = (was, now) => { const c = onlyChanged(was, now); if ("goalAmount" in c && sameText(was.goalAmount, now.goalAmount)) delete c.goalAmount; return c; };

const part = v => !!v && typeof v === "object" && !Array.isArray(v);
// The page editor's settings, `was` being the server's last answer. The form and the design are sent choice by choice (the
// server merges both); a photo goes with its own words; a form she set is marked as set, and no longer once that is undone.
export function settingsToSend(was, now) {
  const out = onlyChanged(was, now);
  for (const k of ["form", "design"]) if (k in out && part((was || {})[k]) && part(now[k])) out[k] = onlyChanged(was[k], now[k]);
  // What the server has and her screen no longer does, Undo took away: null is Steward's own choice, and a form nobody set.
  if (out.design && part((was || {}).design)) for (const k of Object.keys(was.design)) if (was.design[k] != null && now.design[k] === undefined) out.design[k] = null;
  if ("imageUrl" in out && now.imageMeta) out.imageMeta = now.imageMeta;
  if (now.formSet === true ? out.form : (was || {}).formSet === true) out.formSet = now.formSet === true;
  return out;
}

// The server's answer to a save, laid into the settings on her screen. What she left as that save had it (`sent`)
// becomes what the server has now, and whatever she has changed since stays hers: also a change back to how it was.
export function catchUp(mine, sent, answer) {
  if (!mine || !answer) return mine;
  const out = { ...mine };
  for (const k of Object.keys(answer)) {
    const w = (sent || {})[k];
    if ((k === "form" || k === "design") && part(answer[k]) && part(w) && part(mine[k])) out[k] = catchUp(mine[k], w, answer[k]);
    else if (same(mine[k], w)) out[k] = answer[k];
  }
  return out;
}
