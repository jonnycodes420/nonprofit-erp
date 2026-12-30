// client/src/components/page-layers/BlockLookCanvas.jsx · DONOR-2. A VOLUNTEER OR MEMBERSHIP PAGE IN ITS LOOK, IN THE EDITOR.
//
// The middle of the editor is the live page. A volunteer or membership page that
// wears a look is drawn on its public address by VolunteerLook or MembershipLook
// (client/src/pages/VolunteerPage.jsx); here the same component draws it, in
// preview (its form never posts), from the DRAFT: GET /giving-pages/:id/look-preview
// builds the look from what Publish would put live, as the public read builds it
// (server/give/blockPageLook.js). It asks again when the saved draft or the org's brand changes.
// blocks, blockCtx, decorate: the page's own blocks as the editor draws them, with their handles (FIX-299); Preview passes no decorate.
// The look components are Programs'; they arrive through the wiring file.
import { Suspense, useRef } from "react";
import { useLiveRead } from "../../lib/liveRead";
import { apiFetch } from "../../api";
import { VolunteerLook, MembershipLook } from "../../lib/pageEditorParts";
import { LookBlocks } from "../../pages/looks/LookBlocks";
import { T } from "../../theme/tokens.js";

// draftKey: anything that changes when the saved draft does (the design, the blocks, the save state).
export default function BlockLookCanvas({ pageId, kind, asLook = "", draftKey, volData, memData, orgSlug, pageSlug, widgets = [], blocks, blockCtx, decorate }) {
  // Read live: a save here (draftKey) or a brand change in Settings (org) draws it again.
  const read = useLiveRead("editor.block-look", ["org"],
    () => (pageId ? apiFetch(`/giving-pages/${encodeURIComponent(pageId)}/look-preview${asLook ? "?look=" + encodeURIComponent(asLook) : ""}`) : Promise.resolve(null)), [pageId, draftKey, asLook]);
  // Until a save's new read lands, the page stays as last drawn (no flash of "Drawing…" on each save).
  const last = useRef(null);
  if (read.data && read.data.look) last.current = read.data.look;
  const look = last.current;
  const err = read.error ? "The page in its look did not load. Your edits are saved; try again in a moment." : "";
  if (err) return <div role="alert" style={{ padding: 24, fontSize: 13.5 }}>{err}</div>;
  const band = (own, said) => <LookBlocks blocks={own} ctx={blockCtx} said={said} decorate={decorate} />;
  if (!look) return <div style={{ padding: 40, fontSize: 13.5, background: T.white, color: T.ink3 }}>Drawing the page in its look…</div>;
  return (
    <Suspense fallback={<div style={{ padding: 40, fontSize: 13.5, background: T.white, color: T.ink3 }}>Drawing the page in its look…</div>}>
      <div data-testid="block-look-preview" data-look={look.key || ""}>
        {kind === "membership"
          ? <MembershipLook look={look} blocks={blocks} band={band} levels={(memData && memData.levels) || []} preview orgSlug={orgSlug}
              data={{ mostChosenId: memData && memData.mostChosenId, memberCount: memData && memData.members && memData.members.count, memberSentence: memData && memData.members && memData.members.sentence }} />
          : <VolunteerLook look={look} blocks={blocks} band={band} data={volData || {}} orgSlug={orgSlug} pageSlug={pageSlug} preview
              signup={widgets.find(w => w && w.type === "volsignup" && !w.hidden) || null} hasGroup={widgets.some(w => w && w.type === "groupsignup" && !w.hidden)} />}
      </div>
    </Suspense>
  );
}
