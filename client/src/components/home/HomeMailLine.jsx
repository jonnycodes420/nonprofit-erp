// client/src/components/home/HomeMailLine.jsx · the one line at the top of Home that says what mail goes out on its own.
// HONEST-16: moved out of MailTypes.jsx, which is Settings' page of switches. Home's first look downloaded all of it
// (about 7 KB gzipped) for this one line, and was over its budget (tests/perf-app.test.js).
import { T } from "../shared";
import { useMailTypes } from "../../lib/mailTypes";

const linkBtn = { background: "none", border: "none", padding: 0, color: T.greenText, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline" };

export function HomeMailLine({ onNavigate }) {
  const { status } = useMailTypes();
  if (!status) return null;
  const on = status.state !== "off";
  return (
    <div data-testid="home-mail-line" style={{ fontSize: 13.5, color: T.ink2, lineHeight: 1.5, padding: "0 2px" }}>
      {/* FIX-76 item 2: drawn under Home's Connections card, its action read as that card's. It says what it is about. */}
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: T.ink3, marginBottom: 2 }}>Automatic email</div>
      {status.home}{status.mailSentence && status.state !== "off" ? " " + status.mailSentence : ""}{" "}
      <button type="button" style={{ ...linkBtn, fontSize: 13.5 }} data-testid="home-mail-link"
        onClick={() => onNavigate && onNavigate("settings", { section: on ? "going-out" : "automatic" })}>{on ? "See what's going out" : "Choose which emails send on their own"}</button>
    </div>
  );
}
