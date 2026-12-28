// donors/TeamView.jsx · FIX-102 item 5. WHO LOOKS AFTER WHOM.
//
// The totals sat above every list, and this view added up a second set of its own in the browser. Each person's donors
// and dollars are GET /portfolio/officers' now and open their rows (the figure source "officer-portfolio"). The lists of
// people are an admin's; anyone else on the team sees the names and totals, as the strip showed them.
import { useState } from "react";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { EmptyState, PersonMark, STAGES, T, fmtFull, interactive } from "../shared";
import { Figure } from "../Figure";
import ErasedGiving from "../ErasedGiving";   // FIX-63 item 6
import { DonorLink } from "../RecordLink";
import { donorHref } from "../../lib/appUrls";
import { HelpLine } from "../HelpLine";
import { LINK } from "./MenuPanel";

const num = n => Number(n || 0).toLocaleString("en-US");
const SHOWN = 10;

function Circle({ member, color, onColor }) {
  return (
    <label title={onColor ? "Set this person's color" : undefined} style={{ position: "relative", width: 36, height: 36, borderRadius: "50%", background: color || T.bg2, color: color ? T.onFill : T.ink, display: "flex", alignItems: "center", justifyContent: "center",
      fontSize: 14, fontWeight: 800, flexShrink: 0, cursor: onColor ? "pointer" : "default" }}>
      <span aria-hidden="true">{(member.name || "?")[0]}</span>
      {onColor && <input type="color" data-testid="team-color" aria-label={`Color for ${member.name}`} value={color || T.greenDk} onChange={e => onColor(member.id, e.target.value)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", border: "none", padding: 0 }} />}
    </label>
  );
}

// `donors`: everyone the list's filters leave (an admin), or null. `filtered`: whether any filter is on.
export default function TeamView({ donors, filtered, orgTeam, officers, portfolio, isAdmin, onOfficersChanged, onSelectDonor, onShowNoOwner, onOpenList }) {
  const [msg, setMsg] = useState("");
  const alone = officers.length <= 1;   // one person working alone: no totals and no colors, as before
  const held = new Map(officers.map(o => [o.id, o]));
  const members = isAdmin ? orgTeam : officers.filter(o => Number(o.portfolio_count) > 0);
  if (isAdmin && !orgTeam.length) return <EmptyState icon="◆" title="No team members yet" message="Invite team members from Settings to assign and track donor ownership." />;
  const anyone = officers.some(o => Number(o.portfolio_count) > 0) || (donors || []).some(d => d.assignedTo && orgTeam.some(m => m.id === d.assignedTo));
  // SWEEP-2: nobody owns anyone yet, so one sentence says how, not a "0 donors · $0" card each
  if (!anyone && !filtered) return <EmptyState icon="◆" title="Nobody owns a donor yet"
    message="Give a donor an owner with Assign in the list's Owner column, or tick several and assign them together. Each person's donors then gather here with their total."
    action={onOpenList ? "Open the list" : undefined} onAction={onOpenList} />;
  const saveColor = async (id, color) => {
    setMsg("");
    try { await apiFetch(`/portfolio/officers/${id}/color`, { method: "PUT", body: JSON.stringify({ color }) }); if (onOfficersChanged) onOfficersChanged(); }
    catch (e) { setMsg("Could not save color: " + errorMessage(e, "error")); }
  };
  const colors = isAdmin && !alone && portfolio.tier === "team" ? saveColor : null;
  const file = portfolio.file, none = file && file.unassigned, noneN = none ? Number(none.portfolio_count) : 0;
  const line = noneN > 0 ? <span data-testid="portfolio-unassigned">
    <b><Figure variant="cell" value={noneN} label="Donors with no owner" source={{ key: "officer-portfolio", params: { officer: "none", measure: "count" } }} /></b> {noneN === 1 ? "donor has" : "donors have"} no owner,{" "}
    <b><Figure variant="cell" kind="money" value={Number(none.portfolio_giving)} label="Donors with no owner, given in total" source={{ key: "officer-portfolio", params: { officer: "none" } }} /></b> given.{" "}
    <button type="button" data-testid="team-show-no-owner" onClick={onShowNoOwner} style={{ ...LINK, fontSize: 14.5, margin: "0 0 0 6px" }}>Show them</button></span>
    : <span data-testid="portfolio-everyone-owned">Every donor has an owner.</span>;
  return (
    <div data-testid="team-view" style={{ display: "flex", flexDirection: "column", gap: 13, paddingTop: 3 }}>
      {!alone && file && <HelpLine line={line} about="Owner totals" testid="team-help" style={{ fontSize: 14.5, color: T.ink }}>
        <span data-testid="portfolio-foot">{file.sentence}<ErasedGiving line={file.erased} /></span></HelpLine>}
      {msg && <div role="alert" style={{ fontSize: 13, color: T.ink }}>{msg}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(280px,100%),1fr))", gap: 14 }}>
        {members.map(member => {
          const o = held.get(member.id), total = o ? Number(o.portfolio_count) : 0;
          const md = donors ? donors.filter(d => d.assignedTo === member.id).sort((a, b) => b.total - a.total) : null;
          const more = md ? (filtered ? md.length : Math.max(md.length, total)) - SHOWN : 0;
          return (
            <div key={member.id} data-testid="team-card" data-owner={member.id} style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, padding: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, ...(md ? { marginBottom: 12, paddingBottom: 10, borderBottom: "1px solid " + T.bg3 } : {}) }}>
                <Circle member={member} color={alone ? "" : (o && o.portfolio_color) || ""} onColor={colors} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, overflowWrap: "anywhere" }}>{member.name}</div>
                  {!alone && o && <div data-testid="team-totals" style={{ fontSize: 12, color: T.ink3, marginTop: 1 }}>
                    <Figure variant="cell" value={total} label={`${member.name}'s donors`} source={{ key: "officer-portfolio", params: { officer: member.id, measure: "count" } }} /> {total === 1 ? "donor" : "donors"} ·{" "}
                    <Figure variant="cell" kind="money" value={Number(o.portfolio_giving)} label={`${member.name}'s donors, given in total`} source={{ key: "officer-portfolio", params: { officer: member.id } }} /></div>}
                  {md && filtered && <div data-testid="team-filtered" style={{ fontSize: 12, color: T.ink2, marginTop: 1 }}>{alone || !o ? `${num(md.length)} match your filters.` : `${num(md.length)} of ${num(Math.max(total, md.length))} donors match your filters.`}</div>}
                </div>
              </div>
              {md && (md.length === 0
                ? <div style={{ fontSize: 12, color: T.ink3, fontStyle: "italic", padding: "4px 0 8px" }}>{filtered ? "Nobody here matches your filters" : "No assigned donors yet"}</div>
                : md.slice(0, SHOWN).map((d, i) => {
                  const stage = STAGES.find(s => s.id === (d.stage || "cultivate")) || STAGES[2];
                  return (
                    <div key={d.id} {...interactive(() => onSelectDonor(d), { row: true, href: donorHref(d.id), role: "link" })} style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 0", borderBottom: i < Math.min(md.length, SHOWN) - 1 ? "1px solid " + T.bg3 : "none", cursor: "pointer" }}>
                      <PersonMark id={d.id} name={d.name} kind={d.kind} size={28} tint={T.bg2} tintFg={T.ink} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: T.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><DonorLink id={d.id} onOpen={() => onSelectDonor(d)}>{d.name}</DonorLink></div>
                        <div style={{ fontSize: 11, color: T.ink3, marginTop: 1 }}>{stage.label} · {fmtFull(d.total)}</div>
                      </div>
                    </div>
                  );
                }))}
              {more > 0 && <div style={{ fontSize: 11, color: T.ink3, textAlign: "center", paddingTop: 10, fontStyle: "italic" }}>+{num(more)} more {more === 1 ? "donor" : "donors"}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
