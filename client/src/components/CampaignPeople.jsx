// CampaignPeople.jsx · JOURNEYS-5. A campaign's people, and its reports in one click.
//
// Three cards on the campaign page, on one grid: the top donors to it, the
// donors new to the organization through it, and its reports. No new figure:
// the top donors are the `campaign-donors` source's own rows (largest first),
// the new donors are `appeal-why`'s `newcomers` part (a first gift to the
// organization that came through this campaign), and each report is a
// figure's rows as a file (GET /figures/:source/export.csv). Every number is a
// <Figure> with its source and its sentence, and opens its rows.
import { useEffect, useState } from "react";
import { apiFetch, API, getToken } from "../api";
import { T } from "./shared";
import { Figure } from "./Figure";
import { DonorLink } from "./RecordLink";

const money = n => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
const card = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "18px 20px", boxShadow: T.shadow, minWidth: 0 };
const h = { fontSize: 11, fontWeight: 700, color: T.ink3, marginBottom: 10 };
const linkBtn = { background: "none", border: "none", padding: 0, color: T.greenDk, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", textAlign: "left" };

const qs = params => new URLSearchParams(params).toString();

function People({ title, testid, fig, source, label, empty, kind = "count" }) {
  if (!fig) return <div style={card} data-testid={testid}><div style={h}>{title}</div><div style={{ fontSize: 13, color: T.ink3 }}>Loading…</div></div>;
  return (
    <div style={card} data-testid={testid}>
      <div style={{ ...h, display: "flex", justifyContent: "space-between", gap: 8 }}>
        <span>{title}</span>
        <Figure variant="inline" kind={kind} value={fig.value ?? 0} label={label} definition={fig.sentence} source={source} />
      </div>
      {(fig.rows || []).length === 0 && <div style={{ fontSize: 13, color: T.ink3 }}>{empty}</div>}
      {(fig.rows || []).map(r => (
        <div key={r.id} data-testid={testid + "-row"} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "7px 0", borderTop: "1px solid " + T.bg2, fontSize: 13.5 }}>
          {r.donorId ? <DonorLink id={r.donorId} style={{ color: T.ink, fontWeight: 600, minWidth: 0 }}>{r.name}</DonorLink> : <span>{r.name}</span>}
          <span style={{ color: T.ink, whiteSpace: "nowrap" }}>{money(r.amount)}</span>
        </div>
      ))}
      <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 8, lineHeight: 1.5 }}>{fig.sentence}</div>
    </div>
  );
}

export function CampaignPeople({ g }) {
  const [top, setTop] = useState(null);
  const [fresh, setFresh] = useState(null);
  const [note, setNote] = useState("");
  const id = g && g.id;
  const topSrc = { key: "campaign-donors", params: { campaign: id } };
  const newSrc = { key: "appeal-why", params: { campaign: id, part: "newcomers" } };
  useEffect(() => {
    if (!id) return;
    let live = true;
    setTop(null); setFresh(null);
    apiFetch(`/figures/campaign-donors/rows?${qs({ campaign: id, pageSize: 5 })}`).then(f => live && setTop(f)).catch(() => live && setTop({ rows: [], value: 0, sentence: "" }));
    apiFetch(`/figures/appeal-why/rows?${qs({ campaign: id, part: "newcomers", pageSize: 5 })}`).then(f => live && setFresh(f)).catch(() => live && setFresh({ rows: [], value: 0, sentence: "" }));
    return () => { live = false; };
  }, [id]);
  if (!id) return null;
  const reports = [
    { key: "gifts", label: "Every gift to this campaign", source: "goal-raised", params: { campaign: id }, file: "gifts" },
    { key: "donors", label: "Each donor and what they gave in all", source: "campaign-donors", params: { campaign: id }, file: "donors" },
    { key: "new", label: "Donors new to you through it", source: "appeal-why", params: { campaign: id, part: "newcomers" }, file: "new-donors" },
  ];
  const download = async r => {
    setNote("");
    const res = await fetch(`${API}/figures/${r.source}/export.csv?${qs(r.params)}`, { headers: { Authorization: `Bearer ${getToken()}` } }).catch(() => null);
    if (!res || !res.ok) { setNote("That file could not be made. Try again in a minute."); return; }
    const url = URL.createObjectURL(await res.blob()), a = document.createElement("a");
    a.href = url; a.download = `${String(g.name || "campaign").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${r.file}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
  };
  return (
    <div data-testid="campaign-people" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: 16 }}>
      <People title="Top donors" testid="campaign-top-donors" fig={top} source={topSrc} label={`Donors · ${g.name}`}
        empty="Nobody has given to this campaign yet." />
      <People title="New donors" testid="campaign-new-donors" fig={fresh} source={newSrc} label={`Given by new donors · ${g.name}`} kind="money"
        empty="Nobody new to you has given through this campaign yet." />
      <div style={card} data-testid="campaign-reports">
        <div style={h}>Reports</div>
        {reports.map(r => (
          <div key={r.key} style={{ padding: "7px 0", borderTop: "1px solid " + T.bg2 }}>
            <button type="button" data-testid={"campaign-report-" + r.key} style={linkBtn} onClick={() => download(r)}>{r.label}</button>
            <span style={{ fontSize: 11.5, color: T.ink3 }}> · a spreadsheet file (CSV)</span>
          </div>
        ))}
        <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 8, lineHeight: 1.5 }}>Each file is the rows behind the figure of the same name on this page.</div>
        {note && <div role="status" style={{ fontSize: 12.5, color: T.ink, marginTop: 6 }}>{note}</div>}
      </div>
    </div>
  );
}
