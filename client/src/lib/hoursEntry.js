// INPUT-1 item 5 · ONE ENTRY OF MORE THAN 16 HOURS ASKS FIRST.
// The server answers 409 { code: "long_hours", sentence } (server/volunteers/longHours.js);
// she confirms and the same entry goes again with confirmLong: true. null = she chose to change it.
// FIX-87 item 6: so does an entry matching a shift on file (code "same_shift", server/volunteers/sameShift.js), with confirmSame.
import { apiFetch } from "../api";
import { askConfirm } from "../components/ConfirmDialog";

const ASKS = { long_hours: "confirmLong", same_shift: "confirmSame" };

export async function saveHours(url, method, body) {
  let b = body;
  for (;;) {
    try { return await apiFetch(url, { method, body: JSON.stringify(b) }); }
    catch (e) {
      const q = (e && e.body) || e || {}, flag = ASKS[q.code || (e && e.code)];
      if (!(e && e.status === 409 && flag) || b[flag]) throw e;
      const yes = await askConfirm({ title: q.sentence || e.message, body: "Hours count toward the person's total and every hours report.", yes: q.yes || "Yes, keep it", no: q.no || "Change it" });
      if (!yes) return null;
      b = { ...b, [flag]: true };
    }
  }
}
