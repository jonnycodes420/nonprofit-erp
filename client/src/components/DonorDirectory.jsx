// DonorDirectory.jsx — the list: the directory, re-engage, the team view and the filter bar.
//
// FIX-1 split: moved VERBATIM out of Donors.jsx. Nothing in it changed.
// Tests read it through readSource("client/src/components/Donors.jsx").
import { roleWord } from "../../../shared/viewOnly.js";   // HONEST-16 item 5: one name for a role
import { RANK_RULES, rankBy, rankWords } from "../lib/reengageRank";   // TRUTH-3
import { useState, useEffect, useMemo, useRef, useCallback, Fragment, lazy, Suspense } from "react";
import ErasedGiving from "./ErasedGiving";   // FIX-63 item 6
import { Figure } from "./Figure";
import { EXPLANATION as ENGAGEMENT_EXPLANATION, CLOSENESS, closenessLabel } from "../../../shared/engagementWeights.js";
import { givingStrengthOf, givingStrengthSentence, givingStrengthPending, givingStrengthNone } from "../../../shared/givingStrength.js";   // LIST-6: the one stored score
import { apiFetch } from "../api";
import { downloadFile } from "../lib/downloadFile";   // HOUSE-2: it always says what happened
import { errorMessage } from "../lib/domainError";
import { censusById } from "../../../shared/numberCensus.js";
import { T, alpha, interactive, activeMark, fmtFull, daysDiff, STAGES, AIBtn, AIPanel, EmptyState, DriftBadge, Modal, PersonMark } from "./shared";
import { askProse } from "../lib/askProse";
import { PlanFollowUpModal } from "./PlanFollowUp";
import { EveryoneBreakdown } from "./EveryoneBreakdown";   // INTEGRITY-2
import AtlasListChip from "./donors/AtlasListChip";   // SENDS-3 item 4
import { ColumnEditor, FALLBACK_SETUP, NAME_KEY, PAGE_SIZES, CELL_PAD, CHECK_W, alignFor, cleanColumns, columnSpec, columnTrack, formatCell, gridMinWidth, moveKey, widthsForEmails } from "./DonorColumns";
import { FilterBuilder, ViewsMenu } from "./DonorFilters";
import { AddToGroup, SaveAsGroup } from "./groups/GroupPickers";
import { BulkAddToJourney } from "./BulkJourney";
import { DonorLink } from "./RecordLink";
import { donorHref, rowClick } from "../lib/appUrls";
import { PLAN_UNKNOWN } from "../lib/entitlement";
import { DESIGNATION_OPTS, PATTERN_META, TIER_META } from "./donorShared";
import { useCanMajorGifts, ROOM_LABEL } from "../lib/majorGifts";
import { BulkWealthScore, useCanWealthScores } from "./BulkWealthScore";   // WEALTH-1
import { ScreeningFileModal } from "./RoomToGive";
import { offerUndo } from "./EditHistory";
import { usePrivacy } from "./PrivacyPanel";
import { displayDate, displayMonth } from "../../../shared/displayDate.js";
import { displayName } from "../../../shared/displayName.js";
import { countLabel, plural } from "../../../shared/countWords.js";
import { retryImport } from "../lib/lazyRetry";
import { TrashLink } from "./settings/TrashLink";   // FLOWS-4
import { BulkTrash } from "./donors/BulkTrash";   // MOPUP-2: More → Move to trash
import { BulkLogTouchButton } from "./donors/BulkLogTouch";   // EDIT-2: one touch to everyone picked
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import { LAPSE_WORDS } from "../../../shared/lapseWords.js";   // TRUTH-5: one word, one population
import { AddToTop100 } from "./majorGifts/AddToTop100";   // TOP100-1
import { useTop100On } from "../lib/top100On";   // POLISH-12
import { filteredEmptySentence } from "../../../shared/filteredEmpty.js";   // FLOWS-13 item 4: an empty filtered list names its filters
import { useCanExport } from "../lib/exportAccess";   // ACCESS-3: no Export CSV for the Campaign cabinet
import { HouseholdListRow, unitCountWords } from "./donors/HouseholdListRow";   // HOUSEHOLD-1 item 2
import { useAtlasScreen } from "../lib/atlasScreen";   // ATLAS-14: "these 12" are the rows on screen or the ones picked
const MergeWithModal = lazy(() => retryImport(() => import("./profile/MergeWith")).then(m => ({ default: m.MergeWithModal })));   // main-fix: loaded when she picks two to merge

// NUMBERS-9 item 3 (W-1126-Finance-01): a last gift is shown as it is now, the gift less its refund,
// and the refund is named ("$35 · $50 less a $15 refund"), the words of shared/numbers/lastGift.js.
function lastAmountWords(d) {
  return d.lastRefunded > 0 ? `${fmtFull(d.lastAmount)} · ${fmtFull(d.lastAmount + d.lastRefunded)} less a ${fmtFull(d.lastRefunded)} refund` : fmtFull(d.lastAmount);
}
// WALKB-1 · A SEARCH RESULT SAYS WHY IT IS THERE. A name match needs no words;
// anything else does ("Matched household: The Marlowe Hart household"), and an
// archived person a search found says so.
const searchWhy = d => [d.matchWhy && d.matchWhy !== "name" ? "Matched " + d.matchWhy : null, d.archived ? "Archived" : null].filter(Boolean).join(" · ");

// FIX-2 C — a stage is a word on a cream chip, not a green badge: emerald is
// the one action on the screen. Lapsed alone keeps a colour, and it is brass.
const stageChip=s=>s&&s.id==="lapsed"?{background:T.gold100,color:T.brassText}:{background:T.bg2,color:T.ink};
// ── BUILD-88a A.4 — A NUMBER NOBODY CAN DEFINE IS NOT SHOWN ───────────────
// The wealth score rendered a figure out of 10, a capacity tier and a
// confidence word, with nothing on the screen saying how any of them is arrived
// at or what they were computed from. BUILD-86 C.3's rule — "a number a board
// cannot define is a number it should not be shown" — applies to the officer's
// own screen too, and harder: this is the number they use to decide how much to
// ask a person for. Both of these must carry a real string before the panel
// renders again: the DEFINITION (what the number means, in a sentence a
// fundraiser would accept) and the SOURCE (where its inputs come from, named).
// The panel's code is intact; turning it back on is these two lines.
// ── BUILD-100 — THE SCORE SAYS WHAT IT IS ─────────────────────────────────
// It was labelled "Score / 99" and read, reasonably, as a wealth or capacity
// figure. It is neither. Every input is the org's OWN giving history — amount,
// recency, frequency — so a retired teacher giving $50 a month for ten years
// outscores a millionaire who gave once, which is correct and is the opposite
// of what "score" implies next to a person's name.
//
// "Giving strength" is what it actually measures, and the definition travels
// with it on the same hover convention the dashboards use (BUILD-86 C.3: a
// number nobody can define is a number nobody should be shown).
//
// 99 is a CLAMP, not a denominator. The components top out at 100 and are
// clamped to 5..99; it is not a percentage and it is not normalised against
// anybody else, so two orgs' 77s are not comparable.
// BUILD-97 Part 2 — the label and the sentence come from the CENSUS, which is
// the one place a number on screen is allowed to be defined. They were two
// local constants here and the column headers used a THIRD spelling (a bare
// string literal), so the definition BUILD-100 wrote reached exactly one tile
// — the one this build then took off the screen.
const GIVING_STRENGTH_LABEL = "Giving strength";
const ROOM_HEAD = "Room to give";   // PROSPECT-1
// ENGAGE-1 — the stored engagement score and its band.
const ENGAGEMENT_LABEL = "Engagement";
// FIX-10 F — THE SOURCE STRING WAS ALREADY RIGHT; THE CSS WAS SHOUTING IT.
// The walk read "GIVING STRENGTH?" off this screen and a grep for it found
// nothing, because `textTransform:"uppercase"` on the header cell is what
// turned "Giving strength" into a shout (the same trap BUILD-82 hit: innerText
// applies text-transform). Both header rows read in sentence case now, so the
// column heading on the screen is the words in the code.
// The trailing "?" is `ColDef`, the control that opens the number's definition,
// and it stays: every number has a sentence.
const HEAD = { fontSize: 10.5, fontWeight: 800, letterSpacing: ".01em" };
const GIVING_STRENGTH_DEF = censusById("list.givingStrength").sentence;
// SWEEP-2: most of an imported file shares one stage, so the column says what
// a stage is and where an import puts people.
const STAGE_DEF = "Where this person is in your fundraising cycle, set by you: Prospect, Qualify, Cultivate, Solicit (an ask is out), Ongoing care (they have given and you are keeping them close) or Lapsed. An import puts givers in Ongoing care, so most of a new list shares that stage until you move people.";

// The keyboard-reachable definition mark, used by every column header that
// carries a number somebody could misread. Same affordance BUILD-100 built for
// the profile tile: a tooltip nobody can tab to is a definition that does not
// exist for half the people who need it.
function ColDef({ text, testid, dark }) {
  return (
    <span tabIndex={0} title={text} aria-label={text} data-testid={testid}
      style={{ marginLeft: 5, fontSize: 9, fontWeight: 700,
               color: dark ? "rgba(240,237,230,0.7)" : T.ink3,
               border: `1px solid ${dark ? "rgba(240,237,230,0.35)" : T.bg3}`,
               borderRadius: 99, width: 13, height: 13, display: "inline-flex",
               alignItems: "center", justifyContent: "center", cursor: "help",
               verticalAlign: "middle", flexShrink: 0 }}>?</span>
  );
}

