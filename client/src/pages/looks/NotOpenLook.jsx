// client/src/pages/looks/NotOpenLook.jsx · DONOR-4 item 6. "NOT OPEN YET", IN THE ORG'S OWN LOOK.
//
// A page whose address a donor opens before it can take a gift (a draft, or an
// org whose payments aren't connected) is a polite page in the org's look: its
// photo, its mark and colours, the sentence saying it isn't open yet, its
// mission when it has one, and its footer. No form, no amounts, and never a
// draft's own words (server/org/publicPages.js notOpenLook builds `look` from
// the org's things only).
import { LookShell, LookHero, LookFooter } from "./lookParts";

export default function NotOpenLook({ look, heading, sentence }) {
  const shown = { ...look, lede: look.mission || "" };
  return (
    <LookShell look={shown} kind="not-open">
      <LookHero look={shown} eyebrow={heading} fallback={(look.mark && look.mark.name) || ""} layers={null}>
        <p data-testid="give-not-open" className="lk-lede" style={{ marginTop: 18, fontWeight: 600 }}>{sentence}</p>
      </LookHero>
      <LookFooter look={shown} layers={null} />
    </LookShell>
  );
}
