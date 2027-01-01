// lib/tabSelf.js · FIX-286. WHO SHE IS, AND IN WHICH ORGANIZATION, IN THIS TAB.
//
// Every tab of a browser shares one copy of that (npe_user, npe_org), and it says what the LAST sign-in or switch said. A
// tab that stays in its organization while another switches (lib/orgBinding.js) is not described by it. So a screen asks
// here, never the shared copy. This starts as that copy when the tab opens (setPageOrg binds it) and changes only when
// THIS tab signs in, switches or learns something from the server. It is in Home's first download, so it stays tiny.
const read = k => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: this tab still knows */ } };
let user = null, org = null;

export const tabUser = () => user || read("npe_user") || {};
export const tabOrg = () => org || read("npe_org") || {};
export function bindTab(o, u) { org = o || null; if (u !== undefined) user = u || null; }

// Is the shared copy about this tab's person, in this tab's organization? Only then does this tab write to it.
const sharedIsOurs = () => { const u = read("npe_user"), o = read("npe_org"); return !!(user && org && u && o && u.id === user.id && o.id === org.id); };
// FIX-288: is somebody else signed in to this browser now? Then this tab keeps nothing in it for them to find.
export const anotherHere = () => { const u = read("npe_user"); return !!(user && u && u.id && String(u.id) !== String(user.id)); };
export function learnUser(patch) {
  if (!user) return;
  if (sharedIsOurs()) put("npe_user", { ...read("npe_user"), ...patch });
  user = { ...user, ...patch };
}
export function learnOrg(patch) {
  if (!org) return;
  if (sharedIsOurs()) put("npe_org", { ...read("npe_org"), ...patch });
  org = { ...org, ...patch };
}
// She signed in again to this tab's organization in another tab: what that sign-in said is this tab's too.
export function takeShared() { if (sharedIsOurs()) { user = read("npe_user"); org = read("npe_org"); } }
