// tests/lib/reportsTabs.js · REPORTS-7. Reports has no rail: its own page holds eight tabs of rows, and an open
// report has ‹ Reports back to them. The walks open a report the way a person does, from its tab.
const TABS = '[data-testid="reports-tabs"]', LIST = '[data-testid="reports-list"]';
// The ids a row names that open another report with its controls set (client/src/lib/reportsRail.js ALIASES).
const ALIAS = { "std:top-50": "top-donors", "std:by-fund": "by-group" };

// Back to Reports' own page (if a report is open), then the tab.
async function showTab(page, tab) {
  if (await page.locator('[data-testid="reports-back"]').count()) await page.locator('[data-testid="reports-back"]').click();
  await page.locator(`${TABS} [data-tab="${tab}"]`).click().catch(() => {});
}

// Every report in every tab, once, with the first tab it was found in. onTab runs on each tab as it is shown.
async function reportsByTab(page, onTab) {
  const byTab = new Map();
  for (const t of await page.$$eval(`${TABS} [role=tab]`, bs => bs.map(b => b.dataset.tab))) {
    await showTab(page, t);
    if (onTab) await onTab(t);
    for (const id of await page.$$eval(`${LIST} [data-report-id]`, bs => bs.map(b => b.dataset.reportId))) if (!byTab.has(id)) byTab.set(id, t);
  }
  return byTab;
}

async function openFromTab(page, id, tab) {
  await showTab(page, tab);
  await page.locator(`${LIST} [data-report-id="${id}"]`).first().click();
}

module.exports = { ALIAS, TABS, LIST, showTab, reportsByTab, openFromTab };
