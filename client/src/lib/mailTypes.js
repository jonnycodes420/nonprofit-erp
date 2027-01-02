// SEND-GATE-2 · the one copy of "which emails Steward sends on its own" on this
// page. Settings, every editor's switch, the top bar and Home read it, and a
// change anywhere reloads it everywhere (the same switch, shown in many places).
import { useEffect, useState } from "react";
import { apiFetch, takeParked } from "../api";

let page = null, status = null, inflight = null;
const subs = new Set();
const tell = () => subs.forEach(f => f());

export function reloadMailTypes() {
  if (inflight) return inflight;
  inflight = Promise.all([apiFetch("/mail-types"), apiFetch("/mail-types/status")])
    .then(([p, s]) => { page = p; status = s; tell(); })
    .catch(() => {})
    .finally(() => { inflight = null; });
  return inflight;
}

// PERF-3: Home's rail draws once its mail types are in, and on the first
// screen the boot has parked both reads: taken now, the rail is ready in Home's
// first frame. True only then; otherwise the rail reloads them as it always has.
export function mailTypesNow() {
  if (page) return false;
  const p = takeParked("/mail-types"), s = takeParked("/mail-types/status");
  if (p === undefined || s === undefined) return false;
  page = p; status = s;
  queueMicrotask(tell);   // the top bar drew before the rail took them; it redraws in the same frame
  return true;
}

export function useMailTypes() {
  const [, bump] = useState(0);
  const drew = page;
  useEffect(() => {
    const f = () => bump(n => n + 1);
    subs.add(f);
    if (page !== drew) f();   // PERF-3: taken in since this drew (mailTypesNow), before it listened
    else if (!page && !inflight) reloadMailTypes();
    return () => subs.delete(f);
  }, []);
  return { page, status, types: page ? page.groups.flatMap(g => g.types) : [] };
}

// FIX-322: "An admin approves campaign emails first", the one switch for it.
export async function setCampaignApproval(on) {
  page = await apiFetch("/mail-types/campaign/approval", { method: "POST", body: JSON.stringify({ on }) });
  tell();
}

// FIX-322: may this person say yes to a campaign, does an admin approve them first, and are campaign emails on? The server's
// answer (campaignYes.js), read again each time `open` names something new (Sending, or an email in the editor). Until it is
// in, only an admin sees Send.
export function useCampaignYes(isAdmin, open) {
  const { page: rules, types } = useMailTypes();
  useEffect(() => { if (open) reloadMailTypes(); }, [open]);
  return { mayYes: rules ? rules.mayYesCampaigns === true : isAdmin, approvalFirst: !rules || rules.campaignApprovalFirst !== false,
    campaignsOn: types.some(t => t.key === "campaign" && t.on) };
}

// THE SWITCH. The server asks for the confirm and who gets it; the caller has
// already shown both. `from` says which screen it was flipped on (the audit row).
// FIX-322: `box` is what a Send's own box named, which the server holds it to.
export async function setMailType(key, on, audience, from, box) {
  const body = on ? { on: true, audience, confirm: true, from, box } : { on: false, from };
  const p = await apiFetch(`/mail-types/${encodeURIComponent(key)}`, { method: "POST", body: JSON.stringify(body) });
  page = p;
  status = await apiFetch("/mail-types/status").catch(() => status);
  tell();
  return p;
}
