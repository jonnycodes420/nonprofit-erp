// client/src/components/home/HomeMailLine.jsx · the one line at the top of Home that says what mail goes out on its own.
// HONEST-16: moved out of MailTypes.jsx, which is Settings' page of switches. Home's first look downloaded all of it
// (about 7 KB gzipped) for this one line, and was over its budget (tests/perf-app.test.js).
import { T } from "../shared";
import { useMailTypes } from "../../lib/mailTypes";

const linkBtn = { background: "none", border: "none", padding: 0, color: T.greenDk, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline" };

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
