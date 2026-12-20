// lib/fromPublicPages.js · COMMS-4. One function in the app's entry (appUrls.js, App.jsx), so it carries nothing else.
// The old Public pages address, as Communications' own. `?view=templates&page=<id>` (the page
// editor's "Change look") keeps its page.
export const fromPublicPages = ({ view, page, kind } = {}) =>
  ({ subtab: view === "templates" || view === "brand" ? view : "made", ...(page && { page }), ...(kind && { kind }) });
