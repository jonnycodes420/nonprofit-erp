// home/HomeMailLine.jsx · SEND-GATE-2, out of MailTypes.jsx (FIX-61 item 2):
// Home draws this one line, and for it every phone downloaded the whole of
// Settings' "What Steward sends for you" before Home's first look.
import { T } from "../shared";
import { useMailTypes } from "../../lib/mailTypes";

const linkBtn = { background: "none", border: "none", padding: 0, color: T.greenDk, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline" };

// ── Home's one line ─────────────────────────────────────────────────────
export function HomeMailLine({ onNavigate }) {
  const { status } = useMailTypes();
  if (!status) return null;
  const on = status.state !== "off";
  return (
    <div data-testid="home-mail-line" style={{ fontSize: 13.5, color: T.ink2, lineHeight: 1.5, padding: "0 2px" }}>
      {status.home}{status.mailSentence && status.state !== "off" ? " " + status.mailSentence : ""}{" "}
      <button type="button" style={{ ...linkBtn, fontSize: 13.5 }} data-testid="home-mail-link"
        onClick={() => onNavigate && onNavigate("settings", { section: on ? "going-out" : "automatic" })}>{on ? "See what's going out" : "Choose what's automatic"}</button>
    </div>
  );
}
