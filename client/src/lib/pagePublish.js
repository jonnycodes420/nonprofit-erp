// lib/pagePublish.js · POLISH-8. A LIVE GIVING PAGE CAN BE TAKEN DOWN.
//
// Fundraising's page card offered only Remove, so Year-end 2026 was left live.
// Live → Unpublish puts it back to Draft (status 'draft'): its link then says
// "This page isn't taking gifts right now" (server/org/publicPages.js) and no
// gift can be made through it. Draft → Publish puts it back. Remove still asks
// first (RemoveMenu's confirm). Each change offers Undo.
import { apiFetch } from "../api";
import { offerUndo } from "../components/EditHistory";

const setStatus = (p, status) => apiFetch(`/giving-pages/${p.id}`, { method: "PUT", body: JSON.stringify({ status }) });

export const isDraftPage = p => !!p && p.status === "draft";
// FIX-73 item 6: the pages Giving pages & forms draws a card for (published and draft). The part's count is these cards
// and the donation form's, so the number on the tab is the number of cards under it.
export const listedPages = pages => (pages || []).filter(p => p.status === "active" || isDraftPage(p));
// FIX-121: the ones that list leaves out, by name: Show archived under the cards.
export const archivedPages = pages => (pages || []).filter(p => p.status === "archived").sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
// An archived page comes back as a Draft, whatever its kind: `active` would put a volunteer or membership page that
// was published before straight back online. Publish is the one step that makes it public (server/give/pages.js).
export const ARCHIVED_SENTENCE = "This page is archived. Bring it back as a draft first.";
export async function bringBackAsDraft(p, onChanged) {
  const now = await setStatus(p, "draft");
  onChanged && onChanged(now);
  offerUndo({ message: `${p.title} is back as a draft. Nobody can open it until you publish it.`,
    undoAction: async () => { const r = await setStatus(p, "archived"); onChanged && onChanged(r); return r; } }, "Brought back");
}
export const pageCardCount = (pages, hasForm) => listedPages(pages).length + (hasForm ? 1 : 0);

// The items above Remove in the card's More menu.
// FLOWS-8 (W-1112-Fundraising-35) said so first and went ahead on a yes. SAFE-2
// item 1: it no longer goes ahead. A page goes live only once Stripe can take a gift.
// The words are the server's (server/give/pageLive.js NOT_LIVE_SENTENCE).
export const NOT_LIVE_SENTENCE = "Finish Stripe setup in Connections first. Until then this page can't take a gift.";
export function publishItems(p, onChanged, { takesGifts = true } = {}) {
  if (!p || p.page_kind === "volunteer") return [];
  if (p.page_kind === "membership" && isDraftPage(p) && !p.published_at) return [];   // FIX-121: never published, so its first Publish is the editor's (nobody could open it otherwise)
  const flip = async (to, word) => {
    const { askConfirm } = await import("../components/ConfirmDialog");
    // SAFE-2 item 1: Publish is refused while Stripe can't take a gift (the server
    // asks Stripe and says so in one sentence). Never "Publish anyway".
    if (to === "active" && takesGifts === false) {
      await askConfirm({ title: "This page can't go live yet", body: NOT_LIVE_SENTENCE, yes: false, no: "OK" });
      return;
    }
    try { await setStatus(p, to); }
    catch (e) {
      // FIX-88: a refusal that has a place to be fixed opens it (the server's `lines[].fix.settings`), never only OK.
      const at = ((e && e.lines) || []).map(l => l && l.fix && l.fix.settings).find(Boolean);
      const go = await askConfirm({ title: "This page can't go live yet", body: (e && e.message) || NOT_LIVE_SENTENCE, yes: at ? "Open Settings" : false, no: at ? "Not now" : "OK" });
      if (at && go === true) window.location.href = at;
      return;
    }
    onChanged && onChanged();
    offerUndo({ message: `${word} ${p.title}.`, undoAction: async () => { const r = await setStatus(p, p.status); onChanged && onChanged(); return r; } }, word);
  };
  return isDraftPage(p)
    ? [{ label: "Publish", testid: "page-publish", onClick: () => flip("active", "Published") }]
    : [{ label: "Unpublish", testid: "page-unpublish", onClick: () => flip("draft", "Unpublished") }];
}
