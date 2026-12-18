// page-layers/pageCheck.js · DONOR-2 item 2. WHAT THE EDITOR HANDS "BEFORE YOU PUBLISH".
//
// The page's own facts, read from what the editor already holds (the draft's
// payload from the same builder as the live page, the programme's shifts, the
// levels its form sells), shaped for shared/pagePrePublish.js. A giving page's
// check is givingPageCheck, the function the server's Publish asks too.
import { prePublish, givingPageCheck } from "../../../../shared/pagePrePublish.js";
import { normalizeDesign } from "../../../../shared/givingPageDesign.js";

const cents = d => Math.round((Number(d) || 0) * 100);

export function pageCheck(surface, { payload, ds, layers, volData, memData }) {
  if (surface === "volunteer") {
    const shifts = (volData && Array.isArray(volData.shifts) ? volData.shifts : []);
    return prePublish("volunteer", { layers, shifts, remindersOn: !!(volData && volData.remindersOn) });
  }
  const gp = payload && payload.givingPage;
  if (surface === "membership") {
    const levels = (memData && Array.isArray(memData.levels) ? memData.levels : []).map(l => ({
      id: l.id, name: l.name, priceCents: cents(l.price), fmvCents: cents(l.fmv),
      statedDeductibleCents: l.deductible == null ? null : cents(l.deductible) }));
    return prePublish("membership", { layers, levels, truth: gp && gp.look ? gp.look.truth : null });
  }
  if (!gp) return null;
  return givingPageCheck(gp, { ...normalizeDesign(ds && ds.design), layers });
}
