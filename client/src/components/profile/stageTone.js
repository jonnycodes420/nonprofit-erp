// profile/stageTone.js · moved out of profileShared.jsx by SPLIT-6, unchanged,
// so the Donors list's modals (modals.jsx) don't pull the profile rail with it.
import { T } from "../shared";
// FIX-2 finding 11 — Lapsed is a stage, not a destructive confirm: on this
// profile it is drawn in brass (deep brass on a light ground), never terracotta.
export const stageTone=(s,onDark)=>s&&s.id==="lapsed"?(onDark?T.gold:T.brassText):s&&s.color;
