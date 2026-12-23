// home/BigJobs.jsx · FIX-71 item 3. A BIG IMPORT OR UNDO, ON HOME, WHILE IT RUNS AND WHEN IT ENDS.
//
// Undoing a large import ran for over an hour and Home said nothing. Each job over 10,000 rows has a card here: its file,
// how far it is and about how long is left, all worked out on the server (server/imports/bigJobs.js). While one runs the
// card asks again every few seconds, and nothing else on Home does. When it ends the card says so and every screen hears
// it (announce). Everything running shows, and of what has ended only the newest, until she closes it or a day passes: the
// bell keeps the rest. It stands above This week's five, where Home opens (the slot is in HomeFirstLook.jsx).
// FIX-84: a card she closes is kept on the server (POST /import-jobs/big/close), so it stays closed in any window, and an
// import that has been undone has no card of its own: the server leaves it out.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "../../api";
import { useLiveRead } from "../../lib/liveRead";
import { announce, kindsOfTold } from "../../lib/changes";
import { T } from "../shared";

const EVERY_MS = 4000;
const LNK = { font: "inherit", fontSize: 13.5, fontWeight: 700, background: "none", border: "none", padding: 0, color: T.greenText, cursor: "pointer" };

export default function BigJobs({ first, onNavigate }) {
  const { data, reload } = useLiveRead("home.big-jobs", ["import"], () => apiFetch("/import-jobs/big"));
  const jobs = (data && data.jobs) || first;
  const [hidden, setHidden] = useState([]);   // closed on this page, before the server's next answer leaves it out
  const running = jobs.filter(j => j.status === "running").map(j => j.id).join();
  const was = useRef(running);
  useEffect(() => {
    if (was.current && was.current !== running) {
      for (const id of was.current.split(",")) if (!running.split(",").includes(id)) { const j = jobs.find(x => x.id === id); announce({ ...kindsOfTold({ import: j ? j.importId : true }), source: "told" }); }
    }
    was.current = running;
    if (!running) return undefined;
    // Asks again after each read settles, a failed one too: waiting on a new answer alone froze the card at the last percent.
    let t = null, over = false;
    function again() { t = setTimeout(() => reload().finally(() => { if (!over) again(); }), EVERY_MS); }
    again();
    return () => { over = true; clearTimeout(t); };
  }, [running, jobs, reload]);
  const newest = jobs.find(j => j.status !== "running"), shown = jobs.filter(j => j.status === "running" || (j === newest && !running && !j.closed && !hidden.includes(j.id + ":" + j.status)));
  if (!shown.length) return null;
  const dismiss = j => { const id = j.id + ":" + j.status; setHidden(h => [...h, id]); apiFetch("/import-jobs/big/close", { method: "POST", body: JSON.stringify({ id }) }).catch(() => { /* this page still hides it */ }); };
  const slot = document.getElementById("home-big-jobs");
  const cards = <div style={{ display: "flex", flexDirection: "column", gap: 12, ...(slot ? { marginBottom: 18 } : {}) }}>{shown.map(j => (
    <section key={j.id} className="home-card" data-testid="home-big-job" data-status={j.status} data-kind={j.kind} aria-live="polite" style={j.status === "failed" ? { borderLeft: "3px solid " + T.gold } : undefined}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: T.ink, overflowWrap: "anywhere" }}>{j.title}</h3>
        {j.status !== "running" && <button type="button" data-testid="home-big-job-dismiss" style={LNK} onClick={() => dismiss(j)}>Dismiss</button>}
      </div>
      {j.status === "running" && <div role="progressbar" aria-label={j.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={j.percent} style={{ height: 8, borderRadius: 4, background: T.bg2, overflow: "hidden", margin: "12px 0 8px" }}>
        <div style={{ width: `${Math.max(2, j.percent)}%`, height: "100%", background: T.greenDk, transition: "width .6s" }} />
      </div>}
      <p data-testid="home-big-job-says" style={{ margin: "6px 0 0", fontSize: 13.5, lineHeight: 1.5, color: T.ink2 }}>{j.sentence}</p>
      <button type="button" data-testid="home-big-job-open" style={{ ...LNK, marginTop: 8 }} onClick={() => onNavigate && onNavigate("settings", { section: "imports", importId: j.importId })}>Open the import</button>
    </section>
  ))}</div>;
  return slot ? createPortal(cards, slot) : cards;
}
