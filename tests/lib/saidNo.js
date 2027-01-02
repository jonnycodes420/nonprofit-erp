// tests/lib/saidNo.js · FIX-287: Communications says a refusal in Steward's own box (whoGetsIt.js sayNo), not the
// browser's alert. This puts each one's words in page.alerts, as a browser alert's were, and presses Close.
"use strict";

const TITLES = ["Not turned on", "Not turned off", "Not saved", "Not removed", "Not sent", "Sent, except for some", "That didn't go through", "Not scheduled", "Not approved"];

function watch(titles) {
  if (window.__saidWatch) return;
  const look = () => {
    for (const no of document.querySelectorAll('[data-testid="confirm-no"]')) {
      const box = no.closest(".modal-sheet-inner");
      if (!box || box.dataset.heard || no.innerText.trim() !== "Close" || box.querySelector('[data-testid="confirm-yes"]')) continue;
      if (!titles.includes((box.innerText.split("\n")[0] || "").trim())) continue;
      const body = box.querySelector('div[style*="pre-line"]');
      box.dataset.heard = "1";
      window.__saidNo((body ? body.innerText : "").trim()).then(() => no.click());
    }
  };
  window.__saidWatch = new MutationObserver(look);
  window.__saidWatch.observe(document, { subtree: true, childList: true });
  look();
}

async function hear(page) {
  page.alerts = page.alerts || [];
  if (page.__hears) return page;
  page.__hears = true;
  await page.exposeFunction("__saidNo", words => { page.alerts.push(words); });
  await page.addInitScript(watch, TITLES);
  await page.evaluate(watch, TITLES).catch(() => {});
  return page;
}

module.exports = { hear };