// ── Re-engage View ─────────────────────────────────────────────────────────
function ReEngageView({donors,org,onLogTouchpoint,onSelectDonor,initialWin=null,unfiltered=null,onClearFilters=null}){
  const canStrength=useCanMajorGifts();   // ACCESS-4: Giving strength follows the Major gifts tick (the server leaves it out otherwise)
  // BUILD-77 Part 1f — a re-engage list is an ASK surface: the no-ask family
  // (deceased / do-not-contact / do-not-solicit) never appears here, and an
  // unlinked imported sustainer belongs to the recurring reconnect list —
  // their card stopped, they did not choose to leave.
  // POLISH-4 — who is on it is decided once, on the server (lapse.js reengageSql):
  // the badge, this list and its tiles name the same people.
  // COUNTS-1 — two windows, each said plainly (lapseRule.js WORDS.lapsedRecent and
  // WORDS.lost): Lapsed 12 to 24 months, and Lost & Found, over 24 months, the
  // same people the "Lost: over 24 months" report lists (lapse.js lostSql).
  const[winPicked,setWin]=useState(initialWin);   // FLOWS-2: Fundraising's Lost & Found opens on "lost"
  const everyone=[...donors].filter(d=>d.reengage).sort((a,b)=>b.total-a.total);
  const lostList=everyone.filter(d=>d.lost),recentList=everyone.filter(d=>!d.lost);
  const win=winPicked||(recentList.length||!lostList.length?"recent":"lost");   // opens on a list with people in it
  const[rankRule,setRankRule]=useState("lifetime");   // TRUTH-3: the rule is named, and it is the sort
  const lapsed=rankBy(win==="lost"?lostList:recentList,rankRule);
  const totalValue=lapsed.reduce((s,d)=>s+d.total,0);
  // TRUTH-4 (W-1108-Fundraising-15): at risk is each person's last year of giving
  // (shared/numbers/atRisk.js), the Lost report's figure too; lifetime is labeled beside it.
  const atRiskValue=lapsed.reduce((s,d)=>s+(d.lastYearGiving||0),0);
  // BUILD-79 Part 4 — averaged over donors with a REAL date only; a donor
  // with no dates contributes nothing rather than a today-anchored zero.
  const lapsedDated=lapsed.filter(d=>d.lastGift||d.lastTouchpoint);
  const avgDays=lapsedDated.length
    ?Math.round(lapsedDated.reduce((s,d)=>s+daysDiff(d.lastGift||d.lastTouchpoint),0)/lapsedDated.length)
    :0;
  const[aiText,setAiText]=useState("");
  const[aiLoading,setAiLoading]=useState(false);

  const getStrategy=async()=>{
    setAiLoading(true);setAiText("");
    const said=await askProse(
      `You are a nonprofit major gifts officer. Be specific and tactical. Max 250 words.`,
      `Re-engagement strategy for ${org?.name||"this organization"}.\n\nLapsed donors: ${lapsed.length} total, ${fmtFull(totalValue)} combined lifetime value, avg ${avgDays} days lapsed.\n\nLapsed donors, ranked by ${RANK_RULES[rankRule].label.toLowerCase()}, highest first (this order is fixed: keep it, and when you name who to call first, take them in this order and say it is by ${RANK_RULES[rankRule].label.toLowerCase()}):\n${lapsed.slice(0,8).map(d=>`- ${d.name}: ${fmtFull(d.total)} lifetime, last gift ${d.lastGift||"unknown"} (${fmtFull(d.lastAmount)})${(d.lastGift||d.lastTouchpoint)?`, ${daysDiff(d.lastGift||d.lastTouchpoint)}d lapsed`:", no dates on file"}`).join("\n")}\n\nProvide:\n1. Top 3 highest-priority donors to call this week and why\n2. Best re-engagement message angle for this portfolio\n3. One creative re-engagement tactic for the full group`
    );
    setAiText(said);
    setAiLoading(false);
  };

  // SWEEP-2: an org with no givers is not "all active"
  // FLOWS-13 item 4 (W-1113-Donors-18): with the Directory's filters on, an empty list is the
  // filters, not the file. "0 of 277" sat above "Nobody on file has gone a year without giving".
  if(!everyone.length&&unfiltered){
    const all=unfiltered.filter(d=>d.reengage).length;
    if(all>0)return <EmptyState title="No lapsed donors match these filters" message={filteredEmptySentence(all,"lapsed donor")}
      action={onClearFilters?"Clear filters":undefined} onAction={onClearFilters||undefined}/>;
  }
  if(!everyone.length)return donors.some(d=>d.lastGift||d.total>0)
    ?<EmptyState title="No lapsed donors" message="Nobody on file has gone a year without giving. Anyone who does shows here, ready to call."/>
    :<EmptyState title="No givers yet" message="Re-engage lists people whose last gift was over a year ago. Import your gift history from Import & tools, and anyone who has gone quiet shows here."/>;

  const fmtGiftDate=s=>{
    if(!s)return null;
    return displayMonth(s)||null;   // HARDEN-1: the gift's own month, in every zone
  };

  const cols=["Donor","Lifetime giving","Last gift","Since last gift",GIVING_STRENGTH_LABEL,""];
  const colWidths="2fr 130px 130px 120px 80px 130px";

  // TRUTH-5: one word, one population, defined on hover (shared/lapseWords.js).
  const WINDOWS=[["recent",LAPSE_WORDS.lapsed.label,recentList.length,LAPSE_WORDS.lapsed.definition],
    ["lost","Lost & Found: over 24 months",lostList.length,`${LAPSE_WORDS.lost.definition} The same people as the report Lost: over 24 months.`]];
  return(
    <div style={{display:"flex",flexDirection:"column",gap:12}}>
      <div data-testid="reengage-windows" style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
        {WINDOWS.map(([k,label,n,def])=>(
          <button key={k} type="button" data-testid={"reengage-win-"+k} data-count={n} aria-pressed={win===k} onClick={()=>setWin(k)} title={def}
            style={{background:T.white,border:"1px solid "+(win===k?T.ink:T.bg3),borderRadius:8,padding:"7px 14px",cursor:"pointer",color:T.ink,fontSize:12.5,fontWeight:win===k?700:400}}>
            {label} · {n.toLocaleString("en-US")}</button>))}
        <span style={{fontSize:12.5,color:T.ink3}}>{(WINDOWS.find(w=>w[0]===win)||WINDOWS[0])[3]}</span>
        <label style={{fontSize:12.5,color:T.ink,marginLeft:"auto"}}>Ranked by{" "}
          <select data-testid="reengage-rank" value={rankRule} onChange={e=>setRankRule(e.target.value)}>
            {Object.entries(RANK_RULES).map(([k,r])=><option key={k} value={k}>{r.label}</option>)}
          </select></label>
      </div>
      <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
        {[
          [(win==="lost"?LAPSE_WORDS.lost:LAPSE_WORDS.lapsed).label,lapsed.length,T.ink,(win==="lost"?LAPSE_WORDS.lost:LAPSE_WORDS.lapsed).definition],
          ["At risk · last year of giving",fmtFull(atRiskValue),T.ink],
          ["Lifetime, all of them",fmtFull(totalValue),T.ink],
          // SWEEP-2: the days are since the last gift, and the tile is ink (the four colours)
          ["Avg days since last gift",`${avgDays.toLocaleString("en-US")} days`,T.ink],
        ].map(([label,val,color,def])=>(
          <div key={label} title={def} style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"10px 18px",display:"flex",flexDirection:"column",gap:2}}>
            <div style={{fontSize:10,fontWeight:700,color:T.ink3}}>{label}</div>
            <div style={{fontSize:20,fontWeight:800,color,fontFamily:"var(--font-serif)"}}>{val}</div>
          </div>
        ))}
        {/* SWEEP-2: offered only when drafting is on, as Call List is */}
        {org?.capabilities?.ai&&<div style={{marginLeft:"auto"}}>
          <AIBtn onClick={getStrategy} loading={aiLoading} label="✦ Re-engage plan"/>
        </div>}
      </div>
      {(aiLoading||aiText)&&<AIPanel text={aiText} onClose={()=>setAiText("")}/>}
      <div style={{background:T.white,borderRadius:14,overflow:"hidden",border:"1px solid "+T.bg3}}>
        <div className="reEngage-header" style={{display:"grid",gridTemplateColumns:colWidths,gap:0,padding:"10px 18px",background:T.greenDk,borderBottom:"1px solid "+T.bg3}}>
          <div className="re-col-name" style={{...HEAD,color:T.onFill}}>Donor</div>
          <div className="re-col-lifetime" style={{...HEAD,color:T.onFill,textAlign:"right"}}>Lifetime giving</div>
          <div className="re-col-lastgift" style={{...HEAD,color:T.onFill,textAlign:"right"}}>Last gift</div>
          <div className="re-col-days" style={{...HEAD,color:T.onFill,textAlign:"right"}}>Since last gift</div>
          <div className="re-col-score" style={{...HEAD,color:T.onFill,textAlign:"right"}}>
            {canStrength&&<>{GIVING_STRENGTH_LABEL}<ColDef text={GIVING_STRENGTH_DEF} testid="re-def-giving-strength" dark/></>}
          </div>
          <div className="re-col-actions" style={{...HEAD,color:T.onFill,textAlign:"right"}}></div>
        </div>
        {lapsed.map((d,idx)=>{
          const days=(d.lastGift||d.lastTouchpoint)?daysDiff(d.lastGift||d.lastTouchpoint):null;
          const sc=givingStrengthOf(d);
          const scColor=sc>70?T.greenText:sc>45?T.brassText:T.brassText;
          const rowBg=days>730?T.wash:T.wash;
          const rowBorderColor=days>730?alpha(T.gold, "40"):alpha(T.gold600, "25");
          // FIX-58: attention is brass, never red; the longest lapse reads darkest.
          const daysColor=days>730?T.brassText:days>365?T.brassText:T.ink3;
          // SWEEP-2: plain words for how long, not "Critical" and "At Risk"
          const urgencyLabel=days>730?"Over 2 years":days>365?"Over a year":"Under a year";
          const giftDate=fmtGiftDate(d.lastGift);
          return(
            <div key={d.id} className="reEngage-row" style={{display:"grid",gridTemplateColumns:colWidths,gap:0,padding:"13px 18px",background:rowBg,borderBottom:idx<lapsed.length-1?`1px solid ${rowBorderColor}`:"none",alignItems:"center"}}>
              <div className="re-col-name">
                <div style={{fontSize:13,fontWeight:700,color:T.ink,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}><DonorLink id={d.id} onOpen={()=>onSelectDonor(d)}>{d.name}</DonorLink></div>
                {d.email&&<div style={{fontSize:11,color:T.ink3,marginTop:1,overflowWrap:"anywhere"}}>{d.email}</div>}
                <div data-testid="reengage-rank-words" style={{fontSize:10.5,color:T.ink3,marginTop:1}}>{rankWords(idx,rankRule)}</div>
              </div>
              <div className="re-col-lifetime" style={{textAlign:"right",fontSize:13,fontWeight:700,color:T.ink}}>{fmtFull(d.total)}</div>
              <div className="re-col-lastgift" style={{textAlign:"right"}}>
                {giftDate
                  ?<><div style={{fontSize:13,color:T.ink,fontWeight:600}}>{giftDate}</div><div style={{fontSize:11,color:T.ink3,marginTop:1}}>{d.lastAmount>0?lastAmountWords(d):""}</div></>
                  :<div style={{fontSize:11,color:T.ink3}}>no gift on file</div>
                }
              </div>
              <div className="re-col-days" style={{textAlign:"right"}}>
                {days!=null?<>
                  <div style={{fontSize:13,fontWeight:700,color:daysColor}}>{days.toLocaleString("en-US")} days</div>
                  <div style={{fontSize:10,color:daysColor,fontWeight:700,marginTop:2}}>{urgencyLabel}</div>
                </>:<div style={{fontSize:11,color:T.ink3}}>no dates on file</div>}
              </div>
              <div className="re-col-score" style={{textAlign:"right"}}>
                {!canStrength?null:sc!=null
                  ?<span title={givingStrengthSentence(sc,d.generosityParts)} aria-label={givingStrengthSentence(sc,d.generosityParts)} style={{fontSize:13,fontWeight:800,color:T.ink,background:T.white,border:"1px solid "+scColor,borderRadius:7,padding:"3px 9px",display:"inline-block",cursor:"help"}}>{sc}</span>
                  :<span data-testid="giving-strength-none" title={givingStrengthNone(d)} style={{color:T.ink3,fontSize:11}}>{givingStrengthPending(d)?"Not yet":"No gifts yet"}</span>}
              </div>
              <div className="re-col-actions" style={{display:"flex",gap:6,justifyContent:"flex-end"}}>
                <button onClick={e=>{e.stopPropagation();onLogTouchpoint(d);}} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:7,padding:"4px 10px",color:T.ink3,fontSize:11,fontWeight:600,cursor:"pointer"}}>+ Log</button>
                <DonorLink id={d.id} onOpen={()=>onSelectDonor(d)} style={{background:T.bg2,border:"1px solid "+T.bg3,borderRadius:7,padding:"4px 10px",color:T.ink,fontSize:11,fontWeight:600,cursor:"pointer"}}>View →</DonorLink>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Assign Modal ───────────────────────────────────────────────────────────
function AssignModal({donor,orgTeam,onSave,onClose}){
  const[selectedId,setSelectedId]=useState(donor.assignedTo||"");
  const[loading,setLoading]=useState(false);
  const inp={width:"100%",background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"9px 12px",color:T.ink,fontSize:13,outline:"none",fontFamily:"inherit",boxSizing:"border-box",cursor:"pointer"};
  const save=async()=>{
    if(!selectedId)return;
    const member=orgTeam.find(u=>u.id===selectedId);
    if(!member)return;
    setLoading(true);
    try{
      await apiFetch(`/donors/${donor.id}/assign`,{method:"PATCH",body:JSON.stringify({assignedTo:member.id,assignedToName:member.name})});
      onSave(donor.id,member.id,member.name);
    }catch(e){console.error(e);}
    setLoading(false);
    onClose();
  };
  return(
    <Modal onClose={onClose} width={360} zIndex={500} blur={false} padding={24}
      ariaLabel="Assign relationship owner" dialogStyle={{border:"1px solid "+T.bg3}}>
      <div>
        <div style={{fontSize:16,fontWeight:800,color:T.ink,marginBottom:4}}>Assign Relationship Owner</div>
        <div style={{fontSize:12,color:T.ink3,marginBottom:16}}>{donor.name}</div>
        <select value={selectedId} onChange={e=>setSelectedId(e.target.value)} style={{...inp,marginBottom:16}}>
          <option value="">Unassigned</option>
          {orgTeam.map(u=><option key={u.id} value={u.id}>{u.name} ({roleWord(u.role)})</option>)}
        </select>
        <div style={{display:"flex",gap:8}}>
          <button onClick={save} disabled={loading||!selectedId} style={{flex:1,background:selectedId?T.greenDk:T.bg2,border:"none",borderRadius:10,padding:"11px",color:T.onFill,fontSize:13,fontWeight:700,cursor:selectedId?"pointer":"not-allowed"}}>
            {loading?"Saving…":"Assign"}
          </button>
          <button onClick={onClose} style={{background:T.bg,border:"none",borderRadius:10,padding:"11px 14px",color:T.ink3,fontSize:13,cursor:"pointer"}}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}
// LIST-1 · the Room to give column, by either key the setup may use.
const isRoomKey=k=>k==="room_to_give"||k==="room";
// LIST-1 · one tag on everyone ticked (or everyone matching the filter).
// SAFE-EDIT-1 item 5: or taken off them (Remove tag), and either one undone from the toast,
// for exactly the people it changed (POST /donors/bulk-tag names them).
function BulkTag({ids,disabled,onDone}){
  const [open,setOpen]=useState(null);   // null, "add" or "remove"
  const [tag,setTag]=useState("");
  const [busy,setBusy]=useState(false);
  const go=async()=>{
    const t=tag.trim();
    if(!t||!ids.length||busy)return;
    const remove=open==="remove";
    setBusy(true);
    try{
      const r=await apiFetch("/donors/bulk-tag",{method:"POST",body:JSON.stringify({ids,tag:t,remove})});
      setOpen(null);setTag("");
      const changed=(r&&r.changedIds)||[];
      onDone&&onDone(r&&r.sentence);
      if(changed.length)offerUndo({message:r.sentence,undoSeconds:30,undoAction:async()=>{
        const u=await apiFetch("/donors/bulk-tag",{method:"POST",body:JSON.stringify({ids:changed,tag:t,remove:!remove})});
        onDone&&onDone(remove?`Put "${t}" back on ${changed.length.toLocaleString("en-US")} ${changed.length===1?"person":"people"}.`:`Took "${t}" off ${changed.length.toLocaleString("en-US")} ${changed.length===1?"person":"people"} again.`);
        return u;
      }},"tag");
    }
    catch(e){onDone&&onDone((e&&e.sentence)||errorMessage(e,remove?"No tag was removed.":"Nobody was tagged."));}
    setBusy(false);
  };
  const pill={background:"transparent",border:"1px solid "+T.gold500,borderRadius:8,padding:"7px 12px",color:T.gold500,fontSize:12,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap"};
  if(!open)return<span style={{display:"inline-flex",gap:6}}>
    <button type="button" data-testid="bulk-add-tag" onClick={()=>setOpen("add")} disabled={disabled} style={pill}>Add tag</button>
    <button type="button" data-testid="bulk-remove-tag" onClick={()=>setOpen("remove")} disabled={disabled} style={pill}>Remove tag</button>
  </span>;
  return(
    <span style={{display:"inline-flex",gap:6,alignItems:"center"}}>
      <input autoFocus data-testid="bulk-tag-input" value={tag} onChange={e=>setTag(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")go();if(e.key==="Escape")setOpen(null);}}
        placeholder={open==="remove"?"Tag to remove":"Tag"} aria-label={open==="remove"?"Tag to remove":"Tag"} style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:8,padding:"6px 9px",fontSize:12,color:T.ink,width:130,outline:"none"}}/>
      <button type="button" data-testid="bulk-tag-apply" onClick={go} disabled={busy||!tag.trim()}
        style={{background:T.greenDk,border:"none",borderRadius:8,padding:"7px 12px",color:T.onFill,fontSize:12,fontWeight:700,cursor:"pointer",opacity:busy||!tag.trim()?0.6:1}}>{open==="remove"?"Remove from":"Tag"} {ids.length.toLocaleString("en-US")}</button>
      <button type="button" onClick={()=>setOpen(null)} style={{background:"none",border:"none",color:T.inkInverse,fontSize:12,cursor:"pointer",textDecoration:"underline"}}>Cancel</button>
    </span>
  );
}
// SEND-GATE-1/2 · automatic emails for everyone ticked or matching: Follows
// your settings, Always include, or Never. The first click asks the server for
// the exact count; the second confirms that count, and the server refuses if
// the selection no longer matches it.
const BULK_MODES=[["follows","Follows your settings"],["always","Always include"],["never","Never"]];
function BulkAutoEmail({ids,disabled,onDone}){
  const [ask,setAsk]=useState(null);   // { mode, count, sentence }
  const [busy,setBusy]=useState(false);
  const start=async mode=>{
    if(!ids.length||!mode)return;
    setBusy(true);
    try{const r=await apiFetch("/donors/auto-email/bulk",{method:"POST",body:JSON.stringify({ids,mode})});
      if(!r||!r.count){onDone&&onDone((r&&r.sentence)||"Nothing to change.");}else setAsk({mode,count:r.count,sentence:r.sentence});}
    catch(e){onDone&&onDone((e&&e.sentence)||errorMessage(e,"Nothing was changed."));}
    setBusy(false);
  };
  const confirm=async()=>{
    setBusy(true);
    try{const r=await apiFetch("/donors/auto-email/bulk",{method:"POST",body:JSON.stringify({ids,mode:ask.mode,confirm:true,count:ask.count})});
      const n=Number(r&&r.changed||0);const label=(BULK_MODES.find(m=>m[0]===ask.mode)||[])[1]||"";
      setAsk(null);onDone&&onDone(`Automatic emails set to ${label.toLowerCase()} for ${n.toLocaleString("en-US")} ${n===1?"person":"people"}.`);}
    catch(e){setAsk(null);onDone&&onDone((e&&e.sentence)||errorMessage(e,"Nothing was changed."));}
    setBusy(false);
  };
  if(ask)return(
    <span style={{display:"inline-flex",gap:6,alignItems:"center"}} data-testid="bulk-auto-email-confirm">
      <span style={{fontSize:12,color:T.inkInverse}}>{ask.sentence}</span>
      <button type="button" data-testid="bulk-auto-email-yes" onClick={confirm} disabled={busy}
        style={{background:T.greenDk,border:"none",borderRadius:8,padding:"7px 12px",color:T.onFill,fontSize:12,fontWeight:700,cursor:"pointer",opacity:busy?0.6:1}}>Yes, {ask.count.toLocaleString("en-US")}</button>
      <button type="button" onClick={()=>setAsk(null)} style={{background:"none",border:"none",color:T.inkInverse,fontSize:12,cursor:"pointer",textDecoration:"underline"}}>Cancel</button>
    </span>
  );
  return(
    <select data-testid="bulk-auto-email" aria-label="Automatic emails" value="" disabled={disabled||busy} onChange={e=>start(e.target.value)}
      style={{background:"transparent",border:"1px solid "+T.gold500,borderRadius:8,padding:"7px 10px",color:T.gold500,fontSize:12,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>
      <option value="" disabled>Automatic emails…</option>
      {BULK_MODES.map(([m,l])=><option key={m} value={m} style={{color:T.ink}}>{l}</option>)}
    </select>
  );
}
function DirectoryView({updating=false,statusFilter="",setStatusFilter,donors,loading,serverTotal,page,pageSize,onPage,clientFilterCount,exportParams,totalDonors,orgTeam,isAdmin,onSelectDonor,onAssign,stageFilter,setStageFilter,assigneeFilter,setAssigneeFilter,designationFilter,setDesignationFilter,officers=[],officerColorMap={},portfolioMeta={tier:PLAN_UNKNOWN,single_user:true},pendingInvites=[],onOfficersChanged,onLoadSampleData,sampleLoading,hasSampleData,onAddDonor,onBulkDone,isReadOnly=false,sortBy="",setSortBy,household="",clearHousehold,sortDir="",setSort,listSetup,layout,setLayoutLocal,persistLayout,resetLayout,saveOrgLayout,where,setWhere,filterError="",views=[],activeViewId="",viewEdited=false,onPickView,onSaveView,onDeleteView,onPageSize,includeScreening=false,peopleView="donors",setPeopleView,roleCounts=null,fromImport="",clearFromImport,fromAtlas="",clearFromAtlas,anyFilter=false,onUpdateView=null,onClearFilters=null,units=null,householdsTogether=false,setHouseholdsTogether=null,giverWords=null}){
  // WIRE-1: the server-side filters on screen, as a Group rule, offered once
  // a filter beyond "donors" is set. The sort is not a filter.
  const canExport=useCanExport(isAdmin?"admin":"staff");   // ACCESS-3
  const top100On=useTop100On();   // POLISH-12: "Add to Top 100" only when the org has the Top 100 on
  const groupRules=(()=>{const r={};Object.entries(exportParams||{}).forEach(([k,v])=>{if(v&&k!=="sort")r[k]=String(v);});return Object.keys(r).filter(k=>k!=="role").length>0?r:null;})();
  const [selIds,setSelIds]=useState(new Set());
  const [selectMode,setSelectMode]=useState(false); // BUILD-41: mobile rows show checkboxes only in explicit Select mode
  const [stageDrop,setStageDrop]=useState(false);
  const [privacy]=usePrivacy();   // CLIENT-SAFE-1
  const [planSel,setPlanSel]=useState(null);   // BUILD-85 — the selection being planned
  const [assignDrop,setAssignDrop]=useState(false);
  const [busy,setBusy]=useState(false);
  const [toast,setToast]=useState("");
  const [exporting,setExporting]=useState(false);
  // PROSPECT-1 — Room to give as a column, the screening file and the
  // screening results. Admins and the major gifts permission only; the
  // routes refuse anyone else.
  const canMajorGifts=useCanMajorGifts();
  const canWealth=useCanWealthScores();   // WEALTH-1
  // FIX-22: the server sorts by Room to give (?sort=room_to_give), across
  // the whole list, so page two continues page one.
  const roomSort=sortBy==="room_to_give";
  const [screenFor,setScreenFor]=useState(null); // {donorIds} for the file preview
  // FIX-58: Bring in screening results, Prepare a screening file (for a
  // group) and the Export CSV "Include screening results" box live under
  // Import & tools (Donors.jsx); the box arrives here as a prop.
  // Persisted across the session, not just this mount — a compact preference
  // shouldn't reset every time you navigate away from Directory and back.
  const [density,setDensity]=useState(()=>localStorage.getItem("steward_dir_density")||"comfortable");
  useEffect(()=>{localStorage.setItem("steward_dir_density",density);},[density]);
  const compact=density==="compact";
  // ── LIST-1 · HER COLUMNS ─────────────────────────────────────────────────
  const setup=listSetup||FALLBACK_SETUP;
  const lay=layout||setup.layout;
  const fieldByKey=useMemo(()=>Object.fromEntries((setup.fields||[]).map(f=>[f.key,f])),[setup]);
  const allCols=cleanColumns(lay.columns,setup.fields);
  // Room to give is only ever drawn for someone who may see it.
  const chosen=allCols.filter(k=>!((isRoomKey(k)||k==="generosity")&&!canMajorGifts));   // ACCESS-4: Giving strength too
  // FIX-88 item 3: what the list is sorted by is on the list, beside the name, even when it isn't one of her columns.
  const sortShown=(roomSort||sortBy==="generosity")?canMajorGifts:["engagement","last_gift_date"].includes(sortBy);
  const visCols=sortShown&&!chosen.some(k=>k===sortBy||(roomSort&&isRoomKey(k)))?[NAME_KEY,sortBy,...chosen.filter(k=>k!==NAME_KEY)]:chosen;
  const colWidths=lay.widths||{};
  // FIX-92: the table's own width, read before the first paint and again when it changes.
  const [tableW,setTableW]=useState(0);
  const tableWatch=useRef(null);
  const tableRef=useCallback(el=>{ if(tableWatch.current){tableWatch.current.disconnect();tableWatch.current=null;} if(!el)return; setTableW(el.clientWidth);
    if(typeof ResizeObserver!=="undefined"){tableWatch.current=new ResizeObserver(()=>setTableW(el.clientWidth));tableWatch.current.observe(el);} },[]);
  const [editingCols,setEditingCols]=useState(false);
  const [dragCol,setDragCol]=useState(null);
  const [matchingIds,setMatchingIds]=useState(null);   // every id matching the filter, once she asks for them
  const [matchingBusy,setMatchingBusy]=useState(false);
  const paramsKey=JSON.stringify(exportParams||{});
  useEffect(()=>{setMatchingIds(null);},[paramsKey]);
  function headerSort(k){
    const f=fieldByKey[k];
    if(!f||!f.sortable||!setSort)return;
    const textual=!f.format||["text","name","list","stage","owner"].includes(f.format);
    const active=sortBy===k||(k==="lifetime"&&(!sortBy||sortBy==="total_giving"));
    const cur=active?(sortDir||(k==="lifetime"?"desc":textual?"asc":"desc")):"";
    const next=active?(cur==="asc"?"desc":"asc"):(textual?"asc":"desc");
    setSort(k,next);
  }
  function sortMark(k){
    const active=sortBy===k||(k==="lifetime"&&(!sortBy||sortBy==="total_giving"));
    if(!active)return "";
    const f=fieldByKey[k];
    const textual=!f||!f.format||["text","name","list","stage","owner"].includes(f.format);
    const d=sortDir||(k==="lifetime"?"desc":textual?"asc":"desc");
    return d==="asc"?" ↑":" ↓";
  }
  function startResize(k){
    return e=>{
      e.preventDefault();e.stopPropagation();
      const cell=e.currentTarget.parentElement;
      const startW=cell.getBoundingClientRect().width;
      const startX=e.clientX;
      let latest=colWidths;
      const min=columnSpec(k,fieldByKey[k]).min;
      function move(ev){const w=Math.max(min,Math.round(startW+ev.clientX-startX));latest={...colWidths,[k]:w};if(setLayoutLocal)setLayoutLocal(l=>({...(l||lay),widths:latest}));}
      function up(){window.removeEventListener("mousemove",move);window.removeEventListener("mouseup",up);
        if(persistLayout)persistLayout({widths:latest}).catch(err=>console.warn("[list-layout]",err&&err.message));}
      window.addEventListener("mousemove",move);window.addEventListener("mouseup",up);
    };
  }
  function dropCol(target){
    if(!dragCol||dragCol===target||target===NAME_KEY){setDragCol(null);return;}
    const next=moveKey(allCols,dragCol,target);
    setDragCol(null);
    if(persistLayout)persistLayout({columns:next}).catch(err=>console.warn("[list-layout]",err&&err.message));
  }
  async function selectAllMatching(){
    setMatchingBusy(true);
    try{
      const qs=new URLSearchParams();
      Object.entries(exportParams||{}).forEach(([k,v])=>{if(v)qs.set(k,v);});
      // SECURE-3: the server answers a page at a time; gather every page.
      const all=[];let offset=0;
      for(let i=0;i<60&&offset!=null;i++){
        qs.set("offset",String(offset));
        const r=await apiFetch(`/donors/ids?${qs.toString()}`);
        if(Array.isArray(r&&r.ids))all.push(...r.ids);
        offset=r&&r.next!=null?r.next:null;
      }
      setMatchingIds(all);
    }catch(e){flash((e&&e.sentence)||errorMessage(e,"Steward could not gather everyone matching."));}
    setMatchingBusy(false);
  }

  // Stage/owner already applied server-side; the rows arrive filtered.
  const filtered=donors;
  const totalPages=Math.max(1,Math.ceil(serverTotal/pageSize));
  // BUILD-94 Part 2 — is every row on this page a donor? A legacy row with
  // nothing stored is one (the same rule the server predicate holds).
  const donorsOnlyPage=donors.every(d=>{
    const t=d.personTypes||d.person_types;
    return Array.isArray(t)&&t.includes("donor");   // RULES-1: the server sends the shown roles (typesOnRead); [] is a contact
  });

  // Exports EVERY row matching the server query (search/stage/owner), not
  // just this page — client-only advanced/custom-field filters are NOT
  // reflected (they only narrow the loaded page; see note pill below).
  const [exportFor,setExportFor]=useState("");   // HOUSEHOLD-1 item 4: "", email, call, mail
  async function exportCsv(){
    setExporting(true);
    const qs=new URLSearchParams();
    Object.entries(exportParams||{}).forEach(([k,v])=>{if(v)qs.set(k,v);});
    // PROSPECT-1 — never in the default file; an admin adds it on purpose.
    if(isAdmin&&includeScreening)qs.set("includeScreening","1");
    // HOUSEHOLD-1 item 4: both people of a household, and what the file is for (each person's own preferences hold).
    if(householdsTogether)qs.set("households","1");
    if(exportFor==="mail")qs.set("collapse","household");
    if(exportFor)qs.set("purpose",exportFor);
    // FRESH-1 item 5: the file is named by the server (the org's today), and the page says what it did.
    await downloadFile(`/donors/export/csv?${qs.toString()}`,`donors-${new Date().toISOString().split("T")[0]}.csv`,{named:true,
      words:(fileName,res)=>{
        const n=Number(res.headers.get("X-Steward-Export-Count"));
        // HONEST-7 item 3: the server's one sentence for the file's rows (people on two records, household members brought in).
        const said=(()=>{try{return decodeURIComponent(res.headers.get("X-Steward-Export-Sentence")||"");}catch{return "";}})();
        return said?`Exported ${fileName}. ${said}`:Number.isFinite(n)&&res.headers.get("X-Steward-Export-Count")!=null?`Exported ${n.toLocaleString("en-US")} ${n===1?"person":"people"} in ${fileName}.`:`Exported ${fileName}.`;
      }});
    setExporting(false);
  }

  const selFiltered=filtered.filter(d=>selIds.has(d.id));
  const[mergePair,setMergePair]=useState(null);   // POLISH-4
  const[filtersOpen,setFiltersOpen]=useState(false);   // POLISH-4: the phone's Filters button
  // HOUSEHOLD-1 item 2: households together, a household's row first, its people under it when opened.
  const [openUnits,setOpenUnits]=useState(()=>new Set());
  const shownRows=units?(()=>{const byId=new Map(filtered.map(d=>[d.id,d]));return units.units.flatMap(u=>u.kind==="household"
    ?[{__unit:u},...(openUnits.has(u.householdId)?u.memberIds.map(id=>byId.get(id)).filter(Boolean):[])]
    :byId.get(u.donorId)?[byId.get(u.donorId)]:[]);})():filtered;
  const allChecked=filtered.length>0&&filtered.every(d=>selIds.has(d.id));
  useAtlasScreen({list:{ids:filtered.slice(0,500).map(d=>d.id),selectedIds:[...selIds].slice(0,500),total:filtered.length}},[filtered,selIds]);
  const someChecked=!allChecked&&filtered.some(d=>selIds.has(d.id));

  function toggleAll(){
    if(allChecked){const n=new Set(selIds);filtered.forEach(d=>n.delete(d.id));setSelIds(n);}
    else{const n=new Set(selIds);filtered.forEach(d=>n.add(d.id));setSelIds(n);}
  }
  function toggleOne(id,e){
    e.stopPropagation();
    const n=new Set(selIds);n.has(id)?n.delete(id):n.add(id);setSelIds(n);
  }
  function flash(msg){setToast(msg);setTimeout(()=>setToast(""),3500);}

  async function bulkStage(stage){
    const ids=selFiltered.map(d=>d.id);
    setBusy(true);
    try{
      const r=await apiFetch("/donors/bulk-stage",{method:"PATCH",body:JSON.stringify({ids,stage})});
      flash(`${countLabel(r.updated, "donor")} moved to ${STAGES.find(s=>s.id===stage)?.label||stage}`);
      setSelIds(new Set());if(onBulkDone)onBulkDone();
    }catch(e){flash("Error: "+e.message);}
    setBusy(false);setStageDrop(false);
  }

  async function bulkMarkClients(){
    const ids=selFiltered.map(d=>d.id);
    setBusy(true);
    try{
      const r=await apiFetch("/privacy/clients/mark",{method:"POST",body:JSON.stringify({donorIds:ids,source:"list",apply:true})});
      setSelIds(new Set());if(onBulkDone)onBulkDone();
      offerUndo({message:r.sentence,undoSeconds:30,undoAction:async()=>{
        await apiFetch(`/privacy/marks/${encodeURIComponent(r.markId)}/undo`,{method:"POST",body:"{}"});if(onBulkDone)onBulkDone();
      }});
    }catch(e){flash((e&&e.body&&e.body.sentence)||"Nobody was marked.");}
    setBusy(false);
  }

  async function bulkAssign(userId,name){
    const ids=selFiltered.map(d=>d.id);
    setBusy(true);
    try{
      const r=await apiFetch("/donors/bulk-assign",{method:"PATCH",body:JSON.stringify({ids,assignedTo:userId})});
      flash(`${countLabel(r.updated, "donor")} assigned to ${name}${r.pending?" (held until they accept)":""}`);
      setSelIds(new Set());if(onBulkDone)onBulkDone();
    }catch(e){flash("Error: "+e.message);}
    setBusy(false);setAssignDrop(false);
  }

  // The deliberate act that puts prospects on the working Pipeline board.
  async function bulkAddPipeline(){
    const ids=selFiltered.map(d=>d.id);
    setBusy(true);
    try{
      const r=await apiFetch("/pipeline/add",{method:"POST",body:JSON.stringify({ids})});
      flash(`${r.added} added to your pipeline`);
      setSelIds(new Set());if(onBulkDone)onBulkDone();
    }catch(e){flash("Error: "+e.message);}
    setBusy(false);
  }

  async function saveOfficerColor(userId,color){
    try{ await apiFetch(`/portfolio/officers/${userId}/color`,{method:"PUT",body:JSON.stringify({color})}); onOfficersChanged&&onOfficersChanged(); }
    catch(e){ flash("Could not save color: "+(errorMessage(e, "error"))); }
  }
  const teamPortfolios=portfolioMeta.tier==="team";
  const showPortfolios=officers.length>1; // single-user shop: no color clutter at all

  const filterSel={background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 10px",color:T.ink,fontSize:12,outline:"none",cursor:"pointer"};
  // LIST-1: one track per chosen column, her widths where she has set them.
  // TABLE-1: every track is a fixed width from the column's spec, and the
  // last track takes what is left, so Donor is never "whatever is left" and
  // a column too many scrolls sideways instead of squeezing its neighbours.
  const trackWidths=compact?colWidths:widthsForEmails(colWidths,shownRows.map(d=>d.email),tableW-CHECK_W-18-gridMinWidth(visCols,colWidths,fieldByKey));   // FIX-92
  const colGrid=`${CHECK_W}px `+visCols.map(k=>columnTrack(k,trackWidths,fieldByKey[k])).join(" ")+" minmax(18px,1fr)";
  const gridMin=CHECK_W+18+gridMinWidth(visCols,trackWidths,fieldByKey);
  // The checkbox and Donor stay on the left while the rest scrolls under them.
  const pinned=left=>({position:"sticky",left,zIndex:1,background:"inherit"});
  const cellBox=k=>{const sp=columnSpec(k,fieldByKey[k]);return{padding:`0 ${CELL_PAD}px`,boxSizing:"border-box",minWidth:0,overflow:"hidden",textAlign:sp.align,
    display:"flex",flexDirection:"column",alignItems:sp.align==="right"?"flex-end":sp.align==="center"?"center":"flex-start",justifyContent:"center",fontVariantNumeric:"tabular-nums",
    ...(k===NAME_KEY?{...pinned(CHECK_W),boxShadow:"inset -1px 0 0 "+T.bg3}:null)};};
  const oneLine={display:"block",maxWidth:"100%",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"};
  const dropItem={display:"block",width:"100%",textAlign:"left",background:"none",border:"none",padding:"9px 14px",fontSize:13,color:T.ink,cursor:"pointer",borderBottom:"1px solid "+T.hair,fontFamily:"var(--font-sans)"};

  if(totalDonors===0&&!hasSampleData){
    return(
      <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"60px 20px",gap:0,textAlign:"center"}}>
        <div style={{marginBottom:18,color:T.greenText,opacity:0.7}}>
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
            <circle cx="9" cy="7" r="4"/>
            <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
            <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
          </svg>
        </div>
        <div style={{fontFamily:"var(--font-serif)",fontSize:22,fontWeight:400,color:T.ink,letterSpacing:"-0.01em",marginBottom:10}}>No donors yet.</div>
        <div style={{fontSize:14,color:T.ink3,maxWidth:300,lineHeight:1.65,marginBottom:24}}>Everyone who believes in your work belongs here, with one story each. Bring in a spreadsheet from Import above, or add one name to begin.</div>
        <div style={{display:"flex",gap:10,flexWrap:"wrap",justifyContent:"center"}}>
          {onAddDonor&&<button onClick={onAddDonor} style={{background:T.greenDk,color:T.onFill,border:"none",borderRadius:12,padding:"12px 24px",fontSize:14,fontWeight:600,cursor:"pointer",fontFamily:"var(--font-sans)"}}>Add a donor →</button>}
          {onLoadSampleData&&<button onClick={onLoadSampleData} disabled={sampleLoading} style={{background:"transparent",color:T.ink,border:"1.5px solid "+T.ink,borderRadius:12,padding:"12px 24px",fontSize:14,fontWeight:600,cursor:sampleLoading?"not-allowed":"pointer",opacity:sampleLoading?0.7:1,fontFamily:"var(--font-sans)"}}>{sampleLoading?"Loading…":"Explore with sample data"}</button>}
        </div>
      </div>
    );
  }

  // IMPORT-6: the empty list says why. A filter that finds nobody says so; a
  // Donors view with no donors yet points at the contacts instead.
  const contactsN=roleCounts?roleCounts.contacts:0;
  // FRESH-1 item 3: a Notes or tags filter that finds nobody says whose words it looked in.
  const textWords=((where&&where.conditions)||[]).filter(c=>c&&c.field==="text"&&String(c.value??"").trim()).map(c=>String(c.value).trim());
  const emptyList=anyFilter
    ?<EmptyState title={textWords.length===1&&roleCounts&&roleCounts.everyone===0?`Nobody's notes or tags mention '${textWords[0]}'`:peopleView==="contacts"?"No contacts found":peopleView==="everyone"?"No one found":`No ${(giverWords&&giverWords.plural)||"donors"} found`} message={textWords.length===1&&roleCounts&&roleCounts.everyone===0?"Notes or tags matches whole words in each person's notes, About and tags. Try another word, or clear the filter.":"Try adjusting your filters or search term."} action={onClearFilters?"Clear filters":undefined} onAction={onClearFilters||undefined}/>
    :peopleView==="donors"&&contactsN>0
    ?<div data-testid="dir-empty-contacts" style={{textAlign:"center",padding:"40px 16px"}}>
      <div style={{fontFamily:"var(--font-serif)",fontSize:20,color:T.ink,marginBottom:8}}>{`No ${(giverWords&&giverWords.plural)||"donors"} yet.`}</div>
      <div style={{fontSize:14,color:T.ink,marginBottom:14}}>{`Your ${contactsN.toLocaleString("en-US")} ${contactsN===1?"contact is":"contacts are"} under Contacts.`}</div>
      {setPeopleView&&<button type="button" data-testid="dir-empty-see-contacts" onClick={()=>setPeopleView("contacts")} style={{background:T.greenDk,color:T.onFill,border:"none",borderRadius:10,padding:"9px 18px",fontSize:13,fontWeight:600,cursor:"pointer"}}>See your contacts</button>}
    </div>
    :<EmptyState title={peopleView==="contacts"?"No contacts yet":"No one here yet"} message={peopleView==="contacts"?"A contact is anyone with no gift yet: a guest, a volunteer, a name on a mailing list.":"Bring in a spreadsheet from Import above, or add one name to begin."}/>;

  return(
    <div style={{display:"flex",flexDirection:"column",gap:10}}>

      {/* IMPORT-6 · Everyone · Donors · Contacts, each with its count */}
      {setPeopleView&&<div role="tablist" aria-label="Who to show" data-testid="dir-people-switch" style={{display:"flex",gap:4,flexWrap:"wrap",background:T.ground||T.bg,border:"1px solid "+T.bg3,borderRadius:10,padding:3,alignSelf:"flex-start",maxWidth:"100%"}}>
        {[["everyone","Everyone",roleCounts&&roleCounts.everyone],["donors","Donors",roleCounts&&roleCounts.donors],["contacts","Contacts",roleCounts&&roleCounts.contacts]].map(([k,l,nn])=>{const on=peopleView===k;return(
          <button key={k} type="button" role="tab" aria-selected={on} data-testid={`dir-people-${k}`} onClick={()=>setPeopleView(k)}
            style={{background:on?T.white:"transparent",color:T.ink,border:on?"1px solid "+T.bg3:"1px solid transparent",borderRadius:8,padding:"6px 12px",fontSize:13,fontWeight:on?700:500,cursor:"pointer",whiteSpace:"nowrap"}}>
            {l}{nn!=null&&<span data-testid={`dir-people-${k}-count`} style={{marginLeft:6,fontWeight:700}}>{Number(nn).toLocaleString("en-US")}</span>}
          </button>);})}
      </div>}
      {setPeopleView&&roleCounts&&!anyFilter&&<EveryoneBreakdown count={roleCounts.everyone}/>}
      {fromAtlas&&<AtlasListChip actionId={fromAtlas} onClear={clearFromAtlas}/>}
      {fromImport&&<div data-testid="dir-from-import" style={{fontSize:13,color:T.ink,display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
        Showing the people one import brought in.
        {clearFromImport&&<button type="button" onClick={clearFromImport} style={{background:"none",border:"none",padding:0,color:T.greenText,fontSize:13,fontWeight:700,cursor:"pointer",textDecoration:"underline"}}>Show everyone</button>}
      </div>}

      {/* Toast */}
      {toast&&<div style={{background:T.inkFill,color:T.inkInverse,borderRadius:10,padding:"10px 16px",fontSize:13,fontWeight:600,textAlign:"center"}}>{toast}</div>}

      {/* Filters */}
      <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
        {/* POLISH-4 — on a phone the selects fold behind one Filters button
            (as Team and Data health do), so the first donor is on the first screen. */}
        <button type="button" className="dir-filters-toggle" data-testid="dir-filters-toggle" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(o=>!o)}
          style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 12px",color:T.ink,fontSize:12,fontWeight:700,cursor:"pointer"}}>
          {filtersOpen?"Hide filters":"Filters"}{[statusFilter,stageFilter,assigneeFilter,designationFilter,sortBy].filter(Boolean).length?` · ${[statusFilter,stageFilter,assigneeFilter,designationFilter,sortBy].filter(Boolean).length}`:""}
        </button>
        <div className={"dir-filters"+(filtersOpen?" open":"")} style={{display:"contents"}}>
        {/* PARITY-1 — the tags and the closeness word, as filters. The same
            rules a Group uses (donorStatus.js). */}
        {setStatusFilter&&<select data-testid="dir-status-filter" aria-label="Tag or engagement" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} style={filterSel}>
          <option value="">Any tag</option>
          <optgroup label="Giving level">{[["general","General"],["mid","Mid"],["major","Major"]].map(([k,l])=><option key={k} value={"level:"+k}>{l}</option>)}</optgroup>
          <optgroup label="Lifecycle">{[["new","New"],["current","Current"],["recaptured","Recaptured"],["lapsing","Lapsing"],["lapsed","Lapsed"]].map(([k,l])=><option key={k} value={"lifecycle:"+k}>{l}</option>)}<option value="retained:1">Retained</option></optgroup>
          <optgroup label={ENGAGEMENT_LABEL}>{CLOSENESS.map(c=><option key={c.key} value={"closeness:"+c.key}>{c.label}</option>)}</optgroup>
          <optgroup label="Giving"><option value="given:never">Has never given</option></optgroup>
        </select>}
        <select data-testid="dir-stage-filter" aria-label="Stage" value={stageFilter} onChange={e=>setStageFilter(e.target.value)} style={filterSel}>
          <option value="">All stages</option>
          {STAGES.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
        <select data-testid="dir-owner-filter" aria-label="Owner" value={assigneeFilter} onChange={e=>setAssigneeFilter(e.target.value)} style={filterSel}>
          <option value="">All owners</option>
          {orgTeam.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
          <option value="none">Unassigned</option>{/* FLOWS-14: no owner, the portfolio strip's row */}
        </select>
        <select value={designationFilter||""} onChange={e=>setDesignationFilter&&setDesignationFilter(e.target.value)} style={filterSel} title="Filter by planned-giving / estate designation">
          <option value="">All designations</option>
          {DESIGNATION_OPTS.map(([v,l])=><option key={v} value={v}>{l}</option>)}
        </select>
        {/* FIX-14 Part 5: the order lives in the URL (?sort=), and the server
            sorts, so page two continues page one. */}
        {setSortBy&&<select value={sortBy||""} onChange={e=>setSortBy(e.target.value)} style={filterSel} data-testid="dir-sort" aria-label="Sort donors" title="The order of the list">
          <option value="">Sort: total given</option>
          <option value="last_gift_date">Sort: last gift</option>
          <option value="name">Sort: name</option>
          <option value="last_name">Sort: last name</option>
          <option value="engagement">Sort: engagement</option>
          {canMajorGifts&&<option value="generosity">Sort: giving strength</option>}
          {canMajorGifts&&<option value="room_to_give">Sort: room to give</option>}
          {/* LIST-4: a column header's sort (a custom field, City, Added...) names itself, never "total given". */}
          {sortBy&&!["total_giving","last_gift_date","name","engagement","generosity","room_to_give"].includes(sortBy)&&<option value={sortBy}>Sort: {(fieldByKey[sortBy]||{}).label||sortBy}</option>}
        </select>}
        {/* LIST-1: her columns, her saved views, rows per page. */}
        {listSetup&&<button type="button" data-testid="dir-edit-columns" onClick={()=>setEditingCols(true)}
          style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 12px",color:T.ink,fontSize:12,fontWeight:600,cursor:"pointer"}}>
          Edit columns
        </button>}
        {listSetup&&onPickView&&<ViewsMenu views={views} activeId={activeViewId} edited={viewEdited} onPick={onPickView} onSave={onSaveView} onDelete={onDeleteView} onUpdate={onUpdateView}/>}
        {onPageSize&&<select data-testid="dir-page-size" aria-label="Rows per page" value={pageSize} onChange={e=>onPageSize(Number(e.target.value))} style={filterSel}>
          {PAGE_SIZES.map(n=><option key={n} value={n}>{n} per page</option>)}
        </select>}
        </div>
        {household&&<span data-testid="dir-household" style={{fontSize:12,color:T.ink,fontWeight:700,background:T.bg,border:"1px solid "+T.bg3,borderRadius:99,padding:"3px 10px",display:"inline-flex",gap:8,alignItems:"center"}}>
          One household
          {clearHousehold&&<button onClick={clearHousehold} style={{background:"none",border:"none",padding:0,color:T.greenText,fontWeight:700,fontSize:12,cursor:"pointer"}}>Show everyone</button>}
        </span>}
        {/* BUILD-94 Part 2 — this list holds volunteers, staff and board now.
            It reads "donors" ONLY while every row on it is one: an org that
            has never imported a non-donor sees exactly what it saw before
            (the BUILD-86 rule — the no-op path is byte-identical), and the
            moment there is a volunteer on the page the word is "people",
            because a count of 40 that says "donors" is a lie about 28 of them. */}
        <span style={{fontSize:12,color:T.ink3}} data-testid="dir-count">
          {updating?"Updating…":units?unitCountWords(units.unitCounts):donorsOnlyPage
            ? `${Number(serverTotal).toLocaleString("en-US")} ${plural(serverTotal, "donor")}`
            : `${Number(serverTotal).toLocaleString("en-US")} ${serverTotal!==1?"people":"person"}`}
        </span>
        {setHouseholdsTogether&&<label data-testid="dir-households-together" title={units?units.unitSentence:"A household becomes one row, its people's giving added; open it to see each person."}
          style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:12,color:T.ink,cursor:"pointer"}}>
          <input type="checkbox" checked={!!householdsTogether} onChange={e=>setHouseholdsTogether(e.target.checked)} style={{accentColor:T.greenLine}}/>
          Show households together
        </label>}
        {clientFilterCount>0&&<span title="Advanced and custom-field filters apply within the loaded page only, server-side filtering for these is not available yet."
          style={{fontSize:11,color:T.terraText,fontWeight:700,background:T.wash,border:"1px solid "+alpha(T.terracotta, "40"),borderRadius:99,padding:"3px 10px"}}>
          filtering current page
        </span>}
        <div style={{flex:1}}/>
        {/* WIRE-1: the list's own filters, saved as a group by rule. Only the
            filters the server runs go in; a filter on this page only does not. */}
        {!isReadOnly&&groupRules&&<SaveAsGroup name={`Donor list ${displayDate(new Date())}`} rules={groupRules}
          label="Save these filters as a group" testid="directory-save-group"/>}
        <button onClick={()=>{setSelectMode(m=>{if(m)setSelIds(new Set());return !m;});}} className="dir-select-toggle" aria-pressed={selectMode}
          style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 14px",color:T.ink,fontSize:12,fontWeight:700,cursor:"pointer",minHeight:40,alignItems:"center",...activeMark(selectMode,"bottom")}}>
          {selectMode?"Done":"Select"}
        </button>
        {canExport&&<select aria-label="What the file is for" data-testid="dir-export-for" value={exportFor} onChange={e=>setExportFor(e.target.value)}
          title="For email, calls or a mailing, anyone whose own preference says no is left out. A mailing is one row per household address."
          style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 8px",color:T.ink,fontSize:12}}>
          <option value="">Everyone</option><option value="email">For email</option><option value="call">For calls</option><option value="mail">For a mailing (one per household)</option>
        </select>}
        {canExport&&<button onClick={exportCsv} disabled={exporting||serverTotal===0} title="Download every donor matching the search/stage/owner filters as a CSV"
          style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 12px",color:serverTotal===0?T.ink3:T.ink,fontSize:12,fontWeight:600,cursor:exporting||serverTotal===0?"not-allowed":"pointer"}}>
          {exporting?"Exporting…":"Export CSV"}
        </button>}
        <div style={{display:"flex",background:T.bg,borderRadius:99,padding:2,border:"1px solid "+T.bg3}}>
          {[["comfortable","Comfortable"],["compact","Compact"]].map(([v,l])=>(
            <button key={v} onClick={()=>setDensity(v)} title={l+" row spacing"}
              style={{background:density===v?T.white:"transparent",border:"none",borderRadius:99,padding:"5px 12px",fontSize:11,fontWeight:700,color:density===v?T.ink:T.ink3,cursor:"pointer",boxShadow:density===v?T.shadow:"none",transition:"background 0.12s"}}>
              {l}
            </button>
          ))}
        </div>
      </div>

      {/* LIST-1: filter by anything, as chips; the server runs it. */}
      {listSetup&&setWhere&&<FilterBuilder setup={setup} where={where} setWhere={setWhere} error={filterError} total={units&&units.unitCounts?units.unitCounts.people:serverTotal} onClearAll={onClearFilters} anyFilter={anyFilter}/>}
      {editingCols&&<ColumnEditor setup={setup} layout={lay} onClose={()=>setEditingCols(false)}
        onSave={cols=>persistLayout({columns:cols})} onReset={resetLayout} onSaveOrg={saveOrgLayout}/>}

      {/* Officer portfolios (BUILD-14) — color legend + rollups. Team plan
          gets color assignment; Core sees a lock hint; a 1-person shop sees
          nothing (graceful, no empty "assign" clutter). */}
      {showPortfolios&&(
        <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"11px 14px",display:"flex",flexWrap:"wrap",alignItems:"center",gap:14}}>
          <span style={{fontSize:10,fontWeight:800,color:T.ink3}}>Officer portfolios</span>
          {/* Chip row shows only officers who actually hold donors — an officer
              with 0 assigned donors is noise here. They remain in Settings → Team
              and in every owner/assign dropdown (those read a different list). */}
          {officers.filter(o=>Number(o.portfolio_count)>0).map(o=>{
            const col=o.portfolio_color;
            return(
              <div key={o.id} style={{display:"flex",alignItems:"center",gap:7}}>
                <label style={{position:"relative",display:"inline-flex",cursor:teamPortfolios&&isAdmin?"pointer":"default"}} title={teamPortfolios&&isAdmin?"Set portfolio color":undefined}>
                  <span style={{width:14,height:14,borderRadius:"50%",background:col||T.bg3,border:"1px solid "+(col||T.bg3),display:"inline-block"}}/>
                  {teamPortfolios&&isAdmin&&<input type="color" value={col||T.greenDk} onChange={e=>saveOfficerColor(o.id,e.target.value)} style={{position:"absolute",inset:0,opacity:0,width:14,height:14,cursor:"pointer"}}/>}
                </label>
                <span style={{fontSize:12,color:T.ink,fontWeight:600}}>{o.name}</span>
                <span style={{fontSize:11,color:T.ink3}}>{/* FIX-40: both open the portfolio's donors */}<Figure variant="cell" value={Number(o.portfolio_count)} label={`${o.name}'s portfolio`} source={{key:"officer-portfolio",params:{officer:o.id,measure:"count"}}}/> · <Figure variant="cell" kind="money" value={Number(o.portfolio_giving)} label={`${o.name}'s portfolio, given in total`} source={{key:"officer-portfolio",params:{officer:o.id}}}/></span>
              </div>
            );
          })}
          {/* FLOWS-14 (W-1115-Donors-06X): the people in no portfolio, so the rows add up to the file. */}
          {portfolioMeta.file&&portfolioMeta.file.unassigned&&Number(portfolioMeta.file.unassigned.portfolio_count)>0&&(
            <div data-testid="portfolio-unassigned" style={{display:"flex",alignItems:"center",gap:7}}>
              <span style={{width:14,height:14,borderRadius:"50%",background:"transparent",border:"1px dashed "+T.ink3,display:"inline-block"}}/>
              <button type="button" onClick={()=>setAssigneeFilter&&setAssigneeFilter("none")} title="Show them: Owner, Unassigned" style={{background:"none",border:"none",padding:0,cursor:"pointer",fontSize:12,color:T.ink,fontWeight:600}}>Unassigned</button>
              <span style={{fontSize:11,color:T.ink3}}><Figure variant="cell" value={Number(portfolioMeta.file.unassigned.portfolio_count)} label="Unassigned donors" source={{key:"officer-portfolio",params:{officer:"none",measure:"count"}}}/> · <Figure variant="cell" kind="money" value={Number(portfolioMeta.file.unassigned.portfolio_giving)} label="Unassigned donors, given in total" source={{key:"officer-portfolio",params:{officer:"none"}}}/></span>
            </div>
          )}
          {portfolioMeta.file&&portfolioMeta.file.sentence&&<div data-testid="portfolio-foot" style={{flexBasis:"100%",fontSize:11,color:T.ink3}}>{portfolioMeta.file.sentence}<ErasedGiving line={portfolioMeta.file.erased}/></div>}
        </div>
      )}

      {mergePair&&<Suspense fallback={null}><MergeWithModal donor={mergePair[0]} other={mergePair[1]} onMerged={()=>{setSelIds(new Set());if(onBulkDone)onBulkDone();}} onClose={()=>setMergePair(null)}/></Suspense>}
      {/* Bulk action bar — shown when ≥1 rows selected */}
      {(selIds.size>0||matchingIds)&&(
        <div data-testid="dir-bulk-bar" style={{background:T.inkFill,borderRadius:12,padding:"10px 14px",display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
          <span style={{fontSize:13,fontWeight:700,color:T.inkInverse,whiteSpace:"nowrap"}}>{matchingIds?`All ${matchingIds.length.toLocaleString("en-US")} matching selected`:`${selFiltered.length} selected`}</span>
          <button onClick={()=>{setSelIds(new Set());setMatchingIds(null);}} style={{background:"none",border:"none",color:T.ink3,fontSize:12,cursor:"pointer",padding:0,textDecoration:"underline",whiteSpace:"nowrap"}}>Clear</button>
          <div style={{flex:1,minWidth:8}}/>

          {/* LIST-1: everyone matching the filter: a group, a tag, or the file. */}
          {matchingIds&&<>
            {!isReadOnly&&<AddToGroup donorIds={matchingIds}/>}
            {!isReadOnly&&<BulkAddToJourney ids={matchingIds} disabled={busy} onDone={()=>{if(onBulkDone)onBulkDone();}}/>}
            {!isReadOnly&&<BulkLogTouchButton ids={matchingIds} disabled={busy} onDone={()=>{if(onBulkDone)onBulkDone();}}/>}
            {!isReadOnly&&<BulkTag ids={matchingIds} disabled={busy} onDone={m=>{flash(m);if(onBulkDone)onBulkDone();}}/>}
            {!isReadOnly&&<BulkAutoEmail ids={matchingIds} disabled={busy} onDone={m=>{flash(m);if(onBulkDone)onBulkDone();}}/>}
            <button type="button" data-testid="bulk-export" onClick={exportCsv} disabled={exporting}
              style={{background:"transparent",border:"1px solid "+T.gold500,borderRadius:8,padding:"7px 12px",color:T.gold500,fontSize:12,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap"}}>
              {exporting?"Exporting…":"Export"}
            </button>
            {isAdmin&&<BulkTrash ids={matchingIds} disabled={busy} flash={flash} onDone={()=>{setSelIds(new Set());setMatchingIds(null);if(onBulkDone)onBulkDone();}}/>}
          </>}
          {!matchingIds&&<>
          {!isReadOnly&&<BulkAddToJourney ids={selFiltered.map(d=>d.id)} disabled={busy} onDone={()=>{if(onBulkDone)onBulkDone();}}/>}
          {!isReadOnly&&<BulkLogTouchButton ids={selFiltered.map(d=>d.id)} disabled={busy} onDone={()=>{if(onBulkDone)onBulkDone();}}/>}
          {!isReadOnly&&<BulkTag ids={selFiltered.map(d=>d.id)} disabled={busy} onDone={m=>{flash(m);if(onBulkDone)onBulkDone();}}/>}
          {!isReadOnly&&<BulkAutoEmail ids={selFiltered.map(d=>d.id)} disabled={busy} onDone={m=>{flash(m);if(onBulkDone)onBulkDone();}}/>}
          {!isReadOnly&&canWealth&&<BulkWealthScore ids={selFiltered.map(d=>d.id)} disabled={busy} onDone={m=>{flash(m);if(onBulkDone)onBulkDone();}}/>}
          {/* BUILD-85 — PLAN A FOLLOW-UP for the selection. "Call these twenty
              lapsed donors this month" had nowhere to live before this; it
              lived in Tasks, which is what kept two follow-up systems running
              at once. Core-available on purpose: planning who to call is the
              CRM's own job, not a major-gifts capability. */}
          {!isReadOnly&&<button onClick={()=>setPlanSel(selFiltered)} disabled={busy}
            style={{background:"transparent",border:"1px solid "+T.gold500,borderRadius:8,padding:"7px 12px",color:T.gold500,fontSize:12,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap",opacity:busy?0.6:1}}>
            Plan a follow-up
          </button>}

          {/* PROSPECT-1 — the ticked people, in the layout screening providers take. */}
          {canMajorGifts&&<button data-testid="dir-screening-file" onClick={()=>setScreenFor({donorIds:selFiltered.map(d=>d.id)})} disabled={busy}
            style={{background:"transparent",border:"1px solid "+T.gold500,borderRadius:8,padding:"7px 12px",color:T.gold500,fontSize:12,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap",opacity:busy?0.6:1}}>
            Prepare a screening file
          </button>}

          {/* POLISH-4 — two ticked records she knows are one person. */}
          {!isReadOnly&&selFiltered.length===2&&<button type="button" data-testid="dir-merge-two" onClick={()=>setMergePair(selFiltered)} disabled={busy}
            style={{background:"transparent",border:"1px solid "+T.gold500,borderRadius:8,padding:"7px 12px",color:T.gold500,fontSize:12,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap",opacity:busy?0.6:1}}>
            Merge
          </button>}

          {/* PARITY-1 Part D — put the ticked people in a group kept by hand. */}
          {!isReadOnly&&<AddToGroup donorIds={selFiltered.map(d=>d.id)}/>}

          {/* CLIENT-SAFE-1 — mark the ticked people as clients, with Undo. Shown when privacy mode is on. */}
          {!isReadOnly&&privacy&&privacy.on&&<button data-testid="dir-mark-clients" onClick={bulkMarkClients} disabled={busy}
            style={{background:"transparent",border:"1px solid "+T.gold500,borderRadius:8,padding:"7px 12px",color:T.gold500,fontSize:12,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap",opacity:busy?0.6:1}}>
            Mark as clients
          </button>}

          {/* Add to pipeline — the deliberate act that puts prospects on the board (Team). */}
          {teamPortfolios&&<button onClick={bulkAddPipeline} disabled={busy}
            style={{background:T.gold500,border:"none",borderRadius:8,padding:"7px 12px",color:T.onBrass,fontSize:12,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap",opacity:busy?0.6:1}}>
            + Add to pipeline
          </button>}

          {/* Move to stage — managed stage changes are Team (major-gifts). */}
          {teamPortfolios&&<div style={{position:"relative"}}>
            <button onClick={()=>{setStageDrop(v=>!v);setAssignDrop(false);}} disabled={busy}
              style={{background:T.greenDk,border:"none",borderRadius:8,padding:"7px 12px",color:T.onFill,fontSize:12,fontWeight:600,cursor:"pointer",whiteSpace:"nowrap",opacity:busy?0.6:1}}>
              Move to stage ▾
            </button>
            {stageDrop&&(
              <div style={{position:"absolute",top:"calc(100% + 6px)",left:0,background:T.bg,border:"1px solid "+T.bg3,borderRadius:12,boxShadow:"0 8px 28px rgba(0,0,0,0.15)",zIndex:500,minWidth:148,overflow:"hidden"}}>
                {STAGES.map(s=>(
                  <button key={s.id} onClick={()=>bulkStage(s.id)} style={dropItem}
                    onMouseEnter={e=>e.target.style.background=T.bg2} onMouseLeave={e=>e.target.style.background="none"}>
                    {s.label}
                  </button>
                ))}
              </div>
            )}
          </div>}

          {/* Assign owner (admin only) — relationship-owner assignment is Team,
              and admin-only by design (BUILD-31 pipeline role scoping: cross-
              officer ownership is the oversight Team sells; staff never see this
              control). An officer may be active OR a pending invite — the latter
              is HELD until they accept (BUILD-36 B2), same as import owner-routing. */}
          {isAdmin&&teamPortfolios&&(orgTeam.length>0||pendingInvites.length>0)&&(
            <div style={{position:"relative"}}>
              <button onClick={()=>{setAssignDrop(v=>!v);setStageDrop(false);}} disabled={busy}
                style={{background:T.greenDk,border:"none",borderRadius:8,padding:"7px 12px",color:T.onFill,fontSize:12,fontWeight:600,cursor:"pointer",whiteSpace:"nowrap",opacity:busy?0.6:1}}>
                Assign owner ▾
              </button>
              {assignDrop&&(
                <div style={{position:"absolute",top:"calc(100% + 6px)",right:0,background:T.bg,border:"1px solid "+T.bg3,borderRadius:12,boxShadow:"0 8px 28px rgba(0,0,0,0.15)",zIndex:500,minWidth:180,overflow:"hidden",maxHeight:320,overflowY:"auto"}}>
                  {orgTeam.map(u=>(
                    <button key={u.id} onClick={()=>bulkAssign(u.id,u.name)} style={dropItem}
                      onMouseEnter={e=>e.target.style.background=T.bg2} onMouseLeave={e=>e.target.style.background="none"}>
                      {u.name}
                    </button>
                  ))}
                  {pendingInvites.map(u=>(
                    <button key={u.id} onClick={()=>bulkAssign(u.id,u.name)} style={{...dropItem,color:T.brassText}}
                      onMouseEnter={e=>e.target.style.background=T.bg2} onMouseLeave={e=>e.target.style.background="none"}>
                      {u.name} invited
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {top100On===true&&<AddToTop100 ids={selFiltered.map(d=>d.id)} disabled={busy} flash={flash} onDone={()=>setSelIds(new Set())}/>}{/* TOP100-1; POLISH-12: only when the org has it on */}
          {/* MOPUP-2: More → Move to trash (admin only), with people who have gifts left unless she says so */}
          {isAdmin&&<BulkTrash ids={selFiltered.map(d=>d.id)} disabled={busy} flash={flash} onDone={()=>{setSelIds(new Set());setMatchingIds(null);if(onBulkDone)onBulkDone();}}/>}
          </>}
        </div>
      )}

      {/* BUILD-85 — the selection being planned. On success the selection is
          cleared: the twenty you just planned are no longer the twenty you are
          about to act on, and leaving them checked invites a second plan. */}
      {screenFor&&<ScreeningFileModal who={screenFor} onClose={()=>setScreenFor(null)}/>}
      {planSel&&<PlanFollowUpModal donors={planSel}
        onSaved={()=>{setSelIds(new Set());}} onClose={()=>setPlanSel(null)}/>}

      {/* LIST-1: the whole page is ticked; offer everyone the filter matches. */}
      {!loading&&!matchingIds&&allChecked&&serverTotal>filtered.length&&(
        <div style={{fontSize:12.5,color:T.ink,display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
          All {filtered.length} on this page are selected.
          <button type="button" data-testid="dir-select-all-matching" onClick={selectAllMatching} disabled={matchingBusy}
            style={{background:"none",border:"none",padding:0,color:T.greenText,fontSize:12.5,fontWeight:700,cursor:"pointer",textDecoration:"underline"}}>
            {matchingBusy?"Gathering everyone…":`Select all ${serverTotal.toLocaleString("en-US")} matching`}
          </button>
        </div>
      )}

      {/* Donor table */}
      {loading
        ?<div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:10,padding:"48px 0",color:T.ink3,fontSize:13}}>
          <span style={{display:"inline-block",width:14,height:14,border:"2px solid "+T.bg3,borderTopColor:T.greenLine,borderRadius:"50%",animation:"sp 0.7s linear infinite"}}/>Loading donors…
        </div>
        :filtered.length===0
        ?emptyList
        :<div ref={tableRef} data-testid="dir-table" aria-busy={updating||undefined} style={{background:T.white,borderRadius:14,overflowX:"auto",overflowY:"hidden",border:"1px solid "+T.bg3,opacity:updating?0.5:1,transition:"opacity 0.12s"}}>
          {/* Header — light treatment (not a solid green fill) so Directory
              reads as its own surface instead of blurring into the Kanban
              stage headers and Home hero banner, which are both solid dark
              green. Green identity stays via text color + underline accent. */}
          <div className="dir-header-row" style={{display:"grid",gridTemplateColumns:colGrid,minWidth:gridMin,gap:0,padding:"10px 0",background:T.ground,borderBottom:"2px solid "+T.bg3,alignItems:"stretch"}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"center",...pinned(0)}}>
              <input type="checkbox" checked={allChecked} ref={el=>{if(el)el.indeterminate=someChecked;}} onChange={toggleAll}
                style={{width:15,height:15,cursor:"pointer",accentColor:T.greenLine}}/>
            </div>
            {visCols.map(k=>{
              const f=fieldByKey[k]||{key:k,label:k};
              const room=isRoomKey(k);
              const label=k===NAME_KEY?"Donor":k==="generosity"?GIVING_STRENGTH_LABEL:k==="engagement"?ENGAGEMENT_LABEL:room?ROOM_HEAD:f.label;
              const align=alignFor(f,k);
              const sortable=room||(f.sortable&&!!setSort);
              return(
                <div key={k} data-col={k} data-testid={`dir-col-head-${k}`} role="columnheader"
                  draggable={k!==NAME_KEY} aria-sort={sortMark(k)?(sortMark(k)===" ↑"?"ascending":"descending"):undefined}
                  onDragStart={e=>{setDragCol(k);e.dataTransfer.effectAllowed="move";try{e.dataTransfer.setData("text/plain",k);}catch{/* old browsers */}}}
                  onDragOver={e=>{if(dragCol&&k!==NAME_KEY)e.preventDefault();}}
                  onDrop={e=>{e.preventDefault();dropCol(k);}}
                  onDragEnd={()=>setDragCol(null)}
                  onClick={()=>{if(room){setSortBy&&setSortBy(roomSort?"":"room_to_give");return;}if(sortable)headerSort(k);}}
                  title={room?(roomSort?"Back to the list's own order":"Strong first, then Some, then Not yet known"):sortable?"Sort by this column. Drag to move it.":f.sortNote?`${f.sortNote} Drag to move this column.`:"Drag to move this column."}
                  className={k==="stage"?"dir-col-stage":k==="owner"?"dir-col-owner":""}
                  style={{...HEAD,...cellBox(k),position:k===NAME_KEY?"sticky":"relative",flexDirection:"row",alignItems:"center",
                    justifyContent:align==="right"?"flex-end":align==="center"?"center":"flex-start",
                    color:(room&&roomSort)||sortMark(k)?T.greenText:T.ink3,cursor:sortable?"pointer":k===NAME_KEY?"default":"grab",userSelect:"none",whiteSpace:"nowrap",
                    background:dragCol===k?T.bg2:k===NAME_KEY?T.ground:"transparent"}}>
                  {/* TABLE-1: a heading is one line; cut short with its full name on hover, never wrapped. */}
                  <span title={!sortable&&f.sortNote?`${label}. ${f.sortNote}`:label} style={{minWidth:0,overflow:"hidden",textOverflow:"ellipsis"}}>{label}{room?(roomSort?" ↓":""):sortMark(k)}</span>
                  {k==="generosity"&&<ColDef text={GIVING_STRENGTH_DEF} testid="dir-def-giving-strength"/>}
                  {k==="engagement"&&<ColDef text={ENGAGEMENT_EXPLANATION.engagement} testid="dir-def-engagement"/>}
                  {k==="stage"&&<ColDef text={STAGE_DEF} testid="dir-def-stage"/>}
                  {/* The divider is the column's right edge, top to bottom of the heading. */}
                  <span role="separator" aria-orientation="vertical" aria-label={`Resize ${label}`} data-testid={`dir-col-resize-${k}`}
                    onMouseDown={startResize(k)} onClick={e=>e.stopPropagation()} draggable={false}
                    style={{position:"absolute",right:0,top:-10,bottom:-10,width:7,cursor:"col-resize",borderRight:"1px solid "+T.bg3}}/>
                </div>
              );
            })}
            <div/>
          </div>
          {/* Rows */}
          {shownRows.map((d,idx)=>{
            if(d.__unit)return <HouseholdListRow key={"hh:"+d.__unit.householdId} unit={d.__unit} colGrid={colGrid} gridMin={gridMin}
              open={openUnits.has(d.__unit.householdId)} onOpenPerson={p=>onSelectDonor(p)}
              onToggle={()=>setOpenUnits(x=>{const y=new Set(x);if(y.has(d.__unit.householdId))y.delete(d.__unit.householdId);else y.add(d.__unit.householdId);return y;})}/>;
            const stage=STAGES.find(s=>s.id===(d.stage||"cultivate"))||STAGES[2];
            const sc=givingStrengthOf(d);const scColor=sc>70?T.greenText:sc>45?T.brassText:T.brassText;
            const isLast=idx===filtered.length-1;
            const checked=selIds.has(d.id);
            const rowBg=checked?T.wash:idx%2===0?T.white:T.ground;
            return[
              <div key={d.id} {...interactive(()=>onSelectDonor(d),{row:true,href:donorHref(d.id),role:"link"})} className="dir-donor-row click-row-focus"
                style={{display:"grid",gridTemplateColumns:colGrid,minWidth:gridMin,gap:0,padding:compact?"4px 0":"11px 0",background:rowBg,borderBottom:isLast?"none":"1px solid "+T.bg3,cursor:"pointer",alignItems:"stretch",transition:"background 0.1s, padding 0.12s"}}
                onMouseEnter={e=>e.currentTarget.style.background=checked?T.wash:T.bg}
                onMouseLeave={e=>e.currentTarget.style.background=rowBg}>
                <div onClick={e=>toggleOne(d.id,e)} style={{display:"flex",alignItems:"center",justifyContent:"center",padding:"4px",...pinned(0)}}>
                  <input type="checkbox" checked={checked} onChange={e=>{e.stopPropagation();toggleOne(d.id,e);}}
                    style={{width:15,height:15,cursor:"pointer",accentColor:T.greenLine}} onClick={e=>e.stopPropagation()}/>
                </div>
                {(()=>{
                  // LIST-1: the cells the list always drew keep their own
                  // drawing; any other column is the server's value, by key.
                  // TABLE-1: each special cell draws only its content; the wrapper
                  // below gives every cell the same padding, width and alignment.
                  const special={
                  name:()=>(
                <div style={{display:"flex",alignItems:"center",gap:8,minWidth:0,maxWidth:"100%"}}>
                  {/* BUILD-98 — her face, on the list she reads every day.
                      The stage tint survives as the initials fallback. */}
                  <PersonMark id={d.id} name={d.name} kind={d.kind} size={compact?22:32}
                    tint={T.bg2} tintFg={T.ink}
                    style={{transition:"width 0.12s,height 0.12s",flexShrink:0}}/>
                  <div style={{minWidth:0}}>
                    <div style={{fontSize:compact?12:13,fontWeight:700,color:T.ink,overflow:"hidden",display:"flex",alignItems:"center",gap:6,minWidth:0}}>
                      <DonorLink id={d.id} onOpen={()=>onSelectDonor(d)} title={displayName(d.name,{isOrg:d.kind==="org"||d.kind==="organization"})} style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",minWidth:0}}>{displayName(d.name,{isOrg:d.kind==="org"||d.kind==="organization"})}</DonorLink>
                      <DriftBadge drift={d.drift}/>
                    </div>
                    {/* Two lines on every row: the email, or a quiet dash when there is none. */}
                    {/* WALKB-1: a search that matched something other than the name says what it matched. */}
                    {!compact&&(searchWhy(d)
                      ?<div data-testid="match-why" title={searchWhy(d)} style={{...oneLine,fontSize:11,color:T.ink2,marginTop:1}}>{searchWhy(d)}</div>
                      :<div data-testid="dir-email" title={d.email||""} style={{...oneLine,fontSize:11,color:T.ink3,marginTop:1}}>{d.email||"—"}</div>)}
                    <span className="dir-stage-mobile" style={{...stageChip(stage),borderRadius:99,padding:"2px 7px",fontSize:10,fontWeight:800,marginTop:3}}>{stage.label}</span>
                  </div>
                </div>),
                  stage:()=>(
                  <span title={stage.label} style={{...stageChip(stage),...oneLine,borderRadius:99,padding:compact?"2px 8px":"4px 10px",fontSize:10,fontWeight:800}}>{stage.label}</span>),
                  owner:()=>{
                    // A donor assigned to an invited-but-not-yet-accepted officer
                    // shows their name with a "· pending" tag. Resolves on acceptance.
                    // TABLE-1: the Owner column is the one place to assign: a face and
                    // a name, or a quiet Assign link. An admin on Team changes an owner
                    // by clicking the name (the server refuses Core).
                    const pending = !d.assignedTo && d.pendingAssigneeName;
                    const label = d.assignedToName || d.pendingAssigneeName || "";
                    const oc=officerColorMap[d.assignedTo];
                    const canAssign=isAdmin&&!isReadOnly&&!!onAssign;
                    const assign=e=>{e.stopPropagation();onAssign(d);};
                    if(!label)return canAssign
                      ?<button type="button" data-testid="dir-owner-assign" onClick={assign} title="Give this person an owner"
                        style={{background:"transparent",border:"none",padding:0,color:T.greenText,fontSize:12,fontWeight:600,cursor:"pointer",textDecoration:"underline",textUnderlineOffset:2,fontFamily:"inherit"}}>Assign</button>
                      :<span data-testid="dir-no-owner" style={{...oneLine,fontSize:12,color:T.ink3}}>{d.ownerLabel||"No owner"}</span>;
                    const name=<span style={{...oneLine,fontSize:12,color:T.ink}}>{label}{pending&&<span style={{color:T.brassText,fontWeight:600}}> · pending</span>}</span>;
                    return(<div data-testid="dir-owner" title={label+(pending?" (invite pending)":"")} style={{display:"flex",alignItems:"center",gap:6,minWidth:0,maxWidth:"100%"}}>
                      <div style={{width:22,height:22,borderRadius:"50%",background:pending?(T.wash):(oc?oc:T.bg2),display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,fontWeight:800,color:pending?T.brassText:(oc?T.onFill:T.ink3),flexShrink:0,boxShadow:oc&&!pending?"0 0 0 2px "+T.bg2:"none"}}>{label[0]}</div>
                      {canAssign&&teamPortfolios
                        ?<button type="button" data-testid="dir-owner-change" onClick={assign} title={`${label}. Click to change the owner.`}
                          style={{background:"transparent",border:"none",padding:0,minWidth:0,cursor:"pointer",textAlign:"left",fontFamily:"inherit"}}>{name}</button>
                        :name}
                    </div>);
                  },
                  lifetime:()=>(
                <span style={{...oneLine,fontSize:13,fontWeight:700,color:T.ink}}>{fmtFull(d.total)}</span>),
                  last_gift_date:()=>(d.lastGift
                    ?<><span style={{...oneLine,fontSize:12,color:T.ink}}>{displayMonth(d.lastGift)}</span>{!compact&&<span style={{...oneLine,fontSize:11,color:T.ink3}}>{d.lastAmount>0?lastAmountWords(d):"—"}</span>}</>
                    :<><span style={{...oneLine,fontSize:12,color:T.ink3}}>No gift</span>{!compact&&<span style={{...oneLine,fontSize:11,color:T.ink3}}>—</span>}</>),
                  engagement:()=>{
                    // TABLE-1: one shape on every row, a score and a word. FIX-88 item 3: the word is
                    // always the profile's and the filter's; nothing logged is "—" for the score, said on hover.
                    // SWEEP-2: Engagement counts calls, meetings and events, not gifts, so
                    // a giver from last month reads "Nothing logged", never "Nothing in 24 months".
                    const quiet=d.engagement===0, unscored=d.engagement==null;
                    const word=closenessLabel(d.closeness);
                    const tip=quiet?(d.lastTouchpoint?"Nothing logged in 24 months, so no score":"Nothing logged yet, so no score"):unscored?"The score is worked out overnight and after each gift or touch":`${d.engagement} out of 100: ${word}`;
                    const color=d.closeness==="close"?T.greenText:d.closeness==="cooling"?T.brassText:T.ink3;
                    return(<span data-testid="dir-engagement" title={tip} style={{...oneLine,fontSize:12}}>
                      <span style={{display:"inline-block",minWidth:"2.2em",fontWeight:800,color:quiet||unscored?T.ink3:T.ink}}>{quiet||unscored?"—":d.engagement}</span>{" "}
                      <span data-testid="dir-closeness" style={{color}}>{word}</span>
                    </span>);
                  },
                  generosity:()=>(sc!=null
                    ?<span data-testid="dir-giving-strength" title={givingStrengthSentence(sc,d.generosityParts)} aria-label={givingStrengthSentence(sc,d.generosityParts)} style={{background:T.white,color:T.ink,border:"1px solid "+scColor,borderRadius:7,padding:"3px 8px",fontSize:12,fontWeight:800,cursor:"help"}}>{sc}</span>
                    :<span data-testid="giving-strength-none" title={givingStrengthNone(d)} aria-label={givingStrengthNone(d)} style={{color:T.ink3,fontSize:12}}>—</span>),
                  room_to_give:()=>(
                /* FIX-33: the word rides on the row (GET /donors), from the same
                   prospect.roomToGive the profile reads; never a map loaded once. */
                <span data-testid="dir-room" data-room-word={(d.room||{}).word||""} style={{...oneLine,fontSize:12,fontWeight:700,color:T.ink}}>
                  {(d.room||{}).label||ROOM_LABEL.unknown}
                </span>),
                  };
                  special.room=special.room_to_give;
                  return visCols.map(k=>{
                    if(special[k])return <div key={k} data-col={k} className={k==="stage"?"dir-col-stage":k==="owner"?"dir-col-owner":undefined} style={cellBox(k)}>{special[k]()}</div>;
                    const f=fieldByKey[k];
                    const txt0=formatCell(f,d.cells?d.cells[k]:undefined);
                    const txt=typeof txt0==="string"?txt0.replace(/\s*\n+\s*/g," · "):txt0;   // ASKS-1: a two-line address on one row
                    return <div key={k} data-col={k} data-testid={`dir-cell-${k}`} title={txt} style={{...cellBox(k),fontSize:12.5,color:txt?T.ink:T.ink3}}><span style={oneLine}>{txt}</span></div>;
                  });
                })()}
                <div/>
              </div>,
              /* BUILD-41: the phone row (shown <768px; the grid row above is
                 hidden there). Full name at 17px that WRAPS — a donor list
                 where no name is readable is not usable — inline stage chip,
                 muted meta line, score badge centered right. Tapping opens
                 the donor; in Select mode tapping toggles selection. */
              <div key={d.id+"-m"} className="dir-row-mobile"
                onClick={e=>selectMode?toggleOne(d.id,e):rowClick(donorHref(d.id),()=>onSelectDonor(d))(e)}
                style={{display:"none",alignItems:"center",gap:12,padding:"13px 14px",background:checked?T.wash:idx%2===0?T.white:T.ground,borderBottom:isLast?"none":"1px solid "+T.bg3,cursor:"pointer",minHeight:64}}>
                {selectMode&&<input type="checkbox" checked={checked} onChange={e=>{e.stopPropagation();toggleOne(d.id,e);}} onClick={e=>e.stopPropagation()}
                  style={{width:20,height:20,cursor:"pointer",accentColor:T.greenLine,flexShrink:0}}/>}
                <PersonMark id={d.id} name={d.name} kind={d.kind} size={34}
                  tint={T.bg2} tintFg={T.ink}/>
                <div style={{flex:1,minWidth:0}}>
                  <div className="dir-m-name" style={{fontSize:17,fontWeight:700,color:T.ink,lineHeight:1.25,overflowWrap:"anywhere"}}>
                    <DonorLink id={d.id} onOpen={e=>selectMode?toggleOne(d.id,e):onSelectDonor(d)}>{d.name}</DonorLink>
                    <span style={{...stageChip(stage),borderRadius:99,padding:"2px 8px",fontSize:9.5,fontWeight:800,marginLeft:8,verticalAlign:"2px",whiteSpace:"nowrap"}}>{stage.label}</span>
                    <DriftBadge drift={d.drift} style={{marginLeft:6,verticalAlign:"2px"}}/>
                  </div>
                  {searchWhy(d)&&<div data-testid="match-why" style={{fontSize:13,color:T.ink2,marginTop:2,overflowWrap:"anywhere"}}>{searchWhy(d)}</div>}
                  <div style={{fontSize:14,color:T.ink3,marginTop:3}}>
                    {fmtFull(d.total)}
                    {d.lastGift?<>{" · "}{d.lastAmount>0?lastAmountWords(d)+" ":""}{displayMonth(d.lastGift)}</>:" · no gifts yet"}
                    {/* FIX-88 item 3: the sort's own answer, on a phone too */}
                    {roomSort&&canMajorGifts&&<>{" · "}<span data-testid="dir-m-room" style={{whiteSpace:"nowrap"}}>Room to give: {(d.room||{}).label||ROOM_LABEL.unknown}</span></>}
                    {sortBy==="engagement"&&<span data-testid="dir-m-engagement">{" · "}{closenessLabel(d.closeness)}</span>}
                  </div>
                </div>
                {!canMajorGifts?null:sc!=null
                  ?<span title={givingStrengthSentence(sc,d.generosityParts)} aria-label={givingStrengthSentence(sc,d.generosityParts)} style={{background:T.white,color:T.ink,border:"1px solid "+scColor,borderRadius:8,padding:"5px 10px",fontSize:13,fontWeight:800,flexShrink:0}}>{sc}</span>
                  :<span data-testid="giving-strength-none" title={givingStrengthNone(d)} style={{color:T.ink3,fontSize:11,flexShrink:0}}>{givingStrengthPending(d)?"Not yet":"No gifts yet"}</span>}
              </div>
            ];
          })}
        </div>
      }

      {/* Pagination — 50/page server-side */}
      {!loading&&totalPages>1&&(
        <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:14,padding:"6px 0"}}>
          <button onClick={()=>onPage(page-1)} disabled={page===0}
            style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 14px",color:page===0?T.ink3:T.ink,fontSize:12,fontWeight:700,cursor:page===0?"not-allowed":"pointer",opacity:page===0?0.5:1}}>
            ← Prev
          </button>
          <span style={{fontSize:12,color:T.ink3,fontWeight:600}}>Page {page+1} of {totalPages}</span>
          <button onClick={()=>onPage(page+1)} disabled={page>=totalPages-1}
            style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 14px",color:page>=totalPages-1?T.ink3:T.ink,fontSize:12,fontWeight:700,cursor:page>=totalPages-1?"not-allowed":"pointer",opacity:page>=totalPages-1?0.5:1}}>
            Next →
          </button>
        </div>
      )}
      {!loading&&<TrashLink isAdmin={isAdmin} lead="People you deleted are in the " style={{textAlign:"center",padding:"4px 0 10px"}}/>/* FLOWS-4: the way to the Trash */}
    </div>
  );
}

// ── Team View ──────────────────────────────────────────────────────────────
function TeamView({donors,orgTeam,onSelectDonor,onOpenDirectory}){
  if(!orgTeam.length)return<EmptyState icon="◆" title="No team members yet" message="Invite team members from Settings to assign and track donor ownership."/>;
  // SWEEP-2: nobody owns anyone yet, so one sentence says how, not a "0 donors · $0" card each
  if(!donors.some(d=>d.assignedTo&&orgTeam.some(m=>m.id===d.assignedTo)))return<EmptyState icon="◆" title="Nobody owns a donor yet"
    message="Give a donor an owner with Assign in the Directory's Owner column, or tick several and assign them together. Each person's donors then gather here with their total."
    action={onOpenDirectory?"Open the Directory":undefined} onAction={onOpenDirectory}/>;
  return(
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(280px,1fr))",gap:12}}>
      {orgTeam.map(member=>{
        const md=donors.filter(d=>d.assignedTo===member.id).sort((a,b)=>b.total-a.total);
        const tv=md.reduce((s,d)=>s+d.total,0);
        return(
          <div key={member.id} style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:14,padding:16}}>
            <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:12,paddingBottom:10,borderBottom:"1px solid "+T.bg3}}>
              <div style={{width:36,height:36,borderRadius:"50%",background:T.bg2,display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,fontWeight:800,color:T.ink,flexShrink:0}}>{member.name[0]}</div>
              <div>
                <div style={{fontSize:14,fontWeight:700,color:T.ink}}>{member.name}</div>
                <div style={{fontSize:11,color:T.ink3,marginTop:1}}>{countLabel(md.length, "donor")} · {fmtFull(tv)}</div>
              </div>
            </div>
            {md.length===0
              ?<div style={{fontSize:12,color:T.ink3,fontStyle:"italic",padding:"4px 0 8px"}}>No assigned donors yet</div>
              :md.slice(0,10).map((d,i)=>{
                const stage=STAGES.find(s=>s.id===(d.stage||"cultivate"))||STAGES[2];
                return(
                  <div key={d.id} {...interactive(()=>onSelectDonor(d),{row:true,href:donorHref(d.id),role:"link"})} style={{display:"flex",alignItems:"center",gap:8,padding:"9px 0",borderBottom:i<Math.min(md.length,10)-1?"1px solid "+T.bg3:"none",cursor:"pointer"}}>
                    <PersonMark id={d.id} name={d.name} kind={d.kind} size={28}
                      tint={T.bg2} tintFg={T.ink}/>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13,fontWeight:600,color:T.ink,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}><DonorLink id={d.id} onOpen={()=>onSelectDonor(d)}>{d.name}</DonorLink></div>
                      <div style={{fontSize:11,color:T.ink3,marginTop:1}}>{stage.label} · {fmtFull(d.total)}</div>
                    </div>
                  </div>
                );
              })
            }
            {md.length>10&&<div style={{fontSize:11,color:T.ink3,textAlign:"center",paddingTop:10,fontStyle:"italic"}}>+{md.length-10} more donors</div>}
          </div>
        );
      })}
    </div>
  );
}

export { AssignModal, DirectoryView, ReEngageView, TeamView };
