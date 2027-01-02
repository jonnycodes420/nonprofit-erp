// SwitchOrgRow.jsx · FIX-172. "Switch organization" in the phone's More menu, only for somebody in two or more. It opens the
// same window as the account menu's (TopBar holds it, as it does for the Settings menu's row).
import { useMyOrgs } from "../lib/myOrgs";

export default function SwitchOrgRow({ user, onOpen }) {
  const orgs = useMyOrgs(!!user && !user.support);
  if ((orgs || []).length < 2) return null;
  return <button data-testid="mobile-switch-org" data-viewer-ok="1" className="mobile-more-row"
    onClick={() => { onOpen(); window.dispatchEvent(new CustomEvent("steward:topbar", { detail: "switch" })); }}>
    <span className="mob-icon" style={{ fontSize: 16, width: 28, textAlign: "center" }}>⇄</span>
    <span style={{ flex: 1 }}>Switch organization</span>
  </button>;
}
