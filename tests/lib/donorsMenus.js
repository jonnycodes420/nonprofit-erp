// tests/lib/donorsMenus.js · FIX-102. THE FOUR MENUS ON DONORS, FOR THE BROWSER LEGS.
//
// The controls that crowded the top of Donors are in four menus now (client/src/components/donors/MenuPanel.jsx). Every
// check that used one of them opens its menu first, here, then does what it always did.
"use strict";

const TOGGLE = { import: "donors-tools-toggle", lists: "more-lists-toggle", filters: "donors-filters-toggle", options: "donors-options-toggle" };
const T = id => `[data-testid="${id}"]`;

const isOpen = (page, id) => page.locator(T("donors-menu-" + id)).count().then(n => n > 0);

// Opens one menu (another that is open closes) and waits for what it holds, which loads on the first open.
async function openMenu(page, id, holds = null) {
  const b = page.locator(T(TOGGLE[id])).first();
  await b.waitFor({ timeout: 20000 });
  if (!(await isOpen(page, id))) await b.click();
  const panel = page.locator(T("donors-menu-" + id));
  await panel.locator("button, select").first().waitFor({ timeout: 15000 });
  if (holds) await panel.locator(holds).first().waitFor({ timeout: 15000 });
  return panel;
}
async function closeMenu(page) {
  for (const id of Object.keys(TOGGLE)) if (await isOpen(page, id)) {
    await page.keyboard.press("Escape");
    await page.locator(T("donors-menu-" + id)).waitFor({ state: "detached", timeout: 5000 });
  }
}
// One of More lists' choices: a view (team, reengage, map, health), a list (calls, nomeeting, warm) or who to show.
const LISTS = { team: "view-team", reengage: "view-reengage", map: "view-map", health: "view-health", calls: "call-list-open", nomeeting: "filter-no-meeting", warm: "filter-warm-not-asked",
  donors: "dir-people-donors", contacts: "dir-people-contacts", everyone: "dir-people-everyone" };
async function openList(page, key) {
  const sel = T(LISTS[key]);
  const panel = await openMenu(page, "lists", sel);
  await panel.locator(sel).first().click();
}
// What a menu's own field reads now (a filter's value, the sort), the menu closed again.
async function valueIn(page, id, testid) {
  const panel = await openMenu(page, id, T(testid));
  const v = await panel.locator(T(testid)).inputValue();
  await closeMenu(page);
  return v;
}
const filterValue = (page, testid) => valueIn(page, "filters", testid);
// A saved view, opened by its id or its name: from its own tab when it has one, or from More lists.
async function openView(page, view) {
  const by = typeof view === "string" ? `${T("dir-view-open")}[data-view="${view}"], ${T("donor-tab-view")}[data-tab="${view}"]` : null;
  const panel = await openMenu(page, "lists");
  const item = by ? panel.locator(by) : panel.locator(T("dir-view-open") + ", " + T("donor-tab-view")).filter({ hasText: view.name });
  await item.first().click({ timeout: 15000 });
}
// The filters that are on now, saved as a view from the line above the list, or the sort and columns from List options.
async function saveView(page, name) {
  const line = page.locator(T("line-view-start"));
  const at = (await line.count()) ? "line-view-" : "dir-view-";
  if (at === "line-view-") await line.first().click(); else await (await openMenu(page, "options", T("dir-view-start"))).locator(T("dir-view-start")).click();
  await page.locator(T(at + "name")).fill(name);
  await page.locator(T(at + "save")).click();
}
// A choice in the Filters panel, set and the panel closed.
async function setFilter(page, testid, value) {
  const panel = await openMenu(page, "filters", T(testid));
  await panel.locator(T(testid)).selectOption(value);
  await closeMenu(page);
}

module.exports = { TOGGLE, openMenu, closeMenu, openList, setFilter, filterValue, valueIn, openView, saveView, isOpen };
