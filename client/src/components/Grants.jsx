import { useState, useEffect } from "react";
import { fmtDayLong, daysToDue } from "../lib/taskDue";
import { apiFetch, adaptGrant } from "../api";
import { errorMessage } from "../lib/domainError";
import { orgTodayCivil } from "../lib/orgToday";   // MOPUP-1: pre-filled dates are the org's day
import { useAuth } from "../main";
import { DeadlinesView, GrantDeadlinesPanel } from "./GrantDeadlines";
import { GrantDocuments } from "./GrantDocuments";
import { T, activeMark, fmt, fmtFull, daysUntil, SC, Spin, Pill, Card, SectionLabel, AIBtn, AIPanel, PageTitle, EmptyState, interactive, Modal } from "./shared";
import { TouchpointTimeline } from "./TouchpointTimeline";
import { askProse } from "../lib/askProse";
import { askConfirm } from "./ConfirmDialog";
import { removalPlan, confirmOpts, offerRemovalUndo } from "../lib/removeThrough";   // TRASH-1
import { RecordLink, useUrlWriter } from "./RecordLink";
import { tabHref, rowClick } from "../lib/appUrls";
import { GRANT_STATUSES, statusLabel, normalizeStatus, AWARDED_STATUS_KEYS } from "../../../shared/grantShape";
import { grantAwardLine, grantMoneyTiles, awardState } from "../../../shared/grantAwardLine.js";   // WALKB-2; PLEDGES-3: the tiles
import { deadlineWord } from "../../../shared/grantDeadline.js";   // TRUTH-3: the date's word, on the org's day
import { AwardStep, FunderPicker } from "./GrantAward";   // GRANTS-FIX: Awarded goes through the award
import { offerUndo } from "./EditHistory";
import GrantBoard from "./GrantBoard";
import GrantFunders from "./GrantFunders";
import { GrantChecklist, GrantAwardPlan } from "./GrantWork";
import GrantLibrary from "./GrantLibrary";
import { GrantReportsPanel } from "./GrantReports";
import GrantOverview from "./GrantOverview";
import GrantEmailPath from "./GrantEmailPath";
import SheetImport from "./SheetImport";
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import { toAmountInput } from "../lib/amountInput";
import FieldMsg from "./inputs/FieldMsg";
import { useRequired } from "../lib/required";   // NUMBERS-11 item 5
import AMOUNT_READER from "../../../shared/numbers/amount.js";   // MONEY-1: the one amount reader
import { grantAmountProblem } from "../../../shared/formChecks.js";   // SAFE-5 item 6: the server's own sentence
import AmountInput from "./inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../lib/amountInput";
import { useLiveRev } from "../lib/liveRead";   // FIX-71 item 2

// FIX-63 item 2: a typed ask ("124.50", "$1,240") in dollars, to the cent; nothing typed is 0. What can't be read is said
// by grantAmountProblem before this runs.
const askOf=v=>(AMOUNT_READER.readAmount(v).cents||0)/100;

// ── Grant Log Modal ────────────────────────────────────────────────────────
function GrantLogModal({grant,onSave,onClose}){
  const[type,setType]=useState("call");
  const[date,setDate]=useState(orgTodayCivil());
  const[note,setNote]=useState("");
  const[loading,setLoading]=useState(false);
  const inp={width:"100%",boxSizing:"border-box",background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"10px 12px",color:T.ink,fontSize:13,outline:"none",fontFamily:"inherit"};
  const TYPES=[["call","Call"],["email","Email"],["meeting","Meeting"],["site_visit","Site Visit"],["other","Other"]];
  const save=async()=>{
    if(!note.trim())return;setLoading(true);
    try{
      const r=await apiFetch(`/grants/${grant.id}/interactions`,{method:"POST",body:JSON.stringify({type,note,date})});
      onSave(r);
    }catch(e){console.error(e);}
    setLoading(false);
  };
  return(
    <Modal onClose={onClose} width={460} zIndex={300} padding={24}
      ariaLabel="Log touchpoint" dialogStyle={{border:"1px solid "+T.bg3}}>
      <div>
        <div style={{fontSize:16,fontWeight:800,color:T.ink,marginBottom:2}}>Log Touchpoint</div>
        <div style={{fontSize:12,color:T.ink3,marginBottom:16}}>{grant.funder} · {grant.program}</div>
        <div style={{display:"flex",gap:5,flexWrap:"wrap",marginBottom:14}}>
          {TYPES.map(([v,l])=><button key={v} aria-pressed={type===v} onClick={()=>setType(v)} style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:7,padding:"5px 12px",color:T.ink3,fontSize:12,fontWeight:600,cursor:"pointer",...activeMark(type===v,"bottom")}}>{l}</button>)}
        </div>
        <div style={{marginBottom:12}}>
          <div style={{fontSize:11,fontWeight:700,color:T.ink3,marginBottom:5}}>Date</div>
          <DateInput value={date} onChange={e=>setDate(e.target.value)} style={inp}/>
        </div>
        <div style={{marginBottom:20}}>
          <div style={{fontSize:11,fontWeight:700,color:T.ink3,marginBottom:5}}>Notes</div>
          <textarea value={note} onChange={e=>setNote(e.target.value)} rows={4} placeholder="What happened? Key takeaways, next steps…" style={{...inp,resize:"vertical",lineHeight:1.55}}/>
        </div>
        <div style={{display:"flex",gap:8}}>
          <button onClick={save} disabled={loading||!note.trim()} style={{flex:1,background:note.trim()?T.gold500:T.bg2,border:"none",borderRadius:10,padding:"12px",color:note.trim()?T.onBrass:T.ink3,fontSize:14,fontWeight:700,cursor:note.trim()?"pointer":"not-allowed"}}>{loading?"Saving…":"Save Touchpoint"}</button>
          <button onClick={onClose} style={{background:T.bg,border:"none",borderRadius:10,padding:"12px 16px",color:T.ink3,fontSize:13,cursor:"pointer"}}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}

