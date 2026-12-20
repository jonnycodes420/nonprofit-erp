// lib/pageEditor.js · COMMS-4. WHO CAN CHANGE A PUBLIC PAGE, said once for every button that would open its editor.
// The server lets an admin make a page (POST /giving-pages) and open it in the editor (GET /giving-pages/:id/page).
// Everyone else was given an Edit that answered "Admin access required". An event and its page are anyone's.
export const inPageEditor = href => /^\/portal-editor\b/.test(String(href || ""));
export const mayEditPage = (href, isAdmin) => !!href && (!!isAdmin || !inPageEditor(href));
export const mayMakePage = (entry, isAdmin) => !!isAdmin || entry.kind === "email" || !!(entry.make && entry.make.event);
// The signed-in person's role as sign-in stored it (MajorGifts reads it so): a card is drawn on five screens, and
// reading it from main.jsx would tie each of them to the whole app. The server still decides.
export function signedInAdmin() {
  try { return (JSON.parse(localStorage.getItem("npe_user") || "{}") || {}).role === "admin"; } catch { return false; }
}
export const ADMIN_MAKES = "An admin makes pages";
