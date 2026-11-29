// shared/listQuery.js · DATA-1 item 5. THE DONORS LIST'S QUESTION, WRITTEN ONCE.
//
// A set of list filters (`f`, the keys of client/src/lib/listFilters.js; `where` already the
// chips' JSON) as the query GET /donors runs. The Directory's own read, each pinned tab's filters
// and the server's tab counts (server/donors/listPins.js) all build it here, so a tab's count is
// the number of rows the tab opens. ES module: the client imports it, the server import()s it.
export const FILTER_KEYS = ["search", "stage", "owner", "designation", "household", "status", "people", "fromImport", "fromAtlas", "where", "savedView"];
export const EMPTY_FILTERS = Object.freeze(Object.fromEntries(FILTER_KEYS.map(k => [k, ""])));
export const BUILT_IN_TABS = ["all", "mine", "no_owner"];

export function listQuery(f, { units = false } = {}) {
  const qs = new URLSearchParams();
  const people = f.people || "";
  const roleQ = people === "donors" ? "donor" : people === "contacts" ? "contact" : people === "everyone" ? "" : "auto";
  if (roleQ) qs.set("role", roleQ);
  if (f.fromImport) qs.set("fromImport", f.fromImport);
  if (f.fromAtlas) qs.set("fromAtlas", f.fromAtlas);
  if (String(f.search || "").trim()) qs.set("search", String(f.search).trim());
  if (f.stage) qs.set("stage", f.stage);
  if (f.owner) qs.set("assignedTo", f.owner);
  if (f.designation) qs.set("designation", f.designation);
  if (f.household) qs.set("household", f.household);
  if (f.status) { const [k, v] = String(f.status).split(":"); qs.set(k, v); }
  if (f.where) qs.set("where", f.where);
  if (units) qs.set("households", "1");
  return qs;
}

// The chips' JSON for a request, or "" with nothing to filter by (DonorFilters.jsx whereParam's rule).
const whereOf = w => (!w || !Array.isArray(w.conditions) || !w.conditions.length ? "" : JSON.stringify({ join: w.join === "or" ? "or" : "and", conditions: w.conditions }));

// A saved view's filters, as the list applies them when it is picked. `v` is a view as
// GET /donors/list-setup gives it ({ id, filters, chips }).
export function viewFilters(v) {
  const c = v.chips || {};
  const w = v.filters && Array.isArray(v.filters.conditions) ? { join: v.filters.join, conditions: v.filters.conditions } : null;
  return { ...EMPTY_FILTERS, savedView: v.id, where: whereOf(w), search: c.search || "", stage: c.stage || "", owner: c.owner || "", designation: c.designation || "",
    status: c.status || "", household: c.household || "", people: c.people || "" };
}
// All, Mine and No owner.
export const builtInFilters = (key, userId) => ({ ...EMPTY_FILTERS, owner: key === "mine" ? userId : key === "no_owner" ? "none" : "" });