// ── Grant Profile ──────────────────────────────────────────────────────────
function GrantProfile({grant,onClose,onUpdate,onDelete,isAdmin,org,isReadOnly=false,onOpenFunder}){
  const[aiMap,setAiMap]=useState({});const[loadingKey,setLoadingKey]=useState(null);
  const[notes,setNotes]=useState(grant.notes||"");const[savingNotes,setSavingNotes]=useState(false);
  const[editing,setEditing]=useState(false);
  // FORMS-1 item 5: the Edit form is filled from the grant as it stands when Edit is pressed, and its Status
  // follows the grant's one stage (Move Stage, the board, an Undo), so the two controls never disagree and a
  // Save from Edit can't put back the stage the form opened with.
  const efOf=g=>({
    funder:g.funder,program:g.program,amount:toAmountInput(askOf(g.amount)*100),received:g.received||0,
    status:normalizeStatus(g.status)||g.status,deadline:g.deadline||"",reportDue:g.reportDue||"",officer:g.officer||"",
    description:g.description||"",requirements:g.requirements||"",
    campaignId:g.campaignId||"",
  });
  const[ef,setEf]=useState(()=>efOf(grant)),[efSays,setEfSays]=useState("");
  useEffect(()=>{setEf(p=>({...p,status:normalizeStatus(grant.status)||grant.status}));},[grant.status]);
  const[interactions,setInteractions]=useState([]);
  // Goal'd fundraising campaigns for the optional "counts toward" link — an
  // awarded grant's amount can attribute to a campaign (attribution FIX).
  const[fundCampaigns,setFundCampaigns]=useState([]);
  useEffect(()=>{apiFetch("/fundraising/campaigns").then(r=>setFundCampaigns(Array.isArray(r)?r:[])).catch(()=>{});},[]);
  const[logOpen,setLogOpen]=useState(false);
  // GRANTS-FIX: the award step, the funder picker, and a note that asks for the link.
  const[awarding,setAwarding]=useState(null);const[linking,setLinking]=useState(null);const[note,setNote]=useState(null);

  const liveRev = useLiveRev("grant.activity", ["grant", "note"]);
  useEffect(()=>{
    apiFetch(`/grants/${grant.id}`).then(r=>{
      setInteractions(r.interactions||[]);
    }).catch(()=>{});
  },[grant.id, liveRev]);

  const pct=grant.amount>0?Math.round((grant.received||0)/grant.amount*100):0;
  const days=daysUntil(grant.deadline);
  // A deadline only carries urgency while the grant is still being pursued —
  // an awarded/active/closed grant's application deadline has passed by
  // definition, so "Overdue" there is noise, not information (BUILD-33).
  const actionable=GRANT_ACTIONABLE.has(grant.status);
  const reportDays=grant.reportDue?daysUntil(grant.reportDue):null;
  const statuses=GRANT_STATUSES.map(x=>x.key);
  const curStatus=normalizeStatus(grant.status)||grant.status;
  const awardLine=grantAwardLine(grant);   // WALKB-2: never "no award recorded" beside 100% funded

  const getAI=async(type)=>{
    const key=`${grant.id}_${type}`;setLoadingKey(key);setAiMap(p=>({...p,[key]:""}));
    const sys=`You are an expert nonprofit grant writer and strategist. Specific, tactical. Max 250 words.`;
    const prompts={
      analyze:`Analyze grant fit for ${grant.funder} / ${grant.program}.\nAsk: ${fmtFull(grant.amount)} | Status: ${grant.status} | Deadline: ${grant.deadline}\nDescription: ${grant.description||"not set"}\nRequirements: ${grant.requirements||"not set"}\nHistory: ${(grant.history||[]).join(", ")||"none"}\nOrg: ${org?.name}, ${org?.mission}\n\nProvide, each on its own line and in words, with no score:\nFit: whether this fits, and why\nKey requirements: what the funder wants\nNext steps: what to do next\nRisks: anything that could disqualify us`,
      strategy:`Grant strategy for ${grant.funder} / ${grant.program}.\nAmount: ${fmtFull(grant.amount)} | Status: ${grant.status} | Deadline: ${grant.deadline}\nOfficer: ${grant.officer}\nNotes: ${grant.notes}\nHistory: ${(grant.history||[]).join(", ")}\nOrg: ${org?.name}, ${org?.mission}\n\nProvide: key narrative angle, what funder cares about, red flags, 3 specific things to include.`,
      loi:`Write a compelling Letter of Inquiry for ${grant.funder}.\nProgram: ${grant.program} | Ask: ${fmtFull(grant.amount)}\nOrg: ${org?.name}, ${org?.mission}\n\nWrite a 3-paragraph LOI: hook, program fit, ask.`,
      report:`Grant report outline for ${grant.funder}.\nProgram: ${grant.program} | Amount: ${fmtFull(grant.amount)} | Due: ${grant.reportDue}\nNotes: ${grant.notes}\nOrg mission: ${org?.mission}\n\nProvide: section headers, 3 key metrics to feature, narrative arc, what to emphasize.`,
    };
    const said=await askProse(sys,prompts[type]);setAiMap(p=>({...p,[key]:said}));
    setLoadingKey(null);
  };

  // GRANTS-1: a stage move is PATCH /grants/:id/stage, the board's own route, with Undo.
  const changeStatus=async(status)=>{
    const g=grant;
    if(AWARDED_STATUS_KEYS.includes(status)&&!AWARDED_STATUS_KEYS.includes(curStatus)&&!g.awardPledgeId){setAwarding({target:status});return;}
    try{
      const r=await apiFetch(`/grants/${g.id}/stage`,{method:"PATCH",body:JSON.stringify({status})});
      onUpdate({...g,status:r.status});
      if(r.renewal&&r.renewal.action==="link_funder")setNote({sentence:r.renewal.sentence,then:"renewal"});
      const renewal=r.renewal&&r.renewal.renewalGrantId?r.renewal:null;
      offerUndo({message:[r.sentence,r.renewal&&r.renewal.sentence].filter(Boolean).join(" "),undoAction:async()=>{
        if(renewal)await apiFetch(`/grants/${g.id}/renewal/undo`,{method:"POST",body:"{}"}).catch(()=>{});
        const x=await apiFetch(`/grants/${g.id}/stage`,{method:"PATCH",body:JSON.stringify({status:r.previous.status,awardedAt:r.previous.awardedAt,declineReason:r.previous.declineReason,planRenewal:false})});
        onUpdate({...g,status:x.status});return x;
      }},"stage");
    }catch(e){
      if(e&&e.code==="award_required"){setAwarding({target:e.target||status});return;}
      if(e&&(e.error==="decline_reason"||e.code==="decline_reason")){alert("Move it to Declined from the pipeline board, where Steward asks why they declined.");return;}
      alert((e&&e.sentence)||errorMessage(e,"That grant did not move."));
    }
  };

  const saveNotes=async()=>{
    setSavingNotes(true);const g=grant;
    await apiFetch(`/grants/${g.id}`,{method:"PUT",body:JSON.stringify({funder:g.funder,program:g.program,amount:g.amount,received:g.received||0,status:g.status,deadline:g.deadline||"",reportDue:g.reportDue||"",officer:g.officer,notes,description:g.description||"",requirements:g.requirements||""})});
    onUpdate({...g,notes});setSavingNotes(false);
  };

  const saveEdit=async()=>{
    if (!amountsOk(ef.amount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    const says=grantAmountProblem(ef.amount);setEfSays(says||"");if(says)return;
    // GRANTS-FIX: a stage into Awarded from the edit form is the award step first; the rest saves after it.
    const to=normalizeStatus(ef.status)||ef.status,from=normalizeStatus(grant.status)||grant.status;
    if(AWARDED_STATUS_KEYS.includes(to)&&!AWARDED_STATUS_KEYS.includes(from)&&!grant.awardPledgeId){setAwarding({target:to,thenSave:true});return;}
    const adoptTxnId=await resolveAwardAdoption(grant.id,grant.status,ef.status);
    const raw=await apiFetch(`/grants/${grant.id}`,{method:"PUT",body:JSON.stringify({funder:ef.funder,program:ef.program,amount:askOf(ef.amount),received:Number(ef.received)||0,status:ef.status,deadline:ef.deadline||"",reportDue:ef.reportDue||"",officer:ef.officer,notes:grant.notes,description:ef.description||"",requirements:ef.requirements||"",campaignId:ef.campaignId||"",adoptTxnId})});
    const adapted={id:raw.id,funder:raw.funder,program:raw.program||"",amount:raw.amount||0,received:raw.received||0,status:raw.status,deadline:raw.deadline||"",reportDue:raw.report_due||null,officer:raw.officer||"",notes:raw.notes||"",description:raw.description||"",requirements:raw.requirements||"",campaignId:raw.campaign_id||null,history:Array.isArray(raw.history)?raw.history:JSON.parse(raw.history||"[]")};
    onUpdate(adapted);setEditing(false);
  };

  const saveEditAfterAward=async(g)=>{
    const raw=await apiFetch(`/grants/${grant.id}`,{method:"PUT",body:JSON.stringify({funder:ef.funder,program:ef.program,amount:askOf(ef.amount),received:Number(ef.received)||0,status:ef.status,deadline:ef.deadline||"",reportDue:ef.reportDue||"",officer:ef.officer,notes:grant.notes,description:ef.description||"",requirements:ef.requirements||"",campaignId:ef.campaignId||""})});
    onUpdate({...g,...adaptGrant(raw)});setEditing(false);
  };

  const handleLogged=(interaction)=>{
    setInteractions(prev=>[interaction,...prev]);
    setLogOpen(false);
  };

  const inp={width:"100%",boxSizing:"border-box",background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"9px 12px",color:T.ink,fontSize:13,outline:"none"};
  const ta={...inp,resize:"vertical",lineHeight:1.5};

  return(
    <div className="fade-in page-takeover" data-testid="grant-profile" style={{position:"relative",background:T.bg,display:"flex",flexDirection:"column"}}>
      {logOpen&&<GrantLogModal grant={grant} onSave={handleLogged} onClose={()=>setLogOpen(false)}/>}
      {awarding&&<AwardStep target={awarding.target} onClose={()=>setAwarding(null)}
        grant={{id:grant.id,funderName:grant.funder,funderLinked:!!grant.funderId,askCents:Math.round(askOf(awarding.thenSave?ef.amount:grant.amount)*100)}}
        onDone={async({award,moved})=>{
          const a=awarding;setAwarding(null);
          const next={...grant,status:(moved&&moved.status)||"awarded",awardPledgeId:award.awardPledgeId||award.pledgeId,funderId:award.funderId};
          onUpdate(next);
          apiFetch(`/grants/${grant.id}`).then(r=>onUpdate({...next,...adaptGrant(r)})).catch(()=>{});   // MONEY-4: the tiles read the recorded award and its first payment
          setNote({sentence:[`Recorded the award: a pledge on ${award.funderName}'s record, in ${award.installments} ${award.installments===1?"payment":"installments"}.`,moved&&moved.renewal&&moved.renewal.sentence].filter(Boolean).join(" ")});
          if(a.thenSave){try{await saveEditAfterAward(next);}catch(e){alert(errorMessage(e,"The rest of the edit did not save."));}}
        }}/>}
      {linking&&<FunderPicker grantId={grant.id} typedName={grant.funder} onClose={()=>setLinking(null)}
        onLinked={async x=>{
          const l=linking;setLinking(null);onUpdate({...grant,funderId:x.funderId});
          let extra="";
          if(l.then==="renewal"){const r=await apiFetch(`/grants/${grant.id}/plan-renewal`,{method:"POST",body:"{}"}).catch(e=>({sentence:errorMessage(e,"The renewal was not planned.")}));extra=(r&&r.sentence)||"";}
          setNote({sentence:[x.sentence,extra].filter(Boolean).join(" ")});
        }}/>}

      <div className="takeover-band" style={{"--band":T.white,background:T.white,borderBottom:"1px solid "+T.bg3,padding:"10px 24px",display:"flex",alignItems:"center",gap:12,flexShrink:0}}>
        <button onClick={onClose} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 14px",color:T.ink3,fontSize:13,cursor:"pointer",whiteSpace:"nowrap"}}>← Back</button>
        <div style={{flex:1,minWidth:0}}>
          <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
            <span style={{fontSize:16,fontWeight:800,color:T.ink,letterSpacing:"-0.01em"}}>{grant.funder}</span>
            <Pill label={statusLabel(grant.status)||grant.status} color={SC[curStatus]||SC[grant.status]}/>
          </div>
          <div style={{fontSize:11,color:T.ink3,marginTop:2}}>{grant.program} · {fmtFull(grant.amount)} ask</div>
          <div data-testid="grant-funder-line" style={{fontSize:12,color:T.ink2,marginTop:4,display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
            {grant.funderId
              ?<span>Funder: {onOpenFunder?<button type="button" onClick={()=>onOpenFunder(grant.funderId)} style={{background:"none",border:"none",padding:0,color:T.greenText,fontWeight:700,cursor:"pointer",fontSize:12}}>{grant.funder}</button>:grant.funder}</span>
              :<span>Not linked to a funder record{!isReadOnly&&<> · <button type="button" data-testid="grant-link-funder" onClick={()=>setLinking({})} style={{background:"none",border:"none",padding:0,color:T.greenText,fontWeight:700,cursor:"pointer",fontSize:12}}>Link to funder</button></>}</span>}
            {awardLine&&<span data-testid="grant-award-missing">· {awardLine.text}{!isReadOnly&&awardLine.action&&<> <button type="button" onClick={()=>setAwarding({target:"awarded"})} style={{background:"none",border:"none",padding:0,color:T.greenText,fontWeight:700,cursor:"pointer",fontSize:12}}>{awardLine.action}</button></>}</span>}
          </div>
          {note&&<div role="status" style={{fontSize:12,color:T.ink,marginTop:4}}>{note.sentence}{!isReadOnly&&!grant.funderId&&<> <button type="button" onClick={()=>{setLinking({then:note.then});setNote(null);}} style={{background:"none",border:"none",padding:0,color:T.greenText,fontWeight:700,cursor:"pointer",fontSize:12}}>Link to funder</button></>}</div>}
        </div>
        <div style={{display:"flex",gap:6,flexShrink:0}}>
          {grant.funderId&&onOpenFunder&&<button onClick={()=>onOpenFunder(grant.funderId)} data-testid="grant-open-funder" style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 14px",color:T.ink,fontSize:13,cursor:"pointer"}}>Funder</button>}
          <button onClick={()=>{setEf(efOf(grant));setEditing(true);}} data-testid="grant-edit-open" style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"7px 14px",color:T.ink3,fontSize:13,cursor:"pointer"}}>Edit</button>
          {isAdmin&&<button onClick={()=>onDelete(grant.id)} style={{background:"transparent",border:"1px solid "+T.terracotta,borderRadius:8,padding:"7px 14px",color:T.terraText,fontSize:13,cursor:"pointer"}}>Delete</button>}
        </div>
      </div>

      {editing&&<div style={{position:"absolute",inset:0,background:"rgba(15,15,15,0.45)",zIndex:10,display:"flex",alignItems:"center",justifyContent:"center"}} onClick={()=>setEditing(false)}>
        <div onClick={e=>e.stopPropagation()} style={{background:T.white,borderRadius:16,padding:24,width:520,maxWidth:"92vw",maxHeight:"88vh",overflowY:"auto",display:"flex",flexDirection:"column",gap:12}}>
          <div style={{fontSize:15,fontWeight:700,color:T.ink}}>Edit Grant</div>
          {[["funder","Funder"],["program","Program"],["officer","Program Officer"]].map(([k,l])=>(
            <div key={k}>
              <div style={{fontSize:11,color:T.ink3,marginBottom:4}}>{l}</div>
              <input value={ef[k]} onChange={e=>setEf(p=>({...p,[k]:e.target.value}))} style={inp}/>
            </div>
          ))}
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
            <div><div style={{fontSize:11,color:T.ink3,marginBottom:4}}>Ask Amount ($)</div>
              <AmountInput aria-label="Ask amount in dollars" data-testid="grant-edit-amount" value={ef.amount} onChange={e=>{setEfSays("");setEf(p=>({...p,amount:e.target.value}));}} style={inp}/>
              {efSays&&<div role="alert" data-testid="grant-edit-amount-error" style={{fontSize:12,color:T.ink,marginTop:4}}>{efSays}</div>}</div>
            {/* GIFTS-1: Received is the payments recorded on the award, never typed. */}
            <div><div style={{fontSize:11,color:T.ink3,marginBottom:4}}>Received ($)</div>
              <div data-testid="grant-edit-received" style={{...inp,background:T.bg,color:T.ink2}}>{fmtFull(grant.received||0)}</div>
              <div style={{fontSize:11,color:T.ink3,marginTop:4,lineHeight:1.4}}>{grant.awardPledgeId?"The payments recorded on the award. Record one with Record a payment received.":"Record the award, then each payment received."}</div></div>
            {[["deadline","Deadline"],["reportDue","Report Due"]].map(([k,l])=>(
              <div key={k}><div style={{fontSize:11,color:T.ink3,marginBottom:4}}>{l}</div>
              <DateInput value={ef[k]||""} onChange={e=>setEf(p=>({...p,[k]:e.target.value}))} style={inp}/></div>
            ))}
          </div>
          <div>
            <div style={{fontSize:11,color:T.ink3,marginBottom:4}}>Status</div>
            <select value={ef.status} onChange={e=>setEf(p=>({...p,status:e.target.value}))} style={{...inp,cursor:"pointer"}}>
              {statuses.map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}
            </select>
          </div>
          {fundCampaigns.length>0&&<div>
            <div style={{fontSize:11,color:T.ink3,marginBottom:4}}>Counts toward campaign (optional)</div>
            <select value={ef.campaignId} onChange={e=>setEf(p=>({...p,campaignId:e.target.value}))} style={{...inp,cursor:"pointer"}}>
              <option value="">No campaign, general operating</option>
              {fundCampaigns.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <div style={{fontSize:11,color:T.ink3,marginTop:4,lineHeight:1.5}}>
              Once this grant is marked Awarded, its amount counts toward the campaign's raised total. If the foundation's money is also logged as a gift on their donor record, attribute only ONE of the two, never both.
            </div>
          </div>}
          <div>
            <div style={{fontSize:11,color:T.ink3,marginBottom:4}}>Grant Description</div>
            <textarea value={ef.description} onChange={e=>setEf(p=>({...p,description:e.target.value}))} rows={3} placeholder="What does this grant fund? What is the funder's focus area?" style={{...ta,boxSizing:"border-box"}}/>
          </div>
          <div>
            <div style={{fontSize:11,color:T.ink3,marginBottom:4}}>Requirements & Eligibility</div>
            <textarea value={ef.requirements} onChange={e=>setEf(p=>({...p,requirements:e.target.value}))} rows={3} placeholder="Key eligibility criteria, required attachments, page limits…" style={{...ta,boxSizing:"border-box"}}/>
          </div>
          <div style={{display:"flex",gap:8,marginTop:4}}>
            <button onClick={saveEdit} style={{background:T.gold500,border:"none",borderRadius:8,padding:"9px 16px",color:T.onBrass,fontSize:13,fontWeight:600,cursor:"pointer"}}>Save Changes</button>
            <button onClick={()=>setEditing(false)} style={{background:T.bg,border:"none",borderRadius:8,padding:"9px 16px",color:T.ink3,fontSize:13,cursor:"pointer"}}>Cancel</button>
          </div>
        </div>
      </div>}

      <div className="grant-profile-body takeover-band" style={{"--band":T.white,flex:1,display:"grid",gridTemplateColumns:"58fr 42fr"}}>
        {/* LEFT */}
        <div style={{minWidth:0,padding:"22px 20px 24px 24px",borderRight:"1px solid "+T.bg3,display:"flex",flexDirection:"column",gap:18}}>
          <div className="grant-stat-grid" style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10}}>
            {/* PLEDGES-3, MONEY-4: one rule for the tiles (shared/grantAwardLine.js grantMoneyTiles): Awarded, Received
                and Remaining read the payments; an awarded grant counts to its report, not its closed application. */}
            {grantMoneyTiles(grant,(d,o)=>deadlineWord(d,orgTodayCivil(),o),{pursuing:actionable}).map(t=>[t.label,t.value!=null?t.value:t.word,
              t.key==="received"?T.greenText:(t.key==="funded"||t.key==="remaining")?(t.pct==null?T.ink3:T.ink)
              :(t.key==="deadline"||t.key==="report")&&t.days!=null&&t.days<14?T.brassText:T.ink]).map(([l,v,c])=>(
              <div key={l} style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"12px 14px"}}>
                <div style={{fontSize:9,fontWeight:700,color:T.ink3,marginBottom:4}}>{l}</div>
                <div style={{fontSize:20,fontWeight:800,color:c,fontFamily:"var(--font-serif)",lineHeight:1.1}}>{v}</div>
              </div>
            ))}
          </div>

          {/* MONEY-4: the bar is against the award once there is one (stated or recorded), else against the ask */}
          {(awardState(grant)==="missing"?false:awardState(grant)==="none"?grant.amount>0:grant.amountAwarded>0)&&<div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"14px 16px"}}>
            <div style={{display:"flex",justifyContent:"space-between",marginBottom:8}}>
              <div style={{fontSize:10,fontWeight:700,color:T.ink3}}>Funding Progress</div>
              <div style={{fontSize:11,color:T.ink3}}>{fmtFull(grant.received||0)} received of {fmtFull(awardState(grant)==="none"?grant.amount:grant.amountAwarded)}</div>
            </div>
            <div style={{height:8,background:T.bg3,borderRadius:99}}>
              <div style={{height:"100%",width:`${Math.min(awardState(grant)==="none"?pct:grant.amountAwarded>0?Math.round((grant.received||0)/grant.amountAwarded*100):0,100)}%`,background:T.greenMid,borderRadius:99,transition:"width 0.4s"}}/>
            </div>
          </div>}

          <div className="grant-2col" style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
            {/* MONEY-4: an application deadline disappears once the application is closed (awarded or later); report deadlines stay. */}
            {actionable&&<div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"12px 14px"}}>
              <div style={{fontSize:9,fontWeight:700,color:T.ink3,marginBottom:4}}>Application Deadline</div>
              <div style={{fontSize:14,fontWeight:600,color:actionable&&days<14?T.brassText:actionable&&days<30?T.brassText:T.ink}}>{grant.deadline?fmtDayLong(grant.deadline):"Not set"}</div>
            </div>}
            <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"12px 14px"}}>
              <div style={{fontSize:9,fontWeight:700,color:T.ink3,marginBottom:4}}>Program Officer</div>
              <div style={{fontSize:14,fontWeight:600,color:T.ink}}>{grant.officer||"Not set"}</div>
            </div>
            {grant.reportDue&&<div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,padding:"12px 14px"}}>
              <div style={{fontSize:9,fontWeight:700,color:T.ink3,marginBottom:4}}>Report Due</div>
              <div style={{fontSize:14,fontWeight:600,color:reportDays!==null&&reportDays<14?T.brassText:reportDays!==null&&reportDays<30?T.brassText:T.ink}}>{fmtDayLong(grant.reportDue)}</div>
            </div>}
          </div>

          {grant.description&&<div>
            <div style={{fontSize:10,fontWeight:700,color:T.ink3,marginBottom:8}}>Description</div>
            <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:10,padding:"14px 16px",fontSize:13,color:T.ink2,lineHeight:1.65}}>{grant.description}</div>
          </div>}

          {grant.requirements&&<div>
            <div style={{fontSize:10,fontWeight:700,color:T.ink3,marginBottom:8}}>Requirements & Eligibility</div>
            <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:10,padding:"14px 16px",fontSize:13,color:T.ink2,lineHeight:1.65,whiteSpace:"pre-wrap"}}>{grant.requirements}</div>
          </div>}

          {/* BUILD-100 Part 7 — the deadlines Steward watches, and the grant's documents. */}
          <GrantDeadlinesPanel grantId={grant.id} isReadOnly={isReadOnly}/>
          <GrantChecklist grantId={grant.id} isReadOnly={isReadOnly}/>
          <GrantAwardPlan key={`${grant.funderId||""}:${grant.awardPledgeId||""}`} grantId={grant.id} isReadOnly={isReadOnly} onLink={()=>setLinking({})}
            onChanged={()=>apiFetch(`/grants/${grant.id}`).then(r=>onUpdate({...grant,...adaptGrant(r)})).catch(()=>{})}/>
          <GrantReportsPanel grantId={grant.id} funderId={grant.funderId} isReadOnly={isReadOnly}/>
          <GrantDocuments grantId={grant.id} isReadOnly={isReadOnly}/>

          {grant.history&&grant.history.length>0&&<div>
            <div style={{fontSize:10,fontWeight:700,color:T.ink3,marginBottom:8}}>Prior Awards</div>
            <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
              {grant.history.map((h,i)=><Pill key={i} label={h} color={T.greenText}/>)}
            </div>
          </div>}
        </div>

        {/* RIGHT */}
        <div style={{minWidth:0,padding:"22px 24px 24px 20px",display:"flex",flexDirection:"column",gap:18,background:T.white,borderLeft:"1px solid "+T.hair}}>
          <div>
            <div style={{fontSize:10,fontWeight:800,color:T.ink3,marginBottom:8}}>Move Stage</div>
            <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
              {statuses.map(s=>(
                <button key={s} onClick={()=>changeStatus(s)} disabled={isReadOnly||s==="declined"&&curStatus!=="declined"}
                  title={s==="declined"?"Move it to Declined from the board, where Steward asks why.":undefined}
                  aria-pressed={curStatus===s} style={{background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"6px 12px",color:T.ink3,fontSize:12,fontWeight:600,cursor:"pointer",...activeMark(curStatus===s,"bottom")}}>
                  {statusLabel(s)}
                </button>
              ))}
            </div>
          </div>

          {/* FIX-55 item 6: these four are AI only; with AI off they hung on "Thinking…". */}
          {org?.capabilities?.ai&&<div>
            <div style={{fontSize:10,fontWeight:800,color:T.ink3,marginBottom:8}}>Grant Strategy</div>
            <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:12}}>
              <AIBtn onClick={()=>getAI("analyze")} loading={loadingKey===`${grant.id}_analyze`} label="✦ Analyze Grant Fit" small/>
              {grant.status!=="closed"&&<AIBtn onClick={()=>getAI("strategy")} loading={loadingKey===`${grant.id}_strategy`} label="✦ Strategy" small/>}
              {["pending","prospecting"].includes(grant.status)&&<AIBtn onClick={()=>getAI("loi")} loading={loadingKey===`${grant.id}_loi`} label="✦ Draft LOI" small/>}
              {grant.reportDue&&grant.status==="active"&&<AIBtn onClick={()=>getAI("report")} loading={loadingKey===`${grant.id}_report`} label="✦ Report Outline" small/>}
            </div>
            {["analyze","strategy","loi","report"].map(t=>aiMap[`${grant.id}_${t}`]?<AIPanel key={t} text={aiMap[`${grant.id}_${t}`]} onClose={()=>setAiMap(p=>({...p,[`${grant.id}_${t}`]:""}))}/>:null)}
          </div>}

          <div>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:8}}>
              <div style={{fontSize:10,fontWeight:800,color:T.ink3}}>Notes</div>
              {notes!==grant.notes&&<button onClick={saveNotes} disabled={savingNotes} style={{background:T.gold500,border:"none",borderRadius:7,padding:"4px 10px",color:T.onBrass,fontSize:11,fontWeight:700,cursor:"pointer"}}>{savingNotes?"Saving…":"Save"}</button>}
            </div>
            <textarea value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Add notes about this grant…" style={{width:"100%",boxSizing:"border-box",background:T.white,border:"1px solid "+T.bg3,borderRadius:10,padding:"10px 12px",color:T.ink,fontSize:13,lineHeight:1.6,outline:"none",resize:"vertical",minHeight:90}}/>
          </div>

          <div>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
              <div style={{fontSize:10,fontWeight:800,color:T.ink3}}>Activity Timeline</div>
              <button onClick={()=>setLogOpen(true)} style={{background:T.gold500,border:"none",borderRadius:7,padding:"5px 12px",color:T.onBrass,fontSize:11,fontWeight:700,cursor:"pointer"}}>+ Log</button>
            </div>
            <div style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:12,
                         padding:interactions?.length?"14px 16px 2px":"4px 16px"}}>
              <TouchpointTimeline interactions={interactions}/>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// Statuses still being pursued — the only ones where a deadline carries
