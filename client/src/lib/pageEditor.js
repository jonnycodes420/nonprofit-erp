// lib/pageEditor.js · COMMS-4. WHO CAN CHANGE A PUBLIC PAGE, said once for every button that would open its editor.
// The server lets an admin make a page (POST /giving-pages) and open it in the editor (GET /giving-pages/:id/page).
// Everyone else was given an Edit that answered "Admin access required". An event and its page are anyone's.
export const inPageEditor = href => /^\/portal-editor\b/.test(String(href || ""));
export const mayEditPage = (href, isAdmin) => !!href && (!!isAdmin || !inPageEditor(href));
export const mayMakePage = (entry, isAdmin) => !!isAdmin || entry.kind === "email" || !!(entry.make && entry.make.event);
export const isAdminOf = auth => !!(auth && auth.user && auth.user.role === "admin");
export const ADMIN_MAKES = "An admin makes pages";
