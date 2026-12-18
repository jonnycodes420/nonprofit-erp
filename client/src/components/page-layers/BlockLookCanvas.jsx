// client/src/components/page-layers/BlockLookCanvas.jsx · DONOR-2. A VOLUNTEER OR MEMBERSHIP PAGE IN ITS LOOK, IN THE EDITOR.
//
// The middle of the editor is the live page. A volunteer or membership page that
// wears a look is drawn on its public address by VolunteerLook or MembershipLook
// (client/src/pages/VolunteerPage.jsx); here the same component draws it, in
// preview (its form never posts), from the DRAFT: GET /giving-pages/:id/look-preview
// builds the look from what Publish would put live, as the public read builds it
// (server/give/blockPageLook.js). It asks again when the saved draft changes.
// The look components are Programs'; they arrive through the wiring file.
import { Suspense, useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { VolunteerLook, MembershipLook } from "../../lib/pageEditorParts";

// draftKey: anything that changes when the saved draft does (the design, the blocks, the save state).
export default function BlockLookCanvas({ pageId, kind, draftKey, volData, memData, orgSlug, pageSlug, widgets = [] }) {
  const [look, setLook] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!pageId) return undefined;
    let gone = false;
    const t = setTimeout(() => {
      apiFetch(`/giving-pages/${encodeURIComponent(pageId)}/look-preview`)
        .then(r => { if (!gone) { setLook((r && r.look) || null); setErr(""); } })
        .catch(() => { if (!gone) setErr("The page in its look did not load. Your edits are saved; try again in a moment."); });
    }, 400);
    return () => { gone = true; clearTimeout(t); };
  }, [pageId, draftKey]);
  if (err) return <div role="alert" style={{ padding: 24, fontSize: 13.5 }}>{err}</div>;
  if (!look) return <div style={{ padding: 40, fontSize: 13.5 }}>Drawing the page in its look…</div>;
  return (
    <Suspense fallback={<div style={{ padding: 40, fontSize: 13.5 }}>Drawing the page in its look…</div>}>
      <div data-testid="block-look-preview" data-look={look.key || ""}>
        {kind === "membership"
          ? <MembershipLook look={look} levels={(memData && memData.levels) || []} preview orgSlug={orgSlug}
              data={{ mostChosenId: memData && memData.mostChosenId, memberCount: memData && memData.members && memData.members.count, memberSentence: memData && memData.members && memData.members.sentence }} />
          : <VolunteerLook look={look} data={volData || {}} orgSlug={orgSlug} pageSlug={pageSlug} preview
              signup={widgets.find(w => w && w.type === "volsignup" && !w.hidden) || null} hasGroup={widgets.some(w => w && w.type === "groupsignup" && !w.hidden)} />}
      </div>
    </Suspense>
  );
}