// urgency. Awarded/active/closed grants' application deadlines have passed by
// definition, so they never show "Overdue" (the BUILD-33 honest-overdue rule).
// FIX-89 item 1: funders a model names are its general knowledge, not a record, and the panel says so before the names.
const FROM_THE_MODEL = "These names come from AI, not from your records or a list of funders. Check that each one exists and is open before you spend time on it.";
const GRANT_ACTIONABLE = new Set(["prospecting","researching","loi","invited","applied","submitted","draft","pending"]);

// Finance entity-routing FIX (2026-08-04) — award-side double-count guard.
// Marking a grant Awarded auto-stamps the ledger (BUILD-09); if the same money
// was ALREADY logged as a manual money-in, that would book it twice. Before an
// award transition, ask the server for a recent matching manual transaction
// and offer to LINK it (the existing row becomes the award's single ledger
// booking via PUT adoptTxnId) instead of double-booking. Returns the txn id to
// adopt, or "" to book separately. Every award-transition path (profile status
// change, edit-form save, kanban drop) calls this.
async function resolveAwardAdoption(grantId, prevStatus, nextStatus) {
  if (nextStatus !== "awarded" || prevStatus === "awarded") return "";
  try {
    const r = await apiFetch(`/grants/${grantId}/manual-match`);
    const m = r?.matches?.[0];
    if (!m) return "";
    const link = window.confirm(
      `A ${fmtFull(m.amount)} manual transaction${m.vendor_donor ? ` from "${m.vendor_donor}"` : ""} (${m.date}) is already in the ledger.\n\n` +
      "Link it to this award so the money books once, not twice?\n\n" +
      "OK, link the existing entry (recommended)\nCancel, book the award as a separate ledger entry"
    );
    return link ? m.id : "";
  } catch { return ""; }
}

