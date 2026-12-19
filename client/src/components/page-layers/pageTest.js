// page-layers/pageTest.js · DONOR-2 item 1. "SEND ME A TEST" FOR A PAGE WITH AN EMAIL.
//
// A giving page's email is its thank-you. Public pages already names the one
// template each page's gifts are thanked with (GET /public-pages, the row's
// thankYou), and the template's own test route sends one copy to the person
// pressing the button and nobody else (POST /email-templates/:id/test). Nothing
// else sends from here. While Publish is held (`held`, blockedSentence), the test is
// still a real one, and the sentence says both: what went, and what is waiting.
import { apiFetch } from "../../api";

// The page's thank-you template, or why there is none.
export async function pageThankYou(pageId) {
  const r = await apiFetch("/public-pages");
  for (const t of (r && Array.isArray(r.tabs) ? r.tabs : [])) {
    const row = (t.rows || []).find(x => x.id === pageId);
    if (row) return row.thankYou || null;
  }
  return null;
}

export async function pageTestSend(pageId, held = null) {
  const ty = await pageThankYou(pageId);
  if (!ty || !ty.on || !ty.templateId) return { sent: false, sentence: "This page's thank-you email is off, so there is nothing to test. Turn it on in Communications." };
  const r = await apiFetch(`/email-templates/${encodeURIComponent(ty.templateId)}/test`, { method: "POST", body: "{}" });
  if (r && r.sent === false) return { sent: false, sentence: r.sentence || "Nothing was sent." };
  return { sent: true, sentence: `${(r && r.sentence) || "A real test went to you, and to nobody else."} It is the thank-you email this page's donors get.${held ? ` ${held} The test didn't publish it.` : ""}` };
}
