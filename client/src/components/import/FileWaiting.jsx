// import/FileWaiting.jsx · FIX-260. THE GIFTS A FILE HOLDS THAT ARE NOT IN YET, AND THE WAY TO THE ANSWER.
// A row that looks like a gift already here is not written: it waits for "Same gift" or "Two gifts" under Settings,
// Connections, Statement imports, where an administrator answers. The end of an import and its past receipt both say so here.
import { T } from "../shared";
import { useAuth } from "../../main";

export const WAITING_HREF = "/settings?section=connections&focus=file-questions";
const usd = c => "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

export function FileWaiting({ waiting, go, style = {} }) {
  const { auth } = useAuth() || {}, admin = auth?.user?.role === "admin";
  if (!waiting || !waiting.count) return null;
  const one = waiting.count === 1;
  return (
    <div data-testid="file-waiting" data-count={waiting.count} role="status" style={{ borderLeft: "3px solid " + T.gold500, padding: "4px 0 4px 12px", margin: "12px 0", ...style }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>{`${waiting.count.toLocaleString("en-US")} ${one ? "gift" : "gifts"} (${usd(waiting.cents)}) ${one ? "isn't" : "aren't"} in Steward yet`}</div>
      <div style={{ fontSize: 13, color: T.ink, lineHeight: 1.5, marginTop: 2 }}>{one ? "It looks like a gift you already have. Nothing is added until " : "They look like gifts you already have. None is added until "}{admin ? "you say" : "an administrator says"}{one ? " if it's the same gift or a second one." : " if each is the same gift or a second one."}</div>
      {admin ? <button type="button" data-testid="file-waiting-answer" onClick={go} style={{ marginTop: 8, background: T.white, color: T.ink, border: "1px solid " + T.ink, borderRadius: 9, padding: "7px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{one ? "Answer now" : `Answer ${waiting.count.toLocaleString("en-US")} questions`}</button>
        : <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 4 }}>They find it under Settings, Connections, Statement imports.</div>}
    </div>);
}