// Deadline chip for a grant card/row: null when it shouldn't render.
const deadlineMeta = g => {
  if (!g.deadline || !GRANT_ACTIONABLE.has(g.status)) return null;
  const days = daysToDue(g.deadline);
  if (days < 0) return { label: "Overdue", color: T.brassText };
  if (days === 0) return { label: "Due today", color: T.brassText };
  return { label: `${days}d`, color: days < 30 ? T.brassText : T.ink3 };
};

// ── Grants ─────────────────────────────────────────────────────────────────
export function Grants({data,setData,isReadOnly=false,initialGrantId,initialSection,onIntentConsumed}) {
  const {auth}=useAuth();
  const isAdmin=auth?.user?.role==="admin";
  // FIX-55 item 6: Find grants is AI only, so it shows only when AI is on.
  const aiOn=!!data?.org?.capabilities?.ai;
  const SUBTABS=[["pipeline","Pipeline"],["funders","Funders"],["deadlines","Deadlines"],["library","Library"],["reports","Reports"],...(aiOn?[["findgrants","Find grants"]]:[])];
  const [subTab,setSubTab]=useState(SUBTABS.some(([k])=>k===initialSection)?initialSection:"pipeline");
  const [openFunderId,setOpenFunderId]=useState("");
  const [boardKey,setBoardKey]=useState(0);
  const [sheetOpen,setSheetOpen]=useState(false);
  const [openMiss,setOpenMiss]=useState("");
  const [selected,setSelectedRaw]=useState(()=>initialGrantId?data.grants.find(g=>g.id===initialGrantId)||null:null);
  // FIX-14 Part 5: a grant is /app/grants?grant=<id> and a section is
  // ?gsection=. Opening or closing a grant is a step (pushed); switching the
  // section replaces the entry.
  const goUrl=useUrlWriter();
  const sectionHref=st=>tabHref("grants",st&&st!=="pipeline"?{grantsSection:st}:undefined);
  const setSelected=g=>{setSelectedRaw(g);goUrl(g?tabHref("grants",{grantId:g.id}):sectionHref(subTab));};
  // A grant made since the page loaded (a planned renewal, a new ask) is read fresh.
  const openGrant=async id=>{
    let g=data.grants.find(x=>x.id===id);
    if(!g){
      try{const all=await apiFetch("/grants");const list=(Array.isArray(all)?all:all.grants||[]).map(adaptGrant);setData(prev=>({...prev,grants:list}));g=list.find(x=>x.id===id);}catch{/* said below */}
    }
    if(g){setOpenMiss("");setSelected(g);} else setOpenMiss("That grant could not be found. It may have been deleted.");
  };
  // STALE-1: the open grant follows the app's list, which re-reads after a
  // payment, an award or a stage change made anywhere (lib/bootSlices.js), so
  // its Received and % Funded never keep the figure from when it opened.
  useEffect(()=>{setSelectedRaw(s=>{if(!s)return s;const g=(data.grants||[]).find(x=>x.id===s.id);return g&&(g.received!==s.received||g.amount!==s.amount||g.status!==s.status)?{...s,...g}:s;});},[data.grants]);
  const openFunder=id=>{setSelectedRaw(null);setOpenFunderId(id);setSubTab("funders");goUrl(sectionHref("funders"));};
  useEffect(()=>{
    if(selected||!/^\/app\/grants\/?$/.test(window.location.pathname))return;
    const q=new URLSearchParams(window.location.search);
    if(q.get("grant"))return;
    if((q.get("gsection")||"pipeline")!==subTab)goUrl(sectionHref(subTab),true);
  },[subTab]);  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    if(initialGrantId&&onIntentConsumed)onIntentConsumed();
  },[]);
  const [prospectAI,setProspectAI]=useState(""); const [prospectLoading,setProspectLoading]=useState(false);
  const [showAdd,setShowAdd]=useState(false);
  const [newGrant,setNewGrant]=useState({funder:"",program:"",amount:"",status:"researching",deadline:"",officer:""});
  const grantReq=useRequired();   // NUMBERS-11 item 5: Save with no Funder says so beside it
  const [addLoading,setAddLoading]=useState(false);

  const addGrant=async()=>{
    if (!amountsOk(newGrant.amount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    const amountSays=grantAmountProblem(newGrant.amount);
    if(!grantReq.check([["funder",!!newGrant.funder.trim(),"Name the funder, so the grant has someone to belong to."],["amount",!amountSays,amountSays]]))return;
    setAddLoading(true);
    try{
      const raw=await apiFetch("/grants",{method:"POST",body:JSON.stringify({
        funder:newGrant.funder.trim(),program:newGrant.program.trim(),
        amount:askOf(newGrant.amount),status:newGrant.status,
        deadline:newGrant.deadline||"",officer:newGrant.officer.trim(),
      })});
      const adapted={id:raw.id,funder:raw.funder,program:raw.program||"",amount:raw.amount||0,
        received:raw.received||0,status:raw.status,deadline:raw.deadline||"",
        reportDue:raw.report_due||null,officer:raw.officer||"",notes:raw.notes||"",
        description:raw.description||"",requirements:raw.requirements||"",
        history:Array.isArray(raw.history)?raw.history:JSON.parse(raw.history||"[]")};
      setData(prev=>({...prev,grants:[adapted,...prev.grants]}));
      setNewGrant({funder:"",program:"",amount:"",status:"researching",deadline:"",officer:""});
      setShowAdd(false);setBoardKey(k=>k+1);
      offerUndo({message:`Added ${adapted.funder}.`,undoAction:async()=>{const x=await apiFetch(`/grants/${adapted.id}`,{method:"DELETE"});setData(prev=>({...prev,grants:prev.grants.filter(g=>g.id!==adapted.id)}));setBoardKey(k=>k+1);return x||{};}},"grant");
    }catch(e){grantReq.check([["save",false,errorMessage(e,"The grant was not saved.")]]);}   // SAFE-5: said, never only logged
    setAddLoading(false);
  };

  const findProspects=async()=>{
    setProspectLoading(true); setProspectAI("");
    const said=await askProse(
      `You are a nonprofit grant research expert. Be specific. Max 200 words. Do not state award amounts or deadlines.`,
      `Suggest 4 new grant prospects for this org.\nOrg: ${data.org.name}\nMission: ${data.org.mission}\nPrograms: ${data.org.programs.join(", ")}\nCurrent funders: ${data.grants.map(g=>g.funder).join(", ")}\n\nFor each prospect give: funder name, program name, why it fits, and one specific alignment point.`
    );
    setProspectAI(`${FROM_THE_MODEL}\n\n${said}`);
    setProspectLoading(false);
  };

  const onUpdate=(updated)=>{
    setData(prev=>({...prev,grants:prev.grants.map(g=>g.id===updated.id?updated:g)}));
    setSelected(updated);
  };
  // TRASH-1 item 3: the confirm is removal.js's, built from what is attached:
  // "This grant has a $5,000 gift and a $2,500 pledge on the funder's record.
  // Keep them on the funder, or remove them too?" The grant moves to the trash
  // with its deadlines, documents and notes; Undo brings it back. Removing the
  // money too goes through the one gift delete (its receipt check included).
  const onDelete=async(id)=>{
    let p;
    try{ p=await removalPlan("grant",id); }catch(e){ alert(errorMessage(e,"Steward could not read what this grant carries. Nothing was deleted.")); return; }
    const ans=await askConfirm(confirmOpts(p));
    if(!ans)return;
    let r;
    try{
      if(ans==="alt"){
        for(const gid of (p.attached&&p.attached.giftIds)||[]) await apiFetch(`/gifts/${encodeURIComponent(gid)}`,{method:"DELETE"});
        if(p.attached&&p.attached.pledgeId) await apiFetch(`/pledges/${encodeURIComponent(p.attached.pledgeId)}`,{method:"DELETE"});
      }
      r=await apiFetch(`/grants/${id}`,{method:"DELETE"});
    }
    catch(e){ alert(errorMessage(e,"That grant could not be deleted.")); return; }
    setData(prev=>({...prev,grants:prev.grants.filter(g=>g.id!==id)}));
    setSelected(null);
    offerRemovalUndo(r,"grant",()=>{setBoardKey(k=>k+1);});
  };

  return <div style={{display:"flex",flexDirection:"column",gap:16}}>
    {selected ? (
    <GrantProfile grant={selected} onClose={()=>{setSelected(null);setBoardKey(k=>k+1);}} onUpdate={onUpdate} onDelete={onDelete} isAdmin={isAdmin} org={data.org} isReadOnly={isReadOnly} onOpenFunder={openFunder}/>
    ) : (<>
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}>
      <PageTitle main="Grant" accent={{findgrants:"discovery.",deadlines:"deadlines.",funders:"funders.",library:"library.",reports:"reports."}[subTab]||"pipeline."}/>
      <div style={{display:"flex",gap:2,background:T.bg2,borderRadius:10,padding:3,overflowX:"auto",maxWidth:"100%"}}>
        {SUBTABS.map(([id,label])=>(
          <button key={id} role="tab" aria-selected={subTab===id} onClick={()=>setSubTab(id)} style={{background:"transparent",color:T.ink3,border:"none",borderRadius:"8px 8px 0 0",padding:"6px 16px",fontSize:12,fontWeight:600,cursor:"pointer",transition:"all 0.15s",display:"flex",alignItems:"center",gap:5,...activeMark(subTab===id,"bottom")}}>
            {id==="findgrants"&&<span style={{fontSize:10}}>✦</span>}{label}
          </button>
        ))}
      </div>
    </div>
    {subTab==="findgrants"&&aiOn&&<FindGrants data={data}/>}
    {subTab==="funders"&&<GrantFunders isReadOnly={isReadOnly} onOpenGrant={openGrant} openFunderId={openFunderId}/>}
    {subTab==="library"&&<GrantLibrary isReadOnly={isReadOnly}/>}
    {subTab==="reports"&&<GrantOverview onOpenGrant={openGrant} onGoPipeline={()=>setSubTab("pipeline")}/>}
    {subTab==="deadlines"&&<>{openMiss&&<div role="status" style={{fontSize:13,color:T.ink3}}>{openMiss}</div>}<DeadlinesView isReadOnly={isReadOnly} isAdmin={isAdmin} onOpenGrant={openGrant}/></>}
    {subTab==="pipeline"&&<>
    <div style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap"}}>
      <div style={{flex:"1 1 260px"}}><GrantEmailPath/></div>
      {!isReadOnly&&<button onClick={()=>setSheetOpen(true)} data-testid="grants-bring-in" style={{background:T.white,border:"1px solid "+T.bg3,borderRadius:8,padding:"8px 14px",fontSize:13,fontWeight:700,color:T.ink,cursor:"pointer"}}>Bring in a spreadsheet</button>}
    </div>
    {sheetOpen&&<SheetImport where="grants" onClose={()=>setSheetOpen(false)} onDone={()=>setBoardKey(k=>k+1)}/>}
    {showAdd&&(()=>{
      const inp={background:T.bg,border:"1px solid "+T.bg3,borderRadius:8,padding:"9px 12px",color:T.ink,fontSize:13,outline:"none",width:"100%",boxSizing:"border-box"};
      return <Card data-testid="grant-new-form" data-form-guard="" style={{display:"flex",flexDirection:"column",gap:12}}>
        <div style={{fontSize:14,fontWeight:700,color:T.ink}}>New grant</div>
        <div className="grant-add-form-grid" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(200px,1fr))",gap:10}}>
          {[["funder","Funder *","text","e.g. Meridian Foundation"],["program","Program","text","e.g. After-school sailing"],["amount","Ask ($)","decimal","e.g. 50,000"],["officer","Program officer","text",""]].map(([k,l,t,ph])=>(
            <div key={k} style={{display:"flex",flexDirection:"column",gap:4}}>
              <label style={{fontSize:11,fontWeight:700,color:T.ink3}}>{l}</label>
              {k==="amount"?<AmountInput value={newGrant.amount} onChange={e=>setNewGrant(p=>({...p,amount:e.target.value}))} placeholder={ph} style={inp} data-testid="grant-new-amount" {...grantReq.field("amount")}/>
              :<input type="text" value={newGrant[k]} onChange={e=>setNewGrant(p=>({...p,[k]:e.target.value}))} placeholder={ph} style={inp} data-testid={`grant-new-${k}`} {...(k==="funder"?grantReq.field(k):{})}/>}
              {(k==="funder"||k==="amount")&&<FieldMsg {...grantReq.msg(k)}/>}
            </div>
          ))}
          <div style={{display:"flex",flexDirection:"column",gap:4}}>
            <label style={{fontSize:11,fontWeight:700,color:T.ink3}}>Stage</label>
            <select value={newGrant.status} onChange={e=>setNewGrant(p=>({...p,status:e.target.value}))} style={{...inp,cursor:"pointer"}}>
              {GRANT_STATUSES.filter(x=>x.kind==="open").map(x=><option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
          </div>
        </div>
        <div style={{display:"flex",gap:8}}>
          <button onClick={addGrant} disabled={addLoading} data-testid="grant-new-save" style={{background:T.greenDk,border:"none",borderRadius:8,padding:"9px 18px",color:T.onFill,fontSize:13,fontWeight:700,cursor:"pointer"}}>{addLoading?"Saving…":"Save grant"}</button>
          <button onClick={()=>setShowAdd(false)} style={{background:T.bg,border:"none",borderRadius:8,padding:"9px 14px",color:T.ink3,fontSize:13,cursor:"pointer"}}>Cancel</button>
        </div>
        <FieldMsg {...grantReq.msg("save")}/>
      </Card>;
    })()}
    <GrantBoard onOpenGrant={openGrant} onAdd={()=>setShowAdd(true)} isReadOnly={isReadOnly} refreshKey={boardKey}/>
    </>}
    </>)}
  </div>;
}

// ── Find Grants ────────────────────────────────────────────────────────────
export function FindGrants({data}) {
  const [results,setResults]=useState(""); const [loading,setLoading]=useState(false);
  const [ran,setRan]=useState(false);

  const ytdRev=data.financials.revenue.reduce((s,r)=>s+r.individual+r.grants+r.events+r.other,0);
  const budgetLabel=ytdRev>1000000?"$1M+":ytdRev>500000?"$500K–$1M":ytdRev>100000?"$100K–$500K":"Under $100K";
  const activeGrants=data.grants.filter(g=>g.status==="active").map(g=>g.funder).join(", ")||"none yet";

  const find = async () => {
    setLoading(true); setResults(""); setRan(true);
    const sys=`You are a nonprofit grants strategist with deep knowledge of US foundations, government programs, and corporate giving. Be specific with real funder names and programs that actually exist.`;
    const msg=`Find 10 grants this nonprofit is likely eligible for, ranked by alignment.

Organization: ${data.org.name}
Mission: ${data.org.mission}
Annual budget: ${budgetLabel}
Current funders: ${activeGrants}
Board: ${data.board.map(b=>b.employer).filter(Boolean).join(", ")||"various"}

For each grant, provide:
[Funder Name], [Program Name]
Why you may qualify: [sentences specific to this org]
Next step: [concrete action]

Do not state award amounts, deadlines or scores. Focus on grants that match this org's size and mission. Include a mix of: private foundations, corporate foundations, and government programs. Be specific, name real programs.`;

    setResults(`${FROM_THE_MODEL}\n\n${await askProse(sys, msg)}`);
    setLoading(false);
  };

  return <div style={{display:"flex",flexDirection:"column",gap:16}}>
    <PageTitle main="Find" accent="new grants."/>
    <Card>
      <SectionLabel>Your Organization Profile</SectionLabel>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12,marginBottom:16}}>
        <div><div style={{fontSize:11,color:T.ink3,marginBottom:4}}>Mission</div>
          <div style={{fontSize:13,color:T.ink,lineHeight:1.5}}>{data.org.mission||"Not set"}</div></div>
        <div style={{display:"flex",flexDirection:"column",gap:10}}>
          <div><div style={{fontSize:11,color:T.ink3,marginBottom:2}}>Annual Budget</div>
            <div style={{fontSize:13,color:T.ink}}>{budgetLabel}</div></div>
          <div><div style={{fontSize:11,color:T.ink3,marginBottom:2}}>Current Funders</div>
            <div style={{fontSize:13,color:T.ink}}>{activeGrants}</div></div>
        </div>
      </div>
      <button onClick={find} disabled={loading} style={{background:loading?T.bg2:T.gold500,border:"none",borderRadius:12,padding:"13px 22px",color:loading?T.ink3:T.onBrass,fontSize:14,fontWeight:700,cursor:loading?"not-allowed":"pointer",display:"flex",alignItems:"center",gap:8,opacity:loading?0.7:1}}>
        {loading?<><Spin/>Scanning grant landscape…</>:"✦ Find Matching Grants"}
      </button>
    </Card>

    {(loading||results)&&<Card style={{background:T.gold50,border:"1px solid "+T.hair,borderLeft:"3px solid "+T.gold500}}>
      <div style={{fontSize:11,fontWeight:700,color:T.brassText,marginBottom:14}}>✦ Grant ideas to check</div>
      {loading&&!results&&<div style={{display:"flex",alignItems:"center",gap:10,color:T.ink3,fontSize:13}}><Spin dark/>Analyzing your org and searching grant landscape…</div>}
      {results&&<div style={{fontSize:13,color:T.ink,lineHeight:1.85,whiteSpace:"pre-wrap"}}>{results}</div>}
    </Card>}

    {ran&&!loading&&!results&&<div style={{fontSize:13,color:T.ink3,textAlign:"center",padding:20}}>No results yet, try again.</div>}
  </div>;
}
